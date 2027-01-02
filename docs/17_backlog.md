# 17 — Backlog

Ordered by priority. Autopilot takes the first `todo` item in Tier A, then Tier B. The owner can reorder, add, or cross out items at any time; edit this file directly.

Status values: `todo`, `in-progress`, `blocked`, `done`.

Evidence below comes from `docs/15_progress.md` (the current status document; `docs/15_progress_report.md` is superseded) and a baseline run on 2026-11-17 (typecheck clean, lint clean, 1275 tests passed and 429 skipped; that is the count without a database, see `docs/15_progress.md`). The research behind the A12 onward items is in `docs/19_product_research_plan.md`. Sizes: S is under a day, M is one to three days, L is more.

## Tier A — autopilot may implement

### A10 — Dashboard overhaul (owner priority 1)

Status: `in-progress`. Slice 1 (shell, sidebar, topbar, home) is done. Slice 2 (branch `autopilot/a10-dashboard-slice2`) is done: jobs matches and applications pages (header, result count, small text now `--color-ink-soft`, accessible match-score label, "+N" skills badge, readable work arrangement), scroll lock behind the mobile drawer, focus moved to the main content after a drawer link is followed, and a placeholder so the next-step card does not push the stat cards down. Slice 3 (branch `autopilot/a10-s3-dashboard-pages`) is done: a "Top matches" section on the home page (three best matches from the data already loaded, loading, error and empty states), referrals and messages headers with a live count, referral card helpers, resume page empty-state "Choose a file" step and wrapping header, `--color-ink-soft` and `aria-hidden` on decorative icons in `JobDetail`, resume and settings. Slice 4 (branch `autopilot/a10-s4-job-detail-messages`) is done: the job detail page has a header card (title, company, "Closed" badge, a labelled facts list) and a separate match card, with the description, resume, resume check and apply parts each in a labelled section; match reasons are cleaned (trimmed, de-duplicated) and the score shows as a percent only, because no match-strength threshold is defined in the repo; the message card has a meta line (channel and created or marked-sent date), a "To" line ("No address on file" when empty), a bordered message block and an action row driven by a pure model. New pure helpers `jobFacts`, `matchReasonsList`, `messageMetaLine`, `recipientLabel`, `messageChannelLabel`, `messageActionState` with tests. Slice 5 (branch `autopilot/a10-s5-settings-states`) is done: settings page uses the same h1 size as the other pages and a real h2 per section, with button labels and the delete-disabled rule moved into tested pure helpers; the shared dashboard error state shows the error reference (digest) when there is one and moves focus to the alert; the shared loading state is now a generic header plus rows instead of the home layout; the jobs empty state has an "Upload a resume" button. Slice 6 (branch `autopilot/a13-application-pipeline`) is done: applications pipeline view and next-action chip (see A13). Remaining, in later slices: desktop and mobile screenshots for slices 2 to 4 (no browser is installed in the sandbox, and the pages need a signed-in session); keyboard focus order and the new sections checked in a browser; the DOM test library decision (owner, still open). Not covered by `pnpm test`: the drawer and the pages have no component render tests, because the repo has no DOM test library. Adding one is a new dependency, so it is an owner decision (decision still open).
The owner says the dashboard after login looks poor. Redesign `apps/web/src/app/dashboard` and `apps/web/src/components/dashboard` in slices: layout and sidebar, stat cards, jobs and applications overview, matches, empty and loading states, responsive and accessible, consistent design tokens. Use existing API data only; copy uses only facts from `docs/`, no invented metrics.
Done when: each slice passes web typecheck and build with the CI env vars, has tests for new logic, and the PR carries desktop and mobile screenshots (Playwright is available in the sandbox). Slice 1: shell, sidebar, topbar, dashboard home.

### A11 — Product, design and architecture research plan (owner priority 2)

