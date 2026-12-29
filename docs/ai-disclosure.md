# AI Usage Disclosure

Per `docs/assignment.pdf` (pages 1 & 5) and `AGENTS.md`, AI assistance used in this project is disclosed honestly below.

- **AI Tool:** Antigravity (coding assistant running Gemini model)
- **Tasks AI Assisted With:**
  - Reading and mapping assignment PDF requirements, resolving conflicts across `assignment.pdf`, `AGENTS.md`, and `spec.md`.
  - Writing project documentation, ADRs, architecture/security Mermaid & SVG diagrams, postmortem draft, and runbooks.
  - Implementing backend (`Express`/`TypeScript`/`pg`/`BullMQ`/`Pino`/`prom-client`), SQL migrations (`FORCE RLS`, 3 roles), minimal React frontend, Nginx+ModSecurity edge config, Playwright synthetic checker, Docker Compose stack, GitHub Actions CI workflow, k6 load-test script, and security test scripts.
  - Executing local Node/npm checks (`tsc`, `vitest`, `vite build`, `bundle-audit.mjs`, `npm audit`, and `verify-vuln-state.mjs` on commits `bd91f1d` and `d0827df`).

## What I (the Candidate) Independently Verified

> **Leave unchecked until YOU personally run and verify each item!** Never claim verification you did not perform.

| Item | Command / Check | Verified by Candidate? | Date / Notes |
|---|---|---|---|
| Read & understand request flow & credit ledger | Walk through `backend/src/services/jobService.ts` & `workerProcessor.ts` | [ ] | |
| Local backend build & tests | `npm --prefix backend test` | [ ] | |
| Local frontend build & bundle check | `npm --prefix frontend run build && node security/scripts/bundle-audit.mjs frontend/dist` | [ ] | |
| Full Docker Compose startup | `docker compose up -d --build` | [ ] | |
| Live PostgreSQL `FORCE RLS` check | `security/scripts/test-rls.sql` (plus test commit `bd91f1d` against real Postgres) | [ ] | |
| ModSecurity WAF & scraping test | `403` SQLi/XSS probe + `scraping-test.mjs` `429` | [ ] | |
| Grafana dashboard & firing alert screenshots | Real screenshots saved & reviewed | [ ] | |
| 50-VU k6 load test baseline & tuned runs | `reports/load-test-report.md` filled from raw JSON | [ ] | |
| GitHub Actions CI run (`gitleaks`, `trivy`, `npm audit`, localhost gate) | Workflow run checked on public GitHub repo | [ ] | |
| Reviewed postmortem open question & known limitations | `reports/postmortem.md`, `docs/runbooks/known-limitations.md` | [ ] | |
