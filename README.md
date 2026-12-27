# FCRM

App web instalable, de uso personal: avisa cuando pasa demasiado tiempo sin hablar con un contacto.
El plazo por defecto (30 días) se cambia en Ajustes, y también por contacto. El registro es manual ("Ya hablamos"):
iOS no permite leer la actividad de WhatsApp.

## Cómo funciona

- **App**: React + Vite, publicada en GitHub Pages (`.github/workflows/deploy.yml`).
- **Datos**: Supabase, compartiendo proyecto con otra app. Todo lleva prefijo `fcrm_`.
  Solo entran las cuentas con fila en `fcrm_settings`, que se carga a mano.
- **Contactos**: Safari no da acceso a ellos. Un atajo del iPhone (`scripts/build-shortcut.py`) manda los
  contactos de a uno (`fcrm_sync_part`) y al final los aplica (`fcrm_sync_finish`), y las automatizaciones de Atajos lo ejecutan solo. Los nuevos entran
  con el plazo por defecto, los renombrados conservan su plazo y los borrados se ocultan sin perder el historial.
- **Avisos**: `pg_cron` llama cada hora a la función `fcrm-remind`. La base elige a quién avisar una vez por día,
  por gravedad (días de atraso / plazo), hasta el máximo configurado.
  Los cumpleaños avisan aparte, sin contar para ese máximo, salvo los omitidos.

## Desarrollo

```
npm install
npm run dev
npm test          # lógica de plazos y teléfonos
npm run test:db   # migración, sincronización, avisos y permisos en un Postgres temporal
```

## Publicar

1. Aplicar, en orden, los archivos de `supabase/migrations/`. No usar `supabase db push`: el historial de
   migraciones del proyecto es de la otra app.
2. Cargar en Vault `fcrm_functions_url` (`https://REF.supabase.co/functions/v1`) y `fcrm_cron_secret`.
3. Cargar los secretos de la función: `FCRM_VAPID_PUBLIC_KEY`, `FCRM_VAPID_PRIVATE_KEY`, `FCRM_VAPID_SUBJECT`
   y `FCRM_CRON_SECRET`.
4. `supabase functions deploy fcrm-remind --use-api --no-verify-jwt --project-ref REF`
5. Habilitar la cuenta: `insert into fcrm_settings (user_id) select id from auth.users where email = '...'`
6. Generar el atajo: `scripts/build-shortcut.py URL ANON_KEY`
7. Cargar los secretos `VITE_*` en el repo de GitHub, activar Pages y hacer push a `main`.
