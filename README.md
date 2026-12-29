# EDXSO AI Video Studio — DevSecOps & Product Security Submission

A local, reproducible, fresher-friendly simulation of an AI video-generation studio built for the EDXSO DevSecOps & Product Security Internship Assignment 1.

> **Fictional data notice:** All users (`@example.test`), prompts, artifacts, and incident records are **fictional**. Free tiers / local infrastructure only.

## Architecture
- **Visual diagrams:** [System Architecture (SVG)](diagrams/system-architecture.svg) · [Mermaid](diagrams/system-architecture.mmd) | [Security Architecture (SVG)](diagrams/security-architecture.svg) · [Mermaid](diagrams/security-architecture.mmd) | [Security Risk Heatmap (SVG)](diagrams/security-assessment.svg) · [Mermaid](diagrams/security-assessment.mmd)
- **Full write-up & ADRs:** [docs/architecture.md](docs/architecture.md) · [docs/adr/](docs/adr/)

### Request Flow in Plain Words
1. Traffic enters only through **`edge`** (Nginx + ModSecurity + OWASP CRS) on `127.0.0.1:8080`.
2. **`POST /api/generate`** validates JWT + Zod + per-user rate limit, checks `UNIQUE (user_id, idempotency_key)` inside a `api_role` Postgres tx (`SET LOCAL app.current_user_id`), reserves credits, inserts the `jobs` outbox row, and returns **`202 Accepted`** with a `jobId` immediately.
3. API tries best-effort enqueue to **Redis / BullMQ** with **`jobId = jobs.id`**. If Redis fails, the **worker sweeper** recovers the unqueued row automatically.
4. Separate **`worker`** consumes jobs (`WORKER_CONCURRENCY`, `30–90s` sleep), logs the inherited `request_id`, writes a private JSON manifest, and records **exactly one final ledger outcome**: `charge` on success, or `release` on terminal failure/timeout (retries keep credits reserved without double-charging).
5. **`synthetic`** Playwright container runs Login → Generate through the real built frontend every 60s; Alertmanager fires `SyntheticGenerateFailed` in ~2–3 min if the API URL breaks.

## Tech Stack
- **Edge:** Nginx + ModSecurity v3 + OWASP CRS (PL1) + Turnstile test keys
- **Frontend:** React + TypeScript + Vite (plain CSS, zero secrets, same-origin `/api`)
- **API & Worker:** Node 22 LTS + TypeScript + Express + Zod + Argon2id + JWT + BullMQ + Pino + `prom-client`
- **Data:** PostgreSQL 16 (3 roles: `migrator_role`, `api_role`, `worker_role`; `FORCE RLS`), Redis 7, private Docker volume
- **Observability:** Prometheus, Alertmanager, provisioned Grafana dashboard, Playwright synthetic check
- **CI/CD & Testing:** GitHub Actions, Vitest, Supertest, k6 (via Docker), `npm audit`, Gitleaks, Trivy

## Quick Start
Full instructions, rollback, and alert-firing steps live in [docs/runbooks/setup-deploy-rollback.md](docs/runbooks/setup-deploy-rollback.md).

```powershell
# 1. Copy environment template and replace every CHANGE_ME placeholder
Copy-Item .env.example .env

# 2. Start everything (requires Docker Desktop)
docker compose up -d --build
```
- Web app: `http://127.0.0.1:8080`
- Grafana dashboard: `http://127.0.0.1:3000`
- Clean stop (keeps DB data): `docker compose down`

## Running Local Tests (No Docker Needed)
```powershell
npm --prefix backend run typecheck
npm --prefix backend run build
npm --prefix backend test
npm --prefix frontend run build
node security/scripts/bundle-audit.mjs frontend/dist
```

## CI/CD Release Gates (Blocking vs Warning)
Defined in [.github/workflows/ci.yml](.github/workflows/ci.yml):

