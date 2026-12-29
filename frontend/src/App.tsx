import { useEffect, useState, type FormEvent } from "react";
import {
  api,
  TURNSTILE_SITE_KEY,
  TURNSTILE_TEST_TOKEN,
  type AdminSummary,
  type CreditsResponse,
  type JobItem,
  type UserInfo
} from "./api";

function makeIdempotencyKey(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return `ui-${crypto.randomUUID()}`;
  }
  return `ui-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function App() {
  const [token, setToken] = useState<string>(() => localStorage.getItem("edxso_token") || "");
  const [user, setUser] = useState<UserInfo | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [challengeVerified, setChallengeVerified] = useState(true);
  const [prompt, setPrompt] = useState("Fictional school science fair video ad");
  const [credits, setCredits] = useState<CreditsResponse | null>(null);
  const [jobs, setJobs] = useState<JobItem[]>([]);
  const [adminSummary, setAdminSummary] = useState<AdminSummary | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function refreshDashboard(activeToken: string, activeUser: UserInfo) {
    const [credRes, jobsRes] = await Promise.all([
      api.credits(activeToken),
      api.listJobs(activeToken)
    ]);
    setCredits(credRes);
    setJobs(jobsRes.jobs);
    if (activeUser.role === "admin") {
      try {
        const sumRes = await api.adminSummary(activeToken);
        setAdminSummary(sumRes.summary);
      } catch {
        setAdminSummary(null);
      }
    }
  }

  useEffect(() => {
    if (!token) {
      setUser(null);
      return;
    }
    api
      .me(token)
      .then((res) => {
        setUser(res.user);
        return refreshDashboard(token, res.user);
      })
      .catch(() => {
        localStorage.removeItem("edxso_token");
        setToken("");
        setUser(null);
      });
  }, [token]);

  useEffect(() => {
    if (!token || !user) return;
    const timer = window.setInterval(() => {
      refreshDashboard(token, user).catch(() => undefined);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [token, user]);

  async function handleAuthSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    if (!challengeVerified) {
      setErrorMessage("Please complete the bot challenge check.");
      return;
    }
    setBusy(true);
    try {
      const fn = authMode === "login" ? api.login : api.signup;
      const res = await fn(email, password, TURNSTILE_TEST_TOKEN);
      localStorage.setItem("edxso_token", res.token);
      setToken(res.token);
      setUser(res.user);
      setPassword("");
      await refreshDashboard(res.token, res.user);
      setStatusMessage(`Signed in as ${res.user.email}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Authentication failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleGenerate(e: FormEvent) {
    e.preventDefault();
    if (!token || !user) return;
    setErrorMessage("");
    setStatusMessage("");
    setBusy(true);
    try {
      const res = await api.generate(token, prompt, makeIdempotencyKey());
      setStatusMessage(`Job accepted: ${res.jobId} (status: ${res.status})`);
      await refreshDashboard(token, user);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Failed to create job");
    } finally {
      setBusy(false);
    }
  }

  async function handleDownloadArtifact(jobId: string) {
    try {
      const res = await fetch(api.artifactUrl(jobId), {
        headers: { authorization: `Bearer ${token}` }
      });
      if (!res.ok) throw new Error(`Download failed (${res.status})`);
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `job-${jobId}-manifest.json`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Artifact download failed");
    }
  }

  function handleLogout() {
    localStorage.removeItem("edxso_token");
    setToken("");
    setUser(null);
    setCredits(null);
    setJobs([]);
    setAdminSummary(null);
    setStatusMessage("");
    setErrorMessage("");
  }

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1>EDXSO AI Video Studio</h1>
          <p className="subtitle">Fictional demo app — async jobs, safe credits &amp; edge security</p>
        </div>
        {user && (
          <div className="user-bar">
            <span>
              {user.email} ({user.role})
            </span>
            <button type="button" className="btn-secondary" onClick={handleLogout}>
              Sign out
            </button>
          </div>
        )}
      </header>

      {statusMessage && (
        <div className="alert alert-ok" role="status" data-testid="status-message">
          {statusMessage}
        </div>
      )}
      {errorMessage && (
        <div className="alert alert-err" role="alert" data-testid="error-message">
          {errorMessage}
        </div>
      )}

      {!user ? (
        <section className="card">
          <h2>{authMode === "login" ? "Sign in" : "Create account"}</h2>
          <form onSubmit={handleAuthSubmit} className="form">
            <label>
              Email
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="alice.fictional@example.test"
              />
            </label>
            <label>
              Password
              <input
                type="password"
                required
                minLength={authMode === "signup" ? 8 : 1}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label className="checkbox-row">
              <input
                type="checkbox"
                checked={challengeVerified}
                onChange={(e) => setChallengeVerified(e.target.checked)}
              />
              <span>
                Bot challenge (Cloudflare Turnstile test key: <code>{TURNSTILE_SITE_KEY}</code>)
              </span>
            </label>
            <div className="actions">
              <button type="submit" disabled={busy}>
                {authMode === "login" ? "Sign in" : "Sign up"}
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setAuthMode(authMode === "login" ? "signup" : "login")}
              >
                {authMode === "login" ? "Need an account?" : "Already have an account?"}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <>
          <section className="grid">
            <div className="card">
              <h2>Credits</h2>
              <p className="stat" data-testid="available-credits">
                {credits ? credits.availableCredits : "—"} <span className="muted">available</span>
              </p>
              <p className="muted">
                Reserved in-flight: <strong>{credits ? credits.reservedCredits : "—"}</strong>
              </p>
            </div>

            <div className="card">
              <h2>Generate Video (simulated 30–90s)</h2>
              <form onSubmit={handleGenerate} className="form">
                <label>
                  Prompt
                  <input
                    type="text"
                    required
                    minLength={3}
                    maxLength={500}
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                  />
                </label>
                <button type="submit" disabled={busy} data-testid="generate-btn">
                  Generate Video
                </button>
              </form>
            </div>
          </section>

          {adminSummary && (
            <section className="card">
              <h2>Admin Summary</h2>
              <p className="muted">
                Users: <strong>{adminSummary.totalUsers}</strong> | Queued:{" "}
                <strong>{adminSummary.queuedJobs}</strong> | Processing:{" "}
                <strong>{adminSummary.processingJobs}</strong> | Completed:{" "}
                <strong>{adminSummary.completedJobs}</strong> | Failed:{" "}
                <strong>{adminSummary.failedJobs}</strong>
              </p>
            </section>
          )}

          <section className="card">
            <h2>Your Jobs</h2>
            {jobs.length === 0 ? (
              <p className="muted">No jobs submitted yet.</p>
            ) : (
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Job ID</th>
                      <th>Status</th>
                      <th>Prompt</th>
                      <th>Cost</th>
                      <th>Attempts</th>
                      <th>Artifact</th>
                    </tr>
                  </thead>
                  <tbody>
                    {jobs.map((job) => (
                      <tr key={job.id}>
                        <td className="mono">{job.id}</td>
                        <td>
                          <span className={`badge badge-${job.status}`}>{job.status}</span>
                        </td>
                        <td>{job.prompt}</td>
                        <td>{job.cost}</td>
                        <td>
                          {job.attempts}/{job.maxAttempts}
                        </td>
                        <td>
                          {job.hasArtifact ? (
                            <button
                              type="button"
                              className="btn-secondary"
                              onClick={() => handleDownloadArtifact(job.id)}
                            >
                              Download
                            </button>
                          ) : (
                            job.errorMessage || "—"
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </main>
  );
}
