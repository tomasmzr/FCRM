#!/bin/bash
# Prueba la migración y la lógica en un Postgres temporal (no toca Supabase).
set -euo pipefail
cd "$(dirname "$0")/.."
D=$(mktemp -d); trap 'pg_ctl -D "$D/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$D"' EXIT
export LC_ALL=C
initdb -D "$D/db" -U postgres -A trust -E UTF8 >/dev/null
pg_ctl -D "$D/db" -o "-k $D -c listen_addresses=''" -l "$D/log" -w start >/dev/null
P="psql -h $D -U postgres -v ON_ERROR_STOP=1 -q"
$P -c "create role anon; create role authenticated; create role service_role;"
$P -f scripts/pg-test-stub.sql -f supabase/migrations/20261225000000_init.sql -f supabase/migrations/20261226000000_priority.sql -f supabase/migrations/20261226010000_sync_parts.sql -f supabase/migrations/20261226020000_default_and_swap.sql -f supabase/migrations/20261226030000_birthdays.sql -f supabase/migrations/20261226040000_omit_birthday.sql
$P -f scripts/test-db.sql
