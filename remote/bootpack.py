#!/usr/bin/env python3
"""Unpacks a ready-made part of a rented machine (user, 2026-12-13: "create the image and upload to r2", "ensure it is used
everytime for interviews") from the site's bucket midsentence-boot, in place of installing and downloading it.

    python3 bootpack.py <name> [task file]

Reads MS_SITE and MS_REPORT_KEY from the environment and $DIR/packs/manifest.json (fetched once by remote/companion.sh).
A pack is a tar.zst in one R2 object (the manifest allows several parts, fed in order). It is fetched in 16 MiB ranges by
16 streams at once and fed in order to `zstd -d | tar -x -C /`, so nothing but the
unpacked files touches the disk. Each part's sha256 is checked as it passes (zstd checks its own frames too). On any
failure the pack's paths are removed and the exit code is 1: companion.sh then installs and downloads as before.
Writes $DIR/packs/<name>.ok on success, and "<text>, x of y GB" to the task file while it runs (hosted_agent.sh reports it).
"""
from __future__ import annotations

import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
from collections import deque
from concurrent.futures import ThreadPoolExecutor

DIR = "/root/midsentence"
PIECE = 16 << 20   # bytes a request
STREAMS = 16
AHEAD = 48         # pieces held in memory at most (768 MiB)


def fetch(url: str, key: str, start: int, length: int) -> bytes:
    last: Exception | None = None
    for attempt in range(6):
        try:
            req = urllib.request.Request(url, headers={"Authorization": f"Bearer {key}", "Range": f"bytes={start}-{start + length - 1}",
                                                       # Cloudflare refuses Python-urllib's own agent with 403 (seen on the first rental, 2026-12-13)
                                                       "User-Agent": "midsentence-machine/1"})
            with urllib.request.urlopen(req, timeout=120) as r:
                data = r.read()
            if len(data) != length:
                raise OSError(f"short read {len(data)} of {length}")
            return data
        except urllib.error.HTTPError as e:
            if 400 <= e.code < 500:   # no such pack, or this machine is not a rental: asking again will not help
                raise OSError(f"range {start}+{length}: {e}") from None
            last = e
            time.sleep(2 + attempt * 3)
        except Exception as e:   # noqa: BLE001 - network failures are retried, then reported
            last = e
            time.sleep(2 + attempt * 3)
    raise OSError(f"range {start}+{length}: {last}")


def remove(path: str) -> None:
    """A pack's path, folder or single file (the Hugging Face cache keeps big files in a shared blob store)."""
    if os.path.isdir(path) and not os.path.islink(path):
        shutil.rmtree(path, ignore_errors=True)
    elif os.path.lexists(path):
        os.unlink(path)


def main() -> int:
    name = sys.argv[1]
    task = sys.argv[2] if len(sys.argv) > 2 else ""
    site, key = os.environ["MS_SITE"].rstrip("/"), os.environ["MS_REPORT_KEY"]
    manifest = json.load(open(f"{DIR}/packs/manifest.json"))
    pack = next(p for p in manifest["packs"] if p["name"] == name)
    text = open(task).read().strip() if task and os.path.exists(task) else ""
    total = sum(p["bytes"] for p in pack["parts"])
    jobs = []   # (part index, url, offset, length)
    for i, part in enumerate(pack["parts"]):
        url = f"{site}/api/machine/pack/{part['key']}"
        jobs += [(i, url, o, min(PIECE, part["bytes"] - o)) for o in range(0, part["bytes"], PIECE)]
    for path in pack["paths"]:   # a fresh copy: nothing half made from an earlier try
        remove(path)
    zstd = subprocess.Popen(["zstd", "-dc", "-T0"], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    tar = subprocess.Popen(["tar", "-x", "-C", "/", "-f", "-"], stdin=zstd.stdout)
    assert zstd.stdout is not None and zstd.stdin is not None
    zstd.stdout.close()
    done, began = 0, time.time()
    ok = False
    try:
        with ThreadPoolExecutor(STREAMS) as pool:
            hashes = [hashlib.sha256() for _ in pack["parts"]]
            seen = [0] * len(pack["parts"])
            last = 0.0
            # A window of AHEAD pieces in flight or waiting, consumed in order; the next is asked for as one is used.
            window = deque(pool.submit(fetch, j[1], key, j[2], j[3]) for j in jobs[:AHEAD])
            try:
                for n, j in enumerate(jobs):
                    data = window.popleft().result()
                    if n + AHEAD < len(jobs):
                        k = jobs[n + AHEAD]
                        window.append(pool.submit(fetch, k[1], key, k[2], k[3]))
                    i = j[0]
                    hashes[i].update(data)
                    seen[i] += len(data)
                    if seen[i] == pack["parts"][i]["bytes"] and hashes[i].hexdigest() != pack["parts"][i]["sha256"]:
                        raise OSError(f"part {pack['parts'][i]['key']}: sha256 differs")
                    zstd.stdin.write(data)
                    done += len(data)
                    if task and time.time() - last > 5:
                        last = time.time()
                        with open(task, "w") as f:
                            f.write(f"{text}, {done / 1e9:.1f} of {total / 1e9:.1f} GB\n")
            finally:   # a failure stops the pieces not yet started
                for f in window:
                    f.cancel()
        zstd.stdin.close()
        ok = zstd.wait() == 0 and tar.wait() == 0
        if not ok:
            raise OSError(f"unpack failed: zstd {zstd.returncode}, tar {tar.returncode}")
    except Exception as e:   # noqa: BLE001
        print(f"pack {name}: {e}", file=sys.stderr)
        for p in (zstd, tar):
            p.kill()
        for path in pack["paths"]:
            remove(path)
        return 1
    secs = time.time() - began
    print(f"pack {name}: {total / 1e9:.2f} GB in {secs:.0f} s ({total * 8 / secs / 1e6:.0f} Mb/s)")
    open(f"{DIR}/packs/{name}.ok", "w").write(f"{int(time.time())}\n")
    return 0


if __name__ == "__main__":
    sys.exit(main())
