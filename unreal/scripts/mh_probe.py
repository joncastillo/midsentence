"""Probe what the MetaHuman scripting API can do in this engine, headless. Writes findings to Saved/mh_probe.json.

Run: UnrealEditor-Cmd.exe <uproject> -run=pythonscript -script=<this file>
"""
import json
import os
import traceback

import unreal

out = {"steps": []}


def step(name, fn):
    try:
        out["steps"].append({"step": name, "ok": True, "result": fn()})
    except Exception as e:  # keep going: the point is to learn which steps work
        out["steps"].append({"step": name, "ok": False, "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-600:]})


sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
out["subsystem"] = bool(sub)
out["subsystem_methods"] = sorted(m for m in dir(sub) if not m.startswith("_"))[:200] if sub else []
PATH, NAME = "/Game/Interviewers/_Probe", "MH_Probe"
state = {}


def create():
    if unreal.EditorAssetLibrary.does_asset_exist(f"{PATH}/{NAME}"):
        unreal.EditorAssetLibrary.delete_asset(f"{PATH}/{NAME}")
    tools = unreal.AssetToolsHelpers.get_asset_tools()
    c = tools.create_asset(asset_name=NAME, package_path=PATH, asset_class=unreal.MetaHumanCharacter,
                           factory=unreal.new_object(type=unreal.MetaHumanCharacterFactoryNew))
    state["c"] = c
    return {"created": bool(c), "props": sorted(p for p in dir(c) if not p.startswith("_"))[:120]}


step("create", create)
c = state.get("c")
if c:
    step("add_to_edit", lambda: sub.try_add_object_to_edit(c))
    step("face_coefficients", lambda: (lambda v: {"count": len(v), "first": [round(x, 3) for x in list(v)[:8]]})(sub.get_face_model_coefficients(character=c)))
    step("face_landmarks", lambda: len(sub.get_face_landmarks(character=c)))
    step("body_constraints", lambda: [{"name": str(k.name), "min": k.min_measurement, "max": k.max_measurement, "target": k.target_measurement, "active": k.is_active}
                                      for k in sub.get_body_constraints(character=c, scale_measurement_ranges_with_height=False)][:40])
    step("skin_settings", lambda: str(c.skin_settings.export_text())[:900])
    step("eyes_settings", lambda: str(c.eyes_settings.export_text())[:500])
    step("head_model_settings", lambda: str(c.head_model_settings.export_text())[:700])
    step("wardrobe_slots", lambda: str(c.internal_collection.get_editor_property("pipeline"))[:300])
    step("can_build", lambda: sub.can_build_meta_human(c, True))
    step("remove_from_edit", lambda: sub.remove_object_to_edit(c))
    step("save", lambda: unreal.EditorAssetLibrary.save_asset(f"{PATH}/{NAME}"))

out["enums"] = {n: [m for m in dir(getattr(unreal, n)) if m.isupper()] for n in
                ("MetaHumanRigType", "MetaHumanDefaultPipelineType", "MetaHumanQualityLevel", "MetaHumanCharacterLipsMakeupType",
                 "MetaHumanCharacterEyeMakeupType", "MetaHumanCharacterBlushMakeupType", "MetaHumanCharacterFrecklesMask") if hasattr(unreal, n)}
out["mh_classes"] = sorted(n for n in dir(unreal) if n.startswith("MetaHuman"))[:260]

dst = os.path.join(unreal.Paths.project_saved_dir(), "mh_probe.json")
with open(dst, "w", encoding="utf-8") as f:
    json.dump(out, f, indent=1, default=str)
unreal.log(f"[mh_probe] wrote {dst}")
