"""A new face for the interviewer, drawn by Krea 2 in the owner's ComfyUI on this computer.

The picture is of an invented person. It is kept as a candidate until the owner chooses it; the chosen one becomes
`custom.png` beside the original portrait, and the face worker uses it the next time it loads.
"""
from __future__ import annotations

import filecmp
import json
import logging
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
from collections.abc import Callable
from pathlib import Path

from .. import tied

log = logging.getLogger(__name__)

COMFY = os.environ.get("COMFY_URL", "http://127.0.0.1:8188")
# The owner's Krea 2 set-up (names of files in ComfyUI's model folders).
UNET, CLIP, VAE = "krea2_turbo_int8_convrot.safetensors", "qwen3vl_4b_fp8_scaled.safetensors", "qwen_image_vae.safetensors"
# The full (non-distilled) Krea 2, used when ComfyUI has it (user, 2026-12-13: the turbo drew the same face every time and
# missed the age and build asked for). Slower: real guidance and more steps, with a negative prompt.
RAW = "krea2_raw_int8_convrot.safetensors"
NEGATIVE = "deformed, blurry, out of focus, soft focus, low resolution, painting, drawing, render, CGI, cartoon, illustration, plastic skin, airbrushed, extra fingers, text, watermark, sunglasses, hands on face"
SIZE = 1024   # the original portrait is 1024 x 1024
# Added after the description on every draw: the face worker needs one front-facing head and shoulders, and the
# description only fills in who the person is. The description comes first: with the framing first the turbo model drew
# nearly the same face every time (user, 2026-12-13).
FRAME = ("A real high-resolution photograph taken with a professional camera, photorealistic: a full-colour "
         "{shot}, front facing, centred, looking straight into the lens, calm attentive expression, mouth closed with a "
         "slight friendly smile, eyes open, {light}, natural skin tones with fine natural skin texture, {background}, "
         "everything in sharp focus with no blur. An invented person who resembles no real or famous person.")
# The choices on the page's draw form (user, 2026-12-13: "camera positions face closeup, shoulder, quarter body", "a
# checkbox to make background plain, make interviewer wear a business suit, no artificial lighting").
SHOTS = {
    "close": ("close-up of the face, the whole head in the picture from the chin to just above the hair", "cropped head, cropped chin"),
    "shoulders": (("medium shot from the mid-chest up, both shoulders and the top of the chest fully in the picture with the "
                   "clothes clearly visible on them, the head small enough to fill only the upper half of the frame with clear "
                   "space above the hair"), "close-up, extreme close-up, cropped head, cropped shoulders"),
    "quarter": (("medium-wide shot from the waist up, the arms and the whole upper body in the picture, the head in the "
                 "upper third of the frame"), "close-up, cropped head, cropped arms"),
}
SUIT = "wearing a well-tailored business suit"
DAYLIGHT = "lit only by soft natural daylight, no artificial lighting, no studio lights or lamps"
EVEN_LIGHT = "face evenly lit"
# The background the framing asks for, unless the description sets its own (user, 2026-12-13: "Clean office background
# with wooden walls, and a nice german forest seen from the window"): then the framing only points back to it. The page's
# Plain background box asks for the plain one whatever the description says.
PLAIN = "plain smooth light grey studio background with nothing else in it"
SETTING = re.compile(r"\b(background|backdrop|setting|office|room|window|walls?|outdoors?|outside|garden|forest|street|park|beach|city|studio)\b", re.IGNORECASE)
# A few words of face structure picked at random each draw, so one description gives different people. They describe
# only what a description rarely fixes; the description is still read first and wins where it says otherwise.
VARY = (
    ("oval face", "round face", "heart-shaped face", "square jaw", "long face", "soft rounded jaw", "high cheekbones", "full cheeks"),
    ("almond eyes", "wide-set eyes", "deep-set eyes", "hooded eyes", "large round eyes", "narrow eyes"),
    ("straight nose", "broad nose", "small button nose", "aquiline nose", "rounded nose"),
    ("thick eyebrows", "thin arched eyebrows", "straight eyebrows", "soft natural eyebrows"),
    ("full lips", "thin lips", "wide mouth", "small mouth"),
)
KEEP = 24   # candidates kept on disk: the history the Interviewer tab shows
# The built-in interviewers kept in the repository (user, 2026-12-13: "default + megan and indian face + indian lady voice
# ... as two default interviewers"): each a face and the voice tied to it. The default face has id ""; the others are
# copied into the history at start (seed) and are never deleted or pushed out of it.
BUILT_IN = json.loads((Path(__file__).parent / "interviewers" / "interviewers.json").read_text(encoding="utf-8"))
BUILT_IN_IDS = {b["id"] for b in BUILT_IN if b["id"]}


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


