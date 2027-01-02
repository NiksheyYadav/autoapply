# 18 — Autopilot log

One entry per run, newest first. Each run adds its own entry in the same pull request as its work.

Entry format:

```
## <UTC date and time> — <backlog id or "none">
- Baseline: typecheck <clean/red>, lint <clean/red>, tests <passed>/<skipped>
- Did: <one or two lines>
- Result: <PR link / blocked / skipped because two autopilot PRs are open>
- Needs owner: <decision or review, or "nothing">
```

## 2027-01-02 UTC — A6 (analytics)
- Baseline: typecheck clean, lint clean, tests 3055 passed / 535 skipped (main `cf53389`)
- Did: schema-validation tests for `services/analytics` in `services/analytics/test/validation.test.ts` (160 tests), tests and docs only: no `src` change, no `packages/types` change, no new dependencies, no database. Covers 401 handling on GET /v1/analytics/summary, the 401 / 403 / 400 / 503 check order (role and organization come from the token claims, so a non-admin with a bad query is 403 and the database is never touched), the `days` query, ignored body, /health, /metrics, 404s, the rate limiter scope, and the query validation and check order of both drain routes. 200 tests use a stubbed query builder. Quirks are in the file header comment (lowercase `bearer` is 401, empty `days` coerces to 0 and is rejected).
- Result: PR #64 (https://github.com/NiksheyYadav/autoapply/pull/64)
- Needs owner: review

## 2027-01-02 UTC — A13 (A10 slice 6)
- Baseline: typecheck clean, lint clean, tests 3055 passed / 535 skipped (main `cf53389`)
- Did: applications page in `apps/web` only (no `packages/`, `services/`, `api/`, lockfile or dependency change). New Pipeline / List toggle (Pipeline default), groups by lifecycle status with newest activity first, and a chip on each row derived from status and `last_event_at` (draft: "Finish and record it"; active: "Updated N days ago" or "No update for N days" from 7 days; terminal and unknown: none). The pure model is in `pipeline-model.ts` with tests. The 7-day threshold is a UI choice. Due dates and notes stay B9.
- Result: PR #63 (https://github.com/NiksheyYadav/autoapply/pull/63), merged 2027-01-03 (merge commit d7ae38f). CI green on head `36d9e16`; Codex completed with no findings; Copilot was out of quota (quota rule applied, as in earlier runs).
- Needs owner: review; page behaviour is unverified in a browser (no DOM test library, no browser run)

## 2026-12-31 UTC — merges
- Merged PR #58 (log) and PR #61 (A6 learning, 130 tests), each with CI green on the current head and Codex completed with no findings. Copilot was out of quota on both; the run prompt allows treating that as met, docs/16 itself has no such exception (owner decision still open).
- PR #60 (A14 + A15 job filters) was not merged: after #61 merged it had a log-file conflict again. The next run merges main into it, asks Codex to review the new head, and merges if clean. It keeps one open Codex P2 (default location uses resume list order, the matching service uses `parsedAt`): fixing it exactly needs `parsed_at` in the resume list response, a `packages/types` change. Needs owner: decide whether to add it.

## 2026-12-30 20:10 UTC — A14 + A15
- Baseline: typecheck clean, lint clean, tests 2743 passed / 535 skipped (main `e77da22`)
- Did: jobs page location and work-mode filters in `apps/web` only (no `packages/`, `services/`, `api/`, lockfile or dependency change). Filters live in the URL, location defaults from the newest resume's parsed profile, and they map to the existing `location` and `remote_type` query parameters. Filter-aware empty state, count status line, pure model with 20 new tests. No title search (no `q` on the recommendations query). After: typecheck clean, lint clean, tests 2763 passed / 535 skipped, web typecheck clean, web build passes with the CI env values.
- Result: PR #60 (https://github.com/NiksheyYadav/autoapply/pull/60)
- Needs owner: review; page behaviour is unverified in a browser (no DOM test library, no browser run)

