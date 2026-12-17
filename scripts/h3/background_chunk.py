"""Submit a Continuum test chunk for the background scene to the owner's ComfyUI (127.0.0.1:8188).

    python scripts/h3/background_chunk.py --guide ms_guide1.mp4 --ref ms_ref_room.png --chunks 1 --name bg_test1

Starts from the saved Continuum workflow of the kinetic project (its API-format workflow.json), swaps in the guide video, one
reference picture (the place), the scene prompt, and the chunk count. Prints the prompt id and waits for the result.
"""
import argparse, copy, json, os, sys, time, urllib.request, uuid
from pathlib import Path

TEMPLATE = Path(r"D:\kinetic-space\projects\20261127-235004-7a1048\video-clips\2567be97b01095e10a41d64b-minimax-h3\h3-native\2ec50e26e50abac502d94e36\workflow.json")
COMFY = os.environ.get("H3_COMFY", "http://127.0.0.1:8189")   # kinetic's H3 ComfyUI (has the Continuum nodes); H3_COMFY points at a rented machine's tunnel

PLACE = (
    "a small, modest, lived-in studio room on an upper floor of a house, where one works and relaxes, about three and a half by four and a "
    "half metres. Two walls, the one ahead and the one on the left, are floor-to-ceiling glass in thin matte black steel frames with a "
    "horizontal transom bar; the glass is real, clear and slightly reflective, with faint reflections of the room and rain running on it. "
    "The ceiling is pale pine planks with narrow battens. The right wall is vertical pine boards in several slightly different warm honey "
    "tones with visible grain, knots and thin shadow gaps. The floor is pine planks running front to back, worn and honey-coloured, with a "
    "small flat grey-brown rug. Under the glass ahead sits a plain pine desk with four thin legs and a black office chair, a flat monitor "
    "with a dim blue-white screen, a keyboard, a mouse, a desktop tower on the floor beside the desk, a white mug, a red notebook and a "
    "small warm desk lamp. A single bed with a grey-blue blanket, a white sheet and a pillow lies along the right wall, with a small pine "
    "nightstand. A small TV with a soft blue glow stands on a low pine stand in front of the glass, facing the bed. Three modern framed "
    "prints of simple colour shapes hang on the pine wall above a short shelf of paperback books. Several green houseplants in plain pots "
    "stand in the glass corner, on the desk and on the TV stand. Beyond the glass the room is high above a dark conifer valley in a storm: "
    "rain-soaked spruce and fir with real needles and branches, thick low mist between the trees, a grey lake and low misty ridges in the "
    "distance, a pole line and a few far cabins with small warm lit windows.")
LOOK = (
    "Shot as a real photograph and real video, cinematic and natural, physically accurate light. The light is dim, cool and overcast, a "
    "heavy storm sky of dark grey cloud coming in soft and even through the glass, with small warm pools of light from the desk lamp, the "
    "TV and the bedside lamp inside. Soft natural shadows, deep wood grain and fine texture on every board, real glass with subtle "
    "reflections, droplets and streaks, real leaves with veins, natural film grain and slight depth of field. Calm, quiet, cosy, "
    "unglamorous and honest. The brightness stays low and steady throughout; there is never direct sunlight, never a bright sun shaft on "
    "the floor, never an overexposed window. Not a render, not a game, not low-poly, not cartoon: real materials, real foliage, real mist.")
SHOT = (
    "The camera is a slow, smooth handheld-steady drift a few centimetres to the right and back again, as <Video 1> shows, and the view "
    "ends exactly where it began. From the first second a steady rain falls outside and rain streaks run down the glass in thin "
    "wandering lines, droplets gathering and sliding. The tall conifers sway gently and unevenly in the wind and their top branches "
    "shiver; the mist drifts slowly across the valley; on the grey lake the rain makes small rings. Around the middle of the shot a "
    "faint distant flash of lightning lights the underside of the clouds for a moment, the room dimming back right after. The desk lamp "
    "and the TV glow stay steady. Nobody is in the room, nothing inside moves except the plants, which stir very slightly. The room "
    "layout, furniture, object counts and light stay exactly as established in <Subject 1>. It is one continuous shot with no cuts. "
    "Textures stay anchored to their surfaces; no flicker, no morphing, no swimming.")


