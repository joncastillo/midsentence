"""Create an interviewer MetaHuman from one of Epic's preset characters, rig it and assemble it into the project.

Run: UnrealEditor-Cmd.exe <uproject> -run=pythonscript -script=<this file> -Preset=Celeste -Name=Celeste [-Steps=copy,textures,rig,build]
Result: Saved/mh_build_<Name>.json (what each step did) and, when it all works, /Game/MetaHumans/<Name>/...
"""
import json
import os
import time
import traceback

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
PRESET = params.get("Preset", "Celeste")
NAME = params.get("Name", PRESET)
STEPS = [s for s in params.get("Steps", "copy,textures,rig,build").split(",") if s]
SRC = f"/MetaHumanCharacter/Optional/Presets/{PRESET}.{PRESET}"
DST_DIR = f"/Game/Interviewers/{NAME}"
DST = f"{DST_DIR}/MHC_{NAME}"

sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
report = {"preset": PRESET, "name": NAME, "steps": [],
          "enums": {n: [m for m in dir(getattr(unreal, n)) if m.isupper()] for n in ("MetaHumanRigType", "MetaHumanDefaultPipelineType", "MetaHumanQualityLevel")}}


def step(name, fn):
    t0 = time.time()
    try:
        r = fn()
        report["steps"].append({"step": name, "ok": True, "seconds": round(time.time() - t0, 1), "result": r})
        return True
    except Exception as e:
        report["steps"].append({"step": name, "ok": False, "seconds": round(time.time() - t0, 1),
                                "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-700:]})
        return False


def flush():
    with open(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), f"mh_build_{NAME}.json"), "w", encoding="utf-8") as f:
        json.dump(report, f, indent=1, default=str)


unreal.AssetRegistryHelpers.get_asset_registry().scan_paths_synchronous(["/MetaHumanCharacter/Optional"], True)

if "copy" in STEPS and not unreal.EditorAssetLibrary.does_asset_exist(DST):
    step("copy_preset", lambda: bool(unreal.EditorAssetLibrary.duplicate_asset(SRC, DST)))
character = unreal.load_asset(DST)
report["character_loaded"] = bool(character)
flush()

if character and sub.try_add_object_to_edit(character):
    try:
        step("state", lambda: {"buildable": sub.can_build_meta_human(character, True),
                               "high_res_textures": bool(character.has_high_resolution_textures)})
        if "textures" in STEPS:
            def textures():
                req = unreal.MetaHumanCharacterTextureRequestParams()
                req.blocking = True
                req.report_progress = False
                sub.request_texture_sources(character, req)
                return {"high_res_textures": bool(character.has_high_resolution_textures)}
            step("download_textures", textures)
            flush()
        if "rig" in STEPS:
            def rig():
                req = unreal.MetaHumanCharacterAutoRiggingRequestParams()
                req.blocking = True
                req.report_progress = False
                req.rig_type = unreal.MetaHumanRigType.JOINTS_AND_BLEND_SHAPES   # full face rig: needed for good lip-sync
                sub.request_auto_rigging(character, req)
                return {"buildable": sub.can_build_meta_human(character, True)}
            step("auto_rig", rig)
            flush()
        if "build" in STEPS:
            def build():
                p = unreal.MetaHumanCharacterEditorBuildParameters()
                p.pipeline_type = unreal.MetaHumanDefaultPipelineType.CINEMATIC
                p.pipeline_quality = unreal.MetaHumanQualityLevel.HIGH
                p.absolute_build_path = "/Game/MetaHumans"
                p.common_folder_path = "/Game/MetaHumans/Common"
                p.enable_wardrobe_item_validation = False
                sub.build_meta_human(character=character, params=p)
                unreal.AssetRegistryHelpers.get_asset_registry().scan_paths_synchronous(["/Game/MetaHumans"], True)
                return sorted(unreal.EditorAssetLibrary.list_assets(f"/Game/MetaHumans/{NAME}", recursive=False))[:20]
            step("build", build)
    finally:
        if sub.is_object_added_for_editing(character):
            sub.remove_object_to_edit(character)
        step("save", lambda: unreal.EditorAssetLibrary.save_directory("/Game", only_if_is_dirty=True, recursive=True))
else:
    report["error"] = "could not open the character for editing"

flush()

if params.get("QuitWhenDone"):
    unreal.SystemLibrary.quit_editor()
