import express, { type Express } from "express";
import cors from "cors";
import helmet from "helmet";
import type { Logger } from "pino";
import type { AppConfig } from "./config/env.js";
import type { AppMetrics } from "./metrics/metrics.js";
import { requestIdMiddleware } from "./middleware/requestId.js";
import { requireAuth, requireRole } from "./middleware/auth.js";
import {
  createApiIpLimiter,
  createGenerateUserLimiter,
  createLoginLimiter
} from "./middleware/rateLimits.js";
import { createErrorHandler } from "./middleware/errorHandler.js";
import type { AuthService } from "./services/authService.js";
import type { JobService } from "./services/jobService.js";
import type { AuthRepository } from "./repositories/authRepository.js";
import { createAuthRouter } from "./routes/authRoutes.js";
import { createJobRouter } from "./routes/jobRoutes.js";
import { createAdminRouter } from "./routes/adminRoutes.js";

export interface AppDependencies {
  config: AppConfig;
  logger: Logger;
  metrics: AppMetrics;
  authRepo: AuthRepository;
  authService: AuthService;
  jobService: JobService;
  checkReady?: () => Promise<boolean>;
}

export function createApp(deps: AppDependencies): Express {
  const { config, logger, metrics, authRepo, authService, jobService } = deps;
  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  app.use(helmet());
  if (config.CORS_ORIGIN) {
    app.use(cors({ origin: config.CORS_ORIGIN.split(",").map((s) => s.trim()) }));
  }
  app.use(express.json({ limit: "64kb" }));
  app.use(requestIdMiddleware);

  // Metrics & structured JSON request logging
  app.use((req, res, next) => {
    const startNs = process.hrtime.bigint();
    res.on("finish", () => {
      const durationSec = Number(process.hrtime.bigint() - startNs) / 1e9;
      const route = req.route?.path ? `${req.baseUrl}${req.route.path}` : req.path;
      const status = String(res.statusCode);
      if (route !== "/metrics" && route !== "/api/health") {
        metrics.httpRequestsTotal.inc({ method: req.method, route, status_code: status });
        metrics.httpRequestDurationSeconds.observe(
          { method: req.method, route, status_code: status },
          durationSec
        );
      }
      if (res.statusCode === 401 || res.statusCode === 403) {
        metrics.authFailuresTotal.inc({ status_code: status, route });
      }
      if (route.startsWith("/api/admin") && res.statusCode !== 200) {
        metrics.adminRequestsTotal.inc({ route, status_code: status });
      }
      logger.info(
        {
          requestId: req.requestId,
          method: req.method,
          path: req.originalUrl,
          statusCode: res.statusCode,
          durationMs: Math.round(durationSec * 1000),
          userId: req.user?.id
        },
        "http request completed"
      );
    });
    next();
  });

  app.get("/api/health", async (_req, res) => {
    const ready = deps.checkReady ? await deps.checkReady() : true;
    res.status(ready ? 200 : 503).json({ status: ready ? "ok" : "degraded" });
  });

  app.get("/metrics", async (_req, res) => {
    res.set("Content-Type", metrics.registry.contentType);
    res.end(await metrics.registry.metrics());
  });

  const onLimitHit = (scope: "ip" | "login" | "generate_user", req: express.Request) => {
    metrics.rateLimitHitsTotal.inc({ scope });
    logger.warn({ requestId: req.requestId, scope, path: req.path }, "rate limit triggered");
  };

  app.use("/api", createApiIpLimiter(config, { onLimitHit }));

  const requireAuthMiddleware = requireAuth(config);
  const loginLimiter = createLoginLimiter(config, { onLimitHit });
  const generateUserLimiter = createGenerateUserLimiter(config, { onLimitHit });

  app.use("/api/auth", createAuthRouter(authService, loginLimiter, requireAuthMiddleware));
  app.use("/api", createJobRouter(jobService, requireAuthMiddleware, generateUserLimiter));
  app.use(
    "/api/admin",
    createAdminRouter(authRepo, requireAuthMiddleware, requireRole("admin"), metrics)
  );

  app.use((req, res) => {
    res.status(404).json({
      error: "NOT_FOUND",
      message: "Endpoint not found",
      requestId: req.requestId
    });
  });

  app.use(createErrorHandler(logger));
  return app;
}