## 2026-12-31 19:55 UTC — A6 (learning)
- Baseline: typecheck clean, lint clean, tests 2905 passed / 535 skipped (main `3c5c2af`)
- Did: schema-validation tests for `services/learning` in `services/learning/test/validation.test.ts` (130 tests), tests and docs only: no `src` change, no `packages/types` change, no new dependencies, no database. Covers 401 handling on GET /v1/learning/metrics, the 401 / 403 / 503 check order (non-admin never touches the database, empty allowlist makes everyone 403), ignored query and body, /health, /metrics, 404s, the rate limiter scope, and the query validation and check order of both drain routes. One 200 `{models: []}` test uses a stubbed query builder. Quirks are listed in the file header comment (lowercase `bearer` is 401, empty drain values coerce to 0).
- Result: PR #61 (https://github.com/NiksheyYadav/autoapply/pull/61), merged
- Needs owner: review

## 2026-12-30 19:40 UTC — A6 (outreach)
- Baseline: typecheck clean, lint clean, tests 2743 passed / 535 skipped (main `e77da22`)
- Did: schema-validation tests for `services/outreach` in `services/outreach/test/validation.test.ts` (162 tests), tests and docs only: no `src` change, no `packages/types` change, no new dependencies, no database, `OUTREACH_DELIVERY_ENABLED` unset. Covers 401 handling on all six routes, POST /v1/messages (Idempotency-Key rules, body fields, the at-least-one-id rule, malformed bodies), the list query and junk cursors, get by id, mark-sent body rules, /health, /metrics and 404s.
- Quirks (also in the file header): schedule and send are unreachable for validation while delivery is disabled, since the guard answers 503 `delivery_disabled` for any valid token even with a bad id or body (recorded as a gap in the backlog); `bearer <token>` in lowercase is 401; mark-sent accepts a JSON `null` body; an Idempotency-Key of the wrong length is `VALIDATION_ERROR` with path `""`; a junk cursor is 400 before the database; text/plain is parsed as a string (400) while application/xml is 415.
- Result: PR #59 (https://github.com/NiksheyYadav/autoapply/pull/59)
- Needs owner: review. Also: PRs #55 and #57 were merged this run under the merge policy (Copilot out of quota; Codex completed with no findings on the current head; the run prompt allows treating Copilot quota as met, docs/16 itself has no such exception).

## 2026-12-29 UTC — A6 (referrals)
- Baseline: typecheck clean, lint clean, tests 2552 passed / 535 skipped (main `8a40362`)
- Did: schema-validation tests for `services/referrals` in `services/referrals/test/validation.test.ts` (181 tests), tests and docs only: no `src` change, no `packages/types` change, no new dependencies, no database. Covers 401 handling on the three user routes, the platform-admin check before body parsing on POST /v1/contacts, body field rules, the company contacts route (query parsed after the database lookup; its pagination validation is covered with a stubbed authorization lookup, after a Codex P2 review finding), GET /v1/referrals, /health, /metrics, 404s, the rate limiter scope, and the query validation and check order of both drain routes. Quirks are listed in the file header comment. After: typecheck clean, lint clean, tests 2733 passed / 535 skipped, `node scripts/bundle-backend.mjs` leaves `api/` unchanged.
- Result: PR #55 (https://github.com/NiksheyYadav/autoapply/pull/55)
- Merged: PR #55 (merged by the owner; autopilot merge step was blocked by auto mode). CI green and Codex completed with no findings on head `d739b1b`. Copilot could not review because of insufficient quota.
- Reviews: Codex P2 on the first head (contacts query validation was unreachable without a database) fixed in the same PR with a stubbed authorization lookup (+7 tests). Copilot's only review says it could not review because of insufficient quota; per the run rules that requirement counts as met once Codex has completed on the current head with no unresolved P0/P1.
- Needs owner: review

## 2026-12-29 UTC — A21
- Baseline: typecheck clean, lint clean, tests 2552 passed / 535 skipped (main `8a40362`)
- Did: report-only Content-Security-Policy for `apps/web` (`src/lib/csp.ts`, header added to the page rule in `next.config.ts`), no new dependencies, no `packages/types` change, enforced `frame-ancestors` header unchanged, no report endpoint. Tests in `apps/web/test/csp.test.ts`. Local production build, public pages only (Playwright, chromium): no violations on `/`, `/login`, `/privacy`, `/terms`, `/register`, `/forgot-password`; one `script-src` violation (blocked URI `eval`) each on `/contact` and `/early-access`. Dashboard not checked (needs a session).
- Result: PR #56 (https://github.com/NiksheyYadav/autoapply/pull/56)
- Merged: PR #56 (merge commit `cd70b09`). CI green on the head and Codex completed with no findings. Copilot could not review because of insufficient quota. docs/16 has no quota exception: it was the scheduled run prompt (Step 4) that allowed treating this as met. Owner decision: add that exception to docs/16 or require Copilot reviews in all cases. Browser check found `/contact` and `/early-access` each log one report-only `script-src` violation for `eval` (cause not traced); review those before enforcing.
- Needs owner: review, and decide on enforcing CSP later

