"""The site's standby database (user, 2026-12-22): SQLite copies of its two D1 databases, on the TX2, in Docker.

Three modes, kept in state.json:
  mirror  D1 is in charge; every write it took is repeated here (POST /mirror)
  active  D1 refused (its daily limit); the site reads and writes here (POST /run)
  frozen  the changes are on their way back to D1; reads only

/start copies the files as they stand (the base) before the first write, so /delta can tell exactly which rows changed.
Only the Python standard library. Every request needs the token. Never logs SQL, parameters or rows.
"""
import base64
import hmac
import json
import os
import re
import sqlite3
import sys
import threading
import time
from contextlib import closing
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen

NAMES = ("shared-accounts", "midsentence")
LIMIT = 40 * 1024 * 1024
GAP = 1000  # ids given out here start this far on, so they never meet one D1 gave out that did not reach the copy
SKIP = ("sqlite_", "_cf_", "d1_migrations")
LAST = "midsentence_letters"  # triggers on other tables change its rows, so its own go last
LOCK = threading.RLock()


class Refused(Exception):
    def __init__(self, status, detail):
        super().__init__(detail)
        self.status = status


def quoted(name):
    return '"' + name.replace('"', '""') + '"'


def pack(v):
    return {"b64": base64.b64encode(v).decode()} if isinstance(v, bytes) else v


def unpack(v):
    return base64.b64decode(v["b64"]) if isinstance(v, dict) else v


