# Real-time audio-driven photorealistic talking heads (as of 12 December 2026)

Scope: server-side GPU models that take a portrait plus streaming audio and output moving video, judged as replacements
for SoulX-FlashHead 1.3B Lite (0.96 s slices, face about 1.4 s behind the voice on an RTX 4090 in this project).
Nothing was downloaded or run. All numbers are the authors' own unless marked otherwise; none was independently
reproduced. ASCII only.

## Which model gives the lowest measured audio-in to lips-out latency at good realism on one GPU?

### Takeaway
No public diffusion-based (photoreal, generative) talking head shows a measured audio-to-lips delay well under 0.5 s on
a single consumer card: the chunked video-diffusion models (FlashHead, AURA, StreamAvatar, Motar, FlashTalk) all sit
near or above 1 s because each chunk carries about 0.5 to 1.3 s of audio. The only public, single-image, sub-0.5 s
options are the "motion generator + LivePortrait-style warp renderer" family: DyStream (17 ms a frame on an RTX 4090,
60 ms audio look-ahead, code on GitHub) and AVTR-1 (Avaturn, 200 ms chunks, about 300 ms pipeline latency by the
vendor's own comment, TensorRT, non-commercial renderer licence). Both are the same renderer family as Ditto, which
this project rejected for frozen brows, so realism must be checked by eye before switching.

### Cited Findings
- DyStream (Zhejiang Univ. + Univ. of Tokyo; arXiv 2512.24408, v2 dated 02 Feb 2026): video "within 34 ms per frame" on an H200 (5 flow steps); Appendix C: 0.0171 s a frame and 58.48 FPS on an RTX 4090 (i9-13900KF), using 2.37 GB VRAM; 512x512 at 25 FPS; speaker audio encoder has 60 ms look-ahead, listener encoder 0 ms; a frame can be produced right after the first 100 ms audio packet (argued, not measured as first-frame latency) - [DyStream paper](https://arxiv.org/html/2512.24408)
- DyStream renderer is a warp-based decoder (LIA/LivePortrait-style autoencoder) from one reference image; head-pose drift after 180 s is 7.62 degrees mean rotation vs more than 34 degrees without its anchor; it drives both speaking and listening from two audio tracks - [DyStream paper](https://arxiv.org/html/2512.24408)
- DyStream project page links code at github.com/RobinWitch/DyStream and an online web demo, claims speaking and listening latency "under 100ms"; no licence or weights link stated on the page - [DyStream project page](https://robinwitch.github.io/DyStream-Page)
- AVTR-1 (Avaturn / arXiv 2609.22913): 153M-parameter conditional flow-matching Transformer that generates 5-frame (200 ms) motion chunks from the avatar's own audio and the other party's audio; appearance rendered with LivePortrait; per-chunk compute 71 ms on L40S, 91 ms A100, 162 ms RTX 4060 Ti, 232 ms RTX 4060 (0.86x real time); RTX 4090/5090/H100 not benchmarked; no first-frame or end-to-end figure in the report - [AVTR-1 technical report](https://avtr-1.avaturn.live)
- AVTR-1 launch thread: the maker claimed "Sub-200ms end-to-end on one A100 or 4060"; an Avaturn engineer wrote generation is 80-90 ms and about 300 ms is model-side pipeline latency from audio buffering, excluding STT, LLM, TTS and network (the two claims conflict) - [Product Hunt thread](https://www.producthunt.com/p/avaturn-live-2/avtr-1-real-time-open-weights-model)
- AVTR-1 reported FID 14.3, FVD 76.8, CSIM 0.94 (best of the dyadic systems compared), lip sync LSE-C 3.28 (competitive, not best); claims brow movement responds to content and tone - [AVTR-1 technical report](https://avtr-1.avaturn.live); [Product Hunt thread](https://www.producthunt.com/p/avaturn-live-2/avtr-1-real-time-open-weights-model)
- LLIA (Meituan, June 2025, older than the 2026 wave): on an RTX 4090D, 140 ms initial latency at 384x384 (78 FPS) and 215 ms at 512x512 (45 FPS) via consistency-model training, INT8 and concurrent UNet/VAE; repository holds only a README, inference and checkpoints still on the to-do list - [LLIA paper](https://arxiv.org/html/2506.05806v1); [LLIA GitHub](https://github.com/MeiGen-AI/llia)
- Livatar-1 (Hedra, July 2025): 0.17 s end-to-end latency and 141 FPS on a single A10; no code or weights mentioned - [Livatar-1 arXiv](https://arxiv.org/abs/2507.18649)
- AvatarForcing (arXiv 2603.14331, March 2026): 1.3B student, "34 ms/frame"; no code/weights confirmed - [AvatarForcing arXiv](https://arxiv.org/abs/2603.14331); measured by a third party at 14.8 FPS and 0.61 s latency on one H200 - [Motar paper, Table 1](https://arxiv.org/html/2609.10317)
- SoulX-FlashHead paper: streaming audio fragments are "around 1.32 seconds"; Lite 96 FPS, Pro 10.81 FPS (tables say measured on an H20, text says RTX 4090 for Lite); no latency figure - [FlashHead paper](https://arxiv.org/html/2602.07449)

### Inferences
- In chunked video diffusion the face cannot start a chunk until that chunk's audio has arrived, so added delay is at least one chunk of audio plus compute. FlashHead's ~1.4 s matches 0.96 s slice + compute. Any model with 0.5 to 1 s chunks (AURA, StreamAvatar, FlashHead) cannot meet "well under 0.5 s" however fast the GPU.
- DyStream and AVTR-1 generate low-dimensional motion (keypoints / implicit motion) and warp one photo, so they reach 40 to 300 ms. The cost is realism: no new teeth, hair or lighting synthesis beyond what warping allows; this is the same family as Ditto. AVTR-1 even repackages the LivePortrait ONNX weights from `digital-avatar/ditto-talkinghead`, so its picture quality should resemble Ditto's; whether its brows move is the open question (vendor claim only).
- On an RTX 4090 AVTR-1 should run faster than on an L40/L40S (similar Ada chip, higher clocks), but this is unmeasured.
- Best ranking for this project's target, from the evidence: 1) DyStream (measured on a 4090, code public, single image, listening behaviour); 2) AVTR-1 (production-minded streamer with WebRTC, full-duplex listening, but 4090 not measured and adding a new face is undocumented); 3) stay with FlashHead and shorten its slice if its streaming code allows. Diffusion models that are photoreal and public all stay near 1 s.

### Gaps
- No source measures audio-in to lips-out end-to-end for any model on an RTX 4090 including audio buffering; DyStream's "under 100 ms" is a claim on its project page, its 17 ms is compute per frame.
- DyStream weights and code licence were not confirmed (repository not opened).
- No independent side-by-side of DyStream or AVTR-1 head motion and brows against FlashHead.

## Which streaming / causal / autoregressive talking-head models exist (2025-2026), and what are their numbers?

### Takeaway
Late 2025 to late 2026 brought many causal, few-step distilled avatar models, but most are either multi-GPU 14B systems
(LiveAvatar, FlashTalk, TalkingMachines, StreamAvatar), unreleased papers (REST, JoyStreamer-Flash, AvatarForcing, Motar,
LLIA, OmniMate, InteractiveAvatar), or closed products (Livatar-1, TalkingMachines). Public weights that run on one
consumer card: SoulX-FlashHead (Feb 2026), DyStream, AVTR-1, and Kyutai AURA 1.3B (Nov 2026, H100-measured only).

### Cited Findings

Single consumer card candidates
- SoulX-FlashHead (Soul AI Lab; paper 7 Feb 2026, code and weights 12 Feb 2026): 1.3B; Lite 96 FPS or 3 concurrent 25+ FPS streams on one RTX 4090; Pro 30.6 FPS on one RTX 5090 with `FLASHHEAD_LOSSY_ACCEL=1` (20.2 FPS without), news entry dated 2026.11.30 "real-time on a single RTX 5090 with only a slight loss in visual quality"; streaming Gradio demo (single GPU only); code Apache-2.0, weights licence not stated on GitHub; distilled checkpoints still on the to-do list - [FlashHead GitHub](https://github.com/Soul-AILab/SoulX-FlashHead)
- FlashHead quality vs others (HDTF): Lite streaming FID 11.37, FVD 126.52, Sync-C 4.21; Pro streaming FID 9.97, FVD 111.38, Sync-C 5.73; Ditto FID 12.35, FVD 199.13, Sync-C 3.57 at 45 FPS - [FlashHead paper](https://arxiv.org/html/2602.07449)
- Kyutai AURA (release 20 Nov 2026; arXiv 2611.26540, BMVC 2026): 1.3B at 576x576 (or 768x512) 20.7 FPS end-to-end on one H100 (DiT 28.8, VAE 96.9 FPS), playback 16 Hz; 5B at 720p 9.7 FPS on one H100 (playback 25 Hz, so slower than real time); 4 denoising steps; chunks of 4 latent frames (~0.64 s at 25 Hz for 5B); no audio look-ahead; single reference image; over 60 s the 1.3B keeps FVD 179-186 and Sync-C 4.73-4.81, mean CSIM 0.83 to 0.78; no first-frame latency or VRAM reported - [AURA paper](https://arxiv.org/html/2611.26540)
- AURA release: released code with compilation reaches about 16 FPS (1.3B) and 8 FPS (5B) on an H100; example program takes a portrait and an audio file, not live microphone input; 1.3B weights CC BY-NC 4.0, 5B weights and sample code under Snap non-commercial terms; no consumer-GPU statement; Kyutai's demo pairs AURA 1.3B with its Unmute voice stack - [Digital Applied article](https://www.digitalapplied.com/blog/kyutai-aura-live-speech-avatar-single-gpu); licence also reported (with a caveat to verify) by [TechJack Solutions](https://techjacksolutions.com/ai-brief/kyutai-aura-open-source-streaming-avatar-model-20-7fps/)
- AVTR-1 (Avaturn; GitHub with 591 stars, technical report and production back-end "coming soon" on the README at fetch time): 25 FPS output, Linux, CUDA 12 + TensorRT 10, Ampere or later; weights under the AVTR-1 Community License (commercial allowed under USD 10M revenue), renderer and streamer under PolyForm Noncommercial 1.0.0, InsightFace detectors non-commercial; WebRTC transport (TURN/ICE); avatars are the reference PNGs in the download, new-face procedure undocumented - [AVTR-1 GitHub](https://github.com/avaturn-live/avtr-1)
- DyStream: see first section; 2.37 GB VRAM and 58 FPS on an RTX 4090 - [DyStream paper](https://arxiv.org/html/2512.24408)
- IMTalker (Shanghai Jiao Tong Univ., 27 Nov 2025): implicit motion transfer with cross-attention instead of flow warping, flow-matching motion generator from audio, pose and gaze; 42 FPS audio-driven at 512x512 on an RTX 4090; code "will be released", not confirmed - [IMTalker search summary of arXiv 2511.22167 and project page](https://cbsjtu01.github.io/IMTalker)

Multi-GPU or data-centre only
- LiveAvatar (Alibaba Quark; paper 4 Dec 2025, code and weights 8 Dec 2025, ECCV 2026): 14B Wan-based, 4-step DMD; 20 FPS on 5 H800 in the paper, README says 45+ FPS on multiple H800 after v1.1; single GPU needs 80 GB (FP8 build runs in 48 GB); code Apache 2.0, LoRA weights licence not stated; streaming UI and TTS integration not done - [LiveAvatar GitHub](https://github.com/Alibaba-Quark/LiveAvatar); measured by Kyutai at 1.9 FPS end-to-end on one H100 at 480p - [AURA paper](https://arxiv.org/html/2611.26540)
- SoulX-FlashTalk / LiveTalk (Soul AI Lab; report 30 Dec 2025, code and weights 8 Jan 2026): 14B, 0.87 s start-up and 32 FPS on an 8xH800 node; single GPU needs more than 64 GB (about 40 GB with CPU offload) and is not real time; Apache-2.0 repository - [FlashTalk GitHub](https://github.com/Soul-AILab/SoulX-FlashTalk)
- StreamAvatar (Tencent Hunyuan et al.; arXiv 2512.22065, v2 28 Mar 2026): Wan2.2-TI2V-5B base, 3 steps, 25 FPS at 928x704 split over two H800s; first-frame delay 0.33 s DiT + 0.39 s VAE, total end-to-end about 1.20 s including a 0.48 s input chunk buffer; one reference image; talking and listening with gestures; authors note distillation narrows motion range and VAE is over half the time; only a project page, no code or weights stated - [StreamAvatar paper](https://arxiv.org/html/2512.22065)
- TalkingMachines (Character.AI, June 2025): about 18B (Wan 2.1 14B + 1.2B audio module), 2 diffusion steps, 512x512, inference on 1-4 H100 for the score model plus one for the VAE; no numeric latency in text, no code or weights - [TalkingMachines paper](https://arxiv.org/html/2506.03099v1)
- X-Streamer (ByteDance, Sep 2025): real time at 25 FPS on two A100s (search-result summary of the paper) - [X-Streamer paper](https://arxiv.org/html/2509.21574v1)
- Motar (Shanghai Jiao Tong Univ. + Ant Group; 9 Sep 2026): 77M motion generator + 1.7B SD-based renderer, 15.4 FPS and 1.39 s first-frame latency on one H200, 512x512, single image, optional text motion caption; not strictly causal (+/-2 frame window); no code stated - [Motar paper](https://arxiv.org/html/2609.10317)
- JoyStreamer-Flash (JD Technology; v3 31 Mar 2026): 1.3B causal student from a 14B teacher, 4 steps, 16.2 FPS on one unnamed GPU; identity consistency 0.72 vs teacher 0.78; no code; authors say it struggles with fine facial detail - [JoyStreamer-Flash paper](https://arxiv.org/html/2512.11423)
- REST (arXiv 2512.11229, v3 29 Jan 2026): ID-context cache and asynchronous streaming distillation, claims real time; abstract gives no FPS, latency or GPU; no code link - [REST arXiv](https://arxiv.org/abs/2512.11229)
- FlowAct-R1 (arXiv 2601.10103, 15 Jan 2026): full-body interactive video, time-to-first-frame about 1.5 s, 25 FPS at 480p; GPU and code not stated - [FlowAct-R1 arXiv](https://arxiv.org/abs/2601.10103)
- OmniMate (July 2026) and InteractiveAvatar (June 2026): real-time streaming claims with no numbers in the abstracts; OmniMate needs several reference images and a speech sample - [OmniMate arXiv](https://arxiv.org/abs/2607.23023); [InteractiveAvatar arXiv](https://arxiv.org/abs/2606.22905)
- EchoAvatar (SIGGRAPH 2026): drives ARKit blendshapes on a 3D character, not a photoreal portrait - [EchoAvatar](https://huggingface.co/papers/2605.28272.md)

### Inferences
- AURA 1.3B on an RTX 4090 is likely below its 16 FPS playback rate with the released code (16 FPS on an H100 already), and its ~1 s chunk would keep the lag near FlashHead's; it is not a latency upgrade, though it may look better and has no look-ahead. Unmeasured.
- FlashHead Pro now real time on one 5090 (lossy) is a quality upgrade within the current stack, not a latency one.
- Every 14B system needs 48-80 GB per GPU or several GPUs; none fits the 24 GB card beside ComfyUI.

### Gaps
- Not researched for lack of tool budget: MirrorMe (LTX-based, real-time claim), READ (arXiv 2508.03457), Teller, ChatAnyone, PersonaLive, MIDAS, Hallo4, StableAvatar, OmniAvatar, InfiniteTalk (all except the first two are offline, not streaming, per the StreamAvatar timing table), NVIDIA Audio2Face-3D (drives a 3D rig, not a photo), Tavus/HeyGen technical reports.
- Openspline (MIT SDK, image in, PCM audio streamed) was found only through a listing; its "over 90 FPS on an RTX 4090" claim came from a second-hand news summary and was not verified - [Open Source Alternatives listing](https://www.opensourcealternatives.to/item/openspline)
- VRAM is unreported for FlashHead, AURA, AVTR-1, StreamAvatar.

## Which have a published or reproducible streaming implementation that takes audio in chunks as it arrives?

### Takeaway
Shipped live-streaming code exists for SoulX-FlashHead (streaming Gradio demo), AVTR-1 (streamer + WebRTC, full
duplex) and DyStream (online web demo; repository linked). AURA and LiveAvatar publish causal chunked inference but
their released programs take a file, not a live stream. FlashTalk's 0.87 s start-up needs eight H800s.

### Cited Findings
- FlashHead: `gradio_app_streaming.py`, "Only support single GPU", plus a Hugging Face Spaces streaming demo - [FlashHead GitHub](https://github.com/Soul-AILab/SoulX-FlashHead)
- AVTR-1: `avaturn_live_streamer` with TURN/ICE endpoints, conversation engine that adapts a voice agent, audio batched per chunk into one encoder call, audio encoder adapted for streaming by self-distillation - [AVTR-1 GitHub](https://github.com/avaturn-live/avtr-1); [AVTR-1 technical report](https://avtr-1.avaturn.live)
- DyStream: dyadic audio streamed in 100 ms packets in the paper's design; live web demo linked from the project page - [DyStream paper](https://arxiv.org/html/2512.24408); [DyStream project page](https://robinwitch.github.io/DyStream-Page)
- AURA: example program takes a portrait and an audio file; the application must supply live audio and handle interruptions; Kyutai's own demo does it with Unmute - [Digital Applied article](https://www.digitalapplied.com/blog/kyutai-aura-live-speech-avatar-single-gpu)
- LiveAvatar: streaming interaction UI and TTS integration still unchecked on the roadmap - [LiveAvatar GitHub](https://github.com/Alibaba-Quark/LiveAvatar)
- OpenAvatarChat bundles LiteAvatar, LAM, MuseTalk and FlashHead backends; about 2.2 s average full response delay on an i9-13900KF + RTX 4090 (whole pipeline, not the face alone) - [search summary of OpenAvatarChat](https://www.sourcepulse.org/projects/2335327)

### Inferences
- Cheapest test for this project: DyStream or AVTR-1 as a new avatar worker behind the existing face socket, keeping FlashHead as fallback. AVTR-1 needs Linux + TensorRT (WSL or a rented machine); DyStream's platform needs were not checked.
- AVTR-1 and DyStream both model listening, which fits an interviewer who must react while the candidate speaks.

### Gaps
- Whether DyStream's repository contains the streaming server used by its web demo, and under what licence.
- Whether AVTR-1 accepts an arbitrary single portrait (the drawn Krea faces) without per-person preparation.
