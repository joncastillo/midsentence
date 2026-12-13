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
  # What is running right now (user, 2026-12-12): companion.sh keeps one file a job in $DIR/tasks; the duplex model reports
  # its own stage. The big downloads get their size so far.
  gb() { awk -v b="${1:-0}" 'BEGIN { printf "%.1f", b / 1e9 }'; }
  detail=""
  for f in "$DIR"/tasks/*; do
    [ -f "$f" ] || continue
    t=$(head -c 120 "$f")
    [ "$(basename "$f")" = face ] && t="$t, $(gb "$face") of 8.5 GB"
    detail="$detail${detail:+; }$t"
  done
  ds=$(cat "$DIR/duplex/stage" 2> /dev/null)
  if [ -n "$ds" ] && [ "$ds" != ready ]; then
    t="duplex voice model: $ds"
    case "$ds" in downloading*|installing*) t="$t, $(gb "$(du -sb /root/sophon 2> /dev/null | cut -f1)") GB so far" ;; esac
    detail="$detail${detail:+; }$t"
  fi
  case "$stage" in failed*) detail=$(cat "$DIR/why" 2> /dev/null) ;; esac   # why it failed, for the page
  detail=$(printf '%s' "$detail" | tr -d '"\\' | tr '\n\r\t' '   ')
  # Splat training counts as use (user, 2026-12-13): the companion writes what it is training here, so the idle rule
  # does not destroy a machine that is working with no page open.
  busy=$(head -c 120 "$DIR/busy" 2> /dev/null | tr -d '"\\' | tr '\n\r\t' '   ')
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 -X POST -H "Authorization: Bearer $MS_REPORT_KEY" -H 'Content-Type: application/json' \
    -d "{\"stage\":\"$stage\",\"bytes\":${bytes:-0},\"face_bytes\":${face:-0},\"face\":\"$(cat "$DIR/face_stage" 2> /dev/null)\",\"detail\":\"$detail\",\"busy\":\"$busy\"}" "$MS_SITE/api/machine/report")
  if [ "$code" = 200 ]; then touch /tmp/midsentence_heartbeat
  elif [ "$code" = 410 ]; then touch -d '2 hours ago' /tmp/midsentence_heartbeat; fi
  sleep 20
done