-- Prioridad de los avisos: atraso relativo al plazo (días de atraso / plazo), no absoluto.
-- 2 días sobre 7 es más grave que 30 sobre 365. A igual gravedad, primero el avisado hace más tiempo.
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
          and coalesce(c.last_talked_on, c.added_on) + c.interval_days <= s.today
        order by (s.today - coalesce(c.last_talked_on, c.added_on) - c.interval_days)::numeric / c.interval_days desc,
          c.last_notified_at nulls first, c.name
        limit s.max_per_day
      )
      update public.fcrm_contacts c set last_notified_at = now() from due where c.id = due.id
      returning c.user_id, c.id, c.name, s.today - coalesce(c.last_talked_on, c.added_on), c.last_talked_on is not null;
  end loop;
end $$;
