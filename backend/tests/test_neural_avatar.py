import asyncio
import json
import struct

import numpy as np
import pytest
import websockets

from midsentence.avatar.neural import NeuralAvatar, Resampler, parse_slice
from midsentence.config import DEFAULT_PATH, load_config


def make_slice(index: int, epoch: int = 0, speech: bool = False) -> bytes:
    audio, frames = b"\x01\x00" * 8, [b"jpeg-a", b"jpeg-bb"]
    header = json.dumps({"slice": index, "first_frame": index * 2, "frames": [len(f) for f in frames],
                         "audio_bytes": len(audio), "gen_ms": 12.5, "speech": speech, "queued_ms": 0, "epoch": epoch}).encode()
    return struct.pack("<I", len(header)) + header + audio + b"".join(frames)


def test_parse_slice_matches_worker_layout():
    header, audio, frames = parse_slice(make_slice(3, epoch=2, speech=True))
    assert header["slice"] == 3 and header["epoch"] == 2 and header["speech"] is True
    assert audio == b"\x01\x00" * 8 and frames == [b"jpeg-a", b"jpeg-bb"]


def test_resampler_24k_to_16k_is_continuous_across_chunks():
    t = np.arange(24000) / 24000
    tone = (np.sin(2 * np.pi * 440 * t) * 20000).astype("<i2")
    whole = Resampler(24000).feed(tone.tobytes())
    r = Resampler(24000)
    parts = b"".join(r.feed(tone[i:i + 960].tobytes()) for i in range(0, len(tone), 960))
    a, b = np.frombuffer(whole, "<i2"), np.frombuffer(parts, "<i2")
    assert abs(len(a) - 16000) <= 2 and abs(len(b) - 16000) <= 2
    n = min(len(a), len(b))
    assert np.max(np.abs(a[:n].astype(int) - b[:n].astype(int))) <= 1       # chunking changes nothing
    expected = np.sin(2 * np.pi * 440 * (np.arange(n) / 16000 - 1 / 24000)) * 20000   # the filter delays one sample
    assert np.max(np.abs(b[100:n - 100] - expected[100:n - 100])) < 600     # still the same 440 Hz tone, in phase


def test_resampler_passes_16k_through():
    pcm = struct.pack("<4h", 1, -2, 3, -4)
    assert Resampler(16000).feed(pcm) == pcm


class FakeWorker:
    def __init__(self):
        self.audio: list[bytes] = []
        self.text: list[dict] = []
        self.client = None
        self.epoch = 0

    async def start(self) -> int:
        self.server = await websockets.serve(self.handle, "127.0.0.1", 0)
        return self.server.sockets[0].getsockname()[1]

    async def handle(self, ws):
        self.client = ws
        await ws.send(json.dumps({"type": "hello", "fps": 25, "slice_frames": 24, "sample_rate": 16000,
                                  "width": 512, "height": 512}))
        async for message in ws:
            if isinstance(message, bytes):
                self.audio.append(message)
                continue
            data = json.loads(message)
            self.text.append(data)
            if data["type"] == "stop":
                self.epoch += 1
                await ws.send(json.dumps({"type": "stopped", "dropped_ms": 100.0, "epoch": self.epoch}))


async def wait_for(condition, timeout=3.0):
    for _ in range(int(timeout / 0.02)):
        if condition():
            return
        await asyncio.sleep(0.02)
    raise AssertionError("condition not met in time")


def test_relays_slices_and_flushes_on_interrupt():
    async def scenario():
        worker = FakeWorker()
        port = await worker.start()
        cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
        cfg.avatar.worker_port = port
        avatar = NeuralAvatar(lambda: cfg)
        avatar.start()
        try:
            await wait_for(lambda: avatar.connected)
            queue = avatar.subscribe()
            assert json.loads(queue.get_nowait())["type"] == "hello"      # a late browser still learns the format

            await avatar.speak(np.zeros(960, "<i2").tobytes(), 24000)     # 40 ms at 24 kHz
            await wait_for(lambda: worker.audio)
            assert abs(len(worker.audio[0]) // 2 - 640) <= 2              # arrives as 16 kHz

            await worker.client.send(make_slice(0, speech=True))
            assert parse_slice(await asyncio.wait_for(queue.get(), 2))[0]["slice"] == 0
            assert avatar.slices == 1 and avatar.last_gen_ms == 12.5

            await avatar.interrupt()
            assert json.loads(queue.get_nowait()) == {"type": "flush", "epoch": 1}   # browsers are told before the worker answers
            await wait_for(lambda: worker.text == [{"type": "stop"}])
            assert avatar.epoch == 1 and avatar.last_stop_ms is not None

            for i in range(20):                                           # a stalled browser keeps only the newest slices
                await worker.client.send(make_slice(i + 1, epoch=1))
            await wait_for(lambda: avatar.slices == 21)
            assert queue.qsize() == 8
            avatar.unsubscribe(queue)
        finally:
            await avatar.close()
            worker.server.close()

    asyncio.run(scenario())


def test_start_worker_reports_missing_paths():
    cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
    cfg.avatar.worker_python = "Z:/nowhere/python.exe"
    with pytest.raises(FileNotFoundError, match="avatar.worker_python"):
        NeuralAvatar(lambda: cfg).start_worker()


def test_interrupt_without_worker_keeps_count():
    # A page told of an interruption the worker never heard would drop the voice of every slice after it.
    async def scenario():
        cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
        avatar = NeuralAvatar(lambda: cfg)
        queue = avatar.subscribe()
        await avatar.interrupt()
        assert json.loads(queue.get_nowait()) == {"type": "flush", "epoch": 0}
        assert avatar.epoch == 0
        avatar.unsubscribe(queue)

    asyncio.run(scenario())


def test_new_worker_connection_resets_pages():
    async def scenario():
        worker = FakeWorker()
        port = await worker.start()
        cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
        cfg.avatar.worker_port = port
        avatar = NeuralAvatar(lambda: cfg)
        queue = avatar.subscribe()                                       # a page already watching
        avatar.start()
        try:
            await wait_for(lambda: queue.qsize() >= 2)
            assert json.loads(queue.get_nowait())["type"] == "hello"
            assert json.loads(queue.get_nowait()) == {"type": "flush", "epoch": 0}
        finally:
            avatar.unsubscribe(queue)
            await avatar.close()
            worker.server.close()

    asyncio.run(scenario())
