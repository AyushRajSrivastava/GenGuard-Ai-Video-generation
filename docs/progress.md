# Project Progress Log

Last updated: 2026-12-29 (execution in progress)

## Environment Note
- Host: Windows, 16 GB RAM
- Available locally: `git 2.54.0.windows.1`, `node v24.19.0`, `npm 11.17.0`
- **Not installed locally:** `docker`, `k6`, `gitleaks`, `trivy`, `psql`, `redis-server`
- Per safety rules, this assistant will not install global system software outside this project and will never fabricate Docker, DB, k6, Trivy, Gitleaks, or screenshot results.

## Milestone Status
- [x] **M0:** Plan, requirements matrix, architecture, 6 ADRs, `.gitignore`, `.env.example`, `.dockerignore`
- [ ] **M1:** Database schema, 3 roles, `FORCE RLS`, backend auth & core
- [ ] **M2:** API, BullMQ worker, outbox/sweeper, credits & early monitoring
- [ ] **M3:** Minimal frontend, Nginx/ModSecurity edge, synthetic check, full Compose
- [ ] **M4:** Labelled vulnerable commit + fix commit, security tests & docs
- [ ] **M5:** GitHub Actions CI/CD & security alerts
- [ ] **M6:** Load test suite & honest report
- [ ] **M7:** Postmortem, diagrams, runbooks, AI disclosure, README

## What Works
- M0 documentation and ignore rules created.

## What Failed / Blocked
- None yet.

## What You Must Do Later
1. Install Docker Desktop (WSL2 backend) to run the full Compose stack, live RLS SQL test, ModSecurity WAF probes, Grafana dashboard, firing alerts, synthetic check, and Docker-based `k6`/`gitleaks`/`trivy`.
2. Fill in `[X]` hours already used and capture real screenshots from live Grafana & Alertmanager.
3. Approve pushing to a public GitHub repo when ready.