class Store:
    def __init__(self, folder):
        self.folder = Path(folder)
        self.folder.mkdir(parents=True, exist_ok=True)
        self.note = self.folder / "state.json"
        self.state = json.loads(self.note.read_text()) if self.note.exists() else {"mode": "mirror", "since": "", "stale": ""}

    def path(self, name, base=False):
        if name not in NAMES:
            raise Refused(400, "Unknown database")
        return self.folder / (name + (".base" if base else "") + ".sqlite")

    def save(self, **changes):
        state = {**self.state, **changes}
        partial = self.note.with_suffix(".partial")
        with partial.open("w") as f:
            json.dump(state, f)
            f.flush()
            os.fsync(f.fileno())
        partial.replace(self.note)
        self.state = state

    def open(self, name):
        path = self.path(name)
        if not path.exists():
            raise Refused(503, "The copy has not been loaded")
        db = sqlite3.connect(path, timeout=30, isolation_level=None)
        db.execute("PRAGMA foreign_keys=ON")
        return db

    def need(self, *modes):
        if self.state["mode"] not in modes:
            raise Refused(409, "The copy is in mode " + self.state["mode"])

    def execute(self, name, statements, mirrored=False):
        out = []
        with closing(self.open(name)) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                for s in statements:
                    before = db.total_changes
                    cursor = db.execute(s["sql"], [unpack(p) for p in s.get("params", [])])
                    columns = [c[0] for c in cursor.description or ()]
                    rows = [[pack(v) for v in row] for row in cursor.fetchall()]
                    wrote = db.total_changes != before
                    row_id = db.execute("SELECT last_insert_rowid()").fetchone()[0]
                    changes = db.execute("SELECT changes()").fetchone()[0] if wrote else 0
                    if mirrored and s.get("id") and self.differs(db, s, row_id):
                        raise ValueError("a new row got another id than in D1")
                    out.append({"columns": columns, "rows": rows, "changes": changes, "last_row_id": row_id})
                if self.state["mode"] == "frozen" and db.total_changes:
                    raise Refused(423, "Changes are being moved back to D1")
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise
        return out

    @staticmethod
    def differs(db, s, row_id):
        """Only a table that numbers its own rows for good has ids worth comparing."""
        m = re.match(r'\s*INSERT\s+INTO\s+"?(\w+)', s["sql"], re.I)
        if not m or re.search(r"ON\s+CONFLICT", s["sql"], re.I):
            return False
        made = db.execute("SELECT sql FROM sqlite_master WHERE type='table' AND name=?", [m[1]]).fetchone()
        return bool(made and "AUTOINCREMENT" in made[0].upper() and row_id != s["id"])

    def run(self, body):
        self.need("active", "frozen")
        return {"results": self.execute(body["db"], body["statements"])}

    def mirror(self, body):
        self.need("mirror")
        for group in body["groups"]:
            try:
                self.execute(group["db"], group["statements"], mirrored=True)
            except (sqlite3.Error, ValueError) as error:
                # The copy no longer equals D1: said in /state until it is loaded again
                self.save(stale=time.strftime("%Y-%m-%dT%H:%M:%SZ ", time.gmtime()) + type(error).__name__)
        return {"stale": self.state["stale"]}

    def start(self, _body):
        if self.state["mode"] == "mirror":
            seqs = {}
            for name in NAMES:
                with closing(self.open(name)) as db, closing(sqlite3.connect(self.path(name, True))) as base:
                    db.backup(base)
                    seqs[name] = dict(db.execute("SELECT name, seq FROM sqlite_sequence"))
                    db.execute("UPDATE sqlite_sequence SET seq = seq + ?", [GAP])
            self.save(mode="active", since=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), seqs=seqs)
        return self.public()

    def freeze(self, _body):
        self.need("active", "frozen")
        self.save(mode="frozen")
        return self.public()

    def resume(self, _body):
        self.need("active", "frozen")
        self.save(mode="active")
        return self.public()

    def done(self, _body):
        if self.state["mode"] != "mirror":
            self.need("frozen")
            for name in NAMES:
                with closing(self.open(name)) as db:
                    for table, seq in self.state["seqs"][name].items():
                        top = db.execute(f"SELECT MAX(rowid) FROM {quoted(table)}").fetchone()[0] or 0
                        db.execute("UPDATE sqlite_sequence SET seq = ? WHERE name = ?", [max(seq, top), table])
            self.save(mode="mirror")
        return self.public()

    def delta(self, body):
        """The statements that bring D1 up to this copy: rows gone first, then rows new or changed."""
        self.need("frozen")
        gone, put = [], []
        with closing(self.open(body["db"])) as db:
            db.execute("ATTACH ? AS base", [str(self.path(body["db"], True))])
            tables = [r[0] for r in db.execute("SELECT name FROM main.sqlite_master WHERE type='table'") if not r[0].startswith(SKIP)]
            for table in sorted(tables, key=lambda t: t == LAST):
                info = db.execute(f"PRAGMA main.table_info({quoted(table)})").fetchall()
                columns = [c[1] for c in info]
                keys = [c[1] for c in sorted(info, key=lambda c: c[5]) if c[5]]
                if not keys:
                    raise ValueError(f"{table} has no primary key")
                t, k, every = quoted(table), ", ".join(map(quoted, keys)), ", ".join(map(quoted, columns))
                where = " AND ".join(quoted(c) + " = ?" for c in keys)
                for row in db.execute(f"SELECT {k} FROM base.{t} EXCEPT SELECT {k} FROM main.{t}"):
                    gone.append({"sql": f"DELETE FROM {t} WHERE {where}", "params": [pack(v) for v in row]})
                rest = [quoted(c) for c in columns if c not in keys]
                then = "UPDATE SET " + ", ".join(f"{c} = excluded.{c}" for c in rest) if rest else "NOTHING"
                sql = f"INSERT INTO {t} ({every}) VALUES ({', '.join('?' * len(columns))}) ON CONFLICT ({k}) DO {then}"
                for row in db.execute(f"SELECT {every} FROM main.{t} EXCEPT SELECT {every} FROM base.{t}"):
                    put.append({"sql": sql, "params": [pack(v) for v in row]})
        return {"statements": gone + put}

    def load(self, body):
        """Replace a copy with a D1 export (failover/copy_from_d1.py). Never while the site is running on it."""
        self.need("mirror")
        counts = {}
        for name in NAMES:
            partial = self.path(name).with_suffix(".partial")
            partial.unlink(missing_ok=True)
            with closing(sqlite3.connect(partial, isolation_level=None)) as db:
                script = (Path(body["folder"]) / (name + ".sql")).read_text(encoding="utf8")
                db.executescript("PRAGMA foreign_keys=OFF; BEGIN;" + script + ";COMMIT;")
                if db.execute("PRAGMA integrity_check").fetchone()[0] != "ok" or db.execute("PRAGMA foreign_key_check").fetchall():
                    raise ValueError(name + " failed its checks")
                tables = [r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'") if not r[0].startswith(SKIP)]
                counts[name] = {t: db.execute(f"SELECT COUNT(*) FROM {quoted(t)}").fetchone()[0] for t in tables}
        for name in NAMES:
            self.path(name).with_suffix(".partial").replace(self.path(name))
        self.save(stale="", loaded=time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()))
        return {"rows": counts}

    def public(self, _body=None):
        return {k: self.state.get(k, "") for k in ("mode", "since", "stale", "loaded")}

    def backup(self, keep=7):
        folder = self.folder / "backups"
        folder.mkdir(exist_ok=True)
        for name in NAMES:
            target = folder / f"{name}-{time.strftime('%Y%m%d', time.gmtime())}.sqlite"
            if target.exists() or not self.path(name).exists():
                continue
            partial = target.with_suffix(".partial")
            partial.unlink(missing_ok=True)
            with closing(self.open(name)) as db, closing(sqlite3.connect(partial)) as copy:
                db.backup(copy)
            partial.replace(target)
            for old in sorted(folder.glob(name + "-*.sqlite"))[:-keep]:
                old.unlink()


