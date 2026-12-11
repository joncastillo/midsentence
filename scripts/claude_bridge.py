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
import json
import shutil
import subprocess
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
OPENING = "(The candidate has just joined the call. Greet them in one sentence and ask your first question.)"
RULE = (
    "\n\nYou are given the conversation so far. Write only your next spoken line as the interviewer: "
    "no stage directions, no labels, no markdown."
)

one_at_a_time = threading.Lock()
workdir = Path(tempfile.mkdtemp(prefix="midsentence_bridge_"))  # empty: Claude Code finds no project to read


def next_line(claude: str, model: str, instructions: str, history: list[dict]) -> str:
    if history:
        said = "\n\n".join(f"{'Candidate' if t['role'] == 'candidate' else 'You'}: {t['text']}" for t in history)
        prompt = f"The conversation so far:\n\n{said}\n\nYour next line:"
    else:
        prompt = OPENING
    system = workdir / "system.txt"
    system.write_text(instructions + RULE, encoding="utf-8")
    with one_at_a_time:
        done = subprocess.run(
            [claude, "-p", "--model", model, "--effort", "low", "--system-prompt-file", str(system), "--tools", "",
             "--strict-mcp-config", "--disable-slash-commands", "--no-session-persistence", "--output-format", "json"],
            input=prompt, capture_output=True, text=True, encoding="utf-8", cwd=workdir, timeout=90,
        )
    try:
        out = json.loads(done.stdout)
    except ValueError:
        raise RuntimeError((done.stderr or done.stdout or "Claude Code gave no answer.").strip()[:300]) from None
    if out.get("is_error") or not str(out.get("result", "")).strip():
        raise RuntimeError(str(out.get("result") or "Claude Code gave no answer.")[:300])
    return str(out["result"]).strip()


def make_handler(claude: str, model: str):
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
            self.answer(200, {"ok": True, "model": model}) if self.path == "/health" else self.answer(404)

        def do_POST(self) -> None:
            # A page from any other site could otherwise spend the owner's Claude allowance: no listed Origin, no reply.
            if not self.origin():
                return self.answer(403, {"detail": "This page may not use the bridge."})
            if self.path != "/reply":
                return self.answer(404)
            try:
                size = int(self.headers.get("Content-Length", "0"))
                if not 0 < size <= MAX_BODY:
                    raise ValueError
                body = json.loads(self.rfile.read(size))
                instructions = body["instructions"]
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
            try:
                self.answer(200, {"reply": next_line(claude, model, instructions, history)})
            except subprocess.TimeoutExpired:
                self.answer(504, {"detail": "Claude Code took too long to answer."})
            except RuntimeError as e:
                self.answer(502, {"detail": f"Claude Code could not answer: {e}"})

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
        shutil.rmtree(workdir, ignore_errors=True)


if __name__ == "__main__":
    main()
