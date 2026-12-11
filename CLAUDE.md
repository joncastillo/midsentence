# Midsentence

Real-time interview coach. Candidate talks full-duplex to a MetaHuman interviewer (UE5 + Audio2Face-3D +
Pixel Streaming 2 on the local RTX 4090); voice and reasoning come from Sophon-Realtime on a rented Vast.ai GPU.
The full spec lives in the first user prompt of the project; phase status is at the bottom of this file.

## Commands

| What | Command |
| --- | --- |
| Install | `make install` (`uv sync --project backend` + `pnpm --dir frontend install`) |
| Run both | `make dev` → backend http://127.0.0.1:8765, frontend http://localhost:5173 |
| Tests | `make test` (pytest + frontend type-check/build) |
| Backend tests only | `uv run --project backend pytest backend/tests -q` |

`scripts/dev.py` is the cross-platform launcher behind `make dev`; it reads ports from config.

## Rules that must hold

- Ask the user before any Vast rental (spends money) and before anything that deletes recordings.
- Every code path that rents, keeps alive or restarts an instance checks the `max_*` limits and `budget_cap_usd` first.
- Only touch Vast instances whose label starts with `vast.instance_label`.
- Secrets live only in `.env` (`Secrets` in `backend/midsentence/config.py`, `SecretStr`). Never log them, never
  send them to the frontend; `/api/health` exposes presence booleans only.
- Backend binds to 127.0.0.1. The Sophon port is reached only through the SSH tunnel.
- `data/` and `config/local.yaml` are git-ignored; recordings stay local.

## Architecture decisions

- **Ports:** backend 8765 (8000 is reserved for the local end of the Sophon tunnel), Vite 5173 with `/api` and `/ws` proxied.
- **Config:** `config/default.yaml` merged with `config/local.yaml` (Settings screen writes the latter via
  `PATCH /api/config`). Pydantic models use `extra="forbid"`, so a misspelt limit fails at startup rather than being ignored.
- **DB:** plain `sqlite3`, WAL, schema in `backend/midsentence/store/schema.sql`, versioned with `PRAGMA user_version`.
  Add migrations in `store/db.py:init_db` when bumping `SCHEMA_VERSION`.
- **Local OS:** Windows 11, RTX 4090 24 GB, driver 621.47. A2F local execution is Windows-only, so this is the supported target.

## Verified ground truth (checked 2026-12-10)

### Sophon-Realtime — repo `adventists-ai/sophon-realtime` (Apache-2.0 code and weights)

Confirmed from README, `tag/README.md`, `tag/start.sh`, `tag/plugin/sophon_realtime/duplex.py`, `live/sophon_live/adapters.py`:

- Install `pip install "sophon-realtime[trt]"`, Python 3.12, Linux, CUDA 13 (deploy doc: NVIDIA driver ≥ 580).
  vLLM 0.30 / vLLM-Omni 0.30. Without `[trt]` the voice path is ~3× slower; success log line is
  `Loaded flow-estimator TensorRT engine`.
- Launch `sophon-realtime serve` (port 8000) or `cd tag && GPU=0 PORT=8000 bash start.sh`.
- Tag: ~65 GB on one 80 GB GPU, weights ~42 GB.
- Realtime WS `ws://HOST:8000/v1/realtime`:
  - First message: `session.update` with `session: {modalities: ["audio","text"], input_audio_format: "pcm_f32le",
    output_audio_format: "pcm16", voice, instructions, turn_detection: {type: "server_vad", ...},
    extra_body: {auto_response: true, language: "en", history: [...]}}`. Wait for `session.created`.
  - **Input:** `{"type":"input_audio_buffer.append","audio":<base64>,"format":"pcm_f32le","sample_rate_hz":16000}` —
    float32 LE mono 16 kHz. The server rejects other formats/rates. Reference clients send 80 ms frames.
  - **Output:** `response.output_audio.delta` (`delta` = base64 PCM16 mono, `sample_rate_hz` default 24000),
    `response.output_audio_transcript.delta` / `response.output_text.delta` / `response.text.delta` (assistant text),
    `response.done`, `audio.cancelled` (**barge-in signal**), `session.updated`, `error`. Close with `session.close`.
  - **System prompt:** `session.update` → `instructions`. Can be changed mid-call (takes effect next reply); resend
    `extra_body` with it and wait for `session.updated`. **Voice cannot change after audio has started.**
  - No user-speech transcript event on `/v1/realtime` was found; the `live/` gateway (8780) emits
    `session.input_transcript.delta` using an extra ASR model (~2 GB). We run faster-whisper locally anyway.
- `POST /v1/chat/completions`: system message = prompt, audio as `input_audio` (wav, base64), streamed deltas with
  `modality: "audio"` being base64 WAV chunks at 24 kHz. Text deltas have sound tags removed.
- Voices: `chelsie` (default), `vivian_zh`, `ryan_en`, `brand_zh`, `brand_en`. Clones go in `model/voices/` or `SOPHON_VOICES`.
- Sound tags (Tag): `[laughter]`, `[breath]`, `[sigh]`, `[cough]`, `<laughter>…</laughter>`, `<strong>…</strong>`.

**Differences from the spec (source wins):**

| Spec said | Source says |
| --- | --- |
| `SOPHON_MPS=0` disables MPS | No such variable. `start.sh` reads `MPS` (default 1). |
| Tag first audio ~0.6 s, Flash ~0.31 s | Tag ~0.45 s (0.43 s measured on H100), Flash 0.22 s. |
| First start 7–8 min (maybe 15–20) | README: first start 15–20 min, later 5–8 min. Budget for 20. |
| 32B Tag is the recommended build | Repo headline is now **v2 (29B)**, `session.update` instructions, ~0.5 s. 32B Tag is the v1 family. Open question for the user. |
| RTX PRO 6000 unmentioned | Only mentioned as a bench machine for **4B** builds, and "E2E voice stages run about 2× slower on an RTX PRO 6000". Nothing on 32B Tag or sm_120. Smoke test in Phase 3 still required. |

### Sophon-Realtime v2 (29B) — the default build (user decision 2026-12-10: "latest duplex model")

Released 2026-12-08, updated 12-09. From the repo README:

- Weights + serving scripts live in the HF repo `adventists-ai/Sophon-Realtime-v2-29B` (`serve.sh`, `client_example.py`); they are
  **not** in the GitHub repo. Read those files on the instance in Phase 3 before writing the relay.
- Install (Linux, Python 3.12): `uv pip install vllm==0.30.0 --torch-backend=auto`, `vllm-omni==0.30.0`,
  `duplexjev-vllm==0.6.0 aiohttp numpy`. Launch `bash serve.sh --gpu 0 --port 8000` (`--live` adds Live mode on 8003).
  Ready line: `Sophon-Realtime v2 is ready: ws://0.0.0.0:8000/v1/realtime`. Start-up 3–5 min. No `[trt]` step is mentioned.
- One 80 GB GPU, first audio ~0.5 s (as fast as 0.25 s on an H100). A 4-bit build fits 32 GB (~27 GB used, ~1 s).
- Same `/v1/realtime` (OpenAI Realtime events); persona via `session.update` → `instructions`. Extra: `extra_body.thought_events`
  gives `thought.delta` / `thought.done`; image input via `input_image_buffer.append`. Voice cloning and tool calling since 12-09.
- Much better turn-taking than v1: takes over on a bare "mm-hm" 0% (v1 34.5%), on a pause 3.2% (v1 35.2%), stops on interruption 100%.
  It sometimes says a short filler before a conclusion, and can start early on long questions with pauses.
