"""Her replies from Claude Code on this computer (Sonnet), for the interview page.

    python scripts/claude_bridge.py            # listens on 127.0.0.1:8766 until Ctrl+C

The page (the live site or a local copy, opened in a browser on this same computer) finds the bridge by itself and
lists it under "On this computer". Each reply is one `claude -p` run: no tools, no project files, nothing saved.
It uses whatever account Claude Code is signed in with on this machine, so it is the owner's alone: only the pages
listed in ALLOWED may ask, and nothing off this computer can reach it (bound to 127.0.0.1).

Standard library only.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import shutil
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ALLOWED = {
    "https://midsentence.joncastillo.dev",
    "http://localhost:5173",
    "http://localhost:8765",
    "http://127.0.0.1:8765",
    "http://localhost:8799",
}
MAX_IMAGE = 4_500_000  # a screenshot as base64 text
MAX_BODY = 200_000 + MAX_IMAGE
MAX_INSTRUCTIONS = 20_000
MAX_TURNS = 80
MAX_TURN_CHARS = 4_000
MAX_ASK = 80_000  # hints and reviews carry the resume, the projects and the conversation
OPENING ="(The candidate has just joined the call. Greet them in one sentence and ask your first question.)"
RULE = (
    "\n\nYou are given the conversation so far. Write only your next spoken line as the interviewer: "
    "no stage directions, no labels, no markdown."
)

# What the page may pick. Claude Code takes the short names itself; Fable has no short name there, so its full id is given.
MODELS = {"sonnet": "sonnet", "opus": "opus", "fable": "claude-fable-5-2", "haiku": "haiku"}
# Anthropic's models by their full ids (user, 2026-12-13: "Writes with" lists the offerings); Claude Code takes these as they are.
CLAUDE_MODELS = [("claude-fable-5-2", "Claude Fable 5.2"), ("claude-opus-5-5", "Claude Opus 5.5"), ("claude-sonnet-5-5", "Claude Sonnet 5.5"),
                 ("claude-haiku-5-5", "Claude Haiku 5.5"), ("claude-opus-5", "Claude Opus 5"), ("claude-sonnet-5", "Claude Sonnet 5"),
                 ("claude-opus-4-8", "Claude Opus 4.8")]
MODELS.update({m: m for m, _ in CLAUDE_MODELS})
SHORT = {"sonnet": "Claude Sonnet (newest)", "opus": "Claude Opus (newest)", "fable": "Claude Fable 5.2", "haiku": "Claude Haiku (newest)"}
REASONING_EFFORT = "low"
CODEX = "codex"  # OpenAI's Codex command-line tool, signed in with the owner's ChatGPT account (`codex login`); "codex:<model>" picks its model


def is_codex(name: str | None) -> bool:
    return bool(name) and (name == CODEX or name.startswith(CODEX + ":"))


def codex_models() -> list[str]:
    """The models Codex offers here: its own cache of OpenAI's list when it has one, and the one its config names."""
    home = Path.home() / ".codex"
    found: list[str] = []
    try:
        data = json.loads((home / "models_cache.json").read_text(encoding="utf-8"))
        items = data.get("models", data) if isinstance(data, dict) else data
        for m in items if isinstance(items, list) else []:
            slug = m.get("slug") or m.get("id") if isinstance(m, dict) else m
            if isinstance(slug, str) and slug not in found:
                found.append(slug)
    except (OSError, ValueError):
        pass
    try:
        m = re.search(r'(?m)^\s*model\s*=\s*"([^"]+)"', (home / "config.toml").read_text(encoding="utf-8"))
        if m and m.group(1) not in found:
            found.insert(0, m.group(1))
    except OSError:
        pass
    return found


def model_names(codex_ok: bool) -> list[str]:
    """Every name /ask and /reply accept."""
    return [*MODELS, *([CODEX, *(f"{CODEX}:{m}" for m in codex_models())] if codex_ok else [])]


def engines(default: str, codex_ok: bool) -> dict:
    """What /health lists for the page's "Writes with" (user, 2026-12-13): Claude Code's models, and Codex's when signed in."""
    return {
        "claude_code": {"default": default, "models": [{"id": m, "label": label} for m, label in CLAUDE_MODELS]
                        + [{"id": k, "label": v} for k, v in SHORT.items()]},
        "codex": {"default": CODEX, "models": [{"id": CODEX, "label": "Codex (its own default)"}]
                  + [{"id": f"{CODEX}:{m}", "label": m} for m in codex_models()]} if codex_ok else None,
    }