## 2026-12-28 UTC — A10 (slice 5)
- Baseline: typecheck clean, lint clean, tests 2533 passed / 535 skipped (main `ee400d6`)
- Did: dashboard overhaul slice 5 in `apps/web` only, no new dependencies, no `packages/types` change. Settings page: h1 matches the other pages, each card is a labelled section with an h2, button labels and the delete-disabled rule come from pure helpers (all copy and behaviour unchanged). Dashboard error state shows "Reference: <digest>" when present and focuses the alert. Loading state is generic instead of mirroring the home page. Jobs empty state links to the resume page. New pure helpers with tests. After: typecheck clean, lint clean, tests 2552 passed / 535 skipped, web typecheck clean, web build passes with the CI env values. Reviewer agent re-ran all checks: PASS. Not verified: layout, focus on the alert and heading order in a browser (no browser, no DOM tests, no screenshots).
- Result: PR #53 (https://github.com/NiksheyYadav/autoapply/pull/53), merged 2026-12-28 (merge commit 9b6bd96). CI green on the final head; Codex review completed with no findings; Copilot was out of quota, so the quota rule applied (recorded in the PR).
- Needs owner: review; the DOM test library decision is still open

## 2026-12-28 UTC — A10 (slice 4)
- Baseline: typecheck clean, lint clean, tests 2510 passed / 535 skipped (main `b80395c`)
- Did: dashboard overhaul slice 4 in `apps/web` only, no new dependencies, no `packages/types` change. Job detail page: header card with a labelled facts list and a separate match card (reasons trimmed and de-duplicated, percent only because the repo defines no strength threshold), labelled sections for the role, resume, resume check and apply, and a matching loading skeleton. Message card: meta line, "To" line, bordered message text block, and actions driven by a pure model. New pure helpers with tests. After: typecheck clean, lint clean, tests 2533 passed / 535 skipped, web typecheck clean, web build passes with the CI env values. Not verified: layout, focus order and screen-reader output in a browser (no browser in the sandbox, no DOM tests, no screenshots).
- Result: PR #51 (https://github.com/NiksheyYadav/autoapply/pull/51), merged 2026-12-28 (merge commit f78bb44). CI green on the final head; Codex review completed with no findings; Copilot was out of quota, so the quota rule applied (recorded in the PR).
- Needs owner: review; the DOM test library decision is still open

## 2026-12-27 UTC — A10 (slice 3)
- Baseline: typecheck clean, lint clean, tests 2493 passed / 535 skipped (main `f8130f9`)
- Did: dashboard overhaul slice 3 in `apps/web` only, no new dependencies, no `packages/types` change. Home page has a "Top matches" section (best three of the matches already loaded, with loading, error and empty states and a "View all matches" link). Referrals and messages pages share the slice 1-2 header and show a live count; referral relevance and contact line come from a pure model; referral cards are a list. The resume page header wraps, and its empty state has a "Choose a file" step. Small text moved from `--color-ink-faint` to `--color-ink-soft`, and decorative icons got `aria-hidden`. New pure models with tests. After: typecheck clean, lint clean, tests 2510 passed / 535 skipped, web typecheck clean, web build passes with the CI env values. Reviewer agent re-ran all checks: PASS.
- Result: PR #49 (https://github.com/NiksheyYadav/autoapply/pull/49), merged 2026-12-27 (merge commit 19ac6e4). CI green on the final head; Codex review completed with no findings; Copilot was out of quota, so the quota rule applied (recorded in the PR).
- Needs owner: review. Not verified: browser layout, focus order, how the new section looks; the contrast change is a token swap only.

