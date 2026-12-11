"""Paints the practice pictures with Krea 2 in the owner's ComfyUI: one per section, group and question.

    uv run --project backend python scripts/paint_art.py [--only id,id] [--redo] [--limit N]

Each picture is a wide cinematic scene that stands for the question, with no words and no recognisable people. Saved as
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
STYLE = ("Breathtaking cinematic concept art, epic sense of scale, dramatic volumetric light, rich saturated colour with deep "
         "midnight blues against glowing gold and magenta, intricate detail, painterly realism, awe-inspiring atmosphere, "
         "wide shot. No text, no letters, no logos, no watermark. Any figures are small, distant and seen from behind. ")
# A different world for each picture, so a list of them never repeats itself.
WORLDS = ["a vast canyon city at golden hour", "a luminous deep-ocean trench with bioluminescent life", "a floating archipelago above a sea of clouds",
          "an immense library carved into a glacier", "a neon rain-washed megacity at night", "a desert of glass dunes under two moons",
          "a forest of colossal ancient trees with lantern light", "an orbital station ringed by auroras", "a storm-lit mountain pass with a lone lighthouse",
          "a clockwork observatory under the Milky Way", "a volcanic forge valley with rivers of light", "a crystalline cavern lit from within",
          "a harbour of impossible tall ships at dawn", "a terraced garden city hanging over waterfalls", "a frozen sea with a shattered sunrise"]


def scene(kind: str, title: str, n: int) -> str:
    world = WORLDS[n % len(WORLDS)]
    about = {"section": f"the theme '{title}' in a job interview", "group": f"the idea of '{title}' at work", "question": f"the interview question: {title}"}[kind]
    return f"{STYLE}Set in {world}: a symbolic scene that tells the story of {about}"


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
