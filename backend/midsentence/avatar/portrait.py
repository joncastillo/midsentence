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
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from .. import tied

COMFY = os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
# The owner's Krea 2 set-up (names of files in ComfyUI's model folders).
UNET, CLIP, VAE = "krea2_turbo_int8_convrot.safetensors", "qwen3vl_4b_fp8_scaled.safetensors", "qwen_image_vae.safetensors"
# The full (non-distilled) Krea 2, used when ComfyUI has it (user, 2026-12-13: the turbo drew the same face every time and
# missed the age and build asked for). Slower: real guidance and more steps, with a negative prompt.
RAW = "krea2_raw_int8_convrot.safetensors"
NEGATIVE = "deformed, blurry, cartoon, illustration, plastic skin, airbrushed, extra fingers, text, watermark, sunglasses, hands on face"
SIZE = 1024   # the original portrait is 1024 x 1024
# The face worker needs one front-facing head and shoulders; the description only fills in who she or he is.
# The description comes first and the framing after it, kept short: with the long framing first the turbo model drew
# nearly the same face every time and ignored age and build (user, 2026-12-13: three draws looked the same).
# Added after the description, every draw (user, 2026-12-13: "append a description of the portrait, front facing, head in
# view, calm attentive expression", "define plain background too"): with no blockout this alone sets the framing the face worker needs.
FRAME = ("Full-colour head-and-shoulders portrait photograph filling the whole frame, framed from the upper chest up, front facing, head centred and entirely "
         "in view with a little space above the hair, shoulders visible, facing the camera squarely, looking straight into "
         "the lens, calm attentive expression, mouth closed with a slight friendly smile, eyes open, face evenly lit and fully "
         "visible, natural skin tones, plain smooth light grey studio background with nothing else in it, sharp focus. "
         "An invented person who resembles no real or famous person.")
# A few words of face structure picked at random each draw, so one description gives different people. They describe
# only what a description rarely fixes; the description is still read first and wins where it says otherwise.
VARY = (
    ("oval face", "round face", "heart-shaped face", "square jaw", "long face", "soft rounded jaw", "high cheekbones", "full cheeks"),
    ("almond eyes", "wide-set eyes", "deep-set eyes", "hooded eyes", "large round eyes", "narrow eyes"),
    ("straight nose", "broad nose", "small button nose", "aquiline nose", "rounded nose"),
    ("thick eyebrows", "thin arched eyebrows", "straight eyebrows", "soft natural eyebrows"),
    ("full lips", "thin lips", "wide mouth", "small mouth"),
)
# Off (user, 2026-12-13: "photo is so small", "why is it drawing in black and white"): Krea 2 read the blurred blockout as
# a canvas and painted a small photo in its middle, left it blank, or kept its grey. Tested on the same seeds: without it
# every draw filled the frame in colour, and Raw with the random features still gave different faces.
USE_BLOCKOUT = False
BLOCKOUT_DENOISE = 0.92   # how much the blockout is drawn over: it fixes only the framing, never a face
KEEP = 24   # candidates kept on disk: the history the Interviewer tab shows


class PortraitError(RuntimeError):
    pass


# ---- ComfyUI itself: started here when nobody has it open, and only that one is ever closed here.
_ours: subprocess.Popen | None = None
_lock = threading.Lock()


def running() -> bool:
    try:
        _get("/system_stats", 4)
        return True
    except (OSError, ValueError):
        return False


def ours() -> bool:
    """True while a ComfyUI this process started is alive."""
    return _ours is not None and _ours.poll() is None


def start(command: str, cwd: str = "", wait_s: float = 240, log: Path | None = None) -> bool:
    """Starts ComfyUI and waits until it answers. False when one was already running (nothing is started then)."""
    global _ours
    with _lock:
        if running():
            return False
        if not command.strip():
            raise PortraitError(f"ComfyUI is not running at {COMFY}. Start it, or set avatar.comfy_start so the companion can.")
        out = subprocess.DEVNULL
        if log:
            log.parent.mkdir(parents=True, exist_ok=True)
            out = open(log, "ab")  # noqa: SIM115 - the child keeps it
        try:
            # Tied to the companion: it closes with it however the companion ends (tied.py).
            _ours = tied.spawn(command, cwd=cwd or None, stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL,
                               creationflags=getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0))
        except OSError as e:
            raise PortraitError(f"ComfyUI could not be started: {e}") from e
        end = time.time() + wait_s
        while time.time() < end:
            if running():
                return True
            if _ours.poll() is not None:
                _ours = None
                raise PortraitError("ComfyUI stopped while starting: see data/logs/comfyui.log.")
            time.sleep(1.5)
        _kill()
        raise PortraitError(f"ComfyUI did not answer within {int(wait_s)} seconds of starting.")