class Handler(BaseHTTPRequestHandler):
    timeout = 60
    protocol_version = "HTTP/1.1"

    def log_message(self, *_):
        pass

    def reply(self, status, body):
        data = json.dumps(body, separators=(",", ":"), ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        if status >= 400:
            self.close_connection = True
            self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        store = self.server.store
        if not hmac.compare_digest(self.headers.get("Authorization", "").encode(), self.server.token):
            return self.reply(401, {"detail": "Wrong token"})
        actions = {"/state": store.public, "/run": store.run, "/mirror": store.mirror, "/start": store.start, "/freeze": store.freeze,
                   "/resume": store.resume, "/delta": store.delta, "/done": store.done, "/load": store.load}
        action = actions.get(self.path)
        size = int(self.headers.get("Content-Length", 0))
        if not action or size > LIMIT:
            return self.reply(404 if not action else 413, {"detail": "Not available"})
        try:
            body = json.loads(self.rfile.read(size) or b"{}")
            with LOCK:
                answer = action(body)
        except Refused as error:
            return self.reply(error.status, {"detail": str(error)})
        except (sqlite3.Error, sqlite3.Warning, ValueError, KeyError, TypeError, OSError) as error:
            return self.reply(400, {"detail": str(error)})
        self.reply(200, answer)


def serve(folder, token, host="0.0.0.0", port=8790):
    if len(token) < 32:
        raise SystemExit("Set FAILOVER_TOKEN (32 characters or more)")
    server = ThreadingHTTPServer((host, port), Handler)
    server.daemon_threads = True
    server.store = Store(folder)
    server.token = ("Bearer " + token).encode()
    return server


def backups(store):
    while True:
        try:
            with LOCK:
                store.backup()
        except (OSError, sqlite3.Error, Refused) as error:
            print("Backup failed:", type(error).__name__, file=sys.stderr, flush=True)
        time.sleep(3600)


if __name__ == "__main__":
    secret, port = os.environ.get("FAILOVER_TOKEN", ""), int(os.environ.get("FAILOVER_PORT", "8790"))
    if len(sys.argv) > 1:  # inside the container: server.py state | server.py load /data/incoming
        body = json.dumps({"folder": sys.argv[2]} if len(sys.argv) > 2 else {}).encode()
        ask = Request(f"http://127.0.0.1:{port}/{sys.argv[1]}", body, {"Authorization": "Bearer " + secret})
        with urlopen(ask, timeout=300) as r:
            print(r.read().decode())
    else:
        running = serve(os.environ.get("FAILOVER_DATA", "/data"), secret, os.environ.get("FAILOVER_HOST", "0.0.0.0"), port)
        threading.Thread(target=backups, args=(running.store,), daemon=True).start()
        running.serve_forever()
