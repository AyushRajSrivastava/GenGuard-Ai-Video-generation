import type { Logger } from "pino";
import type { AppConfig } from "../config/env.js";
import type { AppMetrics } from "../metrics/metrics.js";
import type { JobQueueClient } from "../queue/jobQueue.js";
import type { JobRepository } from "../repositories/jobRepository.js";

export interface SweeperDeps {
  repo: JobRepository;
  queue: JobQueueClient;
  config: AppConfig;
  metrics: AppMetrics;
  logger: Logger;
}

// Periodically reconciles two failure windows:
// 1) Outbox gap: DB committed job row, but Redis enqueue failed (outbox_enqueued_at IS NULL).
// 2) Stuck worker: job stayed in 'processing' past locked_until (worker crashed/restarted).
export async function runSweeperOnce(deps: SweeperDeps): Promise<{
  outboxRecovered: number;
  stuckRequeued: number;
  stuckFailed: number;
}> {
  const { repo, queue, config, metrics, logger } = deps;
  let outboxRecovered = 0;
  let stuckRequeued = 0;
  let stuckFailed = 0;

  const pendingOutbox = await repo.findUnqueuedOutboxJobs(config.OUTBOX_STALE_AFTER_MS, 50);
  for (const job of pendingOutbox) {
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
      await repo.markOutboxEnqueued("worker", job.id);
      outboxRecovered += 1;
      metrics.outboxRecoveredTotal.inc();
      logger.info({ requestId: job.requestId, jobId: job.id }, "sweeper recovered unqueued outbox job");
    } catch (err) {
      logger.error({ err, requestId: job.requestId, jobId: job.id }, "sweeper failed to enqueue outbox job");
    }
  }

  const stuckJobs = await repo.findStuckProcessingJobs(50);
  for (const job of stuckJobs) {
    if (job.attempts < job.maxAttempts) {
      const requeued = await repo.requeueStuckJob(job.id);
      if (requeued) {
        try {
          await queue.enqueue(
            {
              jobId: requeued.id,
              userId: requeued.userId,
              requestId: requeued.requestId,
              prompt: requeued.prompt,
              cost: requeued.cost
            },
            requeued.maxAttempts
          );
          await repo.markOutboxEnqueued("worker", requeued.id);
        } catch (err) {
          logger.error(
            { err, requestId: requeued.requestId, jobId: requeued.id },
            "sweeper requeued stuck job to DB; outbox will retry enqueue"
          );
        }
        stuckRequeued += 1;
        metrics.stuckJobsRecoveredTotal.inc();
        logger.warn(
          { requestId: job.requestId, jobId: job.id, attempts: job.attempts },
          "sweeper requeued stuck processing job"
        );
      }
    } else {
      const released = await repo.failJobAndRelease(
        job.id,
        job.userId,
        job.cost,
        "Job abandoned after worker timeout; credits released"
      );
      if (released) {
        stuckFailed += 1;
        metrics.stuckJobsRecoveredTotal.inc();
        metrics.jobsFailedTotal.inc();
        metrics.creditsReleasedTotal.inc(job.cost);
        logger.warn(
          { requestId: job.requestId, jobId: job.id },
          "sweeper failed abandoned job and released credits"
        );
      }
    }
  }

  return { outboxRecovered, stuckRequeued, stuckFailed };
}