def _kill() -> None:
    global _ours
    proc, _ours = _ours, None
    if proc is None:
        return
    tied.stop(proc)   # its children (the model loader) go with it


def close(force: bool = False) -> bool:
    """Closes the ComfyUI this process started, unless it is still drawing (force: even then). Never one started by
    somebody else. True when it was closed."""
    with _lock:
        if not ours():
            return False
        if not force:
            try:
                queue = json.loads(_get("/queue", 5))
                if queue.get("queue_running") or queue.get("queue_pending"):
                    return False
            except (OSError, ValueError):
                pass
        _kill()
        return True


def _blockout(seed: int) -> bytes:
    """A blurred head and shoulders in colour as a PNG, slightly different each draw: the pose and framing the face worker
    needs, with no face in it (user, 2026-12-13: "reference photo should be just like a blockout not a face"). In colour
    (user, 2026-12-13: "why is it drawing in black and white"): at this denoise the picture keeps the blockout's colours,
    so a grey one gave grey portraits. An office-like background, a mid skin tone, dark hair and a random outfit colour."""
    import struct
    import zlib

    import numpy as np

    rng = np.random.default_rng(seed)
    n = 256   # drawn small and blurred; ComfyUI scales it to SIZE
    y, x = np.mgrid[0:n, 0:n].astype(np.float32) / n
    backs = [(0.62, 0.70, 0.74), (0.78, 0.74, 0.66), (0.55, 0.63, 0.58), (0.70, 0.72, 0.78), (0.80, 0.78, 0.74), (0.48, 0.55, 0.62)]
    outfits = [(0.16, 0.20, 0.32), (0.55, 0.18, 0.22), (0.92, 0.90, 0.86), (0.20, 0.36, 0.34), (0.42, 0.30, 0.48), (0.12, 0.12, 0.14), (0.70, 0.55, 0.42), (0.30, 0.42, 0.62)]
    back = np.array(backs[rng.integers(len(backs))], np.float32) + rng.uniform(-0.04, 0.04, 3).astype(np.float32)
    outfit = np.array(outfits[rng.integers(len(outfits))], np.float32)
    skin = np.array((0.72, 0.53, 0.42), np.float32) + rng.uniform(-0.05, 0.05)
    hair = np.array((0.16, 0.11, 0.08), np.float32)
    img = np.empty((n, n, 3), np.float32)
    img[:] = back
    img -= (0.10 * y)[:, :, None]   # darker toward the foot
    cx, cy = 0.5 + rng.uniform(-0.02, 0.02), 0.40 + rng.uniform(-0.03, 0.03)
    hw, hh = rng.uniform(0.15, 0.19), rng.uniform(0.20, 0.24)
    shoulders = ((x - 0.5) / rng.uniform(0.40, 0.48)) ** 2 + ((y - 1.12) / 0.42) ** 2 < 1
    neck = (abs(x - cx) < hw * 0.55) & (y > cy) & (y < cy + hh + 0.12)
    head = ((x - cx) / hw) ** 2 + ((y - cy) / hh) ** 2 < 1
    hair_cap = (((x - cx) / (hw * 1.12)) ** 2 + ((y - cy + 0.02) / (hh * 1.08)) ** 2 < 1) & ~(head & (y > cy - hh * 0.55))
    img[shoulders] = outfit
    img[neck] = skin * 0.9
    img[hair_cap] = hair
    img[head & (y > cy - hh * 0.55)] = skin
    for _ in range(3):   # a wide blur: only the shapes and colours remain
        k = 9
        img = np.cumsum(np.pad(img, ((k, k), (0, 0), (0, 0)), mode="edge"), axis=0)
        img = (img[2 * k:] - img[:-2 * k]) / (2 * k)
        img = np.cumsum(np.pad(img, ((0, 0), (k, k), (0, 0)), mode="edge"), axis=1)
        img = (img[:, 2 * k:] - img[:, :-2 * k]) / (2 * k)
    rgb = (np.clip(img, 0, 1) * 255).astype(np.uint8)
    raw = b"".join(b"\x00" + row.tobytes() for row in rgb)
    chunk = lambda t, d: struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xFFFFFFFF)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", rgb.shape[1], rgb.shape[0], 8, 2, 0, 0, 0)) + chunk(b"IDAT", zlib.compress(raw, 6)) + chunk(b"IEND", b"")


