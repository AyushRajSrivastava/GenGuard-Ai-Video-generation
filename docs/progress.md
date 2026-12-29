# Project Progress Log

Last updated: 2026-12-29 (all milestones M0–M7 authored and locally verified where tooling exists)

## Environment Note
- Host: Windows, 16 GB RAM
- Available locally: `git 2.54.0.windows.1`, `node v24.19.0`, `npm 11.17.0`
- **Not installed locally:** `docker`, `k6`, `gitleaks`, `trivy`, `psql`, `redis-server`
- Per honesty & safety rules, zero Docker, Postgres RLS, WAF, k6, Trivy, Gitleaks, or screenshot outputs were fabricated.

## Milestone Status
- [x] **M0:** Plan, requirements matrix, architecture, 6 ADRs, `.gitignore`, `.env.example`, `.dockerignore` (`5487ce6`)
- [x] **M1:** Database schema, 3 least-privilege roles, `FORCE RLS`, backend auth core (`b242bcb`)
- [x] **M2:** API, BullMQ worker, outbox/sweeper, credit ledger, early Prometheus/Grafana/Alertmanager configs (`e63e44c`)
- [x] **M3:** Minimal React frontend, Nginx/ModSecurity edge, Playwright synthetic check, full Compose + load-test override (`18efea8`)
- [x] **M4:** Labelled vulnerable commit (`bd91f1d`) + real before/after HTTP evidence + fix commit (`d0827df`) + security docs
- [x] **M5:** GitHub Actions CI/CD workflow + security alerts (`8bb6183`)
- [x] **M6:** 50-VU k6 script, README & honest pending report (`fea58be`)
- [x] **M7:** Postmortem, security test report, 3 runbooks, Mermaid + SVG diagrams, AI disclosure, README

## What Works (Actually Executed & Verified Here)
- `npm --prefix backend run typecheck` — passed (0 errors)
- `npm --prefix backend run build` — passed (0 errors)
- `npm --prefix backend test` — **2 files passed, 9/9 tests passed** (Argon2id, JWT, RBAC, Turnstile guard, login rate limit, idempotency replay, concurrent overspend prevention, reserve/charge/release, retry preserving reservation, outbox & stuck-job sweeper, `request_id` propagation in JSON logs, private artifact ownership check, Prometheus `/metrics`)
- `npm --prefix frontend run build` — passed (482 ms, 3 output files, `0` vulns in `npm audit`)
- `node security/scripts/bundle-audit.mjs frontend/dist` — **PASS (0 findings)**
- Before/after intentional vuln evidence captured over real local HTTP (`backend/dist/app.js`):
  - `bd91f1d` (`security/reports/vuln-before.json`): `bobReadingAliceJobStatus: 200`, `sixLoginAttemptStatuses: [401, 401, 401, 401, 401, 401]`
  - `d0827df` (`security/reports/vuln-after.json`): `bobReadingAliceJobStatus: 404`, `sixLoginAttemptStatuses: [401, 429, 429, 429, 429, 429]`
- `docs/assignment.pdf` and `docs/spec.md` verified excluded via `.gitignore`

## What Failed / Open / Blocked
1. **Real `npm --prefix backend audit` findings (logged honestly as `F-003`–`F-005`):** 10 vulnerabilities (6 moderate, 1 high `zod <4.6.6`, 3 critical dev-only `tinypool` via `vitest`). All require breaking major upgrades (`zod@4`, `bullmq@6`, `vitest@5`), so they were documented with mitigations instead of running blind `npm audit fix --force`.
2. **Docker stack & tools absent locally:** Could not run `docker compose up --build`, live `security/scripts/test-rls.sql`, live ModSecurity `403` probes, live `scraping-test.mjs` `429` test, live Playwright synthetic check, `k6` 50-VU load test, `gitleaks`, `trivy`, or capture Grafana/alert screenshots.
3. **Minor note:** `synthetic/package.json` does not yet have a committed `package-lock.json` (`Dockerfile` falls back to `npm install`).
4. **Repo-local git author:** Set to placeholder `EDXSO Intern Candidate <candidate@example.test>` inside this repo only (never touched global git config).

## What You Must Do Next
1. Install **Docker Desktop** (WSL2 backend; recommended `.wslconfig`: `memory=7GB`).
2. Copy `.env.example` → `.env` and replace every `CHANGE_ME` value with local random strings.
3. Run `docker compose up -d --build` and follow `docs/runbooks/setup-deploy-rollback.md` to verify:
   - Live `FORCE RLS` check (`security/scripts/test-rls.sql`) — also test `bd91f1d` on Postgres to record whether RLS blocked `F-001`!
   - ModSecurity `403` probe and `security/scripts/scraping-test.mjs` `429` test.
   - Real **Grafana dashboard screenshot** and **`SyntheticGenerateFailed` alert firing screenshot**.
4. Run baseline & tuned 50-VU k6 load tests (`load-tests/README.md`) and fill measured numbers into `reports/load-test-report.md`.
5. Run `gitleaks` & `trivy` via Docker (or approve pushing to a public GitHub repo to run `.github/workflows/ci.yml`).
6. Fill in your exact `[X]` hours, update `git config --local user.name`/`user.email` if desired, tick the verification checkboxes in `docs/ai-disclosure.md`, double-check public link visibility ("Anyone with the link can view"), and submit within the 72-hour deadline.
