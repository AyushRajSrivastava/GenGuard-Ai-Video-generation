# Security Test Methodology & Results Report

All testing was strictly restricted to **this local demo application** (no EDXSO production systems or third-party hosts touched).

## 1. Methodology
1. **Static & Bundle Inspection:** Ran `node security/scripts/bundle-audit.mjs frontend/dist` against the real Vite production build.
2. **Dependency Auditing:** Ran `npm audit` against `backend` and `frontend` lockfiles.
3. **Auth, RBAC & Credit Invariant Tests:** Ran Vitest + Supertest (`backend/tests/auth.test.ts`, `backend/tests/jobs-and-credits.test.ts`) verifying Argon2id hashing, JWT `iss`/`aud`/`exp`, `401`/`403` enforcement, Turnstile test-mode guard, login rate limit, per-job ownership, private artifact traversal protection, idempotency replay, concurrent overspend prevention, and reserve/charge/release invariants.
4. **Intentional Vulnerabilities Before/After Exercise:**
   - Labelled vulnerable commit: `bd91f1d` (`demo(vuln): intentionally remove job ownership check and login rate limit — DO NOT DEPLOY`).
   - Fix commit: `d0827df` (`fix(m4): restore job ownership check and login rate limit; add security evidence and docs`).
   - Executed `security/scripts/verify-vuln-state.mjs` over local HTTP against the compiled Express app (`backend/dist/app.js`) on both commits.
5. **Prepared Live-Stack Scripts (Pending Docker):** `security/scripts/test-rls.sql` (live Postgres `FORCE RLS` & role check), `security/scripts/scraping-test.mjs` (local controlled scraping test hitting `edge:8080`), plus CI workflows for `gitleaks`, `trivy`, and optional ZAP baseline.

## 2. Actual Executed Results (2026-12-29)

### A. Before/After Remediation Evidence (`verify-vuln-state.mjs`)
- **Harness limitation (disclosed honestly):** Ran against the compiled Express HTTP server with an **in-memory** repository (no PostgreSQL `FORCE RLS` active because Docker/Postgres is not installed on this machine).

| Test | Before (`bd91f1d`, `vuln-before.json`) | After (`d0827df`, `vuln-after.json`) |
|---|---|---|
| `jobOwnershipCheckPresentInCompiledCode` | `false` | `true` |
| Bob requesting Alice's job (`GET /api/jobs/:id`) | **`200`** (IDOR exposed!) | **`404`** (blocked) |
| 6 rapid failed logins (`LOGIN_RATE_LIMIT_MAX=3`) | **`[401, 401, 401, 401, 401, 401]`** | **`[401, 429, 429, 429, 429, 429]`** *(2 signups + 1 login hit shared cap of 3)* |

### B. Automated Unit & API Test Suite (`vitest run`)
- **Result:** `2 passed (2)` test files, **`9 passed (9)`** tests after fixes.

### C. Production Frontend Bundle Audit (`bundle-audit.mjs`)
- **Scanned:** `frontend/dist/index.html` (423 B), `assets/index-BSgQneJ7.css` (2,077 B), `assets/index-Cb7YJmzi.js` (150,677 B).
- **Result:** **`PASS` — 0 findings** (no `localhost`, `127.0.0.1`, private keys, JWT secrets, DB/Redis URLs, or internal Docker hostnames).

### D. Dependency Audits (`npm audit`)
- **Frontend:** **`0 vulnerabilities`** (72 packages).
- **Backend:** **`10 vulnerabilities (6 moderate, 1 high, 3 critical)`** — full breakdown logged honestly in [security/findings.md](../security/findings.md) (`F-003`, `F-004`, `F-005`). Key note: the 3 critical findings are dev-only transitive `tinypool` issues via `vitest` (not installed in the runtime Docker image); the 1 high finding is `zod <4.6.6` (breaking major upgrade required; mitigated short-term by `64kb` body limit + string caps).

## 3. Not Yet Executed (Requires Docker / GitHub Actions)
- Live PostgreSQL `FORCE RLS` & role attribute check (`security/scripts/test-rls.sql`) — **Pending Docker Run** (also confirm whether RLS blocks `F-001` on `bd91f1d` directly against Postgres!).
- Live Nginx + ModSecurity + OWASP CRS probes (`403` on SQLi/XSS & `.env` path) — **Pending Docker Run**.
- Live controlled scraping test via `edge` (`security/scripts/scraping-test.mjs`) — **Pending Docker Run**.
- `gitleaks` git-history secret scan, `trivy` container image scan, and optional OWASP ZAP baseline — **Pending Docker / CI Run**.
