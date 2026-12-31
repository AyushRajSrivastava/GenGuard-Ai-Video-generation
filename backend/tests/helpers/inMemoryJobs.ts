import { randomUUID } from "node:crypto";
import type { DbContext } from "../../src/db/pools.js";
import type { JobRecord, JobRepository } from "../../src/repositories/jobRepository.js";
import type { JobQueueClient, GenerationJobPayload } from "../../src/queue/jobQueue.js";
import { Errors } from "../../src/utils/errors.js";
import type { InMemoryAuthRepo } from "./inMemoryAuth.js";

export class InMemoryJobRepo implements JobRepository {
  constructor(private readonly store: InMemoryAuthRepo) {}

  async createJobWithReserve(
    ctx: DbContext,
    input: { idempotencyKey: string; requestId: string; prompt: string; cost: number; maxAttempts: number }
  ) {
    const existing = this.store.jobs.find(
      (j) => j.userId === ctx.userId && j.idempotencyKey === input.idempotencyKey
    );
    if (existing) return { job: { ...existing }, created: false };

    const account = this.store.credits.get(ctx.userId);
    if (!account) throw Errors.notFound("Credit account not found");
    if (account.available < input.cost) {
      throw Errors.insufficientCredits(`Need ${input.cost} credits, only ${account.available} available`);
    }

    const now = new Date();
    const job: JobRecord = {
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
      createdAt: now,
      updatedAt: now,
      startedAt: null,
      completedAt: null
    };
    this.store.jobs.push(job);
    account.available -= input.cost;
    account.reserved += input.cost;
    this.store.ledger.push({
      id: randomUUID(),
      userId: ctx.userId,
      jobId: job.id,
      entryType: "reserve",
      amount: input.cost,
      note: "Credits reserved",
      createdAt: now
    });
    return { job: { ...job }, created: true };
  }

  async markOutboxEnqueued(ctx: DbContext | "worker", jobId: string) {
    const job = this.store.jobs.find(
      (j) => j.id === jobId && (ctx === "worker" || j.userId === ctx.userId)
    );
    if (job && !job.outboxEnqueuedAt) {
      job.outboxEnqueuedAt = new Date();
      job.updatedAt = new Date();
    }
  }

  async getJobById(ctx: DbContext, jobId: string) {
    const job = this.store.jobs.find((j) => j.id === jobId && j.userId === ctx.userId);
    return job ? { ...job } : null;
  }

  async listJobs(ctx: DbContext, limit: number) {
    return this.store.jobs
      .filter((j) => j.userId === ctx.userId)
      .slice(-limit)
      .reverse()
      .map((j) => ({ ...j }));
  }

  async getCreditsAndLedger(ctx: DbContext, limit: number) {
    const acc = this.store.credits.get(ctx.userId);
    if (!acc) throw Errors.notFound("Credit account not found");
    return {
      balance: { availableCredits: acc.available, reservedCredits: acc.reserved, updatedAt: new Date() },
      ledger: this.store.ledger
        .filter((l) => l.userId === ctx.userId)
        .slice(-limit)
        .reverse()
    };
  }

  async claimJobForProcessing(jobId: string, leaseMs: number) {
    const job = this.store.jobs.find((j) => j.id === jobId);
    if (!job) return null;
    const now = Date.now();
    const expired = job.lockedUntil ? job.lockedUntil.getTime() < now : true;
    if (job.status !== "queued" && !(job.status === "processing" && expired)) return null;
    job.status = "processing";
    job.attempts += 1;
    job.startedAt = job.startedAt ?? new Date(now);
    job.lockedUntil = new Date(now + leaseMs);
    job.updatedAt = new Date(now);
    return { ...job };
  }

  private hasFinalOutcome(jobId: string): boolean {
    return this.store.ledger.some(
      (l) => l.jobId === jobId && (l.entryType === "charge" || l.entryType === "release")
    );
  }

  async completeJobAndCharge(jobId: string, userId: string, cost: number, artifactPath: string) {
    const job = this.store.jobs.find((j) => j.id === jobId);
    if (!job || (job.status !== "queued" && job.status !== "processing")) return false;
    if (this.hasFinalOutcome(jobId)) throw new Error(`Duplicate final outcome for ${jobId}`);
    const acc = this.store.credits.get(userId);
    if (!acc || acc.reserved < cost) throw new Error("Reserved credit invariant broken");

    job.status = "completed";
    job.artifactPath = artifactPath;
    job.lockedUntil = null;
    job.errorMessage = null;
    job.completedAt = new Date();
    job.updatedAt = new Date();
    acc.reserved -= cost;
    this.store.ledger.push({
      id: randomUUID(),
      userId,
      jobId,
      entryType: "charge",
      amount: cost,
      note: "Credits charged on completion",
      createdAt: new Date()
    });
    return true;
  }

  async failJobAndRelease(jobId: string, userId: string, cost: number, errorMessage: string) {
    const job = this.store.jobs.find((j) => j.id === jobId);
    if (!job || (job.status !== "queued" && job.status !== "processing")) return false;
    if (this.hasFinalOutcome(jobId)) throw new Error(`Duplicate final outcome for ${jobId}`);
    const acc = this.store.credits.get(userId);
    if (!acc || acc.reserved < cost) throw new Error("Reserved credit invariant broken");

    job.status = "failed";
    job.errorMessage = errorMessage;
    job.lockedUntil = null;
    job.completedAt = new Date();
    job.updatedAt = new Date();
    acc.reserved -= cost;
    acc.available += cost;
    this.store.ledger.push({
      id: randomUUID(),
      userId,
      jobId,
      entryType: "release",
      amount: cost,
      note: "Credits released on terminal failure",
      createdAt: new Date()
    });
    return true;
  }

  async requeueStuckJob(jobId: string) {
    const job = this.store.jobs.find((j) => j.id === jobId);
    if (!job || job.status !== "processing") return null;
    if (!job.lockedUntil || job.lockedUntil.getTime() >= Date.now()) return null;
    job.status = "queued";
    job.lockedUntil = null;
    job.outboxEnqueuedAt = null;
    job.updatedAt = new Date();
    return { ...job };
  }

  async findUnqueuedOutboxJobs(olderThanMs: number, limit: number) {
    const cutoff = Date.now() - olderThanMs;
    return this.store.jobs
      .filter((j) => j.status === "queued" && !j.outboxEnqueuedAt && j.updatedAt.getTime() <= cutoff)
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }

  async findStuckProcessingJobs(limit: number) {
    const now = Date.now();
    return this.store.jobs
      .filter((j) => j.status === "processing" && j.lockedUntil && j.lockedUntil.getTime() < now)
      .slice(0, limit)
      .map((j) => ({ ...j }));
  }
}

export class FakeQueue implements JobQueueClient {
  public enqueued = new Map<string, GenerationJobPayload>();
  public failNextEnqueue = false;

  async enqueue(payload: GenerationJobPayload) {
    if (this.failNextEnqueue) {
      this.failNextEnqueue = false;
      throw new Error("Simulated Redis unavailable");
    }
    // Deduplicate by jobId just like BullMQ does.
    if (!this.enqueued.has(payload.jobId)) {
      this.enqueued.set(payload.jobId, payload);
    }
  }

  async getQueueCounts() {
    return { waiting: this.enqueued.size, active: 0, delayed: 0, failed: 0 };
  }

  async close() {}
}
