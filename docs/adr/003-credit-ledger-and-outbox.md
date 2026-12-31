# ADR 003: Credit Accounting — Reserve, Charge, Release + Outbox

- **Status:** Accepted
- **Problem:** Retries, duplicate clicks, or worker crashes can double-charge users or permanently debit credits for failed jobs.
- **Decision:** Maintain `credits_accounts` (`available_credits`, `reserved_credits`) plus an append-only `credit_ledger`. Enforce `UNIQUE (user_id, idempotency_key)` on `jobs` and a partial unique index `credit_ledger (job_id) WHERE entry_type IN ('charge', 'release')` so every job gets at most one final outcome. Treat `jobs` as the transactional outbox with `BullMQ jobId = jobs.id` and a periodic sweeper.
- **Alternatives considered:** Immediate permanent deduct (loses credits on failure), Redis-only counters (not durable/transactional), distributed 2PC (overly complex and fragile).
- **Failure behaviour:** Crash before enqueue → sweeper re-enqueues. Crash mid-job → lease expires → sweeper retries or marks `failed` and writes `release`. Retry → leaves reservation intact, never re-charges.
- **Verification:** Automated tests covering duplicate idempotency key, insufficient balance, retry without double-charge, terminal failure release, outbox recovery, and concurrent submits.
