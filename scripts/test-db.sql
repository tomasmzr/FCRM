insert into auth.users (id) values ('00000000-0000-0000-0000-000000000001');
insert into public.fcrm_settings (user_id) values ('00000000-0000-0000-0000-000000000001');
insert into auth.users (id) values ('00000000-0000-0000-0000-000000000002');

set test.uid = '00000000-0000-0000-0000-000000000001';
do $$
declare t text; j json; c record; n int; today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  t := public.fcrm_rotate_sync_token();
  begin
    perform public.fcrm_sync_contacts('mala', '@@C@@X@@P@@1'); raise exception 'FALLA: aceptó una clave mala';
  exception when others then if sqlerrm <> 'invalid_token' then raise; end if; end;

  -- alta: 30 días por defecto; duplicado exacto se ignora; teléfono compartido no fusiona
  j := public.fcrm_sync_contacts(t, E'@@C@@Ana@@P@@+54 9 11 1111-1111\n+54 9 11 9999-9999@@C@@Beto@@P@@11 2222-2222@@C@@Beto@@P@@11 2222-2222@@C@@Caro@@P@@11 2222-2222@@C@@Sin Tel@@P@@@@C@@@@P@@');
  assert (j->>'total')::int = 4 and (j->>'nuevos')::int = 4, j::text;
  assert (select bool_and(interval_days = 30 and added_on = today and last_talked_on is null) from public.fcrm_contacts);
  assert (select cardinality(phones) from public.fcrm_contacts where name = 'Ana') = 2;

  -- repetir no cambia nada
  j := public.fcrm_sync_contacts(t, E'@@C@@Ana@@P@@+54 9 11 1111-1111\n+54 9 11 9999-9999@@C@@Beto@@P@@11 2222-2222@@C@@Caro@@P@@11 2222-2222@@C@@Sin Tel@@P@@');
  assert (j->>'nuevos')::int = 0 and (j->>'quitados')::int = 0, j::text;

  -- renombrar, cambiar número, agregar y borrar conservan lo configurado
  update public.fcrm_contacts set interval_days = 7 where name = 'Ana';
  update public.fcrm_contacts set interval_days = 90 where name = 'Sin Tel';
  j := public.fcrm_sync_contacts(t, E'@@C@@Anita@@P@@1111111111@@C@@Beto@@P@@11 2222-2222@@C@@Sin Tel@@P@@11 5555-5555@@C@@Dani@@P@@+598 99 123 456');
  assert (j->>'nuevos')::int = 1 and (j->>'quitados')::int = 1, j::text;
  assert (select interval_days from public.fcrm_contacts where name = 'Anita') = 7;
  assert (select interval_days from public.fcrm_contacts where name = 'Sin Tel') = 90;
  assert not (select in_phone from public.fcrm_contacts where name = 'Caro');

  -- lectura parcial: no da de baja; vacía: error
  j := public.fcrm_sync_contacts(t, '@@C@@Beto@@P@@11 2222-2222');
  assert (j->>'quitados')::int = 0, j::text;
  begin
    perform public.fcrm_sync_contacts(t, ''); raise exception 'FALLA: aceptó lista vacía';
  exception when others then if sqlerrm <> 'no_contacts' then raise; end if; end;

  -- avisos: sin dispositivo no consume el día
  update public.fcrm_settings set notify_hour = 0, max_per_day = 1 where true;
  update public.fcrm_contacts set last_talked_on = today - 7 where name = 'Anita';
  update public.fcrm_contacts set last_talked_on = today - 29 where name = 'Beto';
  update public.fcrm_contacts set added_on = today - 40 where name = 'Dani';
  select count(*) into n from public.fcrm_claim_due_reminders(); assert n = 0;
  insert into public.fcrm_push_subscriptions (endpoint, p256dh, auth) values ('x', 'x', 'x');
  select * into c from public.fcrm_claim_due_reminders(); assert c.name = 'Dani' and c.days = 40 and not c.talked, c::text;
  select count(*) into n from public.fcrm_claim_due_reminders(); assert n = 0;      -- una vez por día
  -- gravedad = atraso / plazo: 2 días sobre 7 le gana a 30 sobre 365
  update public.fcrm_contacts set paused = true where name = 'Dani';
  update public.fcrm_contacts set interval_days = 7, last_talked_on = today - 9 where name = 'Anita';
  update public.fcrm_contacts set interval_days = 365, last_talked_on = today - 395 where name = 'Beto';
  for n in 1..2 loop  -- insiste con el más grave aunque ya lo haya avisado
    update public.fcrm_settings set last_reminded_on = today - 1 where true;
    select * into c from public.fcrm_claim_due_reminders(); assert c.name = 'Anita' and c.days = 9, c::text;
  end loop;
  -- misma gravedad: se turnan
  update public.fcrm_contacts set interval_days = 14, last_talked_on = today - 18 where name = 'Beto';
  update public.fcrm_settings set last_reminded_on = today - 1 where true;
  update public.fcrm_contacts set last_notified_at = now() - interval '1 day' where name = 'Beto';
  select * into c from public.fcrm_claim_due_reminders(); assert c.name = 'Beto', c::text;
  -- ni pausados ni los que no vencieron
  update public.fcrm_contacts set last_talked_on = today - 13 where name = 'Beto';
  update public.fcrm_settings set last_reminded_on = today - 1, max_per_day = 10 where true;
  select count(*) into n from public.fcrm_claim_due_reminders(); assert n = 1;

  j := public.fcrm_sync_contacts(t, (select string_agg('@@C@@P' || g || '@@P@@+54911' || (10000000 + g), '') from generate_series(1, 2000) g));
  assert (j->>'nuevos')::int = 2000, j::text;

  -- de a uno: no cambia nada hasta terminar, y dos corridas a la vez no se mezclan
  perform public.fcrm_sync_part(t, 'a', '@@C@@P' || g || '@@P@@+54911' || (10000000 + g)) from generate_series(1, 1999) g;
  perform public.fcrm_sync_part(t, 'a', '@@C@@Nuevo@@P@@+54 9 351 555-5555');
  perform public.fcrm_sync_part(t, 'b', '@@C@@Otra corrida@@P@@1');
  assert not exists (select 1 from public.fcrm_contacts where name = 'Nuevo');
  j := public.fcrm_sync_finish(t, 'a');
  assert (j->>'total')::int = 2000 and (j->>'nuevos')::int = 1 and (j->>'quitados')::int = 1, j::text;
  assert (select interval_days from public.fcrm_contacts where name = 'Nuevo') = 30;
  assert (select count(*) from public.fcrm_sync_parts) = 1;
  begin perform public.fcrm_sync_finish(t, 'a'); raise exception 'FALLA: terminó una corrida vacía';
  exception when others then if sqlerrm <> 'no_contacts' then raise; end if; end;
  begin perform public.fcrm_sync_part('mala', 'a', 'x'); raise exception 'FALLA: aceptó una clave mala';
  exception when others then if sqlerrm <> 'invalid_token' then raise; end if; end;
