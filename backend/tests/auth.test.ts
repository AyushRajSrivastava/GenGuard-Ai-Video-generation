import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import express from "express";
import request from "supertest";
import { loadConfig } from "../src/config/env.js";
import { requestIdMiddleware } from "../src/middleware/requestId.js";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import { createLoginLimiter } from "../src/middleware/rateLimits.js";
import { createErrorHandler } from "../src/middleware/errorHandler.js";
import { createTurnstileVerifier } from "../src/services/turnstileService.js";
import { createAuthService } from "../src/services/authService.js";
import { createAuthRouter } from "../src/routes/authRoutes.js";
import { createLogger } from "../src/utils/logger.js";
import { InMemoryAuthRepo } from "./helpers/inMemoryAuth.js";

function makeTestApp(loginLimitMax = 10) {
  const config = loadConfig({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    JWT_SECRET: randomBytes(32).toString("hex"),
    TURNSTILE_MODE: "test-bypass",
    TURNSTILE_REQUIRED: "true",
    LOGIN_RATE_LIMIT_MAX: String(loginLimitMax),
    LOGIN_RATE_LIMIT_WINDOW_MS: "60000"
  });
  const repo = new InMemoryAuthRepo();
  const logger = createLogger("test", "silent");
  const authService = createAuthService(repo, createTurnstileVerifier(config), config);
  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.use(
    "/api/auth",
    createAuthRouter(authService, createLoginLimiter(config), requireAuth(config))
  );
  app.get("/api/admin-check", requireAuth(config), requireRole("admin"), (req, res) => {
    res.json({ ok: true, user: req.user });
  });
  app.use(createErrorHandler(logger));
  return { app, repo, config };
}

const TEST_PASS_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

describe("M1 auth, Turnstile, RBAC, and login rate limit", () => {
  it("rejects signup without Turnstile token", async () => {
    const { app } = makeTestApp();
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email: "alice@example.test", password: "StrongPassword123!" });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe("BAD_REQUEST");
  });

  it("signs up, hashes password with argon2, logs in, and checks /me", async () => {
    const { app, repo } = makeTestApp();
    const signup = await request(app)
      .post("/api/auth/signup")
      .send({
        email: "alice@example.test",
        password: "StrongPassword123!",
        turnstileToken: TEST_PASS_TOKEN
      });
    expect(signup.status).toBe(201);
    expect(signup.body.token).toBeTruthy();
    expect(repo.users[0].passwordHash).toMatch(/^\$argon2id\$/);

    const me = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${signup.body.token}`);
    expect(me.status).toBe(200);
    expect(me.body.user.email).toBe("alice@example.test");
    expect(me.headers["x-request-id"]).toBeTruthy();
  });

  it("rejects unauthenticated, invalid token, and non-admin access", async () => {
    const { app } = makeTestApp();
    expect((await request(app).get("/api/auth/me")).status).toBe(401);
    expect(
      (await request(app).get("/api/auth/me").set("Authorization", "Bearer not-a-jwt")).status
    ).toBe(401);

    const signup = await request(app)
      .post("/api/auth/signup")
      .send({
        email: "user@example.test",
        password: "StrongPassword123!",
        turnstileToken: TEST_PASS_TOKEN
      });
    const adminRes = await request(app)
      .get("/api/admin-check")
      .set("Authorization", `Bearer ${signup.body.token}`);
    expect(adminRes.status).toBe(403);
  });

  it("rate-limits repeated login attempts", async () => {
    const { app } = makeTestApp(2);
    const body = {
      email: "missing@example.test",
      password: "wrong",
      turnstileToken: TEST_PASS_TOKEN
    };
    expect((await request(app).post("/api/auth/login").send(body)).status).toBe(401);
    expect((await request(app).post("/api/auth/login").send(body)).status).toBe(401);
    const blocked = await request(app).post("/api/auth/login").send(body);
    expect(blocked.status).toBe(429);
  });

  it("forbids TURNSTILE_MODE=test-bypass in production", () => {
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        JWT_SECRET: "a-real-production-secret-string",
        TURNSTILE_MODE: "test-bypass"
      })
    ).toThrow(/forbidden/i);
  });
});
