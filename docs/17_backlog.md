# 17 — Backlog

Ordered by priority. Autopilot takes the first `todo` item in Tier A, then Tier B. The owner can reorder, add, or cross out items at any time; edit this file directly.

Status values: `todo`, `in-progress`, `blocked`, `done`.

Evidence below comes from `docs/15_progress_report.md` and a baseline run on 2026-11-17 (typecheck clean, lint clean, 1275 tests passed and 429 skipped).

## Tier A — autopilot may implement

### A10 — Dashboard overhaul (owner priority 1)

Status: `in-progress`. Slice 1 (shell, sidebar, topbar, home) is done. Slice 2 (branch `autopilot/a10-dashboard-slice2`) is done: jobs matches and applications pages (header, result count, small text now `--color-ink-soft`, accessible match-score label, "+N" skills badge, readable work arrangement), scroll lock behind the mobile drawer, focus moved to the main content after a drawer link is followed, and a placeholder so the next-step card does not push the stat cards down. Remaining, in later slices: top-match cards on the home page; redesign of the matches detail, resume, referrals, messages and settings pages (their small text still uses `--color-ink-faint`, about 3.9:1 on the card surface, under AA); the decorative icon in `JobDetail`. Not covered by `pnpm test`: the drawer and the pages have no component render tests, because the repo has no DOM test library. Adding one is a new dependency, so it is an owner decision (decision still open).
The owner says the dashboard after login looks poor. Redesign `apps/web/src/app/dashboard` and `apps/web/src/components/dashboard` in slices: layout and sidebar, stat cards, jobs and applications overview, matches, empty and loading states, responsive and accessible, consistent design tokens. Use existing API data only; copy uses only facts from `docs/`, no invented metrics.
Done when: each slice passes web typecheck and build with the CI env vars, has tests for new logic, and the PR carries desktop and mobile screenshots (Playwright is available in the sandbox). Slice 1: shell, sidebar, topbar, dashboard home.

### A11 — Product, design and architecture research plan (owner priority 2)

Status: `todo`
Docs only. Study the product as it exists in the repo plus current practice for comparable products (job discovery, matching, application tracking, referrals, resume optimization). Produce: what is missing for a full product, UX and design direction, architecture and system-design improvements, a security and reliability review, and a prioritised list of new backlog items with sizes. Cite sources. Ends with "owner decision needed" only where a Tier C choice is involved.
Done when: the paper is in `docs/` and the new backlog items are added under Tier A or B.

### A1 — Explain the test-count drop

Status: `done` (see "Test-count history" in `docs/15_progress_report.md`)
`docs/15` records 125 passed / 55 skipped before the Supabase migration and 114 / 51 now, and says the drop "was not investigated separately".
Done when: the PR explains the difference with evidence from history. Any lost test that guarded real behavior is restored. Intentional removals are noted in `docs/15`.
History tip: the clone is shallow. Deepen with a bounded `git fetch --depth=1000 origin main`, not `--unshallow`.

### A2 — Retry and failure tests for `packages/messaging`

Status: `done`
There were no MemoryBroker tests. `docs/13` says every queue consumer gets retry and failure tests.
Done when: tests cover publish and consume with the in-memory driver, a handler that throws, the retry behavior that exists, and what happens when retries run out. No network needed. If the code lacks behavior the principle expects, record the gap in the PR rather than inventing the behavior.
Recorded gaps (see header of `packages/messaging/test/memory-broker.test.ts`): failures after retries are swallowed (`publish` resolves; signal is `deadLetters`/`onDeadLetter`), backoff jitter is not injectable, `attempt` is zero-based, `stop()` deletes the consumer with no redelivery or persistence, `onDeadLetter` is unguarded.

### A3 — SEO and AI-discoverability pass for `apps/web`

Status: `done` (PR from branch `autopilot/a3-seo-discoverability`; set `NEXT_PUBLIC_SITE_URL` in Vercel so sitemap, robots and canonical URLs use the real origin)
Goal: the public site leads with "Project Atlas" and is easy for search engines and LLMs to read.
Done when: page metadata and Open Graph tags, `robots.txt`, `sitemap.xml`, `llms.txt`, and JSON-LD (`SoftwareApplication`) are in place, and `pnpm --filter @atlas/web run build` passes with the CI env vars. Copy uses only facts from `docs/01_product_architecture.md`.

### A4 — Tests for `services/auth`

