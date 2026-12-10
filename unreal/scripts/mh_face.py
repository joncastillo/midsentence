"""Reshape a MetaHuman character's face by moving its sculpting landmarks.

Run: .\\unreal\\mh.ps1 mh_face.py -Character=/Game/Interviewers/X/MHC_X [-Edits=<abs path to face.json>]
Always writes Saved/mh_face/<asset>.landmarks.json (index -> x,y,z in cm, before the edit).
face.json: {"moves": [{"select": {"x": [lo, hi], "y": [lo, hi], "z": [lo, hi]}, "delta": [dx, dy, dz], "mirror": true}]}
  select = box in landmark space (any axis optional); mirror = also apply to the other side with dx negated.
Coordinates are those returned by get_face_landmarks; check the dump for which axis is which before editing.
"""
import json
import os

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
CHAR = params["Character"]
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
c = unreal.load_asset(CHAR)
out_dir = os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), "mh_face")
os.makedirs(out_dir, exist_ok=True)

if not sub.try_add_object_to_edit(c):
    raise RuntimeError("cannot open character for editing")
report = {"character": CHAR}
try:
    lm = sub.get_face_landmarks(character=c)
    pts = [[round(v.x, 3), round(v.y, 3), round(v.z, 3)] for v in lm]
    report["landmarks"] = pts
    if params.get("Edits"):
        with open(params["Edits"], encoding="utf-8") as f:
            edits = json.load(f)
        deltas = {}

        def inside(p, sel):
            return all(sel[a][0] <= p[i] <= sel[a][1] for i, a in enumerate("xyz") if a in sel)

        for m in edits["moves"]:
            for i, p in enumerate(pts):
                d = m["delta"]
                if "indices" in m:          # explicit landmark numbers; "mirror_indices" get dx negated
                    hit, mirrored = i in m["indices"], i in m.get("mirror_indices", [])
                else:
                    hit = inside(p, m["select"])
                    mirrored = m.get("mirror") and inside([-p[0], p[1], p[2]], m["select"]) and not hit
                if hit or mirrored:
                    cur = deltas.get(i, [0.0, 0.0, 0.0])
                    deltas[i] = [cur[0] + (-d[0] if mirrored else d[0]), cur[1] + d[1], cur[2] + d[2]]
        idx = sorted(deltas)
        if idx:
            sub.translate_face_landmarks(character=c, landmark_indices=idx, deltas=[unreal.Vector(*deltas[i]) for i in idx])
            sub.commit_face_state(character=c)
        report["moved"] = {str(i): deltas[i] for i in idx}
finally:
    if sub.is_object_added_for_editing(c):
        sub.remove_object_to_edit(c)
    if params.get("Edits"):
        unreal.EditorAssetLibrary.save_asset(CHAR.split(".")[0])
with open(os.path.join(out_dir, f"{c.get_name()}.landmarks.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, indent=1)
