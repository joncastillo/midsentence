"""A splat project carried between the owner's PC and a rented machine (user, 2026-12-13: "id like to rent one for training
splat"). Splat Studio keeps each project in projects/<slug>/; this packs what the other side needs into one tar and
places it there.

PC -> machine (`bundle`, then `receive` on the machine): project.json with every path made relative to the project, the
finished clips (shots.json lists only those: clips are made on the PC), the picture they were made from, the first
frames (where the hair is marked), the starting splat, and for each trained round its splat, checkpoint, scores and
preview with its capture's frames.json and cut-out sheet. A round not trained yet travels as its settings (and its
last checkpoint, so training resumes): the machine cuts it out again from the clips.

Machine -> PC (`results`, then `merge` on the PC): project.json and each trained round's files. Rounds the PC has
already trained are left as they are; the others are copied in and listed.

Paths inside the project are written "@/<relative path>" in the travelling project.json and made absolute again on
arrival. Nothing outside the project folder is read or written, and tar members are checked before anything is placed.
"""
from __future__ import annotations

import hashlib
import io
import json
import os
import re
import shutil
import tarfile
import time
from pathlib import Path
from typing import Any

MARK = "@/"
ROUND_FILES = ("avatar.lsplat", "final.pt", "metrics.json", "test-previews.png", "train.log")
CAPTURE_FILES = ("frames.json", "cutouts.jpg")
SAFE = re.compile(r"^[A-Za-z0-9_][A-Za-z0-9_.-]*(/[A-Za-z0-9_][A-Za-z0-9_.-]*)*$")
SLUG = re.compile(r"^[a-z0-9_]{1,60}$")
PART = 32 << 20    # upload part size (the Worker takes at most 50 MB a request)
MAX_BYTES = 4 << 30   # a project bigger than this is refused (her_v2 with two rounds is about 0.3 GB)


class Refused(Exception):
    """A transfer that cannot go ahead, with a reason the page can show."""


def _read(p: Path, default: Any) -> Any:
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return default


def _write(p: Path, data: Any) -> None:
    tmp = p.with_suffix(p.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2), encoding="utf-8")
    os.replace(tmp, p)


def _clips_dir(folder: Path, data: dict) -> Path:
    return Path(data["clips_dir"]) if data.get("clips_dir") else folder / "clips"


def _round_dir(folder: Path, r: dict) -> Path:
    return Path(r["run_path"]) if r.get("run_path") else folder / "runs" / f"round_{r['n']}"


def _round_key(r: dict) -> str:
    return str(r.get("key") or r.get("clips") or f"round{r['n']}")


def _capture_dir(folder: Path, r: dict) -> Path:
    return Path(r["capture_path"]) if r.get("capture_path") else folder / "capture" / _round_key(r)


def _done(folder: Path, r: dict) -> bool:
    d = _round_dir(folder, r)
    return (d / "avatar.lsplat").is_file() and (d / "final.pt").is_file()


def project_dir(projects: Path, slug: str) -> Path:
    if not SLUG.fullmatch(slug or ""):
        raise Refused("That is not a project name.")
    return projects / slug


class _Tar:
    """A tar being written, with its members' total size kept under MAX_BYTES."""

    def __init__(self, out: Path):
        self.tar = tarfile.open(out, "w")
        self.size = 0

    def file(self, src: Path, name: str) -> None:
        if not src.is_file():
            return
        self.size += src.stat().st_size
        if self.size > MAX_BYTES:
            raise Refused("The project is too large to send (over 4 GB).")
        self.tar.add(str(src), arcname=name, recursive=False)

    def data(self, name: str, raw: bytes) -> None:
        info = tarfile.TarInfo(name)
        info.size, info.mtime, info.mode = len(raw), int(time.time()), 0o644
        self.tar.addfile(info, io.BytesIO(raw))

    def close(self) -> None:
        self.tar.close()


def _relative(path: str, folder: Path, rounds: dict[str, str]) -> str:
    """A path as the other side places it: "base", or "@/<path in the project>"; a round's folder kept elsewhere (an
    imported round's run_path) is mapped to where that round's files travel (runs/round_<n>)."""
    if not path or path == "base":
        return path
    p = Path(path)
    for src, dest in rounds.items():
        try:
            return MARK + (Path(dest) / p.relative_to(src)).as_posix()
        except ValueError:
            continue
    try:
        return MARK + p.relative_to(folder).as_posix()
    except ValueError:
        return path


