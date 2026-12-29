import { readdir, readFile, stat } from "node:fs/promises";
import path from "node:path";

// Inspects the production frontend bundle (frontend/dist) for:
// 1. Forbidden "localhost" or "127.0.0.1" references (blocks CI per AGENTS.md)
// 2. Common secret patterns / private keys / hardcoded JWT secrets / internal service hosts
// 3. Lists files and sizes so findings are reproducible and transparent.

const DIST_DIR = path.resolve(process.argv[2] || "frontend/dist");

const LOCALHOST_PATTERNS = [
  { name: "localhost_reference", regex: /\blocalhost\b/i },
  { name: "loopback_ip_reference", regex: /\b127\.0\.0\.1\b/ }
];

const SECRET_PATTERNS = [
  { name: "private_key_header", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "aws_access_key", regex: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "github_token", regex: /\bgh[pousr]_[A-Za-z0-9_]{30,}\b/ },
  { name: "jwt_secret_literal", regex: /JWT_SECRET\s*[:=]\s*["'][^"']+["']/ },
  { name: "db_url_with_password", regex: /postgres(ql)?:\/\/[^:\s]+:[^@\s]+@/i },
  { name: "redis_url_with_password", regex: /rediss?:\/\/[^:\s]*:[^@\s]+@/i },
  { name: "turnstile_secret_key", regex: /TURNSTILE_SECRET_KEY/ },
  { name: "internal_service_host", regex: /https?:\/\/(postgres|redis|api|worker|prometheus|alertmanager)(:\d+)?\b/i }
];

async function walk(dir) {
  const results = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) results.push(...(await walk(full)));
    else results.push(full);
  }
  return results;
}

async function main() {
  const files = await walk(DIST_DIR);
  const textExts = new Set([".js", ".mjs", ".css", ".html", ".json", ".map", ".txt"]);
  const findings = [];
  const inventory = [];

  for (const file of files) {
    const info = await stat(file);
    const rel = path.relative(DIST_DIR, file).replace(/\\/g, "/");
    inventory.push({ file: rel, bytes: info.size });

    if (!textExts.has(path.extname(file).toLowerCase())) continue;
    const content = await readFile(file, "utf8");

    for (const p of LOCALHOST_PATTERNS) {
      if (p.regex.test(content)) {
        findings.push({ severity: "critical", rule: p.name, file: rel });
      }
    }
    for (const p of SECRET_PATTERNS) {
      if (p.regex.test(content)) {
        findings.push({ severity: "high", rule: p.name, file: rel });
      }
    }
  }

  console.log(JSON.stringify({ distDir: DIST_DIR, files: inventory, findings }, null, 2));
  if (findings.length > 0) {
    console.error(`FAIL: ${findings.length} finding(s) detected in production bundle.`);
    process.exit(1);
  }
  console.log("PASS: No localhost references, secrets, or internal service URLs found in bundle.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