def find_codex() -> str | None:
    """The Codex program: on the PATH, or the one inside the Codex desktop app."""
    found = shutil.which("codex")
    if found:
        return found
    if sys.platform == "win32":
        desktop = Path.home() / "AppData/Local/Programs/OpenAI/Codex/bin/codex.exe"
        if desktop.is_file():
            return str(desktop)
    inside = sorted(Path(r"C:\Program Files\WindowsApps").glob(r"OpenAI.Codex_*\app\resources\codex.exe")) if sys.platform == "win32" else []
    return str(inside[-1]) if inside else None


def codex_ready(codex: str | None) -> bool:
    if not codex:
        return False
    try:
        return subprocess.run([codex, "login", "status"], capture_output=True, timeout=15, stdin=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def codex_answer(codex: str, instructions: str, prompt: str, name: str = CODEX, *, search: bool = False) -> str:
    """One answer from Codex: read-only, in the empty folder, nothing kept. It has no separate instructions, so they lead the request."""
    out = workdir / f"codex_{threading.get_ident()}.txt"
    out.unlink(missing_ok=True)
    try:
        done = subprocess.run(
            [codex, *(["--search"] if search else []), "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-C", str(workdir), "--color", "never",
             "-c", f'model_reasoning_effort="{REASONING_EFFORT}"', *(["-m", name.split(":", 1)[1]] if ":" in name else []), "-o", str(out), "-"],
            input=f"{instructions}\n\n{prompt}", capture_output=True, text=True, encoding="utf-8", timeout=1800 if search else 120, cwd=workdir)
    except (OSError, subprocess.SubprocessError) as e:
        raise RuntimeError(str(e)[:300]) from None
    text = out.read_text(encoding="utf-8").strip() if out.exists() else ""
    if done.returncode != 0 or not text:
        raise RuntimeError((done.stderr or done.stdout or "Codex gave no answer.").strip()[-300:])
    return text


one_at_a_time = threading.Lock()
workdir = Path(tempfile.mkdtemp(prefix="midsentence_bridge_"))  # empty: Claude Code finds no project to read
warm: dict = {"key": None, "proc": None}  # one Claude Code already started and waiting for the next question


def spawn(claude: str, model: str, instructions: str, rule: str = RULE) -> subprocess.Popen:
    """Starts Claude Code and leaves it waiting on stdin: starting it is half of the wait, so it is done ahead of time."""
    system = workdir / f"system_{hashlib.sha256((instructions + rule).encode()).hexdigest()[:16]}.txt"
    system.write_text(instructions + rule, encoding="utf-8")
    return subprocess.Popen(
        [claude, "-p", "--model", model, "--effort", REASONING_EFFORT, "--system-prompt-file", str(system), "--tools", "",
         "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence",
         "--input-format", "stream-json", "--output-format", "stream-json", "--verbose"],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True, encoding="utf-8", cwd=workdir,
    )


def make_ready(claude: str, model: str, instructions: str) -> None:
    """Keeps one started process for these instructions; a process for other instructions is dropped."""
    with one_at_a_time:
        key = (model, instructions)
        proc = warm["proc"]
        if proc and proc.poll() is None and warm["key"] == key:
            return
        if proc and proc.poll() is None:
            proc.kill()
        warm["key"], warm["proc"] = key, spawn(claude, model, instructions)


_last = threading.local()


def usage_of(event: dict) -> dict:
    """What Claude Code says one answer used (its closing "result"): tokens read (cached ones included), tokens written
    and its own cost figure at list prices (user, 2026-12-19: token count and estimated cost for a scan)."""
    u = event.get("usage") if isinstance(event.get("usage"), dict) else {}
    n = lambda k: int(u.get(k) or 0)  # noqa: E731
    try:
        usd = float(event.get("total_cost_usd") or 0)
    except (TypeError, ValueError):
        usd = 0.0
    return {"tokens_in": n("input_tokens") + n("cache_creation_input_tokens") + n("cache_read_input_tokens"), "tokens_out": n("output_tokens"), "usd": usd}


def take_usage() -> dict | None:
    """The usage of the answer this thread just got from ask(), once."""
    u = getattr(_last, "usage", None)
    _last.usage = None
    return u


def ask(proc: subprocess.Popen, prompt: str, image: tuple[str, str] | None = None) -> str:
    """One question to one process (each is used once, so nothing of an earlier conversation is carried along).
    `image` is (media type, base64 data): a screenshot the model looks at with the question (stream-json takes image blocks)."""
    guard = threading.Timer(90, proc.kill)
    guard.start()
    try:
        assert proc.stdin and proc.stdout
        content = prompt if not image else [{"type": "image", "source": {"type": "base64", "media_type": image[0], "data": image[1]}}, {"type": "text", "text": prompt}]
        proc.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": content}}) + "\n")
        proc.stdin.flush()
        for line in proc.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "result":
                _last.usage = usage_of(event)
                text = str(event.get("result") or "").strip()
                if event.get("is_error") or not text:
                    raise RuntimeError(text[:300] or "Claude Code gave no answer.")
                return text
        raise RuntimeError("Claude Code stopped without answering.")
    except OSError as e:
        raise RuntimeError(str(e)[:300]) from None
    finally:
        guard.cancel()
        proc.kill()


def answer_once(claude: str, model: str, instructions: str, prompt: str, image: tuple[str, str] | None = None) -> str:
    """Any other question (hints, the review after an interview): these instructions and this request, as they are."""
    return ask(spawn(claude, model, instructions, ""), prompt, image)


DESCRIBE = """Read this codebase (it is the current folder) and write a thorough description of the project for its
author, who will use it to talk about the project in job interviews.

Look at the README and other docs, the folder layout, the build and dependency files, the entry points and the main
modules, enough to understand it properly. Do not read secret files (.env, keys, credentials, tokens) and never copy a
secret, password, key, token, e-mail address or other personal data into what you write.

Write plain text, 500 to 1100 words, with exactly these headings, each on its own line:
What it is
Goals
Architecture
Technical stack
What stands out
Under each heading, short paragraphs or lines starting with "- ". Be concrete: name the components, how data flows
between them, the languages, frameworks, services and tools, and the parts that are hard, clever or well made (design
decisions, performance, testing, reliability, security). Only state what the code and docs show; where something
important cannot be told from the code (users, numbers, results, who built which part), write it in [square brackets]
for the author to fill in. No preamble and no closing remarks: start with the first heading."""

SECRET = re.compile(r"(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[abpr]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----)")


def describe_codebase(claude: str, model: str, folder: str, timeout_s: int = 900) -> str:
    """Claude Code reads a codebase with read-only tools (Read, Glob, Grep) and describes it (user, 2026-12-12)."""
    done = subprocess.run(
        [claude, "-p", "--model", model, "--tools", "Read,Glob,Grep", "--allowedTools", "Read,Glob,Grep",
         "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--output-format", "text"],
        input=DESCRIBE, capture_output=True, text=True, encoding="utf-8", cwd=folder, timeout=timeout_s,
    )
    text = (done.stdout or "").strip()
    if done.returncode != 0 or not text:
        raise RuntimeError(f"Claude Code stopped (exit {done.returncode})")
    return SECRET.sub("[removed]", text)


def conversation(history: list[dict]) -> str:
    if not history:
        return OPENING
    said = "\n\n".join(f"{'Candidate' if t['role'] == 'candidate' else 'You'}: {t['text']}" for t in history)
    return f"The conversation so far:\n\n{said}\n\nYour next line:"


def next_line(claude: str, model: str, instructions: str, history: list[dict]) -> str:
    prompt = conversation(history)
    with one_at_a_time:
        proc, key = warm["proc"], warm["key"]
        warm["proc"] = warm["key"] = None
    started = bool(proc and proc.poll() is None and key == (model, instructions))
    if proc and not started and proc.poll() is None:
        proc.kill()
    try:
        try:
            return ask(proc if started else spawn(claude, model, instructions), prompt)
        except RuntimeError:
            if not started:
                raise
            return ask(spawn(claude, model, instructions), prompt)  # the waiting one had gone stale: once more, fresh
    finally:
        threading.Thread(target=make_ready, args=(claude, model, instructions), daemon=True).start()

def make_handler(claude: str, model: str):
    codex = find_codex()
    codex_ok = codex_ready(codex)
    names = model_names(codex_ok)

    class Handler(BaseHTTPRequestHandler):
        def origin(self) -> str | None:
            o = self.headers.get("Origin")
            return o if o in ALLOWED else None

        def answer(self, status: int, body: dict | None = None) -> None:
            data = json.dumps(body or {}).encode()
            self.send_response(status)
            if o := self.origin():
                self.send_header("Access-Control-Allow-Origin", o)
                self.send_header("Vary", "Origin")
                self.send_header("Access-Control-Allow-Headers", "Content-Type")
                self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
                self.send_header("Access-Control-Allow-Private-Network", "true")
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:
            self.answer(204 if self.origin() else 403)

        def do_GET(self) -> None:
            if not self.origin():
                return self.answer(403, {"detail": "This page may not use the bridge."})
            self.answer(200, {"ok": True, "model": model, "models": names, "engines": engines(model, codex_ok)}) if self.path == "/health" else self.answer(404)

        def do_POST(self) -> None:
            # A page from any other site could otherwise spend the owner's Claude allowance: no listed Origin, no reply.
            if not self.origin():
                return self.answer(403, {"detail": "This page may not use the bridge."})
            if self.path not in ("/reply", "/warm", "/ask"):
                return self.answer(404)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_BODY:
                    raise ValueError
                body = json.loads(self.rfile.read(size))
                instructions = body["instructions"]
                chosen = body.get("model") or model  # the page's choice, or the one this bridge was started with
                if chosen not in names and chosen != model:
                    raise ValueError
                run = MODELS.get(chosen, chosen)
                if self.path == "/ask":
                    prompt = body["prompt"]
                    if not all(isinstance(v, str) and v.strip() for v in (instructions, prompt)) or len(instructions) > MAX_ASK or len(prompt) > MAX_ASK:
                        raise ValueError
                    picture = None
                    if body.get("image"):
                        data, kind = body["image"], body.get("image_type", "image/jpeg")
                        if not isinstance(data, str) or len(data) > MAX_IMAGE or kind not in ("image/jpeg", "image/png", "image/webp"):
                            raise ValueError
                        if is_codex(chosen):
                            return self.answer(422, {"detail": "Codex cannot look at a picture here."})
                        picture = (kind, data)
                    try:
                        text = codex_answer(codex, instructions, prompt, chosen) if is_codex(chosen) and codex else answer_once(claude, run, instructions, prompt, picture)
                        return self.answer(200, {"reply": text})
                    except RuntimeError as e:
                        return self.answer(502, {"detail": f"The model on this computer could not answer: {e}"})
                history = body.get("history", [])
                if not isinstance(instructions, str) or not instructions.strip() or len(instructions) > MAX_INSTRUCTIONS:
                    raise ValueError
                if not isinstance(history, list) or len(history) > MAX_TURNS:
                    raise ValueError
                for t in history:
                    if t["role"] not in ("candidate", "interviewer") or not isinstance(t["text"], str) or len(t["text"]) > MAX_TURN_CHARS:
                        raise ValueError
            except (ValueError, KeyError, TypeError):
                return self.answer(422, {"detail": "That request is not in the expected shape."})
            if self.path == "/warm":  # the page says an interview is about to start: have Claude Code waiting
                if not is_codex(chosen):
                    threading.Thread(target=make_ready, args=(claude, run, instructions), daemon=True).start()
                return self.answer(200, {"ok": True})
            try:
                if is_codex(chosen) and codex:
                    return self.answer(200, {"reply": codex_answer(codex, instructions + RULE, conversation(history), chosen)})
                self.answer(200, {"reply": next_line(claude, run, instructions, history)})
            except RuntimeError as e:
                self.answer(502, {"detail": f"The model on this computer could not answer: {e}"})

        def log_message(self, format: str, *args) -> None:  # one short line per request, never the conversation
            print(f"{self.command} {self.path} -> {args[1] if len(args) > 1 else ''}")

    return Handler


def main() -> None:
    p = argparse.ArgumentParser(description="Her replies from Claude Code on this computer.")
    p.add_argument("--port", type=int, default=8766)
    p.add_argument("--model", default="sonnet")
    a = p.parse_args()
    claude = shutil.which("claude")
    if not claude:
        raise SystemExit("Claude Code (the `claude` command) was not found on PATH.")
    server = ThreadingHTTPServer(("127.0.0.1", a.port), make_handler(claude, a.model))
    print(f"Claude Code bridge on http://127.0.0.1:{a.port} (model: {a.model}). Ctrl+C stops it.")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        if warm["proc"] and warm["proc"].poll() is None:
            warm["proc"].kill()
        shutil.rmtree(workdir, ignore_errors=True)


if __name__ == "__main__":
    main()
