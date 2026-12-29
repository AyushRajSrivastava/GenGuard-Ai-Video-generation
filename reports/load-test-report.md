# Load-Test Report (50 Concurrent Users)

> **Status: PENDING EXECUTION — NO RESULTS MEASURED YET.**
> Docker and `k6` are **not installed** on this development machine, so no performance numbers have been claimed or fabricated. Execute the commands in [load-tests/README.md](../load-tests/README.md) on a machine with Docker Desktop and fill in the exact values from `baseline-summary.json` and `tuned-summary.json`.

## Test Environment (Measured)
- **Date:** Pending live run
- **OS:** Windows
- **RAM:** 16 GB *(recommended `.wslconfig` cap: 6–8 GB for Docker Desktop WSL2)*
- **Docker / k6 installed during scaffolding:** No
- **Target:** `http://127.0.0.1:8080` (through `edge` Nginx + ModSecurity + OWASP CRS)
- **Script:** [load-tests/generate-load.js](../load-tests/generate-load.js)
- **Virtual Users:** 50 concurrent VUs (50 distinct fictional accounts `loadtest-01..50@example.test`)
- **Duration:** `2m` per run (`sleep(10)` per VU)
- **Worker simulated job duration:** `30000`–`90000` ms (kept at 30–90s per `AGENTS.md`)
- **Shared-IP override:** `docker-compose.loadtest.yml` raises `EDGE_RATE_LIMIT_RATE` (`20r/s` → `200r/s`), `EDGE_RATE_LIMIT_BURST` (`40` → `400`), `API_IP_RATE_LIMIT_MAX` (`120` → `2000`), and `LOGIN_RATE_LIMIT_MAX` (`10` → `500`) because all 50 VUs share `127.0.0.1`. **Per-user limit (`GENERATE_USER_RATE_LIMIT_MAX=10/min`) remains enabled.**

## Results Table (Fill From Raw k6 JSON Output)

| Metric | Baseline (`WORKER_CONCURRENCY=2`) | Tuned (`WORKER_CONCURRENCY=10`) | Change |
|---|---:|---:|---|
| Total HTTP requests (`http_reqs`) | _pending_ | _pending_ | _pending_ |
| Throughput (req/s) | _pending_ | _pending_ | _pending_ |
| API `POST /api/generate` avg latency (ms) | _pending_ | _pending_ | _pending_ |
| API `POST /api/generate` p95 latency (ms) | _pending_ | _pending_ | _pending_ |
| Failed request rate (`http_req_failed`) | _pending_ | _pending_ | _pending_ |
| Rate-limited responses (`429`) | _pending_ | _pending_ | _pending_ |
| Peak BullMQ `waiting` queue depth | _pending_ | _pending_ | _pending_ |
| Jobs completed during test window | _pending_ | _pending_ | _pending_ |

## Expected Bottleneck to Check First *(Hypothesis Only — Not a Measured Finding)*
- With 50 VUs submitting ~1 job every 10s (~5 jobs/s) and each job sleeping 30–90s (avg ~60s), a `WORKER_CONCURRENCY=2` worker completes only ~2 jobs/min (~0.033 jobs/s). Therefore, the API itself is expected to stay responsive (`202`), while the **BullMQ waiting queue** grows rapidly and triggers the `HighQueueLength` alert (`> 25 waiting for 2m`).
- Increasing `WORKER_CONCURRENCY` (and adjusting Postgres pool size if DB contention appears first) reduces queue growth rate, though fully draining 5 jobs/s at 60s/job would require ~300 concurrent workers (beyond a single 16 GB laptop — document honestly!).
