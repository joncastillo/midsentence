#!/bin/sh
# The standby database and its private tunnel, on the TX2 (/mnt/sda/midsentence-db). Run again after changing server.py.
# Touches only the two containers and the network named midsentence-*. Secrets: db.env and tunnel.env (mode 600), never printed.
set -eu
cd "$(dirname "$0")"
umask 077
mkdir -p data
docker network inspect midsentence-db >/dev/null 2>&1 || docker network create --subnet 172.29.87.0/24 midsentence-db >/dev/null
docker rm -f midsentence-db midsentence-db-tunnel >/dev/null 2>&1 || true
docker run -d --name midsentence-db --restart unless-stopped --network midsentence-db --ip 172.29.87.2 \
  --user "$(id -u):$(id -g)" --read-only --tmpfs /tmp --cap-drop ALL --security-opt no-new-privileges \
  --memory 384m --log-opt max-size=5m --log-opt max-file=2 --env-file db.env \
  -v "$PWD/app:/app:ro" -v "$PWD/data:/data" python:3.11-slim python -u /app/server.py
[ -s tunnel.env ] || { echo 'No tunnel.env: the database runs without its tunnel'; exit 0; }
docker run -d --name midsentence-db-tunnel --restart unless-stopped --network midsentence-db \
  --user "$(id -u):$(id -g)" --read-only --cap-drop ALL --security-opt no-new-privileges \
  --memory 256m --log-opt max-size=5m --log-opt max-file=2 --env-file tunnel.env \
  cloudflare/cloudflared:2026.12.2 tunnel --no-autoupdate run
