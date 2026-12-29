import pg, { type Pool, type PoolClient } from "pg";
import type { AppConfig } from "../config/env.js";

const { Pool: PgPool } = pg;

export interface DbContext {
  userId: string;
  role: "user" | "admin";
}

export function createPool(config: AppConfig, user: string, password: string, max = 15): Pool {
  return new PgPool({
    host: config.DB_HOST,
    port: config.DB_PORT,
    database: config.POSTGRES_DB,
    user,
    password,
    max,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 5000
  });
}

// Sets PostgreSQL session context for the current transaction ONLY (SET LOCAL).
// When the transaction ends, PostgreSQL resets these values automatically so pooled
// connections never leak one user's identity into another user's request.
export async function withUserTx<T>(
  pool: Pool,
  ctx: DbContext,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.current_user_id', $1, true)", [ctx.userId]);
    await client.query("SELECT set_config('app.current_user_role', $1, true)", [ctx.role]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Worker transaction helper. Scopes credits_accounts and credit_ledger to a specific
// userId via SET LOCAL when provided, keeping worker_role under FORCE RLS.
export async function withWorkerTx<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>,
  scopedUserId?: string
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    if (scopedUserId) {
      await client.query("SELECT set_config('app.current_user_id', $1, true)", [scopedUserId]);
    }
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

// Used only for narrow SECURITY DEFINER pre-auth functions (login/signup).
export async function withAnonTx<T>(
  pool: Pool,
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