| Check | Mode | Trigger / Policy |
|---|---|---|
| TypeScript check & build (`backend`) | **Blocking** | Fails on any compile error |
| Vitest unit & API tests (`backend`) | **Blocking** | Fails on any failing test |
| Production bundle audit (`bundle-audit.mjs`) | **Blocking** | Fails if `"localhost"`, `127.0.0.1`, secrets, or internal URLs appear in `frontend/dist` |
| Gitleaks secret scan | **Blocking** | Fails on leaked secrets across git history |
| `npm audit --omit=dev --audit-level=critical` | **Blocking** | Fails on runtime critical CVEs (backend & frontend) |
| Trivy `CRITICAL` fixed CVEs (`edxso-api:ci`) | **Blocking** | Fails on fixable critical image CVEs |
| Full `npm audit` (includes dev/high/moderate) | **Warning** | `continue-on-error: true`; tracked in [security/findings.md](security/findings.md) |
| Trivy `frontend` & `edge` (`CRITICAL,HIGH`) | **Warning** | `continue-on-error: true` for triage |
| OWASP ZAP baseline | **Warning / Manual** | `workflow_dispatch` / local Docker command |

## Key API Endpoints
| Method & Path | Purpose |
|---|---|
| `POST /api/auth/signup`, `POST /api/auth/login`, `GET /api/auth/me` | Auth (Argon2id, JWT, Turnstile test key, login rate limit) |
| `POST /api/generate` | Reserve credits, create outbox job, enqueue, return `202` + `jobId` |
| `GET /api/jobs`, `GET /api/jobs/:id` | List / inspect own jobs (app ownership check + `FORCE RLS`) |
| `GET /api/jobs/:id/artifact` | Download own private job manifest JSON |
| `GET /api/credits` | Available & reserved credits + append-only ledger |
| `GET /api/admin/summary` | Admin-only job/user summary (audited) |
| `GET /api/health`, `GET /metrics` | Health & Prometheus metrics (`edge` blocks `/metrics` with `403`) |

## Evidence & Reports Index
- **Requirements matrix:** [docs/requirements.md](docs/requirements.md)
- **Progress log:** [docs/progress.md](docs/progress.md)
- **Incident postmortem (2–4 pages):** [reports/postmortem.md](reports/postmortem.md)
- **Load test report (pending Docker/k6 run):** [reports/load-test-report.md](reports/load-test-report.md) · [load-tests/generate-load.js](load-tests/generate-load.js)
- **Security test report:** [reports/security-test-report.md](reports/security-test-report.md)
- **Findings register:** [security/findings.md](security/findings.md)
- **Attack-surface map:** [security/attack-surface.md](security/attack-surface.md)
- **Before/after vuln evidence:** commit `bd91f1d` ([vuln-before.json](security/reports/vuln-before.json)) → commit `d0827df` ([vuln-after.json](security/reports/vuln-after.json))
- **PDF p. 5 AI browser agent question:** [security/ai-agent-exposure.md](security/ai-agent-exposure.md)
- **Runbooks:** [Setup/Deploy/Rollback](docs/runbooks/setup-deploy-rollback.md) · [Incident Response](docs/runbooks/incident-response.md) · [Known Limitations](docs/runbooks/known-limitations.md)
- **AI usage disclosure:** [docs/ai-disclosure.md](docs/ai-disclosure.md)

## Final Status Summary (Honest Assessment)
- **Implemented & locally verified:** DB schema/migrations (`FORCE RLS`, 3 roles), Express API, BullMQ worker + sweeper, credit ledger invariants, minimal React frontend, Vitest (`9/9` passed), production bundle audit (`0` findings), frontend `npm audit` (`0` vulns), backend `npm audit` (real findings logged as `F-003`–`F-005`), labelled vulnerable commit `bd91f1d` + fix commit `d0827df` with real before/after HTTP JSON evidence, CI workflow, k6 script, postmortem, runbooks, Mermaid + SVG diagrams.
- **Pending Docker / GitHub Actions (not installed on this authoring machine):** Live Compose boot, live Postgres `test-rls.sql`, ModSecurity WAF `403` & scraping `429` probes, live Grafana & firing-alert screenshots, 50-VU k6 baseline/tuned runs, `gitleaks`, `trivy`, optional ZAP baseline.
