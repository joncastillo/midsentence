#!/bin/bash
# Clips on a rented splat machine (user, 2026-12-14: "download h3 on demand like with a checkbox"; "reuse whats already in
# r2 like h3 model"): unpacks ComfyUI 0.47.3 (boot pack comfy-env) and fetches MiniMax H3's files through the site
# (/api/machine/model/<key>: kinetic-models, read only, and the turbo LoRA from midsentence-boot), each in 16 byte ranges,
# all beside the unpacking. Run by the companion (clipsetup.py) when "Make clips on this machine" is switched on.
# Exit 3: the bucket has no comfy-env pack. Exit 4: not enough disk ($DIR/clips_failed says how much).
D=${MS_MACHINE_DIR:-/root/midsentence}
C=${MS_COMFY_DIR:-/root/ComfyUI}; M=$C/models
exec 9> "$D/clips_setup.lock"
flock 9
rm -f "$D/clips_failed"
[ -f "$D/clips.ok" ] && [ -f "$C/main.py" ] && exit 0
[ -f "$D/bootpack.py" ] && [ -f "$D/packs/manifest.json" ] || exit 3
grep -q '"name": *"comfy-env"' "$D/packs/manifest.json" || exit 3
mkdir -p "$D/tasks" "$M"
AUTH="Authorization: Bearer $MS_REPORT_KEY"
# key in the site's allow list (machinefiles.ts) and where ComfyUI looks for it
FILES="diffusion_models/minimax_h3_ref2va_pruned_int8_convrot.safetensors:diffusion_models
text_encoders/qwen3vl_32b_minimax_h3_nvfp4_awq.safetensors:text_encoders
vae/minimax_h3_video_vae_fp16.safetensors:vae
vae/minimax_h3_audio_vae_fp32.safetensors:vae
model_patches/minimax_h3_fun_controlnet_union_2.0_pruned_int8_convrot.safetensors:model_patches
models/loras/minimax_h3_ref2v_turbo_4step_v0.1_comfyui_bf16.safetensors:loras"
size_of() { curl -fsSI -m 60 -H "$AUTH" "$MS_SITE/api/machine/model/$1" | tr -d '\r' | awk 'tolower($1) == "content-length:" { v = $2 } END { print v }'; }
# ---- room: what is still to fetch, ComfyUI unpacked (about 9 GB) and 5 GB to spare
total=0; need=0
for f in $FILES; do
  key=${f%%:*}; out=$M/${f##*:}/$(basename "$key")
  s=$(size_of "$key"); [ "${s:-0}" -gt 0 ] 2> /dev/null || { echo "the site did not give $(basename "$key") (refused or missing)" > "$D/clips_failed"; exit 1; }
  total=$((total + s)); [ "$(stat -c %s "$out" 2> /dev/null)" = "$s" ] || need=$((need + s))
done
echo "$total" > "$D/clips_total"
[ -f "$D/packs/comfy-env.ok" ] || need=$((need + 9000000000))
need=$((need + ${MS_CLIPS_SPARE_BYTES:-5000000000}))
free=$(df -B1 --output=avail "$(dirname "$C")" | tail -n 1 | tr -d ' ')
if [ "$free" -lt "$need" ]; then
  echo "not enough disk: $((free / 1000000000)) GB free, $((need / 1000000000)) GB needed (a machine rented for Studio since 2026-12-14 has room)" > "$D/clips_failed"
  exit 4
fi
# ---- ComfyUI, beside the downloads
{ [ -f "$D/packs/comfy-env.ok" ] && exit 0
  echo "clips: unpacking ComfyUI" > "$D/tasks/clips_comfy"
  python3 "$D/bootpack.py" comfy-env "$D/tasks/clips_comfy" >> "$D/packs.log" 2>&1; r=$?
  rm -f "$D/tasks/clips_comfy"; exit $r; } &
U=$!
# ---- H3, one file after another, each in 16 ranged streams
fetch() {   # key out
  local url="$MS_SITE/api/machine/model/$1" out=$2 n=16 size part i s e pids=() ok=1
  size=$(size_of "$1")
  [ "$(stat -c %s "$out" 2> /dev/null)" = "$size" ] && return 0
  mkdir -p "$(dirname "$out")"
  part=$(( (size + n - 1) / n ))
  for i in $(seq 0 $((n - 1))); do
    s=$((i * part)); e=$((s + part - 1)); [ $e -ge $size ] && e=$((size - 1))
    curl -fsS --retry 5 -H "$AUTH" -r "$s-$e" -o "$out.p$i" "$url" & pids+=($!)
  done
  for i in "${pids[@]}"; do wait "$i" || ok=0; done
  [ $ok = 1 ] && for i in $(seq 0 $((n - 1))); do cat "$out.p$i"; done > "$out.part"
  rm -f "$out".p[0-9]*
  [ $ok = 1 ] && [ "$(stat -c %s "$out.part" 2> /dev/null)" = "$size" ] && mv "$out.part" "$out" && return 0
  rm -f "$out.part"; return 1
}
r=0
for f in $FILES; do
  key=${f%%:*}; out=$M/${f##*:}/$(basename "$key")
  echo "clips: downloading $(basename "$key")" > "$D/tasks/clips_h3"
  fetch "$key" "$out" || fetch "$key" "$out" || { echo "could not download $(basename "$key")" > "$D/clips_failed"; r=1; break; }
done
rm -f "$D/tasks/clips_h3"
wait $U || { [ -f "$D/clips_failed" ] || echo "ComfyUI could not be unpacked (packs.log)" > "$D/clips_failed"; r=1; }
[ $r = 0 ] && touch "$D/clips.ok"
exit $r
