# ADR 006: Monitoring, Logs, and Synthetic Incident Detection

- **Status:** Accepted
- **Problem:** In the fictional incident, the frontend called `http://localhost:8000/api` for over 2 hours before anyone noticed because failed requests never reached the backend API.
- **Decision:** Deploy Prometheus, Alertmanager, and a provisioned Grafana dashboard early (M2). Use Pino structured JSON logs carrying `request_id` from API through BullMQ into worker logs. Add a `synthetic` Playwright container that opens the real built frontend through `edge`, logs in, clicks Generate every 60s, and fires an alert within ~2–3 minutes if it fails. Add a CI check failing if `frontend/dist` contains `"localhost"`.
- **Alternatives considered:** API-only `/health` ping (completely misses wrong frontend API URL!), manual Grafana clicking (not reproducible).
- **Failure behaviour:** If frontend points to a dead URL, `synthetic_generate_success` flips to `0` and `SyntheticGenerateFailed` alerts within 5 minutes.
- **Verification:** Automated test for `request_id` propagation & Prometheus metrics, plus live Docker firing test documented in runbook.
