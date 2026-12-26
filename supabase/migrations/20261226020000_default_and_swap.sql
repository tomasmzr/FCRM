-- Plazo por defecto configurable y "Cambiar a otro".
alter table public.fcrm_settings add column default_days int not null default 30 check (default_days between 1 and 3650);
alter table public.fcrm_contacts add column skipped_on date;  -- ese día no se lo propone

-- Los contactos nuevos entran con el plazo por defecto.
create or replace function public.fcrm_sync_contacts(p_token text, p_contacts text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_today date;
  v_days int;
  v_total int;
  v_known int;
  v_added int := 0;
  v_removed int := 0;
  v_id uuid;
  v_claimed uuid[] := '{}';
  v_pass int;
  r record;
begin
  select user_id, (now() at time zone timezone)::date, default_days into v_user, v_today, v_days
    from public.fcrm_settings where sync_token_hash = encode(sha256(p_token::bytea), 'hex')
    for update;
  if v_user is null then raise exception 'invalid_token'; end if;

  drop table if exists pg_temp.incoming;
  create temp table incoming on commit drop as
  with raw as (
    select btrim(split_part(rec, '@@P@@', 1), E' \t\r\n') as name, split_part(rec, '@@P@@', 2) as tel
    from unnest(string_to_array(p_contacts, '@@C@@')) as rec
  ), parsed as (
    select distinct raw.name,
      array(select distinct btrim(p, E' \t\r') from unnest(string_to_array(raw.tel, E'\n')) p
            where p ~ '\d' order by 1) as phones
    from raw
  )
  select row_number() over (order by name, phones) as n,
    coalesce(nullif(name, ''), phones[1]) as name, phones,
    array(select distinct right(regexp_replace(p, '\D', '', 'g'), 10) from unnest(phones) p) as keys,
    null::uuid as contact_id
  from parsed where name <> '' or cardinality(phones) > 0;

  select count(*) into v_total from pg_temp.incoming;
  if v_total = 0 then raise exception 'no_contacts'; end if;
  select count(*) into v_known from public.fcrm_contacts where user_id = v_user and in_phone;

  -- Reconocer los ya cargados: 1) nombre y teléfono, 2) teléfono (renombrado), 3) nombre (cambió el número)
  for v_pass in 1..3 loop
    for r in select * from pg_temp.incoming where contact_id is null order by n loop
      select c.id into v_id from public.fcrm_contacts c
      where c.user_id = v_user and c.id <> all (v_claimed)
        and (v_pass = 2 or c.name = r.name)
        and (v_pass = 3 or c.phone_keys && r.keys)
      order by c.in_phone desc, c.id limit 1;
      if v_id is not null then
        v_claimed := v_claimed || v_id;
        update pg_temp.incoming set contact_id = v_id where n = r.n;
      end if;
    end loop;
  end loop;

  update public.fcrm_contacts c set name = i.name, phones = i.phones, phone_keys = i.keys, in_phone = true
    from pg_temp.incoming i where c.id = i.contact_id;

  -- Si llegó menos de la mitad, seguramente la lectura falló: no se da de baja a nadie.
  if v_total * 2 >= v_known then
    update public.fcrm_contacts c set in_phone = false
      where c.user_id = v_user and c.in_phone and c.id <> all (v_claimed);
    get diagnostics v_removed = row_count;
  end if;

  insert into public.fcrm_contacts (user_id, name, phones, phone_keys, added_on, interval_days)
    select v_user, name, phones, keys, v_today, v_days from pg_temp.incoming where contact_id is null;
  get diagnostics v_added = row_count;

  update public.fcrm_settings set last_sync_at = now() where user_id = v_user;
  return json_build_object('total', v_total, 'nuevos', v_added, 'quitados', v_removed);
end $$;

-- No avisar de los que se cambiaron por otro hoy.
create or replace function public.fcrm_claim_due_reminders() returns table (user_id uuid, contact_id uuid, name text, days int, talked boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare s record;
begin
  for s in
    select st.user_id, st.max_per_day, (now() at time zone st.timezone)::date as today
    from public.fcrm_settings st
    where extract(hour from now() at time zone st.timezone) >= st.notify_hour
      and st.last_reminded_on is distinct from (now() at time zone st.timezone)::date
      and exists (select 1 from public.fcrm_push_subscriptions p where p.user_id = st.user_id)
    for update
  loop
    update public.fcrm_settings st set last_reminded_on = s.today where st.user_id = s.user_id;
    return query
      with due as (
        select c.id from public.fcrm_contacts c
        where c.user_id = s.user_id and c.in_phone and not c.paused
          and c.skipped_on is distinct from s.today
          and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= s.today
        order by (s.today - coalesce(c.last_talked_on, c.added_on) - c.interval_days)::numeric / c.interval_days desc,
          c.last_notified_at nulls first, c.name
        limit s.max_per_day
      )
      update public.fcrm_contacts c set last_notified_at = now() from due where c.id = due.id
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null;
  end loop;
end $$;

-- Cambia el plazo por defecto. Con p_apply, también a los contactos que tenían el anterior.
create function public.fcrm_set_default_days(p_days int, p_apply boolean) returns int
language plpgsql set search_path = '' as $$
declare v_old int; v_count int := 0;
begin
  select default_days into v_old from public.fcrm_settings where user_id = auth.uid() for update;
  if v_old is null then raise exception 'unauthorized'; end if;
  update public.fcrm_settings set default_days = p_days where user_id = auth.uid();
  if p_apply then
    update public.fcrm_contacts set interval_days = p_days where user_id = auth.uid() and interval_days = v_old;
    get diagnostics v_count = row_count;
  end if;
  return v_count;
end $$;

-- Saca a alguien de los pendientes de hoy y devuelve al siguiente más grave que no se haya avisado hoy.
-- Si no queda nadie, devuelve null y no cambia nada.
create function public.fcrm_swap(p_contact uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_today date; v_tz text; v_next uuid;
begin
  select timezone, (now() at time zone timezone)::date into v_tz, v_today
    from public.fcrm_settings where user_id = auth.uid();
  if v_today is null then raise exception 'unauthorized'; end if;
  select c.id into v_next from public.fcrm_contacts c
    where c.user_id = auth.uid() and c.id <> p_contact and c.in_phone and not c.paused
      and c.skipped_on is distinct from v_today
      and (c.last_notified_at at time zone v_tz)::date is distinct from v_today
      and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= v_today
    order by (v_today - coalesce(c.last_talked_on, c.added_on) - c.interval_days)::numeric / c.interval_days desc,
      c.last_notified_at nulls first, c.name
    limit 1;
  if v_next is null then return null; end if;
  update public.fcrm_contacts set skipped_on = v_today where id = p_contact and user_id = auth.uid();
  if not found then raise exception 'not_found'; end if;
  update public.fcrm_contacts set last_notified_at = now() where id = v_next;
  return v_next;
end $$;

revoke execute on function public.fcrm_set_default_days(int, boolean), public.fcrm_swap(uuid) from public, anon;
grant execute on function public.fcrm_set_default_days(int, boolean), public.fcrm_swap(uuid) to authenticated;
