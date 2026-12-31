import { Router, type RequestHandler } from "express";
import type { AuthRepository } from "../repositories/authRepository.js";
import type { AppMetrics } from "../metrics/metrics.js";

export function createAdminRouter(
  authRepo: AuthRepository,
  requireAuthMiddleware: RequestHandler,
  requireAdminMiddleware: RequestHandler,
  metrics: AppMetrics
): Router {
  const router = Router();

  router.get("/summary", requireAuthMiddleware, requireAdminMiddleware, async (req, res, next) => {
    try {
      const summary = await authRepo.getAdminSummary(req.user!.id);
      await authRepo.recordAuditEvent("admin.summary_viewed", req.user!.id, req.requestId, {});
      metrics.adminRequestsTotal.inc({ route: "/api/admin/summary", status_code: "200" });
      res.json({ summary, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
