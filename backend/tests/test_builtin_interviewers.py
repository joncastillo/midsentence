"""The two built-in interviewers (portrait.BUILT_IN): put in place on an empty install, voices tied, never deleted."""
from pathlib import Path

import pytest

from midsentence.avatar import portrait
from midsentence.practice import fishvoice


def test_seed_puts_both_in_place(tmp_path: Path) -> None:
    cand, orig = tmp_path / "candidates", tmp_path / "interviewer.png"

    def voice_of(face: str) -> Path:
        return cand / f"{face}.voice.json" if face else tmp_path / "default.voice.json"

    portrait.seed(cand, orig, voice_of, fishvoice.choose)
    assert orig.exists()
    assert (fishvoice.chosen(voice_of("")) or {}).get("title") == "Megan"
    assert (fishvoice.chosen(voice_of("07d7b2a7c417")) or {}).get("title") == "indian Lady Voice"
    assert [(m["id"], m["built_in"]) for m in portrait.history(cand, tmp_path / "custom.png")] == [("07d7b2a7c417", True)]
    with pytest.raises(portrait.PortraitError):
        portrait.forget(cand, "07d7b2a7c417")
    # A voice chosen since is kept: seeding again does not put the built-in one back.
    fishvoice.choose(voice_of(""), "abc", "Other")
    portrait.seed(cand, orig, voice_of, fishvoice.choose)
    assert (fishvoice.chosen(voice_of("")) or {}).get("title") == "Other"
