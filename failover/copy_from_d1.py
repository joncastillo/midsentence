"""Load a fresh export of both D1 databases into the standby database on the TX2 (make standby).

Needed once, and again when the Worker's log says the copy is behind D1. An export works even while D1 refuses for its
daily limit. The TX2 refuses the load while the site is running on it. The export holds sign-in data and private
documents: it stays in a temporary folder and is deleted at both ends.
"""
import subprocess
import tempfile
from pathlib import Path

THERE = "/mnt/sda/midsentence-db/data/incoming"
ROOT = Path(__file__).resolve().parent.parent
HOSTED = ROOT / "hosted"
HOST = (ROOT / "data/keys/standby_host.txt").read_text().strip()  # user@address, not in the repository


def run(command, **more):
    subprocess.run(command, check=True, **more)


with tempfile.TemporaryDirectory() as folder:
    for name in ("shared-accounts", "midsentence"):
        # Its output holds a link to the export: not shown
        run(f'npx --no-install wrangler d1 export {name} --remote -y --output "{Path(folder) / (name + ".sql")}"', shell=True, cwd=HOSTED,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    run(["ssh", HOST, f"umask 077; mkdir -p {THERE}"])
    try:
        for name in ("shared-accounts", "midsentence"):
            with open(Path(folder) / f"{name}.sql", "rb") as f:
                run(["ssh", HOST, f"umask 077; cat > {THERE}/{name}.sql"], stdin=f)
        run(["ssh", HOST, "docker exec midsentence-db python /app/server.py load /data/incoming"])
    finally:
        run(["ssh", HOST, f"rm -f {THERE}/shared-accounts.sql {THERE}/midsentence.sql"])