end $$;

-- permisos
grant usage on schema public, auth to anon, authenticated;
set role anon; set test.uid = '';
do $$ declare n int; begin
  begin select count(*) into n from public.fcrm_contacts; raise exception 'FALLA: anon puede leer contactos';
  exception when insufficient_privilege then null; end;
  begin perform public.fcrm_claim_due_reminders(); raise exception 'FALLA: anon puede pedir avisos';
  exception when insufficient_privilege then null; end;
end $$;
reset role; set role authenticated; set test.uid = '00000000-0000-0000-0000-000000000001';
do $$ begin
  assert (select count(*) from public.fcrm_contacts) > 0, 'FALLA: el dueño no ve sus contactos';
end $$;
-- plazo por defecto y "cambiar a otro", con los permisos reales del dueño
do $$ declare n int; a uuid; b uuid; d uuid; today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
begin
  update public.fcrm_contacts set interval_days = 45 where name = 'P1';
  n := public.fcrm_set_default_days(60, false); assert n = 0;
  assert (select interval_days from public.fcrm_contacts where name = 'P2') = 30;
  n := public.fcrm_set_default_days(30, false);
  n := public.fcrm_set_default_days(60, true); assert n > 1000, n::text;
  assert (select interval_days from public.fcrm_contacts where name = 'P2') = 60;
  assert (select interval_days from public.fcrm_contacts where name = 'P1') = 45;

  update public.fcrm_contacts set last_talked_on = today where true;
  update public.fcrm_contacts set last_talked_on = today - 200, last_notified_at = now() where name = 'P2' returning id into a;
  update public.fcrm_contacts set last_talked_on = today - 190, last_notified_at = now() where name = 'P3';
  update public.fcrm_contacts set last_talked_on = today - 100 where name = 'P4' returning id into b;
  d := public.fcrm_swap(a); assert d = b, 'tenía que tocar P4 y no P3, ya avisado hoy';
  assert (select skipped_on from public.fcrm_contacts where id = a) = today;
  assert public.fcrm_swap(b) is null;
  assert (select skipped_on from public.fcrm_contacts where id = b) is null, 'sin reemplazo no se saltea';
end $$;
reset role;
do $$ declare names text[]; t text; begin
  update public.fcrm_settings set last_reminded_on = null where true;
  select array_agg(name order by name) into names from public.fcrm_claim_due_reminders();
  assert names = '{P3,P4}', names::text;
  t := public.fcrm_rotate_sync_token();
  perform public.fcrm_sync_part(t, 'z', '@@C@@Con defecto@@P@@+54 9 341 444-4444');
  perform public.fcrm_sync_finish(t, 'z');
  assert (select interval_days from public.fcrm_contacts where name = 'Con defecto') = 60;
end $$;
-- cumpleaños
do $$ declare t text; j json; n int; names text[]; w uuid; today date := (now() at time zone 'America/Argentina/Buenos_Aires')::date;
  hoy text := to_char(today, 'YYYY-MM-DD');
