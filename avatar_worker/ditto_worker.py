"""Low-delay neural interviewer with a moving head: Ditto (antgroup/ditto-talkinghead) as a local streaming worker.

Ditto turns audio into head pose and lip motion with a small diffusion model, then warps one portrait with a
LivePortrait-style renderer. The whole head moves (pose from the model; blinks from the Blinker below, which replaces
Ditto's fixed blink curve on a 60-100 frame timer); brows and cheeks stay as in the portrait.

Runs in the Ditto environment with the Ditto checkout as working directory (it loads ./checkpoints/...):

    cd D:\\ai_models\\ditto\\ditto-talkinghead
    ..\\.venv\\Scripts\\python.exe <repo>\\avatar_worker\\ditto_worker.py --image <portrait.png>

Same wire protocol as flashhead_worker.py (speech in as PCM16 16 kHz; per slice: JSON header, the slice's audio, JPEG
frames; "stop"; "ping"; "epoch"), so the same client and test tool work. Differences that matter:

* A slice is --slice-frames frames (default 1 = 40 ms). Frames are sent as soon as they are rendered.
* The motion model looks at the last 3.2 s of audio and is re-run every --stride frames. Two ways to use its output:
    --mode direct  (default) show the newest --stride frames at once. Delay is about stride x 40 ms + 85 ms of
                   look-ahead + compute. The join between two runs is hidden by a decaying offset and the head pose is
                   low-passed; lips are not smoothed.
    --mode fused   Ditto's own online method: each run is cross-faded with the next one, so every frame waits for one
                   more run (delay about 2 x stride x 40 ms + 85 ms + compute). Ditto's published online settings are
                   --mode fused --stride 10 --steps 10.
* "stop" silences speech that has not been sent yet, including frames already inside the pipeline: those are still sent
  (the head keeps moving, the mouth closes over three frames) but with silent audio, "speech": false and the old "epoch".
* The audio features (HuBERT) are computed every --hop frames on a 400 ms window that ends 85 ms after the newest
  frame; Ditto's reference client uses 5-frame steps. Smaller hops only help when --stride is below 5.

Speed: the motion model and the decoder run through TensorRT when the `tensorrt` package and ./checkpoints/ditto_onnx
are present (engines are built once into ./checkpoints/ditto_trt_win, which takes a few minutes); otherwise through
PyTorch, which on an RTX 4090 is too slow for the default settings (use --stride 10 --steps 5 there).
"""
from __future__ import annotations

import argparse
import asyncio
import json
import os
import queue
import struct
import sys
import threading
import time
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path.cwd()))  # the Ditto checkout

import cv2  # noqa: E402
import torch  # noqa: E402  (before onnxruntime: its CUDA provider needs the CUDA libraries torch brings)
import torch.nn.functional as F  # noqa: E402
import websockets  # noqa: E402
from stream_pipeline_online import StreamSDK  # noqa: E402

SAMPLE_RATE = 16000
FPS = 25
SAMPLES_PER_FRAME = SAMPLE_RATE // FPS            # 640
HUBERT_CHUNK = 6480                               # 3 + 5 + 2 frames + 80 samples, as Ditto's reference client sends
LOOKAHEAD = 2 * SAMPLES_PER_FRAME + 80            # audio needed beyond the newest frame: 85 ms
SEQ_FRAMES = 80                                   # the motion model's window
POSE_DIMS = 202                                   # scale, pitch, yaw, roll, translation; the other 63 are expression
EYE_KEYPOINTS = [11, 13, 15, 16, 18]              # the implicit keypoints Ditto moves for a blink (of 21, x y z each)
BLINK_PEAK_ROWS = (6, 7)                          # the fully closed frames of Ditto's 15-frame blink (delta_eye_arr)


