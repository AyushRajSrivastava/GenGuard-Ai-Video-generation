-- 001_init.sql
-- Executed by migrator_role (schema owner).
-- Uses pgcrypto for gen_random_uuid() (available natively in Postgres 13+, kept explicit).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Users table (fictional test users only)
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  is_synthetic BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- One credit account per user tracking available and reserved credits separately.
CREATE TABLE IF NOT EXISTS credits_accounts (
  user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  available_credits INTEGER NOT NULL CHECK (available_credits >= 0),
  reserved_credits INTEGER NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Jobs table also acts as the transactional outbox.
-- BullMQ jobId MUST equal jobs.id::text so retries/sweeper never duplicate queue entries.
CREATE TABLE IF NOT EXISTS jobs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  idempotency_key TEXT NOT NULL,
  request_id TEXT NOT NULL,
  prompt TEXT NOT NULL,
  cost INTEGER NOT NULL CHECK (cost > 0),
  status TEXT NOT NULL CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  max_attempts INTEGER NOT NULL DEFAULT 3 CHECK (max_attempts > 0),
  outbox_enqueued_at TIMESTAMPTZ NULL,
  locked_until TIMESTAMPTZ NULL,
  artifact_path TEXT NULL,
  error_message TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at TIMESTAMPTZ NULL,
  completed_at TIMESTAMPTZ NULL,
  CONSTRAINT jobs_user_idempotency_unique UNIQUE (user_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS jobs_user_created_idx ON jobs (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS jobs_outbox_pending_idx ON jobs (created_at)
  WHERE status = 'queued' AND outbox_enqueued_at IS NULL;
CREATE INDEX IF NOT EXISTS jobs_stuck_processing_idx ON jobs (locked_until)
  WHERE status = 'processing';

-- Append-only credit ledger.
CREATE TABLE IF NOT EXISTS credit_ledger (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  job_id UUID NULL REFERENCES jobs(id) ON DELETE CASCADE,
  entry_type TEXT NOT NULL CHECK (entry_type IN ('grant', 'reserve', 'charge', 'release', 'refund')),
  amount INTEGER NOT NULL CHECK (amount > 0),
  note TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT credit_ledger_job_required_check
    CHECK (entry_type IN ('grant', 'refund') OR job_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS credit_ledger_user_created_idx ON credit_ledger (user_id, created_at DESC);

-- Guarantee at most ONE reserve row per job.
CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_one_reserve_per_job_idx
  ON credit_ledger (job_id)
  WHERE entry_type = 'reserve';

-- Guarantee at most ONE final outcome ('charge' OR 'release') per job.
CREATE UNIQUE INDEX IF NOT EXISTS credit_ledger_one_final_outcome_idx
  ON credit_ledger (job_id)
  WHERE entry_type IN ('charge', 'release');

-- Lightweight audit trail for auth failures, admin queries, and security events.
CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  event_type TEXT NOT NULL,
  actor_user_id UUID NULL REFERENCES users(id) ON DELETE SET NULL,
  request_id TEXT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS audit_events_created_idx ON audit_events (created_at DESC);
