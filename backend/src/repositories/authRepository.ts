import type { Pool } from "pg";
import { withAnonTx, withUserTx } from "../db/pools.js";

export interface UserRecord {
  id: string;
  email: string;
  passwordHash: string;
  role: "user" | "admin";
  isSynthetic: boolean;
  createdAt: Date;
}

export interface PublicUser {
  id: string;
  email: string;
  role: "user" | "admin";
  isSynthetic: boolean;
  createdAt: Date;
}

export interface AuthRepository {
  findByEmail(email: string): Promise<UserRecord | null>;
  createUser(
    email: string,
    passwordHash: string,
    initialCredits: number,
    isSynthetic?: boolean
  ): Promise<PublicUser>;
  recordAuditEvent(
    eventType: string,
    actorUserId: string | null,
    requestId: string | null,
    metadata: Record<string, unknown>
  ): Promise<void>;
  getAdminSummary(actorUserId: string): Promise<{
    totalUsers: number;
    queuedJobs: number;
    processingJobs: number;
    completedJobs: number;
    failedJobs: number;
  }>;
}

export function createPgAuthRepository(pool: Pool): AuthRepository {
  return {
    async findByEmail(email) {
      const res = await withAnonTx(pool, (client) =>
        client.query("SELECT * FROM auth_find_user_by_email($1)", [email])
      );
      if (!res.rowCount) return null;
      const r = res.rows[0];
      return {
        id: r.id,
        email: r.email,
        passwordHash: r.password_hash,
        role: r.role,
        isSynthetic: r.is_synthetic,
        createdAt: r.created_at
      };
    },

    async createUser(email, passwordHash, initialCredits, isSynthetic = false) {
      const res = await withAnonTx(pool, (client) =>
        client.query(
          "SELECT * FROM auth_register_user($1, $2, $3, $4, 'user')",
          [email, passwordHash, initialCredits, isSynthetic]
        )
      );
      const r = res.rows[0];
      return {
        id: r.id,
        email: r.email,
        role: r.role,
        isSynthetic: r.is_synthetic,
        createdAt: r.created_at
      };
    },

    async recordAuditEvent(eventType, actorUserId, requestId, metadata) {
      await withAnonTx(pool, (client) =>
        client.query(
          "INSERT INTO audit_events (event_type, actor_user_id, request_id, metadata) VALUES ($1, $2, $3, $4::jsonb)",
          [eventType, actorUserId, requestId, JSON.stringify(metadata)]
        )
      );
    },

    async getAdminSummary(actorUserId) {
      const res = await withUserTx(pool, { userId: actorUserId, role: "admin" }, (client) =>
        client.query("SELECT * FROM admin_get_summary()")
      );
      const r = res.rows[0];
      return {
        totalUsers: Number(r.total_users),
        queuedJobs: Number(r.queued_jobs),
        processingJobs: Number(r.processing_jobs),
        completedJobs: Number(r.completed_jobs),
        failedJobs: Number(r.failed_jobs)
      };
    }
  };
}
