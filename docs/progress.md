# Project Progress Log

Last updated: 2026-12-30 (full live Docker Compose stack, RLS, WAF, scraping, alert firing, 50-VU k6 baseline/tuned, Gitleaks, Trivy, and screenshots executed and verified)

## Environment Note
- Host: Windows, Docker Desktop `4.103.0` (`Engine 29.10.2`, `Compose v5.8.1`), `7,940,612,096` bytes (~7.4 GiB) Docker RAM, `12` vCPUs
- Available locally: `git 2.54.0.windows.1`, `node v24.19.0`, `npm 11.17.0`, `docker`, `docker compose`
- Ran via Docker images: `grafana/k6:latest`, `zricethezav/gitleaks:latest`, `aquasec/trivy:latest`

## Milestone Status
- [x] **M0:** Plan, requirements matrix, architecture, 6 ADRs, `.gitignore`, `.env.example`, `.dockerignore` (`5487ce6`)
- [x] **M1:** Database schema, 3 least-privilege roles, `FORCE RLS`, backend auth core (`b242bcb`)
- [x] **M2:** API, BullMQ worker, outbox/sweeper, credit ledger, early Prometheus/Grafana/Alertmanager configs (`e63e44c`)
- [x] **M3:** Minimal React frontend, Nginx/ModSecurity edge, Playwright synthetic check, full Compose + load-test override (`18efea8`)
- [x] **M4:** Labelled vulnerable commit (`bd91f1d`) + real before/after HTTP evidence + fix commit (`d0827df`) + security docs
- [x] **M5:** GitHub Actions CI/CD workflow + security alerts (`8bb6183`)
- [x] **M6:** 50-VU k6 baseline (`WORKER_CONCURRENCY=2`) & tuned (`WORKER_CONCURRENCY=10`) runs + measured report
- [x] **M7:** Postmortem, security test report, 3 runbooks, Mermaid + SVG diagrams, AI disclosure, live screenshots, Gitleaks & Trivy scans, README

## Live Bugs Caught & Fixed During Real Boot (2026-12-30)
1. **`migrate`/`seed` config check:** `backend/Dockerfile` sets `ENV NODE_ENV=production`, which tripped `TURNSTILE_MODE=test-bypass` validation on `migrate`/`seed`. Fixed by setting `TURNSTILE_MODE: verify` on those two non-HTTP services.
2. **PostgreSQL `pgcrypto` privilege error:** Least-privilege `migrator_role` could not run `CREATE EXTENSION pgcrypto`. Removed it from `001_init.sql` (PG 16 provides `gen_random_uuid()` natively).
3. **Alertmanager self-webhook loop:** Replaced loopback `http://127.0.0.1:9093/api/v2/alerts` webhook with a clean `local-log-only` receiver.
4. **Grafana read-only mountpoint:** Remounted dashboards to `/etc/grafana/dashboards:ro` instead of nesting inside `:ro` `/etc/grafana/provisioning`.
5. **Edge ModSecurity startup:** Removed dead tag (`4.10.0-...` → `4.25.3-nginx-alpine-202612290212-lts`), removed restrictive `NGINX_ENVSUBST_FILTER: "EDGE_"`, and removed duplicate `modsecurity_rules_file /etc/modsecurity.d/include.conf`.
6. **Synthetic image size & download stability:** Switched from 743 MB `mcr.microsoft.com/playwright:v1.49.1-noble` (timed out mid-download) to `node:22-alpine` + system `chromium` + pinned `playwright-core@1.49.1`.
7. **Alert & dashboard query scoping:** Scoped `WorkerDown`, `HighQueueLength`, `HighJobFailureRate`, and Grafana queries by `service="worker"` / `service="api"` (stopped false-firing `WorkerDown` on `api:4000`) and fixed duplicate `"refId": "A"` on Panel 8.
8. **Gitleaks test fixtures:** Replaced hardcoded dummy `JWT_SECRET` strings in `auth.test.ts` and `jobs-and-credits.test.ts` with `randomBytes(32).toString("hex")` and added the 2 exact historical fingerprints to `.gitleaksignore`.

## Verified Live Evidence Summary (2026-12-30)
- `npm --prefix backend test` — **2 files, 9/9 passed**
- `node security/scripts/bundle-audit.mjs` — **PASS (`EXIT=0`)** on `frontend/dist`, **FAIL (`EXIT=1`)** on synthetic `localhost` bundle
- Live Postgres `security/scripts/test-rls.sql` — **PASS** (all 3 roles non-super/non-bypass, all 5 tables `FORCE RLS`, `0` rows without context / unrelated UUID)
- Exact `bd91f1d` query on live Postgres `api_role` — **Bob returned `0` rows** (`FORCE RLS` blocked it; Alice control returned `1` row)
- Live ModSecurity WAF & edge — `/api/health` `200`, `/` `200`, `/metrics` `403`, `/.env` `403`, SQLi `403`, XSS `403`, 1100-char QS `400`
- Live scraping test (80 reqs / 315 ms) — **`41 × 401`, `39 × 429`**
- Live E2E job & credit ledger — `202` (`15 ms`), replay `200` same `jobId`, Bob `404` on job & artifact, Alice `403` on admin, Admin `200`, `request_id` traced across `api-1` & `worker-1`, completed in `63.236s`, ledger `grant 100 → reserve 10 → charge 10`
- Live `SyntheticGenerateFailed` alert — broken deploy `17:58:27Z` → `pending` `17:59:39Z` (**72 s**) → **`firing`** & Alertmanager active **`18:00:39Z`** (**132 s = 2m12s**, < 5 min) → restored `18:02:28Z`
- Live 50-VU k6 load tests (`2m`, `30–90s` sleep) — Baseline (`concurrency=2`): `4` completed, `596` waiting, p95 `261.86 ms`, `0%` failed. Tuned (`concurrency=10`): `14` completed (**3.5×**), `576` waiting, p95 `194.76 ms`, `0%` failed.
- Gitleaks — **`no leaks found`** (9 commits scanned)
- Trivy (`CRITICAL,HIGH --ignore-unfixed`) — `edge`: `0`; `api`: `0` OS, `0` `/app/node_modules/*`, `36` in bundled `npm` CLI (`F-012`); `frontend`: `78` in `nginx-unprivileged:1.27-alpine` (`F-013`)
- Screenshots saved in `reports/evidence/`: `app-dashboard.png`, `grafana-dashboard.png`, `alert-firing-prometheus.png`, `grafana-alert-state.png`, `grafana-loadtest-baseline.png`, `grafana-loadtest-tuned.png`

## Remaining User-Only / Optional Items
1. Approve pushing to a public GitHub repository so `.github/workflows/ci.yml` executes on GitHub.
2. Optionally remediate open follow-up findings (`F-003`–`F-005` major npm upgrades, `F-012` strip bundled `npm`, `F-013` bump frontend Nginx base image) and run optional OWASP ZAP baseline.
3. Review & tick the independent verification checkboxes in `docs/ai-disclosure.md`, set `git config --local user.name`/`user.email` if desired, confirm repo links are public ("Anyone with the link can view"), and submit within the 72-hour deadline.