def bundle(folder: Path, out: Path) -> dict[str, Any]:
    """The project in folder as the machine needs it, written to out (a tar). Returns what went in."""
    data = _read(folder / "project.json", None)
    if not isinstance(data, dict):
        raise Refused("That project has no project.json.")
    clips = _clips_dir(folder, data)
    t = _Tar(out)
    try:
        shots = _read(clips / "shots.json", {}).get("shots", [])
        man = _read(clips / "manifest.json", {"clips": {}})
        done = [s for s in shots if man.get("clips", {}).get(s.get("id"), {}).get("status") == "done" and (clips / f"{s['id']}.mp4").is_file()]
        for s in done:
            t.file(clips / f"{s['id']}.mp4", f"clips/{s['id']}.mp4")
            t.file(clips / "peek" / f"{s['id']}.jpg", f"clips/peek/{s['id']}.jpg")
        t.data("clips/shots.json", json.dumps({**_read(clips / "shots.json", {}), "shots": done}, indent=2).encode())
        t.data("clips/manifest.json", json.dumps(man, indent=2).encode())
        for ref in sorted(clips.glob("reference.*")):
            t.file(ref, f"clips/{ref.name}")
        t.file(clips / "guide.png", "clips/guide.png")
        if (folder / "frames").is_dir():
            for f in sorted((folder / "frames").glob("*.jpg")):
                t.file(f, f"frames/{f.name}")
        base = Path(str(data.get("base") or ""))
        sent = dict(data)
        for k in ("clips_dir", "published", "error", "fails"):
            sent.pop(k, None)
        if base.is_file():
            t.file(base, "base.lsplat")
            sent["base"] = MARK + "base.lsplat"
        rounds_out, moved = [], {}
        for r in data.get("rounds", []):
            moved[str(_round_dir(folder, r))] = f"runs/round_{r['n']}"
        for r in data.get("rounds", []):
            d, cap, key = _round_dir(folder, r), _capture_dir(folder, r), _round_key(r)
            row = {k: v for k, v in r.items() if k not in ("run_path", "capture_path")}
            row["key"] = key
            row["init"] = _relative(str(r.get("init") or "base"), folder, moved)
            if _done(folder, r):
                for name in ROUND_FILES:
                    t.file(d / name, f"runs/round_{r['n']}/{name}")
                if (cap / "frames.json").is_file():
                    for name in CAPTURE_FILES:
                        t.file(cap / name, f"capture/{key}/{name}")
            else:
                t.file(d / "checkpoint.pt", f"runs/round_{r['n']}/checkpoint.pt")   # training resumes from it
                if row["init"].startswith("/") or re.match(r"^[A-Za-z]:", row["init"]):
                    start = Path(row["init"])   # a starting point outside the project: it travels too
                    if start.is_file():
                        t.file(start, f"inits/round_{r['n']}{start.suffix}")
                        row["init"] = MARK + f"inits/round_{r['n']}{start.suffix}"
            rounds_out.append(row)
        sent["rounds"] = rounds_out
        sent["run"] = any(not _done(folder, r) for r in data.get("rounds", []))   # a round to do starts at once there
        sent["sent_at"] = time.time()
        t.data("project.json", json.dumps(sent, indent=2).encode())
        return {"clips": len(done), "rounds": len(rounds_out), "bytes": t.size}
    finally:
        t.close()


def _members(tar: tarfile.TarFile) -> list[tarfile.TarInfo]:
    out = []
    for m in tar.getmembers():
        if not m.isfile() or not SAFE.fullmatch(m.name) or ".." in m.name.split("/"):
            raise Refused(f"The transfer holds something that is not a plain project file: {m.name[:80]}")
        out.append(m)
    return out


def _absolute(value: Any, folder: Path) -> Any:
    return str(folder / value[len(MARK):]) if isinstance(value, str) and value.startswith(MARK) else value


