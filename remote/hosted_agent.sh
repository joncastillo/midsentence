#!/bin/bash
# Runs ON a machine the site rented. Every 20 seconds it tells the site what the machine is doing; the site's "ok" is the
# heartbeat for watchdog.sh. If the site says this machine is no longer wanted (410), or cannot be reached for 10 minutes,
# the watchdog destroys the machine with the per-instance key Vast gave it. Needs MS_SITE and MS_REPORT_KEY.
DIR=/root/midsentence; M=/root/Sophon-Realtime-v2-29B
while true; do
  stage=$(cat "$DIR/stage" 2> /dev/null || echo starting)
  bytes=$(du -sb "$M" 2> /dev/null | cut -f1)
  code=$(curl -s -o /dev/null -w '%{http_code}' -m 15 -X POST -H "Authorization: Bearer $MS_REPORT_KEY" -H 'Content-Type: application/json' \
    -d "{\"stage\":\"$stage\",\"bytes\":${bytes:-0}}" "$MS_SITE/api/machine/report")
  if [ "$code" = 200 ]; then touch /tmp/midsentence_heartbeat
  elif [ "$code" = 410 ]; then touch -d '2 hours ago' /tmp/midsentence_heartbeat; fi
  sleep 20
done