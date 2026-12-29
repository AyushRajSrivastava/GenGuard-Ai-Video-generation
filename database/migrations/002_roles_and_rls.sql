-- 002_roles_and_rls.sql
-- Executed by migrator_role (owner).
-- Enforces FORCE ROW LEVEL SECURITY and strict least-privilege grants for:
--   - api_role    (non-owner, no BYPASSRLS, scoped per tx via SET LOCAL app.current_user_id)
--   - worker_role (non-owner, no BYPASSRLS, claims jobs across users, sets user_id for credits)

-- Helper functions returning NULL safely when session settings are unset (fail-closed).
CREATE OR REPLACE FUNCTION current_app_user_id() RETURNS UUID
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_id', true), '')::uuid;
$$;

CREATE OR REPLACE FUNCTION current_app_user_role() RETURNS TEXT
LANGUAGE sql STABLE AS $$
  SELECT NULLIF(current_setting('app.current_user_role', true), '');
$$;

-- Enable AND force RLS on all tenant-scoped tables (even owners obey policies during DML).
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE users FORCE ROW LEVEL SECURITY;

ALTER TABLE credits_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE credits_accounts FORCE ROW LEVEL SECURITY;

ALTER TABLE jobs ENABLE ROW LEVEL SECURITY;
ALTER TABLE jobs FORCE ROW LEVEL SECURITY;

ALTER TABLE credit_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE credit_ledger FORCE ROW LEVEL SECURITY;

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_events FORCE ROW LEVEL SECURITY;

-- Clear any prior policy definitions so migration is re-runnable.
DROP POLICY IF EXISTS users_self_or_admin_select ON users;
DROP POLICY IF EXISTS users_migrator_all ON users;

DROP POLICY IF EXISTS credits_accounts_user_select ON credits_accounts;
DROP POLICY IF EXISTS credits_accounts_user_update ON credits_accounts;
DROP POLICY IF EXISTS credits_accounts_worker_select ON credits_accounts;
DROP POLICY IF EXISTS credits_accounts_worker_update ON credits_accounts;
DROP POLICY IF EXISTS credits_accounts_migrator_insert ON credits_accounts;

DROP POLICY IF EXISTS jobs_api_select ON jobs;
DROP POLICY IF EXISTS jobs_api_insert ON jobs;
DROP POLICY IF EXISTS jobs_api_update ON jobs;
DROP POLICY IF EXISTS jobs_worker_select ON jobs;
DROP POLICY IF EXISTS jobs_worker_update ON jobs;
DROP POLICY IF EXISTS jobs_migrator_select ON jobs;

DROP POLICY IF EXISTS ledger_api_select ON credit_ledger;
DROP POLICY IF EXISTS ledger_api_insert ON credit_ledger;
DROP POLICY IF EXISTS ledger_worker_select ON credit_ledger;
DROP POLICY IF EXISTS ledger_worker_insert ON credit_ledger;
DROP POLICY IF EXISTS ledger_migrator_insert ON credit_ledger;

DROP POLICY IF EXISTS audit_api_insert ON audit_events;
DROP POLICY IF EXISTS audit_api_admin_select ON audit_events;
DROP POLICY IF EXISTS audit_worker_insert ON audit_events;

-- USERS policies
-- Note: login & signup go through narrow SECURITY DEFINER functions below.
CREATE POLICY users_self_or_admin_select ON users
  FOR SELECT TO api_role
  USING (id = current_app_user_id() OR current_app_user_role() = 'admin');

CREATE POLICY users_migrator_all ON users
  FOR ALL TO migrator_role
  USING (true) WITH CHECK (true);

-- CREDITS_ACCOUNTS policies (user-scoped for BOTH api_role and worker_role)
CREATE POLICY credits_accounts_user_select ON credits_accounts
  FOR SELECT TO api_role
  USING (user_id = current_app_user_id());

CREATE POLICY credits_accounts_user_update ON credits_accounts
  FOR UPDATE TO api_role
  USING (user_id = current_app_user_id())
  WITH CHECK (user_id = current_app_user_id());

CREATE POLICY credits_accounts_worker_select ON credits_accounts
  FOR SELECT TO worker_role
  USING (user_id = current_app_user_id());

CREATE POLICY credits_accounts_worker_update ON credits_accounts
  FOR UPDATE TO worker_role
  USING (user_id = current_app_user_id())
  WITH CHECK (user_id = current_app_user_id());

CREATE POLICY credits_accounts_migrator_insert ON credits_accounts
  FOR INSERT TO migrator_role
  WITH CHECK (user_id = current_app_user_id());

-- JOBS policies
-- api_role can ONLY see/insert/update rows belonging to current_app_user_id().
-- Even if the Express route accidentally drops its WHERE user_id = $2 check,
-- PostgreSQL FORCE RLS blocks cross-user reads!
CREATE POLICY jobs_api_select ON jobs
  FOR SELECT TO api_role
  USING (user_id = current_app_user_id());

CREATE POLICY jobs_api_insert ON jobs
  FOR INSERT TO api_role
  WITH CHECK (user_id = current_app_user_id());

CREATE POLICY jobs_api_update ON jobs
  FOR UPDATE TO api_role
  USING (user_id = current_app_user_id())
  WITH CHECK (user_id = current_app_user_id());

-- worker_role claims queued/stuck jobs across users (never inserts or deletes).
CREATE POLICY jobs_worker_select ON jobs
  FOR SELECT TO worker_role
  USING (true);

CREATE POLICY jobs_worker_update ON jobs
  FOR UPDATE TO worker_role
  USING (true) WITH CHECK (true);

CREATE POLICY jobs_migrator_select ON jobs
  FOR SELECT TO migrator_role
  USING (true);