def _prompt(description: str, seed: int, look: dict) -> str:
    """The description first, then a few random face-structure words, then the framing with the form's choices."""
    rng = secrets.SystemRandom(seed)
    traits = ", ".join(rng.choice(group) for group in VARY)
    shot = SHOTS.get(look.get("shot", "shoulders"), SHOTS["shoulders"])[0]
    background = PLAIN if look.get("plain") or not SETTING.search(description) else "the background exactly as described above"
    frame = FRAME.format(shot=shot, light=DAYLIGHT if look.get("daylight") else EVEN_LIGHT, background=background)
    suit = f" {SUIT[0].upper()}{SUIT[1:]}." if look.get("suit") else ""
    return f"{description.strip().rstrip('.')}.{suit} Features: {traits}. {frame}"


def _negative(look: dict) -> str:
    extra = [SHOTS.get(look.get("shot", "shoulders"), SHOTS["shoulders"])[1]]
    if look.get("daylight"):
        extra.append("studio lighting, flash, lamps, artificial light")
    if look.get("plain"):
        extra.append("room, office, window, furniture")
    return ", ".join([*extra, NEGATIVE])


def _have_raw() -> bool:
    try:
        names = json.loads(_get("/object_info/UNETLoader"))["UNETLoader"]["input"]["required"]["unet_name"][0]
        return RAW in names
    except (OSError, KeyError, ValueError, IndexError):
        return False


def _workflow(text: str, seed: int, raw: bool = False, negative: str = NEGATIVE) -> dict:
    return {
        "5": {"class_type": "EmptyLatentImage", "inputs": {"width": SIZE, "height": SIZE, "batch_size": 1}},
        "10": {"class_type": "UNETLoader", "inputs": {"unet_name": RAW if raw else UNET, "weight_dtype": "default"}},
        "11": {"class_type": "CLIPLoader", "inputs": {"clip_name": CLIP, "type": "krea2", "device": "default"}},
        "12": {"class_type": "VAELoader", "inputs": {"vae_name": VAE}},
        "6": {"class_type": "CLIPTextEncode", "inputs": {"text": text, "clip": ["11", 0]}},
        "13": {"class_type": "CLIPTextEncode", "inputs": {"text": negative, "clip": ["11", 0]}} if raw else {"class_type": "ConditioningZeroOut", "inputs": {"conditioning": ["6", 0]}},
        "3": {"class_type": "KSampler", "inputs": {"seed": seed, "steps": 28 if raw else 8, "cfg": 4.0 if raw else 1.0, "sampler_name": "euler", "scheduler": "simple",
                                                   "denoise": 1.0, "model": ["10", 0], "positive": ["6", 0], "negative": ["13", 0], "latent_image": ["5", 0]}},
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
    except Exception as e:  # noqa: BLE001 - progress is a nicety: the drawing itself never depends on it
        log.debug("portrait: progress socket ended: %s", type(e).__name__)


_drawing = [0]   # portraits being drawn now: /health says so, and the page names the drawing as what holds the card


def drawing() -> int:
    return _drawing[0]


def create(description: str, folder: Path, wait_s: float = 600, look: dict | None = None) -> tuple[str, Path]:
    """Asks ComfyUI for one portrait and saves it as a candidate. Returns (id, file). Waits behind whatever is queued there."""
    _drawing[0] += 1
    try:
        return _create_one(description, folder, wait_s, look)
    finally:
        _drawing[0] -= 1


def _create_one(description: str, folder: Path, wait_s: float, look: dict | None) -> tuple[str, Path]:
    folder.mkdir(parents=True, exist_ok=True)
    seed = secrets.randbelow(2**31)
    raw = _have_raw()
    _set(stage="queued", frac=0.0, step=0, steps=0, ahead=0, raw=raw)
    client, job_box, stop = secrets.token_hex(8), [], threading.Event()
    threading.Thread(target=_listen, args=(client, job_box, stop), daemon=True).start()
    try:
        return _create(description, folder, wait_s, seed, raw, client, job_box, look or {})
    finally:
        stop.set()
        _set(stage="done", frac=1.0)


def _create(description: str, folder: Path, wait_s: float, seed: int, raw: bool, client: str, job_box: list[str], look: dict) -> tuple[str, Path]:
    try:
        body = json.dumps({"prompt": _workflow(_prompt(description, seed, look), seed, raw, _negative(look)), "client_id": client}).encode()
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
        drawn = [p for p in folder.glob("*.png") if p.stem not in BUILT_IN_IDS]
        for old in sorted(drawn, key=lambda p: p.stat().st_mtime)[:-KEEP]:
            old.unlink(missing_ok=True)
            old.with_suffix(".txt").unlink(missing_ok=True)
            old.with_suffix(".voice.json").unlink(missing_ok=True)   # the voice tied to that face (companion.py)
            old.with_suffix(".name").unlink(missing_ok=True)
        return name, path
    raise PortraitError("ComfyUI did not finish in time: it may be busy with other pictures. Try again.")


def candidate(folder: Path, name: str) -> Path:
    if not re.fullmatch(r"[0-9a-f]{12}", name) or not (folder / f"{name}.png").exists():
        raise PortraitError("That picture is no longer kept. Create a new one.")
    return folder / f"{name}.png"


def forget(folder: Path, name: str) -> None:
    """Deletes one kept portrait and its description. Her face in use is a copy elsewhere, so it is not touched."""
    if name in BUILT_IN_IDS:
        raise PortraitError("This is a built-in interviewer: it cannot be deleted.")
    png = candidate(folder, name)
    png.with_suffix(".txt").unlink(missing_ok=True)
    png.with_suffix(".name").unlink(missing_ok=True)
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
            "built_in": png.stem in BUILT_IN_IDS,
            "name": name_of(folder, png.stem),
        })
    return made


