# Application Attack-Surface Map

All hosts, users, and datasets in this project are **fictional and local-only** (`127.0.0.1` via Docker Compose).

## Domains & Entrypoints
| Entrypoint | Exposed To | Purpose | Controls |
|---|---|---|---|
| `http://127.0.0.1:8080/` | Local browser / synthetic check | Static React + Vite frontend (proxied by `edge`) | Nginx + ModSecurity + OWASP CRS, CSP, `X-Frame-Options: DENY`, `nosniff` |
| `http://127.0.0.1:8080/api/*` | Local browser / API clients / k6 | Express API (proxied by `edge`) | WAF, IP rate limit (`edge` + `api`), per-user rate limit, JWT, RBAC, Zod |
| `http://127.0.0.1:3000/` | `127.0.0.1` only | Grafana monitoring UI | Admin login required (`GF_USERS_ALLOW_SIGN_UP=false`), no public bind |
| `/metrics` (API `4000`, worker `9101`, synthetic `9102`) | Internal `mon_net` only | Prometheus scraping | Blocked with `403` on `edge`; no host port published |

## Backend API Routes
| Method & Path | Auth | Role | Rate Limit | Data Touched |
|---|---|---|---|---|
| `GET /api/health` | Public | Any | Edge IP | DB `SELECT 1` |
| `POST /api/auth/signup` | Public + Turnstile | Creates `user` | Edge IP + API IP + `loginLimiter` | `auth_register_user()`, `audit_events` |
| `POST /api/auth/login` | Public + Turnstile | Any | Edge IP + API IP + `loginLimiter` | `auth_find_user_by_email()`, `audit_events` |
| `GET /api/auth/me` | JWT | `user` / `admin` | Edge IP + API IP | Token claims only |
| `POST /api/generate` | JWT + `Idempotency-Key` | `user` / `admin` | Edge IP + API IP + **per-user** limiter | `jobs`, `credits_accounts`, `credit_ledger`, Redis queue |
| `GET /api/jobs` | JWT | `user` / `admin` | Edge IP + API IP | `jobs` (RLS-scoped) |
| `GET /api/jobs/:id` | JWT | Owner only | Edge IP + API IP | `jobs` (app check + `FORCE RLS`) |
| `GET /api/jobs/:id/artifact` | JWT | Owner only | Edge IP + API IP | `jobs` + private Docker volume (traversal check) |
| `GET /api/credits` | JWT | Owner only | Edge IP + API IP | `credits_accounts`, `credit_ledger` (RLS-scoped) |
| `GET /api/admin/summary` | JWT | `admin` only | Edge IP + API IP | `admin_get_summary()`, `audit_events` |

## User Roles
- `user`: Can manage only their own jobs, credits, ledger rows, and generated manifest artifacts.
- `admin`: Can additionally call `GET /api/admin/summary` (audited in `audit_events`).
- `synthetic` (fictional user with `is_synthetic = true`): Normal `user` role used exclusively by the real-frontend synthetic check.

## Data Stores & Third-Party Integrations
- **PostgreSQL 16** (`data_net`, internal only): `users`, `credits_accounts`, `jobs`, `credit_ledger`, `audit_events`. Roles: `migrator_role`, non-owner `api_role`, non-owner `worker_role`; `FORCE RLS`.
- **Redis 7** (`data_net`, internal only, password-protected): BullMQ `video-generation` queue.
- **Private Docker volume (`artifacts_data`)**: Mounted read-only into `api`, read-write into `worker`, never exposed by Nginx.
- **Cloudflare Turnstile** (external integration, test keys only): Official dummy sitekey `1x00000000000000000000AA`. Runs in explicit local `test-bypass` mode offline (blocked in `NODE_ENV=production`) or `verify` mode calling `https://challenges.cloudflare.com/turnstile/v0/siteverify`.