-- CREDIT_LEDGER policies (append-only, user-scoped for BOTH api_role and worker_role)
CREATE POLICY ledger_api_select ON credit_ledger
  FOR SELECT TO api_role
  USING (user_id = current_app_user_id());

CREATE POLICY ledger_api_insert ON credit_ledger
  FOR INSERT TO api_role
  WITH CHECK (user_id = current_app_user_id());

CREATE POLICY ledger_worker_select ON credit_ledger
  FOR SELECT TO worker_role
  USING (user_id = current_app_user_id());

CREATE POLICY ledger_worker_insert ON credit_ledger
  FOR INSERT TO worker_role
  WITH CHECK (user_id = current_app_user_id());

CREATE POLICY ledger_migrator_insert ON credit_ledger
  FOR INSERT TO migrator_role
  WITH CHECK (user_id = current_app_user_id());

-- AUDIT_EVENTS policies
CREATE POLICY audit_api_insert ON audit_events
  FOR INSERT TO api_role
  WITH CHECK (true);

CREATE POLICY audit_api_admin_select ON audit_events
  FOR SELECT TO api_role
  USING (current_app_user_role() = 'admin');

CREATE POLICY audit_worker_insert ON audit_events
  FOR INSERT TO worker_role
  WITH CHECK (true);

-- Narrow SECURITY DEFINER functions for pre-auth lookup, signup, and admin summary.
-- Safe search_path prevents object shadowing.
CREATE OR REPLACE FUNCTION auth_find_user_by_email(p_email TEXT)
RETURNS TABLE (
  id UUID,
  email TEXT,
  password_hash TEXT,
  role TEXT,
  is_synthetic BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT u.id, u.email, u.password_hash, u.role, u.is_synthetic, u.created_at
  FROM users u
  WHERE lower(u.email) = lower(p_email)
  LIMIT 1;
$$;

CREATE OR REPLACE FUNCTION auth_register_user(
  p_email TEXT,
  p_password_hash TEXT,
  p_initial_credits INTEGER,
  p_is_synthetic BOOLEAN DEFAULT FALSE,
  p_role TEXT DEFAULT 'user'
)
RETURNS TABLE (
  id UUID,
  email TEXT,
  role TEXT,
  is_synthetic BOOLEAN,
  created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id UUID;
  v_email TEXT;
  v_role TEXT;
  v_is_synthetic BOOLEAN;
  v_created_at TIMESTAMPTZ;
BEGIN
  INSERT INTO users (email, password_hash, role, is_synthetic)
  VALUES (lower(p_email), p_password_hash, p_role, p_is_synthetic)
  RETURNING users.id, users.email, users.role, users.is_synthetic, users.created_at
  INTO v_user_id, v_email, v_role, v_is_synthetic, v_created_at;

  -- FORCE RLS applies even to migrator_role, so scope session context to the new user.
  PERFORM set_config('app.current_user_id', v_user_id::text, true);

  INSERT INTO credits_accounts (user_id, available_credits, reserved_credits)
  VALUES (v_user_id, p_initial_credits, 0);

  IF p_initial_credits > 0 THEN
    INSERT INTO credit_ledger (user_id, job_id, entry_type, amount, note)
    VALUES (v_user_id, NULL, 'grant', p_initial_credits, 'Initial signup credits');
  END IF;

  RETURN QUERY SELECT v_user_id, v_email, v_role, v_is_synthetic, v_created_at;
END;
$$;

CREATE OR REPLACE FUNCTION admin_get_summary()
RETURNS TABLE (
  total_users BIGINT,
  queued_jobs BIGINT,
  processing_jobs BIGINT,
  completed_jobs BIGINT,
  failed_jobs BIGINT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_app_user_role() IS DISTINCT FROM 'admin' THEN
    RAISE EXCEPTION 'Forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    (SELECT COUNT(*) FROM users)::bigint,
    (SELECT COUNT(*) FROM jobs WHERE status = 'queued')::bigint,
    (SELECT COUNT(*) FROM jobs WHERE status = 'processing')::bigint,
    (SELECT COUNT(*) FROM jobs WHERE status = 'completed')::bigint,
    (SELECT COUNT(*) FROM jobs WHERE status = 'failed')::bigint;
END;
$$;

-- Revoke default public privileges first, then grant least privilege explicitly.
REVOKE ALL ON TABLE users, credits_accounts, jobs, credit_ledger, audit_events FROM PUBLIC, api_role, worker_role;
REVOKE ALL ON FUNCTION auth_find_user_by_email(TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_register_user(TEXT, TEXT, INTEGER, BOOLEAN, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION admin_get_summary() FROM PUBLIC;

-- api_role grants
GRANT SELECT ON TABLE users TO api_role;
GRANT SELECT, UPDATE ON TABLE credits_accounts TO api_role;
GRANT SELECT, INSERT, UPDATE ON TABLE jobs TO api_role;
GRANT SELECT, INSERT ON TABLE credit_ledger TO api_role;
GRANT SELECT, INSERT ON TABLE audit_events TO api_role;
GRANT EXECUTE ON FUNCTION auth_find_user_by_email(TEXT) TO api_role;
GRANT EXECUTE ON FUNCTION auth_register_user(TEXT, TEXT, INTEGER, BOOLEAN, TEXT) TO api_role;
GRANT EXECUTE ON FUNCTION admin_get_summary() TO api_role;

-- worker_role grants (no users read, no job insert/delete, no ledger update/delete)
GRANT SELECT, UPDATE ON TABLE jobs TO worker_role;
GRANT SELECT, UPDATE ON TABLE credits_accounts TO worker_role;
GRANT SELECT, INSERT ON TABLE credit_ledger TO worker_role;
GRANT INSERT ON TABLE audit_events TO worker_role;
