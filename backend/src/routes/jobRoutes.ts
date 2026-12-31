import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { JobService } from "../services/jobService.js";
import { Errors } from "../utils/errors.js";

const uuidSchema = z.string().uuid();

const generateSchema = z.object({
  prompt: z.string().trim().min(3).max(500),
  idempotencyKey: z.string().trim().min(8).max(128).optional()
});

export function createJobRouter(
  jobService: JobService,
  requireAuthMiddleware: RequestHandler,
  generateUserLimiter: RequestHandler
): Router {
  const router = Router();

  router.post("/generate", requireAuthMiddleware, generateUserLimiter, async (req, res, next) => {
    try {
      const parsed = generateSchema.safeParse(req.body);
      if (!parsed.success) {
        throw Errors.badRequest(parsed.error.issues.map((i) => i.message).join("; "));
      }
      const headerKey = req.header("idempotency-key")?.trim();
      const idempotencyKey = headerKey || parsed.data.idempotencyKey;
      if (!idempotencyKey || idempotencyKey.length < 8) {
        throw Errors.badRequest("Idempotency-Key header (or idempotencyKey field, min 8 chars) is required");
      }

      const result = await jobService.createJob({
        user: req.user!,
        idempotencyKey,
        requestId: req.requestId,
        prompt: parsed.data.prompt
      });
      res.status(result.created ? 202 : 200).json({
        jobId: result.job.id,
        status: result.job.status,
        replayed: !result.created,
        job: result.job,
        requestId: req.requestId
      });
    } catch (err) {
      next(err);
    }
  });

  router.get("/jobs", requireAuthMiddleware, async (req, res, next) => {
    try {
      const limit = req.query.limit ? Number(req.query.limit) : 25;
      const jobs = await jobService.listJobs(req.user!, Number.isFinite(limit) ? limit : 25);
      res.json({ jobs, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  router.get("/jobs/:id", requireAuthMiddleware, async (req, res, next) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        throw Errors.badRequest("Job ID must be a valid UUID");
      }
      const job = await jobService.getJob(req.user!, idCheck.data);
      res.json({ job, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  router.get("/jobs/:id/artifact", requireAuthMiddleware, async (req, res, next) => {
    try {
      const idCheck = uuidSchema.safeParse(req.params.id);
      if (!idCheck.success) {
        throw Errors.badRequest("Job ID must be a valid UUID");
      }
      const { filePath, filename } = await jobService.getArtifactFilePath(req.user!, idCheck.data);
      res.download(filePath, filename);
    } catch (err) {
      next(err);
    }
  });

  router.get("/credits", requireAuthMiddleware, async (req, res, next) => {
    try {
      const credits = await jobService.getCredits(req.user!);
      res.json({ ...credits, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  return router;
}
