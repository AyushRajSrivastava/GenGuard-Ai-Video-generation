# Load Tests (k6 — 50 Concurrent Users)

All tests run strictly against the local Docker Compose stack (never public or third-party hosts).

## Why `docker-compose.loadtest.yml` Exists
All 50 virtual users originate from **one IP**. Without the load-test override, Nginx (`EDGE_RATE_LIMIT_RATE=20r/s`) and `API_IP_RATE_LIMIT_MAX=120` would block legitimate multi-user traffic from the same IP.

`docker-compose.loadtest.yml` raises **only shared-IP limits** (`200r/s`, `API_IP_RATE_LIMIT_MAX=2000`, `LOGIN_RATE_LIMIT_MAX=500`) while keeping the **per-user** generation limit (`10 req/min/user`) active across 50 distinct fictional accounts (`loadtest-01@example.test` .. `loadtest-50@example.test`). Worker simulated duration remains **30–90 seconds** for reported results.

## Verified Commands (Windows Docker Desktop — Tested 2026-12-30)

> **Windows Docker Desktop networking note:** `--network host` is not shared with Windows loopback by default, so attach `grafana/k6:latest` directly to the Compose network `sidequest_app_net` and target `http://edge:8080`.

1. Ensure `SEED_LOADTEST_USERS=50` and a local `LOADTEST_USER_PASSWORD=...` are set in `.env` (and run `docker compose up -d seed` if adding later).
2. **Baseline (`WORKER_CONCURRENCY=2`):**
   ```powershell
   $env:LOADTEST_WORKER_CONCURRENCY = "2"
   docker compose -f docker-compose.yml -f docker-compose.loadtest.yml up -d --no-build edge api worker
   docker run --rm --network sidequest_app_net `
     -e BASE_URL=http://edge:8080 `
     -e LOADTEST_USER_PASSWORD=YOUR_LOCAL_LOADTEST_PW `
     -e DURATION=2m `
     -v "${PWD}/load-tests:/scripts" `
     grafana/k6:latest run --summary-export=/scripts/baseline-summary.json /scripts/generate-load.js
   ```
3. **Clear leftover baseline queue before tuned run (for an isolated comparison):**
   ```powershell
   docker compose stop worker
   docker compose exec -T redis redis-cli -a YOUR_LOCAL_REDIS_PW FLUSHDB
   docker compose exec -T postgres psql -U postgres -d edxso_studio -c "UPDATE jobs SET status='cancelled' WHERE idempotency_key LIKE 'k6-%' AND status IN ('queued','processing');"
   ```
4. **Tuned (`WORKER_CONCURRENCY=10`):**
   ```powershell
   $env:LOADTEST_WORKER_CONCURRENCY = "10"
   docker compose -f docker-compose.yml -f docker-compose.loadtest.yml up -d --no-build worker
   docker run --rm --network sidequest_app_net `
     -e BASE_URL=http://edge:8080 `
     -e LOADTEST_USER_PASSWORD=YOUR_LOCAL_LOADTEST_PW `
     -e DURATION=2m `
     -v "${PWD}/load-tests:/scripts" `
     grafana/k6:latest run --summary-export=/scripts/tuned-summary.json /scripts/generate-load.js
   ```
5. **Restore normal rate limits & clean stale `k6-%` jobs afterwards:**
   ```powershell
   docker compose stop worker
   docker compose exec -T redis redis-cli -a YOUR_LOCAL_REDIS_PW FLUSHDB
   docker compose exec -T postgres psql -U postgres -d edxso_studio -c "UPDATE jobs SET status='cancelled' WHERE idempotency_key LIKE 'k6-%' AND status IN ('queued','processing');"
   docker compose up -d --no-build edge api worker
   ```

*Note: `load-tests/*.json` is gitignored because `--summary-export` includes `setup_data.tokens` (synthetic JWTs).*
