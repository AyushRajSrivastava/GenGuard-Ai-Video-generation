# ADR 001: Background Job Queue — Redis and BullMQ

- **Status:** Accepted
- **Problem:** Video generation takes 30–90s (1–5 min in production). Synchronous HTTP requests time out and risk losing credits.
- **Decision:** Use Redis 7 + BullMQ with a separate Node.js worker container.
- **Alternatives considered:** In-process `setTimeout` (lost on crash, cannot scale), PostgreSQL polling queue only (simpler infra, weaker retry/backoff/concurrency primitives), Celery/RabbitMQ (extra language stack/ops overhead).
- **Failure behaviour:** Redis downtime after DB commit leaves rows in `jobs` with `outbox_enqueued_at IS NULL`. The worker's sweeper re-enqueues them using `jobId = jobs.id` (deduplicated by BullMQ).
- **Verification:** Unit/integration tests for enqueue, retry backoff, outbox recovery, and worker failure; Prometheus queue-depth gauge.
