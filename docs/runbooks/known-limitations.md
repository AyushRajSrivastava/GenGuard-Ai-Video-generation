# Known Limitations & Honest Gaps

A clear explanation of what this local stack **can** and **cannot** stop is better than unsupported security claims.

## 1. What Our Edge Controls (Nginx + ModSecurity + OWASP CRS + Turnstile Test Keys) **CAN** and **CANNOT** Stop

### Can stop / slow down:
- Common automated injection/XSS payloads caught by OWASP CRS paranoia level 1 (`403` verified live on SQLi & XSS query probes).
- Obvious scanner probe paths (`/.env`, `/.git`, `/wp-admin`, `/phpmyadmin` — `403` verified live) and oversized query strings (`> 1024` bytes → `400` verified live).
- Single-IP high-rate request bursts and basic scraping (`429` verified live: `41 × 401`, `39 × 429` on 80 concurrent requests in 315 ms).
- Public exposure of Prometheus `/metrics` (`403` verified live at `edge`).
- Simple missing-token bots hitting `/api/auth/login` or `/signup` (when Turnstile is enforced).

### **CANNOT** stop:
- **Volumetric DDoS** exhausting upstream network bandwidth or a single host's CPU (unlike Cloudflare's global anycast edge).
- **Distributed residential botnets** rotating many IPs below each per-IP limit.
- **Slow, authenticated AI browser agents** that behave like a real logged-in user and stay under per-user rate limits.
- **Zero-day / novel application-logic flaws** (e.g., IDOR, broken credit math, business-logic abuse) — those require proper authz, `FORCE RLS`, and transaction invariants.
- **Real human CAPTCHA bypasses / CAPTCHA farms** — and note that in this local demo, Turnstile uses Cloudflare's **official always-pass test keys** (`1x00000000000000000000AA`) plus an offline `test-bypass` mode (blocked when `NODE_ENV=production`). That proves integration wiring, **not** live bot deterrence!
- **HTTPS/TLS termination & HSTS:** Local Compose listens on plain HTTP (`127.0.0.1:8080`). Real production must terminate TLS 1.2+/1.3 at Cloudflare/load balancer with strict HSTS.

## 2. Verified Live vs. Remaining Honest Gaps (Updated 2026-12-30)
- **Open dependency & image findings (logged honestly in [security/findings.md](../../security/findings.md)):**
  - `F-003` (`zod <4.6.6` HIGH), `F-004` (`tinypool` dev-only CRITICAL via `vitest`), `F-005` (`bullmq` transitive MODERATE) — require breaking major upgrades (`zod@4`, `vitest@5`, `bullmq@6`); mitigated short-term.
  - `F-012` (`sidequest-api:latest`): `0` OS CVEs and `0` `/app/node_modules/*` CRITICAL/HIGH CVEs, but `36` (`35 HIGH, 1 CRITICAL`) in the bundled `/usr/local/lib/node_modules/npm/` CLI (never invoked at runtime).
  - `F-013` (`sidequest-frontend:latest`): `78` (`75 HIGH, 3 CRITICAL`) in older `nginxinc/nginx-unprivileged:1.27-alpine` base OS (`alpine 3.21.3`). Bump to current `1.31-alpine3.24` in a follow-up PR.
- **Not yet run on GitHub Actions / optional scans:**
  - Hosted GitHub Actions workflow (`.github/workflows/ci.yml`) has not executed on GitHub yet (pushing requires explicit user approval). Equivalent checks (`tsc`, `vitest`, `bundle-audit.mjs`, `npm audit`, `gitleaks`, `trivy`) were executed locally.
  - Optional OWASP ZAP baseline scan has not been run yet.
- **Minor operational trade-offs:**
  - `synthetic/package.json` uses `node:22-alpine` + system `chromium` + pinned `playwright-core@1.49.1` (avoids the 743 MB `mcr.microsoft.com` image download) and does not yet have a committed `package-lock.json`.
  - Alertmanager uses a valid local-only receiver (`local-log-only`) with no outbound credentials — swap in a Slack/Discord/PagerDuty webhook via secret env var in production.
  - Local artifact storage uses a private Docker volume manifest JSON file instead of cloud object storage (S3/Supabase Storage) to stay free and local.
  - Load-test scaling limit: at `~4.8 jobs/s` (`~288/min`) with `30–90s` worker sleep, even `WORKER_CONCURRENCY=10` completes `14` jobs per 2m (`576` waiting); matching steady-state demand requires ~290–300 horizontally scaled worker slots.
  - Minor duplicate response headers (`X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`) appear twice on static frontend responses because both `frontend` Nginx and `edge` Nginx set them (harmless; can be deduplicated later).
