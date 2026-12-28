"""The companion: what the interview page can use when it is open in a browser on this computer.

    uv run --project backend python -m midsentence.companion      # 127.0.0.1:8766 until Ctrl+C

It is `scripts/claude_bridge.py` (her replies from Claude Code) plus her animated face: her line is spoken with the
local Kokoro voice and drawn by the SoulX-FlashHead worker on this computer's GPU, and the page gets voice and frames
together. It listens on 127.0.0.1 only, there are no accounts, and only the pages listed in the bridge's ALLOWED may use it.

Phone access: it also starts the project's private tunnel (cloudflared, token in data/keys) and tells the site a random
token made for this run, so the site's administrator can use the same companion from a page open on another device.
A rented machine runs the same program (--rented) with a tunnel of its own: one of the owner's rent tunnels the site hands
out, else a throwaway one (pair_loop), so the two never collide.
`--no-tunnel` keeps everything on this computer.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import importlib.util
import io
import json
import logging
import os
import re
import secrets
import shutil
import signal
import subprocess
import threading
import time
import wave
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

import httpx
import uvicorn
from urllib.parse import urlsplit
from fastapi import FastAPI, HTTPException, Request, WebSocket, WebSocketDisconnect
from fastapi.responses import JSONResponse, Response
from pydantic import BaseModel, Field

from . import clipsetup, duplex_live, machine_purpose, splatmaker, splatsync, tied
from . import duplex as duplex_choice
from .avatar import portrait
from .avatar.neural import NeuralAvatar
from .config import REPO_ROOT, load_config
from .jobsearch import browser as job_browser
from .jobsearch import finder as job_finder
from .jobsearch import openmodel as job_open
from .jobsearch import sites as job_sites
from .jobsearch import updates as job_updates
from .jobsearch import profile_scan, runner as job_runner
from .practice import clonevoice, fishvoice, tts

log = logging.getLogger("midsentence.companion")

_spec = importlib.util.spec_from_file_location("claude_bridge", REPO_ROOT / "scripts" / "claude_bridge.py")
assert _spec and _spec.loader
bridge = importlib.util.module_from_spec(_spec)   # one copy of the Claude Code logic and of the list of allowed pages
_spec.loader.exec_module(bridge)

SENTENCE = re.compile(r"(?<=[.!?])\s+")


class Turn(BaseModel):
    role: str = Field(pattern="^(candidate|interviewer)$")
    text: str = Field(max_length=bridge.MAX_TURN_CHARS)


class Ask(BaseModel):
    instructions: str = Field(min_length=1, max_length=bridge.MAX_INSTRUCTIONS)
    history: list[Turn] = Field(default_factory=list, max_length=bridge.MAX_TURNS)
    model: str | None = Field(default=None, max_length=40)   # the page's choice; none = the one this companion was started with


class FaceWish(BaseModel):
    description: str = Field(min_length=3, max_length=600)
    # The draw form's choices (portrait.SHOTS, Plain background, Business suit, Natural light only).
    shot: str = Field(default="shoulders", pattern="^(close|shoulders|quarter)$")
    plain: bool = False
    suit: bool = False
    daylight: bool = False


class VoiceChoice(BaseModel):
    id: str = Field(max_length=64, pattern="^[0-9a-f]*$")   # empty: back to the built-in voice
    title: str = Field(default="", max_length=80)


class Speak(BaseModel):
    text: str = Field(min_length=1, max_length=1500)


class FaceChoice(BaseModel):
    id: str = Field(min_length=12, max_length=12)


class FaceName(BaseModel):
    id: str = Field("", pattern=r"^([0-9a-f]{12})?$")   # "" = the default face
    name: str = Field("", max_length=120)


class Describe(BaseModel):
    url: str = Field("", max_length=300)
    folder: str = Field("", max_length=500)
    model: str | None = None


class Say(BaseModel):
    """A line for the talking splat (splatmaker.py)."""
    text: str = Field(min_length=1, max_length=600)


class PurposeWish(BaseModel):
    """A rented machine's card (machine_purpose.py): interview or studio, and the face and live voice under interview."""
    purpose: str | None = Field(default=None, pattern="^(interview|studio)$")
    face: bool | None = None
    duplex: bool | None = None
    force: bool = False   # also when splat training is running (it is paused and resumes later)


class UpdateWish(BaseModel):
    force: bool = False


class Xfer(BaseModel):
    """A splat project between the PC and a rented machine through the site (splatsync.py, hosted/src/splatxfer.ts)."""
    id: str = Field(pattern="^[0-9a-f]{32}$")
    project: str = Field(pattern="^[a-z0-9_]{1,60}$")
    kind: str = Field(pattern="^(bundle|results)$")
    sha256: str = Field(default="", pattern="^([0-9a-f]{64})?$")


class Question(BaseModel):
    instructions: str = Field(min_length=1, max_length=bridge.MAX_ASK)
    prompt: str = Field(min_length=1, max_length=bridge.MAX_ASK)
    model: str | None = Field(default=None, max_length=40)
    image: str | None = Field(default=None, max_length=bridge.MAX_IMAGE)  # a screenshot, base64 (Assist)
    image_type: str = Field(default="image/jpeg", pattern="^image/(jpeg|png|webp)$")


NO_REPLIES = "This companion only gives the interviewer a voice and a face: the lines are written by the site's models."


