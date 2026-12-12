# Low-latency, self-hostable speech-to-speech models for a spoken AI interviewer (December 2026)

Scope: open-weight full-duplex and streaming speech-to-speech models and cascades that fit one rented card (16 to 96 GB),
judged on time to first audio, English conversation quality, long system prompt following, barge-in and voice cloning
from a short sample of an invented voice. Research done 2026-12-12 by web search and page fetches only; nothing was
downloaded or run. Almost every latency number below is the publisher's own; independent measurements are marked.

## Which open-weight full-duplex or streaming speech-to-speech models exist, and how do they compare?

### Takeaway
Sophon-Realtime v2 29B (Apache-2.0, 8 Dec 2026) is still the strongest open full-duplex option on paper: about 0.25 s to
first audio on one H100 and about 0.5 s on an 80 GB card at full precision (publisher claims), 3-10 s zero-shot cloning,
no stated instruction-length limit, and the best published barge-in numbers; nothing open released in 2026 clearly beats
it on reasoning plus latency. The only faster models (NVIDIA PersonaPlex 7B at 0.17 s turn-taking, Moshi at about 0.2 s,
Haru-4B at about 65 ms) are much weaker at reasoning (PersonaPlex 19.1% and Moshi 4.4% on Big Bench Audio per Artificial
Analysis) and so are poor fits for following a long interviewer prompt with a resume and job description.

### Cited Findings

