#!/bin/bash
# Runs ON a machine the site rented. Every 20 seconds it tells the site what the machine is doing; the site's "ok" is the
# heartbeat for watchdog.sh. If the site says this machine is no longer wanted (410), or cannot be reached for 10 minutes,
# the watchdog destroys the machine with the per-instance key Vast gave it. Needs MS_SITE and MS_REPORT_KEY.
DIR=/root/midsentence; M=${MS_MODEL_DIR:-/root/Sophon-Realtime-v2-29B}   # MS_MODEL_DIR: what this machine downloads (set by the start-up script)
while true; do
  stage=$(cat "$DIR/stage" 2> /dev/null || echo starting)
  # The downloader gathers pieces in its cache before writing the files, so both places count (seen 2026-12-11: the model
  # folder alone showed 3% while the line was running at 1.6 Gb/s).
  face=$(du -sbc "$M" /root/.cache/huggingface 2> /dev/null | tail -n 1 | cut -f1)
  # The line's speed: every byte this machine has received (user, 2026-12-12: all downloads and package installs run at
  # once from the start, so files on disk would miss the packages). The site uses only the growth since the download began.
  bytes=$(sed 1,2d /proc/net/dev 2> /dev/null | tr ':' ' ' | awk '$1 != "lo" { s += $2 } END { print s + 0 }')
  [ "${bytes:-0}" -gt 0 ] || bytes=$(du -sbc "$M" /root/.cache/huggingface /root/sophon 2> /dev/null | tail -n 1 | cut -f1)
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 -X POST -H "Authorization: Bearer $MS_REPORT_KEY" -H 'Content-Type: application/json' \
    -d "{\"stage\":\"$stage\",\"bytes\":${bytes:-0},\"face_bytes\":${face:-0},\"face\":\"$(cat "$DIR/face_stage" 2> /dev/null)\"}" "$MS_SITE/api/machine/report")
  if [ "$code" = 200 ]; then touch /tmp/midsentence_heartbeat
  elif [ "$code" = 410 ]; then touch -d '2 hours ago' /tmp/midsentence_heartbeat; fi
  sleep 20
done