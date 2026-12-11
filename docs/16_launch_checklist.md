# 16. Launch Checklist (owner actions)

Everything in this file is something only the project owner can do (it needs
an account, a secret, a legal decision or a dashboard click), or a manual check
after a deploy. Code-side work is tracked in `docs/15_progress.md`.

Target: **2026-11-17**, individuals plus one university pilot.

## 0. Product decisions already taken (and what they mean)

| Decision | Consequence in the product |
|----------|---------------------------|
| **Assisted apply is the launch model (confirmed by the owner, 2026-10-29).** Greenhouse's application endpoint needs the *employer's* Job Board API key, and Lever's apply API needs a key that a Super Admin of the *employer's* account generates. A candidate-side platform has neither, and driving employers' public forms with a browser bot breaks their terms and trips CAPTCHAs. | `POST /v1/applications` accepts `mode: "manual"` only; `mode: "auto"` answers 400 unless `APPLICATIONS_AUTO_MODE_ENABLED=true` (leave it unset). The UI opens the employer's page and lets the user mark the application as submitted. Automatic submission stays switched off: it needs (a) an ATS API key supplied by the employer or a partner, held in the connectors service with per-tenant token isolation, and (b) a submission worker that consumes `queued` applications. Neither exists, so enabling the flag today would only park applications in `queued`. |
| **No fake email sending.** There is no email provider, so Atlas must not say a message was sent. | Outreach is drafts only (copy, open in the user's mail app, "I sent this"). `OUTREACH_DELIVERY_ENABLED` stays unset. Real delivery needs a provider, a sending domain (SPF/DKIM/DMARC), unsubscribe and consent rules: a separate decision. |
| **Job catalog comes from public employer job boards.** The jobs service reads the public Greenhouse, Lever and Ashby board endpoints that employers publish for embedding, on a schedule. | The catalog is only as good as the boards you add (section 4). Candidates are always sent to the employer's own page to apply. |
| **The early-access list is a waitlist, not a gate** (section 8). It records addresses and shows a place in line; `/register` stays open. Real invite-only sign-up exists only if you also apply `invite-gate.sql` and switch on a Supabase hook. | Until you do, no page may say "invite-only". The list sends no email: you invite people from your own mailbox and mark them invited when you do. |
| **Organizations are created by operators**, never from signup metadata (that was a privilege-escalation hole). | A university pilot org is created with SQL by you (section 4). Platform-wide actions (job ingestion, contacts, cross-tenant metrics) require your user id in `PLATFORM_ADMIN_USER_IDS`. |

## 1. Supabase

The project `atlas` was **paused** when last checked. A paused free-tier project
serves nothing and auth calls fail.

1. Restore the project (Dashboard -> project -> Restore). For a launch consider the
   Pro plan: free projects pause after a week of inactivity, and Pro adds daily
   backups and removes the tight auth-email limits.
2. Apply the database, **in this order**, against the production database:
   1. `DATABASE_URL=<production url> pnpm db:migrate` (Drizzle migrations; creates
      tables including the event outbox).
   2. `packages/db/supabase/auth-hooks.sql` in the SQL editor. **Re-apply it even if you
      applied an older copy**: `handle_new_user` no longer creates organizations or
      owners from signup metadata. The file is safe to re-run.
   3. `packages/db/supabase/rls.sql` in the SQL editor. It enables Row Level Security on
      every public table and removes `anon`/`authenticated` access, so the public
      publishable key cannot read resumes, messages or contacts through the Data API.
      Services are unaffected (they connect with a privileged role). Safe to re-run.
3. Use the **pooled** connection string (Supavisor, transaction mode, port 6543) as
   `DATABASE_URL` for the Vercel functions. The database client disables prepared
   statements, so this is supported.
4. Auth settings (Dashboard -> Authentication):
   - **Hooks**: enable the *Custom access token* hook and point it at
     `public.custom_access_token_hook` (this puts the organization and role into tokens).
   - **Email**: keep *Confirm email* on (the web app handles the "check your inbox"
     state). Configure **custom SMTP**; the built-in sender is limited to a handful of
     emails per hour and is not for production.
   - **URL configuration**: Site URL = the web app origin; add
     `<web origin>/auth/callback` (and `/reset-password` if you use it as a redirect) to
     the redirect allow-list. Password-reset and confirmation links return through
     `/auth/callback`.
   - OAuth providers (Google / Microsoft / GitHub) only if you want them at launch; each
     needs its own client id and secret and the callback
     `https://<project-ref>.supabase.co/auth/v1/callback`.
5. Storage: create a **private** bucket (default name `resumes`).
6. Keep the *secret* API key (`sb_secret_...`, or the legacy `service_role` key) out of the
   repo and out of any `NEXT_PUBLIC_*` variable. It is used only by the profile service
   for storage (section 2).

## 2. Vercel

The repository supports **either** layout, and the code works with both:

- **One project** using the root `vercel.json` (committed `api/<service>/index.js`
  bundles plus public-path rewrites), or
- **One project per service** (the PR checks currently show seven `atlas-*` projects, each
  with Root Directory `services/<service>`).

Pick one and delete the other. Mixed deployments double the preview builds and make the
URLs ambiguous. The Vercel connector in this working session cannot see those projects
(it is authorized for a different scope), so I could not confirm which is live.

**Both layouts are connected at the same time.** The PR's deployment statuses list twelve
Vercel projects: `atlas-backend` (the single-project layout), `atlas-web` and `atlas-admin`,
and nine per-service projects (`atlas-auth`, `-profile`, `-jobs`, `-matching`,
`-applications`, `-referrals`, `-outreach`, `-learning`, `-analytics`). Every one of them
builds on every push, so the backend is built ten times over. Keep `atlas-backend`, `atlas-web`
and `atlas-admin`; disconnect the nine per-service projects.

**Why this is urgent:** on the free plan Vercel allows 100 deployments per day for the whole
team, and every push builds every connected project. Twelve projects means a single push is
twelve deployments, so about eight pushes use the day's allowance. During this work the PR already hit the limit:
the bot reported `Deployment rate limited ... api-deployments-free-per-day (more than 100)`
on `atlas-applications`, with "retry in 24 hours". Keeping only the three projects makes a push three deployments, and a paid plan raises the cap. Do this before
launch week, when you will be deploying often, and check Vercel's current terms for the
Hobby plan, which is meant for personal, non-commercial use, against a launch with a
university customer.

Environment variables (set per project; never commit values):

| Variable | Where | Notes |
|----------|-------|-------|
| `DATABASE_URL` | every backend service | pooled (port 6543) connection string |
| `SUPABASE_URL` | every backend service | `https://<ref>.supabase.co` |
| `CORS_ORIGINS` | every backend service | the web (and admin) origins, comma separated; never `*` in production |
| `CRON_SECRET` | matching, referrals, learning, analytics, **jobs** (job-board ingestion) | 16+ random characters; the same value goes in the GitHub secret below. Without it on `jobs`, scheduled ingestion answers 503 and the catalog never fills |
| `JOB_SOURCE_CONTACT` | jobs, optional | an email or URL appended to the job-board reader's `User-Agent`, so a board operator can reach you |
| `MESSAGING_DRIVER` | optional | defaults to `postgres` on Vercel; do not set `memory` |
| `PLATFORM_ADMIN_USER_IDS` | jobs, referrals, learning | comma-separated `auth.users` ids (yours). Empty means nobody |
| `STORAGE_DRIVER=supabase`, `SUPABASE_SECRET_KEY`, `SUPABASE_STORAGE_BUCKET` | profile **and auth** (account deletion removes the user's resume files) | without these, uploads fall back to ephemeral temp storage and the service logs a warning; deleting an account would then leave its files behind |
| `APPLICATIONS_AUTO_MODE_ENABLED` | applications | leave **unset** |
| `OUTREACH_DELIVERY_ENABLED` | outreach | leave **unset** |
| `NEXT_PUBLIC_EARLY_ACCESS_MODE` | web | optional; `waitlist` points the landing buttons at `/early-access`, anything else (or unset) leaves the landing page as it was. Read at **build** time, so changing it needs a redeploy of the web project (section 8) |
| `EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX`, `EARLY_ACCESS_LOOKUP_RATE_LIMIT_MAX`, `EARLY_ACCESS_RATE_LIMIT_WINDOW` | auth, optional | per-address limits on the two public waitlist routes (defaults 30 and 120 per hour). Raise them if a campus or office shares one address |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_SITE_URL` | web, admin | publishable key only. The admin (university staff) console needs the same three plus `NEXT_PUBLIC_API_BASE_URL`, and its origin must be in `CORS_ORIGINS` |
| `NEXT_PUBLIC_API_BASE_URL` (single project) **or** `NEXT_PUBLIC_<SERVICE>_SERVICE_URL` (per service) | web, admin | |

Vercel Hobby cannot run sub-daily cron jobs and `vercel.json` deliberately has no `crons`
(adding them would fail the deployment). Event draining is scheduled from GitHub
Actions instead (section 3).

## 3. GitHub (Settings -> Secrets and variables -> Actions)

| Name | Type | Value |
|------|------|-------|
| `CRON_SECRET` | secret | the same value as on Vercel |
| `ATLAS_API_BASE_URL` | variable | single-project origin, no trailing slash |
| `ATLAS_MATCHING_URL`, `ATLAS_REFERRALS_URL`, `ATLAS_LEARNING_URL`, `ATLAS_ANALYTICS_URL` | variables | per-service origins (instead of `ATLAS_API_BASE_URL`) |
| `ATLAS_JOBS_URL` | variable | the jobs service's own origin, only if it is a separate project (job-board ingestion falls back to `ATLAS_API_BASE_URL`) |

`.github/workflows/drain-events.yml` runs every five minutes and `.github/workflows/ingest-jobs.yml`
reads the job boards every hour; both do nothing until these exist (the ingest workflow also
has a manual *Run workflow* button that takes an optional `source_id`, for trying one board). Without draining, events are queued but never delivered: no job scores, no
recommendations, no analytics. GitHub only runs `schedule` on the default branch, so
**merge to the default branch** for it to start, and it disables schedules after 60 days
without repository activity.

## 4. First data

1. Sign up through the web app, then copy your user id (`select id, email from auth.users;`)
   and set it as `PLATFORM_ADMIN_USER_IDS` on jobs, referrals and learning.
2. Create the pilot organization and its staff (SQL editor; `type` must be `university`,
   staff roles `admin` or `owner`):

   ```sql
   with org as (
     insert into public.organizations (name, type, slug)
     values ('Example University Career Services', 'university', 'example-university')
     returning organization_id
   )
   insert into public.organization_members (organization_id, user_id, role)
   select org.organization_id, u.user_id, 'owner'
   from org, public.users u
   where u.email = 'placement.officer@example.edu';
   ```

   The roster is **linked, not pre-created**: the `students` table needs a platform account,
   so the CSV import attaches each row to the account that has the same email
   (case-insensitive) and only *counts* rows that have no account yet
   (`noPlatformAccount` in the import result). The flow is therefore: students register
   with their institutional email first, then staff import the CSV, and staff re-import
   later to pick up students who registered afterwards (re-imports are idempotent).
   There is no invitation email; the university has to tell its students to sign up.
3. Job catalog. Add the employer boards to read, as a platform admin, with
   `POST /v1/jobs/sources` (`{"provider":"greenhouse","board_token":"figma","company_name":"Figma"}`;
   providers are `greenhouse`, `lever`, `ashby`) or by editing and running
   `packages/db/seed/job-sources.example.sql`. Trim the example first: the larger boards list
   several hundred postings each and the first fill of a big board can take more than one hourly
   run (it resumes). Then press *Run workflow* on **Ingest job sources** (or wait up to an hour)
   and check `GET /v1/jobs/sources` for each board's last status. Postings a board stops
   listing are deactivated and stop being recommended. `POST /v1/jobs/ingest` still works for
   one-off manual postings.

## 5. Legal and policy (owner / counsel, not code)

- Terms of Service: there is no Terms page. Registration should not go live without one.
- Privacy policy: `/privacy` exists as a static page; have it reviewed against what the
  product actually stores (resume text, parsed profile, application history, and for the
  university pilot the roster and funnel data staff can see).
- University pilot: a data-sharing agreement with the institution, a lawful basis for the
  roster import, and a decision on who is controller and who is processor. Student records
  are regulated in many jurisdictions (for example FERPA in the US, GDPR in the EU/UK).
- Account data: users can download everything held about them and delete their account
  (`/dashboard/settings`). Make sure the privacy policy says so, and confirm backup and log
  retention against what it promises.
- Early-access list: it stores an email address, one answer (what the person is), the code of whoever referred them, the time they ticked the consent box and their status. `/privacy` does not mention it yet; add it, and say how long you keep it and that people can ask you to delete their entry, **before** you switch on waitlist mode (section 8). Atlas does not edit legal text for you.
- Outreach: if email delivery is ever added, consent, unsubscribe and anti-spam rules apply.
- Job data: ingestion uses the public board endpoints employers publish for embedding.
  Keep the attribution/apply-link behaviour (candidates are always sent to the employer's
  own page) and review each provider's terms before adding sources.

## 6. Verify after every deploy

```bash
ATLAS_API_BASE_URL=https://api.example.com \
ATLAS_WEB_URL=https://app.example.com \
CRON_SECRET=...           \
node scripts/smoke.mjs
```

It checks, without credentials and without writing anything: every backend function boots
and answers `401` from the service itself, the drain endpoints are protected (and run when
`CRON_SECRET` is supplied), the job-board ingest route is protected (probed without credentials
only, since a real call fetches third-party sites), the web pages render, and CORS allows the web origin. Per-service
layouts set `ATLAS_<SERVICE>_URL` instead. A `WARN` on a drain probe means `CRON_SECRET` is
not set on that service.

Then walk the product once by hand:

1. Register -> confirm email -> sign in. Request a password reset and complete it.
2. Upload a resume (PDF and DOCX) -> it reaches `parsed` with an ATS score.
3. A platform admin adds a job-board source (or ingests postings) and runs **Ingest job
   sources** -> within a few drain cycles the job matches page lists scored jobs, each with its
   employer, for that resume.
4. Open a job -> check the resume against it -> start an application -> open the employer
   page -> mark it submitted -> it appears on the applications page with the job title.
5. Outreach: open Messages, copy a draft, press *I sent this*; nothing is sent by Atlas.
6. Your data (`/dashboard/settings`): download the export; delete a throwaway account and check
   that signing in with it fails and its resume files are gone from the bucket.
7. University pilot: a student registers, staff imports a roster CSV containing that
   student's email (the import result shows it linked rather than `noPlatformAccount`), the
   funnel moves as the student applies, and the CSV export downloads. A signed-in user who is
   not a member of the organization gets 404.

## 7. Known risks to carry into launch week

- **Deployment quota**: see section 2. A burst of pushes can leave production undeployable
  for up to 24 hours on the free plan.
- **Rate limits are per function instance** (in-memory), so the effective ceiling scales with
  warm instances; there is no shared store yet.
- **Drain latency**: events are delivered at most every five minutes, so matches appear
  minutes after a resume upload, not instantly.
- **Account deletion is untested against real Supabase.** It runs `delete from auth.users` in
  one transaction through `DATABASE_URL`: the role needs DELETE on `auth.users`, and
  `storage.objects.owner` may block removing a user who owns files. Try it on a staging project
  before launch (see `docs/09_security_model.md`). Access tokens already issued stay valid until
  they expire, and there is no step-up re-authentication before deleting yet.
- **University staff can move students' applications.** Staff with the `admin`/`owner` role in the
  organization a student's application is filed under can append status events to it. Decide
  whether that is what the pilot agreement says.
- **Job data quality.** Boards change; a board that closes every role keeps its stale postings,
  description-only edits are not refreshed, and the Lever EU endpoint is not read.
- **No LLM is wired anywhere.** Matching, resume advice and drafting are deterministic
  heuristics; copy must not promise AI-written content.
- **Support and incident response**: no error-tracking vendor is configured; failures are in
  Vercel function logs only.

## 8. Early-access waitlist (optional; nothing here is live until you do it)

**What exists in the code.** A public page `/early-access` (an email, one answer, a consent box), two public routes on the auth
service (`POST /v1/auth/early-access`, `GET /v1/auth/early-access/{code}`; see `docs/04_api_design.md`), and the table
`early_access_signups`. A person who joins sees "You are #N of M" and a link that moves them up one day in line per friend who joins with it,
at most 10 days. The page says plainly that no email has been sent.

**What is not applied anywhere.** Migration `0005_add_early_access_signups`, the `rls.sql` re-run, the web flag and the optional invite gate are
all unapplied. Merging the pull request deploys the code only: the landing page does not change, nothing links to the new page, and the new routes
cannot work until the table exists (step 1).

### Go live, in this order

1. `DATABASE_URL=<production url> pnpm db:migrate`. Migration 0005 only adds the table and its indexes; it changes nothing that exists.
2. **Re-run `packages/db/supabase/rls.sql`** in the SQL editor. Without it the new table is readable with the public key. Check:
   ```sql
   select relrowsecurity from pg_class where oid = 'public.early_access_signups'::regclass;              -- true
   select has_table_privilege('anon', 'public.early_access_signups', 'select');                          -- false
   select has_table_privilege('authenticated', 'public.early_access_signups', 'select');                -- false
   ```
3. Deploy the backend (it carries the routes) and check, using your API origin:
   ```bash
   curl -s -o /dev/null -w '%{http_code}\n' -X POST "$API/v1/auth/early-access" -H 'content-type: application/json' -d '{}'   # 400
   curl -s -o /dev/null -w '%{http_code}\n' "$API/v1/auth/early-access/AAAAAAAA"                                              # 404
   ```
   The first only proves the route exists (it rejects the empty body before touching the database). A `500` on the second means step 1 did not run
   against that database.
4. Update `/privacy` (section 5), then set `NEXT_PUBLIC_EARLY_ACCESS_MODE=waitlist` on the **web** project and redeploy it. To go back,
   remove the variable and redeploy. `/register` and `/login` work in both modes, so existing users and anyone with the link can still sign up.
5. Join the list yourself through the page, with a throwaway address, and check the position and that reloading the page shows the same place. (There is no share link while referral credit is off.)

### Your own domain, and an email to you for each sign-up (optional)

The code needs no change for either: both are settings.

**Domain.** Put the page on a *subdomain* of a domain you own (for example `atlas.example.com`). Do not point the root of a domain that already
serves something at Vercel: that replaces whatever it serves today. Check what the root serves first.
1. Vercel, **web** project, Settings, Domains: add the subdomain. At your DNS provider add the record Vercel shows (normally a `CNAME`). It does
   not touch mail records, so sending from the same domain keeps working.
2. On the **web** project set `NEXT_PUBLIC_SITE_URL=https://atlas.example.com` (canonical URLs, sitemap, robots and share previews read it at
   build time), and redeploy web.
3. The sign-up form calls the API from the browser. If you have restricted `CORS_ORIGINS` on the backend project (the one that answers
   `/v1/auth/*`, see "Which project" below), add the new site origin to it (comma-separated, no trailing slash) and redeploy it; otherwise the page
   loads but joining fails and the browser console says CORS. (When this was written the production API allowed any origin, so nothing is needed
   until you restrict it, which is worth doing.)
4. Open the new address, join with a throwaway address, reload and check the place is unchanged.

**Which project.** The sign-up routes run inside whichever Vercel project the web app's `NEXT_PUBLIC_API_BASE_URL` points at (the consolidated
backend, `atlas-backend` at the time of writing), not in a separate per-service project such as `atlas-auth`. Ask the right one: it is the project
where `POST <origin>/v1/auth/early-access` with `{}` answers `400`. Environment variables are per project, so set the ones below on that project.

