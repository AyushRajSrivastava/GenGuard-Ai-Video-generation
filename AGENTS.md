# AGENTS.md
# Project rules

## Read first
Before any planning or code, read all of docs/assignment.pdf and
docs/spec.md. Priority if they conflict: assignment.pdf, then this
file, then spec.md. Tell me about any conflict.

## How to work
- First reply: requirements matrix, architecture, plan and risks.
  No code yet.
- Work one milestone at a time. Stop and wait for my approval.
- Set up basic monitoring early, alongside the API and worker.
- Keep the code simple. I am a fresher and must be able to explain it.
  After each milestone, explain the request flow in plain words.
- Keep the frontend minimal. If time is short, suggest what to cut,
  but never silently drop a PDF requirement.

## Honesty and safety
- Never fabricate results, screenshots, findings or test output.
- Never commit secrets. Test only this local application.
- Ask before pushing, deploying, deleting or creating cloud resources.
- Do not commit docs/assignment.pdf or docs/spec.md.
- Record AI usage for the disclosure, including what I verified.

## Required design decisions
Edge security
- Nginx with ModSecurity and OWASP CRS as the edge container.
- Add WAF rules, rate limits and a bot challenge (e.g. Turnstile
  with test keys). Document what these controls cannot stop.

Incident detection
- Add a synthetic check that runs Generate through the real frontend.
  It must alert within 5 minutes if the API URL is wrong.
- CI must fail if the production bundle contains "localhost".
- The PDF does not explain how credits were deducted when the
  frontend called localhost. List this as an open question with
  hypotheses. Do not invent a root cause for it.

Database
- Separate non-owner roles for API and worker, and a migration role.
- Use FORCE ROW LEVEL SECURITY and set user context per transaction.

Jobs and credits
- The jobs table acts as the outbox. Use the DB job ID as the BullMQ
  job ID. A sweeper recovers unqueued and stuck jobs.
- Unique (user_id, idempotency_key).
- Each job gets exactly one final ledger outcome: charge or release.

Operations
- Pass the request ID from the API into worker logs.
- Make worker concurrency and simulated duration configurable.
  Keep 30-90 seconds for reported results.

Testing
- Limit generation per user. The 50 load-test users share one IP, so
  document any IP limit raised for the test.
- Plan two intentional vulnerabilities on a labelled commit: missing
  job ownership check and no login rate limit. Capture evidence,
  fix, then retest. RLS may block the first one; record what happens.