class Blinker:
    """Eyelid closure per video frame, 0 = open as in the portrait, 1 = closed.

    Ditto replays one 15-frame curve every 60-100 frames: shut in a single frame, then a 7-frame reopening that ends
    in a jump. Here every blink is drawn afresh: 2-3 frames to close, sometimes one more closed, 4-5 to reopen;
    1.7 s + gamma(2, 1 s) (at most 6.2 s) of open eyes in between; one in ten is a double blink; and the start of an
    utterance or a pause in it often brings the next blink forward, as it does in people."""

    def __init__(self, rng: np.random.Generator) -> None:
        self.rng = rng
        self.curve: list[float] = []                 # what is left of the blink being played
        self.wait = int(rng.integers(20, 75))        # frames until the next blink
        self.since = 10 ** 6                         # frames since the last blink ended
        self.quiet = 10 ** 6                         # frames since the last loud one
        self.voiced = 0                              # loud frames since the last pause

    def _blink(self) -> list[float]:
        rng = self.rng
        # closure is not linear in the offset: 0.5 closes the eye by a third, 0.7 by two thirds
        close = [0.62, 1.0] if rng.random() < 0.6 else [0.4, 0.72, 1.0]
        hold = [1.0] if rng.random() < 0.3 else []
        n = 4 if rng.random() < 0.5 else 5
        return close + hold + [(1.0 - k / (n + 1.0)) ** 1.6 for k in range(1, n + 1)]

    def step(self, loud: bool) -> float:
        """Call once per frame, in order. loud: the frame's audio carries voice."""
        rng = self.rng
        cue = 0.0                                    # chance that this frame triggers a blink
        if loud:
            if self.quiet >= 12:
                cue = 0.5                            # someone starts to speak after at least half a second
            self.quiet = 0
            self.voiced += 1
        else:
            self.quiet += 1
            if self.quiet == 6:                      # a quarter of a second into a pause
                if self.voiced >= 12:
                    cue = 0.3
                self.voiced = 0
        if not self.curve:
            self.since += 1
            self.wait -= 1
            if cue and self.since >= 20 and self.wait > 5 and rng.random() < cue:
                self.wait = int(rng.integers(1, 6))
            if self.wait > 0:
                return 0.0
            self.curve = self._blink()
            if rng.random() < 0.1:                   # double blink
                self.curve += [0.0] * int(rng.integers(2, 5)) + self._blink()
        value = self.curve.pop(0)
        if not self.curve:
            self.since = 0
            self.wait = round(25 * min(1.7 + rng.gamma(2.0, 1.0), 6.2))
        return value


class TrtEngine:
    """A TensorRT engine built once from ONNX and run on torch CUDA tensors."""

    def __init__(self, onnx_path: str, engine_path: str, fp16: bool) -> None:
        import tensorrt as trt

        logger = trt.Logger(trt.Logger.ERROR)
        if not os.path.exists(engine_path):
            started = time.perf_counter()
            print(f"building {engine_path} (once) ...", flush=True)
            os.makedirs(os.path.dirname(engine_path), exist_ok=True)
            builder = trt.Builder(logger)
            network = builder.create_network(0)
            parser = trt.OnnxParser(network, logger)
            if not parser.parse_from_file(onnx_path):
                raise RuntimeError("; ".join(str(parser.get_error(i)) for i in range(parser.num_errors)))
            config = builder.create_builder_config()
            config.set_memory_pool_limit(trt.MemoryPoolType.WORKSPACE, 4 << 30)
            if fp16:
                config.set_flag(trt.BuilderFlag.FP16)   # removed in TensorRT 11: install tensorrt-cu12<11
            data = builder.build_serialized_network(network, config)
            if data is None:
                raise RuntimeError(f"TensorRT could not build {onnx_path}")
            with open(engine_path, "wb") as f:
                f.write(data)
            print(f"built in {time.perf_counter() - started:.0f} s", flush=True)
        dtypes = {trt.DataType.FLOAT: torch.float32, trt.DataType.HALF: torch.float16,
                  trt.DataType.INT64: torch.int64, trt.DataType.INT32: torch.int32}
        self.runtime = trt.Runtime(logger)
        with open(engine_path, "rb") as f:
            self.engine = self.runtime.deserialize_cuda_engine(f.read())
        self.context = self.engine.create_execution_context()
        self.inputs: dict[str, torch.Tensor] = {}
        self.outputs: dict[str, torch.Tensor] = {}
        for i in range(self.engine.num_io_tensors):
            name = self.engine.get_tensor_name(i)
            tensor = torch.empty(tuple(self.engine.get_tensor_shape(name)),
                                 dtype=dtypes[self.engine.get_tensor_dtype(name)], device="cuda")
            self.context.set_tensor_address(name, tensor.data_ptr())
            is_input = self.engine.get_tensor_mode(name) == trt.TensorIOMode.INPUT
            (self.inputs if is_input else self.outputs)[name] = tensor
        self.stream = torch.cuda.Stream()

    def __call__(self, **feeds: torch.Tensor) -> dict[str, torch.Tensor]:
        """Returns the engine's own output tensors; the next call overwrites them."""
        for name, value in feeds.items():
            self.inputs[name].copy_(value)
        torch.cuda.current_stream().synchronize()
        self.context.execute_async_v3(self.stream.cuda_stream)
        self.stream.synchronize()
        return self.outputs


