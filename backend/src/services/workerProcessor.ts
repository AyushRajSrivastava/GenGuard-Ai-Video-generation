import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Logger } from "pino";
import type { AppConfig } from "../config/env.js";
import type { AppMetrics } from "../metrics/metrics.js";
import type { GenerationJobPayload } from "../queue/jobQueue.js";
import type { JobRepository } from "../repositories/jobRepository.js";

export interface ProcessorDeps {
  repo: JobRepository;
  config: AppConfig;
  metrics: AppMetrics;
  logger: Logger;
  sleep?: (ms: number) => Promise<void>;
  shouldFail?: () => boolean;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function pickDurationMs(minMs: number, maxMs: number): number {
  if (maxMs <= minMs) return minMs;
  return minMs + Math.floor(Math.random() * (maxMs - minMs + 1));
}

export async function processGenerationJob(
  payload: GenerationJobPayload,
  bullAttempt: number,
  maxAttempts: number,
  deps: ProcessorDeps
): Promise<"completed" | "skipped"> {
  const { repo, config, metrics, logger } = deps;
  const log = logger.child({ requestId: payload.requestId, jobId: payload.jobId, userId: payload.userId });
  const startNs = process.hrtime.bigint();

  const claimed = await repo.claimJobForProcessing(payload.jobId, config.JOB_LOCK_LEASE_MS);
  if (!claimed) {
    log.info("job already finalized or currently locked; skipping duplicate delivery");
    return "skipped";
  }

  const sleep = deps.sleep ?? defaultSleep;
  const shouldFail = deps.shouldFail ?? (() => Math.random() < config.SIM_FAILURE_RATE);
  const durationMs = pickDurationMs(config.SIM_DURATION_MIN_MS, config.SIM_DURATION_MAX_MS);

  log.info({ attempt: bullAttempt, maxAttempts, durationMs }, "worker started processing job");

  try {
    await sleep(durationMs);

    if (shouldFail()) {
      throw new Error("Simulated transient video-generation error");
    }

    // Write a small fictional manifest to the private artifacts volume.
    const relativePath = path.join(payload.userId, `${payload.jobId}.json`);
    const absolutePath = path.resolve(config.ARTIFACTS_DIR, relativePath);
    await mkdir(path.dirname(absolutePath), { recursive: true });
    await writeFile(
      absolutePath,
      JSON.stringify(
        {
          fictional: true,
          jobId: payload.jobId,
          requestId: payload.requestId,
          promptPreview: payload.prompt.slice(0, 120),
          simulatedDurationMs: durationMs,
          completedAt: new Date().toISOString()
        },
        null,
        2
      ),
      "utf8"
    );

    const charged = await repo.completeJobAndCharge(
      payload.jobId,
      payload.userId,
      payload.cost,
      relativePath
    );
    if (charged) {
      metrics.jobsCompletedTotal.inc();
      metrics.creditsChargedTotal.inc(payload.cost);
      log.info({ durationMs, cost: payload.cost }, "job completed and reserved credits charged");
    }
    return "completed";
  } catch (err: unknown) {
    const safeMessage = err instanceof Error ? err.message : "Processing failed";
    const isTerminal = bullAttempt >= maxAttempts || claimed.attempts >= maxAttempts;

    if (isTerminal) {
      const released = await repo.failJobAndRelease(
        payload.jobId,
        payload.userId,
        payload.cost,
        safeMessage
      );
      if (released) {
        metrics.jobsFailedTotal.inc();
        metrics.creditsReleasedTotal.inc(payload.cost);
        log.error(
          { err, attempt: bullAttempt, maxAttempts, cost: payload.cost },
          "job terminally failed; reserved credits released"
        );
      }
      return "completed";
    }

    // Retryable failure: keep credits reserved and let BullMQ retry with backoff.
    log.warn(
      { err, attempt: bullAttempt, maxAttempts },
      "job failed transiently; credits remain reserved for retry"
    );
    throw err;
  } finally {
    const elapsedSeconds = Number(process.hrtime.bigint() - startNs) / 1e9;
    metrics.jobProcessingDurationSeconds.observe(elapsedSeconds);
  }
}
