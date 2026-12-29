import { z } from "zod";

const boolFromString = (fallback: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => {
      if (v === undefined || v === "") return fallback;
      return v.toLowerCase() === "true" || v === "1";
    });

const intFromEnv = (fallback: number, min = 0) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number(v)))
    .pipe(z.number().int().min(min));

const floatFromEnv = (fallback: number, min = 0, max = 1) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? fallback : Number(v)))
    .pipe(z.number().min(min).max(max));

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_ENV: z.string().default("local"),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  API_PORT: intFromEnv(4000, 1),
  WORKER_METRICS_PORT: intFromEnv(9101, 1),

  DB_HOST: z.string().default("localhost"),
  DB_PORT: intFromEnv(5432, 1),
  POSTGRES_DB: z.string().default("edxso_studio"),
  MIGRATOR_DB_USER: z.string().default("migrator_role"),
  MIGRATOR_DB_PASSWORD: z.string().default(""),
  API_DB_USER: z.string().default("api_role"),
  API_DB_PASSWORD: z.string().default(""),
  WORKER_DB_USER: z.string().default("worker_role"),
  WORKER_DB_PASSWORD: z.string().default(""),

  REDIS_HOST: z.string().default("localhost"),
  REDIS_PORT: intFromEnv(6379, 1),
  REDIS_PASSWORD: z.string().default(""),

  JWT_SECRET: z.string().min(16, "JWT_SECRET must be at least 16 characters"),
  JWT_EXPIRES_IN: z.string().default("1h"),
  JWT_ISSUER: z.string().default("edxso-studio-api"),
  JWT_AUDIENCE: z.string().default("edxso-studio-client"),

  TURNSTILE_MODE: z.enum(["verify", "test-bypass"]).default("test-bypass"),
  TURNSTILE_SECRET_KEY: z.string().default("1x0000000000000000000000000000000AA"),
  TURNSTILE_REQUIRED: boolFromString(true),

  INITIAL_USER_CREDITS: intFromEnv(100, 0),
  DEFAULT_JOB_COST: intFromEnv(10, 1),
  WORKER_CONCURRENCY: intFromEnv(2, 1),
  SIM_DURATION_MIN_MS: intFromEnv(30000, 0),
  SIM_DURATION_MAX_MS: intFromEnv(90000, 0),
  JOB_MAX_ATTEMPTS: intFromEnv(3, 1),
  JOB_LOCK_LEASE_MS: intFromEnv(180000, 1000),
  SWEEPER_INTERVAL_MS: intFromEnv(15000, 1000),
  OUTBOX_STALE_AFTER_MS: intFromEnv(10000, 1000),
  SIM_FAILURE_RATE: floatFromEnv(0, 0, 1),
  ARTIFACTS_DIR: z.string().default("/var/app/artifacts"),

  LOGIN_RATE_LIMIT_WINDOW_MS: intFromEnv(60000, 1000),
  LOGIN_RATE_LIMIT_MAX: intFromEnv(10, 1),
  GENERATE_USER_RATE_LIMIT_WINDOW_MS: intFromEnv(60000, 1000),
  GENERATE_USER_RATE_LIMIT_MAX: intFromEnv(10, 1),
  API_IP_RATE_LIMIT_WINDOW_MS: intFromEnv(60000, 1000),
  API_IP_RATE_LIMIT_MAX: intFromEnv(120, 1),
  CORS_ORIGIN: z.string().default("")
});

export type AppConfig = z.infer<typeof envSchema>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.safeParse(source);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${details}`);
  }
  const cfg = parsed.data;
  if (cfg.SIM_DURATION_MAX_MS < cfg.SIM_DURATION_MIN_MS) {
    throw new Error("SIM_DURATION_MAX_MS must be >= SIM_DURATION_MIN_MS");
  }
  if (cfg.NODE_ENV === "production" && cfg.TURNSTILE_MODE === "test-bypass") {
    throw new Error("TURNSTILE_MODE=test-bypass is forbidden when NODE_ENV=production");
  }
  return cfg;
}
