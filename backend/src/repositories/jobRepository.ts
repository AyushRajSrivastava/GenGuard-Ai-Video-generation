import type { Pool, PoolClient } from "pg";
import { withUserTx, withWorkerTx, type DbContext } from "../db/pools.js";
import { Errors } from "../utils/errors.js";

export type JobStatus = "queued" | "processing" | "completed" | "failed" | "cancelled";

export interface JobRecord {
  id: string;
  userId: string;
  idempotencyKey: string;
  requestId: string;
  prompt: string;
  cost: number;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  outboxEnqueuedAt: Date | null;
  lockedUntil: Date | null;
  artifactPath: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface CreditBalance {
  availableCredits: number;
  reservedCredits: number;
  updatedAt: Date;
}

export interface LedgerEntry {
  id: string;
  userId: string;
  jobId: string | null;
  entryType: "grant" | "reserve" | "charge" | "release" | "refund";
  amount: number;
  note: string | null;
  createdAt: Date;
}

export interface CreateJobResult {
  job: JobRecord;
  created: boolean;
}

export interface JobRepository {
  createJobWithReserve(
    ctx: DbContext,
    input: {
      idempotencyKey: string;
      requestId: string;
      prompt: string;
      cost: number;
      maxAttempts: number;
    }
  ): Promise<CreateJobResult>;
  markOutboxEnqueued(ctx: DbContext | "worker", jobId: string): Promise<void>;
  getJobById(ctx: DbContext, jobId: string): Promise<JobRecord | null>;
  listJobs(ctx: DbContext, limit: number): Promise<JobRecord[]>;
  getCreditsAndLedger(
    ctx: DbContext,
    limit: number
  ): Promise<{ balance: CreditBalance; ledger: LedgerEntry[] }>;
  claimJobForProcessing(jobId: string, leaseMs: number): Promise<JobRecord | null>;
  completeJobAndCharge(
    jobId: string,
    userId: string,
    cost: number,
    artifactPath: string
  ): Promise<boolean>;
  failJobAndRelease(
    jobId: string,
    userId: string,
    cost: number,
    errorMessage: string
  ): Promise<boolean>;
  requeueStuckJob(jobId: string): Promise<JobRecord | null>;
  findUnqueuedOutboxJobs(olderThanMs: number, limit: number): Promise<JobRecord[]>;
  findStuckProcessingJobs(limit: number): Promise<JobRecord[]>;
}

function mapJob(r: Record<string, unknown>): JobRecord {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    idempotencyKey: String(r.idempotency_key),
    requestId: String(r.request_id),
    prompt: String(r.prompt),
    cost: Number(r.cost),
    status: r.status as JobStatus,
    attempts: Number(r.attempts),
    maxAttempts: Number(r.max_attempts),
    outboxEnqueuedAt: r.outbox_enqueued_at ? new Date(String(r.outbox_enqueued_at)) : null,
    lockedUntil: r.locked_until ? new Date(String(r.locked_until)) : null,
    artifactPath: r.artifact_path ? String(r.artifact_path) : null,
    errorMessage: r.error_message ? String(r.error_message) : null,
    createdAt: new Date(String(r.created_at)),
    updatedAt: new Date(String(r.updated_at)),
    startedAt: r.started_at ? new Date(String(r.started_at)) : null,
    completedAt: r.completed_at ? new Date(String(r.completed_at)) : null
  };
}

function mapLedger(r: Record<string, unknown>): LedgerEntry {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    jobId: r.job_id ? String(r.job_id) : null,
    entryType: r.entry_type as LedgerEntry["entryType"],
    amount: Number(r.amount),
    note: r.note ? String(r.note) : null,
    createdAt: new Date(String(r.created_at))
  };
}

async function selectJobByIdempotencyKey(
  client: PoolClient,
  userId: string,
  idempotencyKey: string
): Promise<JobRecord | null> {
  const res = await client.query(
    "SELECT * FROM jobs WHERE user_id = $1 AND idempotency_key = $2 LIMIT 1",
    [userId, idempotencyKey]
  );
  return res.rowCount ? mapJob(res.rows[0]) : null;
}

