# 16 — Autopilot

Rules for unattended Claude runs on this repository. A scheduled run starts with no memory of earlier runs, so everything it needs to know is in the repo: this file, `docs/17_backlog.md`, `docs/18_autopilot_log.md`, and `docs/15_progress_report.md`.

`CLAUDE.md` still applies. If this file and `CLAUDE.md` disagree, `CLAUDE.md` wins.

## Principle

Ship the smallest safe, verified change per run, as a pull request the owner can review in a few minutes. A run that ends with "blocked, here is why" is a good run. A run that ends with an unverified claim is a bad one.

## One run, in order

1. **Orient.** Read `CLAUDE.md`, this file, `docs/17_backlog.md`, `docs/18_autopilot_log.md`, and the "Known gaps" and "Next steps" sections of `docs/15_progress_report.md`. Run `pnpm install --frozen-lockfile`.
2. **Baseline.** On a clean `main`, run `pnpm typecheck`, `pnpm lint`, `pnpm test`. Record the passed and skipped counts. If anything is red, do no feature work: fix it only if the cause is clear and small, otherwise log it and stop.
3. **Open-PR gate.** List open pull requests with the REST API (`gh api repos/NiksheyYadav/autoapply/pulls`; GraphQL is blocked in these sessions). Count those whose head branch starts with `autopilot/`.
   - Four or more open: start no new item. Check each one's CI status and review comments, push fixes or conflict resolutions to that branch if needed, handle each PR under the merge policy below, and **push-notify the owner only about PRs that are ready but blocked on him** (list the numbers; say separately which PRs still have pending or failing CI or unresolved findings and what you did about them), log it, and stop. Never end a run silently with PRs waiting.
   - Fewer than four: continue. Base every new branch on the latest `main`. Never stack PRs on each other.
4. **Pick work.** Owner priority (set 2026-12-12): the dashboard overhaul (A10) comes first, then the first `todo` items in Tier A, then Tier B, skipping any that an open `autopilot/` branch already covers. A run may complete up to three related items, or one large slice, as separate PRs when they touch different areas. Bundle small items (for example several services of A6) instead of one per run. If an item cannot finish, finish a coherent, meaningful slice, set it to `in-progress`, and write what remains under it.
5. **Plan, build, review.** Use three separate subagents so the work never grades itself:
   - `AutopilotPlanner` returns a short plan: files, tests, acceptance check.
   - `AutopilotBuilder` implements it on branch `autopilot/<id>-<slug>`.
   - `AutopilotReviewer` has no write tools. It reads the diff, re-runs the checks itself, and answers PASS or FAIL with reasons. On FAIL the builder gets at most two fix rounds. After that, abandon the item, mark it `blocked` with the reason, and stop.
6. **Verify (all must hold).**
   - `pnpm typecheck` and `pnpm lint` are clean.
   - `pnpm test`: passed count is not lower than the baseline and skipped count is not higher, unless the item is explicitly about removing or unskipping tests.
   - If anything under `services/` or `packages/` changed, run `node scripts/bundle-backend.mjs` and commit the regenerated `api/`. Vercel reads functions from the git checkout, so a stale `api/` ships old code.
   - If `apps/web` or `apps/admin` changed, run that app's `typecheck` and `build` using the environment variables in `.github/workflows/ci.yml`.
7. **Ship.** Push the branch and open a pull request through the REST API. Update the item's status in `docs/17_backlog.md` and add an entry to `docs/18_autopilot_log.md` in the same pull request, so merging records the state. Merge only under the merge policy below.
8. **Report and notify.** Send the owner a summary of at most six lines, in simple language (plain English, short sentences, no jargon): what shipped, the pull request links, what is blocked, and anything that needs an owner decision. Whenever any PR is waiting for review or merge, or a decision is needed, **also call PushNotification** (the chat message alone does not reach his phone), with a first sentence that works as a banner and the exact action needed. Stay silent only when nothing shipped and nothing needs him. A PR the owner has reviewed is merged on his word in a live session; autopilot itself never merges. The later run of each day (after 05:00 IST) starts the message with "Daily report:" and covers every run since midnight IST, using `docs/18_autopilot_log.md` and the list of open `autopilot/` pull requests.

