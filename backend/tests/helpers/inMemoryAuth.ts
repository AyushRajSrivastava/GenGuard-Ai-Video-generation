import { randomUUID } from "node:crypto";
import type { AuthRepository, PublicUser, UserRecord } from "../../src/repositories/authRepository.js";

export interface TestJobRecord {
  id: string;
  userId: string;
  idempotencyKey: string;
  requestId: string;
  prompt: string;
  cost: number;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  attempts: number;
  maxAttempts: number;
  outboxEnqueuedAt: Date | null;
  lockedUntil: Date | null;
  artifactPath: string | null;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
  startedAt: Date | null;
  completedAt: Date | null;
}

export interface TestLedgerEntry {
  id: string;
  userId: string;
  jobId: string | null;
  entryType: "grant" | "reserve" | "charge" | "release" | "refund";
  amount: number;
  note: string | null;
  createdAt: Date;
}

export class InMemoryAuthRepo implements AuthRepository {
  public users: UserRecord[] = [];
  public audits: Array<{ eventType: string; actorUserId: string | null; requestId: string | null; metadata: Record<string, unknown> }> = [];
  public credits = new Map<string, { available: number; reserved: number }>();
  public jobs: TestJobRecord[] = [];
  public ledger: TestLedgerEntry[] = [];

  async findByEmail(email: string): Promise<UserRecord | null> {
    return this.users.find((u) => u.email.toLowerCase() === email.toLowerCase()) ?? null;
  }

  async createUser(
    email: string,
    passwordHash: string,
    initialCredits: number,
    isSynthetic = false,
    role: "user" | "admin" = "user"
  ): Promise<PublicUser> {
    const id = randomUUID();
    const record: UserRecord = {
      id,
      email: email.toLowerCase(),
      passwordHash,
      role,
      isSynthetic,
      createdAt: new Date()
    };
    this.users.push(record);
    this.credits.set(id, { available: initialCredits, reserved: 0 });
    if (initialCredits > 0) {
      this.ledger.push({
        id: randomUUID(),
        userId: id,
        jobId: null,
        entryType: "grant",
        amount: initialCredits,
        note: "Initial signup credits",
        createdAt: new Date()
      });
    }
    return {
      id: record.id,
      email: record.email,
      role: record.role,
      isSynthetic: record.isSynthetic,
      createdAt: record.createdAt
    };
  }

  async recordAuditEvent(
    eventType: string,
    actorUserId: string | null,
    requestId: string | null,
    metadata: Record<string, unknown>
  ): Promise<void> {
    this.audits.push({ eventType, actorUserId, requestId, metadata });
  }

  async getAdminSummary(_actorUserId: string) {
    return {
      totalUsers: this.users.length,
      queuedJobs: this.jobs.filter((j) => j.status === "queued").length,
      processingJobs: this.jobs.filter((j) => j.status === "processing").length,
      completedJobs: this.jobs.filter((j) => j.status === "completed").length,
      failedJobs: this.jobs.filter((j) => j.status === "failed").length
    };
  }
}