export function createPgJobRepository(apiPool: Pool, workerPool: Pool): JobRepository {
  return {
    async createJobWithReserve(ctx, input) {
      try {
        return await withUserTx(apiPool, ctx, async (client) => {
          // 1. Check idempotency key first so duplicate clicks return the original job.
          const existing = await selectJobByIdempotencyKey(client, ctx.userId, input.idempotencyKey);
          if (existing) {
            return { job: existing, created: false };
          }

          // 2. Lock the user's credit row to prevent concurrent over-spending races.
          const accountRes = await client.query(
            "SELECT available_credits, reserved_credits FROM credits_accounts WHERE user_id = $1 FOR UPDATE",
            [ctx.userId]
          );
          if (!accountRes.rowCount) {
            throw Errors.notFound("Credit account not found");
          }
          const available = Number(accountRes.rows[0].available_credits);
          if (available < input.cost) {
            throw Errors.insufficientCredits(
              `Need ${input.cost} credits, but only ${available} available`
            );
          }

          // 3. Insert job row (also serves as the outbox record).
          const jobRes = await client.query(
            `INSERT INTO jobs (user_id, idempotency_key, request_id, prompt, cost, status, max_attempts)
             VALUES ($1, $2, $3, $4, $5, 'queued', $6)
             RETURNING *`,
            [ctx.userId, input.idempotencyKey, input.requestId, input.prompt, input.cost, input.maxAttempts]
          );
          const job = mapJob(jobRes.rows[0]);

          // 4. Move credits from available -> reserved and record append-only reserve row.
          await client.query(
            `UPDATE credits_accounts
             SET available_credits = available_credits - $1,
                 reserved_credits = reserved_credits + $1,
                 updated_at = NOW()
             WHERE user_id = $2`,
            [input.cost, ctx.userId]
          );
          await client.query(
            `INSERT INTO credit_ledger (user_id, job_id, entry_type, amount, note)
             VALUES ($1, $2, 'reserve', $3, 'Credits reserved for generation job')`,
            [ctx.userId, job.id, input.cost]
          );

          return { job, created: true };
        });
      } catch (err: unknown) {
        // Handle rare concurrent race on UNIQUE (user_id, idempotency_key).
        const pgErr = err as { code?: string };
        if (pgErr?.code === "23505") {
          const existing = await withUserTx(apiPool, ctx, (client) =>
            selectJobByIdempotencyKey(client, ctx.userId, input.idempotencyKey)
          );
          if (existing) return { job: existing, created: false };
        }
        throw err;
      }
    },

    async markOutboxEnqueued(ctx, jobId) {
      if (ctx === "worker") {
        await withWorkerTx(workerPool, async (client) => {
          await client.query(
            "UPDATE jobs SET outbox_enqueued_at = COALESCE(outbox_enqueued_at, NOW()), updated_at = NOW() WHERE id = $1",
            [jobId]
          );
        });
        return;
      }
      await withUserTx(apiPool, ctx, async (client) => {
        await client.query(
          "UPDATE jobs SET outbox_enqueued_at = COALESCE(outbox_enqueued_at, NOW()), updated_at = NOW() WHERE id = $1 AND user_id = $2",
          [jobId, ctx.userId]
        );
      });
    },

    async getJobById(ctx, jobId) {
      // INTENTIONAL VULNERABILITY (labelled demo commit — DO NOT DEPLOY):
      // Missing app-layer ownership predicate (`AND user_id = $2`).
      // On live PostgreSQL, FORCE RLS (`jobs_api_select`) is expected to block cross-user reads anyway.
      const res = await withUserTx(apiPool, ctx, (client) =>
        client.query("SELECT * FROM jobs WHERE id = $1 LIMIT 1", [jobId])
      );
      return res.rowCount ? mapJob(res.rows[0]) : null;
    },

    async listJobs(ctx, limit) {
      const res = await withUserTx(apiPool, ctx, (client) =>
        client.query(
          "SELECT * FROM jobs WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
          [ctx.userId, limit]
        )
      );
      return res.rows.map((r) => mapJob(r));
    },

    async getCreditsAndLedger(ctx, limit) {
      return withUserTx(apiPool, ctx, async (client) => {
        const balRes = await client.query(
          "SELECT available_credits, reserved_credits, updated_at FROM credits_accounts WHERE user_id = $1",
          [ctx.userId]
        );
        if (!balRes.rowCount) {
          throw Errors.notFound("Credit account not found");
        }
        const ledgerRes = await client.query(
          "SELECT * FROM credit_ledger WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2",
          [ctx.userId, limit]
        );
        return {
          balance: {
            availableCredits: Number(balRes.rows[0].available_credits),
            reservedCredits: Number(balRes.rows[0].reserved_credits),
            updatedAt: new Date(String(balRes.rows[0].updated_at))
          },
          ledger: ledgerRes.rows.map((r) => mapLedger(r))
        };
      });
    },

    async claimJobForProcessing(jobId, leaseMs) {
      return withWorkerTx(workerPool, async (client) => {
        const res = await client.query(
          `UPDATE jobs
           SET status = 'processing',
               attempts = attempts + 1,
               started_at = COALESCE(started_at, NOW()),
               locked_until = NOW() + ($2::text || ' milliseconds')::interval,
               updated_at = NOW()
           WHERE id = $1
             AND (status = 'queued' OR (status = 'processing' AND (locked_until IS NULL OR locked_until < NOW())))
           RETURNING *`,
          [jobId, leaseMs]
        );
        return res.rowCount ? mapJob(res.rows[0]) : null;
      });
    },

    async completeJobAndCharge(jobId, userId, cost, artifactPath) {
      return withWorkerTx(
        workerPool,
        async (client) => {
          const jobRes = await client.query(
            `UPDATE jobs
             SET status = 'completed',
                 artifact_path = $2,
                 error_message = NULL,
                 locked_until = NULL,
                 completed_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1 AND status IN ('queued', 'processing')
             RETURNING id`,
            [jobId, artifactPath]
          );
          if (!jobRes.rowCount) return false;

          // Unique partial index guarantees at most one final 'charge' or 'release' per job.
          const ledgerRes = await client.query(
            `INSERT INTO credit_ledger (user_id, job_id, entry_type, amount, note)
             VALUES ($1, $2, 'charge', $3, 'Credits charged on successful completion')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [userId, jobId, cost]
          );
          if (!ledgerRes.rowCount) {
            throw new Error(`Final ledger outcome already recorded for job ${jobId}`);
          }

          await client.query(
            `UPDATE credits_accounts
             SET reserved_credits = reserved_credits - $1,
                 updated_at = NOW()
             WHERE user_id = $2`,
            [cost, userId]
          );
          return true;
        },
        userId
      );
    },

    async failJobAndRelease(jobId, userId, cost, errorMessage) {
      return withWorkerTx(
        workerPool,
        async (client) => {
          const jobRes = await client.query(
            `UPDATE jobs
             SET status = 'failed',
                 error_message = $2,
                 locked_until = NULL,
                 completed_at = NOW(),
                 updated_at = NOW()
             WHERE id = $1 AND status IN ('queued', 'processing')
             RETURNING id`,
            [jobId, errorMessage]
          );
          if (!jobRes.rowCount) return false;

          const ledgerRes = await client.query(
            `INSERT INTO credit_ledger (user_id, job_id, entry_type, amount, note)
             VALUES ($1, $2, 'release', $3, 'Reserved credits released after terminal failure')
             ON CONFLICT DO NOTHING
             RETURNING id`,
            [userId, jobId, cost]
          );
          if (!ledgerRes.rowCount) {
            throw new Error(`Final ledger outcome already recorded for job ${jobId}`);
          }

          await client.query(
            `UPDATE credits_accounts
             SET reserved_credits = reserved_credits - $1,
                 available_credits = available_credits + $1,
                 updated_at = NOW()
             WHERE user_id = $2`,
            [cost, userId]
          );
          return true;
        },
        userId
      );
    },

    async requeueStuckJob(jobId) {
      return withWorkerTx(workerPool, async (client) => {
        const res = await client.query(
          `UPDATE jobs
           SET status = 'queued',
               locked_until = NULL,
               outbox_enqueued_at = NULL,
               updated_at = NOW()
           WHERE id = $1 AND status = 'processing' AND locked_until < NOW()
           RETURNING *`,
          [jobId]
        );
        return res.rowCount ? mapJob(res.rows[0]) : null;
      });
    },

    async findUnqueuedOutboxJobs(olderThanMs, limit) {
      const res = await withWorkerTx(workerPool, (client) =>
        client.query(
          `SELECT * FROM jobs
           WHERE status = 'queued'
             AND outbox_enqueued_at IS NULL
             AND updated_at < NOW() - ($1::text || ' milliseconds')::interval
           ORDER BY created_at ASC
           LIMIT $2`,
          [olderThanMs, limit]
        )
      );
      return res.rows.map((r) => mapJob(r));
    },

    async findStuckProcessingJobs(limit) {
      const res = await withWorkerTx(workerPool, (client) =>
        client.query(
          `SELECT * FROM jobs
           WHERE status = 'processing'
             AND locked_until IS NOT NULL
             AND locked_until < NOW()
           ORDER BY locked_until ASC
           LIMIT $1`,
          [limit]
        )
      );
      return res.rows.map((r) => mapJob(r));
    }
  };
}
