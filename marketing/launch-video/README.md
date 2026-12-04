# Atlas beta launch video

A 52-second, 60 fps launch video with a score and sound design, built as code so it can be re-rendered whenever the product or the copy changes. Two cuts from one timeline:

| Cut | Size | For |
|-----|------|-----|
| 16:9 | 1920x1080 | LinkedIn, YouTube, X, Product Hunt |
| 9:16 | 1080x1920 | YouTube Shorts (under 60 s) |

```
python3 audio/build_audio.py                                   # the sound -> out/launch-audio.wav
node render.cjs --workers 4 --audio out/launch-audio.wav       # 16:9  -> out/atlas-beta-launch-16x9-60fps.mp4
node render.cjs --format 9x16 --workers 4 --audio out/launch-audio.wav   # Shorts -> out/atlas-beta-shorts-9x16-60fps.mp4
node render.cjs --stills 12,30,50                              # PNG stills to check the look (out/stills/<format>/)
node render.cjs --from 8 --to 17 --audio out/launch-audio.wav # preview one range, with its sound
```

Needs Node 18+, Playwright with Chromium (resolvable from here, e.g. `NODE_PATH=/usr/local/lib/node_modules_global`), `ffmpeg` on the PATH, and Python 3 with numpy for the sound. The fonts (DM Serif Display, Fragment Mono, Inter; all SIL OFL, licences in `fonts/`) are local files, so a render does not touch the network. A full 60 fps render takes about 6 minutes on 4 cores.

## How it works

`index.html` is the markup and the look (same tokens as `packages/ui`, the "Obsidian" theme). `timeline.js` is the story: every animation is a paused Web Animation and `renderAt(t)` seeks all of them, so any frame can be drawn exactly and a re-render is identical. `render.cjs` steps `t`, screenshots each frame and pipes the PNGs into ffmpeg (H.264 High, yuv420p, faststart, BT.709), then muxes the sound as AAC 256k without touching the video stream.

The vertical cut is the same timeline with a second layout: `index.html?v=1` adds a `v` class and the `.v` rules at the end of the stylesheet re-flow the scenes into a column. Shorts puts its own buttons and caption over the bottom ~20% and the right ~12% of the frame, so the story stays above y=1560 and left of x=960. If you change `.v .feat .vis { transform: scale(...) }`, change `Z` in `timeline.js` too (the cursor in the Apply scene is aimed using measured pixel positions).

| Time | Scene |
|------|-------|
| 0:00 | The problem: tabs and spreadsheets |
| 0:04 | Meet Atlas (the route draws in) |
| 0:09 | 01 Resume: upload, parsed skills, ATS readability |
| 0:16 | 02 Match: jobs scored with reasons and gaps |
| 0:25 | 03 Apply: resume check, apply on the employer's page, tracked steps |
| 0:34 | 04 Reach out: contact and an editable draft |
| 0:40 | How we play it: the honest limits |
| 0:45 | Call to action: request early access |

To change the copy, edit the text in `index.html`; to change timing, edit `timeline.js` (all times are absolute seconds; `DURATION` is the total).

## Sound

`audio/build_audio.py` makes the whole soundtrack in one step and is deterministic:

- **The score** is `audio/atlas-score.mp3`: an instrumental track generated with ElevenLabs Music (model `eleven_music_v2_5`, four takes, take 2 kept). It is 136 BPM in G# major and is silent for the first 5.27 s and then drops, which is the moment "Meet Atlas" lands on screen. The prompt was: *"Instrumental cinematic electronic anthem at 136 BPM for a big product launch teaser. It opens with about five seconds of sparse tension, a low sub pulse, ticking hi-hats and a rising white-noise sweep, then a powerful drop into a confident four-on-the-floor groove with a punchy kick, warm analog bass, bright plucked synth arpeggios and crisp claps. Energy builds steadily through the middle with layered pads and a climbing arpeggio, relaxes briefly into a lighter melodic passage around 34 seconds, then lifts into a triumphant final section with a soaring synth lead and wide strings, ending on one big hit with a clean ringing tail at about 50 seconds. Crisp modern production, premium, optimistic, forward-moving."* The model followed the tempo and the drop but not the quiet intro or the mid-song dip; the script fills the intro itself. Generating again gives a different track and costs credits, so the chosen file is kept in the repo. Check that your ElevenLabs plan allows commercial use before posting.
- **The sound design** is synthesized with numpy (no samples): a tension intro (sub drone, a pulse that speeds up into the drop, a riser, a tick per browser tab), an impact on the drop, a whoosh on every scene change, a pop or ping on each UI event (skill chips, checks, the click, route stops), key clicks while the draft types, a stamp on each of the three rules, and the closing hit. Every pitched sound is tuned to the score's key. Times in the script are absolute seconds from `timeline.js`; if the timeline changes, change them too.
- **The mix** is one fixed gain to -14 LUFS (what YouTube and LinkedIn normalise to) and a safety limiter, so the intro stays quieter than the drop. Fades are 40 ms in and 1.3 s out.

I checked the mix by measurement (loudness, true peak, spectrogram, the onset of the drop against the frame it lands on), not by ear. Listen to it once before you post.

## Claims policy (read before you edit the copy)

The video must only say what the beta does today (see `docs/16_launch_checklist.md`, section 0 and section 7):

- **Assisted apply only.** The user applies on the employer's own page and marks it submitted. Never say Atlas applies for you.
- **Atlas sends nothing.** Outreach is a draft to copy or open in a mail app.
- **No AI-written content.** Matching, advice and drafting are deterministic. Do not say "AI-powered", "generated by AI" or similar. (The score is AI-generated music; that is a statement about the soundtrack, not about the product, and the product claims above are unchanged.)
- **Sample data is labelled** ("Sample data" tag in the corner). The companies, people and numbers in the scenes are invented; keep them obviously fictional and never use a real company's name.
- **No invented numbers.** No user counts, jobs counts, success rates or testimonials unless they are real and sourced.
- **"Invite-only" only if sign-up is actually gated.** Until then the copy says early access / request access.

## Rendered files

`out/` is git-ignored (the MP4s are build outputs). Re-render rather than committing binaries. The score is the one binary that is committed, because it cannot be regenerated identically.