Status: `done` (paper: `docs/19_product_research_plan.md`; the owner reviews it once and answers the Tier C questions at the end of this file)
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
Done so far: matching (route-validation.test.ts; the service has no user-facing routes yet, only /health, /metrics and the two drain routes). applications (route-validation `validation.test.ts`, PR #44, 101 tests). referrals (`services/referrals/test/validation.test.ts`, 181 tests; covers the three user routes (including the contacts query validation, via a stubbed authorization lookup), probes, 404s and the drain query validation and check order). outreach (`services/outreach/test/validation.test.ts`, 162 tests; covers auth on all six routes, POST /v1/messages (key, body and the at-least-one-id rule), the list query including junk cursors, get by id, mark-sent body rules, probes and 404s). Gap: validation of `POST /v1/messages/:id/schedule` and `/send` (ids, bodies) is unreachable while `OUTREACH_DELIVERY_ENABLED` is off, because the delivery guard answers 503 `delivery_disabled` first; only auth and the guard itself are pinned. Cover it in a change that may enable delivery in a test. learning (`services/learning/test/validation.test.ts`, 130 tests; covers auth on GET /v1/learning/metrics, the 401, 403 (platform-admin allowlist, no database read), 503 check order, ignored query and body, empty allowlist, probes, 404s, the rate limiter scope, and the query validation and check order of both drain routes, plus one 200 `{models: []}` test with a stubbed query builder). Gap: the 200 response with real data needs a database; only the empty-result shape is pinned. analytics (`services/analytics/test/validation.test.ts`, 160 tests; covers auth on GET /v1/analytics/summary, the 401, 403 (role from token claims, admin or owner only, no database read), 400 not-attached-to-an-organization, `days` query (1..90, default 30) and 503 check order, ignored body and unknown keys, probes, 404s, the rate limiter scope, and the query validation and check order of both drain routes, plus 200 tests with a stubbed query builder). Gap: the summary SQL (organization scoping, the `since` cutoff, grouping by event type) needs a database; only the empty result and the stubbed response shape are pinned. Next: jobs.

### A7 — Options paper: where does event draining run?

Status: `todo`
Partly stale premise: gap 1 in `docs/15_progress.md` is now partly answered. Events already drain from a GitHub Actions schedule every five minutes (`.github/workflows/drain-events.yml`), calling the drain routes in `services/matching`, `services/referrals`, `services/learning` and `services/analytics`. What is left open is whether that stays the long-term answer.
Done when: `docs/` has a short options paper comparing four options, grounded in the worker code (`services/*/src/worker.ts`) and the drain routes: (1) keep the Actions drain, including its 60-day inactivity disable and delay under load; (2) legacy Vercel Cron Jobs, which the workflow header says need a plan with sub-daily crons; (3) Vercel Schedules, which replace Cron Jobs and, per Vercel's migration guide (<https://vercel.com/docs/schedules/migrate-from-cron-jobs>, updated 2026-11-05), allow Hobby runs at most once every 15 minutes within a 15-minute jitter window (Pro and Enterprise: jitter defaults to 1 minute); (4) RabbitMQ plus a persistent worker host. With costs, risks, and a clear "owner decision needed" ending. Docs only. It does not decide.

### A8 — Outbox hardening paper

Status: `todo`
Stale premise replaced: the transactional outbox exists (`packages/db/migrations/0003_add_event_outbox.sql`, `packages/messaging/src/postgres-broker.ts`, drain routes in matching, referrals, learning and analytics, `.github/workflows/drain-events.yml` every five minutes). The open question is what the outbox still lacks.
Done when: a docs-only paper covers, with file evidence for each: drain latency (five-minute schedule, so events are minutes old), retries (default five, `MESSAGING_MAX_RETRIES`, backoff, 90 s lease), dead letters (rows with status `dead`: no read endpoint and no metric today), whether any run lock is needed (delivery claims use `FOR UPDATE SKIP LOCKED`; the job ingestion run has no lock, see `docs/15_progress.md`), and retention (seven days). It ends with "owner decision needed" only where a Tier C choice is involved. Docs only.

### A9 — Bring `docs/09_security_model.md` in line with today's auth

Status: `todo`
The document still describes the pre-Supabase design.
Done when: it describes what exists now (Supabase Auth, JWKS verification through `@atlas/auth-kit`, `/me` permission lookup). Things not implemented, such as MFA, lockout, and platform-level admin, are marked as not implemented. It does not claim migration phase 6 is done.

### A12 — Match explanation v2

Status: `todo`
Size: M. Today `scoreMatch` in `services/matching/src/lib/scorer.ts` returns a score, up to five reason strings and skill gaps, and weighs skill overlap 70% and experience fit 30% internally without returning the parts. `job_scores` stores `reasons` and `skill_gaps` but the recommendation response (`jobRecommendationSchema` in `packages/types/src/job.ts`) carries only job, score and reasons, and the web card (`apps/web/src/components/jobs/JobMatchSummary.tsx`) shows the score and reasons only. This item may change `packages/types` (the recommendation schema), because it says so.
Done when: the scorer returns a per-component breakdown (skill overlap, experience fit, with their weights) and stays a pure function with tests; `skill_gaps` is returned in the recommendation response and shown on the web match card next to the reasons; `node scripts/bundle-backend.mjs` output is committed. Persisting the breakdown needs a column on `job_scores`, which is part of B9; until then the web shows reasons and gaps only. `MODEL_VERSION` is bumped only if the score itself changes.

### A13 — Application tracker v2 (no-migration slice)

Status: `done` (branch `autopilot/a13-application-pipeline`)
Notes: the applications page has a Pipeline / List toggle (Pipeline is the default). Pipeline groups by lifecycle status, newest `last_event_at` first, and each row shows a chip derived from status and `last_event_at` only: drafts say "Finish and record it", active statuses say "Updated N days ago" or "No update for N days", and terminal statuses show none. The 7-day stalled threshold is a UI choice, not a fact from the docs. Due dates and notes stay B9. Page behaviour is Unverified in a browser (no DOM test library); the pure model is unit-tested.
Size: M. The tracker (`apps/web/src/app/dashboard/applications/page.tsx`, `apps/web/src/components/applications/view-model.ts`) is a status-filtered list. The `applications` table has no next-action, due-date or notes column (`packages/db/src/schema/applications.ts`), and the status-event `note` is only accepted with a status change, so those fields need B9.
Done when: the tracker shows a pipeline grouped by lifecycle status and a next-action chip derived only from existing data (current status and `last_event_at`, for example "no update for N days"), with unit tests for the derivation, empty and loading states, and web typecheck and build passing with the CI env vars. Due dates and notes are B9.

### A14 — Profile preferences as filters (no-migration slice)

Status: `done` (delivered together with A15, branch `autopilot/a14-a15-job-filters`)
Notes: the jobs page lets the user pick location and work mode, sends them as the existing `location` and `remote_type` parameters on the recommendations call, and defaults the location from the newest resume's parsed profile (`contact.location`). The choice lives in the page URL only (`?location=...&mode=...`), not in storage or the database. The location filter is a substring match on the stored job location, so a profile location such as "Berlin, DE" may match nothing; the page shows a short hint when the default was applied and a "Clear filters" action. Target roles and server-side persistence remain B9. Page behaviour is Unverified: there is no DOM test library and no browser run; the query building and URL parsing are unit-tested.
Size: S. There is no stored preferences field for a user (`packages/db/src/schema/identity.ts` has none on `users`). The jobs and recommendations APIs already take `location` and `remote_type` filters (`packages/types/src/api.ts`, `services/jobs/src/repo/jobs.ts`), and the parsed profile carries a `location` (`packages/types/src/profile.ts`).
Done when: the web lets the user pick target location and work mode, applies them as the existing `location` and `remote_type` query parameters on the recommendations call, and defaults location from the parsed profile when present; the choice lives in the URL or browser storage, not the database. Target roles and server-side persistence are B9.

### A15 — Job filters (no-migration slice)

Status: `done` (delivered together with A14, branch `autopilot/a14-a15-job-filters`)
Notes: location and work-mode controls (labelled form, Apply, Clear filters), loading, error and filter-aware empty states, and an always-present polite status line for the result count. Pure model and tests in `apps/web/src/components/jobs/job-filters-model.ts` and `apps/web/test/job-filters-model.test.ts`. Title or keyword search is left out: the recommendations query has no `q` parameter, so it needs a `packages/types` change. Saved searches and server persistence remain B9. Page behaviour is Unverified (no DOM test library, no browser run).
Size: M. `apps/web/src/app/dashboard/jobs/page.tsx` lists jobs without filter controls, although `services/jobs/src/repo/jobs.ts` already filters by location and remote type. There is no text search (no full-text or trigram index anywhere in `packages/db`), and no saved-search table.
Done when: the jobs page has location and work-mode filter controls wired to the existing query parameters, with empty and loading states and tests for the query building. A title or keyword search needs a service change (an `ilike` on title is the smallest step, Tier A if it needs no migration) and is listed in the PR if included. Saved searches need a table and are B9.

### A17 — Outreach follow-up reminders (drafts only)

Status: `todo`
Size: M. Outreach is drafts only: `OUTREACH_DELIVERY_ENABLED` defaults to false (`services/outreach/src/env.ts`) and "I sent this" is recorded by `services/outreach/src/http/routes/mark-message-sent.ts`. Messages have `sent_at` (`packages/db/src/schema/applications.ts`).
Done when: the messages page flags messages marked sent more than N days ago with no later message to the same contact, and offers a follow-up draft through the existing drafter (`services/outreach/src/lib/drafter.ts`). Nothing is delivered, and `OUTREACH_DELIVERY_ENABLED` stays unset in every file this PR touches. Tests cover the date logic.

### A18 — Resume check export and upload history (no-migration slice)

Status: `todo`
Size: M. `POST /v1/resumes/:id/optimize` is stateless and stores nothing (`services/profile/src/http/routes/optimize-resume.ts`); there is no rewriting step, so there is no tailored resume text to export. Each upload is its own `resumes` row, listed by `services/profile/src/http/routes/list-resumes.ts`.
Done when: the web can download the optimization report for a job (keyword match, bullet findings, recommendations) as a text or Markdown file made in the browser, and the resume page shows the user's uploads as a dated version list with each one's ATS score. A stored tailored variant is B9 and waits on a rewriting step that does not exist (and on the B8 decision).

### A20 — Outbox backlog metrics and dead-letter visibility

Status: `todo`
Size: S. The drain routes return only what one drain did (`processed`, `failed`, `dead`, `purged`, `duration_ms`; `services/matching/src/http/routes/drain.ts`). Nothing reports how many deliveries are pending or dead, or how old the oldest pending one is. Dead rows are indexed (`event_deliveries_dead_idx` in `packages/db/migrations/0003_add_event_outbox.sql`) but no code reads them out.
Done when: the broker exposes a read-only stats call (pending count, dead count, oldest pending age per consumer), the drain response or `/metrics` includes it, and tests cover it against the DB-backed suite. No schema change. `node scripts/bundle-backend.mjs` output is committed.

### A21 — Content-Security-Policy in report-only mode for `apps/web`

Status: `done`
Note: shipped `Content-Security-Policy-Report-Only` (policy built by `apps/web/src/lib/csp.ts`, no report endpoint); enforced `frame-ancestors` header unchanged. On a local production build, public pages `/`, `/login`, `/privacy`, `/terms`, `/register`, `/forgot-password` showed no violations; `/contact` and `/early-access` reported one `script-src` violation each (blocked URI `eval`, probably zod's runtime compile in the form contract; not traced). Dashboard pages need a session and were not checked. Owner follow-ups: enforce later, and add a nonce so `script-src` can drop `'unsafe-inline'`.
Size: S. `apps/web/next.config.ts` sends `Content-Security-Policy: frame-ancestors 'none'` and no other CSP (break report finding 18 in `docs/17_break_report.md`).
Done when: a `Content-Security-Policy-Report-Only` header with a full policy is added for the web app, the existing enforced `frame-ancestors` header is unchanged, and the PR lists what the policy would have blocked on a local production build. No enforcement in this item.

### A22 — `CORS_ORIGINS` must not be `*` in production

Status: `todo`
Size: S. Break report finding 5 (`docs/17_break_report.md`) is still marked Open as of this run, and `corsOriginsSchema` in `packages/config/src/env.ts` accepts `*` in every environment. The finding says the live preview may rely on `*`, so the owner has to confirm the real web origin first (Tier C question 3 below). Do not start until the owner has answered it in this file.
Done when: boot refuses `*` when `NODE_ENV` is `production`, with a test in `packages/config/test`; `docs/17_break_report.md` finding 5 is updated; `node scripts/bundle-backend.mjs` output is committed.

### A23 — Accessibility and empty-state audit

Status: `todo`
Size: M. Runs after A10, which owns the shell and home. Covers the other dashboard pages under `apps/web/src/app/dashboard`.
Done when: each page has a loading state, an empty state with one clear next step, keyboard focus order and labelled controls checked, and the PR lists what was checked and how (no accessibility score is claimed unless a tool was run and its output is attached).

### A24 — Rate limit by user id as well as IP

Status: `todo`
Size: M. The limiter keys by IP only (`packages/observability/src/rate-limit.ts`; `docs/15_progress.md` notes one noisy user on a shared address can exhaust it for the rest).
Done when: authenticated requests are limited per user id in addition to the per-IP limit, unauthenticated requests keep the IP key, the keying is covered by tests, and `node scripts/bundle-backend.mjs` output is committed. The in-memory, per-instance store stays (a shared store is B4).

Ids A16 and A19 are not used: the planned A16 (user-owned referral contacts) needs a migration and is B10, and the planned A19 was finishing A9, which stays A9.

## Tier B — prepare a PR, label it Unverified

### B1 — Run the DB-backed tests in CI

Status: `done`
Confirmed on 2026-12-12 by reading the repo: `.github/workflows/ci.yml` has a Postgres service and sets `ATLAS_TEST_DATABASE_URL`, and `docs/15_progress.md` records 1,704 tests passing with 0 skipped on a database prepared by `scripts/ci/setup-test-db.sh`, with a green GitHub Actions run (Last verified 2026-10-27; not re-run here). Residual: the Supabase-specific behavior that the stub schema does not model is B7.

### B2 — Platform-level admin role (reduced)

Status: `todo`
Mostly stale. `PLATFORM_ADMIN_USER_IDS` already gates job ingestion, the shared contacts directory and cross-tenant learning metrics (`packages/auth-kit/src/platform-admin.ts`, used in `services/jobs`, `services/referrals`, `services/learning`). What remains is that the allowlist is an environment variable, not a stored role.
Done when: the first PR is a short design note on whether a stored role is worth it. Implementation waits for the owner's go-ahead written under this item.

### B3 — Production drivers: storage `s3`, outreach `smtp`

Status: `todo`
Both throw "not implemented" today. Implement against mocked clients with unit tests, and label the PR Unverified because nothing here can reach real S3 or an SMTP server. Connectors `kms` is excluded because it needs a secrets-backend decision (Tier C).

### B4 — Shared rate-limit store

Status: `todo` (Unverified)
Size: M. Counters live in each function instance's memory (`packages/observability/src/rate-limit.ts`), so the real ceiling is the limit times the number of warm instances. The settings passed to `registerRateLimitedRoutes` accept a shared store. Needs a store the sandbox cannot reach.
Done when: a store adapter is implemented against a mocked client with unit tests, and the PR is labelled Unverified. Choosing and providing the store is a Tier C question below.

### B5 — Error tracking

Status: `todo` (Unverified)
Size: S to M. No error-tracking vendor exists in code (`docs/15_progress.md`, Known gaps); failures are visible only in Vercel function logs.
Done when: an error-reporting hook with no vendor lock-in is added behind an environment variable, off by default, with tests and a redaction check (reuse the logger's redaction in `packages/utils`). Choosing a vendor is the owner's. Unverified.

### B6 — Browser extension for job capture

Status: `todo` (Unverified)
Size: L. Nothing exists in the repo. It would add a new app and a store listing the sandbox cannot exercise.
Done when: a design note first (what pages it reads, what it sends to the existing ingest or applications routes, permissions requested), then a minimal extension behind a PR labelled Unverified.

### B7 — Account-deletion staging verification script

Status: `todo` (Unverified)
Size: S. `docs/09_security_model.md` and `docs/15_progress.md` say account deletion is tested against a stub of the Supabase auth schema only (`infra/ci/supabase-stub.sql`), and that Supabase's own tables need a staging check.
Done when: a script in `scripts/` (not run in the sandbox) creates a throwaway user on a staging project, uploads a resume, deletes the account, then checks `auth.*` and the storage bucket for leftovers, with a README of what to set. Unverified until the owner runs it.

### B8 — LLM-assisted explanation and drafting behind a flag

Status: `todo` (Unverified)
Size: L. No LLM is wired anywhere (`packages/ai/src/resume-parser.ts` is deliberately deterministic). Depends on the Tier C decision on whether to use an LLM at all, and on the AI Act review in `docs/19_product_research_plan.md` section 5. Do not start before the owner answers.
Done when: the owner has answered the Tier C LLM question here; then a flagged, default-off provider interface with mocked tests, labelled Unverified.

### B9 — Migration pack for the tracker, preferences, saved searches and resume variants

Status: `todo` (Unverified)
Size: M. Collects the schema changes that A12 to A18 cannot do without: `applications` next-action, due date and notes; a user preferences record (target roles, location, work mode); a saved-search table; a `job_scores` component breakdown column; stored tailored resume variants. A migration is Tier B because it cannot be run against a live system by autopilot.
Done when: a Drizzle migration and schema changes with tests against the CI Postgres, a note on how the owner applies it, and the PR labelled Unverified. Splitting it per table is fine.

### B10 — User-owned referral contacts

Status: `todo` (Unverified)
Size: M. Planned as a Tier A item and moved here after checking the code: `contacts` has no owner column and is a platform-admin-curated directory (`packages/db/src/schema/applications.ts`; `services/referrals/src/http/routes/create-contact.ts` requires `requirePlatformAdmin`), so a user's own contacts need a migration and a privacy decision on contact data a user enters about other people.
Done when: design note first, then a migration plus routes scoped to the owning user (create, list, delete, included in the data export and in account deletion), with tests, labelled Unverified.

## Tier C — owner only, never autopilot

- Supabase migration phase 6: dropping `password_hash`, `mfa_enabled`, `mfa_secret`, `failed_login_count`, `locked_until`. It is destructive on the live project, and `mfa_enabled` is part of the public API contract.
- Configuring Microsoft (`azure`) sign-in in Supabase.
- Exercising PDF upload on the deployed backend with a real resume.
- Deciding where event draining runs long term (A7 prepares the decision; the outbox itself already exists, and A8 covers hardening).
- Rotating the Supabase database credential; deleting the nine superseded Vercel projects; providing RabbitMQ, SMTP credentials, and a secrets backend.
- Kubernetes manifests, Dockerfiles, OpenTelemetry tracing, MFA, anomaly detection. These were deliberately not attempted because they cannot be verified in the sandbox.
- Billing (out of scope).

### Tier C questions from the A11 research (owner answers; autopilot touches none of them)

1. Worker hosting: keep the GitHub Actions drain, move to Vercel cron on a plan that allows it, or run RabbitMQ with a persistent worker (A7 compares them).
2. Real email delivery: whether outreach should ever send mail, and through which provider. Today it is drafts only and `smtp` is not implemented.
3. CORS policy: confirm the production web origin so `CORS_ORIGINS=*` can be refused in production (A22 waits on this).
4. Whether to use an LLM at all, and the EU AI Act posture if so (see `docs/19_product_research_plan.md` section 5; B8 waits on this).
5. Enterprise administration scope: whether it is in the product and what it must cover (not started, `docs/15_progress.md`).
