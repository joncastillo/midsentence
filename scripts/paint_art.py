"""Paints the practice pictures with Krea 2 in the owner's ComfyUI: one per section, group and question.

    uv run --project backend python scripts/paint_art.py [--only id,id] [--redo] [--limit N]

Each picture is a modern digital illustration of the situation the question is about, with no words and no recognisable people. Saved as
frontend/public/art/<id>.jpg (sections by id, groups as g_<id>, questions by id); the list of what exists is written to
frontend/src/artList.json, which Art.tsx reads. Pictures already painted are kept unless --redo.
"""
from __future__ import annotations

import argparse
import io
import json
import secrets
import sys
import time
import urllib.request
from pathlib import Path

import yaml
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
from midsentence.avatar import portrait  # noqa: E402

OUT = ROOT / "frontend" / "public" / "art"
W, H = 1216, 768
STYLE = ("Modern professional digital illustration for a business product, editorial style, clean confident shapes with soft "
         "shading and subtle depth, restrained palette of charcoal, cool greys and off-white with one clear blue accent, generous "
         "empty space, calm and polished. No text, no letters, no logos, no watermark. People are stylised adults in office "
         "clothes with simple features. ")


def scene(kind: str, title: str, n: int) -> str:
    """What the picture shows is the situation itself, so it says at a glance what the practice is about."""
    about = {"section": f"a job interview practice session on the theme '{title}': a candidate speaking with an interviewer across a table",
             "group": f"a workplace moment that plainly shows '{title}'",
             "question": f"the workplace situation a candidate would describe when answering this interview question: {title}"}[kind]
    return f"{STYLE}The scene shows {about}"


def paint(text: str) -> Image.Image:
    flow = portrait._workflow(text, secrets.randbelow(2**31))
    flow["5"]["inputs"].update(width=W, height=H)
    flow["29"]["inputs"]["filename_prefix"] = "midsentence_art"
    req = urllib.request.Request(portrait.COMFY + "/prompt", data=json.dumps({"prompt": flow}).encode(), headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        job = json.load(r)["prompt_id"]
    end = time.time() + 600
    while time.time() < end:
        time.sleep(1.0)
        done = json.loads(portrait._get("/history/" + job)).get(job)
        if not done:
            continue
        if done.get("status", {}).get("status_str") == "error":
            raise RuntimeError("ComfyUI could not paint that")
        for node in done.get("outputs", {}).values():
            for im in node.get("images", []):
                q = urllib.parse.urlencode({"filename": im["filename"], "subfolder": im.get("subfolder", ""), "type": im.get("type", "output")})
                return Image.open(io.BytesIO(portrait._get("/view?" + q))).convert("RGB")
    raise RuntimeError("ComfyUI took too long")


def main() -> None:
    import urllib.parse  # noqa: F401 - used in paint
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--redo", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    a = ap.parse_args()
    course = yaml.safe_load((ROOT / "config" / "curriculum.yaml").read_text(encoding="utf-8"))
    jobs: list[tuple[str, str, str]] = []
    for s in course["sections"]:
        jobs.append((s["id"], "section", s["title"]))
        for g in s["groups"]:
            jobs.append((f"g_{g['id']}", "group", g["title"]))
            jobs += [(q["id"], "question", q["text"]) for q in g.get("questions") or []]
    only = {x for x in a.only.split(",") if x}
    OUT.mkdir(parents=True, exist_ok=True)
    made = 0
    for n, (name, kind, title) in enumerate(jobs):
        file = OUT / f"{name}.jpg"
        if (only and name not in only) or (file.exists() and not a.redo and not only):
            continue
        if a.limit and made >= a.limit:
            break
        started = time.time()
        paint(scene(kind, title, n)).resize((960, 606), Image.LANCZOS).save(file, "JPEG", quality=80, optimize=True, progressive=True)
        made += 1
        print(f"{name}: {time.time() - started:.0f} s, {file.stat().st_size // 1024} KB", flush=True)
    have = sorted(p.stem for p in OUT.glob("*.jpg"))
    (ROOT / "frontend" / "src" / "artList.json").write_text(json.dumps(have, indent=0) + "\n", encoding="utf-8")
    print(f"painted {made}; {len(have)} pictures exist", flush=True)


if __name__ == "__main__":
    import urllib.parse
    main()
