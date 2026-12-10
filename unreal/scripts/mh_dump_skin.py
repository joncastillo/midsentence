"""Dump the skin, eye and makeup settings of Epic's preset characters, to pick real values for a look file.

Run: .\\unreal\\mh.ps1 mh_dump_skin.py [-Presets=Zuri,Ada]     ->  Saved/mh_preset_skin.json
"""
import json
import os

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
unreal.AssetRegistryHelpers.get_asset_registry().scan_paths_synchronous(["/MetaHumanCharacter/Optional"], True)
root = os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.engine_plugins_dir()),
                    "MetaHuman", "MetaHumanCharacter", "Content", "Optional", "Presets")
names = params["Presets"].split(",") if params.get("Presets") else sorted(f[:-7] for f in os.listdir(root) if f.endswith(".uasset"))
out = {}
for n in names:
    c = unreal.load_asset(f"/MetaHumanCharacter/Optional/Presets/{n}.{n}")
    if not c:
        out[n] = None
        continue
    s = c.skin_settings.skin
    out[n] = {"u": round(s.u, 3), "v": round(s.v, 3), "body_texture_index": s.body_texture_index, "face_texture_index": s.face_texture_index,
              "roughness": round(s.roughness, 3), "iris": str(c.eyes_settings.eye_left.iris.export_text())[:160]}
with open(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), "mh_preset_skin.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, indent=1, default=str)