def send_voice_sample(http: httpx.Client, kept: str, voice_file: Path | None, tried: set[str]) -> None:
    """The owner's PC gives the site the chosen voice's sample (user, 2026-12-13; permission given to clone it), so a
    rented machine's live voice and Kokoro copy that voice. Once per voice a run; nothing else of the voice is sent."""
    if voice_file is None:
        return
    v = fishvoice.chosen(voice_file)
    if not v:
        if kept:
            http.delete("/api/companion/voice-sample")
        return
    if v["id"] == kept or v["id"] in tried:
        return
    tried.add(v["id"])
    try:
        audio = httpx.get(clonevoice.sample_url(v["id"]), timeout=60, follow_redirects=True).raise_for_status().content
        r = http.put("/api/companion/voice-sample", json={"id": v["id"], "title": v.get("title", ""), "audio": base64.b64encode(audio).decode()})
        log.info("voice: the chosen voice's sample went to the site (%d kB, answer %d)", len(audio) // 1024, r.status_code)
    except Exception as e:  # noqa: BLE001 - no Fish key or no network: rented machines keep Emma
        log.warning("voice: the chosen voice's sample could not be sent (%s)", type(e).__name__)


def tunnel_loop(site: str, model: str, token: str, stop: threading.Event, tunnel_port: int, told: dict | None = None,
                voice_file: Path | None = None) -> None:
    """The owner's PC: keeps the site told that this companion is here, and the project's own tunnel up while the site
    accepts it. The two keys are files in data/keys and the site is told with the operator key. Rented machines never use
    this tunnel: each has one of its own (pair_loop).
    """
    keys = REPO_ROOT / "data" / "keys"
    exe = shutil.which("cloudflared")
    try:
        tunnel_token = (keys / "gpu_tunnel_token.txt").read_text().strip()
        operator = (keys / "hosted_runtime_key.txt").read_text().strip()
    except OSError:
        tunnel_token = operator = ""
    if not (exe and tunnel_token and operator):
        print("Phone access: off (needs cloudflared and the two key files in data/keys).", flush=True)
        return
    register = "/api/companion"
    logfile = REPO_ROOT / "data" / "logs" / "companion_tunnel.log"
    logfile.parent.mkdir(parents=True, exist_ok=True)
    pidfile = logfile.with_suffix(".pid")
    if os.name == "nt" and pidfile.exists():
        # A companion whose window was closed leaves its cloudflared behind, still holding the tunnel: stop that one
        # (only if that process id is still a cloudflared).
        subprocess.run(["taskkill", "/F", "/PID", pidfile.read_text().strip() or "0", "/FI", "IMAGENAME eq cloudflared.exe"],
                       capture_output=True, check=False)
        pidfile.unlink(missing_ok=True)
    proc: subprocess.Popen | None = None
    last = ""
    tried: set[str] = set()

    def note(text: str) -> None:
        nonlocal last
        if text != last:
            print(f"Phone access: {text}", flush=True)
            last = text

    def drop() -> None:
        nonlocal proc
        tied.stop(proc)
        proc = None
        pidfile.unlink(missing_ok=True)

    with httpx.Client(base_url=site, timeout=15, headers={"Authorization": f"Bearer {operator}", "User-Agent": "midsentence-companion"}) as http:
        try:
            while True:
                try:
                    r = http.put(register, json={"token": token, "model": model})
                    if r.status_code == 409:
                        drop()
                        note("off: the site refused this companion.")
                    elif r.is_success:
                        try:
                            said = r.json()
                        except ValueError:
                            said = {}
                        if told is not None:   # what the site allows this companion (the ceiling on the duplex model)
                            told.update(said)
                        send_voice_sample(http, str(said.get("voice_sample") or ""), voice_file, tried)
                        if proc is None or proc.poll() is not None:
                            # The token goes in the environment, not on the command line, and the log goes to a file
                            # (a pipe nobody reads stalls cloudflared on Windows).
                            # The tunnel's own routes are not relied on: it is pointed at the second door here, so a token whose tunnel
                            # has no ingress set in Cloudflare (every request answered 503 at the edge) still reaches this companion.
                            proc = tied.spawn([exe, "tunnel", "--no-autoupdate", "--logfile", str(logfile), "run", "--url", f"http://127.0.0.1:{tunnel_port}"],
                                                    env={**os.environ, "TUNNEL_TOKEN": tunnel_token},
                                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, stdin=subprocess.DEVNULL)
                            pidfile.write_text(str(proc.pid))
                        note(f"on. The administrator can use this companion from {site} on any device, signed in: no pairing code is needed (start with --pair to get one instead).")
                    else:
                        drop()
                        note(f"off, the site answered {r.status_code}.")
                except httpx.HTTPError as e:
                    note(f"the site could not be reached ({type(e).__name__}); trying again every minute.")
                if stop.wait(60):
                    break
        finally:
            drop()
            try:
                http.delete("/api/companion")
            except httpx.HTTPError:
                pass


FACE_IDLE_S = 600   # her face is unloaded after this long with no page connected to it (not on a rented machine)
PAIR_LETTERS = "ABCDEFGHJKMNPQRSTVWXYZ23456789"   # as hosted/src/pair.ts: no 0/O, 1/I/L, U


def socket_host() -> str:
    import socket

    return socket.gethostname() or "this computer"


def new_pair_code() -> str:
    return "".join(secrets.choice(PAIR_LETTERS) for _ in range(8))


def pair_loop(site: str, model: str, token: str, stop: threading.Event, tunnel_port: int, code: str,
              rented_key: str = "", told: dict | None = None, *, member_key: str = "",
              passthrough: bool = False) -> None:
    """A member's own companion, used from their phone (user, 2026-12-11): a throwaway Cloudflare tunnel of its own
    (`cloudflared tunnel --url`, no account) and a pairing code. The site is told the code, the tunnel's address and this
    run's token every minute (PUT /api/pair); whoever enters the code on the site is relayed here, nobody else.

    On a machine the site rented (`rented_key`, that rental's own key; user, 2026-12-12) there is no code: the tunnel is one
    of the owner's rent tunnels when the site has one free (/api/machine/tunnel), else a throwaway one; the site is told the
    address and token at /api/machine/companion, and lets any member connect to it, one at a time."""
    exe = shutil.which("cloudflared")
    if not exe:
        print("Phone access: off (install cloudflared to use this companion from a phone).", flush=True)
        return
    run = secrets.token_hex(16)
    member_headers = {"Authorization": f"Bearer {member_key}"} if member_key else {}
    member_route = "/api/companion/key/connect"
    logname = f"companion_{tunnel_port}.log" if member_key else "companion_pair.log"
    logfile = REPO_ROOT / "data" / "logs" / logname
    logfile.parent.mkdir(parents=True, exist_ok=True)
    proc: subprocess.Popen | None = None
    out = None
    last = ""

    def note(text: str) -> None:
        nonlocal last
        if text != last:
            print(f"Phone access: {text}", flush=True)
            last = text

    # On a rented machine the tunnel outlives the companion (user, 2026-12-13): a restart reuses it rather than asking
    # Cloudflare for a new one, which it refuses after a few in a short time (429), leaving the machine unreachable for
    # five minutes or more. Its process id is kept beside the log; the next run adopts it while it still serves our port.
    pidfile = logfile.with_suffix(".pid")
    adopted = 0
    named = ""   # "vpc:<n>" while the tunnel is one of the owner's (the site's /api/machine/tunnel), else a throwaway one

    def alive(pid: int) -> bool:
        try:
            os.kill(pid, 0)
            return f"127.0.0.1:{tunnel_port}" in Path(f"/proc/{pid}/cmdline").read_bytes().decode(errors="replace")
        except (OSError, ValueError):
            return False

    if rented_key and os.name == "posix":
        try:
            pid_text, _, kind = pidfile.read_text().strip().partition(" ")
            pid = int(pid_text)
            if alive(pid):
                adopted, named = pid, kind if kind.startswith("vpc:") else ""
                log.info("tunnel: reusing the one the last run started (pid %s)", pid)
        except (OSError, ValueError):
            pass

    def drop() -> None:
        nonlocal proc, out, adopted, named
        named = ""
        if adopted:
            try:
                os.kill(adopted, 15)
            except OSError:
                pass
            adopted = 0
        if proc is not None and rented_key and os.name == "posix":
            try:
                proc.terminate()
                proc.wait(10)
            except (OSError, subprocess.TimeoutExpired):
                proc.kill()
        else:
            tied.stop(proc)
        proc = None
        pidfile.unlink(missing_ok=True)
        if out:
            out.close()
            out = None

    def address() -> str:
        """Starts the tunnel if it is not up and reads its address from what it prints (to a file: a pipe nobody reads
        stalls cloudflared on Windows)."""
        nonlocal proc, out, named
        if adopted and not alive(adopted):
            drop()
        if not adopted and (proc is None or proc.poll() is not None):
            drop()
            out = logfile.open("w", encoding="utf-8", errors="replace")
            command = [exe, "tunnel", "--no-autoupdate", "--url", f"http://127.0.0.1:{tunnel_port}"]
            env = None
            if rented_key:
                # One of the owner's own tunnels when the site has one free (user, 2026-12-13: the throwaway ones were
                # refused for long stretches). The site reaches it privately; the token goes in the environment only.
                try:
                    r = httpx.get(f"{site}/api/machine/tunnel", timeout=15,
                                  headers={"Authorization": f"Bearer {rented_key}", "User-Agent": "midsentence-companion"})
                    given = r.json() if r.status_code == 200 else {}
                except (httpx.HTTPError, ValueError):
                    given = {}
                if given.get("token") and given.get("slot"):
                    named = f"vpc:{int(given['slot'])}"
                    command = [exe, "tunnel", "--no-autoupdate", "run", "--url", f"http://127.0.0.1:{tunnel_port}"]
                    env = {**os.environ, "TUNNEL_TOKEN": str(given["token"])}
            if rented_key and os.name == "posix":
                # Its own session, not tied to this process, so it lives on through a restart.
                proc = subprocess.Popen(command, stdout=out, stderr=out, stdin=subprocess.DEVNULL, start_new_session=True, env=env)
                pidfile.write_text(f"{proc.pid} {named or 'quick'}")
            else:
                proc = tied.spawn(command, stdout=out, stderr=out, stdin=subprocess.DEVNULL, env=env)
        for _ in range(40):
            said = logfile.read_text(encoding="utf-8", errors="replace")
            if named:
                if "Registered tunnel connection" in said:
                    return named
            elif found := re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", said):
                return found.group(0)
            if stop.wait(1) or (adopted and not alive(adopted)) or (proc is not None and proc.poll() is not None):
                break
        return ""

    with httpx.Client(base_url=site, timeout=15, headers={"User-Agent": "midsentence-companion"}) as http:
        try:
            while True:
                url = address()
                if not url:
                    # Cloudflare allows only a few new throwaway tunnels from one address in a short time: asking
                    # again at once makes it refuse for longer, so the next try waits five minutes.
                    drop()
                    note("off, Cloudflare did not give a tunnel (it limits how often one may be asked for); trying again in five minutes.")
                    if stop.wait(300):
                        break
                    continue
                else:
                    try:
                        if rented_key:
                            r = http.put("/api/machine/companion", json={"url": url, "token": token}, headers={"Authorization": f"Bearer {rented_key}"})
                            if r.is_success and told is not None:   # what the site allows this machine (the duplex size)
                                try:
                                    told.update(r.json())
                                except ValueError:
                                    pass
                            note("on. Members of the site can connect to this machine." if r.is_success else f"off, the site answered {r.status_code}.")
                        elif member_key:
                            r = http.put(member_route, headers=member_headers, json={
                                "url": url, "token": token, "model": model, "run": run, "passthrough": passthrough,
                            })
                            if r.status_code in (401, 409):
                                note(r.json().get("detail", "The companion key was refused."))
                                break
                            note("connected to your MidSentence account." if r.is_success else f"off, the site answered {r.status_code}.")
                        else:
                            r = http.put("/api/pair", json={"code": code, "url": url, "token": token, "model": model})
                            if r.is_success:
                                note(f"on. Pairing code: {code[:4]} {code[4:]}  (enter it under the key button on your phone; the key button on this computer shows it too)")
                            else:
                                note(f"off, the site answered {r.status_code}.")
                    except httpx.HTTPError as e:
                        note(f"the site could not be reached ({type(e).__name__}); trying again every minute.")
                if stop.wait(60):
                    break
        finally:
            if not (rented_key and os.name == "posix"):   # a rented machine's tunnel stays for the next run
                drop()
            elif out:
                out.close()
            try:
                if member_key:
                    http.request("DELETE", member_route, headers=member_headers, json={"run": run})
                elif not rented_key:
                    http.request("DELETE", "/api/pair", json={"code": code, "token": token})
            except httpx.HTTPError:
                pass


def _quietly(job, *args) -> None:
    """A warm-up that may fail without harm (the real call reports it)."""
    try:
        job(*args)
    except Exception:
        log.debug("warm-up failed", exc_info=True)


async def _pipe(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
    try:
        while data := await reader.read(65536):
            writer.write(data)
            await writer.drain()
    except (ConnectionError, OSError):
        pass
    finally:
        writer.close()


def create_app(model: str, port: int = 8766, tunnel_port: int | None = None, site: str = "", replies: str = "claude",
               rented: bool = False, stage_file: Path | None = None, duplex: str = "auto", pair: bool = False,
               text_only: bool = False, writer: str = "auto", passthrough: bool = False,
               member_key: str = "") -> FastAPI:
    """`replies`: who writes her lines here. "claude" = Claude Code signed in on this computer; "none" = nobody (the site
    writes them with its own models and this companion only gives her a voice and a face). `rented`: this is a machine the
    site rented: it reports through that rental's key, loads her face at once and writes its progress to `stage_file`."""
    # `text_only` (user, 2026-12-11): Claude Code, no face. It hears spoken answers with Whisper and speaks with Kokoro (a
    # clone of the chosen Fish voice), both on the processor (user, 2026-12-12), so the graphics card is never touched. /health then says "face": null, which the page already reads as "Claude Code connected".
    # `passthrough` (user, 2026-12-22): Claude Code and Codex only. No model runs on this computer, not on the processor
    # either: no hearing, voice, face, splats or Ollama. The site hears with its own Whisper and the page speaks.
    text_only = text_only or passthrough
    # `writer` (user, 2026-12-13, chosen by the installer when both are signed in): "claude" offers Claude Code only,
    # "codex" Codex only, "auto" whichever is there.
    claude = shutil.which("claude") if replies == "claude" and writer != "codex" else None
    told: dict[str, Any] = {}   # filled when the site answers a registration
    card_gb = duplex_choice.gpu_total_gb()
    cfg = load_config()
    token = secrets.token_urlsafe(32)   # for requests that come through the tunnel; made again at every start
    # Which tunnel: the project's own (the owner's PC, where its two key files are) or, on anybody else's computer or
    # with --pair, a throwaway one with a pairing code (pair_loop).
    keys = REPO_ROOT / "data" / "keys"
    pairing = not rented and (pair or not ((keys / "gpu_tunnel_token.txt").exists() and (keys / "hosted_runtime_key.txt").exists()))
    pair_code = new_pair_code() if pairing and tunnel_port is not None and not member_key else ""

    # Full-duplex voice (duplex_live.py): only on a rented machine, the size chosen once the site has said its ceiling.
    live = duplex_live.DuplexRunner(REPO_ROOT / "remote" / "duplex.sh", "none", card_gb)
    if rented:
        live.adopt()   # remote/companion.sh started it at the beginning, beside the face's set-up

    # What a rented machine's card is for (user, 2026-12-13): interview (face, live voice) or studio (splat training).
    purpose = machine_purpose.Purpose(os.environ.get("MS_PURPOSE", "interview")) if rented else None

    def studio_allowed() -> str | None:
        if purpose is None:
            return None
        if purpose.state["purpose"] != "studio":
            return "This rented GPU is used for interviews. Switch it to Studio (its details in the header) to train splats there."
        if not purpose.splat_ready():
            s = purpose.setup_state()
            return f"Splat training is being set up on the rented GPU: {s.get('detail') or s['state']}."
        return None

    # Splat training (splatmaker.py): Splat Studio, relayed. On the PC where avatar.splat_studio names it; on a rented
    # machine where remote/splat_setup.sh unpacks it (user, 2026-12-13), only while the machine is used for it. There it
    # makes no clips (they are made on the PC) and finds its tools under /root/splat_poc.
    tools = machine_purpose.SPLAT_ROOT / "cache" / "tools" / "bin"
    studio = splatmaker.Studio(lambda: cfg.avatar.splat_studio, lambda: cfg.avatar.splat_python,
                               env={"SPLAT_POC": str(machine_purpose.SPLAT_ROOT), "SPLAT_NO_CLIPS": "1", "SPLAT_NO_PICTURES": "1",
                                    "PATH": f"{tools}{os.pathsep}{os.environ.get('PATH', '')}"} if rented else None,
                               allowed=studio_allowed)
    mouth = splatmaker.Mouth(cfg.paths.resolve(cfg.avatar.wav2arkit_dir))
    # Clips on a rented Studio machine (clipsetup.py; user, 2026-12-14): off until the page switches them on; then ComfyUI
    # and MiniMax H3 are set up once and Splat Studio is restarted to make clips (at a moment it is not working).
    clips = clipsetup.Clips() if rented else None
    clips_script = REPO_ROOT / "remote" / "clips_setup.sh"

    def sync_clips() -> None:
        """Splat Studio's clip switch follows whether clips can be made here; it is restarted only while idle."""
        if clips is None or studio.env is None:
            return
        want = "0" if clips.making() and purpose is not None and purpose.state["purpose"] == "studio" else "1"
        if studio.env.get("SPLAT_NO_CLIPS") == want or studio.state.get("busy"):
            return
        studio.env["SPLAT_NO_CLIPS"] = want
        studio.close()   # started again, with the new switch, at the page's next request
        log.info("clips: Splat Studio %s clips now", "makes" if want == "0" else "makes no")

    def clips_loop(done: threading.Event) -> None:
        while not done.wait(10):
            try:
                sync_clips()
            except Exception:  # the next turn tries again
                log.exception("clips: sync")

    def kokoro(text: str, voice: Any = None) -> tuple[bytes, int]:
        """Kokoro on this machine; `voice` a cloned pack (clonevoice.py) or None for the built-in voice."""
        p = cfg.practice
        return tts.synthesise(text, cfg.paths.resolve(p.tts_dir), p.tts_voice if voice is None else voice, p.tts_speed)

    codex = bridge.find_codex() if replies == "claude" and writer != "claude" else None
    codex_ok = bridge.codex_ready(codex)
    names = bridge.model_names(codex_ok) if claude else ([bridge.CODEX, *(f"{bridge.CODEX}:{m}" for m in bridge.codex_models())] if codex_ok else [])
    if not claude and codex_ok:
        model = model if bridge.is_codex(model) else bridge.CODEX
    if codex_ok and model != bridge.CODEX and bridge.is_codex(model) and model not in names:
        names.append(model)
    if member_key and not (claude or codex_ok):
        raise SystemExit("The selected writer is unavailable. Sign in to the writer and run the helper again.")
    writes = bool(claude) or codex_ok

    def pick(wanted: str | None) -> tuple[str, str]:
        """(the name the page uses, what the command line is given). An unknown name is refused."""
        chosen = model if member_key and (not wanted or wanted == bridge.CODEX) else wanted or model
        if chosen not in names and chosen != model:
            raise HTTPException(422, detail="That model is not offered by this companion.")
        return chosen, bridge.MODELS.get(chosen, chosen)

    def may_use(headers: Any) -> bool:
        if not member_key and headers.get("origin") in bridge.ALLOWED:
            return True
        return tunnel_port is not None and secrets.compare_digest(headers.get("authorization", "").encode(), f"Bearer {token}".encode())

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        app.state.neural = NeuralAvatar(lambda: cfg)
        app.state.neural.start()
        if rented:
            # Her voice for set lines is loaded now, not on the first question (1.8 s the first time, 0.4 s after).
            threading.Thread(target=lambda: _quietly(kokoro, "Hello."), daemon=True).start()
            # The chosen voice's sample, when the owner's PC sent one (user, 2026-12-13): the live voice copies it and
            # Kokoro gets a clone of it. Without one she speaks as Emma.
            threading.Thread(target=fetch_voice_sample, daemon=True).start()
            # The face chosen in the Interviewer tab, followed (user, 2026-12-13: the Indian interviewer was chosen and
            # the machine kept the face it started with): checked every minute, the face reloaded when it changes.
            threading.Thread(target=follow_face, daemon=True).start()
        stop, door = threading.Event(), None
        member_thread = None
        if tunnel_port is not None:
            async def through(reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
                # The tunnel's end on this computer: the same server, asked through a second door.
                try:
                    r2, w2 = await asyncio.open_connection("127.0.0.1", port)
                except OSError:
                    return writer.close()
                await asyncio.gather(_pipe(reader, w2), _pipe(r2, writer))
            try:
                door = await asyncio.start_server(through, "127.0.0.1", tunnel_port)
                if rented:
                    # A tunnel of its own (one of the owner's rent tunnels, else a throwaway one), told to the site with
                    # this rental's key (MS_REPORT_KEY, from the site's start-up script). The PC's tunnel keys are never
                    # on a rented machine.
                    threading.Thread(target=pair_loop, args=(site, "", token, stop, tunnel_port, "", os.environ.get("MS_REPORT_KEY", ""), told), daemon=True).start()
                elif member_key:
                    member_thread = threading.Thread(target=pair_loop, args=(site, model, token, stop, tunnel_port, ""),
                                                     kwargs={"member_key": member_key, "passthrough": passthrough}, daemon=True)
                    member_thread.start()
                elif pairing:
                    threading.Thread(target=pair_loop, args=(site, model if claude else "", token, stop, tunnel_port, pair_code), daemon=True).start()
                else:
                    threading.Thread(target=tunnel_loop, args=(site, model if claude else "", token, stop, tunnel_port, told, voice_file), daemon=True).start()
            except OSError:
                print(f"Phone access: off, port {tunnel_port} on this computer is taken.", flush=True)
        app.state.pages, app.state.page_left = 0, time.monotonic()
        if studio is not None and not passthrough and (rented or studio.script is not None):
            def free_for_training() -> list[str]:
                # Asked for on the page ("Free the card for training"): the companion's own models make room. ComfyUI
                # is asked by Splat Studio to unload (never closed); nothing else on the computer is touched.
                gone = []
                if app.state.neural.worker_running:
                    app.state.neural.stop_worker()
                    gone.append("the moving face")
                from .practice.transcribe import release
                if release():
                    gone.append("hearing")
                return gone
            threading.Thread(target=studio.watch, args=(stop, free_for_training), daemon=True).start()
        if clips is not None:
            threading.Thread(target=clips_loop, args=(stop,), daemon=True).start()
        idle = None
        if not rented:
            # A page that reloads keeps her loaded and comes straight back; one that never comes back (a closed tab) must
            # not hold the graphics memory for ever: with no page on her face for ten minutes she is unloaded.
            async def unload_when_left() -> None:
                while True:
                    await asyncio.sleep(30)
                    n = app.state.neural
                    if n.worker_running and app.state.pages == 0 and time.monotonic() - app.state.page_left > FACE_IDLE_S:
                        log.info("face: no page has used her for %d minutes, unloading", FACE_IDLE_S // 60)
                        await asyncio.to_thread(n.stop_worker)
            idle = asyncio.create_task(unload_when_left())
        watch = None
        if rented:
            # Nobody presses Connect on a rented machine before it counts as ready: her face is loaded now, and the
            # set-up script (remote/companion.sh) reads the stage from this file.
            async def report() -> None:
                said = ""
                began = time.monotonic()
                while True:
                    # What the card is for, as the site keeps it (every registration answer carries it): followed when it
                    # differs, so a restarted or updated machine comes back to what was chosen on the page.
                    wish = told.get("purpose")
                    if isinstance(wish, dict) and machine_purpose.clean(wish) != purpose.state:
                        try:
                            await asyncio.to_thread(apply_purpose, wish, True)
                        except Exception as e:  # noqa: BLE001 - tried again at the next round
                            log.warning("purpose: could not follow the site (%s)", e)
                    # The duplex model's size: the largest the card holds beside her face, up to the site's ceiling
                    # (sent back on the first registration; after a minute without it, the companion's own choice).
                    if purpose.wants_duplex and not live.started and ("max_duplex" in told or time.monotonic() - began > 60):
                        size = duplex_choice.choose(duplex, card_gb, told.get("max_duplex"), tight=True)["chosen"]
                        if size != "none" and shutil.which("bash"):
                            live.size = size
                            await asyncio.to_thread(live.start)
                    s = app.state.neural.status()
                    if s["connected"] or (purpose.wants_duplex and not purpose.wants_face):
                        live.face_ready()   # the live voice may load now (after the face, or at once with the face off)
                    # Ready once the face is there; with the face off, or for splat training, at once.
                    if purpose.wants_face:
                        now = "ready" if s["connected"] else f"failed: {s['error']}"[:60] if s["error"] else "loading the face"
                    else:
                        now = "ready"
                    # Splat training counts as use: hosted_agent.sh sends this, and the site's idle rule leaves the machine on.
                    busy = studio.state.get("busy") if studio is not None and purpose.state["purpose"] == "studio" else None
                    marker = machine_purpose.machine_dir() / "busy"
                    try:
                        if busy:
                            marker.write_text(f"splat training: {busy[0]} ({busy[1]})")
                        else:
                            marker.unlink(missing_ok=True)
                    except (OSError, IndexError, TypeError):
                        pass
                    if stage_file and now != said:
                        stage_file.write_text(now)
                        said = now
                    await asyncio.sleep(3)
            try:
                if purpose.wants_face:
                    app.state.neural.start_worker()
            except FileNotFoundError as e:
                log.error("face: %s", e)
                if stage_file:
                    stage_file.write_text("failed: the face is not installed")
            else:
                if purpose.state["purpose"] == "studio":
                    purpose.prepare_splat(REPO_ROOT / "remote" / "splat_setup.sh")
                    if clips is not None and clips.on:
                        clips.prepare(clips_script)
                watch = asyncio.create_task(report())
        yield
        if watch:
            watch.cancel()
        live.close()
        if idle:
            idle.cancel()
        stop.set()
        if door:
            door.close()
        if member_thread:
            await asyncio.to_thread(member_thread.join, 5)
        elif door:
            await asyncio.sleep(0.5)   # time for the thread to tell the site and stop cloudflared
        await app.state.neural.close()   # also stops the face worker if this process started it
        await asyncio.to_thread(portrait.close, True)   # only a ComfyUI this process started
        if studio is not None:
            await asyncio.to_thread(studio.close)   # only a Splat Studio this process started
        if clips is not None:
            await asyncio.to_thread(clips.close)   # the ComfyUI this process started for clips
        proc = bridge.warm["proc"]
        if proc and proc.poll() is None:
            proc.kill()

    app = FastAPI(title="MidSentence companion", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
    app.state.duplex = live   # for tests: which model, and the folder its script reports in
    app.state.studio = studio   # for tests: Splat Studio's state

    @app.middleware("http")
    async def only_our_pages(request: Request, call_next):
        if request.url.path == profile_scan.PATH and port == 8766:
            return await profile_scan.connect(request)
        # A page from any other site could otherwise spend the owner's Claude allowance or start the GPU: no listed Origin, no answer.
        # The site itself comes through the tunnel with this run's token instead of an Origin.
        origin = request.headers.get("origin")
        if not may_use(request.headers):
            return JSONResponse({"detail": "This page may not use the companion."}, status_code=403)
        # Only what needs the graphics card is refused: the faces already drawn can still be looked at, chosen and deleted.
        # Hearing stays (user, 2026-12-12: without it a spoken answer needs the site's daily allowance): on the processor.
        # The voice is chosen here too (user, 2026-12-13): Fish's library needs only this computer's Fish key, and the
        # chosen voice reaches rented machines through the site (send_voice_sample).
        if passthrough and request.url.path.startswith(("/transcribe", "/speak", "/face/start", "/face/create", "/splat/")):
            return JSONResponse({"detail": "This companion runs no models (started with --passthrough)."}, status_code=409)
        if text_only and request.url.path.startswith(("/face/start", "/face/create")):
            return JSONResponse({"detail": "This companion has no face (started with --text)."}, status_code=409)
        response = Response(status_code=204) if request.method == "OPTIONS" else await call_next(request)
        if origin and origin in bridge.ALLOWED:
            response.headers.update({
                "Access-Control-Allow-Origin": origin, "Vary": "Origin", "Access-Control-Allow-Headers": "Content-Type",
                "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Private-Network": "true"})
        return response

    def face_state() -> dict[str, Any]:
        s = app.state.neural.status()
        return {"connected": s["connected"], "starting": s["worker_running"] and not s["connected"],
                "starting_for_s": s["starting_for_s"], "error": s["error"]}

    @app.get("/health")
    def health(request: Request) -> dict[str, Any]:
        # "where" and "replies" let the site say what this companion is: a PC with Claude Code, or a rented machine that
        # only speaks and moves her face while the site writes her lines.
        engines = bridge.engines(model, codex_ok) if writes else None
        if engines is not None and not claude:
            engines["claude_code"] = None
        if engines is not None and member_key and codex_ok:
            engines["codex"]["default"] = model
            if not any(item["id"] == model for item in engines["codex"]["models"]):
                engines["codex"]["models"].insert(0, {"id": model, "label": "OpenAI Sol"})
        return {"ok": True, "model": model if writes else None, "models": names if writes else [],
                "engines": engines, "codex_job_search": codex_ok, "interview_research": 3 if writes else 0, "company_discovery": writes, "shared_profile_scan": writes and port == 8766 and not rented,
                # None also on a rented machine whose face is off or which trains splats: the site takes the face elsewhere.
                "face": None if text_only or (purpose is not None and not purpose.wants_face) else face_state(),
                "drawing_faces": portrait.drawing(),   # the page says the drawing, not another program, holds the card
                "where": "vast" if rented else "pc", "replies": "claude" if writes else "site",
                # Which full-duplex voice model this companion runs (duplex.py) and how far it has got (duplex_live.py).
                "duplex": {**duplex_choice.choose(duplex, card_gb, told.get("max_duplex"), tight=rented), **live.status()},
                # The voice /speak uses (the page asks it when no face is loaded): its name, and whether it is a clone.
                "voice": None if passthrough else spoken_voice()[1],
                # Splat training (user, 2026-12-13): whether this companion can train, on which card, and what it is doing.
                "splat": splat_health(),
                # A rented machine: what its card is for, what is loaded and the card's memory (user, 2026-12-13).
                **({"purpose": purpose_status()} if purpose is not None else {}),
                # The pairing code, only for a page open on this computer (never through the tunnel): it is what lets
                # another device use this companion.
                **({"pair_code": pair_code} if pair_code and request.headers.get("origin") in bridge.ALLOWED else {})}

    @app.post("/warm")
    async def warm(body: Ask) -> dict[str, bool]:
        chosen, run = pick(body.model)
        if claude and not bridge.is_codex(chosen):
            asyncio.get_running_loop().run_in_executor(None, bridge.make_ready, claude, run, body.instructions)
        return {"ok": True}

    @app.post("/reply")
    async def reply(body: Ask) -> dict[str, str]:
        if not writes:
            raise HTTPException(409 if replies != "claude" else 502, detail=NO_REPLIES if replies != "claude" else "Neither Claude Code nor a signed-in Codex was found on this computer.")
        try:
            chosen, run = pick(body.model)
            history = [t.model_dump() for t in body.history]
            if not claude and not bridge.is_codex(chosen):
                raise HTTPException(422, detail="That model is not offered by this companion.")
            if bridge.is_codex(chosen) and codex:
                return {"reply": await asyncio.to_thread(bridge.codex_answer, codex, body.instructions + bridge.RULE, bridge.conversation(history), chosen)}
            return {"reply": await asyncio.to_thread(bridge.next_line, claude, run, body.instructions, history)}
        except RuntimeError as e:
            raise HTTPException(502, detail=f"The model on the PC could not answer: {e}") from e

    @app.post("/transcribe")
    async def hear(request: Request) -> dict[str, Any]:
        """Speech to timed words with faster-whisper on this machine (loaded on the first call, kept after). The body is
        the recording itself. Nothing is stored and nothing of the answer is logged."""
        audio = await request.body()
        if not 2000 <= len(audio) <= 25_000_000:
            raise HTTPException(422, detail="That recording is empty or too long.")
        from .practice.transcribe import transcribe
        try:
            # --text hears on the processor only (user, 2026-12-12: the card's copy took about 6 GB beside ComfyUI).
            # Otherwise on the graphics card (about 2 GB); when the card is full (ComfyUI, her face), once more on the
            # processor rather than failing.
            # A rented 24 GB card that holds the live voice in its tight setting has no room left for hearing either.
            if text_only or (rented and duplex_choice.choose(duplex, card_gb, told.get("max_duplex"), tight=True)["tight"]):
                text, words = await asyncio.to_thread(transcribe, audio, model=cfg.practice.transcribe_model, device="cpu")
                return {"text": text, "words": [{"text": w.text, "start": w.start, "end": w.end} for w in words]}
            try:
                text, words = await asyncio.to_thread(transcribe, audio, model=cfg.practice.transcribe_model, device=cfg.practice.transcribe_device)
            except Exception as e:  # most often the card ran out of memory
                if cfg.practice.transcribe_device == "cpu":
                    raise
                log.warning("transcription on the card failed (%s); trying the processor", type(e).__name__)
                text, words = await asyncio.to_thread(transcribe, audio, model=cfg.practice.transcribe_model, device="cpu")
        except Exception as e:  # any decoding or model failure: the site falls back to its own model
            raise HTTPException(502, detail=f"Could not transcribe here: {type(e).__name__}") from e
        return {"text": text, "words": [{"text": w.text, "start": w.start, "end": w.end} for w in words]}

    @app.post("/ask")
    async def ask(body: Question) -> dict[str, str]:
        """Hints during the interview and the review after it: the site's instructions and request, as they are."""
        if not writes:
            raise HTTPException(409 if replies != "claude" else 502, detail=NO_REPLIES if replies != "claude" else "Neither Claude Code nor a signed-in Codex was found on this computer.")
        try:
            chosen, run = pick(body.model)
            if not claude and not bridge.is_codex(chosen):
                raise HTTPException(422, detail="That model is not offered by this companion.")
            if body.image and bridge.is_codex(chosen):
                raise HTTPException(422, detail="Codex cannot look at a picture here.")
            if bridge.is_codex(chosen) and codex:
                return {"reply": await asyncio.to_thread(bridge.codex_answer, codex, body.instructions, body.prompt, chosen)}
            picture = (body.image_type, body.image) if body.image else None
            return {"reply": await asyncio.to_thread(bridge.answer_once, claude, run, body.instructions, body.prompt, picture)}
        except RuntimeError as e:
            raise HTTPException(502, detail=f"The model on the PC could not answer: {e}") from e

    # A project described from its code (user, 2026-12-12): a GitHub address is cloned (shallow, with this computer's own
    # git sign-in) into data/describe/<id> and removed afterwards, or a folder on this computer is read where it is.
    # Claude Code gets read-only tools there. It takes minutes, so it is a job the page asks about.
    describing: dict[str, dict[str, Any]] = {}

    @app.post("/describe")
    async def describe(body: Describe) -> dict[str, Any]:
        if not claude:
            raise HTTPException(409, detail=NO_REPLIES if replies != "claude" else "Claude Code (the `claude` command) was not found on this computer.")
        _, run = pick(body.model)
        url, folder = body.url.strip(), body.folder.strip()
        if folder:
            if not Path(folder).is_absolute() or not Path(folder).is_dir():
                raise HTTPException(422, detail="That folder does not exist on the companion's computer (give the full path).")
        elif not re.fullmatch(r"https://(github\.com|gitlab\.com|bitbucket\.org)/[\w.-]+/[\w.-]+(\.git)?/?", url):
            raise HTTPException(422, detail="Give a GitHub, GitLab or Bitbucket address, or a folder on the companion's computer.")
        if sum(1 for j in describing.values() if j["status"] == "running") >= 1:
            raise HTTPException(409, detail="A project is already being described. Wait for it to finish.")
        job_id = secrets.token_hex(8)
        job: dict[str, Any] = {"status": "running", "step": "Starting...", "text": "", "error": "", "started": time.time()}
        describing[job_id] = job
        for old in [k for k, j in describing.items() if j["status"] != "running" and time.time() - j["started"] > 3600]:
            describing.pop(old, None)

        def work() -> None:
            place = REPO_ROOT / "data" / "describe" / job_id
            try:
                where = folder
                if not folder:
                    git = shutil.which("git")
                    if not git:
                        raise RuntimeError("git was not found on the companion's computer")
                    job["step"] = "Copying the code from " + url.split("://", 1)[1]
                    place.parent.mkdir(parents=True, exist_ok=True)
                    done = subprocess.run([git, "clone", "--depth", "1", "--quiet", url, str(place)], capture_output=True, text=True, timeout=300)
                    if done.returncode != 0:
                        raise RuntimeError("the code could not be copied (private? this computer's git needs access to it)")
                    where = str(place)
                job["step"] = "Claude Code is reading the code and writing the description"
                job["text"] = bridge.describe_codebase(claude, run, where)
                job["status"] = "done"
            except Exception as e:  # noqa: BLE001 - reported to the page, which shows it
                job["status"], job["error"] = "failed", str(e)[:200]
            finally:
                job["step"] = ""
                if place.exists():
                    shutil.rmtree(place, ignore_errors=True)  # our own copy only

        threading.Thread(target=work, daemon=True).start()
        return {"id": job_id, **{k: v for k, v in job.items() if k != "started"}}

    @app.get("/describe/{job_id}")
    def describe_state(job_id: str) -> dict[str, Any]:
        job = describing.get(job_id)
        if not job:
            raise HTTPException(404, detail="That description is not known here (the companion may have restarted).")
        return {"id": job_id, "seconds": int(time.time() - job["started"]), **{k: v for k, v in job.items() if k != "started"}}

    # Job search (user, 2026-12-15; jobsearch/): the member's page sends what to look for, their resume and their companies;
    # code reads the feeds, boards and careers sites in a MidSentence Chrome profile, and this computer's Claude Code (or
    # Codex) only scores the shortlist and learns a careers site once. Results go back to the page, which stores them.
    scans = job_runner.Scans()
    finds = job_runner.Scans(work=job_finder.run, last=job_runner.REPO_ROOT / "data" / "jobsearch" / "last_find.json")

    def job_ask(wanted: str) -> Any:
        if not writes:
            return None
        chosen, run = pick(wanted or None)
        if bridge.is_codex(chosen) and codex:
            return lambda ins, prompt: bridge.codex_answer(codex, ins, prompt, chosen)
        if not claude:
            return None
        by_claude = lambda ins, prompt: bridge.answer_once(claude, run, ins, prompt)  # noqa: E731
        by_claude.take_usage = bridge.take_usage  # type: ignore[attr-defined]  # exact tokens and cost for the scan's meter
        return by_claude

    @app.get("/jobsearch/profiles")
    def job_profiles() -> dict[str, Any]:
        return {"scan_queue": True, "profiles": job_browser.profiles(), "missing": job_browser.available(), "chrome_profiles": job_browser.chrome_profiles(),
                "open_models": [] if passthrough else job_open.models()}

    @app.post("/jobsearch/profiles")
    async def job_profile_add(request: Request) -> dict[str, Any]:
        body = await request.json()
        try:
            return {"profiles": job_browser.create(str(body.get("name", "")).strip()), "missing": job_browser.available()}
        except ValueError as e:
            raise HTTPException(422, detail=str(e)) from e

    @app.post("/jobsearch/posting")
    async def job_posting(request: Request) -> dict[str, Any]:
        """A posting's words read again in a hidden browser, by code only; the site sends the address kept with the role."""
        body = await request.json()
        url, profile = str(body.get("url", "")).strip(), str(body.get("profile", "")).strip()
        if not re.match(r"https?://", url, re.I):
            raise HTTPException(422, detail="A posting's address is needed.")
        host = (urlsplit(url).hostname or "").lower()
        board = any(host == h or host.endswith("." + h) for h in ("seek.com.au", "seek.com", "linkedin.com", "glassdoor.com.au", "glassdoor.com"))

        def in_chrome() -> str:
            """A board's posting through the member's own signed-in Chrome and the MidSentence Jobs extension, as a scan
            reads it (user, 2026-12-19: SEEK blocks a hidden browser, "it shouldnt be blocked because we use my chrome")."""
            if profile not in {str(p.get("dir")) for p in job_browser.chrome_profiles()}:
                return ""
            session = profile_scan.Session(profile, None)
            try:
                return str((session.read(url, detail=True) or {}).get("description") or "")
            except Exception as e:  # noqa: BLE001
                log.warning("reading a posting in Chrome failed: %s", type(e).__name__)
                return ""
            finally:
                session.close()

        text = ""
        if not (board and "seek." in host):   # SEEK refuses a hidden browser outright: straight to the member's Chrome
            text = await asyncio.to_thread(job_sites.read_posting, url)
        how = "browser"
        if board and profile and len(text) < 200:
            text, how = await asyncio.to_thread(in_chrome), "chrome"
        return {"description": text, "how": how}

    @app.post("/jobsearch/signin")
    async def job_sign_in(request: Request) -> dict[str, Any]:
        """Opens the profile in a visible Chrome window on this computer for the member to sign in; it stays until closed."""
        name = str((await request.json()).get("name", "")).strip()
        try:
            job_browser.create(name)
        except ValueError as e:
            raise HTTPException(422, detail=str(e)) from e
        if (why := job_browser.available()) is not None:
            raise HTTPException(409, detail=why)
        lock = job_browser.lock(name)
        if not lock.acquire(blocking=False):
            raise HTTPException(409, detail="That Chrome profile is already open (a sign-in window or a scan).")

        def work() -> None:
            try:
                job_browser.sign_in(name)
            except Exception as e:  # noqa: BLE001
                log.warning("sign-in window for %s ended: %s", name, type(e).__name__)
            finally:
                lock.release()

        threading.Thread(target=work, daemon=True).start()
        return {"ok": True, "detail": f"A Chrome window opened on {socket_host()} with LinkedIn, SEEK and Google. Sign in, then close it."}

    @app.post("/jobsearch/scan")
    async def job_scan(request: Request) -> dict[str, Any]:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(422, detail="Send the scan settings as an object.")
        try:
            # Search settings' model override: an open-weight model in this computer's Ollama scores and learns recipes
            if (open_name := job_open.name_of(body.get("scan_model"))):
                if passthrough:
                    raise HTTPException(409, detail="This companion runs no models (started with --passthrough). Choose the companion's writer as the model for scanning in Search settings.")
                if open_name not in job_open.models():
                    raise HTTPException(409, detail=f"Ollama is not running here, or it does not have {open_name}. Start Ollama, or choose another model in Search settings.")
                # "model" stays the companion's own writer: reading a signed-in Chrome still goes through Claude Code
                body["model"], _ = pick(str(body.get("model") or "") or None)
                body["open_model"] = open_name
                by_open = lambda ins, prompt: job_open.answer(open_name, ins, prompt)  # noqa: E731
                by_open.take_usage = job_open.take_usage  # type: ignore[attr-defined]
                return scans.start(body, by_open)
            body.pop("open_model", None)
            chosen, _ = pick(str(body.get("model") or "") or None)
            if bridge.is_codex(chosen) and not codex_ok:
                raise HTTPException(409, detail="Codex is unavailable. Sign in to Codex and restart the companion.")
            body["model"] = chosen
            return scans.start(body, job_ask(chosen))
        except RuntimeError as e:
            raise HTTPException(409, detail=str(e)) from e

    # With "since" it is a check for what is new (updates.py), else the whole research; one of either at a time
    reports = job_runner.Scans(work=lambda payload, *rest: (job_updates.check if payload.get("since") else job_finder.interview)(payload, *rest), persist=False)

    @app.post("/jobsearch/research")
    async def interview_research(request: Request) -> dict[str, Any]:
        body = await request.json()
        if not isinstance(body, dict) or not all(isinstance(body.get(k), str) and 0 < len(body[k]) <= 500 for k in ("company", "title", "model")):
            raise HTTPException(422, detail="Choose a company, job title and model.")
        if body.get("since") and not re.fullmatch(r"20\d\d-(0[1-9]|1[0-2])-(0[1-9]|[12]\d)", str(body["since"])):
            raise HTTPException(422, detail="Send the date of the last research as YYYY-MM-DD.")
        chosen, _ = pick(body["model"])
        use_codex = bridge.is_codex(chosen)
        if not writes or not (codex_ok if use_codex else claude):
            raise HTTPException(409, detail="The selected model is unavailable.")
        try:
            if use_codex:
                return reports.start(body, lambda ins, prompt: bridge.codex_answer(codex, ins, prompt, chosen, search=True))
            return reports.start(body, None)
        except RuntimeError as e:
            raise HTTPException(409, detail=str(e)) from e

    @app.get("/jobsearch/research/{job_id}")
    def research_state(job_id: str) -> dict[str, Any]:
        try:
            return reports.state(job_id)
        except KeyError as e:
            raise HTTPException(404, detail="That research is no longer available.") from e

    @app.post("/jobsearch/find")
    async def job_find(request: Request) -> dict[str, Any]:
        body = await request.json()
        if not isinstance(body, dict):
            raise HTTPException(422, detail="Send the companies to look up as an object.")
        try:
            chosen, _ = pick(str(body.get("model") or "") or None)
            body["model"] = chosen
            if bridge.is_codex(chosen):
                if not codex_ok:
                    raise HTTPException(409, detail="Codex is unavailable on this companion.")
                return finds.start(body, lambda ins, prompt: bridge.codex_answer(codex, ins, prompt, chosen, search=True))
            return finds.start(body, None)
        except RuntimeError as e:
            raise HTTPException(409, detail=str(e).replace("scan", "lookup")) from e

    @app.get("/jobsearch/find/latest")
    def job_find_latest() -> dict[str, Any]:
        return {"find": finds.latest()}

    @app.post("/jobsearch/find/{job_id}/stop")
    def job_find_stop(job_id: str) -> dict[str, Any]:
        try:
            return finds.stop(job_id)
        except KeyError as e:
            raise HTTPException(404, detail="That lookup is not known here.") from e

    @app.get("/jobsearch/find/{job_id}")
    def job_find_state(job_id: str) -> dict[str, Any]:
        try:
            return finds.state(job_id)
        except KeyError as e:
            raise HTTPException(404, detail="That lookup is not known here (the companion may have restarted).") from e

    @app.get("/jobsearch/scan/latest")
    def job_scan_latest() -> dict[str, Any]:
        return {"scan": scans.latest()}

    @app.post("/jobsearch/scan/{job_id}/stop")
    def job_scan_stop(job_id: str) -> dict[str, Any]:
        try:
            return scans.stop(job_id)
        except KeyError as e:
            raise HTTPException(404, detail="That scan is not known here.") from e

    @app.get("/jobsearch/scan/{job_id}")
    def job_scan_state(job_id: str) -> dict[str, Any]:
        try:
            return scans.state(job_id)
        except KeyError as e:
            raise HTTPException(404, detail="That scan is not known here (the companion may have restarted).") from e

    def make_room() -> dict[str, Any]:
        """Before an interview or a practice question (user, 2026-12-13: "when an interview starts it must evict unused
        models so it works in full"): what holds the graphics card and is not part of the interview lets go. An idle
        ComfyUI unloads its models (one the companion started is closed); Ollama unloads what it holds (it loads again on
        its next request); splat training is paused (resumed from Generate (Splat)). Nothing is closed that the person
        started, and a ComfyUI still drawing is left alone and named."""
        freed: list[str] = []
        still: list[str] = []
        if rented or passthrough:   # passthrough: nothing here needs the card, so nothing has to leave it
            return {"freed": freed, "still": still}
        try:
            q = json.loads(portrait._get("/queue"))
            drawing = bool(q.get("queue_running") or q.get("queue_pending"))
        except (OSError, ValueError):
            drawing = None  # not running
        if drawing:
            still.append("ComfyUI (still drawing)")
        elif drawing is False and portrait.release():
            freed.append("ComfyUI's models")
        ollama = os.environ.get("OLLAMA_HOST", "127.0.0.1:11434")
        ollama = ollama if ollama.startswith("http") else f"http://{ollama}"
        try:
            for m in httpx.get(f"{ollama}/api/ps", timeout=2).json().get("models") or []:
                name = m.get("name") or m.get("model")
                if name:
                    httpx.post(f"{ollama}/api/generate", json={"model": name, "keep_alive": 0}, timeout=15)
                    freed.append(f"Ollama {name}")
        except (httpx.HTTPError, ValueError):
            pass
        if studio is not None and studio.up(1):
            try:
                busy = httpx.get(f"{splatmaker.STUDIO}/api/settings", timeout=3).json().get("busy")
                if busy:
                    httpx.post(f"{splatmaker.STUDIO}/api/project/{busy[0]}/run", json={"run": False}, timeout=10)
                    freed.append("splat training (paused)")
            except (httpx.HTTPError, ValueError, IndexError, TypeError):
                pass
        if freed:
            log.info("interview: made room on the card: %s", ", ".join(freed))
        return {"freed": freed, "still": still}

    def splat_health() -> dict[str, Any] | None:
        if purpose is not None:   # a rented machine trains when the site's bucket has splat training's packs
            if not purpose.splat_listed():
                return None
            return {**studio.state, "freed": studio.freed, "setup": purpose.setup_state(), "here": purpose.state["purpose"] == "studio",
                    "clips": clips.state() if clips is not None else None}
        return None if passthrough or studio.script is None else {**studio.state, "freed": studio.freed}

    def purpose_status() -> dict[str, Any]:
        assert purpose is not None
        s = app.state.neural.status()
        return {**purpose.state, "gpu": purpose.gpu(), "face_loaded": s["worker_running"], "face_connected": s["connected"],
                "live": live.status(), "splat": purpose.setup_state(), "training": studio.state.get("busy")}

    class TrainingRuns(Exception):
        pass

    def apply_purpose(wish: dict[str, Any], force: bool = False) -> list[str]:
        """Loads and unloads what the card is for now. From studio to interview a running training is paused (only with
        force; the page asks first). Returns what was let go of."""
        assert purpose is not None
        with purpose.lock:
            new = machine_purpose.clean({**purpose.state, **{k: v for k, v in wish.items() if k in ("purpose", "face", "duplex") and v is not None}})
            old = dict(purpose.state)
            freed: list[str] = []
            if old["purpose"] == "studio" and new["purpose"] != "studio":
                busy = studio.state.get("busy")
                if busy and not force:
                    raise TrainingRuns(f"{busy[0]} ({busy[1]})")
                freed += [f"splat training paused: {p}" for p in studio.pause_all()]
                if clips is not None and clips.comfy is not None:
                    clips.stop_comfy()
                    freed.append("ComfyUI (clips)")
            n = app.state.neural
            if not (new["purpose"] == "interview" and new["face"]) and n.worker_running:
                n.stop_worker()
                freed.append("the moving face")
            if not (new["purpose"] == "interview" and new["duplex"]) and live.started:
                live.stop()
                freed.append("the live voice")
            if new["purpose"] == "studio":
                from .practice.transcribe import release
                if release():
                    freed.append("hearing")
            purpose.state = new
            purpose.save()
            told["purpose"] = dict(new)
        if new["purpose"] == "studio":
            purpose.prepare_splat(REPO_ROOT / "remote" / "splat_setup.sh")
            if clips is not None and clips.on:
                clips.prepare(clips_script)
        elif new["face"] and not app.state.neural.worker_running:
            try:
                app.state.neural.start_worker()   # the live voice follows once the face holds its memory (report loop)
            except FileNotFoundError as e:
                log.error("face: %s", e)
        if freed:
            log.info("purpose: %s; let go of %s", new, ", ".join(freed))
        return freed

    @app.get("/purpose")
    def purpose_now() -> dict[str, Any]:
        if purpose is None:
            raise HTTPException(409, detail="Only a rented machine has a purpose.")
        return purpose_status()

    @app.post("/purpose")
    def purpose_set(body: PurposeWish) -> Response:
        """Interview or Studio, and the face and the live voice (user, 2026-12-13: "disabling frees it for other things")."""
        if purpose is None:
            raise HTTPException(409, detail="Only a rented machine has a purpose.")
        # A machine rented for splat training never set up the face, voice or hearing (remote/companion.sh): the site
        # restarts it through Vast for Interview, and the set-up script then puts them in place (426).
        if body.purpose == "interview" and not Path(cfg.avatar.worker_python).exists():
            return JSONResponse({"detail": "This machine was set up for splat training only: it restarts to set up the face, voice and hearing.", "setup": True}, status_code=426)
        try:
            freed = apply_purpose(body.model_dump(exclude={"force"}), body.force)
        except TrainingRuns as e:
            return JSONResponse({"detail": f"Splat training is running ({e}). Switching to Interview pauses it; it resumes from its last checkpoint when switched back.", "training": str(e)}, status_code=409)
        return JSONResponse({**purpose_status(), "freed": freed})

    @app.post("/update")
    def update(body: UpdateWish) -> Response:
        """Brings this rented machine to the newest code (user, 2026-12-13: without renting again): remote/update.sh
        waits for this companion to stop, fetches the code, and starts it again. The tunnel stays up meanwhile."""
        if not rented:
            raise HTTPException(409, detail="Only a rented machine updates itself.")
        busy = studio.state.get("busy")
        if busy and not body.force:
            return JSONResponse({"detail": f"Splat training is running ({busy[0]}); updating stops it until the machine is back.", "training": f"{busy[0]} ({busy[1]})"}, status_code=409)
        script = REPO_ROOT / "remote" / "update.sh"
        out = open(machine_purpose.machine_dir() / "update.log", "ab")
        subprocess.Popen(["bash", str(script), str(os.getpid())], stdout=out, stderr=subprocess.STDOUT, stdin=subprocess.DEVNULL, start_new_session=True)
        threading.Timer(1.5, lambda: os.kill(os.getpid(), signal.SIGTERM)).start()
        return JSONResponse({"ok": True, "restarting": True})

    @app.post("/prepare")
    def prepare() -> dict[str, Any]:
        """The page starts an interview or a question: unused models leave the card (make_room)."""
        return make_room()

    @app.post("/face/start")
    def face_start() -> dict[str, Any]:
        """Loads her face on the GPU (about 8 GB, about a minute). Safe to call again."""
        app.state.page_left = time.monotonic()
        if purpose is not None and not purpose.wants_face:
            raise HTTPException(409, detail="This rented GPU's face is switched off, or it is used for splat training.")
        # A ComfyUI that has finished its pictures still holds their models (15 GB and more): with them her face runs fifty
        # times too slowly and never connects. Unused models let go first (make_room).
        if not app.state.neural.worker_running:
            make_room()
        try:
            app.state.neural.start_worker()
        except FileNotFoundError as e:
            raise HTTPException(409, detail=f"The face is not installed on this computer: {e}") from e
        return face_state()

    @app.post("/face/stop")
    def face_stop() -> dict[str, Any]:
        app.state.neural.stop_worker()
        return face_state()

    # ---- Splat projects between the PC and a rented machine (splatsync.py; user, 2026-12-13). The site asks: the side that
    # has the files packs them and uploads them to the site (its private bucket), the other side downloads and places them.
    # The PC sends a project ("bundle") and takes back trained rounds ("results"); a rented machine the other way round.
    def projects_root() -> Path:
        if rented:
            return machine_purpose.SPLAT_ROOT / "projects"
        return Path(cfg.avatar.splat_studio).resolve().parent.parent.parent / "projects"

    def xfer_http() -> httpx.Client:
        if rented:
            key, agent, base = os.environ.get("MS_REPORT_KEY", ""), "midsentence-machine/1", f"{site}/api/machine/xfer"
        else:
            key, agent, base = (REPO_ROOT / "data" / "keys" / "hosted_runtime_key.txt").read_text().strip(), "midsentence-companion", f"{site}/api/splatxfer"
        return httpx.Client(base_url=base, timeout=300, headers={"Authorization": f"Bearer {key}", "User-Agent": agent})

    def xfer_failed(http: httpx.Client, xid: str, why: str) -> None:
        log.warning("splat transfer %s: %s", xid, why)
        try:
            http.post(f"/{xid}/failed", json={"why": why[:300]})
        except httpx.HTTPError:
            pass

    def pause_here(slug: str) -> None:
        """The PC stops working on a project it sends (the machine carries on with it)."""
        try:
            if studio.up(1):
                httpx.post(f"{splatmaker.STUDIO}/api/project/{slug}/run", json={"run": False}, timeout=40)
                return
        except httpx.HTTPError:
            pass
        f = projects_root() / slug / "project.json"
        try:
            data = json.loads(f.read_text(encoding="utf-8"))
            if data.get("run"):
                data["run"] = False
                f.write_text(json.dumps(data, indent=2), encoding="utf-8")
        except (OSError, ValueError):
            pass

    def xfer_upload(x: Xfer) -> None:
        tmp = REPO_ROOT / "data" / "splatxfer" / f"{x.id}.tar"
        tmp.parent.mkdir(parents=True, exist_ok=True)
        with xfer_http() as http:
            try:
                http.post(f"/{x.id}/progress", json={"state": "packing"})
                folder = splatsync.project_dir(projects_root(), x.project)
                if x.kind == "bundle":
                    pause_here(x.project)
                    info = splatsync.bundle(folder, tmp)
                else:
                    info = splatsync.results(folder, tmp)
                size, digest = tmp.stat().st_size, splatsync.sha256(tmp)
                name = f"/{x.id}/{x.kind}.tar"
                upload = http.post(name, params={"op": "create"}).raise_for_status().json()["upload"]
                parts, n, sent = [], 1, 0
                with open(tmp, "rb") as f:
                    while chunk := f.read(splatsync.PART):
                        parts.append(http.put(name, params={"op": "part", "upload": upload, "n": n}, content=chunk).raise_for_status().json())
                        n, sent = n + 1, sent + len(chunk)
                        http.post(f"/{x.id}/progress", json={"state": "uploading", "done": sent, "total": size})
                http.post(name, params={"op": "complete", "upload": upload}, json={"parts": parts}).raise_for_status()
                http.post(f"/{x.id}/sent", json={"bytes": size, "sha256": digest, **info}).raise_for_status()
                log.info("splat transfer %s: %s of %s sent (%.1f MB)", x.id, x.kind, x.project, size / 1e6)
            except splatsync.Refused as e:
                xfer_failed(http, x.id, str(e))
            except Exception as e:  # noqa: BLE001 - said to the site, which shows it on the page
                xfer_failed(http, x.id, f"{type(e).__name__}: {e}")
            finally:
                tmp.unlink(missing_ok=True)

    def xfer_download(x: Xfer) -> None:
        tmp = REPO_ROOT / "data" / "splatxfer" / f"{x.id}.in.tar"
        tmp.parent.mkdir(parents=True, exist_ok=True)
        with xfer_http() as http:
            try:
                http.post(f"/{x.id}/progress", json={"state": "downloading"})
                with http.stream("GET", f"/{x.id}/{x.kind}.tar") as r:
                    r.raise_for_status()
                    total, got, told_at = int(r.headers.get("content-length") or 0), 0, 0
                    with open(tmp, "wb") as f:
                        for chunk in r.iter_bytes(1 << 20):
                            f.write(chunk)
                            got += len(chunk)
                            if got - told_at >= splatsync.PART:   # the page's progress bar, every 32 MB
                                told_at = got
                                http.post(f"/{x.id}/progress", json={"state": "downloading", "done": got, "total": total})
                if x.sha256 and splatsync.sha256(tmp) != x.sha256:
                    raise splatsync.Refused("The download did not arrive whole (its checksum differs). Try again.")
                http.post(f"/{x.id}/progress", json={"state": "placing"})
                if x.kind == "bundle":
                    busy = studio.state.get("busy")
                    if busy and busy[0] == x.project:
                        raise splatsync.Refused(f"The machine is working on {x.project} right now ({busy[1]}). Pause it first.")
                    done = splatsync.receive(tmp, projects_root(), x.project)
                    try:
                        studio.ensure()   # the studio picks the project up and carries on with a round still to do
                    except RuntimeError as e:
                        log.warning("splat transfer: the studio did not start (%s)", e)
                else:
                    done = splatsync.merge(tmp, splatsync.project_dir(projects_root(), x.project))
                http.post(f"/{x.id}/received", json=done).raise_for_status()
                log.info("splat transfer %s: %s of %s placed", x.id, x.kind, x.project)
            except splatsync.Refused as e:
                xfer_failed(http, x.id, str(e))
            except Exception as e:  # noqa: BLE001
                xfer_failed(http, x.id, f"{type(e).__name__}: {e}")
            finally:
                tmp.unlink(missing_ok=True)

    def xfer_check(x: Xfer, upload: bool) -> None:
        # The PC uploads projects and downloads results; a rented machine the other way round.
        if (x.kind == "bundle") != (upload != rented):
            raise HTTPException(409, detail="That transfer goes the other way.")
        if rented and studio_allowed() and x.kind == "bundle":
            raise HTTPException(409, detail=studio_allowed())

    @app.post("/splat/xfer/upload")
    def splat_xfer_upload(x: Xfer) -> dict[str, Any]:
        xfer_check(x, True)
        threading.Thread(target=xfer_upload, args=(x,), daemon=True).start()
        return {"ok": True}

    @app.post("/splat/xfer/download")
    def splat_xfer_download(x: Xfer) -> dict[str, Any]:
        xfer_check(x, False)
        threading.Thread(target=xfer_download, args=(x,), daemon=True).start()
        return {"ok": True}

    # ---- Splat training and the talking demo (splatmaker.py). The site relays these for the device the splat job is
    # given to; a page on this computer may also ask directly.
    @app.post("/splat/say")
    def splat_say(body: Say) -> dict[str, Any]:
        """A line for the talking splat: the voice (WAV, base64) and its face weights, 30 a second (ARKit names)."""
        try:
            pcm, rate = kokoro(body.text)
            frames = mouth.curves(pcm, rate)
        except Exception as e:  # the page says it could not
            raise HTTPException(502, detail=f"Could not make that line here: {type(e).__name__}") from e
        return {"audio": base64.b64encode(splatmaker.wav_bytes(pcm, rate)).decode(), "fps": splatmaker.FPS,
                "names": splatmaker.ARKIT, "frames": frames}

    class ClipsSwitch(BaseModel):
        on: bool

    @app.get("/splat/clips")
    def splat_clips() -> dict[str, Any]:
        """Whether clips are made on this machine (a rented GPU for Studio only; the PC makes them with its own ComfyUI)."""
        if clips is None:
            return {"on": True, "available": True, "state": "ready", "pc": True}
        return clips.state()

    @app.post("/splat/clips")
    def splat_clips_set(body: ClipsSwitch) -> dict[str, Any]:
        if clips is None:
            raise HTTPException(409, detail="The PC makes clips with its own ComfyUI.")
        if body.on and (purpose is None or purpose.state["purpose"] != "studio"):
            raise HTTPException(409, detail="This rented GPU is used for interviews. Switch it to Studio first.")
        if body.on and not clips.listed():
            raise HTTPException(409, detail="The site's bucket has no ComfyUI pack yet.")
        clips.set(body.on, clips_script)
        threading.Thread(target=sync_clips, daemon=True).start()
        return clips.state()

    @app.api_route("/splat/{rest:path}", methods=["GET", "POST"])
    async def splat_relay(rest: str, request: Request) -> Response:
        if not rented and studio.script is None:
            raise HTTPException(409, detail="This companion does not train splats.")
        body = await request.body() if request.method == "POST" else None
        try:
            code, kind, data = await asyncio.to_thread(studio.relay, request.method, rest, request.url.query, body)
        except RuntimeError as e:
            raise HTTPException(409, detail=str(e)) from e
        except httpx.HTTPError as e:
            raise HTTPException(502, detail="Splat Studio did not answer.") from e
        return Response(data, status_code=code, media_type=kind.split(";")[0], headers={"Cache-Control": "no-store"})

    # ---- A new face, drawn by Krea 2 in the owner's ComfyUI (avatar/portrait.py). Only a page on this computer may ask:
    # the site's tunnel passes none of these.
    original = cfg.paths.resolve(cfg.avatar.portrait)
    custom, candidates = original.parent / "custom.png", original.parent / "candidates"

    def picture(path: Path) -> dict[str, Any]:
        # The PNG as it is: the page scales it down itself for the still picture it stores on the site.
        return {"png": base64.b64encode(path.read_bytes()).decode(), "custom": custom.exists()}

    # ---- Her voice: one from Fish Audio's library (free model) instead of the built-in Kokoro one. Unlike her faces, the
    # site relays /voice, /voice/list and /voice/use for the administrator (hosted/src/companion.ts), so it can be chosen
    # from a phone.
    voice_file = original.parent / "voice.json"

    # Each face has its own voice (user, 2026-12-11): the voice chosen while a face is in use is kept beside that face
    # (candidates/<id>.voice.json, default.voice.json for the built-in face) and comes back whenever that face is used.
    # A face nobody chose a voice for speaks with the built-in one. voice.json stays what she speaks with now.
    def face_now() -> str | None:
        """The face in use: '' for the built-in one, a drawn one's id, None when it is a drawn one no longer kept."""
        if not custom.exists():
            return ""
        return next((m["id"] for m in portrait.history(candidates, custom) if m["current"]), None)

    def voice_of(face: str) -> Path:
        return candidates / f"{face}.voice.json" if face else original.parent / "default.voice.json"

    def tie() -> None:
        """Keeps the voice she speaks with now beside the face in use."""
        face, v = face_now(), fishvoice.chosen(voice_file)
        if face is not None:
            fishvoice.choose(voice_of(face), v["id"] if v else "", v["title"] if v else "")

    def wear(face: str) -> None:
        """She now speaks with the voice kept beside this face (the built-in one when there is none)."""
        v = fishvoice.chosen(voice_of(face))
        fishvoice.choose(voice_file, v["id"] if v else "", v["title"] if v else "")

    # The built-in interviewers (portrait.BUILT_IN) are put in place where missing, with their voices.
    portrait.seed(candidates, original, voice_of, fishvoice.choose)

    def faces() -> dict[str, Any]:
        made = portrait.history(candidates, custom)
        for m in made:
            m["voice"] = (fishvoice.chosen(voice_of(m["id"])) or {}).get("title")
        return {"made": made, "custom": custom.exists(), "default_voice": (fishvoice.chosen(voice_of("")) or {}).get("title"),
                "default_name": portrait.name_of(candidates, "")}

    def voice_state() -> dict[str, Any]:
        return {"available": bool(fishvoice.key()), "chosen": fishvoice.chosen(voice_file), "built_in": cfg.practice.tts_voice}

    @app.get("/voice")
    def voice() -> dict[str, Any]:
        return voice_state()

    @app.get("/voice/list")
    async def voice_list(q: str = "", page: int = 1, tags: str = "", language: str = "en") -> dict[str, Any]:
        # Filters: Fish's own labels, comma separated (gender, age, accent, style or any other), every one must match.
        wanted = [t for t in (re.sub(r"[^\w -]", "", part).strip().lower()[:30] for part in tags.split(",")[:6]) if t]
        spoken = language if re.fullmatch(r"[a-z]{2}", language) else "en"
        try:
            return await asyncio.to_thread(fishvoice.search, q[:60], min(max(page, 1), 50), spoken, wanted)
        except fishvoice.VoiceError as e:
            raise HTTPException(502, detail=str(e)) from e

    @app.post("/voice/use")
    def voice_use(body: VoiceChoice) -> dict[str, Any]:
        fishvoice.choose(voice_file, body.id, body.title)
        tie()
        clone_soon()
        return voice_state()

    # ---- Her voice without the face (user, 2026-12-12, for `make text`): Kokoro on the processor with a clone of the
    # chosen Fish voice (clonevoice.py; the user has permission to clone it), else the built-in Kokoro voice. The page
    # asks /speak sentence by sentence when no face is loaded. Nothing of the text is logged.
    voices_dir = original.parent / "voices"
    cloning: dict[str, Any] = {"busy": None, "failed": {}}

    def spoken_voice() -> tuple[Any, dict[str, Any]]:
        """(Kokoro's voice: a pack or None for the built-in one, what /health says about it)."""
        v = fishvoice.chosen(voice_file)
        pack = clonevoice.load(voices_dir, v["id"]) if v else None
        if pack is not None:
            return pack, {"name": v["title"], "cloned": True}
        state = "cloning" if v and cloning["busy"] == v["id"] else cloning["failed"].get(v["id"]) if v else None
        return None, {"name": "Emma", "cloned": False, **({"clone": state} if state else {})}

    def clone_soon() -> None:
        """Makes the chosen voice's pack in the background when it has none (once: about 2 s, plus the tuner's 40 MB the first time)."""
        v = None if passthrough else fishvoice.chosen(voice_file)
        if not v or cloning["busy"] or clonevoice.load(voices_dir, v["id"]) is not None or v["id"] in cloning["failed"]:
            return

        def run() -> None:
            cloning["busy"] = v["id"]
            try:
                kept = sample_file(v["id"])
                clonevoice.make(voices_dir, v["id"], kept.read_bytes() if kept.exists() else None)
            except Exception as e:  # noqa: BLE001 - no Fish key, no network, a sample too short: Emma speaks instead
                cloning["failed"][v["id"]] = f"failed: {str(e)[:120]}"
                log.warning("voice: the clone of %s could not be made (%s)", v["title"], type(e).__name__)
            finally:
                cloning["busy"] = None
        threading.Thread(target=run, daemon=True).start()

    def sample_file(voice_id: str) -> Path:
        return voices_dir / f"{''.join(c for c in voice_id if c.isalnum())[:64]}.sample"

    def fetch_voice_sample() -> None:
        """A rented machine: the chosen voice's sample from the site (it has no Fish key), then Kokoro's clone of it.
        Asked again every 5 minutes, so a voice chosen later on the PC arrives without a restart."""
        while True:
            try:
                r = httpx.get(f"{site}/api/machine/file/voice-sample", timeout=60,
                              headers={"Authorization": f"Bearer {os.environ.get('MS_REPORT_KEY', '')}", "User-Agent": "midsentence-companion"})
                now = fishvoice.chosen(voice_file)
                if r.status_code == 404:
                    if now:
                        fishvoice.choose(voice_file, "", "")
                        log.info("voice: no voice chosen on the PC any more; Emma speaks")
                else:
                    got = r.raise_for_status().json()
                    if not now or now["id"] != got["id"] or not sample_file(got["id"]).exists():
                        voices_dir.mkdir(parents=True, exist_ok=True)
                        sample_file(got["id"]).write_bytes(base64.b64decode(got["audio"]))
                        fishvoice.choose(voice_file, got["id"], got.get("title") or "Chosen voice")
                        log.info("voice: the chosen voice's sample is here; Kokoro's clone of it is being made")
                        clone_soon()
            except Exception as e:  # noqa: BLE001 - she speaks as before
                log.warning("voice: no sample of the chosen voice (%s)", type(e).__name__)
            time.sleep(300)

    def follow_face() -> None:
        """A rented machine: keeps data/avatar/custom.jpg the face the site keeps, and reloads the face when it changes."""
        mine = original.parent / "custom.jpg"
        while True:
            time.sleep(60)
            try:
                r = httpx.get(f"{site}/api/machine/file/face.jpg", timeout=60,
                              headers={"Authorization": f"Bearer {os.environ.get('MS_REPORT_KEY', '')}", "User-Agent": "midsentence-companion"})
                if r.status_code == 404:
                    if not mine.exists():
                        continue
                    mine.unlink()   # the built-in face again
                elif r.raise_for_status() and mine.exists() and mine.read_bytes() == r.content:
                    continue
                else:
                    mine.write_bytes(r.content)
                log.info("face: the chosen face changed; reloading it")
                n = app.state.neural
                was = n.worker_running
                n.stop_worker()
                if was:
                    n.start_worker()
            except Exception as e:  # noqa: BLE001 - keeps the face it has
                log.warning("face: the chosen face could not be fetched (%s)", type(e).__name__)

    def reference() -> tuple[str, bytes] | None:
        """For the live voice: (voice id, its sample) of the chosen voice, when its sample is here."""
        v = fishvoice.chosen(voice_file)
        kept = sample_file(v["id"]) if v else None
        return (v["id"], kept.read_bytes()) if kept is not None and kept.exists() else None

    live.reference = reference

    if text_only:
        clone_soon()   # after sample_file, which it uses

    @app.post("/speak")
    async def speak(body: Speak) -> Response:
        """One sentence or a few, in her voice, as a WAV file (PCM16 mono)."""
        pack, _ = spoken_voice()
        try:
            pcm, rate = await asyncio.to_thread(kokoro, body.text, pack)
        except Exception as e:  # the page falls back to its own voice
            raise HTTPException(502, detail=f"Could not speak here: {type(e).__name__}") from e
        out = io.BytesIO()
        with wave.open(out, "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(rate)
            w.writeframes(pcm)
        return Response(out.getvalue(), media_type="audio/wav", headers={"Cache-Control": "no-store"})

    @app.get("/face/picture")
    def face_picture() -> dict[str, Any]:
        current = custom if custom.exists() else original
        if not current.exists():
            raise HTTPException(404, detail="No portrait is installed on this computer.")
        return picture(current)

    @app.post("/face/create")
    async def face_create(body: FaceWish) -> dict[str, Any]:
        try:
            # ComfyUI is started here when nobody has it open (avatar.comfy_start); it is closed again before her face
            # loads and when the companion exits. One that was already open is used as it is and never closed.
            a = cfg.avatar
            if not portrait.running():
                portrait.starting()
            if await asyncio.to_thread(portrait.start, a.comfy_start, a.comfy_dir, a.comfy_wait_s, cfg.paths.resolve("data/logs/comfyui.log")):
                log.info("face: started ComfyUI for a new portrait")
            name, path = await asyncio.to_thread(portrait.create, body.description, candidates, 600, body.model_dump(exclude={"description"}))
        except portrait.PortraitError as e:
            raise HTTPException(502, detail=str(e)) from e
        return {"id": name, **picture(path)}

    @app.get("/face/progress")
    def face_progress() -> dict[str, Any]:
        """What the portrait being drawn is doing (queued, loading, step k of n, finishing), for the page's progress bar."""
        return portrait.progress()

    @app.get("/face/history")
    def face_history() -> dict[str, Any]:
        return faces()

    @app.get("/face/made/{name}")
    def face_made(name: str) -> Response:
        try:
            return Response(portrait.candidate(candidates, name).read_bytes(), media_type="image/png")
        except portrait.PortraitError as e:
            raise HTTPException(404, detail=str(e)) from e

    @app.post("/face/use")
    def face_use(body: FaceChoice) -> dict[str, Any]:
        """Makes a candidate her face. If her face is loaded it is unloaded, so the next Connect draws the new one."""
        try:
            portrait.candidate(candidates, body.id)
            tie()   # the voice in use stays with the face she is leaving
            portrait.use(candidates, body.id, custom)
        except portrait.PortraitError as e:
            raise HTTPException(409, detail=str(e)) from e
        wear(body.id)
        app.state.neural.stop_worker()
        return picture(custom)

    # Names, export and import (user, 2026-12-13). The default face's name sits beside the candidates folder.
    @app.post("/face/name")
    def face_name(body: FaceName) -> dict[str, Any]:
        try:
            portrait.rename(candidates, body.id, body.name)
        except portrait.PortraitError as e:
            raise HTTPException(404, detail=str(e)) from e
        return faces()

    @app.get("/face/export")
    def face_export(id: str = "") -> dict[str, Any]:
        if id and not re.fullmatch(r"[0-9a-f]{12}", id):
            raise HTTPException(422, detail="Which face?")
        try:
            return portrait.export(candidates, original, id, fishvoice.chosen(voice_of(id)))
        except portrait.PortraitError as e:
            raise HTTPException(404, detail=str(e)) from e

    @app.post("/face/import")
    async def face_import(request: Request) -> dict[str, Any]:
        raw = await request.body()
        if len(raw) > 20 * 1024 * 1024:
            raise HTTPException(413, detail="That file is too big for a face.")
        try:
            data = json.loads(raw)
            made = portrait.import_face(candidates, data, fishvoice.choose)
        except ValueError as e:
            raise HTTPException(422, detail="That file is not an exported MidSentence face.") from e
        except portrait.PortraitError as e:
            raise HTTPException(422, detail=str(e)) from e
        return {**faces(), "imported": made}

    @app.post("/face/delete")
    def face_delete(body: FaceChoice) -> dict[str, Any]:
        """Removes one drawn portrait from the history. If it is her face now she keeps it: that is a separate copy."""
        try:
            portrait.forget(candidates, body.id)
        except portrait.PortraitError as e:
            raise HTTPException(404, detail=str(e)) from e
        voice_of(body.id).unlink(missing_ok=True)
        return faces()

    @app.post("/face/original")
    def face_original() -> dict[str, Any]:
        tie()
        custom.unlink(missing_ok=True)
        wear("")
        app.state.neural.stop_worker()
        return picture(original)

    @app.get("/duplex")
    def duplex_state() -> dict[str, Any]:
        return {**duplex_choice.choose(duplex, card_gb, told.get("max_duplex"), tight=rented), **live.status()}

    # A rented machine is used by one person at a time (user, 2026-12-12): the site moves it to whoever connects, asking
    # first when someone else is on it, and a new page's face or voice closes the previous page's, so the person moved
    # off it no longer hears the next one's interview. On the PC two pages of the owner's may share her.
    holding: dict[str, WebSocket] = {}

    async def take_over(kind: str, ws: WebSocket) -> None:
        if not rented:
            return
        old = holding.get(kind)
        holding[kind] = ws
        if old is not None and old is not ws:
            try:
                await old.send_text(json.dumps({"type": "taken", "message": "Someone else connected to this companion."}))
                await old.close(code=4409)
            except (RuntimeError, WebSocketDisconnect, OSError):
                pass

    def let_go(kind: str, ws: WebSocket) -> None:
        if holding.get(kind) is ws:
            holding.pop(kind, None)

    @app.websocket("/duplex/talk")
    async def duplex_talk(ws: WebSocket) -> None:
        """A full-duplex conversation with the model (protocol in duplex_live.py)."""
        if not may_use(ws.headers) or text_only:
            return await ws.close(code=4403)
        await ws.accept()
        await take_over("duplex", ws)
        app.state.pages += 1
        try:
            await duplex_live.talk(ws, live, app.state.neural, lambda: app.state.neural.status()["connected"] and app.state.neural.watched(),
                                   lambda text: kokoro(text, spoken_voice()[0]))
        except (WebSocketDisconnect, OSError, TimeoutError) as e:
            try:
                await ws.send_text(json.dumps({"type": "error", "message": f"The live voice stopped ({type(e).__name__})."}))
            except (RuntimeError, WebSocketDisconnect):
                pass
        except Exception as e:  # noqa: BLE001 - the model's socket closing, a refused connection: say so, never crash
            log.warning("duplex: %s", type(e).__name__)
            try:
                await ws.send_text(json.dumps({"type": "error", "message": "The live voice stopped."}))
            except (RuntimeError, WebSocketDisconnect):
                pass
        finally:
            let_go("duplex", ws)
            app.state.pages -= 1
            app.state.page_left = time.monotonic()
            try:
                await ws.close()
            except RuntimeError:
                pass

    @app.websocket("/face")
    async def face(ws: WebSocket) -> None:
        """Slices (voice + frames) out, as the worker makes them. In: {"type":"say","text"} and {"type":"stop"}."""
        if not may_use(ws.headers) or text_only:
            return await ws.close(code=4403)
        await ws.accept()
        await take_over("face", ws)
        neural: NeuralAvatar = app.state.neural
        queue = neural.subscribe()
        speaking: asyncio.Task | None = None

        async def say(text: str) -> None:
            # Sentence by sentence: the first is heard while the rest are still being made.
            started, sent, rate = None, 0, 24000
            parts = [s for s in SENTENCE.split(text.strip()[:1500]) if s.strip()]

            async def make(part: str) -> tuple[bytes, int]:
                made = time.perf_counter()
                picked, pcm, hz = fishvoice.chosen(voice_file), b"", 24000
                if picked and not rented:   # a rented machine has no Fish key: its Kokoro clone speaks
                    try:
                        pcm, hz = await asyncio.to_thread(fishvoice.speak, part, picked["id"])
                    except fishvoice.VoiceError as e:
                        log.warning("voice: the chosen voice did not answer (%s); the built-in one speaks", e)
                if not pcm:
                    pcm, hz = await asyncio.to_thread(kokoro, part, spoken_voice()[0])
                log.info("voice: %.1f s of speech in %.0f ms", len(pcm) / 2 / hz, (time.perf_counter() - made) * 1000)
                return pcm, hz

            # Every sentence is started at once, three at a time (user, 2026-12-14: long pauses between sentences). A Fish
            # sentence takes 2 to 4 s to make, often longer than it lasts, so making one ahead still left a gap each time;
            # three together took 3.3 s where one after another took 7.9 s. They are played in order.
            room = asyncio.Semaphore(3)

            async def limited(part: str) -> tuple[bytes, int]:
                async with room:
                    return await make(part)

            made_all = [asyncio.ensure_future(limited(part)) for part in parts]
            try:
                for n in range(len(parts)):
                    pcm, rate = await made_all[n]
                    step = rate * 40 // 1000 * 2
                    for i in range(0, len(pcm), step):   # in real time: the worker's timeline is the clock
                        if started is None:
                            started = time.perf_counter()
                        chunk = pcm[i:i + step]
                        await neural.speak(chunk, rate)
                        sent += len(chunk) // 2
                        await asyncio.sleep(max(0.0, started + sent / rate - time.perf_counter()))
            finally:
                for task in made_all:
                    if not task.done():
                        task.cancel()   # stopped or cut off: the sentences still being made are not needed
            await ws.send_text(json.dumps({"type": "said", "seconds": round(sent / rate, 2)}))

        async def outward() -> None:
            while True:
                message = await queue.get()
                await (ws.send_bytes(message) if isinstance(message, bytes) else ws.send_text(message))

        out = asyncio.create_task(outward())
        app.state.pages += 1
        try:
            while True:
                data = json.loads(await ws.receive_text())
                if data.get("type") == "say" and isinstance(data.get("text"), str):
                    if speaking:
                        speaking.cancel()
                    speaking = asyncio.create_task(say(data["text"]))
                elif data.get("type") == "stop":
                    if speaking:
                        speaking.cancel()
                    await neural.interrupt()
        except (WebSocketDisconnect, ValueError):
            pass
        finally:
            out.cancel()
            if speaking:
                speaking.cancel()
            neural.unsubscribe(queue)
            let_go("face", ws)
            app.state.pages -= 1
            app.state.page_left = time.monotonic()

    return app


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(name)s %(message)s")
    p = argparse.ArgumentParser(description="MidSentence companion for Codex, Claude Code, voice and animation.")
    p.add_argument("--port", type=int, default=8766)
    p.add_argument("--model", default="sonnet")
    p.add_argument("--no-tunnel", action="store_true", help="this computer only: do not start the tunnel for other devices")
    p.add_argument("--tunnel-port", type=int, default=8001, help="where the tunnel delivers on this computer")
    p.add_argument("--site", default="https://midsentence.joncastillo.dev")
    p.add_argument("--replies", choices=["claude", "none"], default="claude",
                   help="enable local writers (claude) or let the site write (none)")
    p.add_argument("--duplex", choices=duplex_choice.CHOICES, default="auto",
                   help="the full-duplex voice model: auto = the largest this graphics card holds beside the face; the site's setting is the ceiling")
    p.add_argument("--pair", action="store_true", help="phone access through a throwaway tunnel and a pairing code (the default where the project's own tunnel keys are absent)")
    p.add_argument("--writer", choices=["auto", "claude", "codex"], default="auto",
                   help="Offer both writers in Companion settings (auto) or restrict this PC to Claude Code or Codex.")
    p.add_argument("--text", action="store_true", help="Run without a face. Whisper and Kokoro use the processor.")
    p.add_argument("--passthrough", action="store_true", help="Claude Code and Codex only: no model runs on this computer (no hearing, voice or face).")
    p.add_argument("--rented", action="store_true", help="on a machine the site rented: report with that rental's key, load the face at once")
    p.add_argument("--stage-file", type=Path, default=None, help="with --rented: where progress is written for the set-up script")
    a = p.parse_args()
    member_key = os.environ.pop("MS_COMPANION_KEY", "")
    if member_key:
        if a.rented or a.pair or a.no_tunnel or a.site != "https://midsentence.joncastillo.dev":
            p.error("An account key requires the hosted site and the helper’s own tunnel.")
        bridge.REASONING_EFFORT = "medium"
    if (a.text or a.passthrough) and (a.replies != "claude" or a.rented):
        p.error("--text and --passthrough cannot go with --replies none or --rented")
    who = {"auto": "available writers in site order", "codex": "Codex", "claude": f"Claude Code {a.model}"}[a.writer]
    if a.replies == "none":
        who = "written by the site"
    print(f"MidSentence companion on http://127.0.0.1:{a.port} (replies: {who}; face: {'none, passthrough: no models run here' if a.passthrough else 'none, text only' if a.text else 'SoulX-FlashHead'}). Ctrl+C stops it.", flush=True)
    app = create_app(a.model, a.port, None if a.no_tunnel else a.tunnel_port, a.site, a.replies, a.rented, a.stage_file, a.duplex, a.pair, a.text, a.writer, a.passthrough, member_key)
    uvicorn.run(app, host="127.0.0.1", port=a.port, log_level="warning")


if __name__ == "__main__":
    main()
