#!/bin/sh
set -eu

# Creates three least-privilege PostgreSQL roles on first container initialization.
# Passwords come from environment variables supplied by Docker Compose (.env).
# - migrator_role: owns tables and runs migrations (never used by runtime API/worker)
# - api_role:      non-owner runtime role for Express API (no BYPASSRLS)
# - worker_role:   non-owner runtime role for BullMQ worker (no BYPASSRLS)

psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" \
  -v migrator_pw="$MIGRATOR_DB_PASSWORD" \
  -v api_pw="$API_DB_PASSWORD" \
  -v worker_pw="$WORKER_DB_PASSWORD" <<'EOSQL'
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'migrator_role') THEN
    CREATE ROLE migrator_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'api_role') THEN
    CREATE ROLE api_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worker_role') THEN
    CREATE ROLE worker_role LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
END
$$;

ALTER ROLE migrator_role WITH PASSWORD :'migrator_pw';
ALTER ROLE api_role WITH PASSWORD :'api_pw';
ALTER ROLE worker_role WITH PASSWORD :'worker_pw';

GRANT USAGE, CREATE ON SCHEMA public TO migrator_role;
GRANT USAGE ON SCHEMA public TO api_role, worker_role;
REVOKE CREATE ON SCHEMA public FROM PUBLIC, api_role, worker_role;
EOSQL