class Renderer:
    """Ditto's parts, driven as a stream. feed()/motion() run on one thread, render() on another."""

    def __init__(self, data_root: str, cfg_pkl: str, image: str, *, mode: str, stride: int, steps: int, hop: int,
                 max_size: int, out_size: int, use_trt: bool, seed: int | None = None) -> None:
        assert mode in ("direct", "fused") and 1 <= hop <= 5 and stride % hop == 0 and 1 <= stride <= 40
        self.mode, self.stride, self.steps, self.hop = mode, stride, steps, hop
        self.overlap = SEQ_FRAMES - stride
        self.decay_pose, self.decay_lips, self.pose_ema = 0.9, 0.7, 0.5
        self.device = "cuda"
        self.rng = np.random.default_rng(seed)       # blink timing; one stream for the whole process
        self.sdk = sdk = StreamSDK(cfg_pkl, data_root)
        kw = dict(sdk.default_kwargs)
        info = sdk.avatar_registrar(image, max_dim=max_size, n_frames=-1, crop_scale=kw["crop_scale"],
                                    crop_vx_ratio=kw["crop_vx_ratio"], crop_vy_ratio=kw["crop_vy_ratio"],
                                    crop_flag_do_rot=kw["crop_flag_do_rot"])
        sdk.condition_handler.setup(info, kw["emo"], eye_f0_mode=kw["eye_f0_mode"], ch_info=kw["ch_info"])
        self.a2m = sdk.audio2motion
        self.a2m.setup(sdk.condition_handler.x_s_info_0, overlap_v2=self.overlap, fix_kp_cond=kw["fix_kp_cond"],
                       fix_kp_cond_dim=kw["fix_kp_cond_dim"], sampling_timesteps=steps, online_mode=True,
                       v_min_max_for_clip=kw["v_min_max_for_clip"], smo_k_d=kw["smo_k_d"])
        self.x_s_info = info["x_s_info_lst"][0]
        sdk.motion_stitch.setup(
            N_d=-1, use_d_keys=kw["use_d_keys"], relative_d=kw["relative_d"], drive_eye=kw["drive_eye"],
            # Ditto's own blink is switched off (an all-zero curve keeps the eye keypoints on the portrait's);
            # render() adds ours through delta_exp, which is applied after the mouth-closing blend.
            delta_eye_arr=np.zeros((1, 63), dtype=np.float32), delta_eye_open_n=-1,
            fade_out_keys=kw["fade_out_keys"], fade_type=kw["fade_type"], flag_stitching=kw["flag_stitching"],
            is_image_flag=info["is_image_flag"], x_s_info=self.x_s_info, d0=None, ch_info=kw["ch_info"],
            overall_ctrl_info=kw["overall_ctrl_info"])
        closed = np.asarray(kw["delta_eye_arr"], dtype=np.float32)[list(BLINK_PEAK_ROWS)].mean(0).reshape(21, 3)
        self.blink_shape = np.zeros((21, 3), dtype=np.float32)       # keypoint offsets of fully closed eyes
        self.blink_shape[EYE_KEYPOINTS] = closed[EYE_KEYPOINTS]
        self.blink_shape = self.blink_shape.reshape(1, 63)
        self.source_feature = torch.from_numpy(info["f_s_lst"][0]).to(self.device)
        self.warp = sdk.warp_f3d.warp_net.model
        self.decoder = sdk.decode_f3d.decoder.model
        self.lmdm = self.a2m.lmdm.model              # Ditto's LMDM module: the network plus the sampling schedule
        self.lmdm.setup(steps)
        self.trt_lmdm = self.trt_decoder = None
        if use_trt:
            try:
                self.trt_lmdm = TrtEngine("./checkpoints/ditto_onnx/lmdm_v0.4_hubert.onnx",
                                          "./checkpoints/ditto_trt_win/lmdm_v0.4_hubert_fp32.engine", fp16=False)
                self.trt_decoder = TrtEngine("./checkpoints/ditto_onnx/decoder.onnx",
                                             "./checkpoints/ditto_trt_win/decoder_fp16.engine", fp16=True)
            except Exception as error:  # no tensorrt package, no ONNX files, or a failed build
                print(f"TensorRT not used ({error!r}); falling back to PyTorch, which is slower", flush=True)
                self.trt_lmdm = self.trt_decoder = None
        self.a2m.lmdm = lambda kp_cond, aud_cond, _steps: self.sample(kp_cond, aud_cond)   # used by Ditto's own fusing
        self._prepare_putback(info["img_rgb_lst"][0], info["M_c2o_lst"][0], out_size)
        self.reset()

    # ---- audio -> motion (engine thread) ----

    @torch.no_grad()
    def sample(self, kp_cond: np.ndarray, aud_cond: np.ndarray) -> np.ndarray:
        """Ditto's ddim_sample. In PyTorch the audio encoder runs once per clip and both guidance branches share a batch."""
        lm, net = self.lmdm, self.lmdm.model
        cond_frame = torch.from_numpy(kp_cond).to(self.device)
        cond = torch.from_numpy(aud_cond).to(self.device)
        x = torch.randn((1, lm.seq_frames, lm.motion_feat_dim), device=self.device)
        if self.trt_lmdm is None:
            tokens = net.cond_encoder(net.abs_pos_encoding(net.cond_projection(cond)))
            hidden = net.non_attn_cond_projection(tokens.mean(dim=-2))
            tokens = torch.cat([net.null_cond_embed, tokens], 0)          # [unconditional, conditional]
            hidden = torch.cat([net.null_cond_hidden, hidden], 0)
            frame = cond_frame.unsqueeze(1).expand(-1, x.shape[1], -1)
        i = 0
        for _, time_next in lm.time_pairs:
            t = lm.time_cond_list[i]
            if self.trt_lmdm is not None:
                out = self.trt_lmdm(x=x, cond_frame=cond_frame, cond=cond, time_cond=t)
                pred_noise, x_start = out["pred_noise"], out["x_start"]
            else:
                xin = net.abs_pos_encoding(net.input_projection(torch.cat([x, frame], dim=-1))).expand(2, -1, -1)
                t_hidden = net.time_mlp(t)
                c = net.norm_cond(torch.cat((tokens, net.to_time_tokens(t_hidden).expand(2, -1, -1)), dim=-2))
                both = net.final_layer(net.seqTransDecoder(xin, c, net.to_time_cond(t_hidden) + hidden))
                x_start = both[0:1] + (both[1:2] - both[0:1]) * lm.guidance_weight
                pred_noise = lm.predict_noise_from_start(x, t, x_start)
            if time_next < 0:
                x = x_start.clone()
                continue
            x = x_start * lm.alpha_next_sqrt_list[i] + lm.c_list[i] * pred_noise + lm.sigma_list[i] * lm.noise_list[i]
            i += 1
        return x.cpu().numpy()

    def reset(self) -> None:
        """Start a new timeline at sample 0, preceded by silence."""
        self.features = self.sdk.wav2feat.wav2feat(np.zeros((self.overlap * SAMPLES_PER_FRAME,), dtype=np.float32), sr=SAMPLE_RATE)
        self.audio = np.zeros(0, dtype=np.float32)
        self.audio_start = 0
        self.frames_with_features = 0
        self.frames_with_motion = 0
        self.frames_out = 0
        self.sequence = None            # motion shown so far, newest last
        self.valid_start = None
        self.a2m.kp_cond = self.a2m.s_kp_cond.copy()
        self.a2m.clip_idx = 0
        self.sdk.motion_stitch.d0 = None
        self.sdk.motion_stitch.idx = 0
        self.blinker = Blinker(self.rng)

    def samples_needed(self) -> int:
        """Timeline length that must exist before the next hop of features can be computed."""
        return (self.frames_with_features + self.hop) * SAMPLES_PER_FRAME + LOOKAHEAD

    def feed(self, pcm: np.ndarray) -> list[tuple[int, dict]]:
        """pcm: float32, the next timeline samples. Returns the motion frames that became ready: (frame index, motion)."""
        self.audio = np.concatenate([self.audio, pcm])
        ready: list[tuple[int, dict]] = []
        while self.audio_start + len(self.audio) >= self.samples_needed():
            end = self.samples_needed()
            lo = end - HUBERT_CHUNK - self.audio_start
            chunk = self.audio[max(lo, 0): end - self.audio_start]
            if lo < 0:
                chunk = np.concatenate([np.zeros(-lo, dtype=np.float32), chunk])
            encoding = self.sdk.wav2feat.w2f.hubert(chunk)
            five = encoding[-14:-4].reshape(5, 2, 1024).mean(1)           # the chunk's 5 valid frames, as in Wav2FeatHubert
            self.features = np.concatenate([self.features, five[5 - self.hop:]], 0)
            self.frames_with_features += self.hop
            keep_from = self.samples_needed() - HUBERT_CHUNK
            if keep_from > self.audio_start:
                self.audio = self.audio[keep_from - self.audio_start:]
                self.audio_start = keep_from
            while self.frames_with_features - self.frames_with_motion >= self.stride:
                for motion in self._motion():
                    ready.append((self.frames_out, motion))
                    self.frames_out += 1
        return ready

    def _motion(self) -> list[dict]:
        a2m, v = self.a2m, self.stride
        trimmed = len(self.features) - self.overlap - self.frames_with_features      # <= 0
        first = self.frames_with_motion + trimmed
        window = self.features[first: first + SEQ_FRAMES]
        cond = self.sdk.condition_handler(window, self.frames_with_motion - self.overlap)[None]
        frames: list[dict] = []
        if self.mode == "fused":                      # exactly what Ditto's _audio2motion_worker does in online mode
            self.sequence = a2m(cond, self.sequence)
            if self.valid_start is None:
                self.valid_start = self.sequence.shape[1] - a2m.fuse_length
                self.sdk.motion_stitch.d0 = a2m.cvt_fmt(self.sequence[0:1])[0]
            else:
                frames = a2m.cvt_fmt(self.sequence[:, self.valid_start: self.valid_start + v])
                self.valid_start += v
            extra = self.sequence.shape[1] - 2 * SEQ_FRAMES
            if extra > 0:
                self.sequence = self.sequence[:, extra:]
                self.valid_start -= extra
        else:
            pred = self.sample(a2m.kp_cond, cond)
            if self.sequence is None:
                self.sequence = pred.copy()
                self.sdk.motion_stitch.d0 = a2m.cvt_fmt(self.sequence[0:1])[0]
                new = pred[:, -v:]
            else:
                # The new run disagrees a little with what was shown: carry the difference at the join and let it fade.
                offset = self.sequence[:, -1] - pred[:, SEQ_FRAMES - v - 1]
                k = np.arange(1, v + 1, dtype=np.float32)[None, :, None]
                fade = np.concatenate([np.repeat(self.decay_pose ** k, POSE_DIMS, 2),
                                       np.repeat(self.decay_lips ** k, pred.shape[2] - POSE_DIMS, 2)], 2)
                new = pred[:, -v:] + offset[:, None] * fade
                previous = self.sequence[:, -1, :POSE_DIMS]
                for j in range(v):                    # low-pass the head pose only; lips keep their timing
                    previous = self.pose_ema * previous + (1 - self.pose_ema) * new[:, j, :POSE_DIMS]
                    new[:, j, :POSE_DIMS] = previous
                self.sequence = np.concatenate([self.sequence, new], 1)[:, -2 * SEQ_FRAMES:]
            # condition the next run on the frame just before its window, as Audio2Motion._update_kp_cond does
            kp = a2m.s_kp_cond.copy()
            lo, hi = a2m.fix_kp_cond_dim
            kp[:, lo:hi] = self.sequence[:, self.sequence.shape[1] - self.overlap - 1, lo:hi]
            a2m.kp_cond = kp
            frames = a2m.cvt_fmt(new)
        self.frames_with_motion += v
        cut = len(self.features) - 2 * SEQ_FRAMES
        if cut > 0 and self.frames_with_motion + trimmed - cut >= 0:
            self.features = self.features[cut:]
        return frames

    # ---- motion -> picture (render thread) ----

    def _prepare_putback(self, frame_rgb: np.ndarray, crop_to_frame: np.ndarray, out_size: int) -> None:
        """Ditto pastes the 512 px face crop back into the portrait. For a still portrait the transform, the mask and
        the background never change, so they are kept on the GPU and the paste is one grid_sample."""
        h, w = frame_rgb.shape[:2]
        matrix = crop_to_frame.astype(np.float64).copy()
        if out_size and out_size != max(h, w):
            scale = out_size / max(h, w)
            frame_rgb = cv2.resize(frame_rgb, (round(w * scale), round(h * scale)), interpolation=cv2.INTER_AREA)
            matrix = np.diag([scale, scale, 1.0]) @ matrix
            h, w = frame_rgb.shape[:2]
        self.height, self.width = h, w
        mask = cv2.warpAffine(self.sdk.putback.mask_ori_float, matrix[:2], dsize=(w, h), flags=cv2.INTER_LINEAR).clip(0, 1)
        inverse = np.linalg.inv(matrix)
        ys, xs = np.meshgrid(np.arange(h, dtype=np.float64), np.arange(w, dtype=np.float64), indexing="ij")
        cx = inverse[0, 0] * xs + inverse[0, 1] * ys + inverse[0, 2]
        cy = inverse[1, 0] * xs + inverse[1, 1] * ys + inverse[1, 2]
        grid = np.stack([(cx + 0.5) / 512 * 2 - 1, (cy + 0.5) / 512 * 2 - 1], -1).astype(np.float32)
        self.paste_grid = torch.from_numpy(grid)[None].to(self.device)
        self.paste_mask = torch.from_numpy(mask)[None, None].to(self.device) * 255.0
        background = torch.from_numpy(frame_rgb.astype(np.float32)).permute(2, 0, 1)[None].to(self.device)
        self.paste_background = background * (1 - self.paste_mask / 255.0)

    @torch.no_grad()
    def render(self, motion: dict, quality: int, mouth: float = 1.0, loud: bool = False) -> bytes:
        """One JPEG frame; frames must be rendered in order (the blink advances one frame per call).
        mouth < 1 pulls the expression back towards the portrait's (used to close the mouth on stop).
        loud: the frame's audio carries voice (blinks cluster at the start of speech and at pauses)."""
        ctrl = {"vad_alpha": mouth} if mouth < 1.0 else {}
        lids = self.blinker.step(loud)
        if lids > 0.0:
            ctrl["delta_exp"] = self.blink_shape * lids
        x_s, x_d = self.sdk.motion_stitch(self.x_s_info, motion, **ctrl)
        with torch.autocast(device_type="cuda", dtype=torch.float16):
            feature = self.warp(self.source_feature, torch.from_numpy(x_s).to(self.device), torch.from_numpy(x_d).to(self.device))
            image = self.decoder(feature) if self.trt_decoder is None else None
        if image is None:
            image = self.trt_decoder(feature=feature)["output"]
        image = image.float().clamp(0, 1)
        frame = F.grid_sample(image, self.paste_grid, mode="bilinear", padding_mode="zeros", align_corners=False)
        frame = (frame * self.paste_mask + self.paste_background).clamp(0, 255).to(torch.uint8)
        bgr = frame[0].permute(1, 2, 0).flip(-1).contiguous().cpu().numpy()
        return cv2.imencode(".jpg", bgr, [cv2.IMWRITE_JPEG_QUALITY, quality])[1].tobytes()