# ---- Names, export and import (user, 2026-12-13: "names for interview faces (modifiable, exportable) there should be an
# import button too"). A name is kept beside the picture (<id>.name; the default face's in default.name in the folder
# above). An exported face is one JSON file: the picture, its name, what was asked for and the voice tied to it.
EXPORT_KIND = "midsentence-face"
MAX_NAME = 60
MAX_PICTURE = 12 * 1024 * 1024


def _name_file(folder: Path, face: str) -> Path:
    return folder.parent / "default.name" if not face else folder / f"{face}.name"


def name_of(folder: Path, face: str) -> str:
    f = _name_file(folder, face)
    if f.exists():
        return f.read_text(encoding="utf-8").strip()
    return next((b["name"] for b in BUILT_IN if b["id"] == face), "Default" if not face else "")


def rename(folder: Path, face: str, name: str) -> None:
    if face and not (folder / f"{face}.png").exists():
        raise PortraitError("That picture is no longer kept.")
    name = " ".join(name.split())[:MAX_NAME]
    f = _name_file(folder, face)
    if name:
        f.write_text(name, encoding="utf-8")
    else:
        f.unlink(missing_ok=True)


def export(folder: Path, original: Path, face: str, voice: dict | None) -> dict:
    """One face as a JSON-ready dict: kind, name, description, voice (Fish id and title, or null), png (base64)."""
    import base64

    png = original if not face else candidate(folder, face)
    note = png.with_suffix(".txt") if face else None
    return {"kind": EXPORT_KIND, "version": 1, "name": name_of(folder, face),
            "description": note.read_text(encoding="utf-8") if note and note.exists() else "",
            "voice": voice, "png": base64.b64encode(png.read_bytes()).decode()}


def import_face(folder: Path, data: dict, choose: Callable[[Path, str, str], None]) -> str:
    """Adds an exported face to the history with its name, description and voice. Returns its new id."""
    import base64
    import binascii

    if not isinstance(data, dict) or data.get("kind") != EXPORT_KIND:
        raise PortraitError("That file is not an exported MidSentence face.")
    try:
        png = base64.b64decode(str(data.get("png", "")), validate=True)
    except (binascii.Error, ValueError) as e:
        raise PortraitError("The picture in that file is damaged.") from e
    if not png.startswith(b"\x89PNG\r\n\x1a\n") or len(png) > MAX_PICTURE:
        raise PortraitError("The picture in that file is not a PNG of a usable size.")
    folder.mkdir(parents=True, exist_ok=True)
    face = secrets.token_hex(6)
    (folder / f"{face}.png").write_bytes(png)
    if isinstance(data.get("description"), str) and data["description"].strip():
        (folder / f"{face}.txt").write_text(data["description"].strip()[:600], encoding="utf-8")
    if isinstance(data.get("name"), str):
        rename(folder, face, data["name"])
    v = data.get("voice")
    if isinstance(v, dict) and isinstance(v.get("id"), str) and re.fullmatch(r"[0-9a-f]{32}", v["id"]):
        choose(folder / f"{face}.voice.json", v["id"], str(v.get("title", ""))[:80])
    return face


def seed(folder: Path, original: Path, voice_of: Callable[[str], Path], choose: Callable[[Path, str, str], None]) -> None:
    """Puts the built-in interviewers in place where they are missing: the default face, the drawn ones in the history,
    and the voice tied to each (a voice chosen since is kept)."""
    from ..config import REPO_ROOT

    folder.mkdir(parents=True, exist_ok=True)
    for b in BUILT_IN:
        picture = REPO_ROOT / b["picture"]
        target = original if not b["id"] else folder / f"{b['id']}.png"
        if not target.exists() and picture.exists():
            shutil.copy2(picture, target)
            if b.get("description"):
                target.with_suffix(".txt").write_text(b["description"], encoding="utf-8")
        tied_voice = voice_of(b["id"])
        if not tied_voice.exists() and b.get("voice"):
            choose(tied_voice, b["voice"]["id"], b["voice"]["title"])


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
