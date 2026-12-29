import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { AuthService } from "../services/authService.js";
import { Errors } from "../utils/errors.js";

const signupSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(8).max(128),
  turnstileToken: z.string().optional()
});

const loginSchema = z.object({
  email: z.string().email().max(255),
  password: z.string().min(1).max(128),
  turnstileToken: z.string().optional()
});

export function createAuthRouter(
  authService: AuthService,
  loginLimiter: RequestHandler,
  requireAuthMiddleware: RequestHandler
): Router {
  const router = Router();

  router.post("/signup", loginLimiter, async (req, res, next) => {
    try {
      const parsed = signupSchema.safeParse(req.body);
      if (!parsed.success) {
        throw Errors.badRequest(parsed.error.issues.map((i) => i.message).join("; "));
      }
      const result = await authService.signup({
        ...parsed.data,
        requestId: req.requestId,
        ip: req.ip
      });
      res.status(201).json({ ...result, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  // INTENTIONAL VULNERABILITY (labelled demo commit — DO NOT DEPLOY):
  // loginLimiter intentionally omitted from POST /login.
  router.post("/login", async (req, res, next) => {
    try {
      const parsed = loginSchema.safeParse(req.body);
      if (!parsed.success) {
        throw Errors.badRequest(parsed.error.issues.map((i) => i.message).join("; "));
      }
      const result = await authService.login({
        ...parsed.data,
        requestId: req.requestId,
        ip: req.ip
      });
      res.status(200).json({ ...result, requestId: req.requestId });
    } catch (err) {
      next(err);
    }
  });

  router.get("/me", requireAuthMiddleware, (req, res) => {
    res.json({ user: req.user, requestId: req.requestId });
  });

  return router;
}