## 2026-12-26 UTC — A10 (slice 2)
- Baseline: typecheck clean, lint clean, tests 2359 passed / 535 skipped (main `46ca74a`)
- Did: dashboard overhaul slice 2 in `apps/web` only, no new dependencies. Job matches and applications pages share the home page header and show a result count (with "+" when more pages exist). The match card now comes from a pure model (work arrangement shown as "Remote", not the raw value; score ring has an accessible label; "+N" badge for hidden skills). Small text moved from `--color-ink-faint` to `--color-ink-soft` on those pages and three components. The mobile drawer locks page scroll and moves focus to the main content after a link is followed. The home page reserves space for the next-step card while it is being decided. New pure models with tests. After: typecheck clean, lint clean, tests 2392 passed / 535 skipped, web typecheck clean, web build passes with the CI env values. Not verified: drawer, scroll lock and the placeholder height in a browser (no DOM tests, no screenshots).
- Result: PR #47 (https://github.com/NiksheyYadav/autoapply/pull/47), merged 2026-12-26 (merge commit df6570a). Codex found one P2 (drawer scroll lock stayed on after the viewport widened past md); fixed in the same PR with a matchMedia effect, then Codex re-reviewed the head with no findings. Copilot was out of quota, so the quota rule applied. CI was green on the final head.
- Needs owner: review; the DOM test library decision from slice 1 is still open

## 2026-12-16 — A6 (applications)
- Baseline: typecheck clean, lint clean, tests 2171 passed / 535 skipped
- Did: added `services/applications/test/validation.test.ts` (101 tests, no DB): 401 for every bad-token case on all four public routes, 401 before 400 for invalid input, and exact status, `error.code` and `details[].path` for the create, events, get and list inputs. Tests only, no src or `packages/types` changes. Gaps recorded in the test header: `cursor` is checked for length only (a junk cursor is 400 later, in the repo layer), `scope` is parsed outside the query schema (path is empty), unknown query keys are ignored, the Bearer scheme is case-sensitive, and Idempotency-Key errors have an empty path. After: tests 2272 passed / 535 skipped; `bundle-backend` made no `api/` change.
- Result: PR #44 (https://github.com/NiksheyYadav/autoapply/pull/44). Matching (#43) is merged.
- Needs owner: review

## 2026-12-14 19:45 UTC — A6

- Baseline: typecheck clean, lint clean, tests 2171 passed / 535 skipped
- Did: added `services/matching/test/route-validation.test.ts` (98 tests) for the two drain routes (GET and POST, both paths): defaults, boundaries, invalid limit and budget_ms, auth before validation, 503 without CRON_SECRET, malformed JSON, plus /health, /metrics and 404 envelopes. Tests only, no src changes. Now typecheck clean, lint clean, 2269 passed / 535 skipped. Quirks recorded in the test header: an empty value (`limit=`) is rejected, not treated as absent; unknown query keys are ignored. Next service: applications.
- Result: PR #43 (https://github.com/NiksheyYadav/autoapply/pull/43)
- Needs owner: review/merge decision

## 2026-12-12 19:40 UTC — A11

- Baseline: not re-run, docs only (typecheck, lint and tests were not run; no code changed)
- Did: wrote `docs/19_product_research_plan.md` (what exists per flow with file evidence, gaps, UX direction, architecture, OWASP API Top 10 2023 read-through, EU AI Act note, prioritised backlog, owner questions). Updated `docs/17_backlog.md`: A11 done, A7 and A8 rewritten because the outbox and the Actions drain already exist, B1 marked done, B2 reduced, added A12 to A15, A17, A18, A20 to A24 and B4 to B10 (the planned A16 became B10 because contacts need a migration; A19 is A9), and a Tier C question list. Nothing in `services/`, `packages/`, `apps/` or `api/` changed. Nothing was run against code or live systems.
- Result: PR #40 (https://github.com/NiksheyYadav/autoapply/pull/40)
- Needs owner: review the plan once and answer the Tier C questions

## 2026-12-11 21:50 UTC — A10 (slice 1)