Status: `done` (PR from branch `autopilot/a4-auth-tests`). The "no test files" premise was stale: 8 test files already existed (`/health` is covered in `entrypoint.test.ts` and `ratelimit.test.ts`). The real gap was `GET /v1/auth/me` itself, now covered by `services/auth/test/me.test.ts` (18 tests, no DB needed).
`services/auth` has no test files. It now only serves `GET /v1/auth/me` and `/health`, and `/me` does a fresh permissions lookup.
Done when: tests cover missing and invalid token, a valid token with a mocked permissions lookup, and `/health`. DB-backed variants may self-skip like the existing suites.

### A5 — Mocked-OAuth coverage for `services/connectors`

Status: `done` — `services/connectors` has no OAuth code, so there is nothing to mock. Providers are board-token based (greenhouse, lever, ashby), and the flow is connect with a pasted credential, then the secret store, then `secret_ref`. Per connector: greenhouse, lever and ashby each have no OAuth test because they have no OAuth. Added `providers.test.ts`, which includes a guard that fails if `authorize`, `redirect_uri` or `refresh_token` appears in `src/`, and `token-isolation.test.ts` (no DB). Gaps: the HTTP connect/disconnect flow stays DB-gated in `connectors-flow.test.ts`; the secret store has no per-user check (refs are random capability tokens).
`docs/13`: every connector gets mocked OAuth tests.
Done when: the PR lists each connector, whether it has a mocked OAuth test, and adds the missing ones. Token isolation between connectors is asserted.

### A6 — API schema-validation tests, one service per run

Status: `todo`
`docs/13`: every public API gets schema validation tests.
Order: matching, applications, referrals, outreach, learning, analytics, jobs, profile. Each run takes the next service that has no validation tests for its public routes and marks it here.
Done so far: matching (route-validation.test.ts; the service has no user-facing routes yet, only /health, /metrics and the two drain routes). Next: applications.

### A7 — Options paper: where do the workers run?

Status: `todo`
Gap 1 in `docs/15`: event-driven workers need a persistent process and a real broker, and Vercel provides neither.
Done when: `docs/` has a short options paper comparing RabbitMQ plus a persistent worker host against cron-triggered polling endpoints, grounded in how the worker code is actually written, with costs, risks, and a clear "owner decision needed" ending. Docs only. It does not decide.

### A8 — Options paper: transactional outbox

Status: `todo`
Gap 2 in `docs/15`: a broker failure after the database commit loses the event permanently.
Done when: a docs-only options paper lists the routes affected, a schema sketch, the relay design, and migration impact, and ends with "owner decision needed".

### A9 — Bring `docs/09_security_model.md` in line with today's auth

Status: `todo`
The document still describes the pre-Supabase design.
Done when: it describes what exists now (Supabase Auth, JWKS verification through `@atlas/auth-kit`, `/me` permission lookup). Things not implemented, such as MFA, lockout, and platform-level admin, are marked as not implemented. It does not claim migration phase 6 is done.

## Tier B — prepare a PR, label it Unverified

### B1 — Run the DB-backed tests in CI

Status: `todo`
51 tests are skipped because no Postgres is wired into the CI job.
Done when: `.github/workflows/ci.yml` has a Postgres service and sets `ATLAS_TEST_DATABASE_URL`, and the PR reports what the skipped suites did on the PR's own CI run. The sandbox has no database, so the CI run is the only evidence. If suites need Supabase-specific SQL, say so and stop short of guessing.

### B2 — Platform-level admin role

Status: `todo`
Gap 3 in `docs/15`. Touches the permissions model, so the first PR is a short design note only. Implementation waits for the owner's go-ahead written under this item.

### B3 — Production drivers: storage `s3`, outreach `smtp`

Status: `todo`
Both throw "not implemented" today. Implement against mocked clients with unit tests, and label the PR Unverified because nothing here can reach real S3 or an SMTP server. Connectors `kms` is excluded because it needs a secrets-backend decision (Tier C).

## Tier C — owner only, never autopilot

- Supabase migration phase 6: dropping `password_hash`, `mfa_enabled`, `mfa_secret`, `failed_login_count`, `locked_until`. It is destructive on the live project, and `mfa_enabled` is part of the public API contract.
- Configuring Microsoft (`azure`) sign-in in Supabase.
- Exercising PDF upload on the deployed backend with a real resume.
- Deciding the worker-hosting question and whether to build the outbox (A7 and A8 only prepare the decision).
- Rotating the Supabase database credential; deleting the nine superseded Vercel projects; providing RabbitMQ, SMTP credentials, and a secrets backend.
- Kubernetes manifests, Dockerfiles, OpenTelemetry tracing, MFA, anomaly detection. These were deliberately not attempted because they cannot be verified in the sandbox.
- Billing (out of scope).
