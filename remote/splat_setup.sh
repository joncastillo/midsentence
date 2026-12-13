#!/bin/bash
# Splat training on a rented machine (user, 2026-12-13: "id like to rent one for training splat"): unpacks Splat Studio,
# likeness-capture and likeness-splat (their one environment, torch for CUDA 13 with gsplat built for the RTX 4090 / 6000
# Ada and the RTX 5090 / PRO 6000) and the models the cut-out and the training read, from the site's bucket
# (remote/bootpack.py), both packs at once. Run by remote/companion.sh when the machine is rented for splat training, and
# by the companion the first time it is switched to Studio. Exit 3: the bucket has no splat packs (no splat training here).
D=/root/midsentence
exec 9> "$D/splat_setup.lock"
flock 9   # one run at a time; a second one waits, then finds the packs unpacked
ok() { [ -f "$D/packs/$1.ok" ]; }
ok splat-env && ok splat-files && [ -f /root/splat_poc/src/clipgen/splat_studio.py ] && exit 0
[ -f "$D/bootpack.py" ] && [ -f "$D/packs/manifest.json" ] || exit 3
for n in splat-env splat-files; do grep -q "\"name\": *\"$n\"" "$D/packs/manifest.json" || exit 3; done
mkdir -p "$D/tasks"
pids=()
for n in splat-env splat-files; do
  ok "$n" && continue
  { [ $n = splat-env ] && t="splat training: unpacking its environment" || t="splat training: unpacking its models and code"
    echo "$t" > "$D/tasks/pack_$n"
    python3 "$D/bootpack.py" "$n" "$D/tasks/pack_$n" >> "$D/packs.log" 2>&1; r=$?
    rm -f "$D/tasks/pack_$n"; exit $r; } &
  pids+=($!)
done
r=0
for p in "${pids[@]}"; do wait "$p" || r=1; done
mkdir -p /root/splat_poc/projects
exit $r
