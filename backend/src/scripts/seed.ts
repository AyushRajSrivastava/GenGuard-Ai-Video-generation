import argon2 from "argon2";
import { loadConfig } from "../config/env.js";
import { createPool, withAnonTx } from "../db/pools.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("seed");

interface SeedUser {
  email?: string;
  password?: string;
  role: "user" | "admin";
  isSynthetic: boolean;
  credits: number;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config, config.API_DB_USER, config.API_DB_PASSWORD, 2);

  const users: SeedUser[] = [
    {
      email: process.env.DEMO_USER_A_EMAIL,
      password: process.env.DEMO_USER_A_PASSWORD,
      role: "user",
      isSynthetic: false,
      credits: config.INITIAL_USER_CREDITS
    },
    {
      email: process.env.DEMO_USER_B_EMAIL,
      password: process.env.DEMO_USER_B_PASSWORD,
      role: "user",
      isSynthetic: false,
      credits: config.INITIAL_USER_CREDITS
    },
    {
      email: process.env.DEMO_ADMIN_EMAIL,
      password: process.env.DEMO_ADMIN_PASSWORD,
      role: "admin",
      isSynthetic: false,
      credits: config.INITIAL_USER_CREDITS
    },
    {
      email: process.env.SYNTHETIC_USER_EMAIL,
      password: process.env.SYNTHETIC_USER_PASSWORD,
      role: "user",
      isSynthetic: true,
      credits: 100000
    }
  ];

  try {
    for (const u of users) {
      if (!u.email || !u.password) {
        logger.warn({ role: u.role, isSynthetic: u.isSynthetic }, "skipping seed user (env missing)");
        continue;
      }

      const existing = await withAnonTx(pool, (client) =>
        client.query("SELECT id FROM auth_find_user_by_email($1)", [u.email])
      );
      if (existing.rowCount && existing.rowCount > 0) {
        logger.info({ email: u.email }, "seed user already exists");
        continue;
      }

      const hash = await argon2.hash(u.password, { type: argon2.argon2id });
      await withAnonTx(pool, (client) =>
        client.query(
          "SELECT * FROM auth_register_user($1, $2, $3, $4, $5)",
          [u.email, hash, u.credits, u.isSynthetic, u.role]
        )
      );
      logger.info({ email: u.email, role: u.role, isSynthetic: u.isSynthetic }, "seed user created");
    }

    // Optional load-test users (loadtest-01@example.test .. loadtest-50@example.test)
    const loadtestCount = Number(process.env.SEED_LOADTEST_USERS ?? "0");
    const loadtestPassword = process.env.LOADTEST_USER_PASSWORD;
    if (loadtestCount > 0 && loadtestPassword) {
      const hash = await argon2.hash(loadtestPassword, { type: argon2.argon2id });
      for (let i = 1; i <= loadtestCount; i += 1) {
        const email = `loadtest-${String(i).padStart(2, "0")}@example.test`;
        const existing = await withAnonTx(pool, (client) =>
          client.query("SELECT id FROM auth_find_user_by_email($1)", [email])
        );
        if (existing.rowCount && existing.rowCount > 0) continue;
        await withAnonTx(pool, (client) =>
          client.query(
            "SELECT * FROM auth_register_user($1, $2, $3, true, 'user')",
            [email, hash, 1000]
          )
        );
      }
      logger.info({ loadtestCount }, "synthetic load-test users ensured");
    }
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  logger.error({ err }, "seed failed");
  process.exit(1);
});