class Session:
    """One client's timeline. Speech is written at 'now'; the engine thread takes audio as its time passes."""

    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.t0 = time.perf_counter()
        self.pending = np.zeros(0, dtype=np.int16)   # timeline samples the engine has not taken yet
        self.taken = 0                               # timeline position of pending[0]
        self.write_pos = 0                           # timeline position after the last speech sample
        self.history = np.zeros(0, dtype=np.int16)   # taken samples whose frames have not been sent yet
        self.history_start = 0
        self.speech: list[list[int]] = []            # [start, end) of speech on the timeline
        self.cuts: list[int] = []                    # timeline positions of the interruptions
        self.epoch = 0
        self.sent_until = 0                          # timeline position after the last frame handed to the client

    def now_samples(self) -> int:
        return int((time.perf_counter() - self.t0) * SAMPLE_RATE)

    def add_speech(self, pcm: np.ndarray) -> None:
        with self.lock:
            # Speech continues from the previous chunk; after a pause it starts at the current time.
            start = max(self.write_pos, self.now_samples(), self.taken)
            self._pad_to(start)
            self.pending = np.concatenate([self.pending, pcm])
            self.write_pos = start + len(pcm)
            if self.speech and self.speech[-1][1] == start:
                self.speech[-1][1] = self.write_pos
            else:
                self.speech.append([start, self.write_pos])
                del self.speech[:-8]

    def _pad_to(self, position: int) -> None:
        missing = position - (self.taken + len(self.pending))
        if missing > 0:
            self.pending = np.concatenate([self.pending, np.zeros(missing, dtype=np.int16)])

    def take(self, until: int) -> np.ndarray:
        """Engine thread: the timeline up to `until`, silence where nothing was said."""
        with self.lock:
            self._pad_to(until)
            n = until - self.taken
            pcm, self.pending = self.pending[:n], self.pending[n:]
            self.taken = until
            self.history = np.concatenate([self.history, pcm])
            return pcm

    def stop(self, sent_until: int) -> float:
        """Barge-in: drop speech not yet taken and mark what is inside the pipeline as cut."""
        with self.lock:
            dropped = sum(max(0, end - max(start, sent_until)) for start, end in self.speech)
            self.pending = np.zeros(0, dtype=np.int16)
            self.write_pos = self.taken
            for interval in self.speech:
                interval[1] = min(interval[1], self.taken)
            self.cuts.append(self.taken)
            self.epoch += 1
            return dropped * 1000.0 / SAMPLE_RATE

    def frame(self, index: int) -> tuple[np.ndarray, bool, int, float]:
        """Render thread: a frame's audio, whether it carries speech, its epoch, and the speech still waiting (ms)."""
        start, end = index * SAMPLES_PER_FRAME, (index + 1) * SAMPLES_PER_FRAME
        with self.lock:
            pcm = self.history[start - self.history_start: end - self.history_start]
            self.history = self.history[end - self.history_start:]
            self.history_start = end
            epoch = sum(1 for cut in self.cuts if cut < end)
            speech = any(s < end and e > start for s, e in self.speech)
            queued_ms = max(0, self.write_pos - self.taken) * 1000.0 / SAMPLE_RATE
            return pcm, speech, epoch, queued_ms


