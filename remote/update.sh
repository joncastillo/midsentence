#!/bin/bash
# Brings a running rented machine to the newest code without renting again (user, 2026-12-13): the companion starts this
# (POST /update from the site) and then stops itself. This waits for it to be gone, fetches the public repository's
# main branch into the app folder, refreshes the app's packages, and starts the companion again the way
# remote/companion.sh did ($DIR/companion_cmd.sh). The tunnel outlives the companion and is adopted by the new one.
#   bash update.sh <companion pid>
DIR=/root/midsentence; APP=/root/app
say() { echo "$1" > "$DIR/stage"; echo "== $1 ($(date -u +%H:%M:%S))"; }
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300
for i in $(seq 60); do kill -0 "$1" 2> /dev/null || break; sleep 1; done
kill -9 "$1" 2> /dev/null
say "updating the machine's software"
cd "$APP" || exit 1
git fetch -q origin && git checkout -q -f -B main origin/main || echo "== the update could not fetch the code; starting what is there"
cp "$APP/remote/splat_setup.sh" "$APP/remote/update.sh" "$DIR/" 2> /dev/null
uv sync --project backend --no-dev > "$DIR/update_sync.log" 2>&1 || echo "== uv sync failed (update_sync.log); starting with what is there"
say "loading the face"
[ -f "$DIR/companion_cmd.sh" ] && exec bash "$DIR/companion_cmd.sh"
exec bash "$DIR/companion.sh"   # set up before companion_cmd.sh existed: the whole set-up again (unpacked packs kept)
