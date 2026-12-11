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
MAX_BODY = 200_000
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
CODEX = "codex"  # OpenAI's Codex command-line tool, signed in with the owner's ChatGPT account (`codex login`)


def find_codex() -> str | None:
    """The Codex program: on the PATH, or the one inside the Codex desktop app."""
    found = shutil.which("codex")
    if found:
        return found
    inside = sorted(Path(r"C:\Program Files\WindowsApps").glob(r"OpenAI.Codex_*\app\resources\codex.exe")) if sys.platform == "win32" else []
    return str(inside[-1]) if inside else None


def codex_ready(codex: str | None) -> bool:
    if not codex:
        return False
    try:
        return subprocess.run([codex, "login", "status"], capture_output=True, timeout=15, stdin=subprocess.DEVNULL).returncode == 0
    except (OSError, subprocess.SubprocessError):
        return False


def codex_answer(codex: str, instructions: str, prompt: str) -> str:
    """One answer from Codex: read-only, in the empty folder, nothing kept. It has no separate instructions, so they lead the request."""
    out = workdir / f"codex_{threading.get_ident()}.txt"
    out.unlink(missing_ok=True)
    try:
        done = subprocess.run(
            [codex, "exec", "--skip-git-repo-check", "--ephemeral", "-s", "read-only", "-C", str(workdir), "--color", "never",
             "-c", 'model_reasoning_effort="low"', "-o", str(out), "-"],
            input=f"{instructions}\n\n{prompt}", capture_output=True, text=True, encoding="utf-8", timeout=120, cwd=workdir)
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
        [claude, "-p", "--model", model, "--effort", "low", "--system-prompt-file", str(system), "--tools", "",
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


def ask(proc: subprocess.Popen, prompt: str) -> str:
    """One question to one process (each is used once, so nothing of an earlier conversation is carried along)."""
    guard = threading.Timer(90, proc.kill)
    guard.start()
    try:
        assert proc.stdin and proc.stdout
        proc.stdin.write(json.dumps({"type": "user", "message": {"role": "user", "content": prompt}}) + "\n")
        proc.stdin.flush()
        for line in proc.stdout:
            try:
                event = json.loads(line)
            except ValueError:
                continue
            if event.get("type") == "result":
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


def answer_once(claude: str, model: str, instructions: str, prompt: str) -> str:
    """Any other question (hints, the review after an interview): these instructions and this request, as they are."""
    return ask(spawn(claude, model, instructions, ""), prompt)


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
    names = [*MODELS, *([CODEX] if codex_ready(codex) else [])]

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
            self.answer(200, {"ok": True, "model": model, "models": names}) if self.path == "/health" else self.answer(404)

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
                    try:
                        text = codex_answer(codex, instructions, prompt) if chosen == CODEX and codex else answer_once(claude, run, instructions, prompt)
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
                if chosen != CODEX:
                    threading.Thread(target=make_ready, args=(claude, run, instructions), daemon=True).start()
                return self.answer(200, {"ok": True})
            try:
                if chosen == CODEX and codex:
                    return self.answer(200, {"reply": codex_answer(codex, instructions + RULE, conversation(history))})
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
