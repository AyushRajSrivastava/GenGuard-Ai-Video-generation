import argon2 from "argon2";
import type { AppConfig } from "../config/env.js";
import { signAccessToken } from "../middleware/auth.js";
import type { AuthRepository, PublicUser } from "../repositories/authRepository.js";
import type { TurnstileVerifier } from "./turnstileService.js";
import { Errors } from "../utils/errors.js";

export interface AuthService {
  signup(input: {
    email: string;
    password: string;
    turnstileToken?: string;
    requestId: string;
    ip?: string;
  }): Promise<{ user: PublicUser; token: string }>;
  login(input: {
    email: string;
    password: string;
    turnstileToken?: string;
    requestId: string;
    ip?: string;
  }): Promise<{ user: PublicUser; token: string }>;
}

export function createAuthService(
  repo: AuthRepository,
  turnstile: TurnstileVerifier,
  config: AppConfig
): AuthService {
  return {
    async signup({ email, password, turnstileToken, requestId, ip }) {
      await turnstile.verify(turnstileToken, ip);

      const normalized = email.trim().toLowerCase();
      const existing = await repo.findByEmail(normalized);
      if (existing) {
        throw Errors.conflict("An account with this email already exists");
      }

      const hash = await argon2.hash(password, { type: argon2.argon2id });
      const user = await repo.createUser(normalized, hash, config.INITIAL_USER_CREDITS, false);
      await repo.recordAuditEvent("auth.signup", user.id, requestId, { email: user.email });
      const token = signAccessToken(user, config);
      return { user, token };
    },

    async login({ email, password, turnstileToken, requestId, ip }) {
      await turnstile.verify(turnstileToken, ip);

      const normalized = email.trim().toLowerCase();
      const found = await repo.findByEmail(normalized);
      if (!found) {
        await repo.recordAuditEvent("auth.login_failed", null, requestId, {
          reason: "unknown_user"
        });
        throw Errors.unauthorized("Invalid email or password");
      }

      const ok = await argon2.verify(found.passwordHash, password);
      if (!ok) {
        await repo.recordAuditEvent("auth.login_failed", found.id, requestId, {
          reason: "bad_password"
        });
        throw Errors.unauthorized("Invalid email or password");
      }

      const publicUser: PublicUser = {
        id: found.id,
        email: found.email,
        role: found.role,
        isSynthetic: found.isSynthetic,
        createdAt: found.createdAt
      };
      await repo.recordAuditEvent("auth.login_success", found.id, requestId, {});
      const token = signAccessToken(publicUser, config);
      return { user: publicUser, token };
    }
  };
}