def receive(tar_path: Path, projects: Path, slug: str) -> dict[str, Any]:
    """The machine places a bundle as projects/<slug>. A copy there with trained rounds the bundle lacks is not
    replaced (they would be lost): those are brought to the PC first."""
    folder = project_dir(projects, slug)
    with tarfile.open(tar_path, "r") as tar:
        members = _members(tar)
        incoming = json.loads(tar.extractfile("project.json").read())   # type: ignore[union-attr]
        if folder.exists():
            have = _read(folder / "project.json", {})
            theirs = {r["n"] for r in incoming.get("rounds", [])}
            lost = [r["n"] for r in have.get("rounds", []) if r["n"] not in theirs and _done(folder, r)]
            if lost:
                raise Refused(f"The machine has trained round(s) {', '.join(map(str, lost))} of {slug} that the PC does not have yet. Bring them to the PC first.")
        new = folder.with_name(f".{slug}.incoming")
        shutil.rmtree(new, ignore_errors=True)
        new.mkdir(parents=True)
        for m in members:
            dest = new / m.name
            dest.parent.mkdir(parents=True, exist_ok=True)
            with tar.extractfile(m) as src, open(dest, "wb") as f:   # type: ignore[union-attr]
                shutil.copyfileobj(src, f, 1 << 20)
    data = _read(new / "project.json", {})
    data["base"] = _absolute(data.get("base"), folder)
    for r in data.get("rounds", []):
        r["init"] = _absolute(r.get("init"), folder)
    _write(new / "project.json", data)
    if folder.exists():
        old = folder.with_name(f".{slug}.old")
        shutil.rmtree(old, ignore_errors=True)
        folder.rename(old)
        shutil.rmtree(old, ignore_errors=True)
    new.rename(folder)
    return {"rounds": len(data.get("rounds", [])), "run": bool(data.get("run"))}


def results(folder: Path, out: Path) -> dict[str, Any]:
    """The machine's side of a project for the PC: project.json and every trained round's files."""
    data = _read(folder / "project.json", None)
    if not isinstance(data, dict):
        raise Refused("That project is not on this machine.")
    t = _Tar(out)
    try:
        sent = dict(data)
        sent.pop("published", None)
        sent["base"] = _relative(str(data.get("base") or ""), folder, {})
        rows, trained = [], 0
        for r in data.get("rounds", []):
            row = dict(r)
            row["init"] = _relative(str(r.get("init") or "base"), folder, {})
            if _done(folder, r):
                trained += 1
                row["trained_here"] = True
                for name in ROUND_FILES:
                    t.file(_round_dir(folder, r) / name, f"runs/round_{r['n']}/{name}")
                cap = _capture_dir(folder, r)
                for name in CAPTURE_FILES:
                    t.file(cap / name, f"capture/{_round_key(r)}/{name}")
            rows.append(row)
        sent["rounds"] = rows
        t.data("project.json", json.dumps(sent, indent=2).encode())
        return {"rounds": len(rows), "trained": trained, "bytes": t.size}
    finally:
        t.close()


def merge(tar_path: Path, folder: Path) -> dict[str, Any]:
    """The PC takes the machine's trained rounds into its own copy of the project. A round the PC has trained itself
    is never overwritten; a round the machine trained replaces the PC's untrained one of the same number."""
    if not (folder / "project.json").is_file():
        raise Refused("That project is not on the PC any more.")
    mine = _read(folder / "project.json", {})
    by_n = {r["n"]: r for r in mine.get("rounds", [])}
    added: list[int] = []
    with tarfile.open(tar_path, "r") as tar:
        members = _members(tar)
        theirs = json.loads(tar.extractfile("project.json").read())   # type: ignore[union-attr]
        names = {m.name: m for m in members}
        for r in theirs.get("rounds", []):
            n = int(r["n"])
            if not r.get("trained_here") or (n in by_n and _done(folder, by_n[n])):
                continue
            key = _round_key(r)
            for kind, files, dest in (("runs", ROUND_FILES, folder / "runs" / f"round_{n}"), ("capture", CAPTURE_FILES, folder / "capture" / key)):
                for name in files:
                    m = names.get(f"{kind}/{'round_' + str(n) if kind == 'runs' else key}/{name}")
                    if m is None:
                        continue
                    dest.mkdir(parents=True, exist_ok=True)
                    part = dest / (name + ".part")
                    with tar.extractfile(m) as src, open(part, "wb") as f:   # type: ignore[union-attr]
                        shutil.copyfileobj(src, f, 1 << 20)
                    os.replace(part, dest / name)
            row = {k: v for k, v in r.items() if k not in ("trained_here", "run_path", "capture_path")}
            init = str(row.get("init") or "base")
            if init.startswith(MARK):
                rel = init[len(MARK):]
                m = re.match(r"runs/round_(\d+)/(.+)$", rel)
                prev = by_n.get(int(m.group(1))) if m else None
                row["init"] = str(_round_dir(folder, prev) / m.group(2)) if m and prev else str(folder / rel)
            row["trained_on"] = "rented GPU"
            by_n[n] = row
            added.append(n)
    if added:
        mine["rounds"] = [by_n[n] for n in sorted(by_n)]
        mine.pop("published", None)   # the PC's studio puts the newest round in its viewer
        _write(folder / "project.json", mine)
    return {"added": added}


def sha256(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""):
            h.update(b)
    return h.hexdigest()
