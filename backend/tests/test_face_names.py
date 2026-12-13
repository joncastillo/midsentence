"""Face names, export and import (user, 2026-12-13)."""
import base64
from pathlib import Path

import pytest

from midsentence.avatar import portrait

PNG = b"\x89PNG\r\n\x1a\n" + b"0" * 64


def test_name_export_import_round_trip(tmp_path: Path) -> None:
    folder, original = tmp_path / "candidates", tmp_path / "portrait.png"
    folder.mkdir()
    original.write_bytes(PNG)
    (folder / "abcdefabcdef.png").write_bytes(PNG)
    (folder / "abcdefabcdef.txt").write_text("calm, grey suit", encoding="utf-8")

    portrait.rename(folder, "abcdefabcdef", "  Priya   from  HR ")
    assert portrait.name_of(folder, "abcdefabcdef") == "Priya from HR"
    assert portrait.history(folder, tmp_path / "custom.png")[0]["name"] == "Priya from HR"
    portrait.rename(folder, "", "Sam")
    assert portrait.name_of(folder, "") == "Sam"

    data = portrait.export(folder, original, "abcdefabcdef", {"id": "a" * 32, "title": "Calm"})
    assert data["name"] == "Priya from HR" and data["description"] == "calm, grey suit"
    chosen: list[tuple] = []
    new = portrait.import_face(folder, data, lambda f, i, t: chosen.append((f.name, i, t)))
    assert new != "abcdefabcdef" and portrait.name_of(folder, new) == "Priya from HR"
    assert (folder / f"{new}.png").read_bytes() == PNG
    assert chosen == [(f"{new}.voice.json", "a" * 32, "Calm")]

    portrait.forget(folder, new)
    assert not (folder / f"{new}.name").exists()


@pytest.mark.parametrize("bad", [{}, {"kind": "other"}, {"kind": portrait.EXPORT_KIND, "png": "!!"},
                                 {"kind": portrait.EXPORT_KIND, "png": base64.b64encode(b"GIF89a").decode()}])
def test_import_refuses_other_files(tmp_path: Path, bad: dict) -> None:
    with pytest.raises(portrait.PortraitError):
        portrait.import_face(tmp_path, bad, lambda *a: None)
