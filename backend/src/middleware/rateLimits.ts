import rateLimit from "express-rate-limit";
import type { Request } from "express";
import type { AppConfig } from "../config/env.js";

export interface RateLimitCallbacks {
  onLimitHit?: (scope: "ip" | "login" | "generate_user", req: Request) => void;
}

export function createApiIpLimiter(config: AppConfig, cbs?: RateLimitCallbacks) {
  return rateLimit({
    windowMs: config.API_IP_RATE_LIMIT_WINDOW_MS,
    limit: config.API_IP_RATE_LIMIT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      cbs?.onLimitHit?.("ip", req);
      res.status(429).json({
        error: "RATE_LIMITED",
        message: "Too many requests from this IP. Please slow down.",
        requestId: req.requestId
      });
    }
  });
}

export function createLoginLimiter(config: AppConfig, cbs?: RateLimitCallbacks) {
  return rateLimit({
    windowMs: config.LOGIN_RATE_LIMIT_WINDOW_MS,
    limit: config.LOGIN_RATE_LIMIT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    handler: (req, res) => {
      cbs?.onLimitHit?.("login", req);
      res.status(429).json({
        error: "RATE_LIMITED",
        message: "Too many login attempts. Try again later.",
        requestId: req.requestId
      });
    }
  });
}

// Per-user generation limit so 50 load-test users sharing one IP can each work
// without interfering with one another while still stopping one abusive account.
export function createGenerateUserLimiter(config: AppConfig, cbs?: RateLimitCallbacks) {
  return rateLimit({
    windowMs: config.GENERATE_USER_RATE_LIMIT_WINDOW_MS,
    limit: config.GENERATE_USER_RATE_LIMIT_MAX,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    keyGenerator: (req) => req.user?.id ?? req.ip ?? "anonymous",
    handler: (req, res) => {
      cbs?.onLimitHit?.("generate_user", req);
      res.status(429).json({
        error: "RATE_LIMITED",
        message: "Per-user generation rate limit exceeded.",
        requestId: req.requestId
      });
    }
  });
}
