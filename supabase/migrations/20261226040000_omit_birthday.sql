-- Cumpleaños omitidos: ese día no se avisa y la persona cuenta como cualquier otra para hablar.
alter table public.fcrm_contacts add column birthday_omitted boolean not null default false;

create or replace function public.fcrm_claim_due_reminders() returns table (user_id uuid, contact_id uuid, name text, days int, talked boolean, birthday boolean)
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
      where c.user_id = s.user_id and c.in_phone and not c.birthday_omitted and public.fcrm_is_birthday(c.birthday, s.today)
        and c.last_talked_on is distinct from s.today
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null, true;
    return query
      with due as (
        select c.id from public.fcrm_contacts c
        where c.user_id = s.user_id and c.in_phone and not c.paused
          and c.skipped_on is distinct from s.today
          and (c.birthday_omitted or not public.fcrm_is_birthday(c.birthday, s.today))
          and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= s.today
        order by (s.today - coalesce(c.last_talked_on, c.added_on) - c.interval_days)::numeric / c.interval_days desc,
          c.last_notified_at nulls first, c.name
        limit s.max_per_day
      )
      update public.fcrm_contacts c set last_notified_at = now() from due where c.id = due.id
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null, false;
  end loop;
end $$;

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
      and (c.birthday_omitted or not public.fcrm_is_birthday(c.birthday, v_today))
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
