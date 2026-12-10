import asyncio

import numpy as np

from midsentence.config import DEFAULT_PATH, load_config
from midsentence.interview.session import InterviewSession
from midsentence.sophon.realtime import SophonRealtime
from midsentence.sophon.standin import StandInSophon

FRAME = 640  # 40 ms at 16 kHz


def loud() -> bytes:
    return (np.sin(np.arange(FRAME) * 0.2) * 0.3).astype("<f4").tobytes()


def quiet() -> bytes:
    return np.zeros(FRAME, "<f4").tobytes()


class FakeAvatar:
    def __init__(self):
        self.spoken = 0
        self.rates: set[int] = set()
        self.interrupts = 0

    async def speak(self, pcm: bytes, rate: int) -> None:
        self.spoken += len(pcm)
        self.rates.add(rate)

    async def interrupt(self) -> None:
        self.interrupts += 1


async def wait_for(condition, timeout=5.0):
    for _ in range(int(timeout / 0.02)):
        if condition():
            return
        await asyncio.sleep(0.02)
    raise AssertionError("condition not met in time")


def test_stand_in_rejects_wrong_input_format():
    async def scenario():
        server = StandInSophon()
        await server.start()
        client = SophonRealtime(server.url, voice="chelsie", language="en", instructions="x", input_rate=24000)
        try:
            await client.connect()
            await client.send_audio(quiet())
            async for event in client.events():
                if event.kind == "error":
                    assert "16000" in event.text
                    break
        finally:
            await client.close()
            await server.stop()

    asyncio.run(scenario())


def test_interview_loop_greets_is_interrupted_and_replies():
    async def scenario():
        cfg = load_config(local_path=DEFAULT_PATH.with_name("does-not-exist.yaml"))
        server = StandInSophon()            # no clip: three seconds of tone
        await server.start()
        avatar, events = FakeAvatar(), []

        async def send(event):
            events.append(event)

        session = InterviewSession(cfg, avatar, send, sophon_url=server.url)
        try:
            await session.start()
            assert [e["value"] for e in events if e["type"] == "state"] == ["connecting", "live"]

            await wait_for(lambda: avatar.spoken > 0)                       # the greeting reaches the interviewer
            assert avatar.rates == {24000}
            await wait_for(lambda: any(e["type"] == "caption" for e in events))

            for _ in range(15):                                             # the candidate talks over the greeting
                await session.microphone(loud())
            await wait_for(lambda: {"type": "interrupted"} in events)
            assert avatar.interrupts == 1
            spoken_at_cut = avatar.spoken
            await asyncio.sleep(0.3)
            assert avatar.spoken == spoken_at_cut                           # nothing more is spoken after the cut

            for _ in range(25):                                             # one second of silence ends the turn
                await session.microphone(quiet())
            await wait_for(lambda: avatar.spoken > spoken_at_cut)           # and the next reply starts
            await wait_for(lambda: {"type": "turn_done"} in events, timeout=6.0)
        finally:
            await session.close()
            await server.stop()
        assert avatar.interrupts == 2                                       # closing always silences the interviewer

    asyncio.run(scenario())


def test_a_session_refuses_a_voice_the_model_would_replace(tmp_path):
    import pytest

    from midsentence.interview.session import check_voice

    (tmp_path / "emma.wav").write_bytes(b"x")
    (tmp_path / "brand_en.pt").write_bytes(b"x")
    check_voice("emma", "en", str(tmp_path))
    check_voice("brand", "en", str(tmp_path))          # found as brand_en
    check_voice("anything", "en", "")                  # no folder to check (rented model)
    with pytest.raises(RuntimeError, match="voices folder"):
        check_voice("ryan_en", "en", str(tmp_path))    # the model would answer in its default voice
    for disliked in ("chelsie", "Chelsie_en", ""):
        with pytest.raises(RuntimeError):
            check_voice(disliked, "en", str(tmp_path))


def test_a_session_without_a_model_refuses_instead_of_playing_the_dummy(tmp_path):
    import pytest

    from midsentence.config import load_config
    from midsentence.interview.session import InterviewSession

    cfg = load_config(local_path=tmp_path / "none.yaml")
    cfg.sophon.local_port = 1          # nothing listens there
    assert cfg.sophon.stand_in is False

    async def run():
        session = InterviewSession(cfg, FakeAvatar(), lambda m: asyncio.sleep(0))
        with pytest.raises(RuntimeError, match="not running"):
            await session.start()

    asyncio.run(run())


def test_voice_only_session_sends_her_voice_to_the_browser():
    """With the animated face off, model audio goes to the page as binary frames instead of to the avatar."""
    from midsentence.config import load_config
    from midsentence.interview.session import InterviewSession

    async def run():
        server = StandInSophon()
        await server.start()
        avatar = FakeAvatar()
        avatar.connected = False
        events, frames = [], []

        async def send(m): events.append(m)
        async def send_audio(b): frames.append(b)

        cfg = load_config()
        session = InterviewSession(cfg, avatar, send, sophon_url=server.url, send_audio=send_audio)
        await session.start()
        await asyncio.sleep(1.0)       # the stand-in greets
        await session.close()
        await server.stop()
        assert {"type": "voice", "rate": 24000} in events or any(e.get("type") == "voice" for e in events)
        assert frames and not getattr(avatar, "spoken", None)
        assert any(e.get("voice_only") for e in events if e.get("type") == "state")

    asyncio.run(run())
