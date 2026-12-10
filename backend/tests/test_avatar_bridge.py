import asyncio
import json
import struct

import pytest

from midsentence.avatar.bridge import AvatarBridge, decode_audio, encode_audio, encode_json, read_frame


def test_json_frame_layout():
    f = encode_json({"type": "state", "value": "listening"})
    length, kind = struct.unpack("<IB", f[:5])
    assert kind == ord("J") and length == len(f) - 5
    assert json.loads(f[5:]) == {"type": "state", "value": "listening"}


def test_audio_frame_roundtrip_matches_cpp_header():
    pcm = struct.pack("<4h", 0, 1000, -1000, 32767)
    f = encode_audio(pcm, 24000, 7, 12.5)
    length, kind = struct.unpack("<IB", f[:5])
    assert kind == ord("A") and length == 16 + len(pcm)       # C++ AudioHeaderBytes = 16
    assert decode_audio(f[5:]) == (12.5, 24000, 7, pcm)
    with pytest.raises(ValueError):
        encode_audio(b"\x00", 24000, 1, 0.0)


class FakeUnreal:
    """Speaks the plugin's side of the protocol well enough to test the client."""

    def __init__(self):
        self.json: list[dict] = []
        self.audio: list[tuple[float, int, int, bytes]] = []
        self.clock_skew = 1000.0   # Unreal's clock is unrelated to the backend's

    async def start(self) -> int:
        self.server = await asyncio.start_server(self.handle, "127.0.0.1", 0)
        return self.server.sockets[0].getsockname()[1]

    async def handle(self, reader, writer):
        loop = asyncio.get_running_loop()
        writer.write(encode_json({"type": "ready", "audio2face": False, "protocol": 1}))
        try:
            while True:
                kind, payload = await read_frame(reader)
                if kind == ord("A"):
                    self.audio.append(decode_audio(payload))
                    continue
                msg = json.loads(payload)
                self.json.append(msg)
                if msg["type"] == "ping":
                    writer.write(encode_json({"type": "pong", "t": msg["t"], "unreal_t": loop.time() + self.clock_skew}))
                elif msg["type"] == "stop_speaking":
                    writer.write(encode_json({"type": "stopped", "ms": 3.5}))
        except (asyncio.IncompleteReadError, ConnectionError):
            pass


def test_client_against_fake_unreal():
    async def go():
        fake = FakeUnreal()
        port = await fake.start()
        loop = asyncio.get_running_loop()
        bridge = AvatarBridge(port=port, clock=loop.time)
        await bridge.connect()
        await asyncio.wait_for(bridge.ready.wait(), 2)
        assert bridge.info["protocol"] == 1

        bridge.set_state("speaking")
        for i in range(5):
            bridge.send_audio(struct.pack("<960h", *([i] * 960)), 24000)
        bridge.end_utterance()
        bridge.gaze(5, -0.2)
        assert await bridge.stop_speaking() == 3.5

        for _ in range(100):
            if bridge.rtt_ms is not None and len(fake.audio) == 5:
                break
            await asyncio.sleep(0.01)
        assert [a[2] for a in fake.audio] == [1, 2, 3, 4, 5]             # sequence numbers, in order
        assert all(a[1] == 24000 and len(a[3]) == 1920 for a in fake.audio)
        types = [m["type"] for m in fake.json]
        assert types.index("state") < types.index("audio_end") < types.index("stop_speaking")
        assert next(m for m in fake.json if m["type"] == "gaze")["x"] == 1.0   # clamped
        assert 0 <= bridge.rtt_ms < 500
        assert bridge._offset == pytest.approx(-fake.clock_skew, abs=0.25)    # clock offset recovered from ping

        await bridge.close()
        assert not bridge.connected
        bridge.set_state("idle")                                           # no-op when disconnected, must not raise
        assert await bridge.stop_speaking() is None
        fake.server.close()
    asyncio.run(go())
