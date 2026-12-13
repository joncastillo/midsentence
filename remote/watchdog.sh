#!/usr/bin/env bash
# Dead-man's switch, run ON the rented instance. The heartbeat file is kept fresh by whoever rented it: the PC app
# touches it every minute over SSH; on a machine the site rented, hosted_agent.sh touches it each time the site answers.
# If it goes stale (laptop closed, app crashed, network drop, the site gone) the instance destroys itself.
#
# Uses CONTAINER_API_KEY, the per-instance key Vast places in every container. The account API key is never
# copied to the host.
#
#   nohup bash watchdog.sh 10 >/var/log/midsentence_watchdog.log 2>&1 &
set -u
TIMEOUT_MIN="${1:-10}"
HEARTBEAT=/tmp/midsentence_heartbeat
touch "$HEARTBEAT"

# SSH sessions do not inherit container env; Vast images export it to /etc/environment.
if [ -z "${CONTAINER_API_KEY:-}" ] && [ -f /etc/environment ]; then
  set -a; . /etc/environment 2>/dev/null; set +a
fi
if [ -z "${CONTAINER_API_KEY:-}" ] || [ -z "${CONTAINER_ID:-}" ]; then
  echo "watchdog: CONTAINER_API_KEY or CONTAINER_ID missing; cannot self-destroy. Exiting."
  exit 3
fi
echo "watchdog: armed for instance $CONTAINER_ID, timeout ${TIMEOUT_MIN} min"

while true; do
  sleep 30
  age=$(( $(date +%s) - $(stat -c %Y "$HEARTBEAT") ))
  if [ "$age" -gt $(( TIMEOUT_MIN * 60 )) ]; then
    echo "watchdog: no heartbeat for ${age}s, destroying instance $CONTAINER_ID"
    for attempt in 1 2 3 4 5; do
      code=$(curl -s -o /tmp/wd_resp -w '%{http_code}' -X DELETE \
        -H "Authorization: Bearer $CONTAINER_API_KEY" \
        "https://console.vast.ai/api/v0/instances/$CONTAINER_ID/")
      echo "watchdog: destroy attempt $attempt -> HTTP $code"
      [ "$code" = "200" ] && exit 0
      sleep 20
    done
    # Destroy refused: stopping at least ends GPU billing (storage keeps billing until the app cleans up).
    curl -s -X PUT -H "Authorization: Bearer $CONTAINER_API_KEY" -H 'Content-Type: application/json' \
      -d '{"state":"stopped"}' "https://console.vast.ai/api/v0/instances/$CONTAINER_ID/"
    exit 1
  fi
done