- **Unverified for v2 (check in Phase 3):** input audio format (assume v1's pcm_f32le 16 kHz until read), stock voice names,
  whether sound tags (`[laughter]` etc.) exist — those are documented for the Tag build only — weights size, and RTX PRO 6000 / sm_120 support.
  The v1 details above stay valid for `build: tag`.

### Vast.ai — docs.vast.ai

Live findings (2026-12-10, key from env `APIKEY_VAST_AI`, also accepted as `VAST_API_KEY`):

- Exact names confirmed: `RTX PRO 6000 S`, `RTX PRO 6000 WS`, `RTX PRO 6000 Max-Q`, all 96 GB (`gpu_ram` ≈ 97–98k MB).
  Cheapest on-demand at probe time: Max-Q $0.66/h, WS $0.87/h, S $1.20/h. Bids from $0.22/h.
- Other ≥ 90 GB single-GPU offers exist (`H100 NVL` 94 GB from $1.94, `H200 NVL`, `GB10` — a DGX Spark-class device, too slow, never match it).
- `GET /api/v0/instances/` is **deprecated (410)**: use `GET /api/v1/instances/`. `GET /api/v0/users/current/` gives `credit`.
  `GET /api/v0/ssh/` lists SSH keys (none registered yet).
- Offers also carry `compute_cap`, `gpu_arch`, `driver_version`, `direct_port_count`, `geolocode`, `reliability2`, `discounted_dph_total`.
- Fixtures for dry-run: `backend/tests/fixtures/vast/offers_{ondemand,bid}.json` (re-record with `scripts/vast_probe.py`).


- Base `https://console.vast.ai/api/v0`, header `Authorization: Bearer <key>`.
- Search: `POST /bundles/`, JSON filters `{field: {op: value}}`, ops `eq neq gt lt gte lte in notin`; `type`: `ondemand` | `bid` | `reserved`.
  **`gpu_ram` is in MB** in REST. `geolocation` filter takes two-letter codes. Defaults already apply `verified`, `rentable`, not `rented`.
- Create: `PUT /asks/{offer_id}/` with `image, disk, runtype, onstart, label, env, price` (bid only). Returns `new_contract` = instance id.
  `onstart` is limited to 4048 chars (gzip+base64 beyond that). Rate limit 429 on create.
- Show: `GET /instances/{id}/` → `{"instances": {...}}`; fields `actual_status`, `ssh_host`, `ssh_port`, `label`, `is_bid`, `dph_total`.
  `actual_status` of `exited` / `unknown` / `offline` never recovers: destroy and retry.
- Destroy: `DELETE /instances/{id}/`. Stop/start/label: `PUT /instances/{id}/` with `{"state": "stopped"|"running"}` or `{"label": ...}`.
- SDK: `pip install vastai` (`from vastai import VastAI`); `vastai-sdk` is deprecated. We call REST directly with httpx so
  responses can be recorded for dry-run mode.
- **Scoped API keys exist but are coarse.** Categories only (`instance_read`, `instance_write`, …). `instance_write` covers
  create *and* destroy for every instance. Constraints (`eq/lte/gte` on params) are documented only for read endpoints.
  So a watchdog key on the rented host could create or destroy any instance on the account. **Ask the user before deploying the
  on-instance watchdog**; test in Phase 2 whether a constraint on destroy for one instance id is accepted.
- Not yet verified: exact `gpu_name` strings for RTX PRO 6000 variants (needs a live search with a key), SSH-key endpoint
  paths, the status string shown on bid preemption.

### Unreal side

- **Audio2Face-3D** (github.com/NVIDIA/Audio2Face-3D): UE plugin v2.5 for **UE 5.5 and 5.6** (downloads are `v2.5.0rc3`), MIT.
  Models: NVIDIA Open Model licence. Audio2Emotion models: custom, use with Audio2Face only. No UE 5.7 support found.
  **Pin UE 5.6.**
- Local execution is Windows-only; Ampere/Ada/Blackwell; 2.9–4.4 GiB VRAM depending on model (v3.0 diffusion 4.4, v2.3 regression ~3).
- **Streaming audio is supported, C++ only** (`ACERuntime` module):
  `FACERuntimeModule::Get().AnimateFromAudioSamples(Consumer, TArrayView<const int16|float>, NumChannels, SampleRate,
  bEndOfSamples, EmotionParameters, Audio2FaceParameters, ProviderName)`, `EndAudioSamples(Consumer)`,
  `CancelAnimationGeneration(Consumer)`. Any sample rate, PCM16 or float32. Consumer is a `UACEAudioCurveSourceComponent`,
  which also plays the audio. After cancel, buffered animation "may continue to briefly play" and the session must be ended
  before new samples are accepted — this is the barge-in risk for the 100 ms target.
- These API details come from the archived **2.4** docs (live ACE docs moved; 2.5 docs not located). Re-check against the 2.5 plugin headers.
- Not found: the "multiple local sessions are unstable" warning (run one session anyway), and a local Audio2Emotion provider
  (docs say A2F-3D itself "detects emotions from the audio input").
- **Pixel Streaming 2:** introduced in UE 5.5. Infrastructure branch `UE5.6` exists but is marked **End of life** (5.8 current, 5.7 supported).
  Flags: `-PixelStreamingURL=ws://127.0.0.1:8888 -RenderOffscreen -ForceRes -ResX= -ResY=`. npm:
  `@epicgames-ps/lib-pixelstreamingfrontend-ue5.6` (+ `-ui-ue5.6`).
- **MetaHuman licence: not verified.** metahuman.com/license redirects to an Epic login. User must confirm in a browser; see `docs/LICENSES.md`.

## Vast manager (Phase 2)

- Code: `backend/midsentence/vast/` — `client.py` (REST), `offers.py` (pure limit/cost/rank logic), `speedtest.py` (pure verdict),
  `manager.py` (lifecycle + safety nets), `ssh.py`, `dryrun.py`, `routes.py`. Scripts that run on the instance: `remote/`.
- **The gate:** `RentalManager.assert_rentable` runs immediately before the only `create_instance` call. After creation the
  instance's real `dph_total` is re-checked against the cap and the instance is destroyed if it is higher.
- **`is_bid` is useless.** Vast returns `is_bid: false` on bid-search offers too, and the *same offer id* appears in both the
  `ondemand` and `bid` searches at different prices. `client.search_offers` tags each offer with `_type`; offers are keyed
  `"<type>:<id>"` everywhere (API field `key`). Never classify by `is_bid`.
- **Dry run** (`vast.dry_run: true`, or no API key): recorded offers + simulated instance and host. Uses its own database
  `data/midsentence.dryrun.db` so simulated rentals, blocklist entries and consent never touch real records. The first machine
  rented in a dry run always fails the speed test, which exercises destroy → blocklist → next offer.
- **Speed test** (`remote/speedtest.py`, stdlib only): parallel HTTP range downloads of the real weight files from Hugging Face,
  data discarded. Chosen over "start the real download and keep partial files" because it needs no install step on a billing
  machine; the ~2 GB re-download costs seconds. Verdict: median ≥ `min_sustained_mbps` and p10 ≥ half of it, after warm-up.
- **Watchdog** (`remote/watchdog.sh`): uses `CONTAINER_API_KEY`, the per-instance key Vast injects into every container
  (docs show it can stop/destroy its own instance). **The account API key is never copied to the host.** Its exact scope is not
  documented; verify on the first real rental that destroy works, else it falls back to stop.
- **Image:** `vastai/base-image:cuda-13.2.1-auto` (Vast's own; CUDA 13, sshd-ready). Python version in the image does not matter
  because Sophon's install uses `uv venv --python 3.12`. Runtype `ssh_direct`; `onstart` = `remote/bootstrap.sh` (< 4048 chars).
- **SSH:** dedicated key in `data/keys/midsentence_ed25519` (git-ignored), registered at account level via `POST /api/v0/ssh/`.
  On Windows the key's ACL is tightened with `icacls` or OpenSSH refuses it.
- **Consent:** the first real rental requires `confirmed: true` (UI dialog showing the offer); stored in `kv.first_rental_confirmed`.
- **On exit** the app cannot prompt, so it logs a warning; the watchdog (10 min) and the startup orphan dialog cover it.
- **Known bug, fix first when Vast work resumes:** offer ids go stale within minutes ("no_such_ask ... not available" on create).
  `start`/`_run` rent from the cached list; they must re-fetch offers immediately before each attempt and match the chosen offer
  by `(type, machine_id)`. A real rental attempt on 2026-12-10 failed this way at zero cost; no instance was created.
- `RentalManager.recover()` re-attaches to a ready rental after a backend restart (otherwise the heartbeat stops and the watchdog
  destroys it). The app's SSH public key is already registered on the Vast account.
- **Paused (user, 2026-12-10):** no rentals until the avatar and other non-Vast work is done. Real-rental checks are outstanding.
- Not built yet: interruptible *resume* (preemption is detected and reported; replacing the instance and resuming the interview
  belongs with the session orchestrator in Phase 4), SSH tunnel and Sophon bootstrap (Phase 3).

## Practice course: the product's main mode (user direction, 2026-12-10)

The user redefined the product: "this is supposed to train a person for interviewing ... lessen technical stuff". Sections:
elevator pitch, comprehensive behavioural bank, technical questions from the resume and job description. Per question the loop is
ask → spoken answer → score → encouraging advice → try again, until the average passes. Fillers, gaze and expression count.
It must work on a phone and look modern. Accounts keep each person's resume, job description and progress.

- **Everything in the drill runs locally and free; no Sophon and no rental are needed for it.**
  Coach = Ollama `qwen3:14b` through `coach.base_url` (OpenAI-compatible, `http://127.0.0.1:11434/v1`); transcription =
  faster-whisper `large-v3-turbo`; interviewer voice = Kokoro 82M via `kokoro-onnx` (CPU, files in `data/models/kokoro`,
  fetched once from the kokoro-onnx GitHub release); face = FlashHead. Its 1.4 s delay matters little here: the drill is turn-based.
- `config/curriculum.yaml` (validated by `practice/curriculum.py`, strict): 16 pitch questions, 145 behavioural in 19 groups,
  7 generated technical groups; three 6-criterion rubrics with 1/3/5 anchors; `pass_average` 4.0, `max_attempts` 5.
  Question ids are unique file-wide. Known weak fits: `questions_for_me` under the pitch rubric, non-story questions
  (`five_years`, `greatest_weakness`...) under the STAR rubric. No per-question rubric override yet.
- `practice/routes.py`: `GET /course`, `PUT /profile`, `POST /document` (PDF via pypdf, .docx via python-docx, text; only the
  extracted text is stored; legacy .doc is refused), `POST /generate/{section}/{group}`, `POST /attempt` (multipart audio + the
  browser's camera summary), `POST /say` (TTS → `NeuralAvatar.play_pcm`), `GET /models`. All but `/models` need a signed-in user.
- Scoring: rubric criteria from the coach model (JSON, 1-5 each) + `delivery` (computed: fillers per minute, pace 120-170 wpm,
  long pauses, length vs target; `practice/delivery.py`, pure and tested) + `presence` when the camera is on (eye-contact share
  etc.). The average of all of them is compared with `pass_average`.
- **Fillers:** Whisper drops "um/uh" unless primed; `transcribe.py` passes a disfluent `initial_prompt`. How reliably that keeps
  fillers on real speech is **untested** (the only clip tried had none).
- **PyAV pitfall:** faster-whisper 1.2.1's own decoder fails with current PyAV (`metadata_errors`); `transcribe.decode` decodes
  with PyAV itself and passes a float32 array. On Windows the CUDA DLLs come from `nvidia-cublas-cu12<12.9` + `nvidia-cudnn-cu12`.
- Camera: `frontend/src/practice/useFaceSignals.ts` + `faceMetrics.ts` (MediaPipe FaceLandmarker in the browser, assets
  self-hosted in `frontend/public/mediapipe/`, video never leaves the page; only a numeric summary is posted). **Never run on a
  real webcam**: thresholds and left/right signs (`YAW_SIGN`, `GAZE_X_SIGN`...) are unverified.
- Accounts: `auth.py` (scrypt hashes, HttpOnly SameSite=Strict cookie, token stored as SHA-256, 30 days), schema v3 tables
  `users`, `user_sessions`, `practice_profiles`, `practice_attempts` (v3 recreates `practice_attempts`). Separates people on one
  machine; the database is not encrypted.
- Measured (real clip through the running backend, 2026-12-10): attempt 13.6 s warm (transcribe + score), question generation
  5 s, voice synthesis 1.2-1.9 s for 5-7 s of speech, first spoken slice ~3-4 s after the request. **VRAM is the limit:
  23.7 of 24.5 GB with qwen3:14b + FlashHead + Whisper loaded, and FlashHead's render slows to 480-600 ms per slice.**
  `qwen3:8b` as coach would free ~4 GB if it scores well enough (not compared yet).
- UI: `Practice` (home) → `practice/PracticeScreen.tsx`, `Drill.tsx`; `Models` tab (`models/ModelsScreen.tsx`: which model does
  each job, live-conversation model `sophon.source: local|vast`, Vast screen only under "vast"); `Mock interview` is the old
  duplex screen. Sign-in gate in `App.tsx`.
- **Stale backend:** `uvicorn --reload` under `make dev` again failed to pick up config/model changes (Settings save failed with
  `extra_forbidden practice`). Restart `make dev` after backend edits.
- **Sophon 4B-Flash runs locally in WSL and our client works against it (first real-protocol run, 2026-12-10).**
  Start: `wsl -d Ubuntu -- bash /mnt/d/ai_models/sophon/start_4b.sh` (ready in ~4.5 min: `Application startup complete`; the
  script returns, the server stays up; stop with `pkill -f bin/vllm` inside WSL). It uses 22.7 of 24.5 GB, so nothing else fits.
  Measured with `SophonRealtime`: first audio **0.41 s** after speech ends (server-side 0.2 s after it decides to reply), PCM16
  24 kHz in growing chunks (0.16 → 0.96 s), input pcm_f32le 16 kHz accepted, `session.created` at once.
  - **Barge-in is `overlap.decision` with `action: "barge_in"`** (~0.25 s after speech starts), not `audio.cancelled`, which this
    build never sent; `realtime.py` maps both to `cancelled`. A stream of `overlap.decision action=listen` arrives every ~80 ms.
  - Other events seen: `input_audio_buffer.speech_started|stopped` (with ms offsets: usable for the candidate's turn timing),
    `response.created`, `response.speak`, `response.done` (`status: completed`), `rate_limits.updated`.
  - The first request after start is slow (the server runs its own warm-ups; wait for them).
  - Install fixes needed under WSL, all in `start_4b.sh` or the venv: (1) `nvidia-cuda-nvcc`, `nvidia-cuda-crt`, `nvidia-nvvm`
    pinned to `13.0.*` (the install pulled 13.5 against 13.0 headers: FlashInfer's start-up build fails with "CUDA compiler and
    CUDA toolkit headers are incompatible"); (2) `CUDA_HOME` = the venv's `nvidia/cu13`, its `bin` on PATH and made executable;
    (3) `lib64/libcudart.so` and `lib64/libcuda.so` links (pip CUDA has no lib64); (4) **cumulative memory shares**
    (`config/sophon_realtime_flash_4b_wsl.yaml`: 0.55 / 0.46 / 0.60 instead of 0.55 / 0.2 / 0.07), because WSL reports only
    whole-device memory, so each stage's share is measured against the card. With shares too generous (0.76 / 0.84) the card
    filled to 24 GB and first audio took 9-18 s.
  - **Voices.** The interviewer's voice is **`emma`** (user's choice 2026-12-10 after hearing eight), a zero-shot clone: a 3-10 s
    clip in the model's `voices/` folder becomes a voice of that name, no training or restart ("cloned voice from ..." in the log).
    Reference clips are kept in `data/voices/` (git-ignored): `emma`, `george`, `sienna` are Kokoro `bf_emma`, `bm_george`,
    `af_heart` (open licence; made with `tts.synthesise`); `katkat`, `glinda`, `uk_female`, `uk_male` come from Fish Audio
    (personal testing only: see `docs/LICENSES.md`). The drill's Kokoro voice is `bf_emma` so both modes sound alike.
    **The user hates the default voice `chelsie`, and the model falls back to it silently for any unknown voice** (this build
    ships only `chelsie` and `brand`; `ryan_en` does not exist here). `interview/session.py:check_voice` refuses to start a
    session with `chelsie`, an empty voice, or a voice missing from `sophon.local_voices_dir`. Copy `data/voices/emma.wav` to any
    new install (Vast included) before the first session. **Never clone a real person who has not agreed** (the user asked for
    David Attenborough; refused).
  - Fish Audio API: `POST https://api.fish.audio/v1/tts`, header `model: s3-pro-free` ($0, fair use), JSON `{text, reference_id,
    format}` → audio bytes; `GET /model/{id}` describes a voice. Without the `model` header it bills as `s3-pro`.
  - With a clearly candidate-style clip it held the interviewer role and asked a relevant follow-up, first audio 0.7-0.9 s after
    the candidate stopped (measured from the end of the clip, which includes its trailing silence).
  - Not checked: whether it holds the interviewer persona (the only clip used was an interviewer's greeting, and it answered as
    the candidate), a real microphone, long sessions, and the live path through the interviewer face (no VRAM left for it).
- Not built yet: Progress screen, phone access (needs HTTPS for the microphone: user decision pending), spoken-feedback
  barge-in, recording of attempts, per-question rubric overrides.

## Hosted version: phone use with the PC off (user decision, 2026-12-10)

The user chose "fully hosted, PC off": interface, accounts and saved data on Cloudflare, **all models on a Vast machine rented per
session** ("if by phone, then all the models will be through vast"), sign-ups by invite code. They accepted that resumes and progress
are then stored on Cloudflare, which ends "data stays local" for the hosted copy only. The product name is written **MidSentence**
in everything a person sees (user, same day); code, package and folder names stay `midsentence`.

- **Accounts are shared with the user's other sites** (user, 2026-12-10: "there already exists a database for logins in there, shared
  across different projects"). D1 `utility-forge` holds `users` (username, base64 salt + PBKDF2-SHA256 hash), `sessions` (epoch
  expiry) and `attempts`; Utility Forge (`D:\dev\projects\utility-forge`, owner of those tables and their migrations) and Anzan use
  them. **Never alter or migrate those three tables from here.** MidSentence adds only `midsentence_members` (who has joined, and the
  administrator flag), `midsentence_profiles`, `midsentence_attempts`. Username 3-20 of `[A-Za-z0-9_-]`, password ≥ 8, as on the
  other sites. An existing account signs in and is asked for the invite code once to join; a new account needs it at sign-up.
  Our rate-limit rows in `attempts` use keys starting `ms:`. Own cookie (`midsentence_session`), 30 days. `hosted/shared_local.sql`
  recreates the shared tables for `wrangler dev` only; `.dev.vars` needs `LOCAL_DEV=1` (dev serves http under the production host).
- **Live:** https://midsentence.joncastillo.dev = Worker `midsentence` on D1 `utility-forge` (id in `hosted/wrangler.jsonc`), deployed with
  `pnpm --dir hosted run deploy` after `pnpm --dir frontend run build`. `hosted/src/index.ts` is one file, no framework; tables in
  `hosted/schema.sql` (`wrangler d1 execute utility-forge --remote --file schema.sql`). `pnpm --dir hosted run course` regenerates
  `hosted/src/course.json` from `config/curriculum.yaml`: **rerun and redeploy after editing the curriculum.**
- **The practice drill works there without any GPU (2026-12-11, user: "do whats needed for midsentence.joncastillo.dev to work").**
  Cloudflare Workers AI does the model work from the Worker (`ai` binding): `@cf/openai/whisper-large-v3-turbo` transcribes
  (base64 audio in; word times are in `segments[].words`; webm/opus and mp4/aac both accepted; the disfluent `initial_prompt` kept
  every "um" in the test clip), `@cf/meta/llama-3.3-70b-instruct-fp8-fast` scores and writes questions. `hosted/src/coach.ts` holds
  the prompts (same text as `practice/coach.py`: change both), `hosted/src/delivery.ts` is a port of `practice/delivery.py`;
  `pnpm --dir hosted run test` replays 300 cases exported by `scripts/export_delivery_cases.py` and must match exactly (rerun the
  export after changing the Python). The voice is the visitor's device (`frontend/src/practice/speak.ts`, Web Speech), the face is
  a still (`frontend/public/interviewer.jpg`, git-ignored: made from `data/avatar/interviewer.png`, so **build on this PC before
  deploying** or the picture is missing). PDF and .docx go through `env.AI.toMarkdown`.
  - **Cost ceiling:** Workers AI is free to 10,000 neurons a day and billed beyond on a paid plan. `DAILY_NEURONS = 9000` in
    `index.ts` is checked before every model call (table `midsentence_usage`, one row per UTC day); past it the site answers 429
    until midnight UTC. Measured: an answer of 33 s costs ~105 neurons (whisper ~25, coach ~89 per call), so roughly 80 answers a day.
  - Llama quirks: the reply comes in chat-completions shape (`choices[0].message.content`), not `response`; plain `json_object`
    mode returned a broken fragment or an empty list for question writing, so both calls pass a `json_schema` (with `minItems`).
  - Measured through `wrangler dev` (the AI calls are remote even in dev and count against the allowance): whisper 2.4-9.5 s,
    coach ~7 s, a whole answer 9.5-19 s. The same clip scored 3.0 then 3.57: scores wobble between runs.
  - **Never tried in a real browser or on a phone**, and never run signed-in on the live address (I do not create accounts in the
    shared database): hands-free listening, device speech (phones need one tap first) and the live `ai` binding are unproven there.
  - Still not there: the live conversation and the animated face (`/ws/*`, `/api/avatar/*` answer 503); Models/Settings screens.
- **Drill is hands-free by default (user, 2026-12-11: "it should be listening continuously and respond immediately").** After she
  has asked, the microphone opens; 2.5 s of silence after at least 1 s of speech ends the answer (`Drill.tsx` constants; level
  threshold 0.07 is a guess). The first answer of a visit still needs one tap (browsers require it for the microphone). A checkbox
  turns it off (`localStorage ms.handsfree`). The (i) beside "Your question" lists the model doing each job (`/api/practice/models`).
- Accounts are separate from the PC's database (the PC uses scrypt). The first account to join MidSentence is its administrator.
  Worker secrets: `INVITE_CODE`, `VAST_API_KEY` (stored with the user's approval 2026-12-10; nothing reads it yet). Invite code: Worker secret `INVITE_CODE`, local copy in
  `data/keys/hosted_invite_code.txt` (git-ignored). Five failures per address or name lock sign-in for 15 minutes (`auth_failures`).
  Audio and text of answers pass through Cloudflare's AI service (model pages say zero data retention); transcripts are stored in D1.
  http is redirected to https; cookie is Secure, HttpOnly, SameSite=Strict; non-GET requests from another origin are refused.
- **Live conversation on the hosted address: relay built, route to the machine unsolved (2026-12-11).** `hosted/src/live.ts`:
  table `midsentence_runtime` (one row: address, gate token, price, facts about the machine, stage/percent), `PUT|POST|DELETE
  /api/runtime` for the renting side (bearer `RUNTIME_KEY`, Worker secret; local copy `data/keys/hosted_runtime_key.txt`),
  `/ws/interview` relays a signed-in member's socket to `<address>/v1/realtime` with the gate token, `/api/sophon/status|touch|stop`,
  `/api/interview/setup` (instructions + resume/JD). A cron every 5 minutes destroys the machine at the budget cap or after
  `IDLE_MINUTES = 30` without a conversation (user: never destroy at session end; reloading costs more). Destroy checks the label.
  On the hosted page `useInterview(true)` speaks the model's protocol itself. `remote/gate.py` (aiohttp, 127.0.0.1) refuses
  anything without the per-rental token and relays sockets to the model. A registration with `instance_id` 0 is a rehearsal and is
  never shown as a rental (the user once saw a rehearsal's timer).
  - **Cloudflare quick tunnels (`cloudflared tunnel --url`, trycloudflare.com) are not usable for this.** Tried from this PC with
    a dummy model: the service answered 429 on create, the address took ~3 minutes to exist in DNS (asking earlier gets a cached
    "no such name"), and then answered 530 while cloudflared reported a registered connection. The Worker → gate hop has
    therefore **never carried a conversation**. The dependable route is a named tunnel on the user's account with a fixed
    hostname, run on the machine with that tunnel's token: needs the user's approval (new account resource; a token on a rented host).
  - Popen pitfall: reading cloudflared's stderr pipe and then stopping stalls it (4 KB pipe on Windows); use `--logfile`.
- **Where models run on the hosted address (user, 2026-12-11):** on the rented Vast server, except when the visitor's own computer
  has a free GPU able to run them; a device that cannot (an iPhone) does everything on Vast. Today the scored drill there still uses
  Workers AI and the device's voice; moving it to the rented server when one is up is not built.
- **Header rental box (user, 2026-12-11)** beside the signed-in name (`RentalHud.tsx`: `RentalBox`, `HostedRentalBox`,
  `PcRentalBox`): state dot, timer and Destroy always; hover/focus shows what it is doing (with percent), GPU, location, total
  price per hour, download/upload price per GB, interruptible or on demand, cost against the cap. Red in the last 10 minutes
  before the idle destroy. With nothing rented, on the PC it is "Rent GPU server now" + a gear opening the offers screen with
  editable limits (per hour, bid, download price, cap per rental, idle minutes). **The hosted address has no Rent button yet**: the
  Worker cannot rent (needs the offer limits ported to TypeScript and a machine that sets itself up from `onstart` alone).
  None of this has been looked at in a browser.
- Interruptible rentals bid `vast.bid_margin` (15%) above the minimum, still capped by `max_bid_dph`.
- **Next, needs the user's go-ahead (money and secrets):** a model server on Vast (the Python practice engine + FlashHead on Linux),
  reached from the Worker through a Cloudflare Tunnel started on the instance with a tunnel token, never a public port; the Worker
  renting and destroying with the same hard limits as `vast/offers.py` (to be re-implemented and tested in TypeScript); the Vast API
  key as a Worker secret (a new place for it: today it lives only in `.env`). The stale-offer bug must be fixed first.
- **"Run on this device" (user idea, 2026-12-10, not built):** on a capable visitor machine the page could run transcription
  (Whisper), the voice (Kokoro) and a small coach model in the browser over WebGPU, free per session; the animated face cannot
  (FlashHead has no browser build), so that mode shows the portrait as a still. Coach quality at 4B is unmeasured.
- Wrangler has `tunnel create|run|list` (experimental) but no command for public hostnames. Two tunnels on the account
  (`kinetic-tx2`, `oryx-api`) belong to other projects: never touch them.
- **On the PC** (`8e1c5ba`): first account is the administrator (`users.is_admin`, schema v4); rentals, settings and prompts need it;
  every other route and both sockets need a signed-in user; `/api/health` says only `ok` to strangers; `auth.registration`
  `local|invite|closed` (default local: no sign-ups through a public address); the backend also serves `frontend/dist` on 8765.

## Real rentals and the site's own renting (2026-12-11)

- **No conversation with the 29B model has happened yet.** Four machines were created by the test driver
  (scratchpad `vast_v2_test.py`), about $0.37 in all, none reached "loading the model": Spain interruptible lost after 3.5 min;
  South Korea on demand (92.6% reliability, unverified, allowed for that run only) read `offline` after 7 min at ~25% downloaded;
  two more were destroyed by me. The user paused testing ("gpu is too expensive today"); resume only when they say so.
- **Vast's search is unreliable.** It lists machines with `rentable: false` (creating on them fails `no_such_ask`): the search now
  filters `rentable eq true` and `offers.evaluate` rejects them. The same rentable machine showed in 2 of 6 looks seconds apart, so
  `_fresh` (PC) and `fresh` (site) look 8 times before saying a machine has gone. A create can still fail `no_such_ask` at no cost.
- A "machine lost" verdict needs two bad readings 20 s apart, dead states included. An instance's `dph_total` includes storage
  (offer $0.936 became $0.975). The old 45 s speed test at 6 Gb/s cost ~$0.09 in download charges.
- **Never kill the test driver by process id while it may be renting**: that left a billing machine with no driver once. Stop it
  only between attempts, then list our instances on Vast.
- **v2 (29B) facts read from the HF repo:** 56.2 GB download, ~77 GB VRAM, input `pcm16` or `pcm_f32le`, barge-in is
  `response.done` with `status: "cancelled"`. Built-in voices are only `chelsie*`; a clone must be `voices/clone_<name>.wav`
  (6-40 lowercase alphanumerics) and is requested as `clone_<name>`: ours is `clone_emmainterviewer` (copy of `data/voices/emma.wav`,
  bundled into the Worker from `hosted/assets/`, git-ignored: copy it there before deploying from a fresh checkout).
- **Route to the machine:** Worker binding `GPU` (Workers VPC service `midsentence-gpu`) → named tunnel `midsentence-gpu` (no public
  hostname; token in `data/keys/gpu_tunnel_token.txt` and Worker secret `TUNNEL_TOKEN`) → `cloudflared` on the machine →
  `remote/gate.py` on 127.0.0.1:8001 → model on 8000. Rehearsed with a dummy model on this PC only.
- **The site rents by itself** (`hosted/src/rent.ts`, administrator only): `/api/vast/*` and `/api/config` in the PC's shapes so
  `VastScreen` and `RentLimits` are reused; limits in `midsentence_settings`, port of `vast/offers.py` in `hosted/src/offers.ts`
  (parity test: rerun `scripts/export_offer_cases.py` after changing the Python). The machine sets itself up from `onstart`:
  files from `/api/machine/file/*` with a per-rental key, `remote/hosted_agent.sh` reports stage and bytes every 20 s to
  `/api/machine/report` (200 = heartbeat for the watchdog, 410 = destroy yourself). **The model download is the speed test**
  (user's idea): rate over model folder + HF cache after a 90 s warm-up, below `min_sustained_mbps` → destroy and blocklist;
  `hf download --max-workers 16`. Cron also destroys on price above cap, 60 min without ready, or 15 min of silence.
  The panel was checked in desktop WebKit at iPhone size (local copy). The PC path still uses the separate speed test.
- **First rental from the site (2026-12-11, user: on demand, at most $1.20/h, destroy after the tests):** the operator key
  (RUNTIME_KEY bearer) may call /api/vast/*, /api/config, /api/sophon/status|stop so a script can rent through the site's
  own code without an account. The machine fetched its files and reported `installing` one minute after creation.
  **Pitfall on the machine:** `pkill -f hosted_agent.sh` typed over SSH kills the SSH command itself (its own command line
  matches) and leaves the machine without heartbeats; match with `[h]osted_agen[t]`. A deploy takes a few seconds to reach every
  edge: a file fetched right after `wrangler deploy` can be the old one.
- **Her face on the same machine (user, 2026-12-11: "ensure face movement will work on iphone. all on a single vast server"):**
  `remote/face.sh` installs SoulX-FlashHead (pinned revision, Python 3.10 venv, torch 2.7.1+cu128) after the model download and
  starts `avatar_worker/flashhead_worker.py` once the model is ready; stage in `face_stage`, reported as `face` in the site's
  status. `gate.py` `/v1/stage` (what the site's relay now calls): with the worker up, her voice is taken out of the model's
  replies, resampled to 16 kHz and given to the worker, and the page gets slices (voice + JPEG frames) plus `face.hello` /
  `face.flush`; without it, a plain relay. Page: `useInterview` hands slices to `NeuralInterviewer` through `feed`.
  The portrait is bundled into the Worker from `hosted/assets/interviewer.png` (git-ignored copy of `data/avatar/interviewer.png`).
- **Saved versions** of the resume and job description on the site: table `midsentence_documents`, `/api/practice/documents`
  (list, save as new, update, delete; 20 per kind), controls under each text box.
- **First conversation with the 29B model, with her face, through the live site (2026-12-11; instance 65119363, Germany,
  RTX PRO 6000 Max-Q, on demand $1.00/h, destroyed after: 45 min, $0.76).** Scripted candidate (`site_talk.py` in the session
  scratchpad, operator key) → Worker → tunnel → gate `/v1/stage` → model + FlashHead on one card. Recording:
  `data/avatar_trial/site_interview.mp4` (left ear candidate, right ear her).
  - Voice `clone_emmainterviewer` was used; she held the interviewer role and used the resume. Session open 0.8 s.
  - **With the face her first sound reaches the page 3-5 s after the candidate stops** (model reply + 0.96 s slice + render
    + queue). Talk-over: the model stopped her 0.36 s after the candidate began, and the page cut her voice at the same moment.
  - Face: 101 slices, arrival gap median 0.97 s (max 1.38 s; 5 late), render median 491 ms (shares the card with the model),
    ~450 KB per slice = **3.8 Mb/s to the phone**. Voice-only latency was not measured on this run.
  - Timeline: install ~15 min (this host's package downloads were slow), 56 GB in ~10 min at ~700 Mb/s, model load ~6 min.
  - **Set-up faults found and fixed in `remote/`:** (1) the install pulls the newest `nvidia-cuda-nvcc`/`nvvm` (13.5) against
    torch's 13.2 headers, so the voice model's FlashInfer build fails ("CUDA compiler and CUDA toolkit headers are incompatible"):
    `sophon_v2.sh` pins them to the header version; (2) **`serve.sh --port P` also takes P+1 (thinker) and P+2 (voice)**, so the
    model on 8000 held our gate's 8001 and the gate could not bind (its `/health` answered 200 from the thinker): the model now
    runs on 8100; (3) at the default thinker share (0.85) the model held 92 of 98 GB and the face had no room: `--thinker-mem 0.78`
    (model 85 GB + face 6.4 GB = 91.5 GB); (4) FlashHead requirements: `mediapipe==0.10.9` is unpublished, the `nvidia-nccl` pin
    contradicts torch 2.7.1, and the newest `xfuser` needs a newer torch (`custom_op(... tags=)`): pinned `xfuser==0.4.3`.
  - **`pkill -f X` over SSH kills the SSH command whenever its own text contains X**, heredocs included. Put the kills in a
    script file written by an earlier command, or use bracket patterns that the command text does not itself match.
  - `on_machine.py` gives up after ~2 minutes: poll with short commands.
  - Other builds on Hugging Face (sizes read, none run): `Sophon-Realtime-v2-29B-4bit` 22 GB (fits 32 GB VRAM, ~1 s first audio).
- **Direction (user, 2026-12-11): "i'm thinking we dont need full duplex at all"**, pointing at their Agent Assist project
  (`C:\dev\projects\personal\Agent_Assist`: turn-based mock interviewer, pause → transcribe → language model → reply, model picked
  from OpenAI / Claude / local Ollama, models without a key disabled). Asked for: replies from the ChatGPT and Claude APIs, and
  the local abliterated Qwen "if all needed models still fit". "we will rarely use this app": no Docker image, no R2 bucket.
  Fish Audio's Duplex API (`live-3`, $1.00 per session hour, 30 min cap) was priced and not chosen.
- **Turn-based interview on the site (2026-12-11, deployed).** With no GPU rented, the Interview tab shows
  `frontend/src/interview/TurnInterview.tsx`: she asks → you answer → a pause (Settings: 1-4 s, default 1.8) ends the turn →
  `/api/practice/transcribe` → `POST /api/interview/turn {model, history}` → the device says her line (Interrupt and Done buttons).
  `hosted/src/talk.ts`: Claude (Opus/Sonnet/Haiku 5.5 through `@anthropic-ai/sdk`, effort low, refusal fallback on), OpenAI
  (`gpt-6.1-sol`, `gpt-6-luna` through `/v1/responses`), Workers AI Llama (free allowance); a model without its key is greyed
  ("no key"); paid replies capped at `DAILY_PAID_REPLIES` = 400 a day (row `paid:<day>` in `midsentence_usage`).
  Worker secret `OPENAI_API_KEY` is set on the live Worker (user's yes, 2026-12-11; from env `APIKEY_OPENAI`);
  `ANTHROPIC_API_KEY` is **not** (the key in `APIKEY_ANTHROPIC` is invalid), so live greys out Claude. "On this computer": the page asks Ollama at
  `http://127.0.0.1:11434` directly (models listed; a reply from one never run: the 4090 was off limits; from the live https
  origin Ollama must allow it with `OLLAMA_ORIGINS`). Settings also shows a disabled "Live (Fish Audio)" choice: placeholder.
  - Checked on the local copy: OpenAI first turn 4-6 s, follow-up ~2 s; Llama 1-2 s; refusals 422/502; phone-size WebKit layout.
    **`APIKEY_ANTHROPIC` is refused by Anthropic (401 invalid x-api-key, 2026-12-11)**: Claude replies are unproven.
    The listen/speak loop itself has not run in a browser with a microphone.
  - The user's local abliterated Qwen is `hf.co/HauhauCS/Qwen3.8-27B-Uncensored-HauhauCS-Aggressive-MTP-GGUF:IQ4_XS` in Ollama.
- **Her replies from Claude Code on this PC (user, 2026-12-11: "for llm route the prompts to claude code sonnet").**
  `python scripts/claude_bridge.py` (stdlib, 127.0.0.1:8766) answers `POST /reply {instructions, history}` with one
  `claude -p --model sonnet --effort low --tools "" ...` run from an empty folder: ~2.2 s a reply, signed-in Claude Code account,
  no API key. Only the origins in its `ALLOWED` list may ask (others get 403). The interview page finds it (`/health`), lists
  "Claude Sonnet (Claude Code)" under "On this computer" and picks it when nothing else was chosen. **Works only in a browser
  on this PC**, not on a phone and not in live mode (the Worker cannot reach it). Checked in Chromium on the local copy with a speech clip as the microphone: her opening line, the pause ending the
  turn, transcription, her follow-up (2.3 s). Not yet with a real microphone and speakers.- **Turn-based delay (user, 2026-12-11: "voice works but the delay is somewhat too long").** Their first real run: Whisper on the
  site took 6.8 s for one answer, the bridge 2.3 s, pause 1.8 s. Changes: (1) Settings → "Hearing you": the browser's own
  speech recognition writes the words while they speak (`BrowserRecognition` in `TurnInterview.tsx`; Chrome sends that audio
  to Google), Whisper only when it returns nothing; (2) the bridge keeps one Claude Code process started in stream-json mode
  and waiting (`/warm`, and after every reply; each process answers once): 1.2 s a reply; (3) default pause 1.5 s.
  Browser recognition has not been heard working (headless Chromium offers it but returns nothing; the fallback was what ran).
  "Open the conversation in its own window": captions and buttons in a Document Picture-in-Picture window (stays on top in
  Chrome), plain pop-up elsewhere. **Pitfall: `scrollIntoView` returns a promise in current Chrome; returned from a
  `useEffect` it crashes the page on clean-up.** The bridge must be restarted to pick up changes to it.
  The face in this mode is still a still: a moving one needs her splat head (LAM on the GPU) and a voice that arrives as audio.- **Companion: her FlashHead face in the turn-based interview on this PC (user, 2026-12-11: "still allow soulx-flashhead, if
  app is run in desktop").** `make companion` (= `uv run --project backend python -m midsentence.companion`, 127.0.0.1:8766)
  replaces the plain bridge: same `/health`, `/warm`, `/reply` (it loads `scripts/claude_bridge.py` for the Claude Code logic
  and the allowed origins), plus `/face/start|stop` (the FlashHead worker through `NeuralAvatar`) and `WS /face`
  (`{type:say,text}` → Kokoro `bf_emma` sentence by sentence → worker; slices and `flush` back; `said` when all of her line
  has been handed over; `{type:stop}` interrupts). No accounts: allowed origins only. Page: Settings → "Her face" appears when
  `/health` has `face`; Start loads the worker (18 s measured), `NeuralInterviewer` plays the slices, her turn ends at the
  first silent slice after `said`, End unloads the worker (the 8 GB go back). Measured on the 4090 with nothing else on it:
  reply 1.3-1.5 s, first voice+face slice 1.5 s after her line is ready (2.7 s on the first line: Kokoro loads), render 326 ms,
  ~700 KB a slice. Seen in headless Chromium on the local copy (test build with `VITE_BRIDGE` pointing at a spare port); the
  user had not yet tried it. The plain `scripts/claude_bridge.py` still works alone (no face).
  - **Help, projects and the review (user, 2026-12-11).** `hosted/src/help.ts`: table `midsentence_projects` (name, address,
    description; for a public GitHub address the README is read once at save from raw.githubusercontent.com, nothing else is
    ever fetched), `/api/interview/projects` (list, add, change, remove; 20 a person), and `POST /api/interview/help
    {model, history, kind: hints|review, prepare}`: a coach prompt with the resume, job description and projects. `prepare`
    returns `{instructions, prompt}` for a model on the visitor's computer: Ollama directly, Claude Code through the new
    `/ask` on the bridge and companion (an older one without `/ask` → the free Llama). Page: a Help button while she speaks or
    listens (hints under the conversation; the silence that ends a turn is held until the candidate speaks again), a review
    ("Overall: N/5", went well, to improve, a line per question) when the interview ends, "Your projects" in Settings.
    The conversation scrolls inside its own frame (`.captions` max-height; `scrollTop`, not `scrollIntoView`). Reviews are
    not saved. Checked in Chromium on the local copy with Llama; **a local copy of the production build finds the user's own
    companion on 8766 and will start and stop its face: build with `VITE_BRIDGE` set to a spare port for tests.**
  - **Practice uses the companion too (user, 2026-12-11: "practice dont have a start interviewer feature").** The companion
    helpers moved to `frontend/src/interview/companion.ts` (`bridgeHealth`, `openCompanionFace` → `{feed, say, hush, close}`,
    and `keepFace`/`keptFace`/`releaseFace`: Practice keeps her loaded between questions and unloads a minute after the last
    drill closes, or when the page goes away). On the hosted page `Drill.tsx` shows "Start the interviewer" when the companion
    offers a face; after that the question and the spoken feedback come in her voice with her face, and the choice is
    remembered (`ms.practice.face`; "Use her picture instead" turns it off and unloads). Seen in Chromium on a test build
    against a spare-port companion: start 14 s, still there on the next question, unloaded on request.
  - **One connection, from the header (user, 2026-12-11: "a connect to companion button at the header, so that we dont need to
    reconnect").** `frontend/src/interview/companion.ts` holds a page-wide store (`useCompanion`, `findCompanion`, `wakeFace`,
    `sleepFace`); `CompanionBox.tsx` in the header (hosted page only) shows Connect companion / Waking her up / Companion on +
    Disconnect, with what it is and how to use it on hover or focus. Practice and the interview both read `link.face`; neither
    unloads her: only Disconnect or leaving the page does. This replaced the per-screen start in Practice and the
    keep/release timers. Loading gives up after 75 s (a full graphics card) and tells the companion to stop trying.
    **Practice questions wait for a Start button** (user: "interview immediately starts when i click on a question"); the
    following questions of the same run ask by themselves.
    `scripts/register_companion_link.py` registers `midsentence://` for the Windows account (HKCU, `--remove` undoes it;
    registered on this PC 2026-12-11): Connect opens it when nothing answers, the browser asks, and the script's `--start`
    opens the companion in its own console unless port 8766 already answers. Whatever follows `midsentence://` is ignored.
    **Not seen working:** the browser's prompt for the link, and the header path with her face loaded (ComfyUI was running a
    job and the card had 6 GB free; the test showed Start gating, the hover text and the wake-up state only).
  - **Profile tab (user, 2026-12-11: "a separate profile tab that all of the interviews could share").**
    `frontend/src/profile/ProfileScreen.tsx`: resume and job description (with saved versions) and the projects list, moved
    out of Practice's technical section and the interview's Settings. Practice shows a note with "Open your profile" while the
    resume or job description is missing. The projects text (`projectsContext` in `help.ts`) now also goes to the practice
    scorer (`evaluate`, 4,000 characters; hosted only, `practice/coach.py` has no projects) and the interviewer's instructions.
  - **Uploaded PDF and Word files are tidied by the free model (user, 2026-12-11).** `toMarkdown` returns a `## Metadata`
    block (format version, producer, dates), `## Contents`, a `### Page N` heading per page, and the page headers and footers
    glued to the text: the metadata block and page headings are cut by pattern, then `tidyDocument` in `index.ts` asks Llama
    (temperature 0, up to 12,000 characters, inside the daily allowance) to lay the rest out as plain text. Its answer is
    used only if it holds at least 75% of the original's distinct words and adds under 3% new ones; otherwise the extracted
    text is kept. The response carries `tidied`. Checked on a made-up two-page PDF on the local copy (2.4 s). Never log the
    text: it is someone's resume. Profile is now the first tab; Practice is still the screen shown first.
  - **Models through the companion (user, 2026-12-11).** `/health` lists `models` (`MODELS` in the bridge: sonnet, opus,
    fable → `claude-fable-5-2`, haiku; plus `codex` when `codex login status` succeeds); `/warm`, `/reply`, `/ask` take an
    optional `model`. Codex = the CLI inside the Codex desktop app (`find_codex`), run as `codex exec --ephemeral -s read-only`
    with the instructions leading the request. Checked by script: opus 1.6 s, fable 3.9 s, unknown name 422.
    **Codex is not signed in on this PC as a command-line tool, so it is not offered and has never answered.**
  - **The companion starts the tunnel itself (user, 2026-12-11: "it should"), so a phone can use it.** At start it runs
    `cloudflared tunnel run` with the `midsentence-gpu` token (environment, not command line; log and pid in `data/logs/companion_tunnel.*`),
    opens a second door on 127.0.0.1:8001 (where the tunnel delivers; a byte pipe to its own port) and tells the site a token made
    for that run: `PUT /api/companion` every minute with the operator key (`hosted/src/companion.ts`, row `companion` in
    `midsentence_settings`, stale after 150 s). The site passes `/api/companion/health|warm|reply|face/start|face/stop` and
    `/ws/companion/face` to the PC with that token, **administrator only** (their Claude Code account and graphics card; the
    operator key also works, for tests). The page tries this computer first and then the site (`bridgeHealth`); through the site the
    model reads "Claude Sonnet (Claude Code on your PC)". **One far end per tunnel:** the site answers 409 while a machine is rented
    and the companion then stops its cloudflared. `--no-tunnel` keeps it local. Checked through the live site with the operator
    key: health, a reply in 1.5 s, the face socket opens, no key → 401/403. **Her face frames through the tunnel were not run**
    (the user's own companion held the face worker at the time: a second companion's worker crashes, exit 3221225477), nor a
    real phone. Closing the window instead of Ctrl+C can leave cloudflared running: the next start stops it by the pid file.- **Live mode through Fish Audio's Duplex API (built 2026-12-11, off until a key is stored; never run against Fish).**
  The Duplex API has **no language model**: it listens, decides turns and speaks; her words come from `talk.ts`. `hosted/src/fish.ts`
  (`/ws/live`, members only) holds the protocol notes: MessagePack frames to `wss://api.fish.audio/v1/duplex/converse`, bearer key
  on the upgrade, `session.start` → `session.started` (billing starts: $1.00 per session hour, 30 min a session), mic
  `{type:"audio",data}` PCM16 16 kHz, `turn.committed` → our `reply.text {reply_id, text, for, flush, last}`, her voice back as
  PCM16 24 kHz, `reply.interrupted`, `reply.done.heard_text` (only what was heard goes into the history). Page: `liveTalk.ts`,
  chosen under Settings → Conversation (greyed while `/api/interview/models` says `live: false`). Ceiling `DAILY_LIVE_SECONDS`
  = 3600 a day (row `fish:<day>`). To switch on: Worker secret `FISH_API_KEY` (**needs the user's yes: paid, and their standing
  rule is the free Fish model only**), optional `FISH_VOICE_ID` (whether a self-made clone is accepted is undocumented).
  Not used: eager turns, backchannels, ephemeral tokens (undocumented for this endpoint).
  - Rehearsed on the local copy against a stand-in (`fish/fake_fish.mjs` in the session scratchpad; `.dev.vars` `FISH_URL`,
    `FISH_API_KEY=fake-fish-key`: remove both to rehearse nothing): opening line, a candidate turn, a reply cut short, captions, End,
    both from a script and from Chromium with a fake microphone. **Workers pitfall: set `binaryType = 'arraybuffer'` on the accepted
    socket**, or binary frames arrive as Blobs and were forwarded empty.
  - Fish key `APIKEY_FISH_AUDIO` is valid; API credit 1, no top-up.
- **Splat interviewer trial (2026-12-11; user: "splat avatar could be an option").** SoulX-FlashHead is video diffusion, not a
  splat; nothing splat existed before this. Route chosen from research: a LAM head (one image → FLAME-rigged Gaussian head, zip)
  drawn by `@myned-ai/gsplat-flame-avatar-renderer` (WebGL 2), mouth from `wav2arkit_cpu` (ONNX in WebAssembly, 52 ARKit weights
  at 30 fps from 200 ms pieces of sound; the voice is played 0.3 s late to match). `frontend/src/splat/SplatInterviewer.tsx`
  (`speak(samples, rate)`, `hush()`, `unlock()`), copied MIT sources in `splat/vendor/`, bench at
  `/?splat-trial&avatar=<zip>&clip=<wav>` (development server only). Checked in Chromium **drawing on the CPU** (SwiftShader, so
  the 4090 was untouched) with the repo's sample head: loads in ~30 s incl. the model download, jaw values follow the clip,
  blinks. **Not known:** frame rate on a real GPU or an iPhone, how the mouth looks at speed, download size on a phone.
  The lip-sync model drops sound that arrives faster than real time: `speak` feeds it in step with playback.
  - **Her own head is not built** (LAM needs the GPU): install LAM (Windows one-click installer or WSL2), make the zip from
    `data/avatar/interviewer.png`, check it loads in the bench. LAM weights licence unread. Bench files: `D:\ai_models\splat_trial`.
  - Not wired into the interview screens yet: `liveTalk.ts` has `onVoice`/`onHush` for exactly this.
- PC header: a machine with an open `rentals` row that this backend does not hold (`RentalManager.external`) is shown in the
  rental box with Destroy, and left out of the "instances left running" dialog.

## Interview loop (Phase 4, started 2026-12-10)

- `sophon/realtime.py` (`SophonRealtime`): client for `/v1/realtime`, written from the verified v1 protocol above; yields
  `audio | text | done | cancelled | error` events. **Never run against a real Sophon yet** (no rental).
- `sophon/standin.py` (`StandInSophon`): in-process fake of that endpoint with no intelligence: greets, replies with
  `avatar.test_clip` after the candidate speaks then pauses 0.8 s, sends `audio.cancelled` after 0.2 s of speech over a reply,
  rejects input that is not `pcm_f32le` 16 kHz. `InterviewSession` uses it whenever nothing listens on `sophon.local_port`,
  and the UI says so. It is a development aid, not a fallback for real sessions.
- `interview/session.py`: `/ws/interview` (one session at a time). Browser sends float32 16 kHz mic frames (AudioWorklet,
  40 ms, echo cancellation on: `frontend/src/interview/useInterview.ts`); backend returns `state`, `caption`, `turn_done`,
  `interrupted`, `error`. Model audio goes to `NeuralAvatar.speak`, `audio.cancelled` to `NeuralAvatar.interrupt`.
  The interviewer's voice reaches the browser only with the video on `/ws/avatar`.
- Checked with a script client through the running backend and the real FlashHead worker: greeting slices arrive, talking
  over it gives `interrupted` + `flush` ~190 ms later (the stand-in's own 200 ms threshold), the slice cut before the
  interruption arrives with the old epoch, a reply follows the pause. **Not yet done in a real browser with a real microphone**
  (echo cancellation and playback are unproven). Slice arrival was uneven (0.5–1.5 s apart) while another job used the GPU:
  the interviewer needs the GPU to itself.
- **Mock interview now talks to the real local model, voice only (2026-12-11; the user found the stand-in on that screen and
  took it for the product).** `sophon/local.py` (`LocalSophon`, `/api/sophon/status|start|stop`; start and stop are
  admin-only) runs `sophon.local_start` (the WSL script), after stopping the avatar worker and asking Ollama to unload, because
  the model needs the whole card. When the avatar worker is not connected, `InterviewSession` sends her voice to the page on
  `/ws/interview` (`{type: voice, rate}` then binary PCM16; `useInterview.ts` queues it and drops the queue on
  `interrupted`). The signed-in person's resume and job description are appended to the instructions, plus a short
  spoken-style rule. **The stand-in is off unless `sophon.stand_in: true`**: with no model listening the session now refuses
  with a plain message. The model does not speak first: the candidate says hello.
  Checked with `InterviewSession` driven by a script against the real model (not a browser): model ready 250 s after start,
  22.4 GB in use, her first sound 0.16 s and 0.31 s after the candidate stopped, she used the resume in her first question, and
  her audio arrives faster than real time (a 17 s reply was fully delivered in ~4 s), so the page holds a queue and the
  `interrupted` flush matters. **Not yet tried with a real microphone and speakers** (echo into the microphone is the risk).
- Not built yet: local transcription of the candidate (faster-whisper), recording, session rows in the DB, Prepare screen
  (resume, job description, brief), prompt assembly, pause/redo, the SSH tunnel to a rented Sophon.

## Avatar (Phase 7, in progress)

- **Decision (user, 2026-12-10): the interviewer is a neural talking head, not the MetaHuman.** The MetaHuman was rejected on
  looks and lip-sync; everything below about Unreal is kept as a fallback only. Requirements from the user: real-time, free,
  professional-looking.
  - Model: **SoulX-FlashHead Lite** (code Apache-2.0; the Lite VAE is LTX-Video 0.9, Open RAIL-M), checkout and venv in
    `D:\ai_models\flashhead` (Python 3.10, torch 2.7.1+cu128). Linux-only upstream; on Windows: drop `nvidia-nccl`, relax
    `mediapipe` to `>=0.10.9`, pin **`xfuser==0.4.3`** (0.8 imports `fcntl`), run with **`TORCHDYNAMO_DISABLE=1`**
    (torch.compile needs triton). Weights: `Soul-AILab/SoulX-FlashHead-1_3B` (`Model_Lite`, `VAE_LTX`) + `facebook/wav2vec2-base-960h`.
  - It renders fixed slices: 24 frames = 0.96 s at 25 fps, 512x512, and needs the whole slice of 16 kHz audio first.
    Measured on the 4090 without compile: **331 ms per slice**, ~8 GB VRAM. So the voice must be delayed about **1.4 s** to stay
    in sync with the lips (0.96 s slice + ~0.4 s render and transfer). This is inherent to the model.
  - `avatar_worker/flashhead_worker.py`: WebSocket worker on 127.0.0.1:18791. It owns the timeline: speech in (PCM16 16 kHz),
    one message per slice out carrying that slice's audio and JPEG frames, silence slices while listening, `stop` drops speech
    not yet rendered. `scripts/avatar_stream_test.py` streams a WAV in real time, prints the delays and saves an mp4.
    Not yet connected to the backend or the browser.
  - **FlashHead's 1.4 s is too slow for duplex (user, 2026-12-10). Live path is now a hybrid:** FlashHead renders a 24 s
    listening loop offline from near-silence (`data/avatar/idle_base.mp4`), and **MuseTalk 1.5** redraws only the mouth on it
    live. `avatar_worker/musetalk_worker.py` (port 18792, same wire protocol): 2-frame slices, 80 ms look-ahead, Whisper-tiny on a
    rolling 4 s window. Measured: frames arrive a median 149 ms after a slice's last sample (max 230), so the voice needs
    about **230–310 ms** of delay; render 59 ms per 2 frames, ~10 GB VRAM with the loop cached. Env `D:\ai_models\musetalk`
    (Python 3.10, torch 2.7.1+cu128, diffusers 0.30.2, transformers 4.39.2, numpy<2, no mmpose/tensorflow: the mouth box comes
    from MediaPipe `face_landmarker.task`; `torch.load` is patched to `weights_only=False` for the old weight files).
    **Rejected by the user: "looks like a robot with only lips moving".** The worker stays in the repo but is not used.
  - **Working decision (user, 2026-12-10): FlashHead at ~1.4 s for now, wire the rest of the app, fix the face later.**
    Lower-delay candidates continue in the background, not on the main thread.
  - **Ditto trial (background agent, 2026-12-10; awaiting the user's verdict on the video).** `avatar_worker/ditto_worker.py`
    (port 18793, same protocol incl. `epoch`, one-frame slices, 1024x1024). Bench harness, GPU unshared: Ditto's own online
    config (`overlap_v2=70`, 10 steps, cross-faded) 857 ms median; stride 5 cross-faded 497 ms; **"direct" mode (the agent's
    change: newest frames shown at once, joins hidden by a decaying offset, pose low-passed) 296 ms median / 348 max**, 25 fps,
    ~4.7 GB VRAM. Moves head pose, lips and timer-driven blinks; brows never move. **The worker's own end-to-end delay is
    unmeasured** (its runs shared the GPU with FlashHead). Windows recipe: env `D:\ai_models\ditto` (Python 3.10, torch
    2.7.1+cu128), `tensorrt-cu12<11` (TensorRT 11 dropped `BuilderFlag.FP16`), ONNX `lmdm_v0.4_hubert.onnx` + `decoder.onnx`
    into `checkpoints\ditto_onnx`, engines built once into `checkpoints\ditto_trt_win`; the warp network stays PyTorch fp16
    (5-D GridSample; the plugin is a Linux `.so`); import torch before onnxruntime; the worker calls `timeBeginPeriod(1)`.
    PyTorch-only cannot hold real time. Run from the Ditto checkout: `..\.venv\Scripts\python.exe <repo>\avatar_worker\ditto_worker.py --image <portrait>`.
  - **LAM dropped** (agent read the repos, never installed): its audio model outputs ARKit blendshapes with no head pose,
    2.1 s left context, WebGL viewer only, heavy Windows build. Still open: a splat head trained on FlashHead-generated video.
  - **One avatar worker on the GPU at a time**: sharing it with another render job breaks real time for both.
  - **Disk clean-up (user-approved, 2026-12-10):** deleted `D:\ai_models\hunyuan3d2` (+ its HF weights), `D:\ai_models\musetalk`,
    and from `vendor/ace` the 3.0 models, LLM, TTS, ASR zips and the Kairos sample. So `scripts/head_from_image.py` and
    `avatar_worker/musetalk_worker.py` have no environment any more; the recipes above rebuild them. D: had 42 GB free after.
  - **Wiring (2026-12-10):** `backend/midsentence/avatar/neural.py` (`NeuralAvatar`) starts/stops the worker process
    (`POST /api/avatar/start|stop`, log in `data/logs/avatar_worker.log`), keeps the one WebSocket to it, resamples speech to
    16 kHz (`speak(pcm16, rate)`) and fans the worker's slice messages out unchanged on `/ws/avatar`. Browser player:
    `frontend/src/interview/NeuralInterviewer.tsx` schedules each slice's audio and frames together on the AudioContext clock.
    Interruption: `interrupt()` sends `{"type":"flush","epoch"}` to browsers (audio fades in 15 ms) and `stop` to the worker;
    the worker counts interruptions in `epoch`, and a speech slice with an older epoch is shown without sound.
    `POST /api/avatar/test-speech` streams `avatar.test_clip` in real time, `POST /api/avatar/interrupt` cuts it.
    `avatar.engine: neural|unreal` picks the screen. Checked through the backend with a script client: ready 12 s after start,
    first speech slice 0.86 s after speech begins, flush reaches the socket in ~10 ms. **Browser playback itself not yet
    watched by anyone.** The voice the browser plays is the worker's 16 kHz copy; switch to the original 24 kHz later.
  - Portrait: `data/avatar/interviewer.png` (git-ignored), generated with the user's local Krea 2 model through their ComfyUI
    install started headless (`D:\Tools\ComfyUI\ComfyUI`, `.venv\Scripts\python.exe -s ComfyUI\main.py --port 8189` with the
    Comfy Desktop model-paths yaml). Source must be photoreal, facing the camera, eyes on the lens: a turned, illustrated
    picture made the eyes wander.

- `unreal/Midsentence/` is a UE **5.8** C++ project: `MidsentenceBridge` plugin (TCP server on 127.0.0.1:18790, `-BridgePort=`;
  `UInterviewerVoiceComponent` plays PCM16 chunks through a `USoundWaveProcedural` and cuts instantly on `stop_speaking`) and
  `AInterviewerDirector` (all behaviour timing in C++, exposed as Blueprint-readable values for the AnimBP).
- **TCP, not WebSocket:** UE has no stable built-in WebSocket server; a length-prefixed TCP protocol is simpler and has no
  handshake cost. Wire format is documented in `MidsentenceBridgeSubsystem.h` and mirrored in `backend/midsentence/avatar/bridge.py`
  (tested against a fake server in `tests/test_avatar_bridge.py`). Change both together.
- Latency measurement: backend pings every second; the pong carries Unreal's clock, the backend derives the clock offset and
  sends it back, so Unreal can report each chunk's age (`chunk_age_ms`) and the barge-in cut time (`stopped.ms`).
- **Compiles and runs on UE 5.8.4 (2026-12-10)** with MSVC 14.44.35207 (VS 2022 17.14): our modules plus all NV_ACE_Reference
  modules and the James/Claire model plugins, 0 warnings. At start-up ACE 2.5.0 loads, its runtime finds the 4090, both model
  plugins register, and the bridge listens. Port changes needed in NVIDIA's source (marked `Midsentence UE 5.8 port`):
  `ACECoreModule.cpp` (`FConfigFile::FindOrAddSection` removed → `SetString`), `OmniverseLiveLinkListener.cpp`
  (`FJsonObject::Values` key is no longer `FString`). These edits live in the git-ignored plugin folder: **re-apply after re-unpacking**.
  First live test (`avatar_send_wav.py`, tone clip, no character in the scene yet so audio went through the procedural wave):
  30 fps offscreen at 1080p, GPU frame 4.3 ms, barge-in cut 22.8 ms. **Open:** underrun counter read 109–153 on a 6 s clip
  (probably counting the empty buffer before/after speech — check), and `chunk_age_ms` went negative once (clock-offset jitter).
  **Not yet exercised: Audio2Face inference itself** (needs a MetaHuman with the ACE component and AnimBP node).
- **MetaHuman by script (2026-12-10):** works headless: `UnrealEditor-Cmd.exe <uproject> -run=pythonscript -script=...`
  with `unreal.MetaHumanCharacterEditorSubsystem` (create via `MetaHumanCharacterFactoryNew`; body constraints, skin, eyes, makeup,
  1397 face-model coefficients, 79 face landmarks, grooms/outfits via wardrobe items, `request_texture_sources` and
  `request_auto_rigging` with `blocking=True`, `build_meta_human`). Epic's own examples: `Engine/Plugins/MetaHuman/MetaHumanCharacter/Content/Python/examples/`
  and the experimental `MetaHumanGenerator` toolset. Probe: `unreal/scripts/mh_probe.py`. **Blocked on "MetaHuman Creator Core Data"**
  (engine optional content, installed from the Epic Games Launcher): without it there is no texture synthesis (skin editing
  disabled), no hair, no clothing and no presets. Cloud steps (textures, auto-rig) untested; they may need an Epic sign-in.
- **Interviewer pipeline, all by script (2026-12-10).** `unreal/mh.ps1 <script> [-Stay] -Key=Value...` runs `unreal/scripts/*.py` in the
  full editor, offscreen (the `-run=pythonscript` commandlet has no renderer, so texture baking fails there). Without `-Stay` the
  editor quits when the script returns; `mh_render.py` needs `-Stay` and quits itself. Order: `mh_build_interviewer.py -Steps=copy`
  (copy a preset) → `mh_style.py -Look=look_*.json` (body, skin, eyes, makeup, grooms and hair colour) → `mh_face.py -Edits=face_*.json`
  (move the 81 sculpt landmarks; x = her left, y = forward, z = up, cm) → `-Steps=textures,rig,build` → `mh_render.py`.
  `mh_track.py` runs Epic's face-contour tracker on a 512² image (works on illustrations too) for measuring a reference against a render.
  Cloud texture download and auto-rig work headless and sign in with the Epic account already on this machine.
  Generated assets live in `Content/` (git-ignored, ~1.7 GB): `/Game/Interviewers/<Name>/MHC_<Name>` is the editable character,
  `/Game/MetaHumans/MHC_<Name>/BP_MHC_<Name>` the assembled one. Current interviewer: **Sienna** (from preset Vivian).
  - **Shader Model 6 is required** (`D3D12TargetedShaderFormats=PCD3D_SM6` in `DefaultEngine.ini`). Under SM5 the face skin material
    exceeds 16 samplers, fails to compile and the face bakes grey.
  - **Assembly needs nearly all 32 GB of RAM** (parallel skeletal-mesh builds at ~4.6 GB each). `mh.ps1` passes
    `Editor.AsyncSkinnedAssetCompilation=0` (lowest free RAM then ~1.5 GB instead of ~0.2 GB) and stops the editor if free RAM stays
    under 300 MB. The PC hard-reset once during an assembly while another heavy job was running: run nothing heavy alongside it.
  - Assembly logs "Cannot break link" errors for `CR_MetaHuman_HeadMovement_IK_Proc` and `Face_ControlBoard_CtrlRig` in
    `/Game/MetaHumans/Common`; the character is still produced. Effect on facial animation unknown until Audio2Face drives it.
  - Limits: one outfit (`WI_DefaultGarment`), longest straight hair is shoulder length, skin tone stops at a deep natural brown,
    no mole/blemish setting (paint into the baked face texture after assembly; every re-assembly rebakes it).
  - `take_high_res_screenshot` pumps Slate and re-enters a Slate tick callback: advance state before calling it.
- **Audio2Face drives the interviewer's face (verified 2026-12-10).** Speech sent over the bridge moves her lips, lids and brows in
  the running app; barge-in on the ACE path measured 12.9 ms; 29–30 fps at 1080p, GPU frame ~5 ms, 0 underruns.
  - UE 5.8 MetaHumans: the face mesh runs `ABP_Face` (just "Copy Pose From Mesh") and then `ABP_Face_PostProcess` (RigLogic).
    `mh_wire_ace.py -Mode=wire` copies `ABP_Face` to `/Game/Interviewers/ABP_Face_ACE` and inserts `Apply ACE Face Animations` →
    pose asset `/NV_ACE_Reference/mh_arkit_mapping_pose_A2F` before the output. The copy matters: `/Game/MetaHumans/Common` is
    rewritten by every assembly. Python cannot edit anim graphs, so the edit is C++: `UMidsentenceAnimGraphTools`
    (`MidsentenceEditorTools` editor module in the bridge plugin; also `dump_anim_graphs`).
  - At BeginPlay `AInterviewerDirector` finds the actor tagged `Interviewer` and calls `UInterviewerVoiceComponent::AttachToCharacter`,
    which adds the `UACEAudioCurveSourceComponent`, sets the face anim class (`[Midsentence] FaceAnimClass` in `DefaultGame.ini`
    overrides the default) and preloads the model.
  - **The provider must be named.** The plugin default is the cloud provider `RemoteA2F`: without a server every chunk is dropped
    ("no A2F-3D session active") after a 10 s connection attempt. We pass `LocalA2F-Claire-AR` (`AceProvider`; male: `LocalA2F-James-AR`).
  - Stage: `mh_make_stage.py` builds `/Game/Maps/Interview` (character, three rect lights, backdrop, manual exposure, camera at
    eye height 168 cm) and it is `GameDefaultMap`. `scripts/avatar_send_wav.py --shots <dir>` saves frames during speech via the
    bridge's `screenshot` message (development aid).
  - **Aliveness (verified 2026-12-10):** `UInterviewerFaceLifeComponent` on the character carries blink, eye angles, smile and brow
    values written by the director each tick; the `Interviewer Life` anim node (`FAnimNode_InterviewerLife`, inserted after the ACE
    node by `insert_ace_nodes`) adds them as ARKit curves. Audio2Face runs with LowerFaceStrength 1.6, UpperFaceStrength 1.4,
    SkinStrength 1.2 and emotion strength 0.9. The body loops `mhc_mh001_fmn_f_idle` from MetaHuman optional content
    (`[Midsentence] BodyIdleAnimation` overrides).
  - **Graph-node modules must be `UncookedOnly`, not `Editor`.** Under `-game` an `Editor` module is not loaded, the anim blueprint
    loses that node on load ("Failed to find script package ... MidsentenceEditorTools") and the whole face graph silently outputs
    nothing: no lip-sync at all. `MidsentenceEditorTools` is `UncookedOnly` / `PreDefault`, like NVIDIA's `ACEGraphNode`.
  - **Face likeness is unsolved.** Hand-moving sculpt landmarks made her look older twice (user feedback); stop doing that. Skin
    `face_texture_index` 58 adds eye bags. Preset Tuya with the same look was rejected too. Route in progress: picture → 3D head
    with Hunyuan3D-2 (`scripts/head_from_image.py`, env in `D:\ai_models\hunyuan3d2`, needs `diffusers==0.32.2`,
    `transformers==4.48.3`, `numpy<2`; crop to head and shoulders: the full figure gives a tiny face, a tight face crop gives a blob)
    → conform with `conform_to_target_meshes` / `fit_state_to_target_vertices` (Epic examples `example_conform_*.py`). Not fitted yet.
  - Still open: head nod/lean from the director are not applied to the body, Pixel Streaming video untested, local audio muting unsolved.
- **Bridge port is 18790** (was 8790: another local project's dev server held 8790 and Windows let both bind, so the client got
  HTTP replies). The listener is now exclusive (`bInReusable=false`) and logs an error if it cannot bind.
- Toolchain facts for UE 5.8.4 (UnrealBuildTool output, 2026-12-10):
  - MSVC 14.40–14.43 are banned. 14.38.33130 is installed and UBT accepts it, **but it cannot compile the engine's own
    headers** (`Core/Public/Containers/ContainerAllocationPolicies.h(843)`: error C7539, inheriting-constructor bug in that
    compiler). So 14.38 is useless here despite being UBT's stated minimum. **Real requirement: MSVC ≥ 14.44** (VS 2022 17.14).
  - The **Game target needs MSVC ≥ 14.44** ("Module PakFile was precompiled with MSVC toolchain 14.44.35229"), so packaging
    needs VS 2022 updated to 17.14 (or the 14.50 toolset UBT prefers). Until then use the editor binary with `-game` (`unreal/run.ps1`).
  - Editor-target builds fail with "Unable to build while Live Coding is active" whenever *any* UE 5.8 editor is open on this
    machine, even at the project browser. Close it first; never kill the user's editor.
  Expect compile errors on the first real build.
- A2F (2026-12-10): zips are in `vendor/ace/` (plugin `NV_ACE_Reference-UE5.6-v2.5.0rc3.zip`, plus 2.3 and 3.0 model zips, each
  holding per-character `NvAudio2Face{Claire,James,Mark}[Regressive]-UE5.6-v2.4.0.zip` plugins — not unpacked yet). The core plugin
  is unpacked to `Plugins/NV_ACE_Reference/` (git-ignored, ships prebuilt 5.6 binaries + full source, `"Installed": true`,
  `EngineVersion 5.6.0`). **2.5 headers confirm the API used in our `WITH_ACE` code** (`ACERuntimeModule.h`: both
  `AnimateFromAudioSamples` overloads, `EndAudioSamples`, `CancelAnimationGeneration`, `AllocateA2F3DResources`; `ACETypes.h` exists).
  Still never compiled. Port prep done: 5.6 `UnrealEditor-*` binaries and `Intermediate/` removed, `Installed: false`, `EngineVersion`
  dropped, plugin + James/Claire regression model plugins (`A2FLocalJamesAR` etc., unpacked from the 2.3 zip) enabled in the `.uproject`.
  The only engine-version gate is `#if (UE_5_5_OR_LATER && !UE_5_7_OR_LATER)` in each `*.Build.cs`, and it **only** switches
  `bWarningsAsErrors` — so on 5.8 warnings stay warnings and no gate edit is needed. Each model plugin bundles its own
  Audio2Emotion model (`nvaim.plugin.a2e.trt`, ~1.2 GB), so emotion inference is local and needs no separate download.
  The core plugin also carries a 2.4 GB Nemotron GGML model for `GPTLocal`, which we do not use.
  **Wiring recipe** (from NVIDIA's Kairos sample, `vendor/ace/KairosSample`, a UE 5.3 project — reference only, do not open in 5.8):
  the MetaHuman `Face_AnimBP` gets an `Apply ACE Face Animations` node (`AnimGraphNode_ApplyACEAnimation`) using pose asset
  `/NV_ACE_Reference/mh_arkit_mapping_pose_A2F`; the character actor gets a `UACEAudioCurveSourceComponent`, which plays the
  audio itself through an internal `UAudioComponent` (props: `BufferLengthInSeconds` default 0.1, `Volume`, `SoundGroup`, attenuation).
  **Barge-in:** `UACEAudioCurveSourceComponent::Stop()` is public (game thread only): zero volume, stop audio, detach consumer,
  clear animation buffer. `StopNow` calls it after `CancelAnimationGeneration`; measure the real cut time once it runs. Earlier note:
- A2F: NVIDIA downloads need a developer login; the user is placing the zips in `vendor/ace/`. Plugin goes to
  `unreal/Midsentence/Plugins/NV_ACE_Reference/`, which flips `WITH_ACE` in `MidsentenceBridge.Build.cs`. The `WITH_ACE` code
  was written from the 2.4 docs and never compiled; the plugin itself targets 5.6 and must be ported to 5.8.
- **Pixel Streaming:** `vendor/PixelStreamingInfrastructure` (branch `UE5.8`, MIT, git-ignored; `unreal/signalling.ps1 -Setup` recreates it).
  Signalling server: streamer port 8888 bound to 127.0.0.1; **player port 8880 has no bind option and listens on all interfaces**,
  so `signalling.ps1` writes a random per-launch token to `data/keys/pixelstreaming_player_token` and passes `--player_token_file`.
  The backend (`avatar/service.py`, `GET /api/avatar/status`) hands the tokenised URL to the local UI. Browser player:
  `frontend/src/interview/InterviewerStream.tsx` using `@epicgames-ps/lib-pixelstreamingfrontend-ue5.8` with all input disabled.
  Verified: server starts, refuses tokenless access, frontend builds. **Not verified: an actual stream** (needs the Unreal app).
- Open: muting Unreal's local audio device while still feeding Pixel Streaming (not solved yet); MetaHuman characters, set,
  lighting and the AnimBP are editor work that has not started; signalling server and the browser player are not set up.
- Test tool: `scripts/avatar_send_wav.py clip.wav [--interrupt-after 2]` streams a WAV in 40 ms chunks and prints timings.

## Gotchas

- `uvicorn --reload` under `make dev` did not pick up backend edits made while it was running; restart `make dev` after backend changes.
- Vast list endpoint: `GET /api/v1/instances/` **with** trailing slash (without it the response is not JSON). Keyset-paginated, 25/page.

- This machine: Unreal Engine **5.8** (`D:\dev\tools\UE_5.8`, user reports 5.8.4) and **5.7** (`D:\dev\tools\UE_5.7`) are installed;
  Blender 5.3.1 is at `D:\dev\tools\Blender 5.3\blender.exe` (not on PATH — call it by full path).
  `UE_5.7` is incomplete (no `Engine/Build/Build.version`) — ignore it. UE 5.8.4 has PixelStreaming2, MetaHuman, RigLogic, HairStrands
  and engine headers. Visual Studio 2022 17.12 with MSVC x64 is installed. Disk: D: ~130 GB free, C: ~20 GB (keep downloads on D:).
  **Engine decision (2026-12-10): try UE 5.8.4 first** by compiling the A2F-3D plugin's MIT C++ source (shipped inside NVIDIA's
  `nv_ace_reference-ue5.6-v2.5.0rc3.zip`) against 5.8. Reasons: no A2F build exists for 5.7/5.8, the PS2 `UE5.6` infra branch is
  end-of-life, and MetaHumans assembled in 5.8 "only work with Unreal Engine 5.8 or later" (Epic upgrade-scenarios page).
  Fallback if the port fails: install UE 5.6 (~60 GB).
- The 4090 had 23.8 of 24.5 GB VRAM in use at check time (ComfyUI, NVIDIA Broadcast and others were running). Close them before Phase 6/7.
- Hugging Face cache lives at `D:\ai_models\huggingface` (`HF_HOME`, user variable); `C:\Users\<user>\.cache\huggingface` is a
  junction to it. C: fills up easily: keep downloads, caches and models on D:.
- uv prints a `VIRTUAL_ENV ... does not match` warning if another project's venv is active; harmless.
- `make` here is Cygwin's; recipes must stay shell-neutral (single commands, no bashisms).
- Vite scaffold is Vite 8 / TypeScript 7 / React 19 with oxlint.

## Phase status

1. Skeleton — **done** (2026-12-10).
2. Vast manager — **built and passing in dry run** (2026-12-10). Real rental outstanding; Vast work paused by the user.
3. Sophon on Vast — paused with it.
5. Practice course with scoring — **working end to end locally** (2026-12-10); visual redesign and phone access in progress.
4. Interview flow — **started**: live loop (mic → voice model → interviewer, captions, barge-in) runs against a local stand-in.
7. MetaHuman interviewer — **in progress, brought forward** (user wants avatars first).
