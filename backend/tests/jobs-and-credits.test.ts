import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import pino from "pino";
import request from "supertest";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config/env.js";
import { createMetrics } from "../src/metrics/metrics.js";
import { createAuthService } from "../src/services/authService.js";
import { createJobService } from "../src/services/jobService.js";
import { createTurnstileVerifier } from "../src/services/turnstileService.js";
import { processGenerationJob } from "../src/services/workerProcessor.js";
import { runSweeperOnce } from "../src/workers/sweeper.js";
import { InMemoryAuthRepo } from "./helpers/inMemoryAuth.js";
import { FakeQueue, InMemoryJobRepo } from "./helpers/inMemoryJobs.js";

const TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true });
  }
});

async function setup(overrides: Record<string, string> = {}) {
  const artifactsDir = await mkdtemp(path.join(os.tmpdir(), "edxso-artifacts-"));
  tempDirs.push(artifactsDir);

  const logLines: string[] = [];
  const logger = pino(
    { level: "info" },
    { write: (chunk: string) => logLines.push(chunk) }
  );

  const config = loadConfig({
    NODE_ENV: "test",
    JWT_SECRET: randomBytes(32).toString("hex"),
    TURNSTILE_MODE: "test-bypass",
    TURNSTILE_REQUIRED: "true",
    INITIAL_USER_CREDITS: "20",
    DEFAULT_JOB_COST: "10",
    SIM_DURATION_MIN_MS: "0",
    SIM_DURATION_MAX_MS: "0",
    OUTBOX_STALE_AFTER_MS: "1000",
    ARTIFACTS_DIR: artifactsDir,
    ...overrides
  });

  const metrics = createMetrics("api-test");
  const authRepo = new InMemoryAuthRepo();
  const jobRepo = new InMemoryJobRepo(authRepo);
  const queue = new FakeQueue();
  const authService = createAuthService(authRepo, createTurnstileVerifier(config), config);
  const jobService = createJobService(jobRepo, queue, config, metrics, logger);
  const app = createApp({ config, logger, metrics, authRepo, authService, jobService });

  const signup = async (email: string) => {
    const res = await request(app)
      .post("/api/auth/signup")
      .send({ email, password: "StrongPassword123!", turnstileToken: TEST_TOKEN });
    return { token: res.body.token as string, userId: res.body.user.id as string };
  };

  return { app, config, metrics, logger, logLines, authRepo, jobRepo, queue, signup };
}

