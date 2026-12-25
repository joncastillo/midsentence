"""Paints the practice pictures with Krea 2 in the owner's ComfyUI: one per section, group and question.

    python scripts/paint_art.py [--only id,id] [--redo] [--limit N] [--dark] [--h3]      (a Python with Pillow and PyYAML)

--h3 paints with P-H3-Image, also in that ComfyUI, instead of Krea 2 (user, 2026-12-26).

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
import urllib.parse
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


# The same pictures for the dark theme (user, 2026-12-11): saved in art/dark/ under the same names, listed in artDark.json.
STYLE_DARK = ("Modern professional digital illustration for a business product in a dark colour scheme, editorial style, clean "
              "confident shapes with soft shading and subtle depth. The whole picture is dark: a deep charcoal and very dark "
              "green-grey background, mid-dark slate shapes, figures and furniture lit softly as if by a desk lamp or a screen in a "
              "dim room, one clear blue accent, generous dark empty space, calm and polished. No white or pale background, no "
              "bright areas. No text, no letters, no logos, no watermark. People are stylised adults in office clothes with "
              "simple features. ")


# Places on the site that are not in the curriculum, each with its own scene.
EXTRA = {
    "leetcode": "a programmer seen from behind at a desk, thinking about a coding puzzle: on the wide screen a few abstract blocks of code "
                "drawn as plain blue and grey bars, and one small tidy binary tree of seven round nodes in three rows, beside it an interviewer sitting and listening",
}


def scene(kind: str, title: str, dark: bool = False) -> str:
    """What the picture shows is the situation itself, so it says at a glance what the practice is about."""
    if kind == "extra":
        return f"{STYLE_DARK if dark else STYLE}The scene shows {EXTRA[title]}"
    about = {"section": f"a job interview practice session on the theme '{title}': a candidate speaking with an interviewer across a table",
             "group": f"a workplace moment that plainly shows '{title}'",
             "question": f"the workplace situation a candidate would describe when answering this interview question: {title}"}[kind]
    return f"{STYLE_DARK if dark else STYLE}The scene shows {about}"


def h3_flow(text: str, seed: int) -> dict:
    """P-H3-Image, text to picture: the model's own eight steps."""
    node = lambda kind, **inputs: {"class_type": kind, "inputs": inputs}  # noqa: E731
    return {
        "model": node("UNETLoader", unet_name="p-h3-image_w4a8.safetensors", weight_dtype="default"),
        "clip": node("CLIPLoader", clip_name="p-h3-image_text_encoder_w4a8.safetensors", type="minimax", device="default"),
        "vae": node("VAELoader", vae_name="p-h3-image_vae_int8_convrot.safetensors"),
        "words": node("PH3ImageConditioning", clip=["clip", 0], vae=["vae", 0], width=W, height=H, prompt=text),
        "shift": node("MiniMaxH3SigmaShift", model=["model", 0], shift_video=1, shift_audio=1),
        "guider": node("BasicGuider", model=["shift", 0], conditioning=["words", 0]),
        "sampler": node("KSamplerSelect", sampler_name="euler"),
        "noise": node("RandomNoise", noise_seed=seed),
        "sigmas": node("ManualSigmas", sigmas="1.0, 0.984753, 0.967905, 0.951688, 0.925372, 0.881923, 0.810083, 0.528718, 0.0"),
        "sample": node("SamplerCustomAdvanced", noise=["noise", 0], guider=["guider", 0], sampler=["sampler", 0], sigmas=["sigmas", 0], latent_image=["words", 1]),
        "decode": node("VAEDecode", samples=["sample", 0], vae=["vae", 0]),
        "save": node("SaveImage", images=["decode", 0], filename_prefix="midsentence_art"),
    }


def paint(text: str, h3: bool = False) -> Image.Image:
    if h3:
        flow = h3_flow(text, secrets.randbelow(2**31))
    else:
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
    ap = argparse.ArgumentParser()
    ap.add_argument("--only", default="")
    ap.add_argument("--redo", action="store_true")
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--dark", action="store_true", help="paint the dark theme's set into art/dark/")
    ap.add_argument("--h3", action="store_true", help="paint with P-H3-Image instead of Krea 2")
    a = ap.parse_args()
    course = yaml.safe_load((ROOT / "config" / "curriculum.yaml").read_text(encoding="utf-8"))
    jobs: list[tuple[str, str, str]] = [(name, "extra", name) for name in EXTRA]
    for s in course["sections"]:
        jobs.append((s["id"], "section", s["title"]))
        for g in s["groups"]:
            jobs.append((f"g_{g['id']}", "group", g["title"]))
            jobs += [(q["id"], "question", q["text"]) for q in g.get("questions") or []]
    only = {x for x in a.only.split(",") if x}
    out = OUT / "dark" if a.dark else OUT
    out.mkdir(parents=True, exist_ok=True)
    made = 0
    for name, kind, title in jobs:
        file = out / f"{name}.jpg"
        if (only and name not in only) or (file.exists() and not a.redo and not only):
            continue
        if a.limit and made >= a.limit:
            break
        started = time.time()
        paint(scene(kind, title, a.dark), a.h3).resize((960, 606), Image.LANCZOS).save(file, "JPEG", quality=80, optimize=True, progressive=True)
        made += 1
        print(f"{name}: {time.time() - started:.0f} s, {file.stat().st_size // 1024} KB", flush=True)
    have = sorted(p.stem for p in OUT.glob("*.jpg"))
    dark = sorted(p.stem for p in (OUT / "dark").glob("*.jpg")) if (OUT / "dark").is_dir() else []
    (ROOT / "frontend" / "src" / "artDark.json").write_text(json.dumps(dark, indent=0) + "\n", encoding="utf-8")
    (ROOT / "frontend" / "src" / "artList.json").write_text(json.dumps(have, indent=0) + "\n", encoding="utf-8")
    print(f"painted {made}; {len(have)} pictures exist", flush=True)


if __name__ == "__main__":
    main()
