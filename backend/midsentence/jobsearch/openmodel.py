"""Open-weight models for the job search (user, 2026-12-19: "a model override setting for job search so we can use open
weight models too"): a model in the Ollama on this computer scores the roles and learns careers-site recipes in place of
Claude Code or Codex. It reads only what the scan hands it: no web search, so careers page lookups and interview research
stay with the companion's writer. Named "ollama:<model>" in the scan's settings."""
from __future__ import annotations

import os
import re
import threading

import httpx

PREFIX = "ollama:"
NAME = re.compile(r"^[\w.\-/]+(:[\w.\-]+)?$")


def root() -> str:
    host = os.environ.get("OLLAMA_HOST", "127.0.0.1:11434")
    return host if host.startswith("http") else f"http://{host}"


def models() -> list[str]:
    """The models Ollama has here, [] when it is not running."""
    try:
        r = httpx.get(f"{root()}/api/tags", timeout=3)
        r.raise_for_status()
        return sorted(str(m.get("name")) for m in r.json().get("models", []) if m.get("name") and "embed" not in str(m.get("name")))
    except (httpx.HTTPError, ValueError):
        return []


def name_of(model: object) -> str:
    """"qwen3:14b" from "ollama:qwen3:14b"; "" when it is not an open model's name."""
    text = str(model or "")
    name = text[len(PREFIX):] if text.startswith(PREFIX) else ""
    return name if NAME.match(name) else ""


_last = threading.local()


def take_usage() -> dict | None:
    """The tokens Ollama counted for the answer this thread just got (it costs nothing), once."""
    u = getattr(_last, "usage", None)
    _last.usage = None
    return u


def answer(name: str, instructions: str, prompt: str, timeout_s: int = 600) -> str:
    body = {"model": name, "stream": False, "think": False, "options": {"temperature": 0.2, "num_ctx": 16384},
            "messages": [{"role": "system", "content": instructions}, {"role": "user", "content": prompt}]}
    r = httpx.post(f"{root()}/api/chat", json=body, timeout=timeout_s)
    if r.status_code == 400 and "think" in r.text:   # a model with no thinking to switch off
        body.pop("think")
        r = httpx.post(f"{root()}/api/chat", json=body, timeout=timeout_s)
    if r.status_code == 404:
        raise RuntimeError(f"Ollama does not have the model {name}.")
    r.raise_for_status()
    got = r.json()
    _last.usage = {"tokens_in": int(got.get("prompt_eval_count") or 0), "tokens_out": int(got.get("eval_count") or 0), "usd": 0.0}
    text = str((got.get("message") or {}).get("content") or "")
    return re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