begin
  assert public.fcrm_parse_birthday('1990-03-05') = '03-05' and public.fcrm_parse_birthday('1604-02-29T00:00:00-03:00') = '02-29';
  assert public.fcrm_parse_birthday('5 mar 1990, 00:00') = '03-05' and public.fcrm_parse_birthday('5 de marzo de 1990') = '03-05';
  assert public.fcrm_parse_birthday('Mar 5, 1990 at 12:00 AM') = '03-05' and public.fcrm_parse_birthday('12 sept 1980') = '09-12';
  assert public.fcrm_parse_birthday('05/03/1990') is null and public.fcrm_parse_birthday('') is null and public.fcrm_parse_birthday('1990-02-31') is null;
  assert public.fcrm_is_birthday('02-29', '2027-02-28') and not public.fcrm_is_birthday('02-29', '2028-02-28') and public.fcrm_is_birthday('02-29', '2028-02-29');
  assert not public.fcrm_is_birthday(null, today);

  delete from public.fcrm_contacts where true;
  t := public.fcrm_rotate_sync_token();
  j := public.fcrm_sync_contacts(t, '@@C@@Cumple@@P@@+54 11 1@@B@@' || hoy || '@@C@@Pausado@@P@@+54 11 2@@B@@' || hoy
    || '@@C@@Vence A@@P@@+54 11 3@@B@@@@C@@Vence B@@P@@+54 11 4@@B@@05/03/1990');
  assert (j->>'cumples')::int = 2 and (j->>'cumples_sin_leer')::int = 1 and (j->>'nuevos')::int = 4, j::text;
  assert (select phones from public.fcrm_contacts where name = 'Cumple') = '{+54 11 1}';
  -- el atajo viejo (sin fecha) no borra las cargadas; vacía sí
  perform public.fcrm_sync_contacts(t, '@@C@@Cumple@@P@@+54 11 1@@C@@Pausado@@P@@+54 11 2@@C@@Vence A@@P@@+54 11 3@@C@@Vence B@@P@@+54 11 4');
  assert (select count(birthday) from public.fcrm_contacts) = 2;

  update public.fcrm_contacts set paused = true where name = 'Pausado';
  update public.fcrm_contacts set last_talked_on = today - 300 where name in ('Cumple', 'Vence A');
  update public.fcrm_contacts set last_talked_on = today - 200 where name = 'Vence B';
  update public.fcrm_settings set last_reminded_on = null, max_per_day = 1 where true;
  select array_agg(name || ':' || birthday order by name) into names from public.fcrm_claim_due_reminders();
  assert names = '{Cumple:true,Pausado:true,"Vence A:false"}', names::text;  -- 2 cumpleaños + 1 del límite
  select count(*) into n from public.fcrm_claim_due_reminders(); assert n = 0;
  select id into w from public.fcrm_contacts where name = 'Vence A';
  assert public.fcrm_swap(w) = (select id from public.fcrm_contacts where name = 'Vence B');
  -- ya hablaron hoy: no se avisa
  update public.fcrm_contacts set last_talked_on = today where name = 'Cumple';
  update public.fcrm_settings set last_reminded_on = null where true;
  assert not exists (select 1 from public.fcrm_claim_due_reminders() where name = 'Cumple');
  -- omitidos: sin aviso de cumpleaños, pero si están vencidos avisan como cualquiera
  update public.fcrm_contacts set birthday_omitted = true, last_talked_on = today - 300, skipped_on = null where birthday is not null;
  update public.fcrm_contacts set last_talked_on = today where birthday is null;
  update public.fcrm_settings set last_reminded_on = null, max_per_day = 10 where true;
  select array_agg(name || ':' || birthday order by name) into names from public.fcrm_claim_due_reminders();
  assert names = '{Cumple:false}', names::text;  -- Pausado sigue pausado
  -- la sincronización no los vuelve a incluir
  perform public.fcrm_sync_contacts(t, '@@C@@Cumple@@P@@+54 11 1@@B@@' || hoy);
  assert (select birthday_omitted from public.fcrm_contacts where name = 'Cumple');
end $$;
set role authenticated;
set test.uid = '00000000-0000-0000-0000-000000000002';
do $$ begin
  begin perform public.fcrm_set_default_days(5, true); raise exception 'FALLA: usuario no habilitado cambió el plazo';
  exception when others then if sqlerrm <> 'unauthorized' then raise; end if; end;
  assert (select count(*) from public.fcrm_contacts) = 0, 'FALLA: otro usuario ve contactos';
  begin insert into public.fcrm_contacts (name) values ('x'); raise exception 'FALLA: usuario no habilitado pudo escribir';
  exception when insufficient_privilege then null; end;
  begin perform public.fcrm_rotate_sync_token(); raise exception 'FALLA: usuario no habilitado obtuvo clave';
  exception when others then if sqlerrm <> 'unauthorized' then raise; end if; end;
end $$;
\echo Base: todas las pruebas pasaron
