# AI Usage Disclosure

Per `docs/assignment.pdf` (pages 1 & 5) and `AGENTS.md`, AI assistance used in this project is disclosed honestly below.

- **AI Tool:** Antigravity (coding assistant running Gemini model)
- **Tasks AI Assisted With:**
  - Reading and mapping assignment PDF requirements, resolving conflicts across `assignment.pdf`, `AGENTS.md`, and `spec.md`.
  - Writing project documentation, ADRs, architecture/security Mermaid & SVG diagrams, postmortem draft, and runbooks.
  - Implementing backend (`Express`/`TypeScript`/`pg`/`BullMQ`/`Pino`/`prom-client`), SQL migrations (`FORCE RLS`, 3 roles), minimal React frontend, Nginx+ModSecurity edge config, Alpine Chromium + `playwright-core` synthetic checker, Docker Compose stack, GitHub Actions CI workflow, k6 load-test script, and security test scripts.
  - Executing local Node/npm checks (`tsc`, `vitest`, `vite build`, `bundle-audit.mjs` positive & negative tests, `npm audit`, and `verify-vuln-state.mjs` on commits `bd91f1d` and `d0827df`).
  - Executing full local Docker Compose startup (12 services), fixing 8 real boot/observability/scan issues, running live Postgres `FORCE RLS` & `bd91f1d` query tests, live ModSecurity WAF & scraping tests, live E2E credit/artifact/`request_id` tracing, reproducing the fictional broken-API-URL incident to fire `SyntheticGenerateFailed` in 132s, capturing 6 Playwright screenshots in `reports/evidence/`, running baseline (`WORKER_CONCURRENCY=2`) & tuned (`WORKER_CONCURRENCY=10`) 50-VU k6 load tests, and running `zricethezav/gitleaks` & `aquasec/trivy`.

## What I (the Candidate) Independently Verified

> **Leave unchecked until YOU personally run and verify each item!** Never claim verification you did not perform.

| Item | Command / Check | Verified by Candidate? | Date / Notes |
|---|---|---|---|
| Read & understand request flow & credit ledger | Walk through `backend/src/services/jobService.ts` & `workerProcessor.ts` | [ ] | |
| Local backend build & tests | `npm --prefix backend test` | [ ] | |
| Local frontend build & bundle check | `npm --prefix frontend run build && node security/scripts/bundle-audit.mjs frontend/dist` | [ ] | |
| Full Docker Compose startup | `docker compose up -d --build` | [ ] | |
| Live PostgreSQL `FORCE RLS` check | `security/scripts/test-rls.sql` + `bd91f1d` query on live Postgres | [ ] | |
| ModSecurity WAF & scraping test | `403` SQLi/XSS/`.env` probe + `scraping-test.mjs` `429` | [ ] | |
| Grafana dashboard & firing alert screenshots | Visually inspected all PNGs in `reports/evidence/` | [ ] | |
| 50-VU k6 load test baseline & tuned runs | Reviewed raw metrics & `reports/load-test-report.md` | [ ] | |
| Local Gitleaks/Trivy & hosted GitHub Actions CI run | Reviewed scan results (`F-011`–`F-013`) and CI run after push | [ ] | |
| Reviewed postmortem open question & known limitations | `reports/postmortem.md`, `docs/runbooks/known-limitations.md` | [ ] | |
