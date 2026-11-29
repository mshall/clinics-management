#!/usr/bin/env bash
# Private Playwright stack: own database (kiorly_e2e_erx on the local 5433 cluster), API :3041, web :5241 (+ :5285 for the nurse-open project),
# Kiorex flag-snapshot fixture :4141 (every launch gate satisfied, fixture only). Never touches the shared dev DB or the 3010/5174 ports.
# Usage: bash scripts/e2e-private-stack.sh            (starts everything, Ctrl+C stops)
# Then, in another shell (DATABASE_URL must point at the SAME private DB because several specs use Prisma fixtures):
#   export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/kiorly_e2e_erx?schema=public"
#   cd apps/web && PLAYWRIGHT_NO_SERVER=1 PLAYWRIGHT_BASE_URL=http://localhost:5241 NURSE_OPEN_URL=http://localhost:5285 npx playwright test --project=chromium cl03-rx-verify
# The API keeps per-IP signup/OTP counters in memory: restart the stack between large spec groups.
set -euo pipefail
cd "$(dirname "$0")/.."
export PATH="/Users/postgres/bin:$PATH"
DB=kiorly_e2e_erx
export DATABASE_URL="postgresql://postgres:postgres@127.0.0.1:5433/$DB?schema=public"
export NODE_ENV=development
if ! psql -h 127.0.0.1 -p 5433 -U postgres -d postgres -tAc "select 1 from pg_database where datname='$DB'" | grep -q 1; then
  createdb -h 127.0.0.1 -p 5433 -U postgres "$DB"
  (cd apps/api && npx prisma migrate deploy && PRISMA_SEED_ENSURE_DEMO_PASSWORDS=true npm run db:seed && npm run db:seed:nurse)
fi
(cd apps/api && npx prisma migrate deploy >/dev/null && npm run build >/dev/null)
(cd apps/web && NURSE_E2E_FLAGS_PORT=4141 NURSE_E2E_LOCKED_FLAGS= npx tsx e2e/support/nurse-flag-snapshot-server.ts) &
sleep 2
(cd apps/api && PORT=3041 API_PORT=3041 APP_WEB_URL=http://localhost:5241 KIOREX_CONTROL_PLANE_URL=http://127.0.0.1:4141 KIOREX_FLAGS_SECRET=e2e_flags_secret KIOREX_FLAGS_POLL_MS=1000 node --enable-source-maps dist/src/main.js) &
(cd apps/web && API_PROXY_TARGET=http://127.0.0.1:3041 VITE_DEV_API_PORT=3041 npx vite --port 5241 --strictPort --host localhost) &
(cd apps/web && API_PROXY_TARGET=http://127.0.0.1:3041 VITE_DEV_API_PORT=3041 npx vite --port 5285 --strictPort --host localhost) &
wait