describe("M2 jobs, credits, idempotency, outbox/sweeper, worker & monitoring", () => {
  it("reserves on accept, charges once on success, propagates request_id, serves private artifact", async () => {
    const { app, config, metrics, logger, logLines, authRepo, jobRepo, queue, signup } = await setup();
    const alice = await signup("alice@example.test");
    const bob = await signup("bob@example.test");

    const gen = await request(app)
      .post("/api/generate")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "idem-key-0001")
      .set("X-Request-Id", "req-trace-123456")
      .send({ prompt: "Demo classroom ad video" });

    expect(gen.status).toBe(202);
    expect(gen.body.jobId).toBeTruthy();
    expect(gen.body.requestId).toBe("req-trace-123456");

    // BullMQ jobId MUST equal DB job ID
    expect(queue.enqueued.has(gen.body.jobId)).toBe(true);
    const payload = queue.enqueued.get(gen.body.jobId)!;
    expect(payload.requestId).toBe("req-trace-123456");

    // Credits reserved (10 available, 10 reserved)
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 10, reserved: 10 });

    // Worker processes successfully
    await processGenerationJob(payload, 1, 3, {
      repo: jobRepo,
      config,
      metrics,
      logger,
      sleep: async () => {},
      shouldFail: () => false
    });
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 10, reserved: 0 });

    // Duplicate delivery is safely skipped (no double-charge)
    const secondRun = await processGenerationJob(payload, 2, 3, {
      repo: jobRepo,
      config,
      metrics,
      logger,
      sleep: async () => {},
      shouldFail: () => false
    });
    expect(secondRun).toBe("skipped");
    const finals = authRepo.ledger.filter(
      (l) => l.jobId === gen.body.jobId && (l.entryType === "charge" || l.entryType === "release")
    );
    expect(finals).toHaveLength(1);
    expect(finals[0].entryType).toBe("charge");

    // request_id appears in both API and worker JSON logs
    const matchingLogs = logLines
      .map((line) => JSON.parse(line) as Record<string, unknown>)
      .filter((entry) => entry.requestId === "req-trace-123456");
    expect(matchingLogs.length).toBeGreaterThanOrEqual(3);

    // Owner can download artifact; other user cannot access job or artifact
    const aliceArtifact = await request(app)
      .get(`/api/jobs/${gen.body.jobId}/artifact`)
      .set("Authorization", `Bearer ${alice.token}`);
    expect(aliceArtifact.status).toBe(200);

    expect(
      (await request(app).get(`/api/jobs/${gen.body.jobId}`).set("Authorization", `Bearer ${bob.token}`)).status
    ).toBe(404);
    expect(
      (await request(app).get(`/api/jobs/${gen.body.jobId}/artifact`).set("Authorization", `Bearer ${bob.token}`)).status
    ).toBe(404);

    // Prometheus metrics exposed
    const metricsRes = await request(app).get("/metrics");
    expect(metricsRes.status).toBe(200);
    expect(metricsRes.text).toContain("jobs_created_total");
    expect(metricsRes.text).toContain("credits_charged_total");
  });

  it("handles idempotency replay and blocks insufficient credits & concurrent overspend", async () => {
    const { app, authRepo, signup } = await setup();
    const alice = await signup("alice@example.test");

    const first = await request(app)
      .post("/api/generate")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "same-key-0001")
      .send({ prompt: "First click" });
    const replay = await request(app)
      .post("/api/generate")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "same-key-0001")
      .send({ prompt: "Double click" });

    expect(first.status).toBe(202);
    expect(replay.status).toBe(200);
    expect(replay.body.replayed).toBe(true);
    expect(replay.body.jobId).toBe(first.body.jobId);
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 10, reserved: 10 });

    // Fire 3 concurrent requests with different keys; only 1 should succeed (10 credits left)
    const results = await Promise.all(
      ["conc-key-0001", "conc-key-0002", "conc-key-0003"].map((k) =>
        request(app)
          .post("/api/generate")
          .set("Authorization", `Bearer ${alice.token}`)
          .set("Idempotency-Key", k)
          .send({ prompt: "Concurrent request" })
      )
    );
    const createdCount = results.filter((r) => r.status === 202).length;
    const rejectedCount = results.filter((r) => r.status === 402).length;
    expect(createdCount).toBe(1);
    expect(rejectedCount).toBe(2);
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 0, reserved: 20 });
  });

  it("keeps credits reserved during retryable failure and releases on terminal failure", async () => {
    const { app, config, metrics, logger, authRepo, jobRepo, queue, signup } = await setup();
    const alice = await signup("alice@example.test");

    const gen = await request(app)
      .post("/api/generate")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "retry-key-0001")
      .send({ prompt: "Will fail transiently then terminally" });
    const payload = queue.enqueued.get(gen.body.jobId)!;

    // Attempt 1 fails transiently -> throws for retry, credits stay reserved
    await expect(
      processGenerationJob(payload, 1, 2, {
        repo: jobRepo,
        config,
        metrics,
        logger,
        sleep: async () => {},
        shouldFail: () => true
      })
    ).rejects.toThrow(/Simulated transient/);
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 10, reserved: 10 });

    // Simulate lease expiry for retry attempt 2 (terminal)
    const jobRow = authRepo.jobs.find((j) => j.id === gen.body.jobId)!;
    jobRow.lockedUntil = new Date(Date.now() - 1000);

    await processGenerationJob(payload, 2, 2, {
      repo: jobRepo,
      config,
      metrics,
      logger,
      sleep: async () => {},
      shouldFail: () => true
    });
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 20, reserved: 0 });
    expect(jobRow.status).toBe("failed");

    const finals = authRepo.ledger.filter(
      (l) => l.jobId === gen.body.jobId && (l.entryType === "charge" || l.entryType === "release")
    );
    expect(finals).toHaveLength(1);
    expect(finals[0].entryType).toBe("release");
  });

  it("recovers unqueued outbox jobs and stuck processing jobs via sweeper", async () => {
    const { app, config, metrics, logger, authRepo, jobRepo, queue, signup } = await setup();
    const alice = await signup("alice@example.test");

    // Simulate Redis failure during POST /api/generate
    queue.failNextEnqueue = true;
    const gen = await request(app)
      .post("/api/generate")
      .set("Authorization", `Bearer ${alice.token}`)
      .set("Idempotency-Key", "outbox-key-0001")
      .send({ prompt: "Outbox recovery test" });
    expect(gen.status).toBe(202);
    expect(queue.enqueued.has(gen.body.jobId)).toBe(false);

    // Backdate row past OUTBOX_STALE_AFTER_MS
    const jobRow = authRepo.jobs.find((j) => j.id === gen.body.jobId)!;
    jobRow.updatedAt = new Date(Date.now() - 5000);

    const sweep1 = await runSweeperOnce({ repo: jobRepo, queue, config, metrics, logger });
    expect(sweep1.outboxRecovered).toBe(1);
    expect(queue.enqueued.has(gen.body.jobId)).toBe(true);

    // Simulate worker crash after exhausting attempts -> stuck lease expires -> release
    jobRow.status = "processing";
    jobRow.attempts = jobRow.maxAttempts;
    jobRow.lockedUntil = new Date(Date.now() - 5000);

    const sweep2 = await runSweeperOnce({ repo: jobRepo, queue, config, metrics, logger });
    expect(sweep2.stuckFailed).toBe(1);
    expect(jobRow.status).toBe("failed");
    expect(authRepo.credits.get(alice.userId)).toEqual({ available: 20, reserved: 0 });
  });
});
