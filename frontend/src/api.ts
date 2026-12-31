// PUBLIC frontend configuration only — NEVER store secrets in VITE_* variables.
// Defaults to same-origin "/api" routed through the Nginx/ModSecurity edge container.
const API_BASE = (import.meta.env.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");

// Official Cloudflare Turnstile always-pass test sitekey (clearly marked test mode).
export const TURNSTILE_SITE_KEY =
  import.meta.env.VITE_TURNSTILE_SITE_KEY || "1x00000000000000000000AA";
export const TURNSTILE_TEST_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

export interface UserInfo {
  id: string;
  email: string;
  role: "user" | "admin";
}

export interface JobItem {
  id: string;
  requestId: string;
  prompt: string;
  cost: number;
  status: "queued" | "processing" | "completed" | "failed" | "cancelled";
  attempts: number;
  maxAttempts: number;
  hasArtifact: boolean;
  errorMessage: string | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
}

export interface CreditsResponse {
  availableCredits: number;
  reservedCredits: number;
  ledger: Array<{
    id: string;
    jobId: string | null;
    entryType: string;
    amount: number;
    note: string | null;
    createdAt: string;
  }>;
}

export interface AdminSummary {
  totalUsers: number;
  queuedJobs: number;
  processingJobs: number;
  completedJobs: number;
  failedJobs: number;
}

async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string
): Promise<T> {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    ...(options.headers as Record<string, string> | undefined)
  };
  if (token) headers.authorization = `Bearer ${token}`;

  const res = await fetch(`${API_BASE}${path}`, { ...options, headers });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { message?: string }).message || `Request failed (${res.status})`);
  }
  return data as T;
}

export const api = {
  signup: (email: string, password: string, turnstileToken: string) =>
    apiFetch<{ user: UserInfo; token: string }>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ email, password, turnstileToken })
    }),
  login: (email: string, password: string, turnstileToken: string) =>
    apiFetch<{ user: UserInfo; token: string }>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password, turnstileToken })
    }),
  me: (token: string) => apiFetch<{ user: UserInfo }>("/auth/me", {}, token),
  credits: (token: string) => apiFetch<CreditsResponse>("/credits", {}, token),
  listJobs: (token: string) => apiFetch<{ jobs: JobItem[] }>("/jobs", {}, token),
  generate: (token: string, prompt: string, idempotencyKey: string) =>
    apiFetch<{ jobId: string; status: string; replayed: boolean; requestId: string }>(
      "/generate",
      {
        method: "POST",
        headers: { "idempotency-key": idempotencyKey },
        body: JSON.stringify({ prompt })
      },
      token
    ),
  adminSummary: (token: string) =>
    apiFetch<{ summary: AdminSummary }>("/admin/summary", {}, token),
  artifactUrl: (jobId: string) => `${API_BASE}/jobs/${jobId}/artifact`
};
