# Load Tests (k6 — 50 Concurrent Users)

All tests run strictly against the local Docker Compose stack (`http://127.0.0.1:8080`).

## Why `docker-compose.loadtest.yml` Exists
All 50 virtual users originate from **one IP** (`127.0.0.1`). Without the load-test override, Nginx (`EDGE_RATE_LIMIT_RATE=20r/s`) and `API_IP_RATE_LIMIT_MAX=120` would block legitimate multi-user traffic from the same IP.

`docker-compose.loadtest.yml` raises **only shared-IP limits** (`200r/s`, `API_IP_RATE_LIMIT_MAX=2000`, `LOGIN_RATE_LIMIT_MAX=500`) while keeping the **per-user** generation limit (`10 req/min/user`) active across 50 distinct fictional accounts (`loadtest-01@example.test` .. `loadtest-50@example.test`). Worker simulated duration remains **30–90 seconds** for reported results.

## Commands (Baseline vs Tuned)

1. Add `SEED_LOADTEST_USERS=50` and a local `LOADTEST_USER_PASSWORD=...` to `.env`.
2. **Baseline (`WORKER_CONCURRENCY=2`):**
   ```powershell
   $env:LOADTEST_WORKER_CONCURRENCY = "2"
   docker compose -f docker-compose.yml -f docker-compose.loadtest.yml up -d --build
   docker run --rm --network host `
     -e BASE_URL=http://127.0.0.1:8080 `
     -e LOADTEST_USER_PASSWORD=YOUR_LOCAL_LOADTEST_PW `
     -v "${PWD}/load-tests:/scripts" `
     grafana/k6 run --summary-export=/scripts/baseline-summary.json /scripts/generate-load.js
   ```
3. **Tuned (`WORKER_CONCURRENCY=10`):**
   ```powershell
   $env:LOADTEST_WORKER_CONCURRENCY = "10"
   docker compose -f docker-compose.yml -f docker-compose.loadtest.yml up -d worker
   docker run --rm --network host `
     -e BASE_URL=http://127.0.0.1:8080 `
     -e LOADTEST_USER_PASSWORD=YOUR_LOCAL_LOADTEST_PW `
     -v "${PWD}/load-tests:/scripts" `
     grafana/k6 run --summary-export=/scripts/tuned-summary.json /scripts/generate-load.js
   ```
4. Capture Grafana screenshots of **BullMQ Queue Length**, **HTTP Request Rate**, and **API Response Time p95** during both runs.
5. Copy exact measured numbers from `baseline-summary.json` and `tuned-summary.json` into `reports/load-test-report.md`.
6. Restore normal rate limits afterwards: `docker compose up -d`.
