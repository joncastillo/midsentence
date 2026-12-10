"""Stream a WAV to the neural avatar worker in real time, measure the delay and save what came back.

    <flashhead venv python> scripts/avatar_stream_test.py clip16k.wav --out out.mp4 [--interrupt-after 4]

Prints, per slice, how long after the slice's last audio sample was sent its frames arrived (the lip delay the client
must apply to the voice), and after an interruption how much queued speech was dropped. Needs ffmpeg on PATH for --out.
"""
from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import struct
import subprocess
import tempfile
import time
import wave
from pathlib import Path

import websockets


async def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("wav")
    parser.add_argument("--port", type=int, default=18791)
    parser.add_argument("--out", default=None)
    parser.add_argument("--interrupt-after", type=float, default=None)
    parser.add_argument("--lead", type=float, default=2.0, help="seconds of listening before speech")
    parser.add_argument("--tail", type=float, default=2.5)
    args = parser.parse_args()

    with wave.open(args.wav, "rb") as w:
        assert w.getframerate() == 16000 and w.getnchannels() == 1 and w.getsampwidth() == 2, "need 16 kHz mono PCM16"
        pcm = w.readframes(w.getnframes())

    frames: list[bytes] = []
    audio = bytearray()
    slices: list[dict] = []
    async with websockets.connect(f"ws://127.0.0.1:{args.port}", max_size=8 * 1024 * 1024) as ws:
        hello = json.loads(await ws.recv())
        t0 = time.perf_counter()   # the worker's timeline starts at connect; close enough on localhost
        print("hello:", hello)
        slice_s = hello["slice_frames"] / hello["fps"]
        stopped_at: float | None = None

        async def receive() -> None:
            async for message in ws:
                arrived = time.perf_counter() - t0
                if isinstance(message, str):
                    data = json.loads(message)
                    if data["type"] == "stopped":
                        print(f"stopped: dropped {data['dropped_ms']} ms of queued speech, "
                              f"ack after {(arrived - stopped_at) * 1000:.1f} ms")
                    continue
                (hlen,) = struct.unpack_from("<I", message)
                header = json.loads(message[4:4 + hlen])
                offset = 4 + hlen
                audio.extend(message[offset:offset + header["audio_bytes"]])
                offset += header["audio_bytes"]
                for size in header["frames"]:
                    frames.append(message[offset:offset + size])
                    offset += size
                slice_end = (header["slice"] + 1) * slice_s
                header["delay_ms"] = (arrived - slice_end) * 1000
                header["arrived"] = arrived
                slices.append(header)

        receiver = asyncio.create_task(receive())
        await asyncio.sleep(args.lead)
        chunk = 16000 * 40 // 1000 * 2
        start = time.perf_counter()
        for i in range(0, len(pcm), chunk):
            elapsed = i / 2 / 16000
            if args.interrupt_after is not None and elapsed >= args.interrupt_after:
                stopped_at = time.perf_counter() - t0
                await ws.send(json.dumps({"type": "stop"}))
                break
            await ws.send(pcm[i:i + chunk])
            await asyncio.sleep(max(0.0, start + elapsed + 0.040 - time.perf_counter()))
        await asyncio.sleep(args.tail)
        receiver.cancel()

    gens = [s["gen_ms"] for s in slices]
    delays = [s["delay_ms"] for s in slices]
    gaps = [b["arrived"] - a["arrived"] for a, b in zip(slices, slices[1:])]
    print(f"slices: {len(slices)} ({sum(1 for s in slices if s['speech'])} with speech), frames: {len(frames)}")
    print(f"render per slice: median {statistics.median(gens):.0f} ms, max {max(gens):.0f} ms "
          f"(slice is {slice_s * 1000:.0f} ms of video)")
    print(f"frames arrive after the slice's last sample: median {statistics.median(delays):.0f} ms, max {max(delays):.0f} ms")
    print(f"worst-case voice-to-lips delay (first sample of a slice): {slice_s * 1000 + max(delays):.0f} ms")
    if gaps:
        print(f"gap between slices: median {statistics.median(gaps) * 1000:.0f} ms, max {max(gaps) * 1000:.0f} ms")

    if args.out:
        with tempfile.TemporaryDirectory() as tmp:
            for i, jpeg in enumerate(frames):
                (Path(tmp) / f"f_{i:05d}.jpg").write_bytes(jpeg)
            wav_path = Path(tmp) / "audio.wav"
            with wave.open(str(wav_path), "wb") as w:
                w.setnchannels(1)
                w.setsampwidth(2)
                w.setframerate(hello["sample_rate"])
                w.writeframes(bytes(audio))
            subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(hello["fps"]),
                            "-i", str(Path(tmp) / "f_%05d.jpg"), "-i", str(wav_path),
                            "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", args.out], check=True)
        print("saved", args.out)


if __name__ == "__main__":
    asyncio.run(main())
