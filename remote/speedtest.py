#!/usr/bin/env python3
"""Sustained download test, run ON the rented instance. Standard library only, so it starts instantly.

Downloads byte ranges of the real model weights from Hugging Face over N parallel streams, discards the data,
and prints one JSON line per second: {"t": 3, "bytes": 61234567}. Ends with {"done": true, "target": ...}.

    python3 speedtest.py --repo adventists-ai/Sophon-Realtime-v2-29B --streams 8 --duration 45
    python3 speedtest.py --url https://speed.cloudflare.com/__down?bytes=2000000000 --duration 8   # cross-check
"""
import argparse
import json
import os
import sys
import threading
import time
import urllib.request

UA = {"User-Agent": "midsentence-speedtest/1"}


def largest_files(repo: str, token: str) -> list[tuple[str, int]]:
    req = urllib.request.Request(f"https://huggingface.co/api/models/{repo}/tree/main?recursive=1", headers=UA)
    if token:
        req.add_header("Authorization", f"Bearer {token}")
    items = json.load(urllib.request.urlopen(req, timeout=20))
    files = [(f"https://huggingface.co/{repo}/resolve/main/{i['path']}", int(i.get("size") or 0))
             for i in items if i.get("type") == "file"]
    return sorted(files, key=lambda f: -f[1])


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--repo")
    ap.add_argument("--url")
    ap.add_argument("--streams", type=int, default=8)
    ap.add_argument("--duration", type=int, default=45)
    a = ap.parse_args()
    token = os.environ.get("HF_TOKEN", "")

    if a.url:
        targets = [(a.url, 0)]
    else:
        targets = [f for f in largest_files(a.repo, token) if f[1] > 256 << 20][:8]
        if not targets:
            print(json.dumps({"error": "no large files found in repo"}))
            return 2

    counter = [0]
    lock = threading.Lock()
    stop = threading.Event()

    def worker(i: int) -> None:
        url, size = targets[i % len(targets)]
        # Spread streams across each file so they do not all hit the same cached prefix.
        offset = (size // a.streams) * i if size else 0
        while not stop.is_set():
            req = urllib.request.Request(url, headers=UA)
            if size:
                req.add_header("Range", f"bytes={offset}-")
            if token and "huggingface.co" in url:
                req.add_header("Authorization", f"Bearer {token}")
            try:
                with urllib.request.urlopen(req, timeout=20) as r:
                    while not stop.is_set():
                        chunk = r.read(1 << 20)
                        if not chunk:
                            break
                        with lock:
                            counter[0] += len(chunk)
            except Exception as e:  # noqa: BLE001 - report and retry; a flaky stream is itself a result
                print(json.dumps({"warn": str(e)[:120]}), flush=True)
                time.sleep(0.5)
            offset = 0

    for i in range(a.streams):
        threading.Thread(target=worker, args=(i,), daemon=True).start()

    last = 0
    for t in range(a.duration):
        time.sleep(1)
        with lock:
            now = counter[0]
        print(json.dumps({"t": t, "bytes": now - last}), flush=True)
        last = now
    stop.set()
    print(json.dumps({"done": True, "target": a.url or a.repo, "total_bytes": last}), flush=True)
    return 0


if __name__ == "__main__":
    sys.exit(main())
