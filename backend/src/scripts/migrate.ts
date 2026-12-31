import { readFile, readdir } from "node:fs/promises";
import path from "node:path";
import { loadConfig } from "../config/env.js";
import { createPool } from "../db/pools.js";
import { createLogger } from "../utils/logger.js";

const logger = createLogger("migrate");

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config, config.MIGRATOR_DB_USER, config.MIGRATOR_DB_PASSWORD, 2);
  const migrationsDir = process.env.MIGRATIONS_DIR ?? path.resolve(process.cwd(), "../database/migrations");

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
    `);

    const files = (await readdir(migrationsDir))
      .filter((f) => f.endsWith(".sql"))
      .sort();

    for (const file of files) {
      const existing = await pool.query(
        "SELECT 1 FROM schema_migrations WHERE filename = $1",
        [file]
      );
      if (existing.rowCount && existing.rowCount > 0) {
        logger.info({ file }, "migration already applied");
        continue;
      }

      const sql = await readFile(path.join(migrationsDir, file), "utf8");
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (filename) VALUES ($1)", [file]);
        await client.query("COMMIT");
        logger.info({ file }, "migration applied");
      } catch (err) {
        await client.query("ROLLBACK");
        throw err;
      } finally {
        client.release();
      }
    }
    logger.info("all migrations complete");
  } finally {
    await pool.end();
  }
}

main().catch((err) => {
  logger.error({ err }, "migration failed");
  process.exit(1);
});