def _upload(png: bytes, name: str) -> str:
    """Puts a picture in ComfyUI's input folder (its own /upload/image) and returns the name to load it by."""
    edge = "----ms" + secrets.token_hex(8)
    body = (f"--{edge}\r\nContent-Disposition: form-data; name=\"image\"; filename=\"{name}\"\r\nContent-Type: image/png\r\n\r\n").encode() + png + \
        f"\r\n--{edge}\r\nContent-Disposition: form-data; name=\"overwrite\"\r\n\r\ntrue\r\n--{edge}--\r\n".encode()
    req = urllib.request.Request(COMFY + "/upload/image", data=body, headers={"Content-Type": f"multipart/form-data; boundary={edge}"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)["name"]


def _prompt(description: str, seed: int) -> str:
    """The description first, then a few random face-structure words, then the framing."""
    rng = secrets.SystemRandom(seed)
    traits = ", ".join(rng.choice(group) for group in VARY)
    return f"{description.strip().rstrip('.')}. Features: {traits}. {FRAME}"


def _have_raw() -> bool:
    try:
        names = json.loads(_get("/object_info/UNETLoader"))["UNETLoader"]["input"]["required"]["unet_name"][0]
        return RAW in names
    except (OSError, KeyError, ValueError, IndexError):
        return False


def _workflow(text: str, seed: int, blockout: str | None = None, raw: bool = False) -> dict:
    start = {"5": {"class_type": "EmptyLatentImage", "inputs": {"width": SIZE, "height": SIZE, "batch_size": 1}}} if not blockout else {
        "20": {"class_type": "LoadImage", "inputs": {"image": blockout}},
        "21": {"class_type": "ImageScale", "inputs": {"image": ["20", 0], "upscale_method": "bilinear", "width": SIZE, "height": SIZE, "crop": "disabled"}},
        "5": {"class_type": "VAEEncode", "inputs": {"pixels": ["21", 0], "vae": ["12", 0]}},
    }
    return {
        **start,
        "10": {"class_type": "UNETLoader", "inputs": {"unet_name": RAW if raw else UNET, "weight_dtype": "default"}},
        "11": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "krea2", "device": "default"}},
        "12": {"class_type": "VAELoader", "inputs": {"vae_name": VAE}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["11", 0]}},
        "13": {"class_type": "CLIPTextEncode", "inputs": {"text": NEGATIVE, "clip": ["11", 0]}} if raw else {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["6", 0]}},
        "3": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": 28 if raw else 8, "cfg": 4.0 if raw else 1.0, "sampler_name": "euler", "scheduler": "simple",
                                                   "denoise": BLOCKOUT_DENOISE if blockout else 1.0, "model": ["10", 0], "positive": ["6", 0], "negative": ["13", 0], "latent_image": ["5", 0]}},
        "8": {"class_type": "VAEDecode", "inputs": {"samples": ["3", 0], "vae": ["12", 0]}},
        "29": {"class_type": "SaveImage", "inputs": {"images": ["8", 0], "filename_prefix": "midsentence_face"}},
    }


def _get(path: str, timeout: float = 20) -> bytes:
    with urllib.request.urlopen(COMFY + path, timeout=timeout) as r:
        return r.read()


# What the drawing in progress is doing, for the page's progress bar (user, 2026-12-13: "Drawing 1 of 3" said too little).
# stage: starting, queued, loading, drawing, finishing, done; frac: 0..1 for this one picture.
_progress: dict = {"stage": "idle", "frac": 0.0, "step": 0, "steps": 0, "ahead": 0, "raw": False}
_progress_lock = threading.Lock()


def progress() -> dict:
    with _progress_lock:
        return dict(_progress)


def _set(**kw) -> None:
    with _progress_lock:
        _progress.update(kw)


