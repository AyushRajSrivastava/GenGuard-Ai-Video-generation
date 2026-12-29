# ADR 004: Authentication, Authorization, and Bot Controls

- **Status:** Accepted
- **Problem:** Protect user jobs, credits, and APIs against unauthorized access, credential stuffing, and automated scraping.
- **Decision:** Hash passwords with Argon2id, issue signed JWTs (`iss`/`aud`/`exp` verified), validate payloads with Zod, enforce RBAC (`user`, `admin`), apply `express-rate-limit` (login IP limit + per-user generation limit), and verify Cloudflare Turnstile test keys server-side (`verify` mode online, explicit `test-bypass` mode documented for offline local testing).
- **Alternatives considered:** Sessions in Redis (also valid; JWT keeps API stateless and easy to inspect in tests), bcrypt (older than Argon2id), no bot check (misses Task 6 requirement).
- **Failure behaviour:** Invalid/expired tokens return `401`; non-admin access to admin routes returns `403`; wrong job owner returns `404` (avoids confirming job existence).
- **Verification:** Auth/RBAC Supertest suite, Turnstile rejection tests, scraping test script.
