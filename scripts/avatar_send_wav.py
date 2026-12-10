"""Stream a WAV file to the running Unreal app as if it were live interviewer speech, then report timings.

    uv run --project backend python scripts/avatar_send_wav.py path/to/clip.wav [--interrupt-after 2.0]

The WAV must be PCM16 mono. Chunks are sent in real time, 40 ms each, the way the Sophon relay will send them.
"""

from __future__ import annotations

import argparse
import asyncio
import sys
import wave
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "backend"))
from midsentence.avatar.bridge import DEFAULT_PORT, AvatarBridge  # noqa: E402


async def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("wav")
    ap.add_argument("--port", type=int, default=DEFAULT_PORT)
    ap.add_argument("--interrupt-after", type=float, default=None, help="seconds of speech before a simulated barge-in")
    ap.add_argument("--shots", default=None, help="folder: ask Unreal to save a frame there before speech and every --shot-every seconds")
    ap.add_argument("--shot-every", type=float, default=1.0)
    a = ap.parse_args()

    with wave.open(a.wav, "rb") as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            print("WAV must be 16-bit mono")
            return 2
        rate, pcm = w.getframerate(), w.readframes(w.getnframes())

    bridge = AvatarBridge(port=a.port)
    try:
        await bridge.connect()
    except OSError as e:
        print(f"cannot reach the Unreal bridge on 127.0.0.1:{a.port}: {e}")
        return 1
    await asyncio.wait_for(bridge.ready.wait(), 5)
    print("bridge ready:", bridge.info)
    await asyncio.sleep(2.2)  # two pings so Unreal has the clock offset

    chunk = rate * 40 // 1000 * 2
    loop = asyncio.get_running_loop()
    start = loop.time()
    shot_n, next_shot = 0, 0.0

    def shot(label: str) -> None:
        if a.shots:
            path = (Path(a.shots).resolve() / f"{label}.png").as_posix()
            bridge.send_json({"type": "screenshot", "path": path})

    if a.shots:
        Path(a.shots).mkdir(parents=True, exist_ok=True)
        shot("still")
        await asyncio.sleep(0.5)
        start = loop.time()
    bridge.set_state("speaking")
    for i in range(0, len(pcm), chunk):
        elapsed = i / 2 / rate
        if a.shots and elapsed >= next_shot:
            shot(f"speak_{shot_n:02d}")
            shot_n, next_shot = shot_n + 1, next_shot + a.shot_every
        if a.interrupt_after is not None and elapsed >= a.interrupt_after:
            ms = await bridge.stop_speaking()
            print(f"barge-in after {elapsed:.2f}s: Unreal reported {ms} ms from frame to silence")
            break
        bridge.send_audio(pcm[i:i + chunk], rate)
        await asyncio.sleep(max(0.0, start + elapsed + 0.040 - loop.time()))
    else:
        bridge.end_utterance()
    await asyncio.sleep(1.5)
    print(f"round trip {bridge.rtt_ms:.2f} ms; stats: {bridge.stats}")
    await bridge.close()
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
