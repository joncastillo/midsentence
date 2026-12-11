"""A new face for the interviewer, drawn by Krea 2 in the owner's ComfyUI on this computer.

The picture is of an invented person. It is kept as a candidate until the owner chooses it; the chosen one becomes
`custom.png` beside the original portrait, and the face worker uses it the next time it loads.
"""
from __future__ import annotations

import filecmp
import json
import os
import re
import secrets
import shutil
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

COMFY = os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
# The owner's Krea 2 set-up (names of files in ComfyUI's model folders).
UNET, CLIP, VAE = "krea2_turbo_int8_convrot.safetensors", "qwen3vl_4b_fp8_scaled.safetensors", "qwen_image_vae.safetensors"
SIZE = 1024   # the original portrait is 1024 x 1024
# The face worker needs one front-facing head and shoulders; the description only fills in who she or he is.
FRAME = ("Studio portrait photograph of an invented character (a person, or whatever the description says) who resembles no real or famous person, head and shoulders, facing the camera "
         "squarely, looking into the lens, mouth closed with a slight friendly smile, both eyes open, face evenly lit and fully "
         "visible, nothing covering the face, plain softly blurred office background, sharp focus. The character: ")
KEEP = 24   # candidates kept on disk: the history the Interviewer tab shows


class PortraitError(RuntimeError):
    pass


def _workflow(text: str, seed: int) -> dict:
    return {
        "10": {"class_type": "UNETLoader", "inputs": {"unet_name": UNET, "weight_dtype": "default"}},
        "11": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "krea2", "device": "default"}},
        "12": {"class_type": "VAELoader", "inputs": {"vae_name": VAE}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["11", 0]}},
        "13": {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["6", 0]}},
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": SIZE, "height": SIZE, "batch_size": 1}},
        "3": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": 8, "cfg": 1.0, "sampler_name": "euler", "scheduler": "simple",
                                                   "denoise": 1.0, "model": ["10", 0], "positive": ["6", 0], "negative": ["13", 0], "latent_image": ["5", 0]}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["12", 0]}},
        "29": {"class_type": "SaveImage", "inputs": {"images": ["8", 0], "filename_prefix": "midsentence_face"}},
    }


def _get(path: str) -> bytes:
    with urllib.request.urlopen(COMFY + path, timeout=20) as r:
        return r.read()


def create(description: str, folder: Path, wait_s: float = 240) -> tuple[str, Path]:
    """Asks ComfyUI for one portrait and saves it as a candidate. Returns (id, file). Waits behind whatever is queued there."""
    folder.mkdir(parents=True, exist_ok=True)
    body = json.dumps({"prompt": _workflow(FRAME + description.strip(), secrets.randbelow(2**31))}).encode()
    try:
        req = urllib.request.Request(COMFY + "/prompt", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as r:
            job = json.load(r)["prompt_id"]
    except urllib.error.HTTPError as e:
        raise PortraitError(f"ComfyUI refused the request ({e.code}): are the Krea 2 models installed?") from e
    except OSError as e:
        raise PortraitError(f"ComfyUI is not running at {COMFY}.") from e
    end = time.time() + wait_s
    while time.time() < end:
        time.sleep(1.5)
        done = json.loads(_get("/history/" + job)).get(job)
        if not done:
            continue
        images = (done.get("outputs", {}).get("29") or {}).get("images")
        if not images:
            raise PortraitError("ComfyUI finished without a picture (see its window for the error).")
        name = secrets.token_hex(6)
        path = folder / f"{name}.png"
        path.write_bytes(_get("/view?" + urllib.parse.urlencode(images[0])))
        path.with_suffix(".txt").write_text(description.strip(), encoding="utf-8")   # what was asked for, shown in the history
        for old in sorted(folder.glob("*.png"), key=lambda p: p.stat().st_mtime)[:-KEEP]:
            old.unlink(missing_ok=True)
            old.with_suffix(".txt").unlink(missing_ok=True)
        return name, path
    raise PortraitError("ComfyUI did not finish in time: it may be busy with other pictures. Try again.")


def candidate(folder: Path, name: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", name) or not (folder / f"{name}.png").exists():
        raise PortraitError("That picture is no longer kept. Create a new one.")
    return folder / f"{name}.png"


def forget(folder: Path, name: str) -> None:
    """Deletes one kept portrait and its description. Her face in use is a copy elsewhere, so it is not touched."""
    png = candidate(folder, name)
    png.with_suffix(".txt").unlink(missing_ok=True)
    png.unlink()


def use(folder: Path, name: str, custom: Path) -> Path:
    shutil.copyfile(candidate(folder, name), custom)
    return custom


def history(folder: Path, custom: Path) -> list[dict]:
    """Every portrait still kept, newest first: its id, what was asked for, when, and whether it is her face now."""
    made = []
    for png in sorted(folder.glob("*.png"), key=lambda p: p.stat().st_mtime, reverse=True):
        if not re.fullmatch(r"[0-9a-f]{12}", png.stem):
            continue
        note = png.with_suffix(".txt")
        made.append({
            "id": png.stem,
            "description": note.read_text(encoding="utf-8") if note.exists() else "",
            "made": int(png.stat().st_mtime),
            "current": custom.exists() and filecmp.cmp(png, custom, shallow=False),
        })
    return made


def release() -> bool:
    """Asks an idle ComfyUI to unload its models, so her face (about 8 GB) fits beside it on the card. It loads them again by
    itself for its next picture. Does nothing while ComfyUI has work queued or is not running. True when it was asked."""
    try:
        queue = json.loads(_get("/queue"))
        if queue.get("queue_running") or queue.get("queue_pending"):
            return False
        req = urllib.request.Request(COMFY + "/free", data=b'{"unload_models": true, "free_memory": true}', headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10):
            return True
    except (OSError, ValueError):
        return False
