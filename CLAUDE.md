# MidSentence

Interview practice with a spoken interviewer. Written **MidSentence** wherever a person reads it; code, package and
folder names stay `midsentence`. Personal, non-commercial app.

Two copies of the product share one frontend:

- **Hosted site** https://midsentence.joncastillo.dev: Cloudflare Worker (`hosted/`) + D1. Works on a phone with the PC off.
- **PC app**: FastAPI backend (`backend/`, 127.0.0.1:8765) + the same frontend, all models local.

Plus the **companion** (`make companion`, 127.0.0.1:8766): a small program on the owner's PC that gives the hosted site
her moving face, her own voice and replies written by Claude Code.

Detailed protocol notes, measurements and set-up recipes (Sophon, Vast, the rented machine, avatar engines) are
in `docs/REFERENCE.md`. Licences: `docs/LICENSES.md`.

## Commands

| What | Command |
| --- | --- |
| Install | `make install` |
| PC app | `make dev` (backend 8765, Vite 5173). Restart it after backend edits: reload misses them. |
| Companion | `make companion` (options in `ARGS`: `make companion ARGS=--no-tunnel`); `make pair` = with a pairing code; `make text` = Claude Code only; `make passthrough` = Claude Code and Codex with no local model at all |
| Tests | `make test`; backend only: `uv run --project backend pytest backend/tests -q` |
| Hosted checks | `pnpm --dir hosted run check` and `pnpm --dir hosted run test` |
| Deploy the site | `pnpm --dir frontend run build` then `pnpm --dir hosted run deploy` |
| Standby database | `make standby` loads a fresh D1 export into the copy on the TX2 (when the Worker's log says it is behind D1) |
| Curriculum -> site | `pnpm --dir hosted run course`, then deploy |

`make` is Cygwin's: recipes stay single commands. Windows 11, RTX 4090 24 GB. Keep downloads and models on D:.

## Rules that must hold

- **Stories in cover letters and revisions**. Use a story only when it directly demonstrates a specific requirement stated in the job description. Name that requirement first, plainly as something the posting asks for, then summarise the relevant action and any verified outcome in one or two sentences. Omit unrelated background, STAR labels and unsupported results. If no requirement clearly matches, omit the story. For Job alignment and Relevant experience, penalise unrelated anecdotes, stories that do not name the requirement first, and lengthy retellings. Request a concise rewrite or removal. Give no bonus for including a story and no penalty for omitting one.
- Avoid second-person language throughout cover letters and revisions, including the closing. Never use you, your, yours, yourself, yourselves or contractions of you. Name the employer and, only when verified by the job description or reliable research, the relevant team. Otherwise use the employer name alone or describe the contribution directly. Never invent team names.
- **Cover letters and revisions** (user, 2026-12-18: the old letters stated what the employer already knows and "feels unnaturally AI"; `letterRules.ts`, `letterJudge.ts`). The usual structure, in simple, direct paragraphs: the role and where the vacancy was found, with a brief background; then a short paragraph a requirement ("The requirements mention ... I believe my background in ... is a great fit because ...", the fit sentence once) with one example from the applicant; then a plain closing. Never a sentence explaining the employer's business, software or needs, or general engineering wisdom: the judge scores Natural writing and Hiring appeal at most 60 for one and asks for its removal. Company research is at most a short clause; leaving it out costs nothing. Never recount a customer case study. Letters and other job documents come out in plain ASCII (`plainAscii`: typographic marks made plain, accents taken off, emoji and emoticons dropped).

- Wording a person reads never calls the interviewer "she" or "her" (user, 2026-12-12: the interviewer can be a man): say
  "the interviewer", "the face", "the voice". These notes and code comments still say "her" in places.

- Ask the user before any Vast rental (money) and before anything that deletes recordings. Rentals are **paused** until
  the user says go; tests go through the live site's own Rent path.
- Every code path that rents, keeps alive or restarts a machine checks the `max_*` limits and `budget_cap_usd` first.
  Only touch Vast instances whose label starts with `vast.instance_label`.
- Secrets live in `.env`, `data/keys/` and Worker secrets. Never log them, never send them to the frontend. Never log a
  resume or an answer.
- Backend binds to 127.0.0.1. `data/` and `config/local.yaml` are git-ignored.
- Databases (user, 2026-12-16): every site has its own D1 and the accounts are shared in D1 `shared-accounts`. MidSentence:
  `midsentence` (binding `DB`: every `midsentence_*` table and a `users` list of members' ids and names, no passwords) and
  `shared-accounts` (binding `ACCOUNTS`: `users`, `sessions`, `attempts`, shared with Tailwind Dojo and Anzan; their schema is
  owned by the tailwind-dojo repository, `accounts-migrations/`). There, only add and read rows (our `attempts` keys start
  `ms:`); **never alter or migrate those tables from here, and put nothing of MidSentence's in them**. Tailwind Dojo's data is
  in D1 `tailwind-dojo`, Anzan's in D1 `anzan`; the old `utility-forge` database is no longer used by any site. Migrations
  here run on `midsentence`. A backup of the tables as moved is in git-ignored `data/db_move/`. Do not create accounts in
  the live database.
- **Standby database on the TX2** (user, 2026-12-22, after another project's reads used up the account's shared D1 allowance and
  the site was down; `hosted/src/failover.ts`, `failover/server.py`): D1 is in charge and every write it takes is repeated on
  the TX2 after the answer. When D1 refuses for its daily limit, the TX2 takes over, reads and writes; the 5-minute cron moves
  the changed rows back after midnight UTC (11:00 in Sydney's summer), once D1 answers. R2 `midsentence-boot` `failover/state.json` says who
  is in charge, and the TX2 refuses when it is not. Every database call goes through `guarded(env)` (fetch, cron, both
  Workflows): new entry points must too. While the TX2 is in charge and unreachable the site is down, on purpose: D1 then lacks
  its changes. A schema migration on D1 needs `make standby` after it, and never while the TX2 is in charge. Rows it moves back
  into `shared-accounts` are only those the site itself changed. On the TX2 (address in git-ignored `data/keys/standby_host.txt`,
  `/mnt/sda/midsentence-db`, `start.sh`): containers `midsentence-db` and `midsentence-db-tunnel`, no published port, 7 daily
  backups; private tunnel `midsentence-db`, VPC binding `STANDBY`, secret `FAILOVER_TOKEN` (`data/keys/standby_token.txt`). The
  other containers there belong to other projects. Taking over was seen live 2026-12-22; moving back ran only in the test.
- Cloudflare tunnels `kinetic-tx2`, `kowloon-updates` and `oryx-api` belong to other projects: never touch them.
- Voices: the interviewer is `emma` (Kokoro `bf_emma`; `clone_emmainterviewer` on Sophon v2). Never use Sophon's
  `chelsie`. Never clone a real person who has not agreed. Fish Audio: free model only unless the user approves a paid one.
- The 4090 is shared with the user's ComfyUI. One avatar worker at a time. Do not kill programs the user started.

## Where things are

| Path | What |
| --- | --- |
| `frontend/src/` | React 19 + Vite. `App.tsx` (tabs: Profile, Interviewer for the administrator, Generic Questions, Bespoke Questions, Interview, Progress; Models and Settings for the administrator on the PC), `practice/`, `interview/`, `profile/`, `CompanionBox.tsx`, `RentalHud.tsx`, `vast/`, `splat/` (the talking splat head) |
| `hosted/src/` | The Worker, no framework: `index.ts` (routes, accounts, practice), `coach.ts`, `delivery.ts`, `talk.ts`, `help.ts`, `companion.ts`, `live.ts`, `rent.ts`, `offers.ts`, `jobs.ts` (job search). Tables in `hosted/schema.sql` |
| `backend/midsentence/` | `practice/`, `interview/`, `sophon/`, `avatar/`, `vast/`, `auth.py`, `companion.py`, `store/` (sqlite, `SCHEMA_VERSION` 5) |
| `scripts/` | `claude_bridge.py` (Claude Code replies; the companion loads it), `register_companion_link.py`, exporters for the parity tests |
| `remote/` | What runs on a rented machine: `companion.sh` (the current rental path), `duplex.sh`, `bootpack.py`, `hosted_agent.sh` (its progress reports), `watchdog.sh`; `bootstrap.sh` and `speedtest.py` for the PC app's Vast manager |
| `avatar_worker/` | `flashhead_worker.py` (in use), only that (Ditto and MuseTalk were tried and removed) |
| `config/` | `default.yaml` + git-ignored `local.yaml` (strict: unknown keys fail at start), `curriculum.yaml` |

## The product

- The app opens on Customized questions (user, 2026-12-12), also after signing out and in.
- The two question tabs are named **Generic Questions** and **Bespoke Questions** (user, 2026-12-13; screens `Practice` and
  `Custom` in `App.tsx`); older notes below still say "Customized questions" for Bespoke Questions.
- Header pills (user, 2026-12-13): each companion pill (PC, paired, rented GPU) and the setting-up GPU pill is one button
  that opens its details; Disconnect and Destroy are inside the details, not on the pill (on an iPhone a tap meant for the
  24 px pill landed on the unconfirmed Disconnect beside it). `.companion-chip` no longer clips (`overflow: visible`), so
  the details show under the pill on a wide screen. Checked in iPhone-size WebKit and desktop Chrome with made-up data.
- Writers (user, 2026-12-13; `hosted/src/writers.ts`, `WritersPanel.tsx`, `/api/writers`, `/api/writers/key`): each member
  drags their writers into order in Companion settings: OpenAI Codex, Claude Code (both on the member's companion), Claude
  API, OpenAI API (the member's own keys, sealed as `apikey:<kind>:<user id>`, checked by listing models before saving, never
  returned), then the free Llama always last. A tap on one picks its model (Claude Code: `CLAUDE_MODELS` in
  `scripts/claude_bridge.py`; Codex: `codex:<model>` from its config and cache; the APIs: the service's own list for that
  key). `companionCoach` walks the order for every writing job and names who wrote (`writer` in attempt and advice). A pill's
  "Writes with" is a drop-down of that companion's Claude Code and Codex models; choosing one puts that writer first. The API
  route and the drag were tried with made-up data only; no real key has been used.
- Voices (user, 2026-12-13; `voices.ts`, `VoicesPanel.tsx`, under Writers in Companion settings, kept on the device as
  `ms.voiceorder`): Live voice (full duplex), Companion voice (the face's, or a text companion's cloned Kokoro), Kokoro in
  this browser, Device voice, dragged into order; the first that can speak at that moment does (`speak()` walks
  `lineVoices`; Practice uses the live voice only when nothing ranked above it can speak, `duplexFirst`). A tap opens the
  voice's note, Hear it (a sample), Use this voice and, for the device, its voice list (the old Kokoro checkbox and device
  voice list are gone; `ms.livevoice` and the Kokoro switch are kept in step). With the face connected the face still
  speaks in its own voice. Seen in iPhone-size WebKit with no voice available; never heard.
- **Live voice on a Fish Audio key** (user, 2026-12-20: "allow inputting a fish audio key for duplex"; `hosted/src/fish.ts`,
  `frontend/src/liveVoice.ts`, `FishKey` in `VoicesPanel.tsx`, `GET /api/livevoice`, `POST /api/livevoice/key`, `/ws/live/fish`):
  Companion settings, Voices, the Live voice row has a Fish Audio key box. The key is checked with Fish (`GET /apikey/self`,
  free), sealed as `apikey:fish:<user id>`, never returned. With one stored the live voice works with no companion running a
  duplex model: Fish's Duplex service (`live-3`; it listens, takes turns and speaks, and has no language model) through the
  Worker, which speaks the page's own duplex protocol (`duplex_live.py`), so Practice, the Live interview and the coding
  rounds use it unchanged (`liveVia`: a companion's running model first, else Fish). Set lines are sent as they are; in the
  Live interview the lines are written on the site by the chosen model (the free Llama for a `code:` or `local:` choice) from
  the site's own instructions. Fish bills the member's key $1.00 a session hour, 30 minutes a session at most: this is the
  one paid Fish use, and only on a key a member typed in; the site has no Fish key of its own. Under the key box a Voice id box (user, 2026-12-20: "use the default if blank"; `fishvoice:<user id>` in settings,
  `POST /api/livevoice/voice`, checked with `GET /model/<id>` on the member's key when one is stored): the Fish voice the
  live voice speaks with, blank meaning Fish's own default (a start Fish refuses with the voice is tried once more
  without it). The face does not move to this voice. This is the live mode removed on 2026-12-13, back on members' keys.
  Rehearsed on a local copy against a stand-in for Fish (key saved and forgotten, set lines, a cut-in, cancel, a replaced
  line, two written replies, the voice fallback); never run against Fish, never seen or heard in a page.
- **Two live voices to choose from, and a 24 GB rental** (user, 2026-12-22: "make both an option"). Voices, under the Fish
  voice id: "Prefer Fish Audio over a companion's live voice model" (`ms.livevia`, `fishFirst`/`useFishFirst` in
  `liveVoice.ts`; `liveVia` then picks Fish even while a companion's model runs; shown only with a key stored). Rent
  dialog: **Compact** between None and Normal (`compact` in `CARDS`, `rent.ts`): an RTX 4090 running the Normal model
  (Sophon 4B-Flash, `MS_DUPLEX=small`) beside the face. `choose(..., tight=True)` in `duplex.py` (rented machines only;
  the PC's answer is unchanged) takes small on a 24 GB card, `remote/duplex.sh` cuts the thinker's share from 0.55 to 0.42
  there (one 8192-token conversation instead of four: 16.6 GiB reserved in all, from the model's own start-up log on the
  PC, against 6.4 measured for the face), and such a machine hears on the processor. It uses the duplex packs already in
  R2. Unit tests and the share arithmetic only: never loaded at these shares, never run on a machine; on the PC itself it
  cannot fit while desktop programs hold 9 GB of the card.
- (i) popups (`InfoTip.tsx`, a portal so a scrolling panel does not cut it): the companion address (with Default), lip sync,
  "Use Kokoro as fallback", the Writers, "Keep the GPU on", and the illustrated guide beside "Companions / model servers"
  (`CompanionGuide.tsx`; the start-up instructions moved there from Companion settings). Pill details are a card: kind badge,
  job tokens, tiles for running time, cost (with a meter against the cap), idle time and place, "Reached by" (which tunnel;
  the PC's `midsentence-gpu` is shared by every device of the administrator), Keep the GPU on, then Disconnect and Destroy.
- "Could you repeat that?" (user, 2026-12-13; `hosted/src/repeat.ts`, copy in `practice/repeatAsk.ts`): a short reply asking
  to repeat or rephrase is not scored or kept; the attempt answers `repeat` and the page asks the same question again as the
  same round, also for follow-ups. The interviewer's instructions (`INTERVIEWER`, `session.py`) say the same.
- Dialogs (user, 2026-12-13; `Modal.tsx`): drawn on the page itself through a portal (the advice ran past its card and
  would not scroll on an iPhone: the swiped question panels held its `position: fixed`) and cross-fade in and out (`.fades`,
  `usePresence`): the advice, the Rent dialog, the left-running instances, the first-rental confirmation (that one and the
  instances list fade in only). Popups fade too: the (i) notes and the (+) panel in and out (`.pop-fades`), a pill's card,
  the GPU box and Companion settings through `display` as a discrete transition (`@starting-style`). Companion settings on
  a phone is held to the screen (it ran 14 px off an iPhone). Checked in iPhone-size WebKit (fade values, the advice's
  size and scrolling by script); a finger's drag on a real iPhone not tried.
- Portrait only on a phone (user, 2026-12-13: landscape does not work): Safari lets no page lock the orientation, so a
  phone-sized touch screen held sideways is covered by "Turn the phone upright" (`#upright` in `index.html`, rules at the
  end of `index.css`); the page keeps running underneath. Seen in iPhone-size WebKit only.
- Warnings drawn on the interviewer while an answer is recorded (user, 2026-12-13; `practice/StageWarnings.tsx`) replace
  the row of signal lights: dashed boxes on the face's eyes ("Eyes drifting"), orange hands on the shoulders (a hand at the
  face, busy hands), rising arrows on the shoulders (sinking or tilted), a speedometer in the red (each fast stretch, 4 s),
  a crossed-out filler in a bubble by the mouth with its count (each new filler, 4 s). Orange, red once it piles up. Placed
  from the face found in the still picture by MediaPipe (`findHerFace` in `useFaceSignals.ts`, once a picture), else where a
  portrait's face usually is. Fillers and pace need the live coach, the rest the camera. Seen only in a test page with every
  warning forced on over the default picture; never with a camera or voice. Since 2026-12-13 (user: "facial expressions
  should be annotations within the video") also a dashed smile at the mouth when no smile is seen for a long while, and
  what the coach stops an answer for is drawn in red for 8 s, with a short label for the word habits, in place of the
  "Stopped for" line (which never went away).
  nor on a phone, where a crowded question keeps a
  small picture of the interviewer (`.tightest`) and the drawings are small.
- Bespoke Questions are written for the role, never from the resume (user, 2026-12-13): the writer (`generateQuestions` in
  `coach.ts`, `generate_questions` in `coach.py`) gets only the job description and the notes, so any candidate for that job
  could be asked them, and each is short and direct (one or two sentences, under about 30 words). The follow-ups after an
  answer (`interviewFollowUp`) may bring in the resume or notes when it fits, not every time. A resume change no longer
  removes the written questions (only the kept advice), and `basisOf` leaves the resume out, so every group written before
  showed as out of date once. Group `resume_deep_dive` is titled "Past work in depth" (id kept). Never run with a model.

- **Profile**: resume, job description (with saved versions), additional context (the person's notes or research about
  this interview: `context` in `midsentence_profiles`, typed or uploaded, with instructions for making the file with
  Claude desktop and a signed-in browser; hosted only) and a list of projects. Customized questions (sections
  `custom_intro` Generic Intro with the usual openers, `custom_behavioral` Behavioral Questions (STAR format), `technical`
  Technical and Role Questions, `custom_ask` Questions for the interviewer: she invites, the candidate asks, rubric `asking`) are written from all
  three by one button, "Regenerate all questions" (on the site a Cloudflare Workflow, `RegenWorkflow` in `index.ts`,
  progress in table `midsentence_regen`: leaving or reloading the page does not stop it; user, 2026-12-12; then a last step,
  `pruneQuestions`, drops near-duplicates and questions this interview is unlikely to ask, two kept a group, and the page
  lists what went) (hover says which model will write them: `/api/practice/writer` asks the device's companion
  for `/health` at that moment, else the free Llama; after a run the page says who wrote the groups; never tried through a
  real companion), shown only while some group predates the profile (`stale` in the course
  answer, `_basis` in `generated_json`). Never tried: an uploaded research PDF, or questions written from one. Practice, the interviewer and the
  coach all read them. When the job description or notes list the capabilities the interview assesses, Behavioral Questions (STAR
  format) is grouped by exactly those (user, 2026-12-12; `findCapabilities`/`tableCapabilities` in `coach.ts`, NSW framework
  names read from the Focus capabilities table, else Claude Code or Llama with every name checked word for word;
  `_capabilities` in `generated_json`, `sectionsOf` in `index.ts`, three questions a capability; asked by Regenerate first). An uploaded PDF is read with pdf.js (`unpdf`, `pdfText` in `index.ts`; user, 2026-12-12: Workers AI's converter left
  tables empty, which lost a role description's focus capabilities; checked with the user's own PDF on a local copy). Then (user, 2026-12-12) Claude Code on the device's companion lays it out
  (`reformatDocument`), used only if `wordsKept` finds >= 98% of the words, counted with repeats and leaving out lines repeated
  in the original (page headers), and < 3% added; else the plain text stays. Never the free model. Measured on the user's PDF:
  98.5% kept in 29 s; the same copy with one 340-character section removed scores 96.1% and would be refused. A Word
  file, or a PDF pdf.js cannot read, is converted by Workers AI, then only the converter's marks are removed (`plainLayout` in
  `index.ts`: table pipes and rules, heading and bold marks, image placeholders, link addresses). No model touches the words
  (user, 2026-12-12: the free model's tidy dropped a job description's focus areas twice, even behind a 97% word check)..
- **Assist fixes and screenshots** (user, 2026-12-15): with the microphone on, the interviewer's next words were folded into the
  old question's row (any line since the last answer counted as the same turn) and a microphone copy of the call, read first,
  made the call's own line a "duplicate". Now the interviewer's words continue a row only while nobody else spoke after it
  (`handle` in `useAssist.ts`), the question sent is every interviewer line since the last answer, and the call's copy replaces
  the microphone's (`RecentLines.check`). "Explain the screen" / "Explain a picture" / paste (`useAssist.explain`,
  `capture.snapshot`, `POST /api/assist/explain`, `assistExplain` in `coach.ts`, role `screen`): a JPEG (<= 1600 px) goes to
  Claude Code on the companion (`/ask` takes `image`, `image_type`; stream-json image block), else the member's Claude or OpenAI
  key; Codex and the free Llama cannot see, so with none of those the page says so. The share now keeps a real video track
  (1 fps). Unit-tested for the dedupe only; never run with a real share, companion or key.
- **Stories** (user, 2026-12-13; Profile tab Stories, `StoriesEditor` in `ProfileScreen.tsx`, `hosted/src/stories.ts`,
  `/api/profile/stories`, table `midsentence_stories`, 30 kept, 6000 characters each): real situations in the person's own
  words ("Back when I was working at AMD, I got a call at around 2 am..."), added, edited and removed. `projectsContext`
  puts them first (up to 40% of its room), so the advice (told to build on a story that fits and add no facts), the coach,
  the follow-ups, the hints and the interviewer all read them; Bespoke Questions are never written from them. Kept advice
  is not redrawn when a story is added (Regenerate). Hosted only; never run with a model. The tab is a list (title, four
  dots for situation, task, action, result, the score) beside the open story, whose box grows to the whole text; each story
  has "How to make it better" (`POST /api/profile/stories/<id>/advice`, `coachStory` in `coach.ts`, Claude Code first, else
  Llama, kept in the row's `advice` with a hash of the words, "written for an earlier version" when they changed): a 1 to 5
  ring, a tile per part with a note, what questions it answers, tips, and a stronger telling that "Use this telling" puts in
  the box. Seen with made-up advice in Chrome and iPhone-size WebKit; never written by a model.
- **Technical and Role Questions** (user, 2026-12-12): groups From your notes, Resume deep-dive, Language know-how (C++
  first when named), Data structures, Algorithms, Find the bug, Make it faster, System design, Troubleshooting. A written
  question may carry `code` (shown in a monospace block on the question screen and in Advice, never read aloud; the face is
  hidden on such a question; the coach and the advice get it through `withCode`). Seen once with Llama on a local copy
  (four Find the bug questions, all with C++). `coach.py` in the PC app does not write `code`.
- **Camera choice** (user, 2026-12-13: NVIDIA Broadcast's eye contact did not reach the page): Options shows a Camera
  drop-down when the browser lists more than one (`CameraPick` in `Drill.tsx`, `ms.camera`, `listCameras` in
  `useFaceSignals.ts`); an effect camera such as "Camera (NVIDIA Broadcast)" can be picked, and the eye check then sees the
  corrected eyes. A camera that is gone falls back to the default. Not tried with Broadcast.
- **Posture and hands** (`practice/bodyMetrics.ts`, MediaPipe pose and hand models beside the face model, every 250 ms):
  sinking against your own first three seconds, shoulder tilt, a hand at the face, busy hands, hands in view. Their notes
  join the face notes sent with an attempt (the server shows three) and feed the live coach. Thresholds are guesses; tried
  only on made-up landmark numbers, never on a webcam.
- **Live coach** (Practice, a checkbox once a question has started; `practice/liveCoach.ts`): while you answer, the
  recording is cut into 8 s stretches, each transcribed; fillers (the evaluation's own list since 2026-12-13: sounds,
  "you know", "kind of", "actually", "basically", a set-off "like"...; user: "actually is a filler word"), rushing (over 195 words a minute twice) and looking away
  (camera on) are tallied; past three fillers when they are dense (one in 25 words over at least 75; user, 2026-12-13: "allow a few
  fillers. like 2-3") or two fast stretches she stops the answer, says what to change and asks again, at
  most twice a question. Likeable and convincing (user, 2026-12-12: "interrupt, correct and advise"), checked first, each
  stop saying what went wrong and what to do instead: two harsh words about other people ("useless", "toxic", "blame"), four
  hedges ("I think", "kind of", "maybe", "sorry"), "we" four times and never "I" after about 25 s, no number or result after
  about 45 s, and with the camera on no smile in about 30 s (`addSmile`, MediaPipe's smile score). Thresholds are guesses;
  run on made-up words only. Each note is one short line (user, 2026-12-14: "say its comments concisely"; no fixed
  opening), and a line already being said is not started again (`say` in `Drill.tsx`). The user asked for this on a full-duplex model; that is not built, so it is her normal voice and
  the stop comes up to ~10 s after the habit. Tally logic run on made-up words only; never tried with a voice.
- **Advice** (question screen, hosted only; user, 2026-12-11): a button beside Hear the question opens a dialog with how to
  answer it and a model answer written from the resume, job description, projects and notes (`adviseAnswer` in `coach.ts`,
  `POST /api/practice/advice`; the device's companion first, then Llama; details not found are left in
  square brackets). Tried once with the free Llama on a made-up profile; not in the PC app. The advice is kept with the account
  (table `midsentence_advice`, one row a question; `again: true` writes it anew); the button shows the kept one (green then) and the dialog has
  Regenerate and Read it aloud (her voice reads the points and the model answer; never heard). A second Advice button, a
  round one beside "Your question" (user, 2026-12-13), advises on whatever is asked now: during follow-ups the follow-up
  itself, written with the answer it digs into (`followup`, `answer` in the request; kept under its own key
  `.../fu/<hash>`); the one in Options stays the main question's. Never run with a model. The user wants a person's data in the database, not on the device (2026-12-11). Regenerating a group deletes the advice kept
  for it; a different resume (`resumeChanged`) removes every written question and all kept advice. Saved answers stay.
- **Advice drawn** (user, 2026-12-13: "mostly graphical, less text", a memory map with cute pictures, "more diagrams and
  images"; `practice/AdviceVisual.tsx`): the writer also returns `map` (`cleanMap` in `coach.ts`): the answer's core in a
  few words, its 3 to 5 beats in order (title, one-line cue, seconds, a picture) and a headline and picture per advice
  point. The dialog shows a memory map (radial when wide, a winding trail on a phone), a time budget bar, the points as
  cards under "How to answer it" (since 2026-12-13, user: "concise... fun and graphical": four one-sentence points, each a
  bright tilted card by `kind`: shape, bring, listen, avoid, with its colour, drawing and label), and what the interviewer listens for (`listen_for`, no model); the points and
  the model answer in words are folded under them. Pictures come from a fixed list (`frontend/src/stickers.json`) painted
  once by `scripts/paint_stickers.py` into `public/art/stickers/` (listed in `stickerList.json`; a number shows where one is
  missing). Advice kept from before has no map (Regenerate draws one). Seen with a made-up map only; never written by a
  model yet. Since 2026-12-13 (user: "answer in the STAR format, so the mental picture should be drawn that way") a
  question about something the candidate did gets a STAR model answer, each beat tagged `part` (situation, task, action,
  result), and the map is drawn as four lanes S, T, A, R with the beats under their part and one bar sharing out the time
  (`StarMap`; side by side on a wide screen, stacked on a phone); other answers keep the memory map.
- **Trackers** (user, 2026-12-13: "um / actually counter, eye wander counter, posture, cadence tracker"; `AnswerTrackers` in
  `practice/FeedbackVisual.tsx`, after an answer under Delivery and in Progress's new Delivery part): each filler word with
  its count, cadence (words a minute in 5 s steps against 120-170, fillers marked where they came: `cadence` and
  `filler_times` in `delivery.py`/`delivery.ts`, parity cases re-exported), times the eyes left the camera (`gazeAwayEvents`,
  eye contact, longest, direction) and posture bars (sunk, tilt, hand at face, busy hands) from the camera summary
  (`face_json`, now returned by `/api/saved`). Answers scored before have no cadence. Seen with made-up data only.
- **Feedback drawn** (user, 2026-12-13: "the progress report should also be graphical like the advice";
  `practice/FeedbackVisual.tsx`, used after an answer and in Progress): a dial for the average with the pass mark, a spider
  chart of the rubric (bars under three criteria), the attempts as a line against the pass, Keep doing and Change next
  time as cards with the stronger example, and delivery as gauges (pace speedometer with the 120-170 band, fillers and
  long pauses as marks, length against the target); the words are folded under "In words". Who scored it is a writer
  pill (`WriterPill.tsx`). Seen with made-up scores in Chrome and iPhone-size WebKit only.
- **Advice follow-ups** (user, 2026-12-12; `AdviceChat.tsx`, `POST /api/practice/advice/ask`, `adviceFollowUp` in
  `coach.ts`): a terminal-like box under the advice; Claude Code on the companion answers, else Llama; the turns are kept
  in the advice row (`followups`, 30 kept) and start afresh on Regenerate.
- **Uploading** shows each step with a clock under the box: reading the file, then Claude Code laying it out (a second
  request, `POST /api/practice/document/layout`).
- **Follow-up questions** (user, 2026-12-12; hosted only): after every answer, spoken or written, in both question tabs,
  the interviewer asks two follow-ups about it (`interviewFollowUp` in `coach.ts`, `POST /api/practice/followup`; Claude
  Code first, else Llama), each answered the same way (spoken ones go through `/transcribe`), judged 1 to 5 with a note;
  then the feedback shows, with a Follow-ups part, and they are kept in that attempt's `feedback_json.followups`. Main
  scoring and passing are unchanged. Never run: the daily allowance was used up when it was built.
- **Daily allowance**: Cloudflare's own refusal (4006, "daily free allocation of 10,000 neurons"; seen 2026-12-12 while our
  count was under 9000) becomes a 429 that says so and marks the day used up (`cloudflareUsedUp`, `markUsedUp`), not a 500.
  Checked only when the free model is about to run (`freeModel` in `index.ts`); with a companion
  connected, scoring, writing, advice and hearing go on after it is used up. `make text` companions now hear too, with
  Whisper turbo on the processor only (user, 2026-12-12: on the card it took about 6 GB beside ComfyUI; the site waits 60 s). Never run with real speech.
- **The (i)** beside "Your question" (`ModelInfo` in `Drill.tsx`, `/api/practice/models?model=`): a Conversation line
  (duplex voice when the companion's `/health` says `duplex.running`, which nothing sets yet, else turn by turn with who
  writes each line: Claude Code and its model, or the free Llama), then coach, hearing, voice (the face's own Fish voice
  when it has one) and face. Never looked at in a page.
- **Question screen extras**: an eye beside "Your question" hides or shows its words (`ms.hideq`; hidden, the picture grows);
  on a phone there is no back link: a swipe to the right on the question panel goes back (`swipeBegin`/`swipeEnd`, not while
  recording); a section has no "All sections" link on a phone either: a swipe to the right on it goes back (`PracticeScreen.tsx`); the
  Options rows are one line each with the details as hover text, so the panel fits (user, 2026-12-12: Options came up blank in
  Custom on an iPhone while it overflowed and scrolled; not reproduced in WebKit, gone after this change), and the main button sits in the flow just above Options (the old sticky dock covered the words);
  an eye at the corner of your own picture hides it from view only (`ms.hideme`, the camera keeps scoring);
  hands-free shows no Answer button and cuts in (user, 2026-12-12; `listenForCutIn` in `phoneAudio.ts`, `askAndListen` in
  `Drill.tsx`): the microphone listens while she asks, about 0.35 s of you speaking stops her and the answer records from
  that open microphone; not duplex (she does not listen while she talks after that); never tried with a voice; since
  2026-12-13 (a question cut off on an iPhone by its own voice through the speaker) `cutInJudge` learns that voice's loud end
  for 1.5 s from when sound starts and needs three times that, held 0.5 s (made-up levels only); with the live voice the
  same judge listens on a copy of its microphone while a question is asked, instead of the duplex model's own hearing
  (user, 2026-12-13: questions still cut off mid-sentence on a desktop); since 2026-12-14 (still cut off on a desktop, with
  headphones and loud fans) every voice the page plays goes through `voiceOut` (`phoneAudio.ts`) and the judge compares the
  microphone with how loud that voice is playing (how much comes back is learnt over its first 3 s, the room's noise left
  out), and the room level follows steady noise as it changes; device speech cannot be measured and keeps the level rule
  (made-up levels only);
  iPhone audio (`phoneAudio.ts`): `navigator.audioSession` back to playback after the microphone closes, the face's
  player then builds a fresh audio clock (`onMicClosed`) and any tap wakes a paused one (`onTap`) (the face's voice went silent after Answer; fix not yet heard on the phone); on a phone the
  interviewer's picture is at the top of the panel, small when the question is long, gone when even that does not fit
  (`.tight`, `.tightest`); the panel's height is measured to the real tab bar.
- **Projects: Describe it with Claude Code** (user, 2026-12-12; companion `POST /describe`, `GET /describe/<id>`, relayed
  as `/api/companion/describe...`; `describe_codebase` in `scripts/claude_bridge.py`): the companion shallow-clones a
  GitHub/GitLab/Bitbucket address with its own git sign-in into `data/describe/<id>` (removed after) or reads a folder on
  its computer, and Claude Code with Read, Glob and Grep only writes What it is, Goals, Architecture, Technical stack,
  What stands out; secrets are told off and patterns redacted. Fills the description box (now up to 12,000 characters);
  the person saves. Claude Code's read-only flags were tried on a folder; the job itself never run.
- **Back and forward links** (user, 2026-12-12): always at the foot; back links bottom left (a question's section and
  group, All sections, Back to the question, Back to all saved), forward links bottom right (Options, Next question, the
  voice list's Next). Rules at the end of `App.css`. Phones still have no back link on a section or a question (swipe).
- **Question screen**: the question's words shrink until the panel fits (`questionText` in `Drill.tsx`, measured once per
  window size: re-measuring on every layout blanked the words on a real iPhone), down to 15 px; if still too long the
  interviewer's picture steps aside on that question (`.tight`); on a phone
  Options sits under her picture on the right and Back to the question is pinned at the foot of the Options panel (seen
  in iPhone-size WebKit).
- **Written answers** (Practice, hosted only): "Write the answer instead (no voice)" sends the text as `written` to
  `/api/practice/attempt`; same coach (companion for the administrator, then Llama), no delivery score and no rubric
  `delivery` line. Not in the PC app; `coach.py` does not have the `written` line of the prompt.
- **Practice**: `config/curriculum.yaml` (16 pitch questions, 145 behavioural in 19 groups, 7 technical groups written
  from the resume and job description). Ask -> spoken answer -> scores (rubric from the coach model + computed `delivery`
  + `presence` when the camera is on) -> advice -> retry until the average reaches `pass_average` 4.0. A question waits for
  the Start button; listening is hands-free after that.
- **Interview**: turn-based. She asks, a pause (default 1.5 s) ends the candidate's turn, the words go to the chosen
  model, she speaks the reply. Help button gives hints; a review with scores is written at the end (not saved).
  When the chosen model does not answer (companion or Ollama not running, a refused key) the free Llama writes her
  line and the page says so. The device voice retries with the default voice if the preferred one stays silent for 2 s.
- **Progress** (hosted only, `progress/SavedScreen.tsx`, `hosted/src/saved.ts`): every practice answer (spoken or written,
  from `midsentence_attempts`) and every finished interview (`midsentence_interviews`, saved when the review is written,
  40 kept) to read again and delete. Answers are two lists, Generic and Customized (by `section_id`). Within each list the questions are grouped by category (user, 2026-12-14): a fold per section with its count of questions and passed ones, then the group as a small heading, in the course's order (titles from `/api/practice/course`; sections or groups the course no longer has go last, named from their ids). Not yet seen in a page. Each answer and interview has a "Chat about this" tab (user, 2026-12-12;
  `SavedChat.tsx`, `POST /api/saved/chat`, `progressChat` in `coach.ts`): the question, the answer, its scores, what worked, what to
  change and the stronger answer (or the interview's turns and review) go to Claude Code on the companion, else Llama; the turns
  live in the page only (Clear chat, or leaving, forgets them; nothing stored). Seen in a page; never asked a real question. Deleting an answer also removes it from that question's progress. Practice answers
  are drawn as a graph (user, 2026-12-11): a node for each question, then its attempts along the branch, oldest first,
  coloured by score, with a small microphone (spoken) or pencil (written) inside; a node opens that answer. A branch
  with more attempts than fit is dragged sideways (mouse or finger) and opens at the newest. Seen only with made-up answers.
- **Practice question screen**: two panels (`.drill-swipe`): the question (centred on a wide screen: the question, her face
  in the middle (with the drawn warnings), button; no picture strip since the question's picture is the window's background; user, 2026-12-11; once signal lights for fillers, pace,
  eyes, posture, hands, one main button) and Options (hands-free, live coach, camera, write instead, tip). On a phone they
  sit side by side, swiped between, each sized to the room left (`--drill-h`) so nothing scrolls. Advice is spoken after a
  written answer too. Lip sync can be nudged per device (`midsentence_lipsync_ms`, companion box).
- **Splat head** (Interviewer tab, administrator; user, 2026-12-13; `interviewer/SplatMaker.tsx`, `splat/TalkingSplat.tsx`,
  `splat/splatApi.ts`, `splat/lsplat/` vendored from likeness-splat, ICT model in `public/splat/ict/`): Splat Studio
  (`D:/ai_models/splat_poc/src/clipgen/splat_studio.py`, outside the repo, `avatar.splat_studio` in local.yaml) does the
  work; the companion starts it when asked and relays `/splat/api/...` and `/splat/files/...` (`backend/midsentence/splatmaker.py`),
  and makes talking lines at `/splat/say` (Kokoro, then wav2arkit on the processor: 52 ARKit weights at 30 fps; 1.6 s a line).
  The site relays `/api/companion/splat/...` (administrator) to the companion given the new **Splat training** job
  (Companion settings; only one whose `/health` has `splat`; default a rented GPU set to Studio, else the PC). A page on
  the PC whose companion has the job asks it directly. Parts: Splats (rounds as cards with held-out likeness and mouth
  scores, Talk, Delete), Clips (play, delete, a new shot; clips a round used are greyed and always included later), New
  training (start from the base splat or a round, mark the hair on the first frame, whole-frame cut-out, mouth focus,
  steps), and a check of the cut-outs (sheet on magenta) that must be approved before training. "Free the card for
  training": ComfyUI is asked to unload (never closed) and the companion unloads its face and hearing when a step waits
  for room. The talking splat holds each weight to the training frames' 99th percentile (driven past them the mouth
  smears). her_v2 (trained before) is round 1 of project her_v2. The head moves with the voice (user, 2026-12-13;
  `splat/headMotion.ts`): nods on stressed syllables, a pose a phrase, a thinking glance before speaking, a listener's nods
  between lines, a few degrees at most; "Steady colours" (on by default, `ms.splat.steady`) works the splat's
  view-dependent colour out as seen from the front (switched off, it left a whitish rim), which flashed in round 2's hair.
  "Accept the cut-outs without checking" (New training, `ms.splat.autoaccept`; user, 2026-12-14): sent as `auto_accept`
  with the round; the companion approves them once made (`accept_waiting` in `splatmaker.py`), on the PC or a rented GPU
  (a machine gets it with the companion's code: rented or updated after this). New clip sets are framed wider
  (`wide_guide` in Splat Studio's `h3_training_clips.py`: the whole head and hair, face a third of the width); her_v2's
  clips keep the old close-up. The neck fades out at its foot (`neckFaded` in `lsplat/splatHead.ts`), where the cut-outs ended and a band of coloured
  dots showed in every round. The inside of the mouth (teeth, gums, socket) takes one tint at each point's own brightness
  (`mouthCalmed`; user, 2026-12-14: dots while speaking: training never saw an open mouth); the mouth's boost grows with
  the opening (a small one like "In" keeps most of its own size) and the line's frames are blended (`TalkingSplat.tsx`). The face's voice: the companion counts an interruption only when the worker hears it and resets pages when the worker
  reconnects (`neural.py`; a page ahead of the count played no voice at all while her face moved). Never seen moving in a page. Seen in Chrome with a test companion; never on a phone
  or through the site's relay. Training was slow because LPIPS ran in float64 (likeness-metrics) on every step; the trainer
  now computes its training loss in float32 (`lpips_vgg_train`, 24 ms a step against about 550).
- **Rented GPU for splat training** (user, 2026-12-13): each rented machine has a purpose, Interview (face, live voice,
  Kokoro; Face and Live voice each switch off and unload at once) or Studio (splat training), chosen in the GPU pill's
  details ("Used for", with the card's memory in use and free) or by the (+) panel's "Rent a GPU for interviews" / "for
  splat training" (`/api/rentals/wish`, taken by `rent()` into the details and `MS_PURPOSE`). Kept as `purpose` in the
  rental's details (`hosted/src/machinepurpose.ts`, `purpose.ts`: `fits` routes face, hearing and the live voice only to
  an Interview machine, splats only to a Studio one; the PC's face is never unloaded by it); the machine follows it at
  every registration (`backend/midsentence/machine_purpose.py`, companion `/purpose`, 409 while training unless forced).
  "Destroy the rented GPU when training is done" (user, 2026-12-13; checkbox under Generate (Splat), `/api/splat/finish`,
  `finish` in the rental's details, `finishTrainings` in `splatxfer.ts` on the 5-minute schedule before the idle rule): once
  the machine has reported the `train` step and stopped, the trained rounds are brought to the PC, and the machine is
  destroyed only after they arrived (three tries, else it is left and the page says why). Never run for real.
  A machine rented for Studio sets up none of the face, voice or hearing (user, 2026-12-13: "are those necessary"; `FACE=0`
  in `remote/companion.sh`); switched to Interview, its companion answers 426 and the site restarts it through Vast so the
  script sets them up.
  Studio unpacks boot packs `splat-env` and `splat-files` (`remote/splat_setup.sh`; built by
  `D:/ai_models/boot_packs/scripts/splat_build.sh`: torch cu130, gsplat for 8.9 and 12.0, static ffmpeg) and runs Splat
  Studio there with `SPLAT_NO_CLIPS=1` (gsplat needs `NVCC_FLAGS` with both `-gencode`s: `TORCH_CUDA_ARCH_LIST` alone gave sm_89 only): clips are made on the PC only (ComfyUI and its video models). Projects travel
  through the site (`hosted/src/splatxfer.ts`, `backend/midsentence/splatsync.py`): the PC packs a project, uploads it in
  32 MB parts to R2 `midsentence-boot` under `xfer/<id>/`, the machine downloads it with its rental key; trained rounds
  come back the same way and are added to the PC's project. Objects are deleted when placed, and the cron deletes any
  older than a day. Interviewer > Generate shows "Training on", the switch between machines that can train, Send from
  the PC, Bring results to the PC and the progress. Splat training running counts as use (`busy` in the report).
  "Update this machine" (`/api/rentals/update`): the companion's `/update` (`remote/update.sh`: git fetch of the public
  repository, `uv sync`, start again from `$DIR/companion_cmd.sh`; the tunnel stays), else a Vast reboot after the label,
  budget and price checks, which reruns the site's `companion.sh` (packs already unpacked are kept; 30 minutes to be
  ready; the download speed test is skipped for a machine that was ready before, since its byte counter restarts). The machine runs the public repository's main branch, so these changes reach it only once pushed. Tested:
  backend unit tests, the transfer routes on a local wrangler dev (70 MB in parts, keys, range, clean-up). Never run on a
  rented machine.
  **Clips on the rented GPU** (user, 2026-12-14: "download h3 on demand like with a checkbox", "reuse whats already in r2"):
  Generate's "Make clips on this GPU" (`SplatWhere.tsx`, companion `GET/POST /splat/clips`, relayed as
  `/api/companion/splat/clips`; `clipsetup.py`, kept in `$DIR/clips.json`, off by default) runs `remote/clips_setup.sh`:
  boot pack `comfy-env` (ComfyUI 0.47.3, torch 2.12.1+cu130 as on the PC; `scripts/comfy_build.sh` in boot_packs, 3.3 GB)
  and MiniMax H3's six files through `/api/machine/model/` (kinetic-models read only, the LoRA from midsentence-boot;
  about 50 GB, 16 ranges each, after a disk check); then ComfyUI starts on 127.0.0.1:8188 and Splat Studio is restarted
  while idle with `SPLAT_NO_CLIPS=0` (portraits stay on the PC: `SPLAT_NO_PICTURES=1`). A rental for splat training gets a
  150 GB disk (`STUDIO_DISK_GB` in `rent.ts`, from the rent wish). Tested: the switch (WSL), the script against a stand-in
  site, the pack's nodes in a clean container; never run on a rented machine. splat-files now carries YuNet
  (`cache/yunet`) and the wide-guide clip maker.
- **Interviewer** (administrator): her face. A description goes to the companion (`/face/create`, `/face/use`,
  `/face/original`, `/face/picture`, `/face/history`, `/face/delete`, `/face/made/<id>`: the last 24 drawn are kept with their descriptions; `backend/midsentence/avatar/portrait.py`), which has Krea 2 draw a portrait in the
  owner's ComfyUI (127.0.0.1:8188, `COMFY_URL`). The chosen one becomes `data/avatar/custom.png` (the face worker prefers
  it) and the page stores a 768 px JPEG on the site (`/api/interviewer/face.jpg`, `face_jpg` in `midsentence_settings`);
  `HerPicture` shows it everywhere, falling back to `/interviewer.jpg`. The drawn faces are also kept on the site (user, 2026-12-11:
  table `midsentence_faces`, 768 px JPEGs, 24 kept; `/api/interviewer/faces...`): the tab on the PC sends new and changed ones
  after loading the companion's list, and shows the site's copies when no companion answers (choosing one there changes
  only her still picture). Routes tried with curl on a local copy; the tab's syncing was never run against a companion. Only from a browser on the PC (not through the
  tunnel). A rented machine still gets the built-in portrait.
  Drawing (user, 2026-12-13): three a click, Krea 2 Raw when ComfyUI has it, the description first, then random face
  features, then a fixed framing text (front facing, head in view, calm attentive expression, plain light grey
  background, a real high-resolution photograph with no blur, a medium shot with both shoulders and the clothes in view). Drawn from the text alone: a start picture was tried and dropped (it gave small photos on grey and grey
  pictures). Faces stay square (FlashHead renders 512 x 512).
  **Built-in interviewers** (user, 2026-12-13; `backend/midsentence/avatar/interviewers/`, `portrait.BUILT_IN`): the
  default face with Megan's voice, and an Indian face (`07d7b2a7c417`) with "indian Lady Voice". `portrait.seed` puts them
  in place at start where missing (a fresh install gets both); they are labelled Built in, never deleted or pruned, and a
  voice chosen for them since is kept. The voices are Fish ids only.
  **Names, export, import** (user, 2026-12-13): each face can be named (Selection: the box under the faces; `<id>.name`
  beside the picture, the default's `default.name`; `/face/name`), exported as one `.face.json` (picture, name,
  description, tied Fish voice; `/face/export?id=`) and imported as a new face (`/face/import`, PNG only, 12 MB). PC only:
  the site's copies of the faces carry no name. Unit-tested; never clicked in a page.
  **GPU busy while drawing**: `/health` says `drawing_faces`; when the face falls behind during a draw the page says the
  drawing holds the card (`GPU_DRAWING`), not another program.
  **Before an interview** (user, 2026-12-13: "evict unused models so it works in full"): Practice's Start and the
  Interview's start call the companion's `/prepare` (`make_room` in `companion.py`, also before the face loads): an idle
  ComfyUI unloads (one still drawing is left and named), Ollama unloads its models, a running splat training is paused;
  then the face loads by itself (`readyForInterview` in `interview/companion.ts`). Tried on a test app only.
  The companion starts ComfyUI itself when a face is asked for and none is open (`avatar.comfy_start`, `comfy_dir` in
  `config/local.yaml`; log in `data/logs/comfyui.log`), and closes **only the one it started**: before her face loads if
  it is idle, and when the companion exits. One the user opened is only asked to unload (`portrait.release`).
  **Her voice** (same tab, PC only): `/voice`, `/voice/list?q=&page=`, `/voice/use` on the companion
  (`practice/fishvoice.py`): Fish Audio's public voices found by name, sample played from Fish's own address, the chosen
  one (`data/avatar/voice.json`) speaks her lines through the free model `s3-pro-free` (key `APIKEY_FISH_AUDIO` in the PC's
  environment), sentence by sentence, Kokoro taking over when Fish fails. The library holds clones of real people: the
  page says to choose one that is not; nothing enforces it.
  **Each face keeps its own voice** (user, 2026-12-11): the voice chosen while a face is in use is kept beside it
  (`candidates/<id>.voice.json`, `default.voice.json`) and comes back with that face (`tie`/`wear` in `companion.py`); a
  face with none speaks as Emma. The list filters by Fish's own labels (`tags=` comma separated, every one must match:
  gender, age, accent, style, free labels) and by language. The three `/voice` routes are also relayed by the site
  (`/api/companion/voice...`, administrator, PC companion only) so her voice can be chosen from a phone; faces cannot.

- **Profile as cards** (user, 2026-12-15: "nicer than tabs"; `ProfileScreen` in `ProfileScreen.tsx`, `.profile-card*` in
  `App.css`): Resume, Stories and Projects only (user, 2026-12-15: what every job application shares; the job description
  and the additional context belong to each job, in Jobs) side by side (one column on a phone), each
  with its file name, a word or item count and the first lines; a tap opens the part as a full panel, with "All of your
  profile" (or Escape outside a text box) back to the cards and the other parts as quick jumps. The editors stay mounted, so
  unsaved text survives a look at the cards. Seen in headless Chromium with made-up data (wide, phone, open, dark); not on
  the site.
- **Assist hears system audio** (user, 2026-12-15: a Teams call in its desktop app was not heard; a window share carries
  no sound in Chrome or Edge): `SYSTEM_AUDIO_SHARE` in `capture.ts` opens the picker on Entire screen with "Also share
  system audio" (`systemAudio: 'include'`, `displaySurface: 'monitor'`, this tab excluded, `restrictOwnAudio` so the
  page's own sound stays out where supported). A share with no sound says to choose Entire screen and tick system audio.
  Type-checked only; not tried with a real call.
- **Jobs tab** (user, 2026-12-15; `frontend/src/jobs/`, `PracticeFor.tsx`): Scan now sends the search settings
  (`/api/jobs/settings`), the member's companies, resume and known role keys to their own companion
  (`/api/companion/jobsearch/scan`, never a rented machine), polls it and stores what it found through `/api/jobs/batch`
  and `/api/jobs/companies/batch`. Chrome profile: chosen, created, and "Sign in" opens it visibly on the PC. Matches show
  the fit (or "not scored" with the pre-score), Direct from employer, Posting date unknown, Contract; Cover letter
  (`/api/jobs/<id>/write`), I've applied (creates the application). Applied jobs: each has its own job description and
  additional context (`context` on `midsentence_applications`, migrations/job_context_2026-12-15.sql): the research on
  its interview (process, questions candidates report, advice) made by AI from Glassdoor, Reddit and the like with the
  research request shown there, uploaded as PDF/Word/text (`/api/applications/<id>/file`; the file kept up to 1 MB in
  `midsentence_job_files` for download) or typed. "Practise for this job" (and the Practising for picker above Bespoke
  Questions, Progress and Interview) swaps the job description, context and written questions (`practise` in jobs.ts);
  attempts carry `application_id`, advice keys `adviceKey`. Companion scanner: `backend/midsentence/jobsearch/`. Seen
  with made-up data in headless Chromium only; the scanner has never run against the real sites or a real companion.
- **Jobs, later the same day** (user, 2026-12-15): Scan now and the sign-in buttons are off, with a notice, until a companion on the PC is connected (`useCompanion`). One "Search area" (`area`) replaces the SEEK area, LinkedIn location and "Where you work on site" (LinkedIn gets it as typed, SEEK gets "All " before it, the on-site places are its words, `placesOf`). "Also read SEEK and LinkedIn in my own Chrome" (`my_chrome`, `jobsearch/chrome_agent.py`): Claude Code started with `--chrome` drives the member's everyday Chrome through the Claude in Chrome extension, in its coloured tab group; told to pick an already signed-in Google account, never type a password or code, only read. Only a one-line `tabs_context_mcp` test was run; never a real scan. Matches are a list beside the open role with a figures strip, search, sort and fit rings (`.jobs-split`); seen by type check only, never in a page.
- **Since 2026-12-17**: the everyday-Chrome scan goes through the MidSentence Jobs extension (`chrome-jobs/`, `jobsearch/profile_scan.py`), and SEEK's move to au.seek.com is followed in the extension, the scans and posting extraction. Chrome closing mid-scan keeps the roles already found. Shortlisted shows each job's match score and pills for job description, custom resume, cover letter and research.
- **Writing goes on without the page** (user, 2026-12-17: "generate custom resume should continue to work even when i switch tabs"; `hosted/src/writing.ts`, `WriteWorkflow` in `index.ts`, `GET/POST /api/writing`, `jobs/running.ts`): an application's cover letter (and its chat edits) and custom resume are written by a Cloudflare Workflow (`midsentence-write`), so a tab switch, a reload or a closed page does not stop them and several jobs go on at once; one run for each job and kind, its state in `midsentence_settings` as `writing:<user>:<kind>:<id>`, never the words. A letter takes about 2 to 3 minutes (up to six drafts, each judged; saved only at the end). An interview research search runs on the companion (one at a time); the device remembers which one (`ms.research.searches`) and its report waits for review, also after a reload, until it is saved or discarded, or the companion restarts. Research is always shown as its PDF, never as words (user, 2026-12-17; `ResearchPdf.tsx`): a new report, the saved one and earlier versions (`research-history?version=N&file=1` gives the PDF kept with one). The pills in the list show what is being made. Run on a local copy with the free Llama, and in headless Chromium with made-up answers.
- **Scan buttons and the salary filter** (user, 2026-12-19; `ScanPanel` in `JobsScreen.tsx`): the scan button reads "Scan next (N) companies" (N = the batch the queue would hand over, "and job boards" when those are due), and "Continuous scanning" (`ms.scan.continuous`) starts batch after batch until the scan queue is done; the page hands over each batch, so it must stay open (a reload carries on); Stop scanning, a failed scan or a batch that does not shorten the queue ends it. Matches' "Minimum salary" compares only stated pay: a role with no salary always shows. Continuous scanning ran for real 2026-12-19 (471 companies, 8 matches kept); its closing message now totals the batches and matches (`ms.scan.tally`; it used to replace each batch's count, which read as nothing found), and a match kept today is tagged "Found today". The rest built and type-checked only. Continuous scanning also looks up careers pages (user, 2026-12-19: "ai should figure out how to do it"; `lookUp` in `ScanPanel`, `needsLookup` in `queue.ts`): once the queue is empty the writer looks up 20 employers with neither a feed nor a careers page (the same job as Companies' "Find careers pages", not searched in the last 30 days), saves what it finds and scans those, round after round; it stops when a lookup gets no answers. One press of "Scan next (N) companies" does it too: the batch, then one lookup round of 20; with nothing to scan the button reads "Look up next (20) careers pages" and scans what the round found. Never run. A kept careers-site recipe that lists no roles is learned again by the model (`visit` in `jobsearch/sites.py`, at most every `RELEARN_DAYS` 14, stamped `relearned` in the recipe; the new one replaces the old only when it lists roles; unit test with a made-up site). Scan timers were reset for the owner on 2026-12-19 by clearing `last_checked` and the `site:` stamps (backup in `data/scan_reset_backup_2026-12-19.json`). Stop scanning (and Stop on a company lookup or research) answers at once (`Scans.stop` in `jobsearch/runner.py`): the job is marked stopped and its work ends in the background at its next step, with no new model call (it used to wait for the page or model call in hand, and a stop during scoring was ignored); a new scan is refused for the few seconds the old one takes to close. Unit tests only; the companion must be restarted to have it. Seen 2026-12-19: with SEEK, LinkedIn and the government boards switched off a scan opens no visible Chrome (feeds are plain requests; careers pages are read in a hidden browser, always hidden while a signed-in Chrome profile is chosen).
- **Job descriptions keep the site's layout** (user, 2026-12-19: "well formatted... exactly how it was in the job site", "ai should not introduce extra info"): no model touches them. `clean` in `jobsearch/feeds.py` turns a feed's markup into lines: a paragraph a line, `## ` a heading (also a paragraph that is only bold words), `- ` a list item (it used to flatten a posting into one line); Lever postings now include their lists and closing, Ashby its HTML. The extension's `postingText` marks headings the same way (reload the unpacked extension to have it). `jobDescriptionPdf` draws bullets with a hanging indent and room around headings and lists. The 13 feed roles already kept were read again from their feeds and rewritten in the database (old text in `data/jd_backfill_backup_2026-12-19.json`). One PDF made in node and looked at; not seen in the page. Roles from boards that kept only a card's line have nothing to lay out.
- **A match's fit note is two cards** (user, 2026-12-19: "separate match detail and gap", "i see negative space"; `fitParts` in `jobsApi.ts`, `.job-fit-parts`): "Why it matches" and "Gap" side by side across the detail. The scorer (`scoring.py`) now answers `match` and `gap` apart, kept in `fit_reason` with the gap after a line "Gap: "; an older note is cut at its first sentence about a gap. On a wide screen the PDF takes the room the panel has left. Each role keeps when it was first kept to the second (`found_at`, migrations/job_found_at_2026-12-19.sql, the roles of one save sharing it; rows from before got the order they were added in; user, 2026-12-19: with only the day known the same roles stayed on top). The default order puts what was kept in the last day on top, the latest save first and best match first within one save, then the rest by match (user, 2026-12-19: "most recently found should get bumped to the top"; the option reads "Newest finds, then best match"). The status chips over the list (New, Interested, Not interested, All) are icons with their counts on one line, the name as hover text (user, 2026-12-19: they wrapped to two lines), and the Filters fold shuts even while a filter is set (`ms.jobs.filters`). Matches can be ordered that way, plain Best match (user, 2026-12-19: "best match filter disappeared"), Recently posted (undated roles last), Recently found or Company A to Z, kept on the device (`ms.jobs.sort`). Seen in headless Chrome with the owner's matches (the PDF itself does not draw there).
- **A scan or lookup the companion no longer knows ends at once** (user, 2026-12-19: "Looking up OpenMarkets... (1 to 5 of 20)" stood for an hour: the companion had been restarted and the lookup died with it, while the page went on showing its last step): a 404 for the job's state stops the waiting with a line saying the companion was restarted (`gone` in `ScanPanel`; `call` in `jobsApi.ts` puts the status on its error), and on opening the page a careers page lookup still running is picked up like a scan. Built only; not seen in a page. **The whole scan log can be opened** (user, 2026-12-19: "i no longer see the logs that say it found the way to access the listing"): the progress strip shows the last 6 lines and, under "Whole log", all of them; a site whose job list could not be found now says so, and the careers-sites summary says on how many sites the way was already known (those log nothing else: a line about working a site out appears only the first time). **Scan log lines are written for a person** (user, 2026-12-19: "make these human friendly, i dont understand what they mean"): no "recipe", "aligned", "repository", "pre-score" or "by code" in what a scan logs (`runner.py`, `sites.py`); a line says what happened and what it means ("Before starting: saved the instructions for 20 careers sites to the project files...", "Result: 12 new roles fit the search. The 8 closest to the resume went to the AI model..."). Lines about something left out keep the word "skipped": the page picks those up for its notice.
- **Tokens and estimated cost of a scan** (user, 2026-12-19: "track estimate api costs for the scan and show it there", "token count and estimated cost"): each scan, careers page lookup and research job keeps a meter (`usage` in its state: calls, tokens in and out, dollars; `meter` in `Scans.start`). Exact from Claude Code (the closing `result` of its stream, `usage_of`/`take_usage` in `scripts/claude_bridge.py`; web lookups now run with `--output-format json` for the same figures) and from Ollama (its token counts, no cost); Codex gives none, so those calls count about four characters a token with no cost and the page says "about". The cost is Claude Code's own `total_cost_usd` at API list prices: what the work would cost on the API, not a charge on a subscription. Shown as a pill in the progress line, in the closing message, and totalled across a continuous run. Reading a signed-in Chrome through Claude Code is not counted. Unit test with stand-in writers; the JSON shape was checked with one real one-word call. Never seen in a page; needs the companion restarted.
- **Careers sites, fixed** (user, 2026-12-19: "searched direct employer sites for common jobs like software but yielded no matches"). Measured on the owner's 132 careers sites: 94 listed nothing (the model saw only the landing page and guessed a selector it never checked), and the roles that were listed carried only a title, which the pre-score puts at 30, under the cut-off of 35, so none reached the model (4 matches ever). Now (`jobsearch/sites.py`): a kept recipe is tried first, in every frame and after scrolling; else the list is found **by code** from the shape of the links (`job_group`, `explore`: links grouped by their address pattern, the group that reads like job titles, following "View all jobs" or a job system's link one step); only then is the model asked, and asked once more with the list page's own links when its first answer lists nothing. The list's own search box is used ("software", "developer"; `search`, `listed_now`), since big employers open on every job in the world. Each role past the title rule is opened and read (`detail`, `SITE_READS` 10 a site), so the pre-score and the model get the posting; one whose first 3,000 characters name none of the member's places, country or "remote" is left out. Run without a model against the 111 real sites that are not a government board: 54 list roles (14 found by code, 44 searched), 103 roles from 35 sites reach scoring with their descriptions, 53 still list nothing (those go to the model). The job description PDF shown in the page carries no link to the posting (user, 2026-12-19: a link inside an embedded PDF opened in the app's own window; `link` false in `jobDescriptionPdf`); the downloaded copy keeps it and every link of the page itself opens a new tab. Links inside a research PDF shown in the page still open in place. "Read the posting again" over a match's PDF (user, 2026-12-19: "a button to re-read JD"; `rereadPosting` in `hosted/src/companion.ts`, companion `POST /jobsearch/posting`, `sites.read_posting`): the companion opens the role's kept address in a hidden browser and the words replace the description, by code only; with no companion, or nothing read, the Worker's plain request (`extractPosting`) is tried; under 200 characters nothing is changed. Needs the companion restarted. **Careers-site roles outside the search area are left out** (user, 2026-12-19: "finding and listing jobs outside australia such as the arm ones"; `stated_location`, `posting_place_ok` in `jobsearch/rules.py`): the place a posting states ("Location: ...", or the label and the place on the next line) decides by the same rule as every other source and is kept as the role's location; with none stated the posting must name one of the member's places, or their country in its first 3,000 characters (a bare "remote" no longer passes). Checked against the owner's 19 careers-site matches read again: the 12 abroad or in another city are refused, the 7 in Sydney pass. A SEEK or Glassdoor posting (and a LinkedIn one its public address does not give) is read again in the member's own signed-in Chrome through the MidSentence Jobs extension, the profile chosen in Search settings (`my_chrome_profile`, sent by the site; `in_chrome` in the companion's `/jobsearch/posting`, a one-off `profile_scan.Session`; user, 2026-12-19: "it shouldnt be blocked because we use my chrome"); it opens a tab in that Chrome. Never run. A LinkedIn posting is read again at LinkedIn's public posting address, which needs no sign-in (`LINKEDIN_JOB` in `sites.py`; 11 of the owner's 13 LinkedIn roles kept with no description were filled that way, 2026-12-19), by the companion only; a role kept with a search link has no posting to read and the page says so (a LinkedIn search page had been saved as Audinate's description). A site's refusal is never a description (`refused` in `sites.py`, `REFUSED` in `hosted/src/companion.ts`: SEEK's "you have been blocked" page had been saved by Read the posting again); SEEK and LinkedIn cannot be read again that way and the page says so. **Three lookups with no careers page and the employer leaves the list** (user, 2026-12-19: "if we cant find the career page 3x remove the company from the list"; `lookups` on `midsentence_companies`, migrations/company_lookups_2026-12-19.sql, in `/api/jobs/companies/batch`): a save that brings a later `site_checked` for an employer that still has neither a feed nor a careers page is one more lookup that found nothing (finding either sets it back to 0); at 3 the row is deleted from the member's list, by itself, and the save answers `removed` with the names, which the page says. Its slug is kept in `nocareers:<user id>` (settings) so a scan or the starter list does not add it again; typed in by the member (`manual`), or arriving with a feed or a careers page, it is. Lookups of one employer are 30 days apart (`needsLookup`), so the third comes about two months after the first; those looked up once before today started at 1. The starter list and the project's files keep it. Unit test only. **Employers that never list a fitting role are flagged** (user, 2026-12-19: "find roles 8 weeks, and if there is no match... flag the company for potential removal from our list (but remain in the repo)"; migrations/company_watch_2026-12-19.sql, `flagged` in `jobs/queue.ts`): each company keeps `first_scanned`, `scans` (one more whenever a batch brings a later `last_checked`) and `last_role` (the last day a scan of it found a role past the title and place rules, stamped by the companion, or a match of it was kept). Scanned for 56 days and at least 4 times with no such role, it is tagged "No fitting roles in 8 weeks" in Companies (a checkbox lists them), is read every 90 days instead of every few, and has Keep watching (`POST /api/jobs/companies/<id>/keep`, the 8 weeks start again) beside Remove. Nothing is removed by itself, and Remove takes it off the member's list only: `config/careers_sites.json` and the starter list keep it. A changed search (keywords, places, country, title words) starts every employer's 8 weeks again. Counting began 2026-12-19 (no history of earlier scans was kept), so the first flags can appear from mid-February 2027. Unit tests only; never seen in a page. **Postings outside the search area are not opened twice** (user, 2026-12-19: a scan "seems stuck" on employers whose job list is already known; `jobsearch/elsewhere.py`, git-ignored `data/jobsearch/elsewhere.json` on the companion's computer): knowing where a site lists its jobs saved only the model call; every fitting title's posting was still opened and read on every scan, and the ones abroad, never kept, were read again each time (Aiven 17, Amazon 15). A posting refused for its place is now remembered by its key for 60 days and skipped, and forgotten when the search area changes. The step line names the posting being read ("posting 3 of 12"). Run for real without a model on 8 sites: 98 s the first time, 46 s the second. Needs the companion restarted. **Several careers sites at once** (user, 2026-12-19: "increase job search threads"; Search settings "Careers sites read at once", `scan_threads`, default 4, 1 to 8; `read_sites`/`site_reader` in `runner.py`): after the boards, the careers sites of a scan are shared out among that many threads, each with a hidden Chrome of its own (a Playwright page belongs to the thread that opened it), each on a different employer; with 1 they are read one after another in the profile's own browser as before. Scoring sends 3 requests to the writer at once (`SCORE_THREADS`; one at a time with an Ollama model). Feeds were already 32 at once; a signed-in Chrome stays one tab. Found while building it: the page was closed before a site's postings were read, so no posting was ever read in a scan (the real cause of title-only roles); it now stays open, 20 postings a site (`SITE_READS`), and a consent or chat frame no longer wins over the page's own words. Run for real without a model: 8 sites, 4 at a time, 75 s. Stop and the time limit were not tried with threads. Needs the companion restarted. A role whose posting cannot be read is never kept (user, 2026-12-19: four Arm roles had an empty job description: `detail` took the first main part of the page, which was empty there; it now takes the longest, waits for late text, and a role still unread is skipped and tried by a later scan). The place rule is loose (a posting in Finland that mentions Australia passes; the model scores it down). Never run inside a real scan; the owner's careers-site timers were reset for it (backup `data/scan_reset_backup_sites_2026-12-19.json`). Needs the companion restarted.
- **Careers-site recipes are in the repository** (user, 2026-12-19: "would that information be stored in the repo? it should"; `config/careers_sites.json`, `jobsearch/recipes.py`): one entry an employer by slug (careers page, jobs list address, link selector, the model's note, the day learned). A scan writes each recipe it learns or re-learns there, and an employer with no recipe of its own (`site_how`) starts from the file's, so nothing is learned twice. Seeded with the 74 recipes the owner's scans had learned. Every scan first checks the member's list against the file and brings both to the latest (`recipes.align`, user, 2026-12-19: "can it check and align", "use whatever is latest info"): the later day wins (`learned`/`relearned`, stamped on every recipe from now), a recipe only one side has goes to the other, with no day to tell them apart the list's stays, and notes a person wrote in `site_how` are left alone; what the list takes reaches the database with the scan's results, and the scan's log says how many went each way. The companion only writes the file: committing it is a separate step (`git status` shows it changed after a scan). Tests write to a temporary file (`backend/tests/conftest.py`). Needs the companion restarted; never run in a real scan.
- **Model for scanning** (user, 2026-12-19: "a model override setting for job search so we can use open weight models too"; Search settings, `scan_model` = `ollama:<name>`, `jobsearch/openmodel.py`): an open-weight model in the Ollama on the companion's computer (listed as `open_models` in `/jobsearch/profiles`) scores the roles (three a request) and learns careers-site recipes in place of the writer; pills then read "Ollama (qwen3:14b)". It has no web search, so careers page lookups, interview research and reading a signed-in Chrome stay with Claude Code or Codex. A scan is refused with the reason when Ollama is off or lacks the model. Unit test with a stand-in for Ollama only: Ollama was not running, so never run with a real model, and the scores have not been compared with Claude's. Needs the companion restarted.
- **The model a scan runs on** (user, 2026-12-19: "a pill showing what model is running"): a "Running on" writer pill in the scan's progress line, for scans and careers page lookups. The site's relay adds `by` to the answer that starts a job (`modelLabel` in `hosted/src/companion.ts`; the page keeps it by job id, `ms.scan.by`), and a companion started since says it in every state (`by` in `Scans.start`). A model changed in Companion settings is used from the next batch or round, not the one running. Never seen in a page.
- **Which model judged a match** (user, 2026-12-19: "a pill on which ai model found the job"): the scan stamps each scored role `scored_by` ("Claude Code (sonnet)", "Codex (gpt-5)"; `scored_by` in `jobsearch/runner.py`, column on `midsentence_jobs`, migrations/job_scored_by_2026-12-19.sql, run on the live database), shown as a "Matched by" writer pill in the role's details. Roles kept before, or kept by the pre-score alone, have none. Needs the companion restarted; never seen with a real scan.
- **Matches are three panels** (user, 2026-12-19: "three panels side by side"; `.jobs-split.three`, `.jobs-pdf`): the list, the role (title, score, the buttons with words, Why it matches, Gap, Notes always open), and the PDF in a panel of its own filling its height; "As text" is gone. The bars between the panels are dragged to resize them (`PaneBar`, arrow keys too, a double click resets; widths kept on the device as `ms.jobs.panes`; a drag was run by script in headless Chrome). The role panel must stay `position: relative`: made static, its blurred backing covered and blurred the whole window (user, 2026-12-19: "the job list is now blur"). From 1300 px wide; narrower, the list stays left with the role over its PDF; on a phone the role then the PDF. Seen in headless Chrome at 1700, 1150 and 420 px with the owner's matches (the PDF itself does not draw there).
- **A match's job description is a PDF** (user, 2026-12-19: the words were hard to read; `MatchDescription` in `jobs/DocumentPreview.tsx`): a scan brings only the posting's words, so the page makes the PDF from them (`jobDescriptionPdf`, as a shortlisted job keeps) and shows it in the match, with Open PDF, Download PDF and the words folded under "As text". Built and type-checked; not seen in a page.
- **Reported interview questions** (user, 2026-12-18: the research must "extract as much leaked interview questions as it possibly can because they will be used in the bespoke questions"). A research search on the companion is now three web searches at once (`finder.interview`): the briefing (`config/interview-research.txt`) and two that only collect questions (`config/interview-questions.txt`, sites in `QUESTION_SOURCES`). Each question is a line `@question | kind | question | role, stage, year, place | address`; code, not a model, removes repeats, drops those with no source and puts the rest in the report (`MOST` 170,000 characters, each kind keeping its share). The site keeps the report's own words (`made` in `jobFile`), not the text read back from its PDF, which lost headings and markers. The question writer used to read only the first 9,000 characters, which ended before the reported questions: `hosted/src/reported.ts` now takes them out, ranks them (several sources, this job's title, recent years) and writes each one as a practice question (`writeReported`; up to 40 a group, 10 with the free Llama), never dropped by the last step. Groups: Reported questions (behavioural, technical) and, only when the research holds some, Reported coding questions and Reported design questions (`REPORTED_GROUPS`). Other groups and the interviewer get `researchExcerpt` (reported questions first); letters get the research without the question lines. The site asks for a companion whose `/health` says `interview_research: 2`. Run once for real (Atlassian, Claude Code sonnet): 16 minutes, 886 questions, 20 coding ones written in 27 s; Glassdoor gives only snippets, Reddit and Fishbowl were blocked. Not run through the live site.
- **Check updates** (user, 2026-12-22: "anything new... did anyone get hired, new interviews, offers like salary, rejected, whats their comment"; Shortlisted, Research, at the top; `jobsearch/updates.py`, `config/interview-updates.txt`, `hosted/src/researchUpdates.ts`, `jobs/ResearchUpdates.tsx`, `jobs/updates.ts`): two web searches on the companion for what was posted since the last research or the last check, whichever is later (`GET /api/applications/<id>/research-updates`; the check's date and the last 80 reports shown are in `midsentence_settings` as `updates:<user>:<application>`). Each report is a line `@update | kind | date | what | comment | role | address` (hired, offer, rejected, interview, salary, news); code drops what is old, has no source or was shown before. Seven days before that date are still looked at (`OVERLAP`; posts turn up late), kept only when their page is not in the research. The searches get the company, title, dates and reports shown before, never the research itself (it may hold the member's notes). Findings wait as cards; Add to research puts them in the research as "# Updates since ...", before Offers and rejections, as a new version, and new questions reach Bespoke Questions; Discard remembers them too. Nothing new counts as a check by itself; a check whose search failed does not move the date. It shares the research's one-at-a-time slot, and the site asks for a companion whose `/health` says `interview_research: 3`. Run for real twice outside a page (Atlassian, Claude Code sonnet): 5 to 6 minutes, 29 and 42 reports, about $1.40 to $1.80 at list prices; five quotes and figures checked on Blind were all there. Blind is read in full; Glassdoor gives snippets, and Reddit, Bowls, Fishbowl and Indeed refused to be read. Seen in headless Chromium with made-up findings; never run through the live site and a real companion.
- **Pages left open across a deploy** (user, 2026-12-17: "Failed to fetch dynamically imported module"): `pnpm --dir hosted run deploy` first runs `scripts/keep_assets.mjs`, which keeps the files of earlier builds in git-ignored `data/site_assets` and sends them along for 14 days. A part that still cannot load says to reload the page (`main.tsx`).
- **Coding and system design practice** (Live Interviews tab, `practice/technical/`, `hosted/src/technical.ts`, `POST /api/practice/technical`): a timed round in five phases with a code editor (Python and JavaScript run the examples in the browser) or a whiteboard, then an assessment out of 20. Two variants (user, 2026-12-18: "duplex, or delayed coaching (where delayed can run on the 4090's normal companion)"), chosen before the start (`ms.technical.mode`; Live voice by default when it is running): **Live voice** (`openDuplex`, needs the duplex model) and **Turn by turn, with coaching** (`turns.ts`, the same shape, so `RoundSession` in `session.ts` runs either): the companion's face and voice or the device's speak, the microphone is ignored meanwhile, `ear.ts` hears when the candidate talks, and the reply comes after a 4 s pause or only on Reply; each reply brings a written coaching note (`coach`, never spoken, kept out of what the interviewer reads, saved with the review); the clock stops while a reply is prepared. With the live voice the interviewer presses and cuts in unasked (user, 2026-12-21: "the duplex is supposed to give suggestions, make things stressful. give hints"; lobby "Interviewer cuts in", `ms.technical.pressure`: after 40 s of quiet by default, 90 s, or only when spoken to): the page's timer sends the work as it stands with `pressure`, `nudge`, `quiet` and `unchanged`, and `interviewInstructions(..., live)` asks for one blunt line, a suggestion on a specific line, an unasked hint, an edge case, the time left or an added constraint, never the solution; replies in that mode also press and hint unasked. Each cut-in is a writer request (about 55 neurons on the free Llama). Instructions unit-tested; never run with a model or a voice. Both rounds can always be opened (`practiceRounds`); one that the job's research does not confirm is marked General practice. Seen in headless Chromium with a made-up microphone; the prompt, Whisper and the cloned voice run once on a `--text` companion (replies in 3 to 4 s). Never with the face, a real person or an iPhone.
- **LeetCode problems** (user, 2026-12-25: get the problems LeetCode lists for the job's company into Bespoke Questions, with a coding interface where the interviewer interrupts over mistakes; "it doesnt need to be duplex at all. we can support both modes"). *Collecting*: Shortlisted, Research, "LeetCode problems" (also started quietly by Search interview reports when nothing is kept yet). The page asks the MidSentence Jobs extension (1.7.1, `chrome-jobs/leetcode.js`, event `ms-leetcode`, access to leetcode.com), which reads LeetCode's own `/graphql/` from a tab in the member's signed-in Chrome: `companyTags` (all companies), `favoriteQuestionList` for `<slug>-all` and its thirty-days, three-months and six-months lists, then ten statements a request, 400 ms apart, at most 1,000 problems. No companion is needed. Signed out the lists come back empty, and probably without Premium too (only signed-out requests were tried). The judge's hidden tests are not in the backend: the examples in the statement are the tests. **One copy a company, shared** (user, 2026-12-26: "just pull from the db instead", expiring after "like 3 months"; `hosted/src/leetcode.ts`, `/api/applications/<id>/leetcode`): in `midsentence_settings`, `leetset:<company>` (name, day, who brought it: never shown), `leetpart:<company>:<n>` (the compressed parts) and `leetcode:<user>:<application>` (which company a job practises from). While it is under 90 days old the extension makes one small request (the member must still be signed in to LeetCode and see the list) and the page takes the site's copy; after that the next who asks collects it again, for everyone. A list LeetCode cut short is shared for one day. Deleting a job leaves the copy. Not in `midsentence_job_files`, whose CHECK takes only `context` and `job_description` (it refused every save at first; tests load `schema.sql`, never a table written by hand). *Practising*: Bespoke Questions, LeetCode problems (`LeetCodeProblems.tsx`: search, difficulty, asked lately; shown when practising for a job) opens the coding room with the statement beside the editor (`Statement.tsx` draws only listed tags; never put LeetCode's markup in as HTML). `technical/leetcode.ts` turns a statement into a challenge: how to call it (lists, trees, classes, changes in place), its examples, any-order answers. Kinds that need LeetCode's own judge have no tests here and are read by the interviewer. *Mistakes* (`technical/mistakes.ts`, both modes, all coding rounds): the examples run 2.5 s after typing stops; after 3 mistakes (or 5, or never; "Interviewer cuts in") the page sends `cut: 'mistake'` and the interviewer asks "Do you think ...?" about that line. Half-typed syntax, an untouched starter and a runtime that did not start never count; passing more examples clears the count; at least 45 s between two. Code that cannot run here is looked at by the writer (`cut: 'watch'`), silent when nothing is wrong. *Clues*: `stuck` (minutes without progress, failed runs, clues asked for) sets how much is given, from hesitating (0) to naming the first step (3). *Python* is now Pyodide (whole CPython; MicroPython refused `s[::-1]`, Counter and typing) in a sandboxed frame's worker, a classic worker on purpose (Chrome loads no module worker from a blob there); about 4 MB compressed, fetched when a Python editor opens. Tested: the real extension and the built page in headless Chromium against a made-up LeetCode, site, writer and compiler service (`backend/tests/test_leetcode.py`), with Python, JavaScript and TypeScript really running; the parser on 38 real problems. Never run against a signed-in LeetCode account by a test, with a real model's interruptions or clues, with a real voice in either mode, or on an iPhone.
- **Every language in the coding room** (user, 2026-12-26: "select any programming language... give me a template... compile and run tests"): a language list in the lobby and over the editor, also mid-round (each keeps its draft; `ms.technical.language`). Starting code is LeetCode's own, else made from the signature (`template` in `technical/drivers.ts`). Python, JavaScript and TypeScript (types taken off with `sucrase`, never checked) run in the page. C++, C, Java, Kotlin, Scala, C#, Go, Rust, Swift, Ruby and Dart are compiled and run by Compiler Explorer (godbolt.org), PHP by Wandbox (wandbox.org) (`technical/remote.ts`): free public services with no key, called by the browser, which **receive the code**; the page says so. `drivers.ts` puts the solution and its examples in one program that prints `@@ms <example> <answer>`; `remote.ts` reads that and counts error lines in the solution. Those run 6 s after typing stops, at most every 15 s, or on Compile and run; a service that fails or is busy never counts as a mistake. "Other" is read by the interviewer only. Checked on the real services 2026-12-26: five LeetCode problems in each of the 12 languages, plus a compile error, a crash and an endless loop. Seconds a run: most 1 to 10, Kotlin, Scala and Go up to 30 when the service is cold. Compiler ids are fixed in `GODBOLT`: one the service retires must be replaced there (`https://godbolt.org/api/compilers`).
- **Coding submissions are kept** (user, 2026-12-26: "save bespoke coding submission history"; `hosted/src/codinghistory.ts`, `/api/practice/coding`, `technical/Submissions.tsx`): every run asked for, the first version that passes at a pause in the typing, and the end of a round with its assessment (score out of 20, summary, next step; the conversation is not kept). Kept a problem and a member, not a job, in `midsentence_settings` as `coding:<user>:<problem>` (LeetCode's slug, or `practice-<name>` for the built-in challenges), so removing a job leaves them and another company's copy of the problem shows them; 30 a problem, the same code and language counted once. "Submissions" in the lobby and under the editor shows each with its result, puts it back in the editor (Use this code) or deletes it; the LeetCode list says Solved or Tried. Not shown in Progress. System design rounds are not kept. Tested with the real table definitions and in the browser test; never on the live site.
- **Company list** (user, 2026-12-16): the Job Hunt page (a Claude artifact, "Jon's Job Hunt", its `companies` collection) held 1,394 employers, 458 with a public job feed, built up by a Claude task that grows it about 25 a run from the boards, funded startups, government agencies and software-heavy employers, then probes a feed address and checks it belongs to the company. Exported as a CSV and turned into `frontend/public/companies_seed.json` (public, no notes) by `scripts/import_companies.py`; the Companies tab's "Add the starter list" copies it into a member's own list. The owner's account (user 2) got all 1,394 rows with their notes through `data/companies_import.sql` (git-ignored). Scans add every employer they see (`Found in a scan`) and look for a Greenhouse, Lever, Ashby, SmartRecruiters or Workable feed for those with none, 10 a scan. Run against test data only.
- **Master resume and Tailor my resume** (user, 2026-12-16; `hosted/src/tailor.ts`, `jobs/TailorResume.tsx`, `/api/tailor/<job|app>/<id>[/questions|/answers|/write|/chat|/resume|/undo]`,
  table `midsentence_tailored`, migrations/tailored_2026-12-16.sql, one row a job, owner `job:<id>` or `app:<id>`): the
  Profile resume is the master. On a match or an application, Tailor my resume first asks (`resumeGaps` in `coach.ts`) about
  what the job wants that the master does not show; only the answers, stories and projects may add a fact ("I haven't"
  sends "No": never claimed). Then `tailorResume` writes the copy with every change (added, reworded, moved, removed, cut,
  and from where) and may ask more questions; the conversation revises it (12 versions kept, Back one version, Edit by
  hand, a line diff against the master or the version before). The member's writers, then Llama. Applying moves a role's
  copy to the application and makes it the resume sent (`resume_name` "Tailored for <company>"); undo moves it back. The
  practice coach and the interviewer still read the master. The member gets **documents, not text** (user, 2026-12-16: the
  text forms are for the AI only): the writer marks the resume (`#` name, `##` section, `###` "Role | Employer | dates", `-`
  bullet), the dialog shows it as a page and Download Word builds a .docx in the browser (`documents.ts`, `docx`; A4,
  Calibri; opened cleanly in Word). Research reaches the member as a PDF, shown in the job and kept for download (up to
  1.4 MB): one uploaded as Word or text, typed, or kept before as words only is made into a PDF in the browser (`jspdf`) and
  sent with its words (`text` on `/api/applications/<id>/file`); its words are not shown. Tests with stand-in writers; seen with made-up data in headless
  Chromium (wide and phone size). In use on the live site since 2026-12-16. An application's custom resume is written into the master's own Word file (`hosted/src/resumeTemplate.ts`: the original DOCX kept in `midsentence_resume_files` when it is uploaded in Profile; one saved before 2026-12-17 has only its text and must be uploaded again).
- **Job search** (user, 2026-12-15; all five stages built, see Jobs tab above). Each member's tracked companies,
  the roles their scans found and the jobs they applied to: tables `midsentence_companies`, `midsentence_jobs`,
  `midsentence_applications` (`hosted/migrations/jobs_2026-12-15.sql`), routes in `hosted/src/jobs.ts` (`/api/jobs`,
  `/api/jobs/batch`, `/api/jobs/companies[/batch]`, `/api/applications`). **Strictly per member** (user, 2026-12-15: no
  user may see another's interview): every query filters on the member's `user_id`; `hosted/test/jobs.test.mjs` checks a
  second member cannot read, change, delete or apply from the first one's rows. A role is kept once by its tidied address
  (`jobKey`); a refresh never overwrites the member's status, notes or cover letter; roles leave the list 14 days after
  posting (or after being found when the site gives no date, shown as "Posting date unknown"), except applied ones.
  Applying copies the job description and the resume in use into the application. Every member starts empty (user,
  2026-12-15: the Job Hunt page's searches are not imported). Plan for the rest: (2) the companion scans
  (job feeds in Python, Workday and sites through Playwright in a selectable MidSentence Chrome profile, a code pre-score,
  a model only for the fit of roles past it), (3) Scanned Jobs tab, (4) Bespoke Questions and Progress per application
  (`application_id` on the midsentence_ tables), (5) careers-site recipes learned once by a model and reused by code.
  Tried only in tests (node:sqlite standing in for D1); the migration has not been run on the live database.

### Who does each job (user, 2026-12-11)

The site chooses, first choice then fallback: **LLM** = the companion (Claude Code or Codex), then the free Llama;
**face** = the companion, then her still picture; **voice** = the companion (Kokoro on the machine that hosts it), then
the device's speech. Paid cloud models (OpenAI, Claude) are called by the site with its own keys and only when someone
picks them; they are never the default and their keys never go to a rented machine.
**Jobs split between machines** (user, 2026-12-12): while a device holds a rented machine, the face, its voice and the live
voice stay together there (the live voice feeds the face on that machine); the lines (Claude Code) are always written by the
device's own companion (the PC for the administrator), never a rented one; hearing goes where the device chose (`hear:<device>`
in `midsentence_settings`, `GET/POST /api/companion/hear`; default since 2026-12-13 a rented GPU when one is held, else the
PC (a text companion hears on the processor, slowly), falling back to the other when the chosen one is off). `target(env, who, job)` in `hosted/src/companion.ts`. The companion box's In use now names the machine for each job and
shows a Your PC | Rented GPU switch for Hearing only when both are connected. Never run against a real rental with the PC on.
The header then shows one chip a machine (PC or Paired, and GPU) naming its jobs; a tap opens Companion settings. A
companion paired by code may run beside a rented machine: claiming a code no longer lets go of the rental (`release(...,
pairOnly)` in `pair.ts`, `paired` in `GET /api/pair`), and the Pairing panel lets go of each on its own.
Then (user, 2026-12-12, same evening) any number of companions: "+ Add companion" in the header opens a panel with your PC
(started by its link when not running), the rented GPUs (`takeRentedMachine`) and a pairing code (up to 4 paired ones held,
`MAX_HELD`). The site keeps a choice per job (`jobs:<holder>`: `write`, `hear`, `face`; `GET/POST /api/companion/jobs`, which
asks each companion's `/health` for what it can do); In use now shows a switch per job among those that can do it (lines:
Claude Code and never a rented machine; face: one with a face) and Remove for each. The header shows a chip per companion
once there are two. **Connections belong to the member, not the device** (`holderFor(user id)` in `pair.ts`, was the
session cookie's hash): every device signed in to the account uses the same companions, a rented machine the account holds
loads its face on any of them, and only another member is asked about eviction. Never run with real companions in a page.
Practice scoring follows the same rule: `companionCoach` (`hosted/src/companion.ts`) walks the member's writer order (see
Writers: their companion's Codex or Claude Code, then their own API keys) and `attempt` falls back to Llama when all fail (response field `coached_by`). When Llama does a job the companion
could have done, the answer carries `fallback_reason` (`whyNot` in `index.ts`: Disconnect pressed, no companion for the device, or the
error) and the page shows it with the scores, the advice and after Regenerate. `/ask` through the tunnel answered in about 2 s (operator key, 2026-12-12).
The header's Connect companion uses the address saved on that device (`midsentence_companion_address`, default
`http://127.0.0.1:8766`; edited at the foot of the companion box, which the gear button opens by tap on a phone). The
companion still listens on 127.0.0.1 only.
Voice order the user wants (2026-12-11): the companion's voice (they want Qwen TTS cloned from a sample there; not built,
it is Kokoro today), then Kokoro on the device, then the system voice. On by default, phones too (the user asked;
off only where the device asks to save data; in the Voices panel of Companion settings, `midsentence_browser_voice`): Kokoro `bf_emma` made in the browser
(`practice/kokoroVoice.ts` + `kokoroWorker.ts`, `kokoro-js`) ahead of the device's speech. Measured in headless Chromium
on the 32-core PC without the graphics card: 5.8 s to make a 2.4 s sentence, so it mostly gives way to the device's voice
(first sound must come within 3.5 s; after two misses in a row the system voice takes over for the visit). The system voice never picks Apple's novelty and
Eloquence voices (Rocko, Grandpa, Eddy...; user, 2026-12-12: "only a robotic voice" on an iPhone) and prefers an Enhanced or
Premium one, then Daniel, Samantha and the like (`pickVoice` in `speak.ts`); the (i) names the device voice and why Kokoro
is not speaking there (`browserVoiceNote`). Kokoro in the browser (user, 2026-12-12, iPhone): starts downloading when a question opens, makes one
short line before saying ready (the first run is the slow one), gives way to the system voice for a line that misses 3.5 s and
only for the visit after two such misses in a row, and plays on one audio clock started by a tap (`pageAudio` in
`phoneAudio.ts`, shared with the companion's /speak). A device voice can be chosen in the Voices panel (`ms.devicevoice`);
an iPhone's Premium or Enhanced voice is recognised by its address (com.apple.voice.premium...), not its name. The (i) shows
the model's download (`x of y MB`); two minutes with no progress and it gives up and says where it stopped (`STALL_MS`). Engines are tried in turn: the graphics
chip on a computer that offers `navigator.gpu` (WebGPU, fp32, 326 MB), then the processor (q8, 92 MB); one that fails is
skipped on that device for a week (`ms.kokoro.broken`), and so is one the page died while setting up (`ms.kokoro.settingup`).
Never the graphics build on a phone: it crashed Safari on an iPhone 14 ("A problem repeatedly occurred", user 2026-12-12),
whose processor build also never finished setting up. So Kokoro in the browser does not work on that iPhone; its good voice
is the companion's. The WebGPU path never finished loading in the headless test.
A member can store a GitHub token (`/api/interview/projects/github`, sealed like the rental key under `github:<user id>`
in `midsentence_settings`) so the site can read the README of their private projects; it is never sent back to a page.

### Hosted site

- Models: Workers AI `whisper-large-v3-turbo` (transcription) and `llama-3.3-70b-instruct-fp8-fast` (scoring, questions,
  hints, tidying), capped at `DAILY_NEURONS` 9000 a day (free allowance is 10,000). Interview replies can also come from
  OpenAI (key set) or Claude (`ANTHROPIC_API_KEY` is **not** set: greyed), capped at 400 paid replies a day.
- Prompts in `hosted/src/coach.ts` mirror `backend/midsentence/practice/coach.py`: change both. `delivery.ts` and
  `offers.ts` are ports of the Python; the hosted tests replay exported cases and must match exactly (rerun
  `scripts/export_delivery_cases.py` / `export_offer_cases.py` after changing the Python).
- Without the companion her voice is the device's speech and her face is a still picture.
- Renting from the site (any member): every `/api/vast/*` request must carry the member's own Vast key (`X-Vast-Key`) or
  the access code (`X-Rent-Code` = Worker secret `RENT_CODE`, which unlocks the site's `VAST_API_KEY`; 10 wrong codes a day
  lock it). The page keeps it in memory only. A member's own key is stored sealed (AES-GCM, `own_key` in
  `midsentence_rentals`) only while their machine exists, so the cron can destroy it; the site key must never stand in
  for it (`vastKeyOf`). Limits stay the administrator's. The renter or the administrator can destroy.
- Renting leaves the PC's face loaded (user, 2026-12-13: each job has its own machine); Connect is disabled only while this device's own machine is still setting up.
- Accounts: shared `users` table, anyone may join (the user removed the invite code 2026-12-11, and its
  code and local copy 2026-12-12; the PC app's accounts are local or closed; the Worker secret `INVITE_CODE` is unused), first member is the administrator, cookie
  `midsentence_session`.
- The default face is committed (`frontend/public/interviewer.jpg`, `hosted/assets/interviewer.png`; user, 2026-12-12). The
  build needs no git-ignored file.
- Local copy: `npx wrangler dev` in `hosted/` (restart it after rebuilding the frontend; its AI calls are real and count
  against Cloudflare's allowance; `.dev.vars` needs `LOCAL_DEV=1`).

### Companion

- `--text` (`make text`; user, 2026-12-11): Claude Code only, for written answers: `/face/start`, `/face/create`, `/voice*` and the face socket are refused (409; the drawn faces can still be listed, chosen and deleted),
  `/health` says `"face": null` (the page then reads "Claude Code connected" and shows no Connect button), `/transcribe`
  runs Whisper on the processor only, so the graphics card is not used at all. It speaks too (user, 2026-12-12):
  `POST /speak` (relayed as `/api/companion/speak`) gives a WAV in Kokoro on the processor with a pack cloned from the
  chosen Fish voice's 15 s sample by `inno-kokoro` (`practice/clonevoice.py`, `data/avatar/voices/<fish id>.npy`, made once
  in the background at start or on `/voice/use`; the user has permission to clone "indian Lady Voice"), else as Emma.
  `/health` says `voice` (`name`, `cloned`). The page asks it sentence by sentence before its own Kokoro and the device's
  speech when a companion is found without a face (`practice/companionVoice.ts`). A shallow clone by the tool's own account
  (about a third of the identity, English only). Measured: 4.7 s of speech made in 0.9 s; never heard through a page. Tunnel and pairing as usual. On a phone the header shows a short state after the dot (`data-short`: "On", "Pairing"), and for Claude Code
  connected a starburst in Claude's orange drawn after its mark (`claude` in `Icons.tsx`, `--claude`); Connect, Disconnect and
  Rent GPU are icons there (plug, power, server; user, 2026-12-12: the words pushed the light/dark switch past the edge).
  Disconnect works for it too (user, 2026-12-11): `midsentence_companion_off` on the device stops the page looking for the
  companion and sends `model=off`, so `companionCoach`/`companionWriter` return null and Llama writes; Connect clears it. Not tried in a page.
  The site reaching a `--text` companion through the tunnel was checked with the operator key (`/api/companion/health`). Tried on a test port without a tunnel (health and the 409s); never with a page.
- `--passthrough` (`make passthrough`; user, 2026-12-22: "dont launch models, just pass through to codex or claude code"): as `--text`, and nothing runs on the processor either: `/transcribe`, `/speak`, `/splat/` and the face are refused (409), `/health` says `voice` and `splat` null, no voice is cloned, `/prepare` unloads nothing, and scanning with an Ollama model is refused. The site then hears with its own Whisper (its daily allowance) and the page speaks with the browser's or device's voice. Writing, job scans, research and Check updates work. The question screen's (i) may still name the PC for hearing.
- `--replies claude|none`: who writes her lines there (none = the site does; `/reply` and `/ask` then answer 409).
  `/health` says `where` (pc or vast) and `replies`.
- `/transcribe` (raw audio in, timed words out; faster-whisper, loaded on the first call): the site uses it before its own
  Whisper (`companionHear`), for the administrator on the PC and for any member on a rented machine. Never run with real
  speech through the tunnel.
- `/health`, `/warm`, `/reply`, `/ask` (models: sonnet, opus, fable, haiku through Claude Code; codex only when its
  command-line tool is signed in, which it is not), `/face/start|stop`, `WS /face` (Kokoro voice -> FlashHead worker).
  Answers only the origins in `ALLOWED` in `scripts/claude_bridge.py`, or the per-run token.
- The header's "Connect companion" (`CompanionBox.tsx`, store in `interview/companion.ts`) loads her once for Practice and
  the interview; only Disconnect or leaving the page unloads her. Loading gives up after 75 s (full graphics card).
- It starts `cloudflared` on the `midsentence-gpu` tunnel and registers with the site, so the administrator can use it
  from a phone (`hosted/src/companion.ts`). One far end per tunnel: refused while a machine is rented.
- `scripts/register_companion_link.py` registers `midsentence://` so Connect can start the companion (`--remove` undoes it).
- **Testing pitfall:** a local copy of the production build finds the user's real companion on 8766 and will start and
  stop its face. Build tests with `VITE_BRIDGE=http://127.0.0.1:8767` and run a companion with `--port 8767 --no-tunnel`.
  Rebuild without it before deploying.

**Model choice** (user, 2026-12-11): the companion box's panel is headed "Companion settings": the Claude Code model
(`ms.talk.model` = `code:<name>`, shared with the interview's own chooser; sent as `coach_model` with a practice answer and
`?model=` when questions are written), then pairing, then short instructions. Opus and Fable get 90 s to score. Never run
against a real companion.

**Staying connected** (user, 2026-12-11): leaving the page only hangs up (`pagehide` no longer unloads her); a browser
that was connected (`midsentence_companion_on`) connects again by itself after a reload; only Disconnect unloads at once.
The companion unloads her itself after ten minutes with no page on `/face` (`FACE_IDLE_S`, not on a rented machine). A
page on the computer that runs a pairing-mode companion claims its code by itself, once per code (`midsentence_pair_auto`).
None of this was run against a real companion.

**(+) panel** (user, 2026-12-13): Rent a GPU opens RentalHud's dialog (event `ms:rent`; the header has no Rent button of
its own), and Another computer shows one line that installs and starts a text companion with a pairing code
(`scripts/install/companion.ps1` and `companion.sh`, served by the Worker at `/install/companion.ps1|sh`; everything under
`~/MidSentence`, the app from the public repository's main branch; `MS_COMPANION_ARGS` adds options). Since 2026-12-13
(user) the entry reads "This PC or another computer" and the script first checks memory and disk (8 GB each, else it stops
with a warning and installs nothing), the card's free memory (16 GB would hold the face, which it does not set up yet), and
asks Claude Code and Codex one short question each; when both answer it asks which writes and starts the companion with
`--writer claude|codex|auto` (new: `--writer codex` runs Codex alone, `/health` then lists no Claude Code engine).
`MS_CHECK_ONLY=1` stops after the checks: the `.ps1` checks ran on the PC (Claude Code found answering), the `.sh` in WSL. The `.sh` ran from
scratch in WSL (uv, cloudflared, app, packages, companion started); the `.ps1` never ran.

### Pairing codes (user, 2026-12-11; `hosted/src/pair.ts`, `PairBox.tsx`, `pair_loop` in `companion.py`)

Which companions a signed-in **member** uses (`holderFor(user id)`; every device of the account shares them). The site
keeps a choice per job (see "Who does each job" above): a paired companion is held by the member that entered its code,
the owner's PC serves the administrator through the `midsentence-gpu` tunnel and the operator key.
- A companion started where `data/keys` has no tunnel keys (anybody else's computer), or with `--pair`, opens a
  throwaway tunnel (`cloudflared tunnel --url`, no account), makes an 8-letter code and tells the site every minute
  (`PUT /api/pair`, no login: code, `https://*.trycloudflare.com` address, this run's token). The site keeps the code
  only as a hash, fetches nothing but such an address, holds at most 100, and counts 10 wrong codes a day per member.
- No button or popup of its own (user, 2026-12-11): while a code is in play the companion box reads "Pairing on" in violet,
  and Companion settings (the gear) shows the code and the box to enter one (`PairBox`); the terminal prints it too, on the
  computer running the companion (`/health` gives `pair_code` only to a page on that computer). Rented machines have no code. `POST /api/pair/claim` on another device moves the use there; `/api/pair/release` lets go.
- Who runs in parallel (user, 2026-12-12): the owner's PC, any number of paired companions and up to 3 rented machines, all
  at once. Rented machines have no pairing code any more; see "Rental pool" under Rented GPU.
- Cloudflare refuses new throwaway tunnels after a few in a short time (seen: five starts in ten minutes were refused);
  the companion then waits five minutes. Tried: a real throwaway tunnel from a test companion to a local copy of the site
  (claim, relay of `/health`, `/voice`, `/reply`, take-over by a second session, 403 without the token).

### PC app

- Coach = Ollama `qwen3:14b`, transcription = faster-whisper, voice = Kokoro, face = FlashHead (0.96 s slices, so her
  voice is ~1.4 s behind). All of them loaded fill the card (23.7 of 24.5 GB).
- "Mock interview" on the PC is the full-duplex screen against local Sophon 4B in WSL (voice only, takes the whole card).
- Own accounts (scrypt), separate from the site's.

### Rented GPU (paused)

**Rental pool** (user, 2026-12-12: "let people with site's key freely borrow... anyone should be able to connect to any
available companion in the vast without conflicts"; `hosted/src/rentals.ts`, table `midsentence_rentals`, one row a
machine keyed by the Vast instance): several machines at once, at most `vast.max_site_machines` (3, editable with the
limits) on the site's key; a member's own key has no such ceiling. Each machine's companion opens a throwaway tunnel of
its own (`pair_loop` with the rental's key, `PUT /api/machine/companion` with `url` and `token`); no tunnel key of ours goes
to a rented machine, so the PC and rentals no longer exclude each other. One device uses a machine at a time (`holder`);
the renting device holds it first. `POST /api/rentals/use` (`id`, `evict`) moves a device onto a free one or answers 409
`in_use`; the page then asks "Someone is already using this companion. Evict them and use it here?" (Connect with no
companion of its own, the Rent dialog's "Rented machines" list, the renter's "Use it on this device"). Someone counts as
using it for 10 minutes after their last use (`IN_USE_S`). On a rented machine a new page's face or duplex socket closes
the previous page's (code 4409; the page says it was taken). Disconnect on a rented machine lets it go
(`/api/rentals/release`). Destroy and Keep take the machine's `id` and stay with the renter or the administrator; each
machine has its own budget cap and idle rule (`enforceRentals`). `/api/sophon/status` keeps its old top-level fields for the
machine this device holds (else one this member rented) and adds `machines`. The older runtime path (`midsentence_runtime`,
`/api/runtime`, the `/ws/interview` relay) was removed 2026-12-13 (`hosted/migrations/drop_unused_2026-12-13.sql`). Tried on a local copy with two made-up machines (handing out, the 409, evicting, the
dialog's question); never on a real machine.
Since 2026-12-11 a machine rented from the site runs **the same companion** as the PC (`remote/companion.sh`: clone of the
public repository, `python -m midsentence.companion --replies none --rented`): her Kokoro voice and FlashHead face only.
It holds no model key and no operator key: her lines are written by the site's models (`talk.ts`) and sent as text. It
registers with that rental's key (`PUT /api/machine/companion`), and the owner's custom face reaches it as
`/api/machine/file/face.jpg`. Offers are now 16 to 32 GB cards (`DEFAULTS.gpu_names` in `rent.ts`), 60 GB disk; the 8.6 GB download is the
speed test. A cron destroys the machine at the budget cap or after 15 idle minutes (user, 2026-12-12; a connected face counts as use);
the header's Destroy asks first. "Keep it running" in the rental box's details (user, 2026-12-12; renter or administrator,
`POST /api/sophon/keep`, `keep` in the runtime's details) switches off only the idle rule; the budget cap, the price
check, a failed start and a machine that stopped reporting still destroy it. Letting go counts the idle time from then.
A machine Vast cannot start (an error from Vast, or no report from our set-up after 12 minutes, `START_MINUTES`; seen
2026-12-12: a host that never began loading the image) is destroyed by `enforceRental`, its host blocklisted, and the reason
shown for 30 minutes (`rental_failure`, `last_failure` in `/api/sophon/status`; "Last rental failed" in the header). A machine not ready 40 minutes after renting (`SETUP_MINUTES`, was 60; user, 2026-12-12: a Beijing
host sat at "installing") goes the same way. Hosts in mainland China are never rented (`BLOCKED_COUNTRIES` in `offers.ts`).
The speed test's minimum stays 400 Mb/s (user, 2026-12-12: a host must deliver the speed it lists); Ultra (`large`, about
82 GB to download) needs 730 Mb/s, both listed and measured (`min_mbps` in `CARDS`, applied by `loadSettings` when a size is given). Until the
first report the status asks Vast at most once a minute (`checkStarting`) and says "loading the system image".
Country and GPU filters (user, 2026-12-13; `vast/offerFilter.tsx`, kept on the device): both rent views offer them, the
lists filled from the offers when the dialog opens; "find best" and the next-best after a taken machine choose only within them.
The rent dialog's simple view (user, 2026-12-12): Interviewer duplex model (None, Normal, Max, Ultra; card names hidden),
"Automatically find best GPU server", then Rent it; the limits and offer list sit under Advanced settings (`ms.rentadv`).
The size goes with each request (`?size=`, `size` in the rent body) and is kept in the rental's details for its companion. Rent defaults since 2026-12-12 (`DEFAULTS` in `rent.ts`): on demand only (user, 2026-12-12: the site never searches for
or rents an interruptible machine; the dialog has no pricing choice), at most $0.75 an hour, download traffic at most
$0.005/GB. The rent dialog's "Duplex model size" also picks the card (`CARDS` in `rent.ts`; user, 2026-12-12): None = RTX
4090, Small = RTX 5090 (the default), Medium = RTX 6000 Ada, Large = RTX PRO 6000 Blackwell, with disk sized to match.
**None of this has run on a real machine.** The earlier full-duplex set-up (Sophon v2 29B behind `gate.py`, one
conversation held 2026-12-11) was removed 2026-12-13 (in git history); the user wants duplex audio (small,
mid, large) back as something the companion can launch, next to Claude Code, Codex and the face. Only the **choice** is
built (`backend/midsentence/duplex.py`): `--duplex auto|none|small|mid|large`, auto = the largest the card holds beside
her face, capped by the site's `companion.max_duplex` (sent back on each registration; edited with the rent limits);
`/health` reports it under `duplex` with `running: false`. **Built 2026-12-12; small loaded once on a rented RTX 5090 (3.7 min after the face, 29.6 of 32 GB in use with the face; the first try failed: the talker's share was 0.44 GiB KV short, now each stage gets +0.5 GB), never talked to:** on a rented machine the companion runs `remote/duplex.sh <size> <card GB>`
(`duplex_live.py`: installs and downloads at once, loads the model once her face holds its memory, 127.0.0.1:8100;
since 2026-12-12 (user: the set-up took too long) `remote/companion.sh` starts it at the very beginning, beside the face's
install and download, with the size from `MS_DUPLEX` (the rental's ceiling) and `python duplex.py`, and the companion
adopts that run (`DuplexRunner.adopt`, `$DIR/duplex/pid`); the app's `uv sync` also runs beside the face's install; the
speed test then counted both downloads; since 2026-12-12 (user: "maximize bandwidth") every download starts in the first
minute, before any install: the face's weights and wav2vec (`uvx ... hf download`), Kokoro's two files (`pget`: 8 ranged
curl streams each; tried in WSL, identical to a plain download) and the duplex model (before its own install); `bytes` is
the machine's network counter (`/proc/net/dev`), the percentage the face's files alone (`face_bytes`). The page lists
what runs at that moment (user: "Installing" was not transparent enough; `$DIR/tasks` files, `detail` in the report and
the status, `.rental-jobs`), e.g. "downloading her face's model, 3.1 of 8.5 GB". Never run on a machine;
small = Sophon 4B-Flash with its 24 GB memory shares scaled to the card, mid/large = the v2 29B recipe) and puts a
10 s Kokoro `bf_emma` clip in the model's voices folder (`emmainterviewer`, `clone_` for v2) before the first talk.
`WS /duplex/talk` relays the page (PCM16 16 kHz up; her voice into the face when it is loaded, else PCM16 down; captions,
`you`, `reply`, `interrupted`); the site relays it as `/ws/companion/duplex`. Practice: Options "Live voice (full
duplex)" (`duplexSession.ts`; questions are said with `response.create`, speaking starts the answer, her "Thank you"
ends it; the live coach then stops you mid-answer, otherwise it keeps its notes for the end of the turn). Interview:
Live uses it (`/api/interview/duplex-prompt`). The page shows Small/Medium/Full duplex or why it is off. Tested only
against the stand-in model (`backend/tests/test_duplex_live.py`). **Seen working 2026-12-12 on a rented RTX 5090 (small): the Interview's Live mode opened
with a greeting and a first question through her face.** The small model (4B-Flash) refuses a turn made of text ("This duplex
model answers speech input only") and stays silent with only `initial_user_text` seeded, so `duplex_live.talk` speaks
words meant for it with Kokoro into its input (the page's microphone held back meanwhile) and says `say`/`first` words
with Kokoro straight into her face; mid/large keep the text route and switch the same way if refused. The page joins the
companion's caption pieces into one line a reply (`liveTalk.ts`). Practice's Live voice (2026-12-13, scripted test on the machine and one start in Chrome): the page opens it
`listen_only` (`create_response: false` and `auto_response: false`; either alone still let the small model reply at every
pause, which ended answers early), so the model only reports when you talk and the page's 2.5 s silence ends the answer. Set
lines are said by Kokoro sentence by sentence (first sound about 0.4 s for a coach note, 1.1 s for a long question);
Kokoro is held to 8 threads (`MS_TTS_THREADS`): with all 64 cores of a busy rented box it was 5 times slower. The
camera is judged every 3 s (`CAMERA_WINDOW_S`), fidgeting stops you too, and the face reconnects by itself after a companion
restart. Not yet heard with a real person answering. `deploy_site.cmd` (repo root, not committed) builds and deploys from Windows. Not done: the face's own Fish voice as the clone.
See `docs/REFERENCE.md` before touching any of it.

## Look (direction B, then glass and depth on top, both 2026-12-11)

The user called direction B "terrible" the same day and asked for "modern styling like glassmorphism 3d". So: the surface
tokens are translucent (`--surface`, `--surface-strong` for popups and dialogs, `--solid` where nothing may show through),
a painted picture far out of focus sits behind every page (`body::before`, tinted by `--backdrop-tint`), panes blur it and
carry a lit top edge and long shadows (`--shadow-1/2`), the primary button is a key that sinks (`--press`), cards lift
toward the pointer. Rules: the "Glass and depth" block at the end of `App.css`. **Never put `backdrop-filter` on a pane
itself**: it captures every `position: fixed` thing inside it (it broke the phone's tab bar inside the top bar); the blur
goes on the pane's `::before`. Seen only on Practice, a section, a question, Profile and Interview, light and dark.

Light and dark themes, tokens in `frontend/src/index.css` (`:root` and `:root[data-theme='dark']`; `theme.ts` applies the
person's choice from the header switch, else the system's). A top bar across the window, pill tabs, rounded cards with
soft shadows, one blue accent, Inter throughout (mono only for numbers and keys). Never name a colour in `App.css` except
through a token, or one theme breaks. The current rules are the "Direction B" block at the end of `App.css`.
**Current look (2026-12-11, "Photo glass" block at the end of `App.css`)**, after a reference picture from the user (a
booking dashboard over a jungle photograph): a sharp picture fills the window behind everything (`body::before`:
`art/office.jpg`, with `art/behavioral.jpg` showing until that is painted), panes are dark tinted glass with a light
blur (`--surface`, `--glass-blur` 14px) and a thin light rim, corners are squared (`--radius-*` 4 to 8 px, pills
included), small quiet uppercase labels, one warm accent (orange) on a flat primary button, blue-violet for selection.
**Floating window (user, 2026-12-11, same reference again; "Floating window over a soft layer" block):** on a wide
screen the browser window shows the main picture (`art/forest.jpg`, a lamp-lit glass meeting room in a forest) far out
of focus and the app is a rounded window floating on it (`#root`, `--window-gap`, `--window-radius`) with the sharp
picture inside; panes are forest-green glass; section cards carry their picture across the top. Phones keep the whole
screen. The name and the two question screens' title are in a script face (Imperial Script, `--font-brand`).
Both question tabs on a wide screen: the sections are a row of picture cards under the title and the progress panel
stays at the foot (user, 2026-12-11; last blocks of `App.css`).
**A picture for each tab** (user, 2026-12-11): `data-screen` on the root picks `art/bg_<tab>_<dark|light>.jpg` in `index.css`
(profile, interviewer, custom, interview, progress; Generic questions keeps the forest room by design; the Interview
and Progress ones were never looked at in the page). An open question cross-fades the window's picture into its own (`Drill.tsx` sets
`--window-art`, `data-backdrop='question'`) and back on the way out.
**Pictures are never altered** (user, 2026-12-11): no tint, brightness, contrast or saturation on any picture or behind
any pane, in either theme (`--backdrop-tint` is transparent, `--glass-blur` is blur only). In the light theme the frame around the window is a plain pale colour, not
the blurred picture (it read as a saturated glow), and words on the picture have no white glow.
**Light theme (user, 2026-12-11: "light mode is terrible"):** its own picture (`art/forest_light.jpg`, a pale timber and
glass room in a birch forest; `--window-art` is set per theme in `index.css`), pale green-white glass, deep green for
selection, dark text on the picture (`--on-art`). The icon (`Icons.tsx`, `favicon.svg`, `logo.svg`) is a green square
with a speech bubble whose second line stops at an orange cursor. With three section cards in the Practice column the
summaries and numbers are dropped and the pictures shrink so all three fit.
Layout follows the same reference ("Layout after the user's reference picture" block): no bar across the window; the
name sits on the picture top left in a display serif (`--font-brand`, used only for the name and Practice's title), the
controls are a glass bar top right and the tabs a second glass bar on the next line (the foot bar on a phone). Practice
opens with the picture left open, the three sections as a column of panels down the right and a progress panel along
the foot (`.practice-home`). Screens
cross-fade (`go()` in `App.tsx`, 0.7 s; the background picture 1.6 s) and every card and panel arrives one after another
(`arrive` keyframes, last block of `App.css`; user, 2026-12-11). On every tab the turns are handed out in page order by an observer in `App.tsx`
(`--arrive` set inline on whatever is added together); rules that must beat the general `arrive` rule need `main:not(#none)` (its `:is()` list holds a two-class selector). Glass panes never fade (opacity below 1 switches their blur off
until the last frame): they slide in fully frosted (`arrive-glass`); only text rows and titles fade. Her still picture and
her moving face cross-fade on the question screen and in the interview (`.stage-moving` over the still; never seen with
her real face). The light backgrounds were repainted as a normally exposed sunny midday (the first set was high-key and
read as too bright, a second set too dark). Then, the same day, the user asked for a calm beach office under a blue sky instead:
the six light pictures (`forest_light.jpg`, `bg_*_light.jpg`, names kept) are now a pale timber and glass pavilion on white sand by the sea. Practice has no Continue panel. Rejected on the way here, all the same day: midnight
blue ("ugly"), a crumpled-foil texture and a frost grain on panes ("crap"), a painted gold icon ("simple and
professional"), the name as a giant header background, cinematic fantasy pictures for questions (wanted: modern
professional digital illustration that shows what the question is about; `scripts/paint_art.py` now asks for that,
system Python with Pillow, ComfyUI open, about 20 s each on a free card, writes `frontend/src/artList.json`).
**Question pictures have a dark set** (user, 2026-12-11): `paint_art.py --dark` paints the same names into `art/dark/`
(listed in `artDark.json`); `Art.tsx` (`useDark`, `artUrl`) shows it under the dark theme and the light picture where none
is painted (then `data-backdrop='question'` makes the panes denser; `question-dark` otherwise). The GPU busy banner is a
translucent orange frame with no dot.
**Nothing scrolls the page** (user, 2026-12-11; "Nothing scrolls the page" block in `App.css`, `Panes.tsx`): the window
is a frame (header, then one screen filling the room left; `html/body` do not scroll while `.shell` is there). A screen
with more than fits is cut into parts by `Panes` (tabs; `side` = a list down the left on a wide screen and a drop-down
on a phone): Profile (job description, resume, projects), Interviewer (her face, faces, voice), a Practice section (its
groups), feedback after an answer (scores, advice, delivery, heard), a saved answer. Only a part whose own text is
longer than the room scrolls inside itself. On a phone: no page titles or introductions, one line a question. The
interview screen is only CSS-fitted and was not looked at; Models, Settings and the rental dialogs fall back to
scrolling inside the screen.
The user rejected, in order: a cream serif rounded look ("smells strongly of ai"), a black square hairline look, staged
still-life photographs, and pictures drawn in code (SVG shapes): they want real painted images. No marquee for decoration (but text cut off in a row slides to its end and back: `Marquee.tsx`, user 2026-12-12), no title
taglines, no introductory blurbs under page titles ("cheesy"), no gradients, no sparkle icons.

## Not yet seen working

Say so when relevant; do not describe these as working.

- The two-panel question screen on a real phone (seen in iPhone-size WebKit only, before Start), the drawn warnings with a
  real voice or camera, the lip-sync nudge, and the iPhone hearing fix (noise-following silence detection).
- An interview being saved at its end (routes tried with curl only).
- The companion starting the real ComfyUI (stand-in only) and a Fish voice heard through her face (tried: a real search,
  one sentence made on the free model in 1.8 s, the routes on a test companion).
- The companion on a rented machine: `remote/companion.sh`, the new start-up script, registration through the tunnel, her
  face from there, FlashHead keeping up on any card but a 4090. Checked only: the routes on a local copy with a made-up
  rental row, and a PC companion started with `--replies none`.
- The "GPU busy" banner (built from log timings).
- Practice scored by Claude Code through the companion (`coached_by: companion`), and the companion address box.
- Kokoro in the browser heard by a person, and on WebGPU at all. A real GitHub token reading a private README (checked:
  a made-up token is refused). Deleting a drawn face against a running companion (unit test only).
- Choosing her voice from a phone through the site's relay (never run through the tunnel), and the voice filters in a
  browser (the tag search itself was checked against Fish).
- Pairing: her face (the WebSocket) through a throwaway tunnel, a phone entering a code, the code shown in the
  header on the live site, a rented machine's code and take-over (no rental was made), `--pair` on another computer.
- Header "Companion on" with her face loaded, and the browser's prompt for the `midsentence://` link.
- Her face through the tunnel on a real phone. Codex replies. Hints and review written by Claude Code.
- Camera scoring on a real webcam (thresholds and left/right signs in `faceMetrics.ts` are guesses).
- Whether Whisper keeps "um/uh" reliably on real speech. Browser speech recognition with a real voice.
- Interviewer tab with real Krea (tried only against a stand-in for ComfyUI) and FlashHead moving a face made there.
- Renting with a member's own Vast key, and destroying such a machine (the sealed key has a unit test only).
- The splat interviewer with a real voice in a practice session (seen only in a test page speaking two sentences).
- `plainLayout` on a real Word file (tried on a made-up markdown sample only).
- Direction B on the feedback, recording, review, Interviewer, Models, Settings and Vast screens (only Practice, a section,
  a question, Profile, Interview and sign-in were looked at, light and dark, in Chromium and iPhone-size WebKit).
- The Interviewer tab's face history and default tile, and the companion freeing an idle ComfyUI before loading her face.

## Pitfalls

- `perspective` (like `transform` and `backdrop-filter`) on an ancestor captures `position: fixed` descendants: keep it inside each card's own `transform`.
- A hung `wrangler dev` leaves `workerd.exe` processes holding the port: stop those under `hosted\node_modules` before starting another.
- `scrollIntoView` returned from a `useEffect` crashes the page on clean-up in current Chrome (it returns a promise).
- Workers: set `binaryType = 'arraybuffer'` on an accepted socket or binary frames arrive empty.
- A deploy takes a few seconds to reach every edge.
- `pkill -f X` over SSH kills the SSH command itself when its text contains X: use a bracket pattern or a script file.
- Two FlashHead workers cannot run at once (port 18791; the second crashes).
- Cloudflare refuses new throwaway tunnels (429, "Tunnelstore request failed") after a few restarts in minutes, leaving a
  rented machine unreachable for 10 minutes or more. On a rented machine the tunnel now outlives the companion (own session,
  pid in `data/logs/companion_pair.pid`) and the next run adopts it (user, 2026-12-13); not yet seen across a real restart.
- **Boot packs** (user, 2026-12-13; R2 bucket `midsentence-boot`, binding `BOOT`, `hosted/src/machinefiles.ts`,
  `remote/bootpack.py`): ready-made environments and model files (python, face-env, face-models, app-env, speech, duplex-env
  and duplex-model for Normal only; 27.7 GB, about $0.45 a month) that `remote/companion.sh` streams and unpacks
  (`/api/machine/pack/<name>`, the rental's key, sha256 checked) instead of installing; a missing or bad pack falls back to
  the old install. Rebuilt from `D:/ai_models/boot_packs` (scripts there) only when an install recipe changes. Machines may
  also fetch allow-listed model files from kinetic's bucket `kinetic-models` (`SHARED`, read only: get and head only,
  `MACHINE_MODELS`; never write there). Never run on a rented machine; R2 to Vast speed unmeasured, and the 400 Mb/s speed
  test now measures these downloads.
- Rented machines now run one of the owner's own tunnels (user, 2026-12-13): `midsentence-rent-1..3` on the account, reached
  privately by the Worker as `RENT1..3` (VPC services to 127.0.0.1:8001 there), run tokens in the Worker secrets
  `RENT_TUNNEL_1..3` and git-ignored `data/keys/rent_tunnel_<n>_token.txt`. A machine asks `GET /api/machine/tunnel` (its
  rental key) for a free slot, kept in its details as `slot`, and registers `vpc:<n>`; with all three taken it falls back
  to a throwaway tunnel. This replaces "no tunnel key of ours on a rented machine" for these three tunnels only.
- Programs the companion starts (the face worker, ComfyUI, cloudflared) go through `tied.spawn`/`tied.stop`
  (`backend/midsentence/tied.py`; user, 2026-12-12: a face worker held 6 GB for hours after its companion died). On Windows
  each is in a job object that Windows ends with the companion, however it ends; `terminate()` alone is not enough, since a
  venv's `python.exe` is a launcher and the real worker is its child. Tested with a stand-in tree, not the real face.
- Vast: list instances with `GET /api/v1/instances/` (trailing slash); never classify offers by `is_bid`; never kill a
  renting test driver by process id.
