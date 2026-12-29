import type { AppConfig } from "../config/env.js";
import { Errors } from "../utils/errors.js";

// Cloudflare official dummy token emitted by test sitekey 1x00000000000000000000AA
const CLOUDFLARE_TEST_PASS_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

export interface TurnstileVerifier {
  verify(token: string | undefined, remoteIp?: string): Promise<void>;
}

export function createTurnstileVerifier(config: AppConfig): TurnstileVerifier {
  return {
    async verify(token: string | undefined, remoteIp?: string): Promise<void> {
      if (!config.TURNSTILE_REQUIRED) return;
      if (!token || token.trim().length === 0) {
        throw Errors.badRequest("Bot challenge token is required");
      }

      // Offline-safe local test mode (explicitly blocked when NODE_ENV=production).
      if (config.TURNSTILE_MODE === "test-bypass") {
        if (token === CLOUDFLARE_TEST_PASS_TOKEN || token === "local-test-turnstile-pass") {
          return;
        }
        throw Errors.forbidden("Invalid bot challenge token (test-bypass mode)");
      }

      const body = new URLSearchParams({
        secret: config.TURNSTILE_SECRET_KEY,
        response: token
      });
      if (remoteIp) body.set("remoteip", remoteIp);

      const response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body
      });
      if (!response.ok) {
        throw Errors.forbidden("Bot challenge verification unavailable");
      }
      const data = (await response.json()) as { success?: boolean };
      if (!data.success) {
        throw Errors.forbidden("Bot challenge verification failed");
      }
    }
  };
}
