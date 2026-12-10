"""Fit a MetaHuman character's head to a target mesh (vertices already in the character's space, cm).

    mh.ps1 mh_conform.py -Source=/Game/Interviewers/Sienna/MHC_Sienna -Name=SiennaC -Target=<face_target.json>

Duplicates Source to /Game/Interviewers/<Name>/MHC_<Name>, runs conform_to_target_meshes (head only) and saves.
The target JSON holds {"vertices": [[x, y, z]...], "triangles": [[a, b, c]...]}; x = her left, y = forward, z = up.
Report: Saved/mh_conform_<Name>.json (landmarks before and after, so the size of the change is visible).
"""
import json
import traceback

import unreal

params = {}
for token in unreal.SystemLibrary.get_command_line().split():
    if token.startswith("-") and "=" in token:
        key, value = token[1:].split("=", 1)
        params[key] = value.strip('"')

NAME = params["Name"]
SOURCE = params["Source"]
TARGET = params["Target"]
ITER = int(params.get("Iterations", "0"))
REG = float(params.get("Regularization", "-1"))
DEST_DIR = f"/Game/Interviewers/{NAME}"
DEST = f"{DEST_DIR}/MHC_{NAME}"
report = {"name": NAME, "steps": []}
sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)


def landmarks(character):
    return [[round(p.x, 3), round(p.y, 3), round(p.z, 3)] for p in sub.get_face_landmarks(character=character)]


try:
    if unreal.EditorAssetLibrary.does_asset_exist(DEST):
        unreal.EditorAssetLibrary.delete_asset(DEST)
    character = unreal.EditorAssetLibrary.duplicate_asset(SOURCE, DEST)
    if character is None:
        raise RuntimeError(f"could not duplicate {SOURCE}")
    data = json.load(open(TARGET, encoding="utf-8"))
    vertices = [unreal.Vector3f(*v) for v in data["vertices"]]
    indices = [i for tri in data["triangles"] for i in tri]
    report["target"] = {"vertices": len(vertices), "triangles": len(indices) // 3}

    if not sub.try_add_object_to_edit(character):
        raise RuntimeError("character could not be opened for editing")
    try:
        report["before"] = landmarks(character)
        conform = unreal.ConformTargetParams()
        mesh = conform.conform_target_mesh
        mesh.target_parts_type = unreal.TargetPartsType.HEAD_ONLY
        mesh.head_vertices = vertices
        mesh.head_vertex_indices = indices
        conform.conform_target_mesh = mesh
        conform.auto_solve = True
        settings = conform.body_conform_solve_settings
        if ITER:
            settings.face_iterations = ITER
        if REG >= 0:
            schedule = settings.model_regularization
            schedule.start = REG
            schedule.end = REG
            settings.model_regularization = schedule
        conform.body_conform_solve_settings = settings

        key = unreal.MetaHumanCharacterTargetMeshKey()
        holder = params.get("KeyMesh", "/Engine/BasicShapes/Sphere")
        key.head_mesh = unreal.load_asset(holder)
        ok = sub.conform_to_target_meshes(character, key, conform)
        report["steps"].append({"step": "conform", "ok": bool(ok)})
        if not ok:
            raise RuntimeError("conform_to_target_meshes returned false")
        try:
            sub.commit_posed_state_as_a_pose(character, key)
            report["steps"].append({"step": "commit_posed_state", "ok": True})
        except Exception as exc:  # head-only conforms may not have a posed body state
            report["steps"].append({"step": "commit_posed_state", "ok": False, "error": str(exc)[:300]})
        sub.commit_face_state(character=character)
        report["after"] = landmarks(character)
        moves = [sum((a - b) ** 2 for a, b in zip(p, q)) ** 0.5 for p, q in zip(report["before"], report["after"])]
        report["moved_cm"] = {"max": round(max(moves), 3), "mean": round(sum(moves) / len(moves), 3)}
    finally:
        if sub.is_object_added_for_editing(character):
            sub.remove_object_to_edit(character)
    unreal.EditorAssetLibrary.save_asset(DEST, only_if_is_dirty=False)
    report["steps"].append({"step": "save", "ok": True})
except Exception as exc:
    report["error"] = f"{exc}\n{traceback.format_exc()}"[:2000]

path = unreal.Paths.project_saved_dir() + f"mh_conform_{NAME}.json"
with open(path, "w", encoding="utf-8") as handle:
    json.dump(report, handle, indent=1)
unreal.log(f"mh_conform: report {path}")
