# Answering the Assignment Question: AI Browser Agents & Unauthorized Exposure

> **Question (PDF p. 5):** *"If an AI browser agent or an unauthorized user interacts with a web application, how would you determine what they can see, what they can access, what they can extract and what controls would reduce that risk?"*

## 1. What can they **see**?
An AI browser agent sees everything a real browser receives — even items hidden visually with CSS:
- **Public HTML, JS bundles, source maps, CSS** (including route names, internal API paths, feature flags, validation rules, error messages, and accidentally bundled prompts or secrets).
- **DOM & accessibility tree** (aria labels, `data-*` attributes, hidden buttons, admin-only UI tabs shipped to everyone).
- **Browser network tab** (JSON fields returned by APIs that the UI doesn't render, response headers, JWT payloads which are base64-readable — never encrypted!).

**How I determine it:**
- Run a bundle audit on `frontend/dist` (`security/scripts/bundle-audit.mjs`), disable production source maps (`sourcemap: false`), inspect Network responses in DevTools for over-fetched fields, and keep prompts/business logic strictly on the backend.

## 2. What can they **access**?
Anything the server allows given the credentials (or lack of credentials) they present:
- Unauthenticated endpoints (signup, login, health, public docs).
- Other users' objects if IDOR / missing ownership checks exist (`GET /api/jobs/:id`, `GET /api/jobs/:id/artifact`).
- Admin endpoints if RBAC is enforced only in the UI rather than the server (`GET /api/admin/summary`).
- Direct internal services (`postgres`, `redis`, `/metrics`) if accidentally exposed on public ports.

**How I determine it:**
- Map every route, role, DB table, and file store (`security/attack-surface.md`).
- Test unauthenticated, invalid-token, expired-token, cross-user (User A vs User B), and privilege-escalation requests automatically (Supertest + `security/scripts/verify-vuln-state.mjs` + live `security/scripts/test-rls.sql`).

## 3. What can they **extract**?
Data returned across allowed endpoints at machine speed:
- Bulk job listings, metadata, or downloaded artifacts via pagination/enumeration.
- Account existence or password guesses via unlimited login attempts.
- Proprietary prompt templates, pricing rules, or AI outputs if stored client-side or over-returned.

**How I determine it:**
- Run controlled rate/scraping tests against our own local demo app (`security/scripts/scraping-test.mjs`), inspect response payloads for unnecessary fields, and monitor `auth_failures_total`, `rate_limit_hits_total`, and `admin_requests_total`.

## 4. What controls reduce the risk?
No single control is enough — stack independent layers:
- **Prevent leaking secrets/IP:** Keep prompts, secrets, and scoring/billing logic strictly server-side; disable prod source maps; fail CI on `"localhost"` or secret patterns (`bundle-audit.mjs`, `gitleaks`).
- **Enforce authorization server-side & in the database:** Verify JWT (`iss`/`aud`/`exp`) + RBAC on every route, check `user_id` in queries, AND enforce PostgreSQL `FORCE ROW LEVEL SECURITY` with non-owner roles (`api_role`, `worker_role`) as a backstop. Return `404` on foreign object IDs.
- **Keep data & internal services private:** No public host ports for Postgres/Redis/Prometheus; serve artifacts from a private volume via an authenticated API endpoint with path-traversal protection.
- **Slow down automation & bots:** Nginx + ModSecurity + OWASP CRS, per-IP and **per-user** rate limits, Cloudflare Turnstile (test keys in this local demo) — while acknowledging that an authenticated human-like AI browser agent can still act at slow human speeds (see `docs/runbooks/known-limitations.md`).
- **Detect & respond:** Structured JSON logs with `request_id`/`user_id`, Prometheus security alerts (`RepeatedAuthzFailures`, `AbnormalApiRateOr429Spike`, `UnexpectedAdminActivity`), and a 6-step IR runbook.
