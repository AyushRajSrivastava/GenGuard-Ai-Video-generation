# Incident Postmortem — Broken Production API URL (Fictional Assignment Scenario)

> **Status:** Fictional incident from `docs/assignment.pdf` page 1 (all people/customers/teams referenced are fictional placeholders). Confirmed facts are separated from hypotheses below.

| Field | Details |
|---|---|
| **Incident ID** | `INC-EDXSO-001` (Fictional) |
| **Severity** | SEV-1 (total loss of core video-generation feature + customer credit impact) |
| **Total Duration** | 10:05 IST → 14:10 IST (**4 hours 5 minutes**) |
| **Time to Detect (TTD)** | 10:05 IST → 12:40 IST (**2 hours 35 minutes** — customer-reported via WhatsApp) |
| **Time to Identify Root Cause** | 12:40 IST → 13:30 IST (**50 minutes**) |
| **Time to Mitigate (TTM)** | 13:30 IST → 14:10 IST (**40 minutes** — manual rollback) |
| **Failed Generations** | **312** |
| **Credit Refunds at Incident Close** | **0 / 312 completed** (pending reconciliation) |

---

## 1. Executive Summary

On a Friday morning at **10:05 IST**, a new frontend version was deployed manually to production. Starting by **10:20 IST**, user sign-ups continued to work normally, but **every "Generate Video" click failed** while **credits were still deducted**. Because monitoring did not test the real frontend user journey end-to-end, the team did not discover the outage for **2 hours 35 minutes**, until the first customer complaint arrived via **WhatsApp at 12:40 IST**. At **13:30 IST**, a developer found that the production frontend bundle was calling `http://localhost:8000/api`. The previous frontend version was restored manually at **14:10 IST**. In total, **312 generations failed** and affected credits have not yet been refunded.

This postmortem is **blameless**: it focuses on missing safeguards, deployment automation, observability, and credit-safety design rather than individual fault.

---

## 2. Impact

- **Feature impact:** 100% of "Generate Video" clicks failed between ~10:20 IST and 14:10 IST. Sign-ups continued to succeed, creating new users who could not use the product.
- **Volume:** **312 failed generation attempts** confirmed in the assignment brief.
- **Financial / trust impact:** Customers had credits deducted for failed generations and had not yet been refunded at 14:10 IST, creating immediate billing-trust risk and manual support load on WhatsApp.
- **Operational impact:** ~90 minutes of engineer investigation/rollback effort (12:40–14:10 IST) plus ongoing credit reconciliation work.

---

## 3. Timeline (IST — Confirmed Facts From Assignment Brief)

| Time (IST) | Event |
|---|---|
| **10:05** | A new frontend version is deployed manually on a Friday morning. |
| **10:20** | Sign-ups continue, but every Generate Video click fails. Credits are still deducted. |
| **12:40** | The first customer complaint arrives by WhatsApp. |
| **13:30** | A developer finds that the production frontend is calling `http://localhost:8000/api`. |
| **14:10** | The old version is restored manually. **312** generations failed; credits have not yet been refunded. |

---

## 4. Root Cause & Contributing Factors

### Confirmed Root Cause (Frontend Generation Failure)
The production frontend bundle deployed at 10:05 IST was configured to call **`http://localhost:8000/api`**. In a user's browser, `localhost` refers to the user's own computer — not the production API server — so generation requests never reached the backend API and failed immediately.

### Open Question: How Were Credits Deducted When the Frontend Called `localhost:8000/api`?
> **Important honesty note:** The assignment brief **does not explain** how credits were deducted if the production frontend was calling `http://localhost:8000/api`. We **must not invent a root cause** for that part of the incident. Below are **unconfirmed hypotheses** to investigate using server/database/proxy logs during incident review:

1. **Split-endpoint hypothesis:** Credit deduction happened on a *different*, properly configured endpoint or service (e.g., a billing/credits API route or server-side action whose base URL was valid) before the browser attempted to call `http://localhost:8000/api/generate`.
2. **Mixed / partial bundle configuration hypothesis:** Only one code path (video generation) read the misconfigured `localhost:8000/api` variable, while another path (credits debit or session) used the correct production/same-origin API URL.
3. **Server-side / proxy debit before downstream failure:** A working backend route deducted credits synchronously before returning or before the client issued a secondary follow-up call to `localhost:8000/api`.
4. **Incomplete or summarized incident note:** Some/all deductions may have occurred via an earlier request, a retry loop, or an old cached client bundle whose error was later grouped into "every Generate Video click fails."

### Contributing Factors
- **Manual deployment on a Friday morning** without CI/CD environment-variable validation or automated rollback.
- **No build-time guard** rejecting `localhost` / `127.0.0.1` URLs in production bundles.
- **No post-deploy smoke test or continuous synthetic check** exercising the real frontend's Generate flow.
- **Lack of transaction-safe reserve → charge → release credit semantics:** charging eagerly before confirmed job completion leaves failed jobs with deducted credits.
- **Blind-spot monitoring:** API-side error rate alerts cannot see client requests that fail in the browser before ever reaching the server.

---

## 5. Detection Gap

- **Time to detect:** **2h 35m**, entirely via a customer WhatsApp message.
- **Why backend alerts missed it:** When a browser calls `http://localhost:8000/api`, the request dies on the user's own laptop. The production API sees **zero** 5xx errors and **zero** generation requests.
- **What would have detected it in < 5 minutes:** A **synthetic end-to-end check** running a real headless browser against the deployed frontend every 60 seconds, signing in with a synthetic user, clicking **Generate Video**, and asserting `POST /api/generate` returns `200`/`202` with a `jobId`. In this repository, `SyntheticGenerateFailed` (`for: 1m`) fires within ~2–3 minutes.