## Pull request body

- What changed and why, tied to a backlog id.
- Evidence: the commands run and their results.
- What is **not** verified. Use the labels from `docs/15_progress_report.md`: Verified (with date), Last verified, Unverified.

## Never

- Push to `main`, force-push, rewrite history, merge a pull request outside the merge policy, or delete a branch that does not start with `autopilot/`.
- Run a migration or any command against live Supabase, Vercel, or any production system. Do not deploy.
- Read, print, or commit secrets. Only `.env.example` may change, and only with placeholder values.
- Change an API contract (`packages/types`) unless the backlog item says to.
- Touch a Tier C item.
- Add a dependency unless the pull request explains why existing code or the standard library will not do. Keep the lockfile consistent.
- Write public-facing copy that states facts not found in `docs/`: no metrics, customers, certifications, or pricing.
- Claim something works without having run it.

## Budget

These runs draw on the owner's Claude usage limits, so they are deliberately small.

- **A run may use up to about one full five-hour usage window** (raised by the owner on 2026-12-12). A run cannot read the usage meter, so this is enforced by size: roughly 150 tool calls in total including the subagents' calls, and no more than three items or one large slice. If you reach that and are not done, stop at a clean point: commit only what is verified, mark the item `in-progress` with notes, and log it.
- The intended schedule is two runs a day, five hours apart so each gets its own window (the owner sets it on the scheduled task). The owner should check Settings > Usage after the first few runs and tell Claude to tighten or loosen the size cap.
- Stop at a clean point rather than leave half-verified work. Meaningful slices beat tiny ones.
- If a usage limit interrupts a run, nothing is lost: progress lives on the branch and in the log. The next run resumes from there.
- The owner sets the cadence by editing the scheduled task. The agent never changes its own schedule.

## Tiers

- **Tier A** — safe to implement and verify inside the sandbox.
- **Tier B** — may be prepared as a pull request, but cannot be fully verified here. It must be labelled Unverified and is not "done" until CI is green and the owner reviews it.
- **Tier C** — owner only. Never done by autopilot. Autopilot may write a docs-only options paper to support the decision, if a Tier A item asks for one.

## Merge policy (owner decision, 2026-12-12)

The owner checks in only a few times a week and uses Codex and Copilot as reviewers. Autopilot therefore reviews and merges its own `autopilot/` and `docs/` pull requests when **all** of these hold:

1. Every CI check on the current head is green, and the PR has no merge conflict.
2. The Codex and Copilot reviews have finished on the current head (status "Completed" or an approval). If either has not run yet, wait for the next run.
3. No unresolved red or P0/P1 finding. Yellow, P2, P3, nit and optional findings are fixed in the same PR if the fix is small and correct, otherwise noted in the PR and the log. A finding marked security stays open until the owner decides.
4. The PR does not touch a Tier C item, does not run or require a migration on a live system, does not change `packages/types` unless its backlog item says so, and does not add a dependency without the explanation the rules require.
5. Tier B items are never merged by autopilot; they stay Unverified until the owner reviews them.

Use the merge-commit method through `gh api -X PUT repos/NiksheyYadav/autoapply/pulls/<n>/merge -f merge_method=merge`. Dependabot and any non-autopilot PR are never merged by autopilot. After merging, record it in the log.

## Product direction and finish line (owner decision, 2026-12-12)

The goal is a complete, production-grade product, not a dashboard. After launch the owner expects occasional minor and major updates, not endless work, so autopilot has a finish line:

- First, research and write down (docs only, grounded in the repo and current sources) how to improve the product, design, architecture and system design, and turn the result into a prioritised backlog (A11). The owner reviews this once.
- Then build toward `docs/16_launch_checklist.md` in large, coherent slices. Prefer finishing a whole user-facing flow (sign in, profile, job discovery, matching, applications, referrals, outreach) over small tests.
- When every Tier A and Tier B item and the launch checklist are done, autopilot sets itself to maintenance mode: it notifies the owner that the build is complete, and from then on runs only to fix red CI, merge reviewed dependency updates the owner approved, or do items the owner adds. It does not invent work to spend tokens.
