# ADR 005: Edge Layer — Nginx with ModSecurity and OWASP CRS

- **Status:** Accepted
- **Problem:** Provide a reproducible local WAF, rate-limiting, and reverse-proxy layer without requiring paid cloud plans or exposing a local laptop to the public internet.
- **Decision:** Run `owasp/modsecurity-crs:nginx` as the single `edge` container in front of `frontend` and `api`, with paranoia level 1, rate limits, security headers, and env-driven rate overrides in `docker-compose.loadtest.yml` for the 50-VU single-IP test.
- **Alternatives considered:** Live Cloudflare tunnel (exposes local laptop and requires external account), Express middleware only (no WAF/CRS layer), heavy Envoy/Kong stack (harder for a fresher to explain).
- **Failure behaviour:** Bad/malicious payloads (e.g., SQLi/XSS probes) return `403` and log to ModSecurity audit log; high bursts return `429`. Cannot stop distributed residential botnets, valid-account business-logic abuse, or DDoS at upstream ISP level (documented in `docs/runbooks/known-limitations.md`).
- **Verification:** `docker compose up` + sample SQLi/XSS probe + controlled scraping script.