**An email to you for each sign-up.** In that backend project's environment (Vercel, not a committed file) set:
- `RESEND_API_KEY`: a Resend key that can send. A secret; create it in Resend, paste it into the host, nowhere else.
- `EARLY_ACCESS_NOTIFY_FROM`: an address on a domain verified in Resend, e.g. `Atlas <hello@example.com>`.
- `EARLY_ACCESS_NOTIFY_TO`: your inbox. Resend does not need a mailbox on the sending domain; replies go wherever you have set them up to go.
- Optional `EARLY_ACCESS_NOTIFY_DAILY_CAP` (default 40 per UTC day; `0` turns only the sign-up emails off) and `EARLY_ACCESS_NOTIFY_TIMEOUT_MS` (default 2500).
- The same three settings also switch on the contact form (below). Optional there: `CONTACT_DAILY_CAP` (default 20 per UTC day per function instance; `0` switches
  the form off), `CONTACT_RATE_LIMIT_MAX` (default 5) and `CONTACT_RATE_LIMIT_WINDOW` (default `1 hour`) per visitor address.

Then redeploy that project (an environment change needs a new deployment). What to expect:
- One plain-text email per **new** address with its email, role, place in line and time. Joining twice, or a bot that fills the hidden field, sends
  nothing. The subject has no address in it. Atlas never emails the person who joined.