def run_engine(renderer: Renderer, session: Session, motions: queue.Queue, running: threading.Event) -> None:
    while running.is_set():
        need = renderer.samples_needed()
        wait = session.t0 + need / SAMPLE_RATE - time.perf_counter()
        if wait > 0:
            time.sleep(min(wait, 0.02))
            continue
        for item in renderer.feed(session.take(need).astype(np.float32) / 32768.0):
            motions.put(item)


def run_render(renderer: Renderer, session: Session, motions: queue.Queue, running: threading.Event, quality: int,
               slice_frames: int, deliver) -> None:
    jpegs: list[bytes] = []
    audio: list[np.ndarray] = []
    slice_index = 0
    cut_frames = 0      # frames rendered since they were found to be cut by an interruption
    speech = False
    gen_ms = 0.0
    while running.is_set():
        try:
            index, motion = motions.get(timeout=0.1)
        except queue.Empty:
            continue
        started = time.perf_counter()
        pcm, has_speech, epoch, queued_ms = session.frame(index)
        stale = epoch < session.epoch
        cut_frames = cut_frames + 1 if stale else 0
        mouth = max(0.0, 1.0 - cut_frames / 3.0) if stale else 1.0
        loud = not stale and len(pcm) > 0 and float(np.sqrt(np.mean(np.square(pcm.astype(np.float32))))) > 300.0
        jpegs.append(renderer.render(motion, quality, mouth, loud))
        audio.append(np.zeros_like(pcm) if stale else pcm)
        speech = speech or (has_speech and not stale)
        gen_ms += (time.perf_counter() - started) * 1000.0
        session.sent_until = (index + 1) * SAMPLES_PER_FRAME
        if len(jpegs) == slice_frames:
            pcm_bytes = np.concatenate(audio).tobytes()
            header = json.dumps({
                "slice": slice_index, "first_frame": slice_index * slice_frames, "frames": [len(j) for j in jpegs],
                "audio_bytes": len(pcm_bytes), "gen_ms": round(gen_ms, 1), "speech": speech,
                "queued_ms": round(queued_ms, 1), "epoch": epoch,
            }).encode()
            deliver(struct.pack("<I", len(header)) + header + pcm_bytes + b"".join(jpegs))
            slice_index += 1
            jpegs, audio, speech, gen_ms = [], [], False, 0.0


