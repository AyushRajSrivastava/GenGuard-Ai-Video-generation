# Security Test Methodology & Results Report

All testing was strictly restricted to **this local demo application** (no EDXSO production systems or third-party hosts touched).

## 1. Methodology
1. **Static & Bundle Inspection:** Ran `node security/scripts/bundle-audit.mjs` on both the clean production build (`frontend/dist`) and a synthetic negative test bundle containing `"http://localhost:8000/api"`.
2. **Dependency Auditing:** Ran `npm audit` against `backend` and `frontend` lockfiles.
3. **Auth, RBAC & Credit Invariant Tests:** Ran Vitest + Supertest (`backend/tests/auth.test.ts`, `backend/tests/jobs-and-credits.test.ts`) verifying Argon2id hashing, JWT `iss`/`aud`/`exp`, `401`/`403` enforcement, Turnstile test-mode guard, login rate limit, per-job ownership, private artifact traversal protection, idempotency replay, concurrent overspend prevention, and reserve/charge/release invariants.
4. **Intentional Vulnerabilities Before/After Exercise:**
   - Labelled vulnerable commit: `bd91f1d` (`demo(vuln): intentionally remove job ownership check and login rate limit — DO NOT DEPLOY`).
   - Fix commit: `d0827df` (`fix(m4): restore job ownership check and login rate limit; add security evidence and docs`).
   - Executed `security/scripts/verify-vuln-state.mjs` over local HTTP (in-memory repository) on both commits, **and** executed `bd91f1d`'s exact SQL query (`SELECT * FROM jobs WHERE id = $1 LIMIT 1`) directly against **live PostgreSQL `api_role` with `FORCE RLS`** on 2026-12-30.
5. **Live Edge, WAF, Headers & Scraping Tests:** Probed `http://127.0.0.1:8080` (`edge` Nginx + ModSecurity v3 + OWASP CRS `4.25.3` PL1) and ran `security/scripts/scraping-test.mjs --count 80`.
6. **Live E2E Ownership, RBAC, Artifact & Request-ID Tracing:** Created a job as Alice, replayed the same `Idempotency-Key`, verified Bob got `404` on both job and artifact, Alice got `403` on `/api/admin/summary`, admin got `200`, waited `63.2s` for worker completion, and verified `request_id` propagated into worker JSON logs and credit ledger recorded `grant` → `reserve` → `charge` once.
7. **Automated Scanners (Docker):** Ran `zricethezav/gitleaks:latest` across all 9 git commits and `aquasec/trivy:latest` (`--severity CRITICAL,HIGH --ignore-unfixed`) against `sidequest-api:latest`, `sidequest-frontend:latest`, and `sidequest-edge:latest`.

## 2. Actual Executed Results

### A. Before/After Remediation Evidence (`bd91f1d` → `d0827df` + Live Postgres RLS)

| Test | Before (`bd91f1d`, in-memory) | `bd91f1d` SQL on Live Postgres (`FORCE RLS`) | After (`d0827df`, fixed) |
|---|---|---|---|
| `jobOwnershipCheckPresentInCompiledCode` | `false` | — (missing `AND user_id = $2`) | `true` |
| Bob reading Alice's job | **`200`** (IDOR exposed in-memory without RLS) | **`0` rows returned** (**blocked by `jobs_api_select` `FORCE RLS`!**; Alice control returned `1` row) | **`404`** (app + RLS defense-in-depth) |
| 6 rapid failed logins (`LOGIN_RATE_LIMIT_MAX=3`) | **`[401, 401, 401, 401, 401, 401]`** | — | **`[401, 429, 429, 429, 429, 429]`** *(2 signups + 1 login hit shared cap of 3)* |

### B. Live PostgreSQL Role & `FORCE RLS` Audit (`security/scripts/test-rls.sql`, 2026-12-30)
- `api_role`, `migrator_role`, `worker_role`: **all** `rolsuper=f`, `rolcreaterole=f`, `rolcreatedb=f`, `rolbypassrls=f`.
- All 5 tenant tables (`audit_events`, `credit_ledger`, `credits_accounts`, `jobs`, `users`): **`relrowsecurity=t`, `relforcerowsecurity=t`**.
- Fail-closed with no `app.current_user_id`: `visible_jobs=0`, `visible_credits=0`, `visible_ledger=0`.
- Unrelated UUID (`00000000-0000-0000-0000-000000000001`): `visible_jobs=0`.