- **The cap matters.** Resend's free plan allows 100 emails a day, sent *and received* together, and does not queue or retry past that. Without a
  cap a launch-day spike could use the day's allowance, including the mail you send yourself from the same account. After the cap you get one
  "daily email limit reached" email, and later sign-ups that day are still saved, just not emailed; the list in the database is always complete
  (query in "Inviting people" below). On a paid Resend plan raise the cap.
- A failed email never fails or blocks a sign-up (it waits at most the timeout). The backend's runtime log shows `owner email was not
  accepted` with a `kind` (`signup` or `contact`) and a `status`: `401` wrong key, `403` sender domain not verified, `422` sender or recipient not accepted, `429` quota. A
  half-set group, or an address that is not an email, turns the emails off and logs one start-up warning naming the setting (never its value).
- Check it end to end: join with a throwaway address and see the email arrive. `/privacy` already says that notification emails are sent through
  Resend; keep that sentence true or take it out.

**The contact form (`/contact`).** A visitor writes a name (optional), their email and a message; it arrives in your inbox as `Atlas contact: <name>`
with the visitor as the reply-to, so **Reply in your mail app answers them directly**. Things to know:
- It needs the same three settings. Without them the form answers `503` and the page tells the visitor it could not send and to use the address on
  `/privacy` instead; it never pretends a message was sent.
- Messages are **not stored anywhere** (no table). If an email fails, that message is gone: the visitor sees the error and still has their text.
- The sending address (for example `hello@your-domain`) is only a sender. If it has no mailbox, do not publish it as somewhere to write to; the page
  does not. The address on `/privacy` is the one visitors are told to use as a fallback.
- The caps are in memory per function instance (there is no table to count in), so they bound the day's sending, not exactly. On the free Resend plan
  (100 emails a day, sent and received together) keep `EARLY_ACCESS_NOTIFY_DAILY_CAP + CONTACT_DAILY_CAP` well under 100, or expect to be told
  "limit reached" on a busy day.
- The address a visitor types is not verified, and the email says so. Treat links and requests in a message the way you would from any stranger.
- `/privacy` says contact messages go to your inbox through Resend and are not kept on the site; keep that true, or change the page.

### Inviting people (Atlas does not email the people who join)

Atlas sends nothing to them. You write to the people you invite from your own mailbox, and you mark them invited **at the moment you send**: the
page tells an invited person to watch their inbox, so marking someone invited without writing to them makes it untrue.

The line in the order the page shows it, next 50. At launch the line is strictly by sign-up time (`REFERRAL_CREDIT_ENABLED` in
`packages/types/src/early-access.ts` is `false`, so referrals earn no days), which keeps this query simple:
```sql
with line as (
  select s.signup_id, s.email, s.interest, s.created_at
    from public.early_access_signups s
   where s.status = 'waiting'
   order by s.created_at, s.signup_id
   limit 50
)
select * from line;            -- look first; then to invite exactly these:
-- update public.early_access_signups e set status = 'invited', invited_at = now()
--   from line where e.signup_id = line.signup_id returning e.email;
```
(To run the `update`, put it after the `with` list in place of the final `select`.) Addresses are not verified, so anyone can add an address someone else owns; look at `interest` and the address before you write to it.
If you later turn referral credit on, the order query must include it again (see `findStanding` in `services/auth/src/repo/early-access.ts`).
When the person creates an account, their row turns `joined` and they leave the line, if you applied `invite-gate.sql`
(below); otherwise mark them yourself.

### Optional: make it really invite-only

Only if you decide that people who were not invited must not be able to create an account.
1. Apply `packages/db/supabase/invite-gate.sql` in the SQL editor (safe to re-run). On its own it changes nothing about sign-up: it adds the
   trigger that marks people `joined` and defines the hook function.
2. Make sure everyone who must still be able to register is on the list with status `invited` or `joined`: you, other staff and any
   university pilot students. Ask them to join at `/early-access` first. Existing accounts are unaffected; the hook only runs for new ones.
3. Dashboard -> Authentication -> Hooks -> **Before User Created** -> Postgres function -> `public.early_access_before_user_created`.
   This applies to every way of creating an account (email, Google, Microsoft, GitHub).
4. Check with an address that is not on the list: sign-up must fail with the message "Atlas is in early access, and new accounts need an
   invitation." An `invited` address must sign up normally. To turn the gate off, clear the hook in the same screen.

The rejection text says "we will email you when a spot opens": that is a promise **you** keep by hand. Edit the message in the SQL file if you
would rather not make it. After step 3, and only then, the product is invite-only.

### The data, and what it asks of you

- One row per address: `email`, `interest`, `referral_code`, `referred_by_code`, `status`, `consented_at`, `created_at`, `invited_at`.
  No IP address, browser details or tracking is stored; request bodies are not logged.
- No self-service delete: the share link is public, so a delete link on the same page could not tell the owner of an address from someone
  holding their link. Delete on request, after checking who is asking:
  `delete from public.early_access_signups where email = lower('person@example.com');`
  People they referred keep their place (their `referred_by_code` becomes empty); the referrer's count drops by the deleted person.
- Decide how long you keep the list after launch, tell people in `/privacy`, and delete what you no longer need.
- The two routes are limited per address, in memory per function instance (section 7). A shared campus or office address can hit the sign-up
  limit of 30 per hour; raise `EARLY_ACCESS_SIGNUP_RATE_LIMIT_MAX` if you launch to one.
