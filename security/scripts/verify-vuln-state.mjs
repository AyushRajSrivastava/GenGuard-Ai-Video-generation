import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import pino from "../../backend/node_modules/pino/pino.js";

// Tests BOTH intentional demo vulnerabilities directly against the real compiled
// Express HTTP app (`backend/dist/app.js`) over a local ephemeral TCP port:
//   1. Missing job ownership check (IDOR on GET /api/jobs/:id)
//      NOTE: This harness uses an in-memory repository (NO PostgreSQL RLS).
//      When run against live Postgres + Docker, FORCE RLS (`jobs_api_select`)
//      provides a second defense layer and is documented separately.
//   2. Missing login rate limit on POST /api/auth/login (allows > LOGIN_RATE_LIMIT_MAX attempts).

import { createApp } from "../../backend/dist/app.js";
import { loadConfig } from "../../backend/dist/config/env.js";
import { createMetrics } from "../../backend/dist/metrics/metrics.js";
import { createAuthService } from "../../backend/dist/services/authService.js";
import { createJobService } from "../../backend/dist/services/jobService.js";
import { createTurnstileVerifier } from "../../backend/dist/services/turnstileService.js";

// Suppress unused import warning
void createRequire;

const TEST_TURNSTILE = "XXXX.DUMMY.TOKEN.XXXX";
const label = process.argv[2] || "snapshot";

// Read whether jobRepository.js contains the ownership check in the current commit
import { readFile } from "node:fs/promises";
const repoSrc = await readFile(new URL("../../backend/dist/repositories/jobRepository.js", import.meta.url), "utf8");
const getJobByIdBlock = repoSrc.split("async getJobById(")[1]?.split("async listJobs(")[0] ?? "";
const hasAppOwnershipCheck = getJobByIdBlock.includes("WHERE id = $1 AND user_id = $2");

const config = loadConfig({
  NODE_ENV: "test",
  LOG_LEVEL: "silent",
  JWT_SECRET: "local-security-verification-secret-key",
  TURNSTILE_MODE: "test-bypass",
  TURNSTILE_REQUIRED: "true",
  LOGIN_RATE_LIMIT_MAX: "3",
  LOGIN_RATE_LIMIT_WINDOW_MS: "60000",
  API_IP_RATE_LIMIT_MAX: "200",
  INITIAL_USER_CREDITS: "100",
  DEFAULT_JOB_COST: "10"
});

const users = [];
const credits = new Map();
const jobs = [];
const ledger = [];

const authRepo = {
  async findByEmail(email) {
    return users.find((u) => u.email === email.toLowerCase()) || null;
  },
  async createUser(email, passwordHash, initialCredits) {
    const u = { id: randomUUID(), email: email.toLowerCase(), passwordHash, role: "user", isSynthetic: false, createdAt: new Date() };
    users.push(u);
    credits.set(u.id, { available: initialCredits, reserved: 0 });
    return { id: u.id, email: u.email, role: u.role, isSynthetic: false, createdAt: u.createdAt };
  },
  async recordAuditEvent() {},
  async getAdminSummary() {
    return { totalUsers: users.length, queuedJobs: jobs.length, processingJobs: 0, completedJobs: 0, failedJobs: 0 };
  }
};

// Mirrors the exact WHERE-clause presence/absence of backend/src/repositories/jobRepository.ts
// WITHOUT PostgreSQL FORCE RLS (in-memory harness limitation recorded honestly).
const jobRepo = {
  async createJobWithReserve(ctx, input) {
    const job = {
      id: randomUUID(),
      userId: ctx.userId,
      idempotencyKey: input.idempotencyKey,
      requestId: input.requestId,
      prompt: input.prompt,
      cost: input.cost,
      status: "queued",
      attempts: 0,
      maxAttempts: input.maxAttempts,
      outboxEnqueuedAt: null,
      lockedUntil: null,
      artifactPath: null,
      errorMessage: null,
      createdAt: new Date(),
      updatedAt: new Date(),
      startedAt: null,
      completedAt: null
    };
    jobs.push(job);
    const acc = credits.get(ctx.userId);
    acc.available -= input.cost;
    acc.reserved += input.cost;
    ledger.push({ jobId: job.id, entryType: "reserve" });
    return { job, created: true };
  },
  async markOutboxEnqueued() {},
  async getJobById(ctx, jobId) {
    if (hasAppOwnershipCheck) {
      return jobs.find((j) => j.id === jobId && j.userId === ctx.userId) || null;
    }
    return jobs.find((j) => j.id === jobId) || null;
  },
  async listJobs(ctx) {
    return jobs.filter((j) => j.userId === ctx.userId);
  },
  async getCreditsAndLedger(ctx) {
    const acc = credits.get(ctx.userId);
    return { balance: { availableCredits: acc.available, reservedCredits: acc.reserved, updatedAt: new Date() }, ledger: [] };
  }
};

const fakeQueue = { async enqueue() {}, async getQueueCounts() { return { waiting: 0, active: 0, delayed: 0, failed: 0 }; }, async close() {} };
const logger = pino({ level: "silent" });
const metrics = createMetrics("vuln-check");
const app = createApp({
  config,
  logger,
  metrics,
  authRepo,
  authService: createAuthService(authRepo, createTurnstileVerifier(config), config),
  jobService: createJobService(jobRepo, fakeQueue, config, metrics, logger)
});

const server = await new Promise((resolve) => {
  const s = app.listen(0, "127.0.0.1", () => resolve(s));
});
const { port } = server.address();
const base = `http://127.0.0.1:${port}`;

try {
  const signup = async (email) => {
    const r = await fetch(`${base}/api/auth/signup`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "StrongPassword123!", turnstileToken: TEST_TURNSTILE })
    });
    return r.json();
  };

  const alice = await signup("alice.fictional@example.test");
  const bob = await signup("bob.fictional@example.test");

  const genRes = await fetch(`${base}/api/generate`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${alice.token}`,
      "idempotency-key": "vuln-demo-key-0001"
    },
    body: JSON.stringify({ prompt: "Alice private video prompt" })
  });
  const gen = await genRes.json();

  // Vuln 1 check: Bob tries to read Alice's job ID
  const bobRead = await fetch(`${base}/api/jobs/${gen.jobId}`, {
    headers: { authorization: `Bearer ${bob.token}` }
  });

  // Vuln 2 check: 6 failed login attempts (LOGIN_RATE_LIMIT_MAX=3)
  // Note: signup already consumed 2 requests from loginLimiter if shared!
  const loginStatuses = [];
  for (let i = 0; i < 6; i += 1) {
    const r = await fetch(`${base}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "alice.fictional@example.test",
        password: "WrongPassword!",
        turnstileToken: TEST_TURNSTILE
      })
    });
    loginStatuses.push(r.status);
  }

  console.log(
    JSON.stringify(
      {
        snapshot: label,
        recordedAt: new Date().toISOString(),
        harnessNote: "In-memory Express HTTP run (no PostgreSQL FORCE RLS active in this harness)",
        jobOwnershipCheckPresentInCompiledCode: hasAppOwnershipCheck,
        vuln1_bobReadingAliceJobStatus: bobRead.status,
        vuln2_loginRateLimitMaxConfigured: 3,
        vuln2_sixLoginAttemptStatuses: loginStatuses
      },
      null,
      2
    )
  );
} finally {
  server.close();
}
