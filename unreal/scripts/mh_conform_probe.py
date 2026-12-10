"""Print the conform-related scripting API (development aid)."""
import unreal

out = []
for name in ("ConformTargetParams", "ConformTargetMesh", "TargetPartsType", "MetaHumanCharacterTargetMeshKey",
             "BodyConformSolveSettings", "FaceConformSolveSettings", "ConformSolveSettings", "FitToTargetOptions",
             "MetaHumanCharacterFitToVerticesParams", "MetaHumanAlignmentOptions", "ImportFromTemplateParams"):
    cls = getattr(unreal, name, None)
    out.append(f"== {name}: {'MISSING' if cls is None else ''}")
    if cls is None:
        continue
    out.extend(f"   {m}" for m in dir(cls) if not m.startswith("_") and m not in dir(unreal.StructBase) + dir(unreal.EnumBase))
    try:
        inst = cls()
        for prop in dir(inst):
            if prop.startswith("_"):
                continue
            try:
                value = inst.get_editor_property(prop)
                out.append(f"   .{prop} = {str(value)[:110]}")
            except Exception:
                pass
    except Exception as exc:
        out.append(f"   (no default instance: {exc})")
sub = unreal.MetaHumanCharacterEditorSubsystem
out.append("== subsystem methods")
for m in dir(sub):
    if any(k in m for k in ("conform", "fit", "import", "mesh_data", "posed", "track", "template")):
        out.append(f"   {m}: {(getattr(sub, m).__doc__ or '').strip()[:900]}")
path = unreal.Paths.project_saved_dir() + "mh_conform_probe.txt"
open(path, "w", encoding="utf-8").write("\n".join(out))
