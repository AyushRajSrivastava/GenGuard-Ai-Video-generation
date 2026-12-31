import http from "node:http";
import { chromium } from "playwright-core";

// Runs an end-to-end Generate flow through the REAL built frontend via the edge proxy.
// If the frontend bundle points to a broken API URL (like the p.1 fictional incident),
// this check flips synthetic_generate_success to 0 and triggers Alertmanager within < 5 min.

const TARGET_URL = process.env.SYNTHETIC_TARGET_URL || "http://edge:8080";
const EMAIL = process.env.SYNTHETIC_USER_EMAIL || "";
const PASSWORD = process.env.SYNTHETIC_USER_PASSWORD || "";
const INTERVAL_MS = Number(process.env.SYNTHETIC_INTERVAL_MS || "60000");
const METRICS_PORT = Number(process.env.SYNTHETIC_METRICS_PORT || "9102");

let lastSuccess = 1;
let lastRunTs = 0;
let lastDurationSec = 0;
let okCount = 0;
let failCount = 0;
let lastError = "";
let running = false;

async function runCheck() {
  if (running) return;
  running = true;
  const started = Date.now();
  let browser;
  try {
    if (!EMAIL || !PASSWORD) {
      throw new Error("SYNTHETIC_USER_EMAIL / SYNTHETIC_USER_PASSWORD missing");
    }

    browser = await chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
      args: ["--no-sandbox", "--disable-dev-shm-usage"]
    });
    const page = await browser.newPage();

    const failedApiCalls = [];
    page.on("requestfailed", (req) => {
      if (req.url().includes("/api")) {
        failedApiCalls.push(`${req.url()} -> ${req.failure()?.errorText || "failed"}`);
      }
    });

    await page.goto(TARGET_URL, { waitUntil: "networkidle", timeout: 20000 });
    await page.fill('input[type="email"]', EMAIL);
    await page.fill('input[type="password"]', PASSWORD);
    await page.click('button[type="submit"]');

    await page.waitForSelector('[data-testid="generate-btn"]', { timeout: 15000 });
    const [generateResp] = await Promise.all([
      page.waitForResponse(
        (res) => res.url().includes("/api/generate") && res.request().method() === "POST",
        { timeout: 15000 }
      ),
      page.click('[data-testid="generate-btn"]')
    ]);

    if (generateResp.status() !== 202 && generateResp.status() !== 200) {
      throw new Error(`POST /api/generate returned HTTP ${generateResp.status()}`);
    }
    if (failedApiCalls.length > 0) {
      throw new Error(`Failed API calls observed: ${failedApiCalls.join(", ")}`);
    }

    const body = await generateResp.json();
    if (!body?.jobId) {
      throw new Error("POST /api/generate did not return a jobId");
    }

    await page.waitForSelector('[data-testid="status-message"]', { timeout: 10000 });
    lastSuccess = 1;
    okCount += 1;
    lastError = "";
    console.log(JSON.stringify({ level: "info", service: "synthetic", ok: true, jobId: body.jobId }));
  } catch (err) {
    lastSuccess = 0;
    failCount += 1;
    lastError = err instanceof Error ? err.message : String(err);
    console.error(
      JSON.stringify({ level: "error", service: "synthetic", ok: false, error: lastError })
    );
  } finally {
    if (browser) {
      await browser.close().catch(() => undefined);
    }
    lastRunTs = Math.floor(Date.now() / 1000);
    lastDurationSec = (Date.now() - started) / 1000;
    running = false;
  }
}

const server = http.createServer((req, res) => {
  if (req.url === "/health") {
    res.writeHead(lastSuccess === 1 ? 200 : 503, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: lastSuccess === 1, lastError, lastRunTs }));
    return;
  }
  if (req.url === "/metrics") {
    const lines = [
      "# HELP synthetic_generate_success 1 if latest real-frontend Generate check passed, 0 otherwise",
      "# TYPE synthetic_generate_success gauge",
      `synthetic_generate_success ${lastSuccess}`,
      "# HELP synthetic_last_run_timestamp_seconds Unix timestamp of latest synthetic check run",
      "# TYPE synthetic_last_run_timestamp_seconds gauge",
      `synthetic_last_run_timestamp_seconds ${lastRunTs}`,
      "# HELP synthetic_run_duration_seconds Duration of latest synthetic check run in seconds",
      "# TYPE synthetic_run_duration_seconds gauge",
      `synthetic_run_duration_seconds ${lastDurationSec}`,
      "# HELP synthetic_runs_total Total synthetic check runs by result",
      "# TYPE synthetic_runs_total counter",
      `synthetic_runs_total{result="ok"} ${okCount}`,
      `synthetic_runs_total{result="fail"} ${failCount}`,
      ""
    ];
    res.writeHead(200, { "content-type": "text/plain; version=0.0.4" });
    res.end(lines.join("\n"));
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

server.listen(METRICS_PORT, "0.0.0.0", () => {
  console.log(
    JSON.stringify({
      level: "info",
      service: "synthetic",
      msg: "synthetic checker started",
      target: TARGET_URL,
      intervalMs: INTERVAL_MS
    })
  );
  // Delay slightly on first boot so edge/api/seed settle
  setTimeout(() => {
    runCheck();
    setInterval(runCheck, INTERVAL_MS);
  }, 10000);
});
