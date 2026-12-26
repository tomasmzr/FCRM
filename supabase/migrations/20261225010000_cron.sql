-- Cada hora llama a la Edge Function "fcrm-remind"; la base decide si ya toca avisar.
-- Usa dos secretos de Vault que se cargan al publicar: fcrm_functions_url y fcrm_cron_secret.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('fcrm-remind', '0 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'fcrm_functions_url') || '/fcrm-remind',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'fcrm_cron_secret')),
    body := '{}'::jsonb
  );
$$);
