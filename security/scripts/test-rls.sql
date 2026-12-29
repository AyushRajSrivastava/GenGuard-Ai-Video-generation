-- security/scripts/test-rls.sql
-- Run against the running PostgreSQL container once Docker Compose is up:
--   docker compose exec -T postgres psql -U api_role -d edxso_studio < security/scripts/test-rls.sql
-- Checks:
--   1. Role attributes (no SUPERUSER, no BYPASSRLS)
--   2. FORCE ROW LEVEL SECURITY enabled on tenant tables
--   3. Cross-user isolation fails closed when app.current_user_id is unset or set to Bob

\echo '=== 1. Role privilege check (must show rolsuper=f, rolbypassrls=f for api_role & worker_role) ==='
SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls
FROM pg_roles
WHERE rolname IN ('migrator_role', 'api_role', 'worker_role')
ORDER BY rolname;

\echo '=== 2. Table RLS flags (must show rowsecurity=t and forcerowsecurity=t) ==='
SELECT relname, relrowsecurity, relforcerowsecurity
FROM pg_class c
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND relname IN ('users', 'credits_accounts', 'jobs', 'credit_ledger', 'audit_events')
ORDER BY relname;

\echo '=== 3. Fail-closed check with NO user context (must return 0 rows) ==='
SELECT COUNT(*) AS visible_jobs_without_context FROM jobs;
SELECT COUNT(*) AS visible_credits_without_context FROM credits_accounts;
SELECT COUNT(*) AS visible_ledger_without_context FROM credit_ledger;

\echo '=== 4. Cross-user isolation check with dummy user UUID (must return 0 rows) ==='
BEGIN;
SELECT set_config('app.current_user_id', '00000000-0000-0000-0000-000000000001', true);
SELECT set_config('app.current_user_role', 'user', true);
SELECT COUNT(*) AS visible_jobs_for_unrelated_uuid FROM jobs;
COMMIT;
