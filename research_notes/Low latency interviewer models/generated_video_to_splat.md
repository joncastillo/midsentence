# Generated video of an invented interviewer -> monocular Gaussian-splat head avatar (as of 2026-12-12)

Scope: evaluate "generate videos using H3, and use it to train a gaussian splat". The user later clarified "H3 Video
generator" and "minmax", so H3 = **MiniMax H3 (Hailuo 3.0 / Hailuo-03)**. Hallo3 and Hunyuan are kept as alternatives.
Nothing was downloaded or run; every number below is from a web page, and pages from resellers and blogs are marked as such.
Research budget ran out before every stage could be checked in depth; see each Gaps section.

## 1. What is "H3"? (MiniMax H3 first, then Hallo3 and Hunyuan)

### Takeaway
"H3" is MiniMax H3, released 2026-07-31 as an API model and later as open weights (33B dense transformer) under the
"MiniMax H3 Community License". It makes 4-15 s clips with native audio, at 2K through the API and 768p with the open
weights. It can take reference images plus a reference audio clip, and one official example shows a face speaking supplied
dialogue. **The licence forbids using H3 outputs to improve any other model.** That is a direct conflict with training an
avatar on its output, at least for the open weights.

### Cited Findings
**MiniMax H3: identity, date, capability**
- Official announcement dated 2026-07-31: "MiniMax H3", "a general-purpose multimodal generation model". It has unified
  context across text, images, video and audio, native stereo sound, image-to-video reference and editing,
  audio-video reference and editing, video-to-video motion transfer, multi-shot, and output "up to 15 seconds at 2K
  resolution". No lip-sync claim; weights were promised "in the coming days, subject to applicable laws and regulations"
  — [MiniMax blog](https://www.minimax.io/blog/minimax-h3)
- "Hailuo 3.0" and "Hailuo 03" are aliases; the API endpoint is labelled "Hailuo-03". It succeeds Hailuo 2.3 (secondary
  summary) — [HF community blog](https://huggingface.co/blog/ResterChed/minimax-h3-hailuo-3-0)
- fal's launch post: "MiniMax H3 (Hailuo-03) ... Open-weight multimodal video model with native stereo audio ... up to 9
  images, 3 video clips, and 3 audio clips as references ... Weights will be released soon" — [fal on X](https://x.com/fal/status/2083008450460541238?lang=en)
- WAIC preview on 2026-07-17, then access on 07-31 (blog, unverified) — [Picasso IA blog](https://blog.picassoia.com/hailuo-3-0-release-date-minimax-new-video-model-explained)
- H3 Max: an RL post-trained variant live 2026-08-23, 768p output, "a 5-second clip in about 3 seconds" (reseller
  claim, unverified) — [Hermosso](https://hermosso.com/blog/hailuo-3-guide)

**Open weights (official model card)**
- The H3-Omni-Transformer is "a 33B-parameter dense, single-stream Transformer". About 13B of that sits in AdaLN branches
  not needed for inference. Checkpoints are BF16. The FL2VA checkpoint does text-to-audio-video and first/last-frame image to
  audio-video. The Ref2VA checkpoint takes reference images, videos and audio — [HF model card MiniMaxAI/MiniMax-H3](https://huggingface.co/MiniMaxAI/MiniMax-H3)
- Local open-weight output is **768p** (short side). The 2K output comes from "H3-Regenerate-2K", which is **not**
  open-sourced and is API only. Durations are 4-15 s. Reference video or audio clips must each be 2-15 s, 15 s total — [HF model card](https://huggingface.co/MiniMaxAI/MiniMax-H3)
- There is no standalone audio-to-video (lip-sync) task. The Ref2VA example shows a face animated to speak supplied dialogue,
  with timbre from a reference audio clip, and its own analysis says identity is "fully_preserved". There are no formal
  consistency metrics — [HF model card](https://huggingface.co/MiniMaxAI/MiniMax-H3)
- The card gives no VRAM or timing figures. Its only sample is SGLang on 4 GPUs — [HF model card](https://huggingface.co/MiniMaxAI/MiniMax-H3)
- Community VRAM figures (not official, unverified):
  - An INT8 repo reports a 16.36 GB peak with group offload for a 124-frame 544x960 clip — [abhishekchohan/minimax-h3-int8](https://huggingface.co/abhishekchohan/minimax-h3-int8)
  - Spheron reports a 26.3 GB peak per GPU on 2x RTX 5090 (BF16, layer offload) with ~384 GB host RAM, and 66 GB per GPU
    on 4x H100 — [Spheron guide](https://www.spheron.network/blog/deploy-minimax-h3-gpu-cloud/)
  - "12 GB with offloading" claims exist; one reviewer notes 42.5 GB of weights cannot fit without heavy offload — via
    [Atlas Cloud](https://www.atlascloud.ai/blog/guides/minimax-h3-open-source-weights) (search summary)
  - FP8 quant — [abhishekchohan/minimax-h3-fp8](https://huggingface.co/abhishekchohan/minimax-h3-fp8)

**Licence of the weights (official LICENSE file)**
- Excluded Territories: "the European Union, the United Kingdom, the Republic of Korea and the United States of America".
  The licence is granted only outside them (Sec. I.3, I.5, II) — [LICENSE](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)
- MiniMax calls the exclusion "not yet, not ever". Organisations there may apply. The API is available globally — [QA-about-License](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/docs/QA-about-License.md)
- No separate non-commercial tier. Authorisation is needed above US$20M yearly revenue. Commercial products must display
  "MiniMax H3" — [LICENSE](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)
- Outputs: "MiniMax claims no rights over the Outputs you generate". Machine-generated content distributed publicly must be
  disclosed as such (Exhibit A item 12). Impersonating a person without consent is forbidden (item 13) — [LICENSE](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)
- **Sec. V.3:** "You may not use the MiniMax H3 Works or any of their Outputs or results to improve any other" model, except
  H3 or its Model Derivatives. Sec. I.11 counts models trained on Outputs (distillation or synthetic data) as Model
  Derivatives — [LICENSE](https://huggingface.co/MiniMaxAI/MiniMax-H3/blob/main/LICENSE)

**API price and terms**
- Official pay-as-you-go: 2K at $0.13 per output second ($7.80 a minute); 768p at $0.09 per second (closed beta, contact
  sales). The first 5 reference images are free, then $0.04 each. Reference audio is free. Reference video is billed by its
  duration. Not in subscription packages. All as quoted by the HF blog, which links [MiniMax pricing](https://platform.minimax.io/docs/guides/pricing-paygo) — [HF community blog](https://huggingface.co/blog/ResterChed/minimax-h3-hailuo-3-0)
- 24 fps (third-party: Morphic, Artificial Analysis); aspect ratios 21:9 to 9:16 — [HF community blog](https://huggingface.co/blog/ResterChed/minimax-h3-hailuo-3-0)
- Artificial Analysis ranked H3 #3 in image-to-video with audio (single run, unpublished method) — [HF community blog](https://huggingface.co/blog/ResterChed/minimax-h3-hailuo-3-0)
- Open Platform API terms: customers reportedly own inputs and outputs, and MiniMax may use them to improve its services.
  This comes from third-party summaries and was not confirmed on an official page — [MiniMax ToS hub](https://www.minimax.io/terms-of-service-v2.html)
- Predecessor Hailuo 2.3: 768p/1080p, 6 or 10 s, one reference image. Reseller prices are about $0.047-0.082 per second — [Atlas Cloud guide](https://www.atlascloud.ai/blog/tips/hailuo-2-3-api-guide), [Krea docs](https://www.krea.ai/docs/api-reference/video/hailuo-23.md)

**Alternatives also called "H3"**
- **Hallo3** (Fudan, CVPR 2025): audio-driven portrait animation fine-tuned from CogVideoX-5B I2V. Training data was released
  2025-01-27. Reference image 1:1 or 3:2 plus English WAV. Tested on H100. Resolution, length and VRAM are not stated. Code
  is MIT, but "use ... must comply with the license terms of CogVideo-5B" — [GitHub hallo3](https://github.com/fudan-generative-vision/hallo3), [paper](https://arxiv.org/abs/2412.00733)
- **HunyuanVideo-Avatar** (Tencent): weights released 2025-05-28. Image + audio to video with emotion control and
  multi-character. 704 px, 129 frames. 24 GB minimum ("very slow"), 96 GB recommended, 10 GB via Wan2GP/TeaCache.
  Licence text not extracted — [GitHub](https://github.com/Tencent-Hunyuan/HunyuanVideo-Avatar)

### Inferences
- H3 is a general audio-video generator, not a talking-head model. It can make a talking face from a reference image plus
  reference audio (Ref2VA), but lip-sync accuracy on supplied speech is not claimed or measured anywhere found.
- 15 s clips stitched into minutes of footage need the same reference set in every request. Identity drift between clips
  is the main risk. MiniMax publishes no consistency metric.
- **Licence conflict.** A Gaussian avatar optimised on H3 frames is plausibly "a model trained on Outputs" under Sec. V.3/I.11.
  That makes it either forbidden ("improve any other model") or an H3 Model Derivative that inherits the H3 licence.
  Whether a per-subject 3DGS asset counts as a "model" is a legal reading, not settled. Using the API puts the job under the
  Open Platform terms instead, which were not verified to carry the same clause. Ask before relying on either route.
- Local use: the excluded territories do not include Australia. CLAUDE.md mentions NSW capability frameworks, which
  suggests the owner may be there, but where the owner lives is not confirmed. Running the weights in the US, EU, UK or
  Korea is not licensed.
- A 33B model with offload at a 16-26 GB peak plus large host RAM is unlikely to fit beside ComfyUI on the shared 4090. The
  API or a rented card is the realistic route.

### Gaps
- No official VRAM or speed figure for the open weights; no measured lip-sync or identity metric for H3.
- Exact Open Platform API wording on outputs and model training not confirmed from an official page.
- The weights' release date: a third party says 2026-08-03; the model card states none.
- The CogVideoX-5B licence terms (which govern Hallo3) were not fetched.
- HunyuanVideo-Avatar's licence (Tencent Hunyuan Community licence, which in earlier Hunyuan releases excluded the
  EU/UK/Korea) was not confirmed for this repo.

## 2. Better generators of long, identity-stable talking-head video (2025-2026)

### Takeaway
Purpose-built audio-to-portrait models give the tightest lip-sync and long streaming output. InfiniteTalk is Apache 2.0,
with a streaming mode for unlimited length. For training a 3D head, none of them is designed to produce the wide head turns
and controlled expression sweeps that 3D fitting wants; the papers in section 4 show that the useful data is deliberately
varied views and expressions, not natural talking footage.

### Cited Findings
- **InfiniteTalk** (MeiGen): weights Apache 2.0. `--mode streaming` for long video, using context frames between chunks.
  Low-VRAM options exist (`--num_persistent_param_in_dit 0`, Wan2GP). A host claims 28 GB+ and 16 min for 40 s
  (unverified) — [GitHub](https://github.com/MeiGen-AI/InfiniteTalk), [HF](https://huggingface.co/MeiGen-AI/InfiniteTalk), [paper](https://web3.arxiv.org/pdf/2508.14033), [Atlas Cloud claim](https://www.atlascloud.ai/infinitetalk)
- **HunyuanVideo-Avatar**: emotion control from an emotion reference image; 129 frames at 704 px — [GitHub](https://github.com/Tencent-Hunyuan/HunyuanVideo-Avatar)
- **LongCat-Video-Avatar 1.5** (arXiv 2605.26486, 2026): open source, aimed at long-horizon robustness — [arXiv](https://arxiv.org/pdf/2605.26486.pdf)
- **Soul** (arXiv 2512.13495): long video from one portrait, text and audio. A codebook against identity drift; claims to beat
  open and commercial models — [arXiv](https://arxiv.org/html/2512.13495v1)
- **TalkVerse** (arXiv 2512.14938): minute-long dataset plus a 5B Wan-S2V baseline checkpoint — [arXiv](https://arxiv.org/html/2512.14938v1)
- **RAP** (arXiv 2508.05115): real-time, reduces drift; code promised — [arXiv](https://arxiv.org/pdf/2508.05115v2)
- **ConsistTalk** (AAAI 2026): optical-flow temporal module against flicker — [arXiv](https://arxiv.org/pdf/2511.06833v1)
- **Kling-Avatar** (Kuaishou, arXiv 2509.09595): claims best lip-sync and identity over long durations; open status not
  confirmed — [arXiv](https://arxiv.org/pdf/2509.09595)

### Inferences
- For a splat that will later be driven by FLAME/ARKit parameters, the training video needs coverage more than speech:
  - yaw to about +/-60 deg and some pitch;
  - open-mouth and teeth frames;
  - smiles, brows and blinks.
- A general model with prompts and reference video (H3 motion transfer, or Wan-based image-to-video with a pose or
  head-turn driving clip) may give better coverage than an audio-driven talker, whose head motion is small and frontal.
  This is unverified: no comparison was found.

### Gaps
- Not checked in this pass: StableAvatar, Wan 2.x S2V licence and VRAM, EchoMimic v3, FantasyTalking, OmniHuman
  (closed), Hallo4.
- No source measured head-turn range or mouth-interior quality across these generators.

## 3. Monocular Gaussian head avatars: tracking, data, time, driving

### Takeaway
The proven path is:
1. Track FLAME per frame (VHAP for GaussianAvatars, or the metrical tracker for FlashAvatar).
2. Train a FLAME-rigged Gaussian head. FlashAvatar takes 15-20 minutes on a 4090 (third-party measurement) and renders at
   300 fps at 512 px (claimed, on a 3090).

The result is driven by FLAME expression and pose parameters. ARKit blendshapes need a mapping, and audio needs a separate
audio-to-FLAME model. Audio-native alternatives (GaussianTalker, InsTaG) learn the person's mouth from a few seconds to
minutes of video. VHAP's code is non-commercial (CC-BY-NC-SA), which suits this personal app.

### Cited Findings
- **FlashAvatar** (CVPR 2024): "reconstruct a high-fidelity digital avatar in minutes which can be animated and rendered over
  300FPS at the resolution of 512x512 with an Nvidia RTX 3090" (authors' claim) — [arXiv 2312.02214](https://arxiv.org/abs/2312.02214v2)
- Third-party measurement: FlashAvatar trained "for 30k iterations, which takes between 15 and 20 min on an NVIDIA RTX
  4090" — [HyperGaussians, arXiv 2507.02803](https://arxiv.org/pdf/2507.02803)
- **VHAP**: video to NeRF/3DGS-ready FLAME tracking with photometric fitting and appearance priors for hair, ears and neck.
  - Monocular sequences follow the INSTA convention; batching (batch_size 16) gives about 3x speed.
  - Output is `.npz` FLAME parameters, "directly used to create your own GaussianAvatars".
  - Code is CC-BY-NC-SA-4.0, derived from Toyota Motor Europe's tracker (no commercial use). FLAME assets come from the
    FLAME site under their own licence.
  - [GitHub VHAP](https://github.com/ShenhanQian/VHAP)
- **GAF** (arXiv 2412.10209): Gaussian head from a short phone video, using a multi-view head diffusion prior to fill unseen
  views — [arXiv](https://arxiv.org/html/2412.10209v2)
- **GTAvatar** (Dec 2025): relightable 2D-Gaussian FLAME avatar from one monocular video, real time, matching or beating
  HRAvatar (authors' claim) — [arXiv 2512.09162](https://arxiv.org/html/2512.09162v1)
- **DipGuava** (Mar 2026) Gaussian UV avatar from monocular video — [arXiv 2603.28003](https://arxiv.org/pdf/2603.28003). **SpatialAvatar-0** (Jun 2026)
  feed-forward plus per-subject refinement (hundreds of thousands of iterations) — [arXiv 2606.15659](https://arxiv.org/pdf/2606.15659)
- **InsTaG** (CVPR 2025): personalised audio-driven 3D talking head "from a 5-second video", adaptation in seconds,
  real-time inference, using a pre-trained identity-free motion prior — [arXiv 2502.20387](https://arxiv.org/pdf/2502.20387), [CVPR paper](https://openaccess.thecvf.com/content/CVPR2025/papers/Li_InsTaG_Learning_Personalized_3D_Talking_Head_from_Few-Second_Video_CVPR_2025_paper.pdf)
- **FIAG** (2025): few-shot identity adaptation from 5 s; about 2 h pretraining on RTX 3090 — [arXiv 2506.22044](https://arxiv.org/pdf/2506.22044)
- **GaussianTalker**: real-time audio-driven 3DGS talking head — [arXiv 2404.16012](https://arxiv.org/pdf/2404.16012)

### Inferences
- Two families:
  - (a) FLAME-rigged (FlashAvatar, GaussianAvatars via VHAP, GTAvatar): drive with FLAME expression and jaw/pose. Audio
    needs an extra audio-to-FLAME model; ARKit needs a blendshape-to-FLAME fit.
  - (b) Audio-native (GaussianTalker, InsTaG, TalkingGaussian): drive directly from audio features. Head pose comes from the
    training clip or is set by hand; they are usually fixed-view, torso-pasted "talking portraits" rather than free 3D heads.
- For an interviewer shown mostly frontal at about 512 px, family (b) fits the existing turn-taking app with the fewest
  parts. Family (a) gives free camera angles and expression control.
- Monocular methods only see what the video shows. Teeth, mouth interior and the back of the head stay weak unless the
  video contains them.

### Gaps
- Training time and video length were not checked for GaussianAvatars-from-VHAP, SplattingAvatar, MonoGaussianAvatar,
  GaussianBlendshapes, INSTA, TalkingGaussian or pixel3dmm.
- No measured VHAP tracking time per minute of video.
- No measured InsTaG wall-clock time.

## 4. Avatars trained from generated video: published work and problems

### Takeaway
Yes, this has been published several times (2025-2026). Every paper reports the same failure: generated frames are
spatially and temporally inconsistent, which gives over-smooth or wrong geometry and identity drift. They fix it by
generating controlled sweeps (fixed expression across views, then fixed view across expressions), by adding identity and
restoration modules, or by generating normals with the frames. Nothing found used Hailuo/H3 output specifically.

### Cited Findings
- **Zero-1-to-A** (CVPR 2025):
  - Distilling 4D avatars from video diffusion "often leads to over-smooth results due to spatial and temporal
    inconsistencies".
  - The fix (SymGEN) builds the dataset and the avatar together.
  - Stage 1 fixes expressions and learns front-to-side views; stage 2 fixes views and goes from relaxed to exaggerated
    expressions.
  - Code is public.
  - [arXiv 2503.15851](https://arxiv.org/abs/2503.15851), [GitHub](https://github.com/ZhenglinZhou/Zero-1-to-A)
- **SVAD** (CVPR 2025 SyntaGen workshop): video diffusion makes synthetic training data from one image; identity-preservation
  and restoration modules, then 3DGS. "Video diffusion models struggle with consistency and identity preservation". Avatar
  is animatable and real time (claimed); body or head not stated on the abstract page — [arXiv 2505.05475](https://arxiv.org/abs/2505.05475)
- **GeoDiff4D** (Feb/Mar 2026): generates portrait images plus surface normals from one portrait, then a 3DGS head driven by
  learned expression latents. Targets the geometric inconsistency of 2D priors; real time (claimed); no code linked — [arXiv 2602.24161](https://arxiv.org/abs/2602.24161)
- Talking-head generators themselves report drift and flicker on long sequences (Soul, RAP, ConsistTalk), which would carry
  into training frames — [Soul](https://arxiv.org/html/2512.13495v1), [ConsistTalk](https://arxiv.org/pdf/2511.06833v1)

### Inferences
- Generate short, separate, purpose-made clips from one fixed reference set rather than one long talk:
  - a slow head turn left and right with a neutral face;
  - a frontal expression sweep;
  - a talking clip with teeth visible.
  This mirrors Zero-1-to-A's two stages.
- Drop frames where a face-recognition embedding drifts from the reference, before FLAME tracking.
- H3's motion-transfer (video reference) could carry a head-turn motion onto the invented face, but nobody has published
  that as avatar data.
- Never feed a real person's face or footage as the identity: the reference should be an invented portrait, such as one
  drawn with the existing Krea flow. A real person's motion clip as a driving reference carries only motion, but avoid it
  unless that person agreed.

### Gaps
- No published use of Hailuo/H3 (or Hailuo 02/2.3) output to train a 3D avatar.
- No measurement of teeth quality from generated training video.
- Multi-view head generators (for example the multi-view diffusion prior in GAF) were not compared.

## 5. Rough cost and time on one RTX 4090 or a rented card

### Takeaway
Through the H3 API, about 2 minutes of 2K footage costs about $16 (120 s at $0.13 per second; 8-10 clips of 12-15 s; about
$11 at 768p if that tier is opened). FLAME tracking plus FlashAvatar-class training is likely under an hour on the 4090
(training 15-20 min measured; tracking time not found). Running H3 locally on the shared 4090 is impractical. The licence
clause on training from outputs is the blocker, not cost.

### Cited Findings
- H3 API: $0.13 per second at 2K; $0.09 per second at 768p (beta); 6 s 2K = $0.78 — [HF community blog quoting MiniMax pricing](https://huggingface.co/blog/ResterChed/minimax-h3-hailuo-3-0)
- H3 local: a 16-26 GB peak with offload and very large host RAM (community figures) — [INT8 repo](https://huggingface.co/abhishekchohan/minimax-h3-int8), [Spheron](https://www.spheron.network/blog/deploy-minimax-h3-gpu-cloud/)
- FlashAvatar training: 15-20 min on a 4090 for 30k iterations (third-party) — [HyperGaussians](https://arxiv.org/pdf/2507.02803)
- HunyuanVideo-Avatar on 24 GB is "very slow"; InfiniteTalk about 16 min per 40 s on 28 GB+ (host claim) — [Hunyuan GitHub](https://github.com/Tencent-Hunyuan/HunyuanVideo-Avatar), [Atlas Cloud](https://www.atlascloud.ai/infinitetalk)

### Inferences (estimates, not measured)
- Budget by stage:
  - Generation: about $10-20 through the API, or several GPU-hours locally with InfiniteTalk or Hunyuan (Apache 2.0 for
    InfiniteTalk, so no output-training clause).
  - Tracking: a guess of under an hour.
  - Training: about 20 min.
  - Total: an afternoon, provided the frames are consistent.
- The 4090 is shared with ComfyUI, so local generation should run when ComfyUI is idle. A rented card needs the user's go
  under the project rules.
- Lowest licence risk: an invented portrait (Krea), then InfiniteTalk (Apache 2.0) or another permissively licensed
  generator for the clips, then VHAP plus GaussianAvatars or FlashAvatar (both non-commercial research code, acceptable for
  this personal app; record in docs/LICENSES.md).

### Gaps
- No measured end-to-end run of any generated-video-to-splat pipeline on a 4090.
- No measured VHAP or metrical-tracker time.
- H3 API generation latency is unknown.
