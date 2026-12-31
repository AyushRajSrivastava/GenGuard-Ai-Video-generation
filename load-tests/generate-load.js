import http from "k6/http";
import { check, sleep } from "k6";
import { Counter, Trend } from "k6/metrics";

// 50 concurrent fictional users sharing ONE IP (127.0.0.1).
// Run with docker-compose.loadtest.yml so ONLY the shared-IP limits are raised
// while per-user generation limits (10 req/min/user) stay active!
//
// Usage (via Docker — no local k6 install required):
//   docker run --rm -i --network host `
//     -e BASE_URL=http://127.0.0.1:8080 `
//     -e LOADTEST_USER_PASSWORD=YOUR_LOCAL_LOADTEST_PW `
//     -v "${PWD}/load-tests:/scripts" grafana/k6 run /scripts/generate-load.js

const BASE_URL = __ENV.BASE_URL || "http://127.0.0.1:8080";
const USER_PASSWORD = __ENV.LOADTEST_USER_PASSWORD || "";
const TURNSTILE_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";
const RATE_LIMITED = new Counter("generate_rate_limited_429");
const GENERATE_LATENCY = new Trend("generate_post_duration_ms", true);

export const options = {
  scenarios: {
    fifty_concurrent_users: {
      executor: "constant-vus",
      vus: 50,
      duration: __ENV.DURATION || "2m"
    }
  },
  thresholds: {
    http_req_failed: ["rate<0.05"],
    http_req_duration: ["p(95)<2000"]
  }
};

export function setup() {
  if (!USER_PASSWORD) {
    throw new Error("Set LOADTEST_USER_PASSWORD matching the seeded loadtest-01..50 users.");
  }
  const tokens = [];
  for (let i = 1; i <= 50; i++) {
    const email = `loadtest-${String(i).padStart(2, "0")}@example.test`;
    const res = http.post(
      `${BASE_URL}/api/auth/login`,
      JSON.stringify({ email, password: USER_PASSWORD, turnstileToken: TURNSTILE_TEST_TOKEN }),
      { headers: { "Content-Type": "application/json" } }
    );
    if (res.status !== 200) {
      throw new Error(`Login failed for ${email}: HTTP ${res.status} ${res.body}`);
    }
    tokens.push(res.json("token"));
  }
  return { tokens };
}

export default function (data) {
  const token = data.tokens[(__VU - 1) % data.tokens.length];
  const idemKey = `k6-vu${__VU}-iter${__ITER}-${Date.now()}`;

  const res = http.post(
    `${BASE_URL}/api/generate`,
    JSON.stringify({ prompt: `Fictional load-test prompt VU ${__VU} iter ${__ITER}` }),
    {
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
        "Idempotency-Key": idemKey
      }
    }
  );

  GENERATE_LATENCY.add(res.timings.duration);
  if (res.status === 429) {
    RATE_LIMITED.add(1);
  }

  check(res, {
    "accepted (202) or replay (200)": (r) => r.status === 202 || r.status === 200,
    "returns jobId": (r) => Boolean(r.json("jobId"))
  });

  // 10s think time keeps each single user well below the 10 req/min/user limit (~6 req/min/user).
  sleep(10);
}
