# Load-Test Report (50 Concurrent Users)

> **Status: EXECUTED LIVE on 2026-12-30** against the full local Docker Compose stack (including Nginx + ModSecurity + OWASP CRS edge proxy, Express API, BullMQ worker, Redis 7, and PostgreSQL 16 with `FORCE RLS`). All numbers below come verbatim from the raw k6 summary JSON exports (`load-tests/baseline-summary.json` and `load-tests/tuned-summary.json`, gitignored because they embed synthetic JWTs) and live Prometheus queries.

## Test Environment (Measured)
- **Date:** 2026-12-30 (UTC `18:03`–`18:08`)
- **Host OS:** Windows (Docker Desktop `4.103.0`, Engine `29.10.2`, Compose `v5.8.1`)
- **Docker VM allocation:** `7,940,612,096` bytes RAM (~7.4 GiB), `12` vCPUs
- **Target:** `http://edge:8080` over Docker network `sidequest_app_net` (through `edge` Nginx + ModSecurity + OWASP CRS PL1)
- **Script:** [load-tests/generate-load.js](../load-tests/generate-load.js)
- **Tool:** `grafana/k6:latest`
- **Virtual Users:** `50` concurrent VUs (`loadtest-01@example.test` .. `loadtest-50@example.test`, seeded with `1,000` credits each)
- **Duration:** `2m` per run (`sleep(10)` think time per VU, ~600 `POST /api/generate` + 50 logins = `650` HTTP requests)
- **Worker simulated job duration:** `30000`–`90000` ms (kept at 30–90s per `AGENTS.md`)
- **Shared-IP override:** `docker-compose.loadtest.yml` raises `EDGE_RATE_LIMIT_RATE` (`20r/s` → `200r/s`), `EDGE_RATE_LIMIT_BURST` (`40` → `400`), `API_IP_RATE_LIMIT_MAX` (`120` → `2000`), and `LOGIN_RATE_LIMIT_MAX` (`10` → `500`) because all 50 VUs share one IP. **Per-user limit (`GENERATE_USER_RATE_LIMIT_MAX=10/min`) remained active.**
- **Isolation between runs:** Before the tuned run, the worker was stopped, Redis was flushed (`FLUSHDB`), and the `595` remaining baseline `k6-%` queued/processing rows were marked `cancelled` so the baseline backlog did not contaminate the tuned measurement.

## Before / After Results (Exact Measured Values)

| Metric | Baseline (`WORKER_CONCURRENCY=2`) | Tuned (`WORKER_CONCURRENCY=10`) | Change |
|---|---:|---:|---|
| Total HTTP requests (`http_reqs`) | `650` (`50` logins + `600` generates) | `650` (`50` logins + `600` generates) | `0` |
| Throughput (req/s) | `5.19` (`5.1917/s`) | `5.23` (`5.2338/s`) | `+0.8%` |
| Job acceptance rate (`iterations/s`) | `4.79/s` | `4.83/s` | `+0.8%` |
| `POST /api/generate` avg latency (ms) | `45.31` | `47.15` | `+4.0%` |
| `POST /api/generate` p95 latency (ms) | `261.86` | `194.76` | **`-25.6%`** |
| `POST /api/generate` max latency (ms) | `321.76` | `221.61` | **`-31.1%`** |
| Overall `http_req_duration` avg (ms) | `48.57` | `48.90` | `+0.7%` |
| Overall `http_req_duration` p95 (ms) | `252.90` | `187.63` | **`-25.8%`** |
| Failed request rate (`http_req_failed`) | `0.00%` (`0/650`) | `0.00%` (`0/650`) | `0` |
| Checks passed (`accepted/replay` + `jobId`) | `100.00%` (`1200/1200`) | `100.00%` (`1200/1200`) | `0` |
| Rate-limited responses (`429`) | `0` | `0` | `0` |
| BullMQ `waiting` queue at end of 2m run | **`596`** | **`576`** | **`-20` (`-3.4%`)** |
| Jobs completed during 2m window | **`4`** (`11` → `15`) | **`14`** (`0` → `14`) | **`3.5×` (`+250%`)** |

*Note: Grafana also briefly showed `597` waiting right after baseline because the periodic `synthetic` check added 1 job right before the screenshot.*

## What Broke First & What We Changed
1. **First bottleneck identified:** **Worker drain capacity**, not the API or Postgres. During the baseline run, the API accepted all `600` jobs cleanly (`0.00%` errors, `p95 = 261.86 ms`), while `WORKER_CONCURRENCY=2` completed only `4` jobs in 2 minutes (~2 jobs/min). As a result, the BullMQ `waiting` queue spiked to **`596`**, and Prometheus triggered the **`HighQueueLength`** alert (`> 25` waiting for `2m`, entered `pending` at `2026-12-30T18:03:39Z`).
2. **Credit safety under backlog:** On the baseline Grafana screenshot, `credits_reserved_total` jumped cleanly to `6,000` (`600` jobs × `10` credits) while `credits_charged_total` stayed at `150` (`15` completed jobs total) — proving credits are reserved without premature charging.
3. **Change applied:** Increased `LOADTEST_WORKER_CONCURRENCY` from `2` to `10` (fitting the worker's 10-connection PostgreSQL pool), keeping `SIM_DURATION_MIN_MS=30000` and `SIM_DURATION_MAX_MS=90000`.
4. **Effect:** Completed jobs in the 2-minute window rose **3.5×** (`4` → `14`), waiting depth fell by `20` (`596` → `576`, exact match: `14` completed + `10` active + `576` waiting = `600`), and overall API p95 stayed well under the `2000 ms` threshold (`187.63 ms`).

## Honest Scaling Limit
At `~4.8` incoming jobs/s (`~288` jobs/min) and `30–90s` simulated duration (avg `60s`), matching incoming arrival rate continuously would require roughly **~290–300 concurrent worker slots** horizontally scaled across multiple worker containers (or real autoscaling on queue depth). A single `10`-slot worker container intentionally illustrates queuing behaviour rather than claiming full steady-state capacity on one laptop.

## Visual Evidence
- Baseline (`WORKER_CONCURRENCY=2`, `597` waiting): [grafana-loadtest-baseline.png](evidence/grafana-loadtest-baseline.png)
- Tuned (`WORKER_CONCURRENCY=10`): [grafana-loadtest-tuned.png](evidence/grafana-loadtest-tuned.png)
