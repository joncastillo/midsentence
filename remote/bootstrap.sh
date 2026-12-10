#!/usr/bin/env bash
# onstart script for the Vast instance. Must stay under 4048 characters (Vast's onstart limit).
# Phase 2 scope: make the container env visible to SSH sessions and prepare the work dir.
# Phase 3 extends this (via scripts uploaded over SSH) to download weights and start Sophon.
env | grep -E '^(CONTAINER_|VAST_|GPU_COUNT|PUBLIC_IPADDR)' >> /etc/environment
mkdir -p /root/midsentence /workspace
date -u +%FT%TZ > /root/midsentence/boot_time
touch /tmp/midsentence_heartbeat
