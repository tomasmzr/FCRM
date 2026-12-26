-- Cumpleaños: se leen del iPhone y avisan aparte, sin contar para el máximo de personas por día.
alter table public.fcrm_contacts add column birthday text check (birthday ~ '^\d\d-\d\d$');  -- MM-DD, sin año

-- Acepta 1990-03-05 (con o sin hora) y fechas con el mes en letras, en español o inglés.
-- Devuelve null si no la entiende. "05/03/90" se descarta a propósito: es ambigua.
create function public.fcrm_parse_birthday(p text) returns text
language plpgsql immutable set search_path = '' as $$
declare v_month int; v_day int; v_mon text; m text[];
begin
  m := regexp_match(p, '^\s*\d{4}-(\d\d)-(\d\d)');
  if m is not null then
    v_month := m[1]::int; v_day := m[2]::int;
  else
    v_mon := (regexp_match(lower(p), '\m(ene|jan|feb|mar|abr|apr|may|jun|jul|ago|aug|se[pt]|oct|nov|dic|dec)'))[1];
    v_month := case when v_mon in ('ene','jan') then 1 when v_mon = 'feb' then 2 when v_mon = 'mar' then 3
      when v_mon in ('abr','apr') then 4 when v_mon = 'may' then 5 when v_mon = 'jun' then 6 when v_mon = 'jul' then 7
      when v_mon in ('ago','aug') then 8 when v_mon in ('sep','set') then 9 when v_mon = 'oct' then 10
      when v_mon = 'nov' then 11 when v_mon in ('dic','dec') then 12 end;
    v_day := (regexp_match(p, '\m(\d{1,2})\M'))[1]::int;
  end if;
  if v_month is null or v_day is null then return null; end if;
  return to_char(make_date(2000, v_month, v_day), 'MM-DD');  -- 2000 es bisiesto: admite 29/2
exception when datetime_field_overflow then return null;
end $$;

-- Los del 29/2 se festejan el 28 en años no bisiestos.
create function public.fcrm_is_birthday(p_birthday text, p_day date) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(p_birthday = to_char(p_day, 'MM-DD')
    or (p_birthday = '02-29' and to_char(p_day, 'MM-DD') = '02-28' and to_char(p_day + 1, 'MM-DD') = '03-01'), false)
$$;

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
    select btrim(split_part(rec, '@@P@@', 1), E' \t\r\n') as name,
      split_part(split_part(rec, '@@P@@', 2), '@@B@@', 1) as tel,
      rec like '%@@B@@%' as has_b,
      btrim(split_part(rec, '@@B@@', 2), E' \t\r\n') as b
    from unnest(string_to_array(p_contacts, '@@C@@')) as rec
  ), clean as (
    select raw.name, raw.has_b, raw.b,
      array(select distinct btrim(p, E' \t\r') from unnest(string_to_array(raw.tel, E'\n')) p
            where p ~ '\d' order by 1) as phones
    from raw
  ), parsed as (
    select name, phones, max(public.fcrm_parse_birthday(b)) as birthday,
      bool_and(not has_b) as no_b, max(nullif(b, '')) as raw_b
    from clean group by name, phones
  )
  select row_number() over (order by name, phones) as n,
    coalesce(nullif(name, ''), phones[1]) as name, phones,
    array(select distinct right(regexp_replace(p, '\D', '', 'g'), 10) from unnest(phones) p) as keys,
    birthday,
    birthday is null and raw_b is not null as unread,
    no_b or (birthday is null and raw_b is not null) as keep_birthday,  -- no vino o no se entendió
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

  update public.fcrm_contacts c set name = i.name, phones = i.phones, phone_keys = i.keys, in_phone = true,
      birthday = case when i.keep_birthday then c.birthday else i.birthday end
    from pg_temp.incoming i where c.id = i.contact_id;

  -- Si llegó menos de la mitad, seguramente la lectura falló: no se da de baja a nadie.
  if v_total * 2 >= v_known then
    update public.fcrm_contacts c set in_phone = false
      where c.user_id = v_user and c.in_phone and c.id <> all (v_claimed);
    get diagnostics v_removed = row_count;
  end if;

  insert into public.fcrm_contacts (user_id, name, phones, phone_keys, added_on, interval_days, birthday)
    select v_user, name, phones, keys, v_today, v_days, birthday from pg_temp.incoming where contact_id is null;
  get diagnostics v_added = row_count;

  update public.fcrm_settings set last_sync_at = now() where user_id = v_user;
  return json_build_object('total', v_total, 'nuevos', v_added, 'quitados', v_removed,
    'cumples', (select count(birthday) from pg_temp.incoming),
    'cumples_sin_leer', (select count(*) from pg_temp.incoming where unread));
end $$;

drop function public.fcrm_claim_due_reminders();
create function public.fcrm_claim_due_reminders() returns table (user_id uuid, contact_id uuid, name text, days int, talked boolean, birthday boolean)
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
    -- Cumpleaños: todos, también los pausados, y sin contar para el máximo del día.
    return query
      update public.fcrm_contacts c set last_notified_at = now()
      where c.user_id = s.user_id and c.in_phone and public.fcrm_is_birthday(c.birthday, s.today)
        and c.last_talked_on is distinct from s.today
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null, true;
    return query
      with due as (
        select c.id from public.fcrm_contacts c
        where c.user_id = s.user_id and c.in_phone and not c.paused
          and c.skipped_on is distinct from s.today
          and not public.fcrm_is_birthday(c.birthday, s.today)
          and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= s.today
        order by (s.today - coalesce(c.last_talked_on, c.added_on) - c.interval_days)::numeric / c.interval_days desc,
          c.last_notified_at nulls first, c.name
        limit s.max_per_day
      )
      update public.fcrm_contacts c set last_notified_at = now() from due where c.id = due.id
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null, false;
  end loop;
end $$;
revoke execute on function public.fcrm_claim_due_reminders() from public, anon, authenticated;
grant execute on function public.fcrm_claim_due_reminders() to service_role;

create or replace function public.fcrm_swap(p_contact uuid) returns uuid
language plpgsql set search_path = '' as $$
declare v_today date; v_tz text; v_next uuid;
begin
  select timezone, (now() at time zone timezone)::date into v_tz, v_today
    from public.fcrm_settings where user_id = auth.uid();
  if v_today is null then raise exception 'unauthorized'; end if;
  select c.id into v_next from public.fcrm_contacts c
    where c.user_id = auth.uid() and c.id <> p_contact and c.in_phone and not c.paused
      and c.skipped_on is distinct from v_today
      and not public.fcrm_is_birthday(c.birthday, v_today)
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
