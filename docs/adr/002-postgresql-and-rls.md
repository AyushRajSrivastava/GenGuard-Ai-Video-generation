# ADR 002: Database — PostgreSQL with Least-Privilege Roles and FORCE RLS

- **Status:** Accepted
- **Problem:** Job records and credit ledgers require ACID transactions and strong tenant isolation even if application code misses an ownership check.
- **Decision:** Use PostgreSQL 16 with `node-postgres` (`pg`), plain SQL migrations, three separate roles (`migrator_role` owner, non-owner `api_role`, non-owner `worker_role`), and `ENABLE` + `FORCE ROW LEVEL SECURITY` with per-transaction `SET LOCAL`.
- **Alternatives considered:** SQLite (no RLS, poor concurrency), ORM-only tenant filters (single point of failure if one query forgets `WHERE user_id = ?`), single DB superuser role (violates least privilege).
- **Failure behaviour:** If `app.current_user_id` is unset in an `api_role` transaction, RLS denies rows by default (fail-closed).
- **Verification:** SQL isolation script (`security/scripts/test-rls.sql`) and Supertest cross-user tests.
