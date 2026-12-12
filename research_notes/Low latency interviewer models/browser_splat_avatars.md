# Browser-rendered, audio-driven Gaussian-splat head avatars (state as of 2026-12-12)

Scope: can a photorealistic, audio-driven 3DGS head of one invented interviewer be drawn in real time in Safari on an
iPhone (WebGL 2 or WebGPU), with lips about 0.3 s or less behind the voice, with no video streamed? Context: the app's
bench already uses `gsplat-flame-avatar-renderer` (WebGL 2, LAM-format zip) with `wav2arkit_cpu` (ONNX in WebAssembly),
run only on a CPU renderer so far; the LAM one-image head lacked head pose.

Research method: web search and page fetches only; nothing downloaded or run. "Claimed" means the authors say it;
"measured" means a table of numbers in a paper or a user report. Many items below were not checkable in this session and
are listed under Gaps.

## 1. Audio-driven 3DGS talking-head methods: which can be driven by a small browser model, which need a heavy network per frame

### Takeaway
Most published audio-driven 3DGS talking heads (GaussianTalker, TalkingGaussian, InsTaG, PGSTalker, EGSTalker,
GaussianEmoTalker) are person-specific, trained on 1-5 minutes of video of a real person, and move the Gaussians with a
neural deformation network run on a desktop GPU every frame; none was found with a browser or phone runtime. The
browser-friendly pattern is the opposite split: a small audio-to-blendshape model (ARKit 52 or FLAME parameters) plus a
FLAME-rigged splat head deformed by linear blend skinning in a shader, which is what LAM + LAM_Audio2Expression (and so
the app's bench) do. GaussianHeadTalk (WACV 2026) also predicts 3DMM parameters from audio, so it fits the split in
principle, but has no code link.

### Cited Findings
- GaussianTalker (Cho et al., ACM MM 2024): canonical 3DGS head deformed in sync with audio; paper reports rendering
  "up to 120 FPS" (desktop GPU). Code via project page ku-cvlab.github.io/GaussianTalker; licence not confirmed (a Gitee
  mirror lists none). - [arXiv 2404.16012](https://arxiv.org/html/2404.16012v2); [Gitee mirror](https://gitee.com/github-cnpro/GaussianTalker)
- TalkingGaussian (Li et al., ECCV 2024): deformation-based; keeps a persistent head structure and predicts deformation
  for facial motion. Repo needs a 25 fps, ~512x512, 1-5 min video of the talking person, DeepSpeech or HuBERT audio
  features, OpenFace action units and EasyPortrait tooth masks; no LICENSE file, notice says "for research purposes
  only"; no output fps stated in the README. - [GitHub Fictionarry/TalkingGaussian](https://github.com/Fictionarry/TalkingGaussian); [ECCV paper](https://www.ecva.net/papers/eccv_2024/papers_ECCV/papers/01539.pdf)
- InsTaG (Li et al., CVPR 2025): lightweight person-specific 3DGS synthesizer with universal motion priors (few-shot);
  the TalkingGaussian README says it "is released"; project page fictionarry.github.io/InsTaG; licence not found. - [arXiv 2502.20387](https://arxiv.org/pdf/2502.20387); [TalkingGaussian README](https://github.com/Fictionarry/TalkingGaussian)
- PGSTalker (arXiv 2509.16922, ICONIP 2025) and EGSTalker (arXiv 2510.08587, IEEE SMC 2025, same authors): real-time
  3DGS talking heads; EGSTalker needs 3-5 min of training video, static Gaussian init then audio-driven deformation
  stage. No mobile numbers found. - [PGSTalker](https://arxiv.org/abs/2509.16922); [EGSTalker](https://arxiv.org/abs/2510.08587)
- GaussianHeadTalk (Agarwal, Zhang, Sevilla-Lara, McDonagh; arXiv 2512.10939, 11 Dec 2025; WACV 2026): maps Gaussians
  onto a 3D Morphable Model and predicts the model's parameters directly from audio with a transformer, aiming at
  "wobble-free" temporal stability; claims real-time but gives no fps in the abstract; trained from monocular video; no
  code link on the arXiv page. - [arXiv 2512.10939](https://arxiv.org/abs/2512.10939)
- Audio-Driven Universal Gaussian Head Avatars (Teotia, Rhodin, ..., Theobalt; arXiv 2509.18924, SIGGRAPH Asia 2025):
  person-agnostic speech model maps raw audio into a universal head prior's expression latent (geometry and appearance);
  claims realistic mouth interior appearance and motion; no fps, head pose or code stated; project page
  kartik-teotia.github.io/UniGAHA. - [arXiv 2509.18924](https://arxiv.org/abs/2509.18924)
- GaussianEmoTalker (Yang et al., arXiv 2607.00959, 1 Jul 2026): neutral talking space built with GaussianBlendshapes,
  plus an emotion-conditioned residual from mesh displacement, audio, emotion category and intensity via an attention
  module predicting Gaussian attribute offsets (a network per frame); claims real-time, no fps or code on the abstract page.
  - [arXiv 2607.00959](https://arxiv.org/abs/2607.00959)
- MGGTalk (Gong et al., arXiv 2504.00665, CVPR 2025): monocular, generalizable to unseen identities without per-person
  retraining (depth estimation, symmetry priors); the abstract page states nothing about the audio driver, fps or code. - [arXiv 2504.00665](https://arxiv.org/abs/2504.00665)
- Other names seen but not checked: GSTalker, GaussianSpeech, SynGauss, D3-Talker (few-shot, dual-branch deformation
  fields). - [search listing](https://arxiv.org/html/2508.14449v1); [SynGauss on ResearchGate](https://www.researchgate.net/publication/389618962_SynGauss_Real-Time_3D_Gaussian_Splatting_for_Audio-Driven_Talking_Head_Synthesis)
- TaoAvatar (Alibaba, CVPR 2025): full-body talking avatar; a teacher network is distilled into a lightweight student
  for mobile; 90 FPS on Apple Vision Pro is claimed, but the supplement says animation runs at 20 FPS and rendering
  interpolates to 90 FPS on the headset; student 156 FPS on an RTX 4090; an MNN-based offline port exists. - [TaoAvatar paper](https://openaccess.thecvf.com/content/CVPR2025/papers/Chen_TaoAvatar_Real-Time_Lifelike_Full-Body_Talking_Avatars_for_Augmented_Reality_via_CVPR_2025_paper.pdf); [project page](https://pixelai-team.github.io/TaoAvatar); [MNN TaoAvatar write-up](https://rits.shanghai.nyu.edu/ai/introducing-mnn-taoavatar-photoreal-3d-talking-avatars-offline/)
- LAM's paper: at run time, Gaussians are animated by standard linear blend skinning and corrective blendshapes like the
  FLAME mesh, "no neural networks at runtime"; driving parameters are estimated beforehand and excluded from timings. - [LAM paper, arXiv 2502.17796](https://arxiv.org/html/2502.17796v2)

### Inferences
- The deformation-network family (GaussianTalker, TalkingGaussian, InsTaG, PGSTalker, EGSTalker, GaussianEmoTalker) is
  the wrong shape for a phone browser: a per-Gaussian MLP or tri-plane query every frame, in PyTorch/CUDA, with no web
  port found. They also need minutes of video of one real person; for an invented interviewer that video would itself
  have to be synthesised (for example by the app's FlashHead output), which adds a quality-loss step. This is a judgement,
  not something any source tested.
- The parametric family (LAM, GaussianHeadTalk, GaussianAvatars-style FLAME binding) separates "audio -> small vector
  per frame" from "vector -> splats by skinning", and only the second needs the GPU. That is the only family for which a
  working browser path exists today (LAM + gsplat-flame-avatar-renderer).
- GaussianHeadTalk's transformer audio-to-3DMM idea could in principle be replaced by wav2arkit; its contribution
  (stability) matters less if the head is rigid-rigged rather than freely deformed.

### Gaps
- No fps, licence or code status confirmed for GaussianTalker, InsTaG, EmoTalkingGaussian (not fetched at all), PGSTalker,
  EGSTalker, GaussianHeadTalk, UniGAHA, GaussianEmoTalker.
- No audio-driven 3DGS method was found with a measured phone or browser number. Nothing found newer than July 2026
  specifically on audio-driven browser splat heads beyond the gsplat-talkinghead library (Section 2).

## 2. FLAME-rigged Gaussian head formats and web renderers; what loads what

### Takeaway
The only browser chain found that already does audio -> FLAME-rigged splat head is the LAM family: LAM (one image ->
~81k Gaussians bound to FLAME) exported as a zip, rendered by `gaussian-splat-renderer-for-lam` (aigc3d, MIT, WebGL) or its
fork `gsplat-flame-avatar-renderer` (Myned AI, MIT, WebGL 2, built on mkkellogg GaussianSplats3D), now wrapped by the
React library `gsplat-talkinghead` (MIT, Oct 2026). The zip is LAM-specific (offset.ply + skin.glb + animation.glb +
vertex_order.json); no documented converter from GaussianAvatars, SplattingAvatar, FlashAvatar or GaussianBlendshapes was
found. General splat renderers (Spark, Babylon) render static or skeleton-skinned splats; Spark 2.0 has experimental
linear-blend skinning but no FLAME blendshapes.

### Cited Findings
- LAM (aigc3d, SIGGRAPH 2025): code Apache-2.0, weights under a separate LICENSE_WEIGHT (terms not shown on the page).
  Timeline: Audio2Expression 19 Apr 2025; WebGL chatting avatar SDK via OpenAvatarChat 21 Apr 2025; avatar export
  30 Apr 2025; WebGL render released 20 May 2025; PanoLAM report 9 Sep 2025; MeshLAM (CVPR 2026) report 30 Apr 2026.
  Export is a zip for OpenAvatarChat (guide `tools/AVATAR_EXPORT_GUIDE.md`, needs Blender). - [GitHub aigc3d/LAM](https://github.com/aigc3d/LAM)
- LAM default model ~81,424 Gaussians ("best trade-off"); LAM-20K variant 20,000 points. Limitations: anything FLAME
  cannot model is not reproduced, e.g. "not able to model the tongue movement since FLAME does not model the tongue
  blend-shapes"; without the 2D post-processing network, dynamic wrinkles are missing; one image limits expression
  neutralisation; bad FLAME tracking degrades results. - [LAM paper](https://arxiv.org/html/2502.17796v2)
- `gaussian-splat-renderer-for-lam` (aigc3d/LAM_WebRender): MIT, "lightweight WebGL renderer", input a LAM zip, driven by
  ARKit blendshapes from LAM_Audio2Expression (sample `test_expression_1s.json`); no browser/mobile notes, no benchmarks;
  7 open issues at fetch time. - [GitHub aigc3d/LAM_WebRender](https://github.com/aigc3d/LAM_WebRender)
- `gsplat-flame-avatar-renderer` (Myned AI): MIT; WebGL 2 only (WebGPU not mentioned). Zip holds `avatar/offset.ply`,
  `animation.glb` (clips by index: 0 idle, 1-6 speak variants), `skin.glb`, `vertex_order.json`, optional
  `iris_occlusion.json`. Inputs: 52 ARKit blendshapes (`getExpressionData`), per-bone neck/head rotation deltas
  (`getNeckPose`, Euler YXZ), eye gaze offset (`getGazeOffset`, solves eye-look blendshapes to keep eyes on camera),
  jaw via `jawOpen` and the FLAME jaw bone, chat state (Idle/Listening/Thinking/Responding). Skinning in the vertex
  shader on GPU; depth sort is a WebAssembly radix sort in a CPU worker. Built on `@mkkellogg/gaussian-splats-3d` (MIT)
  and `gaussian-splat-renderer-for-lam`. No performance figures, splat counts or file sizes given. Does not explain how
  to build avatars. - [GitHub myned-ai/gsplat-flame-avatar-renderer](https://github.com/myned-ai/gsplat-flame-avatar-renderer)
- `gsplat-talkinghead` (Navod Peiris, MIT, npm 0.1.2): React components joining the Myned renderer (>= 1.4.0 peer
  dependency) and wav2arkit_cpu in onnxruntime-web; audio resampled to 16 kHz; "neither step needs a server"; adapters for
  OpenAI Realtime, Qwen Realtime, ElevenLabs (volume-only mouth, its SDK exposes only volume and frequency), Vapi,
  LiveKit; four preset avatars (Jack, Jane, John, Sasha) from jsDelivr; emotion prop (neutral, happy, sad, thinking) as
  ARKit offsets on top of lip sync. Article gives no fps, latency, devices or splat counts. Article date ambiguous
  (byline 2 Oct 2026, metadata 11 Dec 2026). - [Radiance Fields article](https://radiancefields.com/gsplat-talkinghead-brings-lip-synced-gaussian-splat-avatars-to-ai-voice-agents); [GitHub NavodPeiris/gsplat-talkinghead](https://github.com/NavodPeiris/gsplat-talkinghead)
- OpenAvatarChat: the LAM avatar is the only option rendered on the client (WebGL-capable browser with GPU); LiteAvatar
  and MuseTalk are server-rendered 2D. - [DeepWiki OpenAvatarChat deployment](https://deepwiki.com/HumanAIGC-Engineering/OpenAvatarChat/6-deployment)
- GaussianAvatars (Qian et al., CVPR 2024 highlight): CC-BY-NC-SA-4.0 with a Toyota Motor Europe notice (commercial use
  needs a licence); saves `point_cloud.ply`, Gaussians bound to FLAME with `--bind_to_mesh`, motion from an `.npz`;
  Python viewers only, no web viewer or export listed; trained from multi-view data tracked with VHAP in the example. - [GitHub ShenhanQian/GaussianAvatars](https://github.com/ShenhanQian/GaussianAvatars)
- Spark (World Labs, sparkjsdev): three.js 3DGS renderer; 2.0 adds experimental linear blend skinning for covariance
  splats; SplatMesh supports dual-quaternion skeletal skinning; per-splat edits for animation. - [Spark 2.0 features](https://sparkjs.dev/docs/new-features-2.0/); [SplatMesh docs](https://sparkjs.dev/docs/splat-mesh/); [GitHub sparkjsdev/spark](https://github.com/sparkjsdev/spark)
- WebGPU splat renderers in papers: WebSplatter (arXiv 2602.03207) reports SparkJS "bottlenecked by CPU-side primitive"
  work dominating frame time (desktop setup); Visionary (arXiv 2512.08478) is a WebGPU Gaussian-splat platform. - [WebSplatter](https://arxiv.org/pdf/2602.03207); [Visionary](https://arxiv.org/pdf/2512.08478)
- Mobile Avatars with Pruned Local Blendshapes (Zhan, Wang, Shao, Zhou; CVPR 2026, arXiv 2605.01854, 3 May 2026):
  WebGPU implementation with a live browser demo and code (github.com/1231234zhan/webavatar); full-body avatars from
  multi-view video; local linear blendshapes per body part, pruned. Face expression control not described. - [arXiv 2605.01854](https://arxiv.org/abs/2605.01854); [project page](https://gapszju.github.io/webavatar/); [demo](https://webavatar.pages.dev/demo.html)

### Inferences
- To put a better (multi-view-trained) head into the existing bench, the realistic route is to produce LAM's zip layout:
  Gaussians in FLAME's canonical space with per-Gaussian binding (offset.ply + vertex_order.json) and the FLAME rig and
  ARKit blendshape set as glTF (skin.glb). GaussianAvatars also binds Gaussians to FLAME triangles, so a converter is
  conceivable, but GaussianAvatars binds to triangles with per-triangle frames while LAM uses per-vertex offsets plus LBS;
  this mapping is unverified and would be custom work. GaussianAvatars' NC licence is acceptable for this personal app.
- Spark's skinning could carry head pose and jaw, but not FLAME expression blendshapes; it would need extra per-splat
  displacement code. The Myned/LAM renderer already has the expression path.
- The Myned renderer's sort runs on the CPU in a worker; on an iPhone that may be the limit, not the GPU (see Section 3).

### Gaps
- Not checked: SplattingAvatar, FlashAvatar, GaussianBlendshapes, GAGAvatar formats and licences; PlayCanvas/SuperSplat
  and Babylon animated splat support; whether mkkellogg GaussianSplats3D is still maintained.
- No public tool found that converts a GaussianAvatars/FlashAvatar/SplattingAvatar head into the LAM zip.
- Contents of LAM_WebRender's open issues (possible iOS bugs) not read.

## 3. Measured frame rates on phones for splat heads

### Takeaway
Only one measured phone number for an animated splat head was found: LAM's paper, ~81k Gaussians, iPhone 16 at 35 FPS,
Xiaomi 14 at 26 FPS (README's later "110+ FPS on Xiaomi 14" is for LAM-20K and conflicts in kind). Plain-splat reports
on iPhones (Babylon) show 30-40 FPS rising to a stable 60 FPS once antialiasing is off. No measured iPhone Safari number
for gsplat-flame-avatar-renderer, gsplat-talkinghead or LAM_WebRender was found.

### Cited Findings
- LAM paper Table 3 (default ~81k Gaussians): MacBook M1 Pro 120 FPS, iPhone 16 35 FPS, Xiaomi 14 26 FPS; A100 280.96 FPS;
  LAM-20K 562.97 FPS on A100. Driving parameters excluded from timings. Whether the phone numbers were in a browser is
  not stated in the extract. - [LAM paper](https://arxiv.org/html/2502.17796v2)
- LAM README: LAM-20K "110+ FPS" on a Xiaomi 14 phone (animating and rendering), 562.9 FPS on A100. - [GitHub aigc3d/LAM](https://github.com/aigc3d/LAM)
- Conflict: secondary summaries quote "26-38 FPS on iPhone 16" and "26 FPS on Xiaomi 14" for the default model versus
  the README's 110+ FPS for LAM-20K; the difference appears to be the Gaussian count (81k vs 20k), not confirmed by the
  authors. - [LAM README](https://github.com/aigc3d/LAM); [LAM paper](https://arxiv.org/html/2502.17796v2); [xugj520 write-up](https://www.xugj520.cn/en/archives/lam-gaussian-avatar-realtime-rendering-2.html)
- Babylon.js forum (Feb 2026), plain splat scene: iPhone 15 Pro and iPhone SE 2 at 30-40 FPS, Samsung S22 60-80, S24
  60-120; creating the engine without antialiasing gave both iPhones a stable 60 FPS (19 Feb 2026); FXAA suggested as a
  cheaper substitute; Babylon dev suspected bandwidth from high-DPI screens with blended overdraw. Splat count not stated. - [Babylon.js forum thread](https://forum.babylonjs.com/t/gaussian-splat-low-performance-on-ios-devices-vs-android/62455)
- Mobile Avatars with Pruned Local Blendshapes (CVPR 2026, WebGPU): claims 120 FPS at 2K on mobile; the teaser lists
  Snapdragon 8 Elite at 120 FPS and iPhone 16 at 60 FPS; RTX 4090 1683 FPS; sustained rate drops (a summary says to
  ~90 FPS after ~10 min from thermal throttling; the supplement's wording is unclear). Full-body avatars, not talking
  heads. - [search summary of CVPR paper](https://cvpr.thecvf.com/virtual/2026/poster/36606); [arXiv 2605.01854](https://arxiv.org/abs/2605.01854); [supplement](https://openaccess.thecvf.com/content/CVPR2026/supplemental/Zhan_High-Fidelity_Mobile_Avatars_CVPR_2026_supplemental.pdf)
- SqueezeMe (Meta): ~60k Gaussians per full-body avatar, three avatars at 72 FPS on Quest 3 with a custom Vulkan
  renderer (native, not browser); the headset handles ~180k Gaussians a frame at 72 FPS; no code release found. - [arXiv 2412.15171 v3](https://arxiv.org/html/2412.15171v3); [project page](https://forresti.github.io/squeezeme)
- TaoAvatar: 90 FPS on Vision Pro by animating at 20 FPS and interpolating rendering (native). - [TaoAvatar paper](https://openaccess.thecvf.com/content/CVPR2025/papers/Chen_TaoAvatar_Real-Time_Lifelike_Full-Body_Talking_Avatars_for_Augmented_Reality_via_CVPR_2025_paper.pdf)
- Qualcomm (Dec 2024) blog on driving photoreal 3DGS avatars on device exists; not read. - [Qualcomm blog](https://www.qualcomm.com/developer/blog/2024/12/driving-photorealistic03d-avatars-in-real-time-on-device-3d-gaussian-splatting)
- Spark iPhone figures (4M Gaussians at 60 FPS on iPhone 14+; 1-3M splats suggested on iPhone) come from a review blog
  and a guide, not from Spark; treat as unverified. - [Swyvl review](https://swyvl.io/blog/best-gaussian-splat-viewers/); [pfretour guide](https://pfretour.com/resources/make-a-gaussian-splat-load-fast-on-phones)
- Myned renderer's own browser table: Safari iOS 14.5+ "Good" (note: "Enable WebGL 2 in Settings"), Chrome Android
  "Good", "may require reduced splat count"; known issues: iOS WebGL context lost when backgrounded, Firefox Android needs
  site isolation for SharedArrayBuffer. - [GitHub myned-ai/gsplat-flame-avatar-renderer](https://github.com/myned-ai/gsplat-flame-avatar-renderer)

### Inferences
- A single ~80k-Gaussian head should fit an iPhone's budget for 30 FPS (LAM's 35 FPS on iPhone 16 is the only direct
  data point); a 20k-40k head plus antialiasing off is the likely way to reach 60 FPS. Lip motion only needs 30 FPS
  (wav2arkit outputs 30 fps), so 30-35 FPS is acceptable for the goal.
- The Babylon result suggests the page should create the WebGL context with `antialias: false` and cap the device pixel
  ratio; this was not tested on the Myned renderer.
- "Enable WebGL 2 in Settings" is likely stale advice (WebGL 2 has been on by default in Safari since iOS 15, from
  general knowledge, not from a source fetched here). If the renderer's worker uses SharedArrayBuffer, the site must send
  COOP/COEP headers for cross-origin isolation; unverified for this renderer.
- iOS context loss on backgrounding means the page must rebuild the renderer on `webglcontextrestored` or on return.

### Gaps
- No measured iPhone Safari fps for any FLAME-rigged splat head in a browser (LAM's iPhone 16 number does not say
  browser vs native in the extract).
- File sizes of LAM zips and the gsplat-talkinghead presets not found.
- No independent check of the webavatar WebGPU demo on iPhone Safari (Safari's WebGPU status on iOS 26 not checked here).

## 4. Audio-to-expression models that run in the browser

### Takeaway
wav2arkit_cpu (Apache 2.0, 1.8 MB ONNX, 16 kHz in, 52 ARKit values at 30 fps out, ~45 ms per second of audio on
unstated hardware) is the one small browser-ready model found; it is LAM_Audio2Expression (Apache 2.0) fused with
wav2vec2-base. Its 52 outputs include eyeBlink and brow channels but no head pose; head motion must come from elsewhere
(the renderer's `getNeckPose` and idle/speak clips). NVIDIA Audio2Face-3D is open (SDK MIT, models NVIDIA Open Model
Licence) and richer (jaw, tongue, eyes, emotion), but ships as ONNX/TensorRT for NVIDIA GPUs with CPU fallback; no
browser path found.

### Cited Findings
- wav2arkit_cpu model card: Apache 2.0; 1.8 MB ONNX; input float32 16 kHz mono `[batch, samples]` (example 1 s);
  output `[batch, frames, 52]`, values 0-1, 30 fps, frames = ceil(30 x samples/16000); includes eyeBlinkLeft/Right,
  browDown/InnerUp/OuterUp, eye look/squint/wide, jaw, cheek, nose, mouth, tongueOut; no head pose; "about 45 ms per second
  of audio", "22x faster than realtime" (hardware not named); based on 3DAIGC/LAM_audio2exp and
  facebook/wav2vec2-base-960h; identity encoder has 12 speakers, export fixed to identity 11; no quality metrics. - [wav2arkit_cpu model card (mirror)](https://hug-proxy.pages.dev/myned-ai/wav2arkit_cpu)
- LAM_Audio2Expression: Apache-2.0; ARKit blendshape coefficients adapted to FLAME topology; streaming script and
  streaming weights; no chunk size, latency, head pose, blink or brow details stated; Python 3.10 with CUDA install
  scripts. - [GitHub aigc3d/LAM_Audio2Expression](https://github.com/aigc3d/LAM_Audio2Expression)
- NVIDIA Audio2Face-3D, open-sourced 24 Sep 2025: SDK (C++/Python) MIT, training framework Apache, Maya and UE5 plugins
  MIT, NIM container under NVIDIA SLA, models (regression v2.3: Mark, Claire, James; diffusion v3.0) under NVIDIA Open
  Model Licence, Audio2Emotion usable only with Audio2Face, sample dataset evaluation-only. Outputs: lip sync, emotion
  from tone, jaw, tongue and eye motion, skin deformation; as mesh deformation, joint transforms or blendshape weights;
  models in "onnx-trt" format; NVIDIA GPU with CPU fallback; no latency numbers. - [Audio2Face-3D README](https://raw.githubusercontent.com/NVIDIA/Audio2Face-3D/release/README.md); [NVIDIA blog](https://developer.nvidia.com/blog/nvidia-open-sources-audio2face-animation-model)
- Audio2Face-3D paper: diffusion network streams audio "with minimal latency" and produces ARKit blendshape weights for
  MetaHuman or custom rigs; NIM supports Ampere and Hopper GPUs. - [arXiv 2508.16401](https://arxiv.org/html/2508.16401v1); [NIM model card](https://build.nvidia.com/nvidia/audio2face-3d/modelcard)
- Audio2Face-3D v3.0 weights on Hugging Face; v2.3 Mark under "license: other". - [HF Audio2Face-3D-v3.0](https://huggingface.co/nvidia/Audio2Face-3D-v3.0); [HF v2.3 Mark](https://huggingface.co/nvidia/Audio2Face-3D-v2.3-Mark/blob/main/README.md)
- A 2026 paper on personalising causal audio-driven facial motion via retrieval exists (not read). - [arXiv 2604.23692](https://arxiv.org/pdf/2604.23692)

### Inferences
- Latency budget with wav2arkit in the browser: with 200 ms audio pieces, the model needs roughly 9 ms per piece at the
  card's quoted rate (unknown hardware; a phone CPU in WebAssembly will be slower, perhaps several times). Lips would then
  trail the audio by one piece (~200 ms) plus inference plus one frame, so about 0.25-0.3 s if played live. But the
  interviewer's audio is synthesised (Kokoro, Fish, companion), so the page can run wav2arkit on each sentence before
  playing it and start audio and blendshapes together: sync error near one frame, with the cost moved to time-to-first-
  sound (one sentence's inference, likely well under 100 ms on desktop; unmeasured on iPhone).
- wav2vec2-based models need some lookahead/context; quality at 200 ms chunks versus whole sentences is not reported.
- Head pose, nods and idle sway: none of the browser models output them. Options: the renderer's idle/speak clips in
  `animation.glb`, procedural motion through `getNeckPose` keyed to audio energy, or a separate small audio-to-head-pose
  model (none found for the browser). This also covers the bench's "LAM head lacked head pose".
- Blinks: the ARKit set has eyeBlink channels, but whether LAM_audio2exp produces natural blinks is not documented;
  procedural blinks are the safe assumption.
- Audio2Face-3D is better kept on the companion PC (RTX 4090) as an alternative source of ARKit weights streamed to the
  page as numbers (tiny bandwidth), not video; a browser port would be custom (ONNX opset/TensorRT specifics unknown).

### Gaps
- No measured wav2arkit latency on an iPhone (WebAssembly SIMD/threads in Safari) was found.
- No quality comparison (lip-sync error) between wav2arkit, LAM_audio2exp and Audio2Face-3D.
- Audio2Face-3D model sizes, whether its ONNX graphs run in onnxruntime-web, and exact ARKit naming not checked.
- Other browser audio-to-viseme options (e.g. TalkingHead.js visemes, Rhubarb, Oculus Lipsync) not researched here.

## 5. Release dates, licences, availability and known weaknesses (summary table)

### Takeaway
For a personal app, the full LAM chain (LAM code Apache-2.0 with separate weight licence, LAM_Audio2Expression Apache-2.0,
wav2arkit_cpu Apache 2.0, LAM_WebRender MIT, Myned renderer MIT, gsplat-talkinghead MIT) is licence-clean and public. The
main quality weaknesses are FLAME's: no tongue, weak mouth interior and teeth, no dynamic wrinkles, one-image heads with
guessed backs and sides. Quality-first methods (GaussianAvatars, multi-view) are non-commercial and need multi-view
capture of a real person, which an invented interviewer does not have.

### Cited Findings
- LAM: SIGGRAPH 2025; code Apache-2.0; weights separate LICENSE_WEIGHT; WebGL render May 2025. - [GitHub aigc3d/LAM](https://github.com/aigc3d/LAM)
- LAM limitations: no tongue (FLAME has none), no dynamic wrinkles without the 2D post network, one image limits
  expression neutralisation, bad FLAME estimates degrade results; mouth interior, teeth, hair and side views not listed
  as limitations by the authors. - [LAM paper](https://arxiv.org/html/2502.17796v2)
- LAM_Audio2Expression: Apache-2.0, April 2025. - [GitHub](https://github.com/aigc3d/LAM_Audio2Expression)
- wav2arkit_cpu: Apache 2.0, 1.8 MB. - [model card mirror](https://hug-proxy.pages.dev/myned-ai/wav2arkit_cpu)
- gsplat-flame-avatar-renderer: MIT, WebGL 2. - [GitHub](https://github.com/myned-ai/gsplat-flame-avatar-renderer)
- gaussian-splat-renderer-for-lam: MIT. - [GitHub](https://github.com/aigc3d/LAM_WebRender)
- gsplat-talkinghead: MIT, npm 0.1.2, 2026. - [Radiance Fields](https://radiancefields.com/gsplat-talkinghead-brings-lip-synced-gaussian-splat-avatars-to-ai-voice-agents)
- GaussianAvatars: CVPR 2024; CC-BY-NC-SA-4.0 plus Toyota notice. - [GitHub](https://github.com/ShenhanQian/GaussianAvatars)
- TalkingGaussian: ECCV 2024; no LICENSE file, "research purposes only"; needs 1-5 min of a real person's video. - [GitHub](https://github.com/Fictionarry/TalkingGaussian)
- Audio2Face-3D: Sep 2025; SDK MIT, models NVIDIA Open Model Licence. - [README](https://raw.githubusercontent.com/NVIDIA/Audio2Face-3D/release/README.md)
- Pruned Local Blendshapes / webavatar: CVPR 2026, code link given, licence not stated, bodies not heads. - [project page](https://gapszju.github.io/webavatar/)
- GaussianHeadTalk (Dec 2025, WACV 2026), UniGAHA (Sep 2025, SIGGRAPH Asia 2025), GaussianEmoTalker (Jul 2026): no code
  link found on arXiv pages. - [2512.10939](https://arxiv.org/abs/2512.10939); [2509.18924](https://arxiv.org/abs/2509.18924); [2607.00959](https://arxiv.org/abs/2607.00959)

### Inferences
- Answer to the objective, as far as the sources go: plausible but unproven. Every component exists publicly and runs in
  a browser (WebGL 2 render with GPU skinning, WebAssembly audio-to-ARKit), LAM measured 35 FPS on an iPhone 16 for an
  ~81k-Gaussian head, and lip sync under 0.3 s is reachable, near zero if blendshapes are computed per sentence before
  the synthesised audio plays. What nobody has shown: this exact stack measured in iPhone Safari, and a head that is
  photorealistic from a single invented portrait (one-image LAM heads are the quality ceiling of the browser path today).
- Practical next step for the bench: generate the invented face with Krea, build a LAM avatar from it, test in Safari on
  the user's iPhone 14 with antialiasing off, compare 20k vs 80k Gaussians, add procedural head pose through `getNeckPose`
  and procedural blinks. The iPhone 14 crashing Safari with WebGPU Kokoro (CLAUDE.md) argues for staying on WebGL 2.
- The invented-face route matters for the project's rule "never clone a real person who has not agreed": methods that
  need minutes of real video of one person do not fit unless the video is synthetic.

### Gaps
- Licence of LAM's weights (LICENSE_WEIGHT text), of the gsplat-talkinghead preset avatars, and of webavatar's code.
- Known iOS-specific bugs in the Myned renderer or LAM_WebRender (issues not read).
- No source compares LAM one-image quality from side views, teeth or hair against multi-view methods on the same face.
