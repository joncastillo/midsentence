#!/bin/bash
# Sets up Sophon-Realtime v2 (29B) on a rented machine and connects it to the site, with no public port:
#   model (127.0.0.1:8100; it also takes 8101 and 8102 for its two parts) <- gate.py (127.0.0.1:8001, per-rental token) <- cloudflared (named tunnel, dials out).
# Needs GATE_TOKEN and TUNNEL_TOKEN in the environment. Progress is one line in $DIR/stage (read by the renting side):
#   installing | downloading models | loading the model | ready | failed: <what>
set -u
DIR=/root/midsentence; M=/root/Sophon-Realtime-v2-29B; REPO=adventists-ai/Sophon-Realtime-v2-29B
say() { echo "$1" > "$DIR/stage"; echo "== $1 ($(date -u +%H:%M:%S))"; }
fail() { say "failed: $1"; exit 1; }
[ ${#GATE_TOKEN} -ge 24 ] || fail "no gate token"; [ -n "${TUNNEL_TOKEN:-}" ] || fail "no tunnel token"
say "installing"
export PATH="$HOME/.local/bin:$PATH" UV_HTTP_TIMEOUT=300
try() { for i in 1 2 3 4 5; do "$@" && return 0; sleep 10; done; return 1; }   # package servers time out on slow hosts
command -v uv > /dev/null || curl -LsSf https://astral.sh/uv/install.sh | sh || fail "uv"
[ -d /root/venv ] || uv venv --python 3.12 /root/venv || fail "venv"
. /root/venv/bin/activate
try uv pip install vllm==0.30.0 --torch-backend=auto || fail "vllm"
try uv pip install vllm-omni==0.30.0 || fail "vllm-omni"
try uv pip install duplexjev-vllm==0.6.0 aiohttp numpy "huggingface_hub[cli]" || fail "duplexjev"
# The install pulls the newest CUDA compiler (13.5 on 2026-12-11) while torch ships older headers (13.2); the voice model's
# start-up build then stops with "CUDA compiler and CUDA toolkit headers are incompatible". Pin the compiler to the headers.
H=$(grep -h -o -E "define CUDA_VERSION [0-9]+" /root/venv/lib/python3.12/site-packages/nvidia/cu13/include/*.h 2> /dev/null | head -n 1 | grep -o -E "[0-9]+$")
if [ -n "$H" ]; then CV="$((H / 1000)).$((H % 1000 / 10)).*"; try uv pip install "nvidia-cuda-nvcc==$CV" "nvidia-cuda-crt==$CV" "nvidia-nvvm==$CV" || fail "cuda compiler pin"; fi
command -v cloudflared > /dev/null || { curl -fsSL -o /usr/local/bin/cloudflared https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64 && chmod +x /usr/local/bin/cloudflared; } || fail "cloudflared"
say "downloading models"
# Many files at once: the download is also the speed test, and every byte paid for is kept.
HF_XET_HIGH_PERFORMANCE=1 hf download "$REPO" --local-dir "$M" --max-workers 16 > "$DIR/download.log" 2>&1 || fail "download"
cp "$DIR"/voices/clone_*.wav "$M/voices/" 2> /dev/null     # without her clip the model silently uses its default voice
# Her face installs beside the model from here on (after the download, so it does not disturb the speed measurement).
[ -f "$DIR/face.sh" ] && [ ! -f "$DIR/face_stage" ] && nohup bash "$DIR/face.sh" > "$DIR/face.log" 2>&1 < /dev/null &
say "loading the model"
# 0.78 of the card instead of the default 0.85: at 0.85 the model held 92 of 98 GB and her face (8 GB) had no room.
cd "$M" && nohup bash serve.sh --gpu 0 --port 8100 --thinker-mem 0.78 > "$DIR/serve.log" 2>&1 &
SERVE=$!
for i in $(seq 360); do                                    # up to 30 minutes
  grep -q "is ready: ws://" "$DIR/serve.log" 2> /dev/null && break
  kill -0 $SERVE 2> /dev/null || fail "the model stopped while loading (serve.log)"
  sleep 5
done
grep -q "is ready: ws://" "$DIR/serve.log" || fail "the model did not load in 30 minutes"
GATE_TOKEN="$GATE_TOKEN" nohup python "$DIR/gate.py" --port 8001 --model ws://127.0.0.1:8100 > "$DIR/gate.log" 2>&1 &
TUNNEL_TOKEN="$TUNNEL_TOKEN" nohup cloudflared tunnel --no-autoupdate --logfile "$DIR/tunnel.log" run > /dev/null 2>&1 &
for i in $(seq 30); do grep -q "Registered tunnel connection" "$DIR/tunnel.log" 2> /dev/null && break; sleep 2; done
grep -q "Registered tunnel connection" "$DIR/tunnel.log" || fail "the tunnel did not connect"
say "ready"