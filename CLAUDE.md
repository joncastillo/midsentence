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

### Vast.ai — docs.vast.ai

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

## Gotchas

- This machine: Unreal Engine is **not installed** (no launcher manifest or registry entry), Blender is not on PATH.
- The 4090 had 23.8 of 24.5 GB VRAM in use at check time (ComfyUI, NVIDIA Broadcast and others were running). Close them before Phase 6/7.
- uv prints a `VIRTUAL_ENV ... does not match` warning if another project's venv is active; harmless.
- `make` here is Cygwin's; recipes must stay shell-neutral (single commands, no bashisms).
- Vite scaffold is Vite 8 / TypeScript 7 / React 19 with oxlint.

## Phase status

1. Skeleton — **done** (2026-12-10).
2. Vast manager — next. Needs `VAST_API_KEY` in `.env`.