async def serve_client(ws, renderer: Renderer, quality: int, slice_frames: int, lock: asyncio.Lock) -> None:
    if lock.locked():
        await ws.close(code=1013, reason="busy: one client at a time")
        return
    async with lock:
        loop = asyncio.get_running_loop()
        outgoing: asyncio.Queue = asyncio.Queue()
        motions: queue.Queue = queue.Queue()
        running = threading.Event()
        running.set()
        renderer.reset()
        session = Session()
        await ws.send(json.dumps({"type": "hello", "fps": FPS, "slice_frames": slice_frames, "sample_rate": SAMPLE_RATE,
                                  "width": renderer.width, "height": renderer.height}))
        threads = [
            threading.Thread(target=run_engine, args=(renderer, session, motions, running), daemon=True),
            threading.Thread(target=run_render, args=(renderer, session, motions, running, quality, slice_frames,
                                                      lambda m: loop.call_soon_threadsafe(outgoing.put_nowait, m)), daemon=True),
        ]
        for thread in threads:
            thread.start()

        async def receive() -> None:
            async for message in ws:
                if isinstance(message, bytes):
                    session.add_speech(np.frombuffer(message, dtype=np.int16))
                    continue
                data = json.loads(message)
                if data.get("type") == "stop":
                    dropped = session.stop(session.sent_until)
                    await ws.send(json.dumps({"type": "stopped", "dropped_ms": round(dropped, 1), "epoch": session.epoch}))
                elif data.get("type") == "ping":
                    await ws.send(json.dumps({"type": "pong", "t": data.get("t")}))

        async def send() -> None:
            while True:
                await ws.send(await outgoing.get())

        async def watch() -> None:      # a thread that died must end the connection, not leave a frozen face
            while all(thread.is_alive() for thread in threads):
                await asyncio.sleep(0.5)
            raise RuntimeError("a Ditto worker thread stopped")

        tasks = [asyncio.create_task(receive()), asyncio.create_task(send()), asyncio.create_task(watch())]
        try:
            done, pending = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        finally:
            running.clear()
            for task in tasks:
                task.cancel()
            await loop.run_in_executor(None, lambda: [thread.join(timeout=5) for thread in threads])
        for task in done:
            if task.exception() and not isinstance(task.exception(), websockets.ConnectionClosed):
                raise task.exception()


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--image", required=True)
    parser.add_argument("--data-root", default="./checkpoints/ditto_pytorch")
    parser.add_argument("--cfg", default="./checkpoints/ditto_cfg/v0.4_hubert_cfg_pytorch.pkl")
    parser.add_argument("--port", type=int, default=18793)
    parser.add_argument("--mode", choices=["direct", "fused"], default="direct")
    parser.add_argument("--stride", type=int, default=5, help="frames between runs of the motion model")
    parser.add_argument("--steps", type=int, default=10, help="diffusion steps per run")
    parser.add_argument("--hop", type=int, default=0, help="frames between audio-feature runs (default: min(5, stride))")
    parser.add_argument("--slice-frames", type=int, default=1)
    parser.add_argument("--max-size", type=int, default=1024, help="the portrait is scaled down to this before use")
    parser.add_argument("--out-size", type=int, default=0, help="output frame size (longer side); 0 = the portrait's")
    parser.add_argument("--jpeg-quality", type=int, default=88)
    parser.add_argument("--no-trt", action="store_true")
    parser.add_argument("--seed", type=int, default=None, help="blink timing; default: different every run")
    args = parser.parse_args()

    if sys.platform == "win32":     # Python 3.10 sleeps in 15.6 ms steps on Windows unless the timer is raised
        import ctypes
        ctypes.windll.winmm.timeBeginPeriod(1)

    renderer = Renderer(args.data_root, args.cfg, args.image, mode=args.mode, stride=args.stride, steps=args.steps,
                        hop=args.hop or min(5, args.stride), max_size=args.max_size, out_size=args.out_size,
                        use_trt=not args.no_trt, seed=args.seed)
    for _, motion in renderer.feed(np.zeros(2 * SAMPLE_RATE, dtype=np.float32)):   # warm-up
        renderer.render(motion, args.jpeg_quality)
    lock = asyncio.Lock()
    async with websockets.serve(lambda ws: serve_client(ws, renderer, args.jpeg_quality, args.slice_frames, lock),
                                "127.0.0.1", args.port, max_size=8 * 1024 * 1024):
        print(f"ditto worker ready: ws://127.0.0.1:{args.port} ({args.mode}, stride {args.stride}, {args.steps} steps, "
              f"{'TensorRT' if renderer.trt_lmdm is not None else 'PyTorch'}, {renderer.width}x{renderer.height})", flush=True)
        await asyncio.Future()


if __name__ == "__main__":
    asyncio.run(main())
