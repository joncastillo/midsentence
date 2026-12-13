"""Paints the stickers on an advice memory map with Krea 2 in the owner's ComfyUI (user, 2026-12-13: "fun and cute").

    python scripts/paint_stickers.py [--only name,name] [--redo]

The names and what each shows are in frontend/src/stickers.json (the advice writer picks from the same list). Each is saved
as frontend/public/art/stickers/<name>.jpg, 384 px square, shown in a circle; frontend/src/stickerList.json lists the
painted ones (AdviceVisual.tsx shows a number where one is missing). Pictures already painted are kept unless --redo.
ComfyUI must be open; the graphics card is shared, so run it only when nothing else is using it.
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parent))
import paint_art  # noqa: E402

ROOT = Path(__file__).resolve().parent.parent
LIST = ROOT / "frontend" / "src" / "stickers.json"
OUT = ROOT / "frontend" / "public" / "art" / "stickers"
DONE = ROOT / "frontend" / "src" / "stickerList.json"
STYLE = ("A cute, friendly sticker illustration of {what}. One object only, centred, filling most of the picture, on a plain "
         "soft cream background. Chunky rounded shapes, soft gradients and gentle shading, warm cheerful colours with a touch "
         "of green and orange, a thin white die-cut outline around the object. Playful and charming, like a premium app "
         "sticker. No text, no letters, no numbers, no logos, no watermark, no people's faces.")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--redo", action="store_true")
    a = ap.parse_args()
    stickers: dict[str, str] = json.loads(LIST.read_text(encoding="utf-8"))["stickers"]
    only = {x for x in a.only.split(",") if x}
    OUT.mkdir(parents=True, exist_ok=True)
    paint_art.W, paint_art.H = 1024, 1024
    for name, what in stickers.items():
        file = OUT / f"{name}.jpg"
        if (only and name not in only) or (file.exists() and not a.redo):
            continue
        print(f"painting {name}", flush=True)
        paint_art.paint(STYLE.format(what=what)).resize((384, 384), Image.LANCZOS).save(file, "JPEG", quality=82, optimize=True, progressive=True)
    names = sorted(p.stem for p in OUT.glob("*.jpg") if p.stem in stickers)
    DONE.write_text(json.dumps({"names": names}, indent=2) + "\n", encoding="utf-8")
    print(f"{len(names)} of {len(stickers)} painted")


if __name__ == "__main__":
    main()
