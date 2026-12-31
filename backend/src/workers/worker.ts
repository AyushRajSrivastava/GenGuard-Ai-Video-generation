import http from "node:http";
import { Worker } from "bullmq";
import { loadConfig } from "../config/env.js";
import { createPool } from "../db/pools.js";
import { createMetrics } from "../metrics/metrics.js";
import {
  createBullMqQueue,
  GENERATION_QUEUE_NAME,
  type GenerationJobPayload
} from "../queue/jobQueue.js";
import { createPgJobRepository } from "../repositories/jobRepository.js";
import { processGenerationJob } from "../services/workerProcessor.js";
import { createLogger } from "../utils/logger.js";
import { runSweeperOnce } from "./sweeper.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger("worker", config.LOG_LEVEL);
  const metrics = createMetrics("worker");

  const workerPool = createPool(config, config.WORKER_DB_USER, config.WORKER_DB_PASSWORD, 10);
  const queue = createBullMqQueue(config);
  const repo = createPgJobRepository(workerPool, workerPool);

  metrics.workerUp.set(1);
  metrics.workerLastHeartbeatSeconds.set(Math.floor(Date.now() / 1000));

  const worker = new Worker<GenerationJobPayload>(
    GENERATION_QUEUE_NAME,
    async (job) => {
      const bullAttempt = job.attemptsMade + 1;
      const maxAttempts = job.opts.attempts ?? config.JOB_MAX_ATTEMPTS;
      await processGenerationJob(job.data, bullAttempt, maxAttempts, {
        repo,
        config,
        metrics,
        logger
      });
    },
    {
      connection: {
        host: config.REDIS_HOST,
        port: config.REDIS_PORT,
        password: config.REDIS_PASSWORD || undefined,
        maxRetriesPerRequest: null
      },
      concurrency: config.WORKER_CONCURRENCY
    }
  );

  worker.on("error", (err) => {
    logger.error({ err }, "BullMQ worker error");
  });

  const heartbeatTimer = setInterval(() => {
    metrics.workerUp.set(1);
    metrics.workerLastHeartbeatSeconds.set(Math.floor(Date.now() / 1000));
  }, 5000);
  heartbeatTimer.unref();

  const sweeperTimer = setInterval(async () => {
    try {
      await runSweeperOnce({ repo, queue, config, metrics, logger });
    } catch (err) {
      logger.error({ err }, "sweeper cycle failed");
    }
  }, config.SWEEPER_INTERVAL_MS);
  sweeperTimer.unref();

  // Lightweight metrics + health endpoint for Prometheus
  const metricsServer = http.createServer(async (req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ status: "ok", concurrency: config.WORKER_CONCURRENCY }));
      return;
    }
    if (req.url === "/metrics") {
      res.writeHead(200, { "content-type": metrics.registry.contentType });
      res.end(await metrics.registry.metrics());
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  metricsServer.listen(config.WORKER_METRICS_PORT, "0.0.0.0", () => {
    logger.info(
      {
        metricsPort: config.WORKER_METRICS_PORT,
        concurrency: config.WORKER_CONCURRENCY,
        simDurationMinMs: config.SIM_DURATION_MIN_MS,
        simDurationMaxMs: config.SIM_DURATION_MAX_MS
      },
      "worker started"
    );
  });

  const shutdown = async () => {
    logger.info("shutting down worker");
    metrics.workerUp.set(0);
    clearInterval(heartbeatTimer);
    clearInterval(sweeperTimer);
    await worker.close();
    await queue.close();
    metricsServer.close();
    await workerPool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
