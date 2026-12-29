# Setup, Deployment & Rollback Runbook

## 1. Prerequisites
- **Docker Desktop** with WSL2 backend enabled (Windows 16 GB RAM tip: create `%UserProfile%\.wslconfig` containing `memory=7GB` and `processors=4`, then run `wsl --shutdown` so Docker doesn't starve Windows).
- Optional: GitHub account for CI/CD (no local `k6`, `gitleaks`, or `trivy` installs needed — run via Docker images).

## 2. First-Time Local Setup
```powershell
Copy-Item .env.example .env
# Edit .env and replace EVERY CHANGE_ME placeholder with strong local random values!
# Note: keep VITE_API_BASE_URL=/api (never localhost).
```
Start the complete stack:
```powershell
docker compose up -d --build
docker compose ps
```
Expected local endpoints (bound to `127.0.0.1` only):
- App (via Nginx + ModSecurity edge): `http://127.0.0.1:8080`
- Grafana dashboard (provisioned automatically): `http://127.0.0.1:3000` (user/pass from `.env`)
- Internal-only (not bound on host): Postgres, Redis, API, worker, Prometheus, Alertmanager, synthetic checker.

## 3. Quick Verification Checks
1. **Verify `FORCE RLS` & least-privilege roles:**
   ```powershell
   docker compose exec -T postgres psql -U api_role -d edxso_studio < security/scripts/test-rls.sql
   ```
2. **Verify ModSecurity WAF blocks probes:**
   ```powershell
   curl.exe -i "http://127.0.0.1:8080/.env"
   curl.exe -i "http://127.0.0.1:8080/api/health?q=1%20UNION%20SELECT%201,2,3"
   # Expect HTTP 403
   ```
3. **Run controlled scraping test (local only):**
   ```powershell
   node security/scripts/scraping-test.mjs --url http://127.0.0.1:8080 --count 40
   ```
4. **Trace one `request_id` end-to-end across API & worker JSON logs:**
   ```powershell
   docker compose logs api worker | Select-String "<requestId>"
   ```
5. **Trigger `SyntheticGenerateFailed` alert safely (< 5 min) & screenshot it:**
   - Temporarily rebuild frontend with a broken API URL:
     ```powershell
     $env:VITE_API_BASE_URL = "http://127.0.0.1:8000/api"
     docker compose up -d --build frontend
     ```
   - Wait ~2–3 minutes; check Grafana alert status or:
     ```powershell
     docker compose exec prometheus wget -qO- http://127.0.0.1:9090/api/v1/alerts
     ```
   - Capture screenshot, then restore immediately:
     ```powershell
     $env:VITE_API_BASE_URL = "/api"
     docker compose up -d --build frontend
     ```
6. **Optional Docker-based security scans:**
   ```powershell
   docker run --rm -v "${PWD}:/repo" zricethezav/gitleaks:latest detect --source=/repo -v
   docker build -t edxso-api:local ./backend
   docker run --rm aquasec/trivy:latest image --severity CRITICAL,HIGH edxso-api:local
   # Optional OWASP ZAP baseline:
   docker run --rm --network host ghcr.io/zaproxy/zaproxy:stable zap-baseline.py -t http://127.0.0.1:8080
   ```

## 4. Deployment & Rollback
- **Standard deployment:**
  1. Ensure CI workflow (`.github/workflows/ci.yml`) passed all blocking checks (tests, `bundle-audit.mjs` `"localhost"` gate, `gitleaks`, runtime `npm audit`, `trivy` CRITICAL).
  2. Tag the release commit/image (`git tag vX.Y.Z` / image tag).
  3. Run `docker compose up -d --build` (or pull the tagged image in hosted environments).
  4. Wait for healthchecks + confirm `synthetic_generate_success == 1`.
- **Rollback (target < 5 minutes):**
  1. Checkout previous known-good tag (or switch image tag in `.env`): `git checkout <previous-tag>`.
  2. Rebuild & restart app containers only (preserve DB volumes!): `docker compose up -d --build frontend api worker edge`.
  3. Confirm `docker compose ps` healthy and `synthetic_generate_success == 1`.
  4. Note: SQL migrations are additive (`001_init.sql`, `002_roles_and_rls.sql`); write backwards-compatible schema changes before ever dropping columns.

## 5. Clean Shutdown & Data Persistence
- Stop containers while **keeping** PostgreSQL, Redis, artifacts, and Grafana data:
  ```powershell
  docker compose down
  ```
- Wipe **all** local volumes (destructive — asks confirmation mentally before running!):
  ```powershell
  docker compose down -v
  ```
