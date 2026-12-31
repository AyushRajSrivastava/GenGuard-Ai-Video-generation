# Implementation Plan

This plan covers all 8 milestones (M0–M7) fitted to the 72-hour assignment window, resolving conflicts in priority order (`docs/assignment.pdf` > `AGENTS.md` > `docs/spec.md`). Monitoring starts early alongside the API and worker (M2).

## Machine Baseline (measured)
- OS: Windows
- RAM: 16 GB
- Installed: `git 2.54.0.windows.1`, `node v24.19.0`, `npm 11.17.0`
- Not installed: `docker`, `k6`, `gitleaks`, `trivy`, `psql`, `redis-server`
- Time already used: `[X]` (user to fill in)

## Milestones

| Milestone | Scope | Deliverable / Verification |
|---|---|---|
| **M0: Plan, ADRs & Git setup** | `docs/requirements.md`, `docs/architecture.md`, `docs/implementation-plan.md`, `docs/adr/001..006`, `docs/progress.md`, `.gitignore`, `.env.example`, `.dockerignore` | `git init` + first commit (excluding `docs/assignment.pdf` & `docs/spec.md`) |
| **M1: DB schema, roles, RLS & auth** | SQL migrations (3 roles, `FORCE RLS`, ledger constraints, outbox columns), backend scaffold (config, Pino logger, DB helpers, Argon2, JWT, RBAC, Zod, rate limits, Turnstile verifier), tests | `tsc` + Vitest/Supertest pass |
| **M2: API, queue, worker, credits & early monitoring** | `POST /api/generate`, `GET /api/jobs/:id`, `GET /api/jobs/:id/artifact`, `GET /api/credits`, `GET /api/admin/summary`, BullMQ worker + sweeper, `request_id` propagation, Prometheus + Alertmanager + provisioned Grafana dashboard, base `docker-compose.yml` | `tsc` + unit/Supertest tests (outbox, idempotency, retries, double-charge, release, concurrency, authz) |
| **M3: Frontend, edge WAF & synthetic check** | Minimal React+TS+Vite UI, `edge/` (Nginx + ModSecurity + OWASP CRS + rate limits), `synthetic/` (Playwright real-frontend check <5 min alert), complete `docker-compose.yml` + `docker-compose.loadtest.yml` | `frontend` build succeeds + `"localhost"` absent from `frontend/dist` |
| **M4: Intentional vulns, fixes & security docs** | Labelled vulnerable commit (missing job ownership check + no login rate limit) with real test evidence, fix commit + retest evidence, bundle audit, scraping script, RLS SQL audit script, `security/attack-surface.md`, `security/findings.md`, `security/ai-agent-exposure.md` | Before/after Supertest evidence captured honestly |
| **M5: CI/CD security & security alerts** | `.github/workflows/ci.yml` (`tsc`, tests, prod build + `"localhost"` gate, `npm audit`, `gitleaks`, `trivy`, optional ZAP baseline), security alerts in `alerts.yml`, config validation script | Local checks pass; CI YAML ready for push after user approval |
| **M6: Load test suite & report** | `load-tests/generate-load.js` (50 VUs, 50 synthetic users, shared-IP override documented), seed helper, `load-tests/README.md`, `reports/load-test-report.md` (no fabricated numbers) | Ready to run with Docker + k6 container |
| **M7: Postmortem, diagrams, runbooks & README** | `reports/postmortem.md` (2–4 pages, open question on credit deduction), `reports/security-test-report.md`, `docs/runbooks/*`, `diagrams/*.mmd` + `.svg`, `docs/ai-disclosure.md`, `README.md`, final `docs/progress.md` | Clean repo check + simple user verification steps |

## Rules Active During Execution
- Never fabricate results, screenshots, findings, or metrics.
- Never push to GitHub, deploy, create accounts/cloud resources, delete user files, or modify anything outside `d:\side quest`.
- Keep code simple, modular, and easy for a fresher to explain.