def starting() -> None:
    """ComfyUI is being started for this drawing (the companion calls this before start())."""
    _set(stage="starting", frac=0.0, step=0, steps=0, ahead=0)


def _listen(client: str, job: list[str], stop: threading.Event) -> None:
    """Follows ComfyUI's own websocket for this client's job: model loading, each sampler step, the decode."""
    try:
        from websockets.sync.client import connect
        with connect(COMFY.replace("http", "ws", 1) + "/ws?clientId=" + client, open_timeout=5, max_size=None) as ws:
            while not stop.is_set():
                try:
                    msg = ws.recv(timeout=1)
                except TimeoutError:
                    continue
                if not isinstance(msg, str):
                    continue   # preview images
                m = json.loads(msg)
                d = m.get("data") or {}
                if job and d.get("prompt_id") not in (None, job[0]):
                    continue
                if m.get("type") == "execution_start":
                    _set(stage="loading", frac=0.03, ahead=0)
                elif m.get("type") == "progress" and d.get("max"):
                    _set(stage="drawing", step=d["value"], steps=d["max"], frac=0.05 + 0.9 * d["value"] / d["max"])
                elif m.get("type") == "executing" and d.get("node") == "8":
                    _set(stage="finishing", frac=0.97)
    except Exception:   # progress is a nicety: the drawing itself never depends on it
        pass


def create(description: str, folder: Path, wait_s: float = 600) -> tuple[str, Path]:
    """Asks ComfyUI for one portrait and saves it as a candidate. Returns (id, file). Waits behind whatever is queued there."""
    folder.mkdir(parents=True, exist_ok=True)
    seed = secrets.randbelow(2**31)
    raw = _have_raw()
    _set(stage="queued", frac=0.0, step=0, steps=0, ahead=0, raw=raw)
    client, job_box, stop = secrets.token_hex(8), [], threading.Event()
    threading.Thread(target=_listen, args=(client, job_box, stop), daemon=True).start()
    try:
        return _create(description, folder, wait_s, seed, raw, client, job_box)
    finally:
        stop.set()
        _set(stage="done", frac=1.0)


def _create(description: str, folder: Path, wait_s: float, seed: int, raw: bool, client: str, job_box: list[str]) -> tuple[str, Path]:
    try:
        blockout = None
        if USE_BLOCKOUT:
            try:
                blockout = _upload(_blockout(seed), "midsentence_blockout.png")
            except (urllib.error.HTTPError, KeyError, ValueError):
                blockout = None   # an older ComfyUI without uploads: drawn from the text alone, as before
        body = json.dumps({"prompt": _workflow(_prompt(description, seed), seed, blockout, raw), "client_id": client}).encode()
        req = urllib.request.Request(COMFY + "/prompt", data=body, headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=20) as r:
            job = json.load(r)["prompt_id"]
        job_box.append(job)
    except urllib.error.HTTPError as e:
        raise PortraitError(f"ComfyUI refused the request ({e.code}): are the Krea 2 models installed?") from e
    except OSError as e:
        raise PortraitError(f"ComfyUI is not running at {COMFY}.") from e
    end = time.time() + wait_s
    while time.time() < end:
        time.sleep(1.0)
        done = json.loads(_get("/history/" + job)).get(job)
        if not done:
            if progress()["stage"] == "queued":   # how many pictures ComfyUI does before this one
                q = json.loads(_get("/queue"))
                pending = [r[1] for r in q.get("queue_pending", [])]
                _set(ahead=len(q.get("queue_running", [])) + (pending.index(job) if job in pending else 0))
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
            old.with_suffix(".voice.json").unlink(missing_ok=True)   # the voice tied to that face (companion.py)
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
    itself for its next picture. Does nothing while ComfyUI has work queued or is not running. True when it was asked.
    A ComfyUI the companion started itself is closed instead, which gives back everything."""
    if ours():
        return close()
    try:
        queue = json.loads(_get("/queue"))
        if queue.get("queue_running") or queue.get("queue_pending"):
            return False
        req = urllib.request.Request(COMFY + "/free", data=b'{"unload_models": true, "free_memory": true}', headers={"Content-Type": "application/json"})
        with urllib.request.urlopen(req, timeout=10):
            return True
    except (OSError, ValueError):
        return False
