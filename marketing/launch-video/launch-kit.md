# Atlas beta: launch kit

Copy for the video's four destinations (LinkedIn, YouTube, YouTube Shorts, Product Hunt), plus a one-week hype plan. Replace `{{EARLY_ACCESS_URL}}` with the live early-access link, and the `[bracketed]` lines with your own words. Everything here stays inside what the beta actually does (see the claims policy in `README.md`).

## Before you post (owner checklist)

1. The early-access link is live and works end to end (form, confirmation, position).
2. A Terms page exists and `/privacy` mentions the waitlist data (`docs/16_launch_checklist.md`, section 5 says registration should not go live without Terms). That is a legal call for you or counsel.
3. You can actually deliver what the copy promises: if it says "I'm letting people in gradually", send invites gradually.
4. Upload the MP4 natively to each platform (LinkedIn and YouTube both favour native video over links). Use the 16:9 file for LinkedIn, YouTube and Product Hunt, and the 9:16 file for Shorts only.
5. The video ends on "Link below". On LinkedIn and YouTube that is true (post text, first comment, description). For Shorts, check what YouTube currently lets people click: links in Shorts descriptions and comments have been restricted, so the reliable routes are the channel profile link and a "related video" link to the long-form upload. If the link will not be clickable on Shorts, change the line (`#s8link` in `index.html`) before you render the vertical cut.
6. Listen to the sound once. It was checked by measurement, not by ear (see `README.md`).

## LinkedIn (founder post)

Hook (this is what shows before "see more"):

> Job hunting shouldn't mean 200 open tabs and a spreadsheet nobody updates.

Body:

> I'm opening early access to Atlas, a beta that puts your whole job search on one route.
>
> → Upload your resume. It's read into skills, experience and an ATS-readability check.
> → Every job is scored with a reason: which skills match, which are gaps.
> → You apply on the employer's own page. Atlas keeps the record, so nothing gets lost or doubled up.
> → Find a contact and get a draft you can edit. You press send. Atlas never sends for you.
>
> What it deliberately doesn't do: no bots filling in forms, no emails in your name, and you can export or delete your data anytime.
>
> It's a beta, so it will be rough in places, and I want your honest feedback.
>
> Request early access → {{EARLY_ACCESS_URL}}
>
> [1–2 lines in your own voice: why you built this]
>
> #jobsearch #careers #students #startups #buildinpublic

Post the link in the first comment as well if you want to keep the post itself link-free (LinkedIn tends to show link posts to fewer people).

## YouTube

**Title (under 70 characters):** `Atlas (beta): your whole job search on one route | Early access`

**Description:**

> Atlas is a beta that puts your job search on one route: upload your resume, see every job scored with a reason, apply on the employer's own page while Atlas keeps the record, and get a draft you can edit and send yourself.
>
> No bots filling in forms. No emails sent in your name. Export or delete your data anytime.
>
> Request early access: {{EARLY_ACCESS_URL}}
>
> 0:00 The problem and Atlas
> 0:09 Resume: skills and ATS readability
> 0:16 Match: jobs scored with reasons
> 0:25 Apply: you apply, Atlas keeps score
> 0:34 Reach out: drafts you send yourself
> 0:40 How we play it, and early access
>
> All people, companies and numbers shown in the video are sample data.

(YouTube chapters need the first one at 0:00 and each at least 10 seconds long, which is why the last two scenes share a chapter.)

**Pinned comment:** `What would make this useful to you in your job search? I read every reply.`

## YouTube Shorts (9:16 cut)

Under 60 seconds, so it counts as a Short. The first three seconds are the problem ("200 tabs open"), which is the hook; sound starts quiet and drops at 5 seconds, so say it with sound on in the caption.

**Title (under 100 characters):** `Your whole job search on one route (Atlas beta) #Shorts`

**Description:**

> Atlas is a beta that puts your job search on one route: resume, scored matches with reasons, applications you make on the employer's own page, and drafts you edit and send yourself. No bots filling in forms. No emails sent in your name.
>
> Request early access: {{EARLY_ACCESS_URL}}
>
> All people, companies and numbers shown are sample data.
>
> #Shorts #jobsearch #careers #students

**Pinned comment:** `Which part of job hunting is the worst for you: tracking, tailoring, or reaching out?`

The full 16:9 video is the one to link from the Short ("related video") so people who want more land on the version with chapters.

## Product Hunt

- **Name:** Atlas
- **Tagline (60 characters max):** `Your job search, on one route`
- **Description (260 characters max):** `Atlas reads your resume, scores every job with a reason (matching skills and gaps), tracks each application you make on the employer's own page, and drafts outreach you can edit and send yourself. Beta, early access.`
- **Topics:** Productivity, Careers, Education
- **Gallery:** the 16:9 MP4 (or the YouTube link) first, then stills from scenes 3 to 6 (`node render.cjs --stills 14.8,23,32.5,39.8`).
- **Maker's first comment:**

> Hi Product Hunt, I'm [name]. [Why you built Atlas, in your words.]
>
> What's in the beta today: resume parsing with an ATS-readability check, job matches scored with the reasons behind each score, application tracking (you apply on the employer's page and mark it submitted), and outreach drafts you copy or open in your mail app.
>
> What it deliberately isn't: it doesn't apply for you and it doesn't send anything on your behalf. It's early, so some edges are rough.
>
> I'd love your feedback: what would you want it to do next?

Product Hunt discourages asking for upvotes, so ask for feedback instead. Launch just after 12:01am Pacific, on a Tuesday to Thursday.

## One-week hype plan (honest version)

| When | What |
|------|------|
| 7 days before | "What I'm building" post with real screenshots from the app, and the early-access link. Say why you care. |
| 5 days before | Post about the rules: why Atlas will not auto-apply or send email for you. It's your sharpest difference, and it's true. |
| 3 days before | Behind the scenes: show how a score and its reasons are produced. People trust what they can see. |
| 1 day before | Countdown post and the video. DM 20 to 30 people personally (classmates, placement-cell contacts, friends job hunting) and ask them to try it, not just to like it. |
| Launch day | Post the video on LinkedIn and YouTube, launch on Product Hunt, answer every comment within the hour. |
| Days 1 to 3 | Send the first invites, ask each person one question ("what stopped you?"), publish what you learn. Quote people only with their permission. |

**Making the line feel real (and keeping it real):** give each person a position and a share link so friends move them up (this is what the waitlist feature does), let people in in batches you actually control, and say the batch size only if it's true. Scarcity that isn't real is the fastest way to lose trust.

**Where this audience is:** college placement cells and student groups, LinkedIn communities for students and early-career engineers, Product Hunt, X, Indie Hackers, and a "Show HN" once the beta is stable. Read each community's self-promotion rules first.

## Never say

- That Atlas applies for people, or "auto-applies".
- That Atlas sends emails or messages.
- "AI-powered", "AI-written" or "AI resume" anything (there is no LLM in the beta). The music is AI-generated; if a platform asks, say so, and do not let that blur into a claim about the product.
- User counts, job counts, success rates or testimonials unless they're real and you can show where they came from.
- "Invite-only" or "limited spots" unless sign-up is actually gated and the limit is real.