### C. Live Edge WAF, Headers & Controlled Scraping Test (2026-12-30)
- `GET /api/health` → **`200`** | `GET /` → **`200`** | `GET /metrics` → **`403`** (blocked by `edge`)
- `GET /.env` → **`403`** (custom ModSecurity rule `1001001`)
- `GET /api/health?q=1%20UNION%20SELECT%201,2,3` → **`403`** (OWASP CRS SQLi)
- `GET /api/health?q=%3Cscript%3Ealert(1)%3C/script%3E` → **`403`** (OWASP CRS XSS)
- `GET /api/health?q=<1100 'a' chars>` → **`400`** (custom ModSecurity rule `1001002`)
- Response headers verified: `Server: nginx` (version hidden), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=()`, `Content-Security-Policy` restricting scripts/frames/connect to `'self'` + `https://challenges.cloudflare.com`.
- Controlled scraping (`node security/scripts/scraping-test.mjs --url http://127.0.0.1:8080 --count 80`): **`315 ms`**, **`41 × HTTP 401`**, **`39 × HTTP 429`**.

### D. Live E2E Ownership, Ledger & Request-ID Trace (2026-12-30)
- Alice `POST /api/generate` (`X-Request-Id: e2e-trace-1798653001392`) → **`202`** (`15 ms`, `jobId: 45de6c85-d645-4db9-9961-e40782bfa301`).
- Duplicate `Idempotency-Key` replay → **`200`**, same `jobId` (`idempotencyReplaySameJob: true`).
- Bob `GET /api/jobs/:id` → **`404`**; Bob `GET /api/jobs/:id/artifact` → **`404`**.
- Alice `GET /api/admin/summary` → **`403`**; Admin `GET /api/admin/summary` → **`200`** (`totalUsers: 54`).
- Worker log inherited exact `requestId: "e2e-trace-1798653001392"` and slept `63,236 ms`.
- Completed ledger: `grant (100)` → `reserve (10)` → `charge (10)` (`available: 90, reserved: 0`). Owner artifact download returned **`200`**.

### E. Live Synthetic Incident-Detection Alert (`SyntheticGenerateFailed`)
- Broken frontend (`VITE_API_BASE_URL=http://127.0.0.1:8000/api`) deployed: `2026-12-30T17:58:27Z`.
- Alert entered `pending`: `2026-12-30T17:59:39Z` (**72 s**).
- Alert entered **`firing`** & Alertmanager received (`active`): **`2026-12-30T18:00:39Z`** (**132 s = 2 min 12 s**, well under 5 min).
- Visual evidence: [alert-firing-prometheus.png](evidence/alert-firing-prometheus.png) · [grafana-alert-state.png](evidence/grafana-alert-state.png).
- Restored to `/api` at `2026-12-30T18:02:28Z`; `synthetic` recovered to `1`.

### F. Automated Unit, Bundle, Secret & Container Scans
- **Vitest (`npm --prefix backend test`):** `2 passed (2)` test files, **`9 passed (9)`** tests after replacing hardcoded dummy test `JWT_SECRET`s with `randomBytes(32)`.
- **Production Bundle Audit (`bundle-audit.mjs`):**
  - Clean `frontend/dist` (3 files): **`PASS` (`EXIT_CODE=0`, 0 findings)**.
  - Negative test bundle containing `http://localhost:8000/api`: **`FAIL` (`EXIT_CODE=1`, rule `localhost_reference`)**.
- **Gitleaks (`zricethezav/gitleaks:latest`):**
  - Initial run across 9 commits flagged **2** dummy unit-test `JWT_SECRET` fixtures (`F-011`). Zero real secrets found.
  - Replaced both fixtures with `randomBytes(32).toString("hex")` and added their 2 exact historical fingerprints to `.gitleaksignore`; re-run returned **`no leaks found` (`EXIT_CODE=0`)**.
- **Trivy (`aquasec/trivy:latest --severity CRITICAL,HIGH --ignore-unfixed`):**
  - `sidequest-edge:latest` (`alpine 3.24.4`): **`0`** vulnerabilities.
  - `sidequest-api:latest` (`debian 12.15`): **`0`** OS vulnerabilities, **`0`** `/app/node_modules/*` CRITICAL/HIGH vulnerabilities, **`36`** (`35 HIGH, 1 CRITICAL`) in bundled `/usr/local/lib/node_modules/npm/...` CLI (`F-012`).
  - `sidequest-frontend:latest` (`alpine 3.21.3`): **`78`** (`75 HIGH, 3 CRITICAL`) in older `nginxinc/nginx-unprivileged:1.27-alpine` base OS packages (`F-013`).
- **`npm audit`:** Frontend `0 vulnerabilities`; Backend `10 vulnerabilities (6 moderate, 1 high zod, 3 critical dev-only tinypool)` logged as `F-003`–`F-005`.

## 3. Not Yet Executed
- **OWASP ZAP baseline scan** (optional manual scan configured in CI).
- **GitHub Actions hosted CI run** (requires explicit approval to push to GitHub).
