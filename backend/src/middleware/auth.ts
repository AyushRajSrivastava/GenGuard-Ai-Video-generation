import type { Request, Response, NextFunction } from "express";
import jwt from "jsonwebtoken";
import type { AppConfig } from "../config/env.js";
import { Errors } from "../utils/errors.js";

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: "user" | "admin";
  iss: string;
  aud: string;
}

export function signAccessToken(
  user: { id: string; email: string; role: "user" | "admin" },
  config: AppConfig
): string {
  return jwt.sign(
    { email: user.email, role: user.role },
    config.JWT_SECRET,
    {
      subject: user.id,
      expiresIn: config.JWT_EXPIRES_IN as jwt.SignOptions["expiresIn"],
      issuer: config.JWT_ISSUER,
      audience: config.JWT_AUDIENCE,
      algorithm: "HS256"
    }
  );
}

export function requireAuth(config: AppConfig) {
  return (req: Request, _res: Response, next: NextFunction): void => {
    const authHeader = req.header("authorization");
    if (!authHeader || !authHeader.startsWith("Bearer ")) {
      next(Errors.unauthorized("Missing Bearer token"));
      return;
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
      next(Errors.unauthorized("Empty Bearer token"));
      return;
    }

    try {
      const decoded = jwt.verify(token, config.JWT_SECRET, {
        algorithms: ["HS256"],
        issuer: config.JWT_ISSUER,
        audience: config.JWT_AUDIENCE
      }) as AuthTokenPayload;

      if (!decoded.sub || !decoded.email || (decoded.role !== "user" && decoded.role !== "admin")) {
        next(Errors.unauthorized("Invalid token claims"));
        return;
      }

      req.user = { id: decoded.sub, email: decoded.email, role: decoded.role };
      next();
    } catch {
      next(Errors.unauthorized("Invalid or expired token"));
    }
  };
}

export function requireRole(role: "admin") {
  return (req: Request, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      next(Errors.unauthorized());
      return;
    }
    if (req.user.role !== role) {
      next(Errors.forbidden("Admin role required"));
      return;
    }
    next();
  };
}
