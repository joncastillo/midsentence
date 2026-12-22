import pytest

from midsentence.duplex import choose


def test_auto_takes_the_largest_that_fits_beside_her_face():
    assert choose("auto", 24)["chosen"] == "none"       # a 4090: the small model fills the card, so not with her face
    assert choose("auto", 24, with_face=False)["chosen"] == "small"
    assert choose("auto", 32)["chosen"] == "small"
    assert choose("auto", 48)["chosen"] == "mid"
    assert choose("auto", 96)["chosen"] == "large"
    assert choose("auto", None)["chosen"] == "none"


def test_a_rented_24_gb_card_takes_the_small_model_in_its_tight_setting():
    picked = choose("auto", 23.99, cap="small", tight=True)
    assert picked["chosen"] == "small" and picked["tight"] and "tight setting" in picked["why"]
    assert choose("auto", 23.99, cap="none", tight=True)["chosen"] == "none"      # a rental with no live voice
    assert not choose("auto", 32, tight=True)["tight"]                             # room for the stock shares
    assert choose("auto", 16, tight=True)["chosen"] == "none"                      # too small even so
    assert choose("auto", 24)["tight"] is False and choose("auto", 24)["chosen"] == "none"   # the PC: unchanged


def test_a_named_size_that_does_not_fit_is_not_run():
    picked = choose("large", 48)
    assert picked["chosen"] == "none" and "does not fit" in picked["why"]
    assert choose("mid", 48)["chosen"] == "mid"
    assert choose("none", 96)["chosen"] == "none"


def test_the_site_ceiling_wins():
    assert choose("auto", 96, cap="small")["chosen"] == "small"
    assert choose("large", 96, cap="none")["chosen"] == "none"
    assert choose("auto", 48, cap="large")["chosen"] == "mid"   # a ceiling never raises the choice
    assert choose("auto", 96, cap=None)["chosen"] == "large"


def test_unknown_size_is_refused():
    with pytest.raises(ValueError):
        choose("huge", 96)


def test_a_drawn_portrait_can_be_deleted(tmp_path):
    from midsentence.avatar import portrait

    (tmp_path / "0123456789ab.png").write_bytes(b"x")
    (tmp_path / "0123456789ab.txt").write_text("a face", encoding="utf-8")
    portrait.forget(tmp_path, "0123456789ab")
    assert list(tmp_path.iterdir()) == []
    with pytest.raises(portrait.PortraitError):
        portrait.forget(tmp_path, "../custom")
