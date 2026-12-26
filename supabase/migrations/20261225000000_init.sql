-- FCRM: contactos con plazo máximo sin hablar.
-- Convive con otra app en el mismo proyecto de Supabase: todo lleva prefijo fcrm_ y no se toca nada ajeno.
-- Solo entra quien tenga fila en fcrm_settings (se carga a mano al publicar); el resto no puede usarla.

create table public.fcrm_settings (
  user_id uuid primary key references auth.users (id) on delete cascade,
  notify_hour int not null default 11 check (notify_hour between 0 and 23),
  max_per_day int not null default 3 check (max_per_day between 1 and 20),
  timezone text not null default 'America/Argentina/Buenos_Aires',
  sync_token_hash text,
  last_sync_at timestamptz,
  last_reminded_on date
);

create table public.fcrm_contacts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  name text not null,
  phones text[] not null default '{}',      -- como están en el teléfono
  phone_keys text[] not null default '{}',  -- últimos 10 dígitos, para reconocerlos
  interval_days int not null default 30 check (interval_days between 1 and 3650),
  last_talked_on date,                      -- null = todavía no se registró ninguna charla
  added_on date not null default current_date,
  paused boolean not null default false,
  in_phone boolean not null default true,   -- false = se borró del teléfono (se conserva el historial)
  last_notified_at timestamptz
);
create index fcrm_contacts_user_name on public.fcrm_contacts (user_id, name);
create index fcrm_contacts_phone_keys on public.fcrm_contacts using gin (phone_keys);

create table public.fcrm_push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade default auth.uid(),
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now()
);

alter table public.fcrm_settings enable row level security;
alter table public.fcrm_contacts enable row level security;
alter table public.fcrm_push_subscriptions enable row level security;
create policy fcrm_settings_select on public.fcrm_settings for select using (user_id = auth.uid());
create policy fcrm_settings_update on public.fcrm_settings for update using (user_id = auth.uid()) with check (user_id = auth.uid());
-- fcrm_settings ya filtra por usuario: "exists" significa "estoy habilitado".
create policy fcrm_contacts_own on public.fcrm_contacts for all
  using (user_id = auth.uid() and exists (select 1 from public.fcrm_settings)) with check (user_id = auth.uid() and exists (select 1 from public.fcrm_settings));
create policy fcrm_push_own on public.fcrm_push_subscriptions for all
  using (user_id = auth.uid() and exists (select 1 from public.fcrm_settings)) with check (user_id = auth.uid() and exists (select 1 from public.fcrm_settings));

-- Clave del atajo: se muestra una sola vez y se guarda únicamente su hash.
create function public.fcrm_rotate_sync_token() returns text
language plpgsql security definer set search_path = '' as $$
declare v_token text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  update public.fcrm_settings set sync_token_hash = encode(sha256(v_token::bytea), 'hex') where user_id = auth.uid();
  if not found then raise exception 'unauthorized'; end if;
  return v_token;
end $$;

-- La llama el atajo del iPhone con TODOS los contactos en un texto:
--   @@C@@Nombre@@P@@tel1<salto>tel2@@C@@Nombre@@P@@...
create function public.fcrm_sync_contacts(p_token text, p_contacts text) returns json
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid;
  v_today date;
  v_total int;
  v_known int;
  v_added int := 0;
  v_removed int := 0;
  v_id uuid;
  v_claimed uuid[] := '{}';
  v_pass int;
  r record;
begin
  select user_id, (now() at time zone timezone)::date into v_user, v_today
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

  insert into public.fcrm_contacts (user_id, name, phones, phone_keys, added_on)
    select v_user, name, phones, keys, v_today from pg_temp.incoming where contact_id is null;
  get diagnostics v_added = row_count;

  update public.fcrm_settings set last_sync_at = now() where user_id = v_user;
  return json_build_object('total', v_total, 'nuevos', v_added, 'quitados', v_removed);
end $$;

-- Avisos del día. Solo la usa la Edge Function (service_role). Rota entre los vencidos:
-- primero los nunca avisados, después los avisados hace más tiempo.
create function public.fcrm_claim_due_reminders() returns table (user_id uuid, contact_id uuid, name text, days int, talked boolean)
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
          and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= s.today
        order by c.last_notified_at nulls first, coalesce(c.last_talked_on, c.added_on) + c.interval_days, c.name
        limit s.max_per_day
      )
      update public.fcrm_contacts c set last_notified_at = now() from due where c.id = due.id
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null;
  end loop;
end $$;

revoke execute on function public.fcrm_claim_due_reminders() from public, anon, authenticated;
revoke execute on function public.fcrm_rotate_sync_token() from public, anon;
revoke execute on function public.fcrm_sync_contacts(text, text) from public;
grant execute on function public.fcrm_claim_due_reminders() to service_role;
grant execute on function public.fcrm_rotate_sync_token() to authenticated;
grant execute on function public.fcrm_sync_contacts(text, text) to anon, authenticated;

-- Permisos explícitos: no dependen de los que el proyecto dé por defecto.
revoke all on public.fcrm_settings, public.fcrm_contacts, public.fcrm_push_subscriptions from anon, authenticated;
grant select, update on public.fcrm_settings to authenticated;
grant select, insert, update, delete on public.fcrm_contacts, public.fcrm_push_subscriptions to authenticated;
grant select, insert, update, delete on public.fcrm_settings, public.fcrm_contacts, public.fcrm_push_subscriptions to service_role;
