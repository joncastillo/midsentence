# Licences

Status as of 2026-12-10. "Verified" means read on the primary source that day.

| Component | Licence | Status | Source |
| --- | --- | --- | --- |
| Sophon-Realtime code and weights | Apache-2.0 (see each build's `NOTICE` for third-party parts) | Verified | github.com/adventists-ai/sophon-realtime, HF model card |
| Audio2Face-3D SDK, UE5 plugin | MIT | Verified (README table; LICENSE files not opened) | github.com/NVIDIA/Audio2Face-3D |
| Audio2Face-3D models | NVIDIA Open Model License | Verified (README table) | same |
| Audio2Emotion models | Custom; use allowed with Audio2Face only | Verified (README table) | same |
| MetaHuman | Claimed: usable in any engine since 5.6, under the UE EULA, free under USD 1M revenue | **Not verified** - metahuman.com/license requires an Epic login | Confirm in a signed-in browser |
| Pixel Streaming Infrastructure (UE5.8 branch) and `@epicgames-ps/lib-pixelstreamingfrontend-ue5.8` | MIT | Verified (LICENSE.md, npm metadata) | github.com/EpicGamesExt/PixelStreamingInfrastructure |
| ECharts | Apache-2.0 | Standard | npm |
| FastAPI, Pydantic, Uvicorn, httpx, PyYAML | MIT / BSD | Standard | PyPI |
| React, Vite | MIT | Standard | npm |
| @dnd-kit/core, @dnd-kit/sortable, @dnd-kit/utilities (the writers order is dragged) | MIT | Standard | npm |

Animation, clothing and set assets are added to this table when they are brought in (Phase 7), each with its source and licence.

## Added 2026-12-10 (practice course and neural interviewer)

| Component | Licence | Notes |
| --- | --- | --- |
| SoulX-FlashHead (code) | Apache-2.0 | Interviewer's face. Lite VAE is LTX-Video 0.9: Open RAIL-M. |
| wav2vec2-base-960h | Apache-2.0 | Audio features for FlashHead. |
| Kokoro 82M + kokoro-onnx | Apache-2.0 / MIT | Interviewer's voice in the drill. Uses espeak-ng (GPL-3.0) through `espeakng-loader` for phonemes. |
| `inno-kokoro` 0.4.0 (remsky) and its weights `remsky/kokoro-inno-clone-tuner` | Code and adapter Apache-2.0; the baked speaker encoder CC BY-SA 3.0 (from microsoft/unispeech-sat-base-plus-sv, CC BY-SA 3.0; VoxCeleb ResNet34-LM, CC BY 4.0) | Makes a Kokoro voice pack from the chosen Fish voice's sample for `make text` (user, 2026-12-12; the user has permission to clone that voice). Weights fetched once from Hugging Face. |
| faster-whisper / Whisper large-v3-turbo | MIT | Transcription of answers. CTranslate2 MIT. |
| Qwen3 14B via Ollama | Apache-2.0 (model), MIT (Ollama) | Coach. Check the model card of whichever tag is configured. |
| MediaPipe `pose_landmarker_lite.task`, `hand_landmarker.task` | Apache-2.0 | Posture and hands in the browser; same folder. |
| MediaPipe Tasks Vision + face_landmarker.task | Apache-2.0 | Camera signals in the browser; files in `frontend/public/mediapipe/`. |
| pypdf / python-docx | BSD-3-Clause / MIT | Resume and job-description text extraction. |
| Ditto (trial, not used) | Apache-2.0 code; weights licence not checked | Dropped by the user. TensorRT is NVIDIA proprietary, free to use. |
| Sophon-Realtime-4B-Flash | Apache-2.0 | Installed in WSL for a protocol test. |
| Interviewer portrait | Generated locally with Krea 2 | Non-commercial personal use; check Krea 2's licence before any other use. |
| Built-in interviewer `backend/midsentence/avatar/interviewers/indian.png` | Generated locally with Krea 2 (2026-12-11), an invented person | Same as the portrait above. Its voice and Megan's are Fish Audio public voices, referenced by id only (nothing of the voice is stored in the repository). |

Licences in this table come from the projects' own repositories or model cards as read on 2026-12-10, except Qwen3/Ollama,
pypdf and python-docx, which are from memory and should be confirmed.

## Voices (2026-12-10)

| Voice | Source | Terms |
| --- | --- | --- |
| `emma` (the interviewer), `george`, `sienna` | Reference clips synthesised locally with Kokoro 82M (`bf_emma`, `bm_george`, `af_heart`), then zero-shot cloned by Sophon-Realtime | Kokoro: Apache-2.0. Synthetic voices, no real person. |
| `katkat`, `glinda` | Clips generated with Fish Audio's free API model from public community voices "Women KatKat" and "Glinda" | Fish terms (read 2026-12-10): personal, non-commercial use; output must not be used "to develop models that compete with Fish.Audio"; reuse in another system is not addressed. **Personal testing only; not for other users of the hosted site.** |
| `uk_female`, `uk_male` | Fish Audio generations supplied by the user as mp3; originating voice unknown | As above, and unusable if the source voice turns out to be a real person who has not agreed. |

No real person's voice is cloned without their agreement.

## Splat interviewer (trial, 2026-12-11)

| What | Licence | Notes |
| --- | --- | --- |
| `@myned-ai/gsplat-flame-avatar-renderer` 1.4.0 | MIT | WebGL renderer for LAM-format splat heads (npm dependency of the page) |
| `gsplat-talkinghead` source files in `frontend/src/splat/vendor/` | MIT | Avatar controller and wav2arkit lip-sync, copied with its LICENSE |
| `myned-ai/wav2arkit_cpu` (ONNX, fetched by the browser from Hugging Face) | Apache-2.0 | Audio to 52 ARKit blendshapes |
| `onnxruntime-web` 1.29.0, `three` | MIT | |
| Sample head `Jane.zip` from the gsplat-talkinghead repo | repo is MIT; origin of the face not stated | **Bench only, kept outside the repo (`D:\ai_models\splat_trial`), never deployed** |
| LAM (`aigc3d/LAM`) for building her own head | code Apache-2.0; **weights licence not read yet**; FLAME is non-commercial | Not installed yet |

### Her own splat head, built on this PC (2026-12-12; all kept outside the repo in `D:\ai_models\splat_poc`)

| What | Licence | Notes |
| --- | --- | --- |
| Reference picture `reference.png` | Made for this project (Krea 2 drawing, then FLUX.2 Klein 9B edits, in the owner's ComfyUI) | An invented person, not a real one. |
| FLUX.2 Klein 9B (`flux-2-klein-9b-fp8`) | **Not read yet**; thought to be non-commercial (the 4B is said to be Apache-2.0) | Used for two edits of the reference (front view, age). Check before any use beyond this personal app. |
| MiniMax H3 reference-to-video (`minimax_h3_ref2va`, turbo 4-step LoRA) | **Research and personal use only** (as noted when it was installed; model card not re-read) | Renders the training clips of her. Fine for this non-commercial app only. |
| `raincrash/likeness-capture`, `raincrash/likeness-splat`, `metalsplat` | MIT | Video to dataset, the trainer, the `.lsplat` format and viewer. Ported to CUDA on local `cuda` branches (not pushed). metalsplat helpers copied with their MIT notice. |
| ICT-FaceKit (bundled in likeness-capture) | MIT | Face model the splat is bound to. |
| gsplat 1.5.3 (nerfstudio) | Apache-2.0 | CUDA rasteriser for the trainer, built from source. |
| SAM 2.1 hiera-large / small | Apache-2.0 | Person mask (model cards). |
| ViTMatte base / small (composition-1k) | Apache-2.0 on the model cards (likeness-capture's registry says MIT) | Hair-edge matte. |
| Depth Anything V2 **Small** | Apache-2.0 | Depth priors. Base and Large are CC-BY-NC-4.0 and are not used. |
| MediaPipe face landmarker | Apache-2.0 | Face tracking in the capture step. |
| CUDA 12.6 toolkit pieces (nvcc, cudart, cccl) | NVIDIA CUDA EULA | Unpacked to `D:\ai_models\splat_poc\cuda-12.6` to build gsplat; not redistributed. |
| PyTorch 2.14.1, transformers 5.24 | BSD-3-Clause / Apache-2.0 | |
| VGG16 (torchvision) and LPIPS-VGG weights, via likeness-metrics | BSD-3-Clause code; trained on ImageNet, whose terms restrict commercial use | Image-quality check while training her head. Accepted for this personal, non-commercial app (2026-12-12). |

## Typefaces and site libraries (2026-12-11)

| What | Licence | Notes |
| --- | --- | --- |
| Inter, JetBrains Mono (`@fontsource-variable/*`) | SIL Open Font License 1.1 | Self-hosted with the site: text, labels, headings. |
| `@anthropic-ai/sdk`, `@msgpack/msgpack` | MIT / ISC | Used by the Worker (`talk.ts`, `fish.ts`). |
| `kokoro-js` with `@huggingface/transformers`, `onnxruntime-web`, `phonemizer` | Apache-2.0 / Apache-2.0 / MIT / Apache-2.0 (phonemizer carries eSpeak NG, **GPL-3.0**) | Her voice made in the browser (trial, off by default). The model `onnx-community/Kokoro-82M-v1.0-ONNX` (Apache-2.0) is fetched by the visitor's browser from Hugging Face, not shipped with the site. |
| `flag-icons` | MIT | Country flags in the offers table. |
| `docx`, `jspdf` | MIT / MIT | Built in the browser: a tailored resume as a Word file, interview research as a PDF (`frontend/src/jobs/documents.ts`). |
| Painted pictures (`frontend/public/art/`) | Made for this project with Krea 2 in the owner's ComfyUI | Ours; see the Krea 2 row for the model's terms. |
| The logo | Drawn in code for this project | Ours. |

- **Fish Audio voices** (optional, the Interviewer tab): public voice models on Fish Audio's service, spoken with its free model `s3-pro-free` under Fish Audio's terms of service. Each voice belongs to whoever published it; do not choose one that imitates a real person who has not agreed.

- Imperial Script (font, Robert Leuschke; `@fontsource/imperial-script`): SIL Open Font License 1.1. Used for the name and the question screens' title.

## unpdf (hosted site, reading uploaded PDFs)

`unpdf` 3.0.0 (MIT), which bundles Mozilla pdf.js (Apache-2.0). Used by the Worker to read the text of an uploaded resume or job description.

## Added 2026-12-13 (splat maker in the Interviewer tab)

| Component | Licence | Use |
| --- | --- | --- |
| `likeness-splat` source files in `frontend/src/splat/lsplat/` (`splatAvatar.ts` as `splatHead.ts`, `splatRenderer.ts`, `binding.ts`, `format.ts`) | MIT (Sricharan Chiruvolu) | Draws a trained `.lsplat` head in the page; copied with its LICENSE |
| `ict.ts` from `raincrash/likeness` (from its published source map) | MIT | The ICT face model loader the head is posed with |
| ICT-FaceKit model files `frontend/public/splat/ict/` (`ict.json`, `ict.bin`) | MIT (USC Institute for Creative Technologies), `LICENSE-ICT-FaceKit` beside them | Served by the site for the talking splat |
| `myned-ai/wav2arkit_cpu` on the companion (`backend/midsentence/splatmaker.py`, downloaded on first use) | Apache-2.0 (model card, read 2026-12-13) | Speech to the 52 face weights that move the talking splat |

## Added 2026-12-13 (splat training on a rented GPU)

The boot packs `splat-env` and `splat-files` (R2 bucket `midsentence-boot`, private; fetched only by a machine the site
rented, with its rental key) hold the same tools as above, rebuilt for Linux: likeness-capture, likeness-splat and
likeness-metrics (MIT), Splat Studio (the owner's own script), torch 2.14.1 for CUDA 13.0 (BSD-3-Clause, with NVIDIA's CUDA
runtime libraries from PyPI under the NVIDIA CUDA EULA, as every torch wheel ships them), gsplat 1.5.3 (Apache-2.0, built
from source for the RTX 4090 / 6000 Ada and the RTX 5090 / PRO 6000), the models listed above (SAM 2.1, Depth Anything V2
small, ViTMatte, MediaPipe face landmarker, VGG16 / LPIPS) and her base splat.

| Component | Licence | Use |
| --- | --- | --- |
| ffmpeg static build (johnvansickle.com, amd64) | GPL-3.0 (its `GPLv3.txt` is in the pack beside the binaries) | Joins the clips and reads frames on the rented machine. Run as a separate program, not linked. |
| Mesa / libglvnd EGL and GLES libraries from Ubuntu 22.04 (`libgles2`, `libegl1`, `libglvnd0`, `libgl1`, `libglx0`, `libopengl0`) | MIT-style (Mesa, libglvnd) | MediaPipe's face landmarker needs them to load |

## Coding room (2026-12-25)

| What | Licence | Notes |
| --- | --- | --- |
| `pyodide` 314.0.8 | MPL-2.0 (as its npm package states); CPython's standard library is PSF-2.0 | Runs Python in the page, served unmodified. Replaced MicroPython. |
| LeetCode problem statements | LeetCode's own, all rights reserved | Not in the repository. A member's own account brings them; one copy a company is kept in the site's database for signed-in members for three months. |
| `sucrase` 3.35 | MIT | Takes the types off TypeScript in the page. |
| `@codemirror/legacy-modes`, `@codemirror/lang-php`, `@codemirror/language` | MIT | Editor colours. |
| Compiler Explorer (godbolt.org), Wandbox (wandbox.org) | Outside services | Not in the repository. Compile and run the coding room's code when a compiled language is chosen. |
