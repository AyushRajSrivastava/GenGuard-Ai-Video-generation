import { loadConfig } from "./config/env.js";
import { createPool } from "./db/pools.js";
import { createMetrics } from "./metrics/metrics.js";
import { createBullMqQueue } from "./queue/jobQueue.js";
import { createPgAuthRepository } from "./repositories/authRepository.js";
import { createPgJobRepository } from "./repositories/jobRepository.js";
import { createAuthService } from "./services/authService.js";
import { createJobService } from "./services/jobService.js";
import { createTurnstileVerifier } from "./services/turnstileService.js";
import { createLogger } from "./utils/logger.js";
import { createApp } from "./app.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = createLogger("api", config.LOG_LEVEL);
  const metrics = createMetrics("api");

  const apiPool = createPool(config, config.API_DB_USER, config.API_DB_PASSWORD, 15);
  const queue = createBullMqQueue(config);

  const authRepo = createPgAuthRepository(apiPool);
  const jobRepo = createPgJobRepository(apiPool, apiPool);
  const authService = createAuthService(authRepo, createTurnstileVerifier(config), config);
  const jobService = createJobService(jobRepo, queue, config, metrics, logger);

  // Periodically publish queue length from the API so Prometheus always has it even if worker dies.
  const queuePollTimer = setInterval(async () => {
    try {
      const counts = await queue.getQueueCounts();
      metrics.jobQueueLength.set({ state: "waiting" }, counts.waiting);
      metrics.jobQueueLength.set({ state: "active" }, counts.active);
      metrics.jobQueueLength.set({ state: "delayed" }, counts.delayed);
      metrics.jobQueueLength.set({ state: "failed" }, counts.failed);
    } catch (err) {
      logger.warn({ err }, "failed to poll queue counts");
    }
  }, 10000);
  queuePollTimer.unref();

  const app = createApp({
    config,
    logger,
    metrics,
    authRepo,
    authService,
    jobService,
    checkReady: async () => {
      try {
        await apiPool.query("SELECT 1");
        return true;
      } catch {
        return false;
      }
    }
  });

  const server = app.listen(config.API_PORT, "0.0.0.0", () => {
    logger.info({ port: config.API_PORT }, "API server started");
  });

  const shutdown = async () => {
    logger.info("shutting down API server");
    clearInterval(queuePollTimer);
    server.close();
    await queue.close();
    await apiPool.end();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
