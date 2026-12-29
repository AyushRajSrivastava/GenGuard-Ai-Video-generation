# Requirements Traceability Matrix

Priority order on conflict: `docs/assignment.pdf` > `AGENTS.md` > `docs/spec.md`.
(Note: `docs/assignment.pdf` and `docs/spec.md` are kept local and excluded from Git via `.gitignore`.)

| ID | PDF p. | Requirement | Implementation Approach | Key Files | Verification | Status |
|---|---|---|---|---|---|---|
| T1-1 | 2 | Minimal web app + `POST /api/generate` returns job ID immediately | React+Vite minimal UI; Express returns `202` + `{ jobId, status, requestId }` | `frontend/`, `backend/src/routes/jobRoutes.ts`, `backend/src/services/jobService.ts` | Supertest + browser click | Verified (unit/API) |
| T1-2 | 2 | Separate worker container + Redis/BullMQ, 30–90s sleep | Separate `worker` service; configurable `WORKER_CONCURRENCY`, `SIM_DURATION_MIN_MS`/`MAX_MS` | `backend/src/workers/worker.ts`, `docker-compose.yml` | Unit test + Compose run | Built; Compose pending Docker |
| T1-3 | 2 | `GET /api/jobs/:id` status, safe retries, failure handling | Auth + ownership + `FORCE RLS`; BullMQ exponential backoff; safe error strings | `backend/src/services/jobService.ts`, `backend/src/repositories/jobRepository.ts` | Supertest + curl | Verified (unit/API) |
| T1-4 | 2 | Safe credit handling: reserve, charge only on success, no double-charge | Transactional ledger, `UNIQUE (user_id, idempotency_key)`, partial unique index for one final `charge`/`release` | `database/migrations/001_init.sql`, `backend/src/services/jobService.ts` | Unit + integration tests | Verified (in-memory tests); live DB pending |
| T1-5 | 2 | Reconcile failed/abandoned/stuck jobs & DB-to-Redis gap | `jobs` table as outbox, `jobId = db_job.id`, periodic sweeper recovers unqueued & stale `processing` rows | `backend/src/workers/sweeper.ts` | Sweeper unit + DB test | Verified (unit test); live DB pending |
| T2-1 | 2 | IaC for app, worker, queue, DB, edge, monitoring, networking, secrets | Docker Compose + Dockerfiles + init scripts + internal networks | `docker-compose.yml`, `edge/`, `*/Dockerfile` | `docker compose config` & `up --build` | Built; pending Docker |
| T2-2 | 2 | Reproducible repo; setup, deploy, rollback, env docs | Pinned versions, lockfiles, volumes, healthchecks, runbooks | `docs/runbooks/setup-deploy-rollback.md` | Clean startup & rollback guide | Built; pending Docker |
| T2-3 | 2 | No committed secrets; `.env.example` placeholders only | `.gitignore` + `.env.example` | `.gitignore`, `.env.example` | `gitleaks` / manual scan | `.gitignore` verified; `gitleaks` pending |
| T3-1 | 2 | Metrics: req rate, error rate, latency, queue length, job failures, worker health | `prom-client` on API & worker + queue gauge scraped by Prometheus | `backend/src/metrics/metrics.ts`, `monitoring/prometheus/prometheus.yml` | `/metrics` test + Prometheus | `/metrics` verified; scrape pending Docker |
| T3-2 | 2 | One working Grafana dashboard | JSON-provisioned dashboard | `monitoring/grafana/` | Provisioned JSON + user screenshot | Built; screenshot pending Docker |
| T3-3 | 2 | >=3 actionable alerts; >=1 detects p.1 incident within 5 min | Synthetic real-frontend check alert (<5 min), API 5xx rate, worker down, queue depth | `monitoring/prometheus/alerts.yml`, `synthetic/` | Config validation + live firing test | Built; live fire pending Docker |
| T3-4 | 2 | Structured JSON logs with `request_id` / `job_id` end-to-end | Pino JSON; `request_id` stored on `jobs` & BullMQ payload into worker logs | `backend/src/utils/logger.ts`, `backend/src/workers/worker.ts` | Automated log assertion | Verified (unit test) |
| T4-1 | 2 | k6 script for 50 concurrent users | `load-tests/generate-load.js` with 50 synthetic users + documented shared-IP override | `load-tests/generate-load.js`, `docker-compose.loadtest.yml` | Script syntax + user k6 run | Built; pending Docker/k6 |
| T4-2 | 2 | Throughput, latency, failures, queue behaviour, first bottleneck, before/after | Report template with honest status (no fabricated numbers) | `reports/load-test-report.md` | User runs baseline & tuned tests | Pending Docker/k6 |
| T4-3 | 2 | Include script and exact test environment | Exact specs + run commands documented | `load-tests/README.md`, `reports/load-test-report.md` | Review | Done (awaiting results) |
| T5-1 | 1, 3 | 2–4 page blameless postmortem (>=5 actions w/ owner & priority) | Exact p.1 facts only | `reports/postmortem.md` | Word/page count & checklist | Done |
| T5-2 | 3 | Plan to identify affected users (312 failed jobs) & refund credits | Read-only audit SQL, dry-run diff, idempotent refund batch | `reports/postmortem.md` | Review against ledger schema | Done |
| T5-3 | 3 | Controls/tests/alerts + credit-deduction open question w/ hypotheses | No invented root cause | `reports/postmortem.md` | Review | Done |
| T6-1 | 3 | Attack-surface map | Domains, routes, APIs, roles, DB, Redis, artifacts, Turnstile | `security/attack-surface.md` | Review | Done |
| T6-2 | 3 | Frontend bundle & network inspection + CI `"localhost"` fail gate | Automated `dist/` audit script + CI step | `security/scripts/bundle-audit.mjs`, `.github/workflows/ci.yml` | Run against real `frontend/dist` | Verified (0 findings) |
| T6-3 | 3 | Auth & authz tests + 2 intentional vulns on labelled commit, fix, retest | Missing ownership check & no login rate limit; record RLS interaction | `security/findings.md`, `security/scripts/verify-vuln-state.mjs` | Before/after commit tests | Verified (`bd91f1d` -> `d0827df`) |
| T6-4 | 3 | DB permissions & RLS audit (3 non-owner/migration roles + `FORCE RLS`) | `migrator_role`, `api_role`, `worker_role`, per-tx `SET LOCAL` | `database/migrations/002_roles_and_rls.sql`, `security/scripts/test-rls.sql` | SQL inspection + Docker DB run | Built; live DB pending Docker |
| T6-5 | 3 | Private storage & object-level authz | Private volume manifest via `GET /api/jobs/:id/artifact` with ownership check | `backend/src/routes/jobRoutes.ts` | Supertest + curl | Verified (unit/API) |
| T6-6 | 3 | Edge WAF (Nginx + ModSecurity + OWASP CRS), rate limits, Turnstile test keys | `edge/` container + documented limitations | `edge/`, `docs/runbooks/known-limitations.md` | Config check + live probe once Docker runs | Built; live probe pending Docker |
| T6-7 | 3 | Controlled scraping test against own demo content | Local high-rate script triggering 429 + logs | `security/scripts/scraping-test.mjs` | Run locally & against Compose | Built; live run pending Docker |
| T6-8 | 3 | Findings register + >=2 remediated findings with before/after evidence | Register covering severity, asset, evidence, impact, fix, owner, retest | `security/findings.md` | Real test outputs linked | Done (F-001..F-010) |
| T7-1 | 3 | Automated dependency scanning | `npm audit` in GitHub Actions | `.github/workflows/ci.yml` | Local `npm audit` + CI | Verified locally (FE 0, BE 10 logged) |
| T7-2 | 3 | Secret scanning | `gitleaks` in GitHub Actions | `.github/workflows/ci.yml` | CI + Docker command | Configured; pending CI/Docker |
| T7-3 | 3 | Container image scanning | `trivy` in GitHub Actions (+ optional ZAP baseline) | `.github/workflows/ci.yml` | CI + Docker command | Configured; pending CI/Docker |
| T7-4 | 3 | CI/CD checks documenting blocking vs warning gates | Explicit gate table | `.github/workflows/ci.yml`, `README.md` | Review | Done |
| T7-5 | 3 | >=2 security alerts | Repeated 401/403 spike, abnormal API/429 volume, unexpected admin activity | `monitoring/prometheus/alerts.yml` | Unit/config check + live fire | Configured; live fire pending Docker |
| T7-6 | 3 | Incident response runbook (6 phases) | Triage, contain, preserve, remediate, recover, communicate | `docs/runbooks/incident-response.md` | Review | Done |
| V-A1 / D-2 | 2, 4 | System architecture diagram | Mermaid + SVG | `diagrams/system-architecture.mmd`, `.svg` | Visual check | Done |
| V-A2 / D-3 | 2, 4 | Dashboard screenshot + alert firing screenshot | User captures after starting Docker Compose | `docs/progress.md` | Pending Docker/user | Pending Docker/User |
| V-B1 / V-B2 / D-4 | 3, 4 | Security architecture + visual assessment (Asset→Threat→Control→Evidence) | Mermaid + SVG | `diagrams/security-architecture.mmd`, `diagrams/security-assessment.mmd` (+ `.svg`) | Visual check | Done |
| D-1..D-7 | 4 | Full repo, visuals, evidence, reports, postmortem, runbooks | Structured repo | `README.md` | Pre-submission checklist | Done (local; push pending approval) |
| G-1 | 5 | Free tiers, local only, fictional data clearly marked | Synthetic `@example.test` users only | All seeds/docs | Review | Done |
| G-2 | 1, 5 | AI usage disclosure (including what user independently verified) | Living disclosure doc | `docs/ai-disclosure.md`, `README.md` | User fills verification column | Drafted (user to tick) |
| G-3 | 5 | Answer p.5 AI browser agent / unauthorized user question | Dedicated doc + README summary | `security/ai-agent-exposure.md` | Review | Done |
| G-4 | 5 | Submit within 72h, public repo, "Anyone with link can view" | Checklist in README & progress doc | `docs/progress.md` | User submits | Pending User |
