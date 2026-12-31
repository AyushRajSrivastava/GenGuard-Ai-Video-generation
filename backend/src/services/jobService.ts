import path from "node:path";
import type { Logger } from "pino";
import type { AppConfig } from "../config/env.js";
import type { AppMetrics } from "../metrics/metrics.js";
import type { JobQueueClient } from "../queue/jobQueue.js";
import type { JobRecord, JobRepository } from "../repositories/jobRepository.js";
import { Errors } from "../utils/errors.js";

export interface PublicJob {
  id: string;
  requestId: string;
  prompt: string;
  cost: number;
  status: JobRecord["status"];
  attempts: number;
  maxAttempts: number;
  hasArtifact: boolean;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

function toPublicJob(job: JobRecord): PublicJob {
  return {
    id: job.id,
    requestId: job.requestId,
    prompt: job.prompt,
    cost: job.cost,
    status: job.status,
    attempts: job.attempts,
    maxAttempts: job.maxAttempts,
    hasArtifact: Boolean(job.artifactPath && job.status === "completed"),
    errorMessage: job.errorMessage,
    createdAt: job.createdAt.toISOString(),
    startedAt: job.startedAt ? job.startedAt.toISOString() : null,
    completedAt: job.completedAt ? job.completedAt.toISOString() : null
  };
}

export interface JobService {
  createJob(input: {
    user: { id: string; role: "user" | "admin" };
    idempotencyKey: string;
    requestId: string;
    prompt: string;
  }): Promise<{ job: PublicJob; created: boolean }>;
  getJob(user: { id: string; role: "user" | "admin" }, jobId: string): Promise<PublicJob>;
  listJobs(user: { id: string; role: "user" | "admin" }, limit?: number): Promise<PublicJob[]>;
  getArtifactFilePath(
    user: { id: string; role: "user" | "admin" },
    jobId: string
  ): Promise<{ filePath: string; filename: string }>;
  getCredits(user: { id: string; role: "user" | "admin" }): Promise<{
    availableCredits: number;
    reservedCredits: number;
    updatedAt: string;
    ledger: Array<{
      id: string;
      jobId: string | null;
      entryType: string;
      amount: number;
      note: string | null;
      createdAt: string;
    }>;
  }>;
}

export function createJobService(
  repo: JobRepository,
  queue: JobQueueClient,
  config: AppConfig,
  metrics: AppMetrics,
  logger: Logger
): JobService {
  return {
    async createJob({ user, idempotencyKey, requestId, prompt }) {
      const ctx = { userId: user.id, role: user.role };
      const { job, created } = await repo.createJobWithReserve(ctx, {
        idempotencyKey,
        requestId,
        prompt,
        cost: config.DEFAULT_JOB_COST,
        maxAttempts: config.JOB_MAX_ATTEMPTS
      });

      if (created) {
        metrics.jobsCreatedTotal.inc();
        metrics.creditsReservedTotal.inc(job.cost);
        logger.info({ requestId, jobId: job.id, userId: user.id, cost: job.cost }, "job created and credits reserved");

        // Best-effort enqueue. If Redis is temporarily down, the DB row stays with
        // outbox_enqueued_at = NULL and the worker sweeper will enqueue it later.
        try {
          await queue.enqueue(
            {
              jobId: job.id,
              userId: job.userId,
              requestId: job.requestId,
              prompt: job.prompt,
              cost: job.cost
            },
            job.maxAttempts
          );
          await repo.markOutboxEnqueued(ctx, job.id);
        } catch (err) {
          logger.error(
            { err, requestId, jobId: job.id },
            "enqueue failed; job remains safely in DB outbox for sweeper recovery"
          );
        }
      } else {
        logger.info(
          { requestId, jobId: job.id, userId: user.id },
          "idempotent replay returned existing job without charging again"
        );
      }

      return { job: toPublicJob(job), created };
    },

    async getJob(user, jobId) {
      const job = await repo.getJobById({ userId: user.id, role: user.role }, jobId);
      if (!job) {
        throw Errors.notFound("Job not found");
      }
      return toPublicJob(job);
    },

    async listJobs(user, limit = 25) {
      const safeLimit = Math.min(Math.max(limit, 1), 100);
      const jobs = await repo.listJobs({ userId: user.id, role: user.role }, safeLimit);
      return jobs.map(toPublicJob);
    },

    async getArtifactFilePath(user, jobId) {
      const job = await repo.getJobById({ userId: user.id, role: user.role }, jobId);
      if (!job || job.status !== "completed" || !job.artifactPath) {
        throw Errors.notFound("Artifact not found");
      }
      const root = path.resolve(config.ARTIFACTS_DIR);
      const resolved = path.resolve(root, job.artifactPath);
      // Prevent path traversal outside the private artifacts directory.
      if (!resolved.startsWith(root + path.sep)) {
        throw Errors.forbidden("Invalid artifact path");
      }
      return { filePath: resolved, filename: `job-${job.id}-manifest.json` };
    },

    async getCredits(user) {
      const { balance, ledger } = await repo.getCreditsAndLedger({ userId: user.id, role: user.role }, 50);
      return {
        availableCredits: balance.availableCredits,
        reservedCredits: balance.reservedCredits,
        updatedAt: balance.updatedAt.toISOString(),
        ledger: ledger.map((e) => ({
          id: e.id,
          jobId: e.jobId,
          entryType: e.entryType,
          amount: e.amount,
          note: e.note,
          createdAt: e.createdAt.toISOString()
        }))
      };
    }
  };
}
