# Incident Response Runbook (6 Phases)

Use this checklist for security incidents (unauthorized access, brute-force/scraping spikes, leaked secrets, critical CVEs) or SEV-1 outages (e.g., broken production API URL).

## 1. Triage (0–10 minutes)
- Confirm alert validity in Grafana (`127.0.0.1:3000`) and Prometheus (`/api/v1/alerts`).
- Classify severity:
  - **SEV-1 / Critical:** Active outage, confirmed data leak, leaked secret, unauthorized admin access, or `SyntheticGenerateFailed`.
  - **SEV-2 / High:** Elevated `RepeatedAuthzFailures`, `AbnormalApiRateOr429Spike`, or `HighApiErrorRate`.
- Assign an Incident Commander (IC) and start a timestamped notes log.

## 2. Contain (10–20 minutes)
- **Broken deploy / bad frontend URL:** Roll back `frontend` immediately (`docs/runbooks/setup-deploy-rollback.md` §4).
- **Brute-force / scraping spike:** Tighten `EDGE_RATE_LIMIT_RATE` / `LOGIN_RATE_LIMIT_MAX` or block offending IP at edge; keep valid users working.
- **Suspected compromised token / secret:** Rotate `JWT_SECRET` (invalidates active sessions), DB role passwords, or `REDIS_PASSWORD`, then restart `api` & `worker`.
- **Compromised user account / admin abuse:** Disable/reset account in Postgres (as approved operator role) and inspect `audit_events`.
- **Worker misbehavior / bad charges:** Stop `worker` (`docker compose stop worker`) so jobs queue safely in Postgres/Redis without deducting credits.

## 3. Preserve Evidence (Before Destructive Changes)
- Export logs for the incident window with `request_id` / `job_id`:
  ```powershell
  docker compose logs --since 2h api worker edge > security/reports/tmp/inc-logs.txt
  ```
- Snapshot read-only database evidence (`jobs`, `credit_ledger`, `audit_events`) for the affected timestamps.
- Capture screenshots of firing alerts and affected dashboards.
- Never overwrite ModSecurity audit logs or delete git history prematurely.

## 4. Remediate
- Reproduce the defect locally with a failing test.
- Implement the smallest safe fix (e.g., missing ownership check, rate limit, env config fix, dependency upgrade).
- Run CI gates (`tsc`, tests, `bundle-audit.mjs`, `npm audit`, `gitleaks`, `trivy`).
- For leaked secrets: **revoking/rotating the secret is mandatory** — merely deleting it from Git HEAD is NOT enough.

## 5. Recover & Reconcile
- Deploy fixed version; verify `docker compose ps` healthy and `synthetic_generate_success == 1`.
- For failed/abandoned jobs: run the reconciliation SQL in `reports/postmortem.md` §6, perform dry-run review, and issue idempotent `refund` ledger entries only once approved.
- Watch alerts for 30–60 minutes after recovery.

## 6. Communicate
- Internal stakeholders: share concise status updates every 30 minutes during SEV-1 (impact, current action, ETA).
- Affected users (if billing or privacy impacted): send factual notification detailing what happened, exact credits restored (if applicable), and what changed.
- Complete a blameless postmortem within 48 hours (`reports/postmortem.md` template) with owners and deadlines.
