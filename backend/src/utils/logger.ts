import pino, { type Logger } from "pino";

export function createLogger(service: string, level = process.env.LOG_LEVEL ?? "info"): Logger {
  return pino({
    level,
    base: { service },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Never log passwords, authorization headers, tokens, or Turnstile secrets.
    redact: {
      paths: [
        "req.headers.authorization",
        "req.headers.cookie",
        "password",
        "passwordHash",
        "password_hash",
        "token",
        "accessToken",
        "turnstileToken",
        "secret",
        "*.password",
        "*.token",
        "*.authorization"
      ],
      censor: "[REDACTED]"
    }
  });
}