**Sophon-Realtime (Adventists AI) - the current baseline**
- Release timeline (2026): v1.0 (Tag, Flash, E2E builds) 8 Nov; voice cloning v1.1 11 Nov; 4B builds 16 Nov; LiveKit/Pipecat support 30 Nov; v2 8 Dec; v2 technical report 9 Dec (arXiv 2612.12517); second paper 10 Dec (arXiv 2612.14317). Apache-2.0 for code and weights. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- v2 is a 29B "brain" plus Sophon-TTS-Flash (1.7B) voice model; the README's "How it works" section says "27B", conflicting with 29B elsewhere. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- v2 first audio (README): about 0.5 s at full precision on an 80 GB GPU; fastest figure 0.25 s from end of the user's sentence on one H100; 4-bit on a 32 GB GPU (about 27 GB in use) about 1 s; GGUF on GPU about 1.5 s; MLX on Mac about 1 s (1.1 s on M1 Ultra); first sound about 0.1 s after the turn decision. LiveKit/Pipecat add about 0.05 s. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- v1 builds on an 80 GB GPU, one user: Flash 0.22 s, E2E about 0.25 s, Tag about 0.45 s. 4B builds on an RTX PRO 6000: Flash-4B 0.21 s, E2E-4B 0.31 s, Tag-4B 0.40 s. Flash-4B needs a 24 GB GPU (about 21 GB used); Tag-4B-W4 fits 24 GB. - [GitHub README](https://github.com/adventists-ai/sophon-realtime). AlphaSignal reports the Flash-4B 0.21 s figure "on a 24 GB GPU", while the README attributes 0.21 s to an RTX PRO 6000; treat the 24 GB number as unmeasured. - [AlphaSignal](https://alphasignal.ai/news/adventists-ai-s-sophon-realtime-4b-brings-full-duplex-voice-to-a-single-gpu?lid=BPWUeHwZv0ZRhHz9)
- Concurrency (README): Flash 40 users per 80 GB GPU at about 0.33 s; E2E with 16 users arriving within 10 s on an H100, 0.44 s median and 0.56 s P90; Tag without TensorRT about 2.4 s at 16 users. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- v2 memory: about 80 GB at full precision (the limitations section says about 77 GB), 32 GB at 4-bit, about 23 GB on Mac. - [NYU Shanghai RITS write-up](https://rits.shanghai.nyu.edu/ai/sophon-realtime-v2-tries-to-think-while-it-talks/)
- v2 design: a turn judge classifies the pause (finished, still talking, back-channel, hesitation) with no VAD; a thinking stream starts at the pause and is discarded if the user continues; a speaking stream starts at once and holds numbers or verdicts until the reasoning reaches them; the gateway writes the next clause only when less than 1.2 s of audio remains. - [NYU Shanghai RITS write-up](https://rits.shanghai.nyu.edu/ai/sophon-realtime-v2-tries-to-think-while-it-talks/)
- Barge-in (README, self-reported): v2 stops for 100% of interruptions (v1 97.5%), takes over on "mm-hm" 0% (v1 34.5%), takes over on real/synthetic pauses 3.2%/0% (v1 35.2%/22.6%). v1 keeps only the heard part of its reply in history after barge-in. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- Benchmarks (self-reported): Big Bench Audio 97.1 (v1 81.8); Full-Duplex-Bench v1.0 98.2; VoiceBench BBH/MMSU/OpenBookQA 88.5/82.3/93.6. - [GitHub README](https://github.com/adventists-ai/sophon-realtime). The 97.1 is Adventists' own run with a GPT-4.1 judge; the cleaner evidence is the same weights scoring 87% without and 97.5% with the think-first policy; no independent replication. - [NYU Shanghai RITS write-up](https://rits.shanghai.nyu.edu/ai/sophon-realtime-v2-tries-to-think-while-it-talks/)
- Voice cloning: 3-10 s reference for v2, Tag and Flash; 5-12 s for E2E; no fine-tuning; self-hosted v2 cloning arrived in the 9 Dec update; the README asks users to clone only their own or permitted voices. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- Instructions: persona via `session.update` `instructions`; README states no context or instruction length limits; 4B builds have no tool calling. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- Known v2 faults: sometimes says a short filler before finishing a conclusion; on long questions with pauses it can start early and merge both parts into one turn (relevant: interview answers are long and pause-heavy). - [NYU Shanghai RITS write-up](https://rits.shanghai.nyu.edu/ai/sophon-realtime-v2-tries-to-think-while-it-talks/)
- Pipecat documents Sophon-Realtime as a self-hosted service on one 80 GB GPU with vLLM-Omni. - [Pipecat docs](https://docs.pipecat.ai/api-reference/server/services/s2s/sophon-realtime)

**NVIDIA PersonaPlex-7B-v1**
- Preprint posted 14 Jan 2026 (arXiv 2602.06053); 7B, built on Moshi; voice set by a short audio prompt, role and context by a text prompt; the voice prompt is placed before the text prompt so it can be prefilled. - [arXiv HTML](https://arxiv.org/html/2602.06053v1); [NVIDIA project page](https://research.nvidia.com/labs/adlr/personaplex)
- Full-Duplex-Bench latency (s): released checkpoint 0.170 smooth turn-taking, 0.240 user interruption; paper checkpoint 0.070 / 0.400; Moshi 0.265 / 0.257; Gemini 1.301 / 1.183; Freeze-Omni 0.953 / 1.409; Qwen2.5-Omni interruption 2.740. GPU for latency not stated. - [arXiv HTML](https://arxiv.org/html/2602.06053v1)
- Speaker similarity 0.65 (released) vs Moshi 0.10; instruction following on Service-Duplex-Bench 4.48/5 vs Gemini 4.73, Freeze-Omni 4.02, Qwen2.5-Omni 2.76, Moshi 1.75. Trained on about 1,840 h synthetic customer-service and 410 h QA dialogs plus Fisher. - [arXiv HTML](https://arxiv.org/html/2602.06053v1)
- Licence: NVIDIA Open Model License, gated on Hugging Face; code MIT; English only; tested on A100 80 GB for memory, CPU offload option. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/); [Hugging Face](https://huggingface.co/NVIDIA/PersonaPlex-7B-v1)
- Independent (Artificial Analysis): Big Bench Audio 19.1%, Full Duplex Bench conversational dynamics 91.0%, time to first audio not measured. - [Artificial Analysis S2S leaderboard](https://artificialanalysis.ai/speech-to-speech)

**NVIDIA NemotronLabs VoiceChat (11B or 12B)**
- About 450 ms smooth turn-taking and 480 ms user interruption on Full-Duplex-Bench (model card per search summary); needs one 80 GB GPU; weights under OpenMDW 1.1 with NeMo code Apache 2.0, but NVIDIA labels it research-only; release date given as 16 Jul 2026 (catalog) or 3 Aug 2026 (press). - [NGC catalog](https://catalog.ngc.nvidia.com/orgs/nim/nvidia/models/nemotron-labs-voicechat); [DEV post](https://dev.to/breachprotocol/nvidias-open-full-duplex-voice-model-wants-an-80gb-gpu-4k58); [NVIDIA early access](https://developer.nvidia.com/nemotron-voicechat-early-access) (MarkTechPost article returned 403, not read.)
- Artificial Analysis: Big Bench Audio 27.0%, conversational dynamics 52.9%. - [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech)
- Paper: arXiv 2609.21967 ("Open Full-duplex Speech-to-Speech Model with Tool Calling"). - [arXiv](https://arxiv.org/pdf/2609.21967)

**Kyutai Moshi**
- Sep 2024, about 7.7B, English only, CC BY 4.0 weights, two built-in voices, 160 ms theoretical / about 200 ms practical on an L4, PyTorch needs a 24 GB GPU. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/)
- Artificial Analysis: Big Bench Audio 4.4%, conversational dynamics 61.0%. - [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech)

**Haru-4B (higurashi, Japan)**
- Released 12 or 13 Nov 2026 (sources differ); Qwen3.5-4B backbone reading VibeVoice tokens at 7.5 Hz, not a Moshi fine-tune; Apache 2.0; nine languages; it is a base model that "does not follow instructions the way an assistant does". - [ai-tldr](https://ai-tldr.dev/releases/higurashi-haru-4b/); [Hugging Face](https://huggingface.co/hyperakrep/Haru-4B)
- About 65 ms mic-to-headphones plus up to 133 ms framing; median LM step 60 ms (Q8_0) on Apple M5; 34 ms on RTX 2080 Vulkan; cloning from a 3 s to 3 min reference; about 12 GB GPU memory. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/)

**MiniCPM-o 4.5 (OpenBMB, 9B)**
- Feb 2026 (tech report arXiv 2604.27393), Apache 2.0, full duplex, also watches video; voice set by a reference audio clip in the system prompt; English and Chinese speech. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/); [arXiv](https://arxiv.org/abs/2604.27393)
- Model card: 0.6 s time to first token in bf16 (19.0 GB) and int4 (11.0 GB), GPU not named. Third-party llama.cpp-omni fork: under 550 ms TTFT on an RTX 4090 in F16 (unverified README). - [Hugging Face](https://huggingface.co/openbmb/MiniCPM-o-4_5); [llama.cpp-omni](https://github.com/tc-mb/llama.cpp-omni)

**Qwen3-Omni / Qwen3.5-Omni (Alibaba)**
- Qwen3-Omni-30B-A3B (Sep 2025, Apache 2.0, MoE about 3B active): 234 ms theoretical cold-start first-packet latency for audio. - [Technical report](https://arxiv.org/html/2509.17765v1)
- Measured in vLLM-Omni on three GPUs (model not named), concurrency 64: mean audio TTFP 5884 ms baseline, 655 ms after CUDA graphs and async chunking, 631 ms with async output; a long-context single request went from 3197 ms to 1796 ms. - [vLLM blog, 1 Jul 2026](https://vllm.ai/blog/2026-07-01-qwen3-omni-optimization)
- Not full duplex (turn-based streaming); BF16 minimum 78.85 GB for a 15 s video case. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/)
- Artificial Analysis (hosted API, not self-hosted): Qwen3 Omni Realtime 0.88 s TTFA, Big Bench Audio 56.8%; Qwen3.5 Omni Flash Realtime 0.79 s, 59.0%; Qwen3.5 Omni Plus Realtime 2.64 s, 98.7%. Whether Qwen3.5-Omni weights are open was not checked. - [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech)

**StepFun Step-Audio family and RightNow Duplex v0**
- Step-Audio 2 mini (8B, Apache 2.0, weights 29 Aug 2025); no source found saying it is full duplex; a secondary blog claims 320 ms first token on one A100 (unverified). - [Hugging Face](https://huggingface.co/stepfun-ai/Step-Audio-2-mini); [MarkTechPost](https://www.marktechpost.com/2025/08/31/stepfun-ai-releases-step-audio-2-mini-an-open-source-8b-speech-to-speech-ai-model-that-surpasses-gpt-4o-audio/)
- RightNow Duplex v0 (Apache 2.0 preview on Step-Audio R1.1 weights): self-reported median 1.0 s to first audio, P90 1.3 s. - [Hugging Face](https://huggingface.co/RightNowAI/duplex-v0)
- Artificial Analysis: Step-Audio R1.1 (Realtime) 1.53 s TTFA, Big Bench Audio 97.6%; StepAudio 3 Realtime 8.83 s TTFA, 99.7% / 98.9%. - [Artificial Analysis](https://artificialanalysis.ai/speech-to-speech)

**Others named in the comparison article**
- Raon-SpeechChat-9B (KRAFTON, Apr 2026): full duplex, cloning from a reference clip, CC BY-NC 4.0, English, latency not stated. LFM3-Audio-2B (Liquid AI, Sep 2026): turn-based, TTFT as low as 50 ms, LFM Open License. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/)

### Inferences
- For an interviewer that must stay in role over a long prompt, reasoning quality matters more than the last 100 ms. On the independent Artificial Analysis table, the open full-duplex models that are fastest (PersonaPlex, Moshi, VoiceChat) score 4-27% on Big Bench Audio; Sophon v2 claims 97.1 (self-reported). That gap is far larger than their latency advantage.
- The practical latency lever for Sophon v2 is the card, not the model: full precision needs about 77-80 GB, so a 96 GB RTX PRO 6000 Blackwell or an 80 GB H100 gives the claimed 0.25-0.5 s, while the 4-bit build (32 GB) sits near 1 s. A 48 GB card (RTX 6000 Ada) can only run the 4-bit build, consistent with the user's measured 1 s.
- PersonaPlex is the most interesting second candidate: its role-prompt plus voice-prompt design is exactly "persona plus invented voice", latency is about 0.17 s, and it fits far smaller cards; but its training is short customer-service dialogs and its reasoning score is low, so a long resume-plus-job-description prompt is likely to be followed poorly. This is untested.
- Haru-4B is fastest but explicitly not instruction-following; not suitable as an interviewer.

### Gaps
- No independent time-to-first-audio measurement exists for Sophon v2, PersonaPlex, Haru-4B, VoiceChat or MiniCPM-o on a named rented GPU; Artificial Analysis lists TTFA as "not measured" for the NVIDIA and Kyutai models.
- Not researched for lack of tool budget: Sesame CSM, Kimi-Audio, GLM-4-Voice, Freeze-Omni (beyond the PersonaPlex table), VITA-Audio, LLaMA-Omni 2, SALMONN-omni, FireRedChat, DuplexOmni (arXiv 2606.09186). None appeared in 2026 comparison sources as faster-and-stronger than Sophon v2.
- No source measures how any of these models follow a multi-thousand-token system prompt; Sophon states no limit but gives no evidence.
- PersonaPlex's voice-prompt length and text-prompt limits are not given in the paper.
- Whether Qwen3.5-Omni weights are open, and Sophon v2 numbers on an RTX 5090 (32 GB) for the 4-bit build, were not found.

## What do cascaded low-latency stacks achieve compared with end-to-end duplex models?

### Takeaway
Published cascades on one GPU land around 0.5-1.2 s to first audio, with the TTS sharing the card as a known bottleneck (Unmute: about 750 ms TTS latency when all services share one L40S versus about 450 ms on separate GPUs). Component numbers are now very small (Qwen3-TTS first packet about 97-101 ms with 3 s cloning; Smart Turn v3 3.3 ms on L40S; Parakeet ASR about 97 ms), so a well-built cascade could approach 0.5 s, but no source shows a measured single-GPU cascade beating Sophon v2's claimed 0.25-0.5 s.

### Cited Findings
- Kyutai Unmute (MIT): Kyutai STT + any text LLM + Kyutai TTS; needs at least 16 GB VRAM; per-service memory LLM 6.1 GB (Gemma 3 1B default), STT 2.5 GB, TTS 5.3 GB; TTS latency about 750 ms with everything on one L40S, about 450 ms with STT, TTS and vLLM on separate GPUs; production uses GPT OSS 120B over OpenRouter; characters and prompts in `voices.yaml`; no arbitrary voice cloning described, voices come from a Hugging Face repository including a volunteer voice-donation set. - [Unmute GitHub](https://github.com/kyutai-labs/unmute)
- Kyutai STT 1B (English/French) has a 500 ms delay; the 2.6B English model 2.5 s; semantic VAD is only in the Rust server. Unmute uses a "flush trick" and streams text into TTS. - [Search summary of kyutai.org/stt and Unmute](https://kyutai.org/stt)
- Kyutai TTS: 220 ms from first text token to first audio, cloning from a 10 s sample (Kyutai page); the Hugging Face card says 1.8B parameters, CC-BY 4.0, conditioned on pre-computed voice embeddings from the tts-voices repository, and does not say the embedding encoder is released. - [Kyutai TTS page](https://kyutai.org/next/tts); [Hugging Face card](https://huggingface.co/kyutai/tts-1.6b-en_fr). (The Unmute docs mirror says 30 s samples, conflicting.)
- Qwen3-TTS (Jan 2026, Apache 2.0): first-packet latency about 97 ms (0.6B) and 101 ms (1.7B); 3-second voice cloning in the Base models; streaming via a 12 Hz tokenizer. No figure includes reference-audio encoding. - [Qwen3-TTS report](https://arxiv.org/html/2601.15621); [Model card](https://huggingface.co/Qwen/Qwen3-TTS-12Hz-1.7B-Base)
- Chatterbox Turbo (350M): vendor claims about 75 ms latency, GPU unspecified. CosyVoice 3: "as low as 150 ms" with streaming column marked untested. No Orpheus first-chunk figure found. VoXtream: 102 ms initial delay on GPU (its paper). NVIDIA Magpie TTS: 78 ms TTFB on A100 single stream. - [Resemble AI](https://resemble.ai/chatterbox-turbo); [Cekura](https://www.cekura.ai/blogs/open-source-tts); [VoXtream](https://arxiv.org/html/2509.15969v1); [NVIDIA](https://perspectives.nvidia.com/nemotron-speech/task/faq/what-text-to-speech-models-have-the-lowest-time-to-first-byte-latency-for-real-t/)
- TTS first-chunk latency roughly quintupled between 1 and 64 concurrent streams on the same GPU in NVIDIA's NIM sweep; bigger chunks raise first-packet latency in vLLM-Omni. - [Search summary citing NVIDIA and vLLM-Omni](https://vllm.ai/blog/2026-06-23-vllm-omni-tts)
- A single-author self-hosted test: Parakeet-TDT-0.6B-v3 ASR about 97 ms at one call; Qwen3-8B on vLLM about 58 ms TTFT at 10 calls; Kokoro TTS was the bottleneck at about 6.82 s TTFB under 100-call load. - [Medium benchmark](https://medium.com/@nakshkanchan12/i-benchmarked-every-open-source-voice-ai-engine-at-100-concurrent-calls-a0c8ad2722c9)
- Typical budget (LiveKit overview via search): STT 100-200 ms, streaming LLM 300-500 ms, TTS 100-200 ms, network 50-150 ms; practical target 700 ms to 1.2 s. Over 499 live phone calls, the best cascade (Deepgram, Groq, ElevenLabs) had a 706.8 ms median. - [Codebridge benchmark](https://www.codebridge.tech/articles/voice-ai-phone-agents-latency-benchmark)
- The endpoint-anticipation paper says modular setups like ChipChat, Unmute and Pipecat show latencies close to 1-2 s (per search summary; not visible on the abstract page). - [arXiv 2606.13450](https://arxiv.org/abs/2606.13450)
- Cascade advantages: swappable models, easy tools and policy checks on text, transcript by design; disadvantages: needs a separate turn detector, loses tone unless an emotion model is added. - [VDF AI comparison](https://vdf.ai/blog/open-source-speech-to-speech-models/)

### Inferences
- A plausible single-card cascade for this app (streaming ASR such as Parakeet, Smart Turn, a fast 8-14B LLM in vLLM, Qwen3-TTS with a 3 s invented voice) adds up to roughly 0.1 (ASR) + 0.05-0.2 (turn decision after VAD silence) + 0.1-0.3 (LLM first sentence) + 0.1 (TTS first packet) = about 0.35-0.7 s plus VAD silence wait. This is arithmetic on vendor numbers, not a measurement. Its main attraction is a strong LLM that follows long prompts (and could be Claude through the companion, at the cost of network time).
- The cascade loses Sophon's native back-channel handling and barge-in classification, which matter for an interviewer that should not cut in at pauses.

### Gaps
- No measured end-to-end cascade on one GPU with Qwen3-TTS or Chatterbox was found.
- Whether Kyutai's voice-embedding encoder is now public (needed for cloning an invented voice in Unmute) is unconfirmed.

## Which latency components dominate, and what published techniques cut them?

### Takeaway
In cascades, end-of-turn detection (the silence the VAD waits for, plus the decision) and TTS first chunk dominate; in duplex models the turn decision is built in and the remaining cost is first-token decode and reasoning. Published 2026 fixes: semantic turn models (Smart Turn v3, a few ms), predicting the endpoint early and speculating (505 ms saved in Unmute), drafting during silence (73% less delay before a response), and decoupled think/speak streams (RUBATO; Sophon v2's think-from-the-pause design).

### Cited Findings
- Smart Turn v3 (about 8M params, Whisper Tiny based): 3.3 ms on L40S, 6.6 ms on T4 (v2: 12.5 / 74.5 ms); about 65 ms on a Pipecat Cloud 1x instance; runs alongside Silero VAD on up to 8 s chunks, only during silence. - [Daily blog](https://www.daily.co/blog/announcing-smart-turn-v3-with-cpu-inference-in-just-12ms/); [GitHub](https://github.com/pipecat-ai/smart-turn)
- Endpoint Anticipation (Interspeech 2026): forecasts end of turn up to 2.56 s ahead so LLM and TTS start on partial context; average 505 ms latency reduction in Unmute for 28.4% more speculative compute. - [arXiv 2606.13450](https://arxiv.org/abs/2606.13450)
- Speculative Listening (Nov 2026, training free, lossless, chunk-interleaved duplex models): drafts the next chunk under silence; delay before a response cut by 73% on average to 74-241 ms; speak chunks 2.6-2.8x faster. Base models and hardware not named on the abstract page; code not stated. - [arXiv 2611.06982](https://arxiv.org/abs/2611.06982)
- RUBATO (Oct 2026): separate clocks for thinking and speaking streams; 6.5x shorter time-to-answer on Spoken GSM8K with constant time to first response. - [arXiv 2610.14299](https://arxiv.org/abs/2610.14299)
- Sophon v2: first sound about 0.1 s after the turn decision; thinking starts at the pause and is discarded if the user continues. - [GitHub README](https://github.com/adventists-ai/sophon-realtime); [RITS](https://rits.shanghai.nyu.edu/ai/sophon-realtime-v2-tries-to-think-while-it-talks/)
- Smaller first chunk: Qwen3-Omni streams from the first codec frame with a causal ConvNet instead of block-wise diffusion; vLLM-Omni async chunking cut c=64 TTFP from 2790 ms to 655 ms. - [Qwen3-Omni report](https://arxiv.org/html/2509.17765v1); [vLLM blog](https://vllm.ai/blog/2026-07-01-qwen3-omni-optimization)
- Share estimates conflict: one 2026 enterprise benchmark puts LLM at 25-35%, TTS 35-45%, ASR 15-25%. - [Datalvar](https://datalvarai.com/en/benchmarks/voicebot-vs-chatbot-latency-2026/)

### Inferences
- For an interviewer, a false early start costs more than 200 ms of latency (candidates pause mid-answer). Sophon v2's 3.2% takeover on real pauses and its noted "merges long questions with pauses" fault are the relevant risk, not raw speed.

### Gaps
- No paper found applying Speculative Listening or RUBATO to Sophon or PersonaPlex with released code.

## Network: extra latency from Australia to a GPU host in Asia, the US or Australia

### Takeaway
ICMP round trips from Sydney are about 94.5 ms to Singapore and about 136.5 ms to Los Angeles (2026 measurements); a spoken reply crosses the network once each way, so a remote host adds roughly one round trip (about 0.1 s Singapore, about 0.14 s US West) plus jitter buffering. An Australian host would add near zero, but no source was found for Australian GPU latency.

### Cited Findings
- Sydney to Singapore: about 94.5 ms average over 50 ICMP probes (min about 89, max about 106 ms). Sydney to Los Angeles: about 136.5 ms (range 133-144 ms, 2026-08-16 round). Los Angeles to Singapore: about 168-169 ms. The source warns ICMP RTT does not predict application performance. - [Hats Network SYD-SIN](https://hatsnet.io/docs/network/latency/pairs/syd-sin-rtt); [SYD-LAX](https://hatsnet.io/docs/network/latency/pairs/syd-lax-rtt)
- Frameworks LiveKit/Pipecat add about 0.05 s to Sophon's first audio. - [GitHub README](https://github.com/adventists-ai/sophon-realtime)
- Network budget in a typical voice agent: 50-150 ms. - [Codebridge benchmark](https://www.codebridge.tech/articles/voice-ai-phone-agents-latency-benchmark)

### Inferences
- In this app the audio also passes through the Cloudflare relay (`/ws/companion/duplex`) and a cloudflared tunnel; each extra hop may add tens of ms if the edge is far from the GPU host. A US-East host would add more (Sydney to US East was not measured here; Ashburn to Singapore is listed by the same source).
- Choosing an Australian or Singapore host saves about 40-140 ms against the US, which is about the same size as the gap between Sophon v2 full precision and the fastest small models.

### Gaps
- No source measured WebRTC or WebSocket audio (with jitter buffer and Opus framing) from Australia; Melbourne and Sydney-to-US-East pages exist but were not read.
- No data found on Vast.ai host availability of 80-96 GB cards in Australia.
