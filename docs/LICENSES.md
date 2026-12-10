# Licences

Status as of 2026-12-10. "Verified" means read on the primary source that day.

| Component | Licence | Status | Source |
| --- | --- | --- | --- |
| Sophon-Realtime code and weights | Apache-2.0 (see each build's `NOTICE` for third-party parts) | Verified | github.com/adventists-ai/sophon-realtime, HF model card |
| Audio2Face-3D SDK, UE5 plugin | MIT | Verified (README table; LICENSE files not opened) | github.com/NVIDIA/Audio2Face-3D |
| Audio2Face-3D models | NVIDIA Open Model License | Verified (README table) | same |
| Audio2Emotion models | Custom; use allowed with Audio2Face only | Verified (README table) | same |
| MetaHuman | Claimed: usable in any engine since 5.6, under the UE EULA, free under USD 1M revenue | **Not verified** — metahuman.com/license requires an Epic login | Confirm in a signed-in browser |
| Unreal Engine 5.6 | Unreal Engine EULA | Not re-read | unrealengine.com/eula |
| Pixel Streaming Infrastructure (UE5.8 branch) and `@epicgames-ps/lib-pixelstreamingfrontend-ue5.8` | MIT | Verified (LICENSE.md, npm metadata) | github.com/EpicGamesExt/PixelStreamingInfrastructure |
| ECharts | Apache-2.0 | Standard | npm |
| FastAPI, Pydantic, Uvicorn, httpx, PyYAML | MIT / BSD | Standard | PyPI |
| React, Vite | MIT | Standard | npm |

Animation, clothing and set assets are added to this table when they are brought in (Phase 7), each with its source and licence.

## Added 2026-12-10 (practice course and neural interviewer)

| Component | Licence | Notes |
| --- | --- | --- |
| SoulX-FlashHead (code) | Apache-2.0 | Interviewer's face. Lite VAE is LTX-Video 0.9: Open RAIL-M. |
| wav2vec2-base-960h | Apache-2.0 | Audio features for FlashHead. |
| Kokoro 82M + kokoro-onnx | Apache-2.0 / MIT | Interviewer's voice in the drill. Uses espeak-ng (GPL-3.0) through `espeakng-loader` for phonemes. |
| faster-whisper / Whisper large-v3-turbo | MIT | Transcription of answers. CTranslate2 MIT. |
| Qwen3 14B via Ollama | Apache-2.0 (model), MIT (Ollama) | Coach. Check the model card of whichever tag is configured. |
| MediaPipe Tasks Vision + face_landmarker.task | Apache-2.0 | Camera signals in the browser; files in `frontend/public/mediapipe/`. |
| pypdf / python-docx | BSD-3-Clause / MIT | Resume and job-description text extraction. |
| Ditto (trial, not used) | Apache-2.0 code; weights licence not checked | Dropped by the user. TensorRT is NVIDIA proprietary, free to use. |
| Sophon-Realtime-4B-Flash | Apache-2.0 | Installed in WSL for a protocol test. |
| Interviewer portrait | Generated locally with Krea 2 | Non-commercial personal use; check Krea 2's licence before any other use. |

Licences in this table come from the projects' own repositories or model cards as read on 2026-12-10, except Qwen3/Ollama,
pypdf and python-docx, which are from memory and should be confirmed.