def prompt_for(n_chunks: int) -> str:
    out = []
    for c in range(1, n_chunks + 1):
        out.append(f"[Chunk {c}]\nsubject_definitions:\n<Subject 1> is The Studio, the place in @R1: {PLACE}\n\n"
                   f"detailed_description:\n{LOOK}\n[Shot 1] {SHOT}\n\noverall_soundscape:\nRain on glass, soft wind, distant thunder.\n\n"
                   "non_diegetic_music:\nN/A\n")
    return "\n".join(out)


def post(path, body=None):
    req = urllib.request.Request(COMFY + path, data=json.dumps(body).encode() if body else None, headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:   # ComfyUI explains a refused workflow in the body
        print(e.code, e.read().decode()[:2500]); sys.exit(1)


def upload(path):
    """Sends a file to the ComfyUI's input folder (a rented machine has none of ours)."""
    p = Path(path)
    boundary = uuid.uuid4().hex
    head = (f'--{boundary}\r\nContent-Disposition: form-data; name="image"; filename="{p.name}"\r\nContent-Type: application/octet-stream\r\n\r\n').encode()
    tail = (f'\r\n--{boundary}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--{boundary}--\r\n').encode()
    req = urllib.request.Request(COMFY + "/upload/image", data=head + p.read_bytes() + tail, headers={"Content-Type": f"multipart/form-data; boundary={boundary}"})
    with urllib.request.urlopen(req, timeout=600) as r:
        print("uploaded", p.name, json.load(r), flush=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--guide", required=True)
    appearance = ap.add_mutually_exclusive_group(required=True)
    appearance.add_argument("--ref", help="Room appearance image")
    appearance.add_argument("--guide-only", action="store_true", help="Use the video and text without a still image")
    ap.add_argument("--chunks", type=int, default=1); ap.add_argument("--name", default="bg_test")
    ap.add_argument("--seed", type=int, default=20261215)
    ap.add_argument("--dry", action="store_true")
    ap.add_argument("--export", type=Path, help="Save an API workflow locally without uploading or queuing")
    ap.add_argument("--upload-from", default="", help="a folder holding the guide and reference: sent to the machine first")
    ap.add_argument("--width", type=int, default=0); ap.add_argument("--height", type=int, default=0)  # multiples of 32; 0 keeps the saved 960 x 544
    a = ap.parse_args()
    if a.upload_from and not (a.dry or a.export):
        for n in filter(None, (a.guide, a.ref)):
            upload(Path(a.upload_from) / n)
    w = json.load(open(TEMPLATE, encoding="utf-8")); w = w.get("prompt", w); w = copy.deepcopy(w)
    w["12"]["inputs"]["file"] = a.guide
    for k in ("r2", "r3", "r4", "r5"):
        w.pop(k, None)
    w["r1"]["inputs"]["image"] = a.ref
    ri = w["15"]["inputs"]
    for k in list(ri):
        if k.startswith("reference_image_") and k != "reference_image_1":
            ri.pop(k)
    s = w["7"]["inputs"]
    s.update(chunks=a.chunks, base_seed=a.seed, sequence_prompt=prompt_for(a.chunks), run_name=a.name, show_preview=False)
    if a.guide_only:
        del w["r1"], w["15"], s["reference_images"]
        s["sequence_prompt"] = s["sequence_prompt"].replace(", the place in @R1", "")
    if a.width and a.height:
        s.update(size_source="Manual", width=a.width, height=a.height)
    w["14"]["inputs"]["filename_prefix"] = f"{a.name}/video"
    if a.export:
        a.export.write_text(json.dumps(w, indent=2), encoding="utf-8")
        return
    if a.dry:
        print(json.dumps(w)[:400]); return
    res = post("/prompt", {"prompt": w})
    pid = res["prompt_id"]; print("queued", pid, flush=True)
    t0 = time.time()
    while True:
        h = json.load(urllib.request.urlopen(f"{COMFY}/history/{pid}", timeout=30))
        if pid in h:
            st = h[pid].get("status", {})
            print(st.get("status_str"), round(time.time() - t0), "s"); print(json.dumps(h[pid].get("outputs", {}))[:600])
            for m in st.get("messages", []):
                if m[0] == "execution_error": print(json.dumps(m[1])[:1500])
            return
        time.sleep(10)


main()