---

## 6. Recovery & Credit Reconciliation Plan (312 Failed Generations)

Because refunds had **not** been completed at 14:10 IST, execute the following safe, auditable reconciliation plan:

### Step 1: Identify Affected Window & Users (Read-Only)
Query only the incident window (**10:05 IST – 14:10 IST**, converted to UTC `04:35 UTC – 08:40 UTC`) as a read-only audit/migration role:
```sql
SELECT
  j.user_id,
  j.id AS job_id,
  j.cost,
  j.status,
  cl.entry_type,
  cl.amount,
  cl.created_at
FROM jobs j
JOIN credit_ledger cl ON cl.job_id = j.id
WHERE j.created_at BETWEEN '<INCIDENT_START_UTC>' AND '<INCIDENT_END_UTC>'
  AND j.status IN ('failed', 'cancelled')
  AND cl.entry_type IN ('charge', 'reserve')
  AND NOT EXISTS (
    SELECT 1 FROM credit_ledger r
    WHERE r.job_id = j.id AND r.entry_type IN ('release', 'refund')
  )
ORDER BY j.created_at ASC;
```
Cross-check the row count against support tickets and the reported **312** failed generations. If the numbers differ, pause and investigate the gap (see Open Question above — e.g., check a separate billing table or client event logs!).

### Step 2: Dry-Run Totals & Finance Approval
Generate a CSV summarizing:
- Distinct affected `user_id` count
- Failed job count (expect ~312 if all records are in `jobs`)
- Total credits to refund (`SUM(amount)`)
Obtain written approval from Engineering Lead + Finance/Product owner before mutating balances.

### Step 3: Idempotent Refund Execution
For each verified row lacking a `release` or `refund`, run inside a single DB transaction (one user batch at a time, dry-run tested on staging first):
1. Insert a ledger row with `entry_type = 'refund'`, `job_id = <job.id>`, `amount = <cost>`, `note = 'INC-EDXSO-001 refund for failed generation'`.
2. Add a unique idempotency guard (e.g., partial unique index on `(job_id) WHERE entry_type = 'refund'`) so running the script twice can **never** double-refund!
3. Increment `credits_accounts.available_credits += cost` (and decrement `reserved_credits` only if still reserved).

### Step 4: Verify & Communicate
- Re-run the Step 1 query; confirm **0** unreconciled failed jobs remain.
- Notify affected users (email / WhatsApp / in-app banner) with exact credits restored, apology, and support contact. Keep communication factual and transparent.

---

## 7. Corrective Actions (Prioritized With Owners)

| # | Priority | Action | Owner (Fictional Role) | Target | Verification Criteria |
|---|---|---|---|---|---|
| 1 | **P0** | Add a **CI blocking gate** that builds the production frontend and fails if `"localhost"` or `"127.0.0.1"` (or secrets/internal hosts) appears in `dist/`. | DevSecOps Engineer | Immediate (Day 1) | `node security/scripts/bundle-audit.mjs frontend/dist` fails intentionally on a test bundle with `localhost` and passes on clean builds. |
| 2 | **P0** | Deploy a **synthetic real-frontend check** running Login → Generate Video every 60s and alerting within **5 minutes** on failure. | SRE / Platform Engineer | Immediate (Day 1) | `SyntheticGenerateFailed` fires in Alertmanager within 2–3 min when frontend API URL is pointed at a dead address. |
| 3 | **P0** | Refactor billing to **reserve → charge on success → release on terminal failure**, with `UNIQUE (user_id, idempotency_key)` and one final ledger outcome per job. | Backend Engineer | Week 1 | Automated tests prove failed/abandoned jobs release credits and retries never double-charge. |
| 4 | **P1** | Complete **INC-EDXSO-001 credit reconciliation** for all 312 failed generations (after resolving the credit-deduction open question from billing/proxy logs). | Backend + Product/Finance | Within 48h | Step 1 audit query returns 0 rows; affected users notified. |
| 5 | **P1** | Replace manual Friday deploys with **CI/CD pipeline + post-deploy smoke test + one-command rollback** (and deploy freeze / change window on Fridays unless urgent). | DevSecOps Engineer | Week 1–2 | Documented & tested rollback restores prior image tag in < 5 minutes. |
| 6 | **P2** | Add **API traffic-drop & error-rate alerts** (`HighApiErrorRate`, `WorkerDown`, `HighQueueLength`, plus anomaly check for "sign-ups active while generate count = 0"). | SRE / Platform Engineer | Week 2 | Alert rules loaded in Prometheus and validated with synthetic triggers. |
| 7 | **P2** | Investigate **Open Question (Section 4)**: trace production billing logs to confirm how credits were deducted during the outage and document the confirmed mechanism. | Backend Engineer | Week 1 | Written addendum attached to this postmortem. |

---

## 8. Prevention Summary: Controls, Tests & Alerts

- **Prevent before deploy:** Same-origin `/api` default + CI `bundle-audit.mjs` blocking `"localhost"` + PR review + automated CI/CD deploy (no manual laptop builds).
- **Catch during deploy:** Post-deploy smoke test clicking Generate through the real frontend before shifting traffic.
- **Shorten outage from 2h35m to < 5m:** Continuous `synthetic` Playwright container + `SyntheticGenerateFailed` critical alert + anomaly alert comparing sign-up rate vs generate-job rate.
- **Protect customer trust even during outages:** Reserve/charge/release credit ledger + idempotency key + sweeper reconciliation so failed generations automatically release reserved credits.
