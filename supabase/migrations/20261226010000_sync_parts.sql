-- iOS no logra mostrar el permiso para compartir cientos de contactos en un solo envío: el atajo los manda
-- de a uno y al final llama a fcrm_sync_finish. Si se corta antes, no se aplica nada.
create table public.fcrm_sync_parts (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  run text not null,
  contacts text not null,
  created_at timestamptz not null default now()
);
create index fcrm_sync_parts_run on public.fcrm_sync_parts (user_id, run);
alter table public.fcrm_sync_parts enable row level security;  -- sin políticas: solo la usan las funciones
revoke all on public.fcrm_sync_parts from anon, authenticated;

create function public.fcrm_sync_part(p_token text, p_run text, p_contacts text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_user uuid;
begin
  select user_id into v_user from public.fcrm_settings
    where sync_token_hash = encode(sha256(p_token::bytea), 'hex');
  if v_user is null then raise exception 'invalid_token'; end if;
  insert into public.fcrm_sync_parts (user_id, run, contacts) values (v_user, p_run, p_contacts);
  return true;
end $$;

create function public.fcrm_sync_finish(p_token text, p_run text) returns json
language plpgsql security definer set search_path = '' as $$
declare v_user uuid; v_all text; v_result json;
begin
  select user_id into v_user from public.fcrm_settings
    where sync_token_hash = encode(sha256(p_token::bytea), 'hex');
  if v_user is null then raise exception 'invalid_token'; end if;
  select string_agg(contacts, '' order by id) into v_all
    from public.fcrm_sync_parts where user_id = v_user and run = p_run;
  v_result := public.fcrm_sync_contacts(p_token, coalesce(v_all, ''));
  delete from public.fcrm_sync_parts
    where user_id = v_user and (run = p_run or created_at < now() - interval '1 day');
  return v_result;
end $$;

revoke execute on function public.fcrm_sync_part(text, text, text), public.fcrm_sync_finish(text, text) from public;
grant execute on function public.fcrm_sync_part(text, text, text), public.fcrm_sync_finish(text, text) to anon, authenticated;