- Baseline: typecheck clean, lint clean, tests 2171 passed / 535 skipped (main `8e0518d`). The first `pnpm lint` was red only because a leftover git worktree sat under `.claude/worktrees/` and ESLint at the repo root linted its files. I removed that worktree (clean, already merged) and lint was clean. Keep worktrees outside the repo folder.
- Did: dashboard overhaul slice 1 in `apps/web` only (10 files, no new dependencies). New shell with skip link and sticky sidebar, labelled nav with the active page marked, an accessible mobile drawer, a topbar with the current section and account, and a new home page (next-step card, four stat cards, application pipeline, recent applications, empty, loading and error states). Reduced motion is respected. Counts come only from the four existing calls, with a "+" when more pages exist. Copy is checked against `docs/`. Planner, builder and reviewer ran as separate agents. The reviewer failed it twice (a "matches are on the way" promise that `docs/` does not support, then a Tab trap after the window widened). Both were fixed and the third review passed. After: typecheck clean, lint clean, tests 2261 passed / 535 skipped (90 new), web build passes with the CI env values.
- Result: PR (link added on open). Screenshots (mocked data) are on branch `autopilot/a10-s1-screens`; delete that branch after review.
- Needs owner: review the PR. Codex and Copilot had not run when this was written, so autopilot merges on a later run only if CI and both reviews are green. One decision: component tests for the drawer and the page need a DOM test library (a new dependency). Yes or no?

## 2026-11-26 19:44 UTC — A5

- Baseline: typecheck clean, lint clean, tests 1789 passed / 481 skipped
- Did: found that `services/connectors` has no OAuth (board-token providers only). Added `providers.test.ts` (provider list, plus a guard against OAuth code appearing) and `token-isolation.test.ts` (secret store isolation and public view leak checks, no DB). No src changes; gaps recorded in the test header and the backlog.
- Result: PR (link added on open)
- Needs owner: decide whether real OAuth connectors are wanted, since none exist

## 2026-11-25 19:44 UTC — A4

- Baseline: typecheck clean, lint clean, tests 1789 passed / 481 skipped
- Did: added `services/auth/test/me.test.ts` (18 tests: 401 cases for missing, malformed, invalid, expired, wrong-issuer, wrong-audience tokens; 503 when JWKS is down; 200 with mocked permissions lookup; no-org; 404 USER_NOT_FOUND). Tests only, no src changes. Now 1807 passed / 481 skipped. Gap noted: the Bearer scheme is matched case-sensitively (`bearer x` gets 401); RFC 7235 says schemes are case-insensitive. DB queries behind `/me` are mocked, so they stay Unverified.
- Result: PR (link added on open)
- Needs owner: review

## 2026-11-23 19:44 UTC — A3

- Baseline: typecheck clean, lint clean, tests 1765 passed / 481 skipped
- Did: added Project Atlas title and Open Graph metadata, robots.txt, sitemap.xml, llms.txt, and SoftwareApplication JSON-LD to `apps/web`, with 5 tests. Copy uses only facts from `docs/01`. After the change: typecheck and lint clean, tests 1770 passed / 481 skipped, web build passes. Reviewer re-ran the checks and curled the built routes locally.
- Result: PR from `autopilot/a3-seo-discoverability` (link added on open). A2 PR #20 was already open.
- Needs owner: review the PR; set `NEXT_PUBLIC_SITE_URL` in Vercel (otherwise URLs fall back to localhost). Separately, `StatsSection.tsx` has marketing claims not found in `docs/` (for example "100% of match scores ship with a reason"); worth a look.

## 2026-11-18 — A2

- Baseline: typecheck clean, lint clean, tests 1765 passed / 481 skipped
- Did: added `packages/messaging/test/memory-broker.test.ts` (19 tests: delivery, filtering, retries, dead letters, isolation, lifecycle, helpers). No src changes; behavior gaps recorded in the test header and the backlog.
- Result: PR (link added on open)
- Needs owner: review

## 2026-11-17 — A1

- Baseline: typecheck clean, lint clean, tests 1275 passed / 429 skipped
- Did: traced the 125 to 114 drop to four auth test files deleted in `23e159d` (password, tokens, OAuth, DB-gated flow), all for removed code, so nothing restored; explained 114 to 1275 by 92 new test files. Docs only. The 125 figure itself is Unverified (old tree not re-run).
- Result: PR (link added on open)
- Needs owner: nothing

## 2026-10-31 — setup

- Baseline: typecheck clean, lint clean, tests 114 passed / 51 skipped; `node scripts/bundle-backend.mjs` produced no diff, so the committed `api/` is current.
- Did: added `docs/16_autopilot.md`, `docs/17_backlog.md`, this log, and three role agents under `.claude/agents/`.
- Result: this pull request.
- Needs owner: review the backlog order and the Tier C list, then merge.
