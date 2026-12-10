"""Wire NVIDIA Audio2Face into an assembled MetaHuman's face animation blueprint.

Run: .\\unreal\\mh.ps1 mh_wire_ace.py -Name=Sienna [-Mode=dump|wire]
  dump: write the animation graphs and the character Blueprint's components to Saved/mh_wire_<Name>.txt
  wire: copy ABP_Face to /Game/Interviewers/ABP_Face_ACE (the shared one in /Game/MetaHumans/Common is rewritten by every
        assembly), insert the ACE node + ARKit mapping pose in the copy, and report. Graph edits are done by
        UMidsentenceAnimGraphTools (C++), because Python cannot edit animation graphs.
"""
import os

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
NAME = params.get("Name", "Sienna")
MODE = params.get("Mode", "dump")
FACE_ABP = "/Game/MetaHumans/Common/Face/ABP_Face"
ACE_ABP = "/Game/Interviewers/ABP_Face_ACE"
MAPPING = "/NV_ACE_Reference/mh_arkit_mapping_pose_A2F"
tools = unreal.MidsentenceAnimGraphTools
lines = []

if MODE == "wire":
    if params.get("Rebuild") and unreal.EditorAssetLibrary.does_asset_exist(ACE_ABP):
        unreal.EditorAssetLibrary.delete_asset(ACE_ABP)      # start again from a fresh copy of ABP_Face
    if not unreal.EditorAssetLibrary.does_asset_exist(ACE_ABP):
        unreal.EditorAssetLibrary.duplicate_asset(FACE_ABP, ACE_ABP)
    abp = unreal.load_asset(ACE_ABP)
    lines.append(tools.insert_ace_nodes(abp, unreal.load_asset(MAPPING)))
    unreal.EditorAssetLibrary.save_asset(ACE_ABP)
    lines.append(tools.dump_anim_graphs(abp))
else:
    for path in (FACE_ABP, "/Game/MetaHumans/Common/Face/ABP_Face_PostProcess", "/Game/MetaHumans/Common/Animation/ABP_MH_LiveLink"):
        abp = unreal.load_asset(path)
        lines.append(tools.dump_anim_graphs(abp) if abp else f"missing {path}")

bp = unreal.load_asset(f"/Game/MetaHumans/MHC_{NAME}/BP_MHC_{NAME}")
lines.append(f"--- components of BP_MHC_{NAME} ---")
sds = unreal.get_engine_subsystem(unreal.SubobjectDataSubsystem)
for h in sds.k2_gather_subobject_data_for_blueprint(bp):
    obj = unreal.SubobjectDataBlueprintFunctionLibrary.get_object(sds.k2_find_subobject_data_from_handle(h))
    if not obj:
        continue
    extra = ""
    if isinstance(obj, unreal.SkeletalMeshComponent):
        mesh = obj.get_skeletal_mesh_asset()
        extra = (f" mesh={mesh.get_name() if mesh else None} anim_class={obj.get_editor_property('anim_class')}"
                 f" post_process={mesh.get_editor_property('post_process_anim_blueprint') if mesh else None}")
    lines.append(f"  {obj.get_name()} [{obj.get_class().get_name()}]{extra}")

with open(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), f"mh_wire_{NAME}.txt"), "w", encoding="utf-8") as f:
    f.write("\n".join(lines))
