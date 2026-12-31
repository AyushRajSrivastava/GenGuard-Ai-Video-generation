# Architecture Overview

See visual diagrams in [diagrams/](../diagrams/).

## Components

1. **edge** (`owasp/modsecurity-crs:nginx`): Single public entrypoint on port `8080`. Runs ModSecurity + OWASP CRS (paranoia level 1), security headers, IP rate limits, and routes `/` to `frontend` and `/api/*` to `api`.
2. **frontend** (React + TypeScript + Vite static build served by unprivileged Nginx): Minimal UI with login/signup, Cloudflare Turnstile test-key widget, credit balance, Generate form (with client `Idempotency-Key`), job status polling, artifact download, and admin summary view. Zero secrets in bundle; `VITE_API_BASE_URL=/api`.
3. **api** (Node 22 LTS + TypeScript + Express):
   - Assigns/forwards `X-Request-Id` into Pino JSON logs (secrets/tokens redacted) and into queued jobs.
   - Validates inputs with Zod, hashes passwords with Argon2id, issues/verifies JWTs, enforces RBAC.
   - Enforces per-user generation rate limits and login IP rate limits (`express-rate-limit`), plus Turnstile verification (`verify` or explicit local `test-bypass`).
   - Exposes `/metrics` for Prometheus (`prom-client`).
4. **worker** (Node 22 LTS + TypeScript + BullMQ):
   - Separate process/container consuming jobs where `BullMQ jobId = jobs.id` (UUID).
   - Configurable `WORKER_CONCURRENCY`, `SIM_DURATION_MIN_MS` / `SIM_DURATION_MAX_MS` (default 30–90s), and `SIM_FAILURE_RATE`.
   - Logs inherited `request_id` and `job_id` in Pino JSON.
   - Runs a periodic **sweeper** recovering unqueued outbox rows (`outbox_enqueued_at IS NULL`) and stuck `processing` rows (expired lease).
   - Writes a tiny fictional JSON manifest artifact to the private `artifacts` Docker volume.
5. **postgres** (PostgreSQL 16, internal network only):
   - Three roles: `migrator_role` (schema owner), `api_role` (non-owner, no `BYPASSRLS`), `worker_role` (non-owner, no `BYPASSRLS`).
   - `FORCE ROW LEVEL SECURITY` on user-scoped tables (`credits_accounts`, `credit_ledger`, `jobs`).
   - `UNIQUE (user_id, idempotency_key)` on `jobs`.
   - Partial unique index `credit_ledger_one_final_outcome_idx` ensuring at most one `charge` or `release` per `job_id`.
6. **redis** (Redis 7 with password auth, internal network only): Stores BullMQ job queue state.
7. **monitoring**: Prometheus (`9090` internal), Alertmanager (`9093` internal), Grafana (`127.0.0.1:3000` only) with auto-provisioned dashboard and operational + synthetic + security alerts.
8. **synthetic** (Node + Playwright Chromium): Every 60s opens the real built frontend through `edge`, logs in as a dedicated synthetic user, triggers Generate, verifies a real API response & `jobId` (catches wrong API URL like `localhost:8000/api`), closes Chromium to save RAM, and exposes `synthetic_generate_success` (`0`/`1`) on `/metrics`.

## Trust Boundaries

- **TB1 (Client → Edge):** Untrusted user/bot/scraper traffic enters only via `edge:8080`.
- **TB2 (Edge → App):** Internal Docker network `app_net`. Only `edge` proxies to `frontend` and `api`.
- **TB3 (App → Data):** Internal-only `data_net` (`internal: true`). Postgres, Redis, and the private `artifacts` volume are unreachable from the host or browser.
- **TB4 (Observability):** Internal `mon_net`. Only Grafana UI binds to `127.0.0.1:3000`.
- **TB5 (CI/CD):** GitHub Actions runs build, test, `"localhost"` bundle check, `npm audit`, `gitleaks`, and `trivy` outside runtime containers.

## Credit & Outbox State Machine

1. `POST /api/generate` checks `UNIQUE (user_id, idempotency_key)` inside a `api_role` transaction with `SET LOCAL app.current_user_id`.
2. If new, locks `credits_accounts` (`FOR UPDATE`), checks `available_credits >= cost`, moves `cost` from `available_credits` to `reserved_credits`, inserts `credit_ledger (entry_type='reserve')`, and inserts `jobs (status='queued', outbox_enqueued_at=NULL, request_id=...)`. Commits.
3. Best-effort enqueues to BullMQ with `jobId = jobs.id` and updates `outbox_enqueued_at`. If Redis fails, the sweeper retries using the exact same `jobId`.
4. Worker claims `queued -> processing`, sleeps 30–90s, writes private artifact manifest.
   - **Success:** single DB tx sets `jobs.status='completed'`, moves `reserved_credits -= cost`, inserts `credit_ledger (entry_type='charge')`.
   - **Retryable failure:** keeps reservation intact; BullMQ retries with backoff.
   - **Terminal failure / stuck lease exceeded:** single DB tx sets `jobs.status='failed'`, moves `reserved_credits -= cost` & `available_credits += cost`, inserts `credit_ledger (entry_type='release')`.
