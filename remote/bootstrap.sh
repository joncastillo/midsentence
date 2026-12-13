#!/usr/bin/env bash
# onstart script for the Vast instance. Must stay under 4048 characters (Vast's onstart limit).
# Makes the container env visible to SSH sessions and prepares the work dir. The PC app (backend/midsentence/vast/
# manager.py) then uploads remote/ over SSH and runs watchdog.sh and speedtest.py there.
env | grep -E '^(CONTAINER_|VAST_|GPU_COUNT|PUBLIC_IPADDR)' >> /etc/environment
mkdir -p /root/midsentence /workspace
date -u +%FT%TZ > /root/midsentence/boot_time
touch /tmp/midsentence_heartbeat
