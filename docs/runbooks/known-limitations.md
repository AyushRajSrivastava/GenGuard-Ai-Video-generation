# Known Limitations & Honest Gaps

A clear explanation of what this local stack **can** and **cannot** stop is better than unsupported security claims.

## 1. What Our Edge Controls (Nginx + ModSecurity + OWASP CRS + Turnstile Test Keys) **CAN** and **CANNOT** Stop

### Can stop / slow down:
- Common automated injection/XSS payloads caught by OWASP CRS paranoia level 1 (`403`).
- Obvious scanner probe paths (`/.env`, `/.git`, `/wp-admin`, `/phpmyadmin`) and oversized query strings.
- Single-IP high-rate request bursts and basic scraping (`429` at Nginx + `express-rate-limit`).
- Simple missing-token bots hitting `/api/auth/login` or `/signup` (when Turnstile is enforced).

### **CANNOT** stop:
- **Volumetric DDoS** exhausting upstream network bandwidth or a single host's CPU (unlike Cloudflare's global anycast edge).
- **Distributed residential botnets** rotating many IPs below each per-IP limit.
- **Slow, authenticated AI browser agents** that behave like a real logged-in user and stay under per-user rate limits.
- **Zero-day / novel application-logic flaws** (e.g., IDOR, broken credit math, business-logic abuse) — those require proper authz, `FORCE RLS`, and transaction invariants.
- **Real human CAPTCHA bypasses / CAPTCHA farms** — and note that in this local demo, Turnstile uses Cloudflare's **official always-pass test keys** (`1x00000000000000000000AA`) plus an offline `test-bypass` mode (blocked when `NODE_ENV=production`). That proves integration wiring, **not** live bot deterrence!
- **HTTPS/TLS termination & HSTS:** Local Compose listens on plain HTTP (`127.0.0.1:8080`). Real production must terminate TLS 1.2+/1.3 at Cloudflare/load balancer with strict HSTS.

## 2. Environment & Verification Gaps (Measured Honestly on 2026-12-29)
- **Docker not installed on this authoring machine:** Full Compose startup, live PostgreSQL `FORCE RLS` execution (`security/scripts/test-rls.sql`), live ModSecurity CRS testing, live scraping test through `edge`, live Playwright synthetic check, Grafana dashboard screenshot, firing alert screenshot, `k6` 50-VU load test, `gitleaks`, `trivy`, and optional ZAP baseline could **not** be executed here. All code, scripts, and configs are committed and ready to run.
- **Intentional vuln harness scope:** `security/scripts/verify-vuln-state.mjs` tested the compiled Express server over real local TCP/HTTP, but used an in-memory repository without PostgreSQL `FORCE RLS`. Confirm on live Postgres whether `FORCE RLS` blocks `F-001` on commit `bd91f1d` and record the exact result.
- **Open dependency findings:** `backend` `npm audit` reported 10 findings (see `security/findings.md` `F-003`–`F-005`), all requiring breaking major upgrades (`zod@4`, `bullmq@6`, `vitest@5`). Runtime risks are documented and mitigated short-term rather than ignored.
- **Synthetic lockfile:** `synthetic/package.json` does not yet have a committed `package-lock.json` (its `Dockerfile` uses `npm ci || npm install`). Generate and commit one after installing Docker or Playwright if strict lockfile pinning is required.
- **Alertmanager receiver:** Configured to post to a local loopback stub webhook (`127.0.0.1:9093/api/v2/alerts`) to stay free and credential-free — swap in a real Slack/Discord/PagerDuty webhook via secret env var in production.
- **Local artifact storage vs. S3/R2:** Uses a private Docker volume manifest JSON file instead of cloud object storage (S3/Supabase Storage) to stay zero-cost and local.
- **Single-user load-test scaling limit:** At 50 VUs generating 1 job / 10s with 30–90s worker sleep, queue depth will exceed worker drain capacity on one 16 GB laptop — that intentionally illustrates queueing behaviour, not full production capacity.
