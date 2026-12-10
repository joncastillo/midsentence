"""Run MetaHuman's face-contour tracker on square BGRA images (Saved/mh_face/<name>.bgra, 512x512) and dump the curves.

Run: .\\unreal\\mh.ps1 mh_track.py -Images=ref,sienna     ->  Saved/mh_face/<name>.curves.json
Used to compare a reference face with a render of the character, feature by feature.
"""
import json
import os
import traceback

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
DIR = os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), "mh_face")
N = int(params.get("Size", "512"))
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)

for name in params.get("Images", "ref").split(","):
    out = {"image": name}
    try:
        with open(os.path.join(DIR, f"{name}.bgra"), "rb") as f:
            raw = f.read()
        pixels = [unreal.Color(b=raw[i], g=raw[i + 1], r=raw[i + 2], a=255) for i in range(0, N * N * 4, 4)]
        res = sub.track_face_landmarks_from_image(pixels, N, N)
        ok, curves = res if isinstance(res, tuple) else (bool(res), res)
        out["ok"] = bool(ok)
        out["curves"] = {}
        for k, v in dict(curves).items():
            pts = None
            for prop in ("points", "tracking_points", "image_points"):
                try:
                    pts = v.get_editor_property(prop)
                    break
                except Exception:
                    continue
            out["curves"][str(k)] = [[round(p.x, 2), round(p.y, 2)] for p in pts] if pts is not None else str(v.export_text())[:400]
    except Exception as e:
        out["error"] = f"{type(e).__name__}: {e}"
        out["trace"] = traceback.format_exc()[-600:]
    with open(os.path.join(DIR, f"{name}.curves.json"), "w", encoding="utf-8") as f:
        json.dump(out, f, indent=1, default=str)
