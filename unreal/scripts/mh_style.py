"""Apply a look (body, skin, eyes, makeup, hair, brows, lashes) to a MetaHuman character asset from a JSON file.

Run: UnrealEditor-Cmd.exe <uproject> -run=pythonscript -script=<this file> -Character=/Game/Interviewers/X/MHC_X -Look=<abs path to look.json>
Writes Saved/mh_style_<asset>.json with what was applied and every parameter each hair item exposes.
"""
import json
import os
import traceback

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
CHAR = params["Character"]
with open(params["Look"], encoding="utf-8") as f:
    LOOK = json.load(f)

sub = unreal.get_editor_subsystem(unreal.MetaHumanCharacterEditorSubsystem)
unreal.AssetRegistryHelpers.get_asset_registry().scan_paths_synchronous(["/MetaHumanCharacter/Optional"], True)
c = unreal.load_asset(CHAR)
report = {"character": CHAR, "steps": []}
GROOMS = "/MetaHumanCharacter/Optional/Grooms/Bindings"


def step(name, fn):
    try:
        report["steps"].append({"step": name, "ok": True, "result": fn()})
    except Exception as e:
        report["steps"].append({"step": name, "ok": False, "error": f"{type(e).__name__}: {e}", "trace": traceback.format_exc()[-500:]})


def color(v):
    return unreal.LinearColor(v[0], v[1], v[2], v[3] if len(v) > 3 else 1.0)


def set_fields(struct, values):
    """Set only the fields named in the look file, so anything unnamed keeps the preset's value."""
    for k, v in values.items():
        cur = struct.get_editor_property(k)
        if isinstance(cur, unreal.LinearColor):
            v = color(v)
        elif isinstance(cur, unreal.EnumBase):
            v = getattr(type(cur), v)
        struct.set_editor_property(k, v)


def body():
    cons = sub.get_body_constraints(character=c, scale_measurement_ranges_with_height=False)
    applied = {}
    for k in cons:
        n = str(k.name)
        if n in LOOK["body"]:
            v = LOOK["body"][n]
            k.is_active = True
            k.target_measurement = v if n == "Height" else unreal.MathLibrary.lerp(k.min_measurement, k.max_measurement, v)
            applied[n] = round(k.target_measurement, 1)
    sub.set_body_constraints(character=c, body_constraints=cons)
    sub.commit_body_state(character=c)
    return applied


def skin():
    s = c.skin_settings
    set_fields(s.skin, LOOK["skin"].get("skin", {}))
    set_fields(s.freckles, LOOK["skin"].get("freckles", {}))
    c.preview_material_type = unreal.MetaHumanCharacterSkinPreviewMaterial.EDITABLE
    sub.commit_skin_settings(c, s)
    return str(c.skin_settings.skin.export_text())[:160]


def eyes():
    e = c.eyes_settings
    for side in (e.eye_left, e.eye_right):
        set_fields(side.iris, LOOK["eyes"])
    sub.commit_eyes_settings(character=c, eyes_settings=e)
    return str(c.eyes_settings.eye_left.iris.export_text())[:200]


def makeup():
    m = c.makeup_settings
    for part in ("foundation", "eyes", "blush", "lips"):
        if part in LOOK["makeup"]:
            set_fields(getattr(m, part), LOOK["makeup"][part])
    sub.commit_makeup_settings(character=c, makeup_settings=m)
    return str(c.makeup_settings.export_text())[:300]


def grooms():
    """5.8 flow (Epic's test_set_character_instance_params.py): edit the *preview* collection inside the edit scope,
    push it back with on_edit_preview_collection, assemble, then the per-item parameters (hair colour etc.) exist."""
    pc = sub.get_preview_collection(c)
    inst = pc.default_instance
    keys = {}
    for g in LOOK.get("grooms", []):
        wi = unreal.load_asset(f"{GROOMS}/{g['folder']}/{g['item']}.{g['item']}")
        key = pc.try_add_item_from_wardrobe_item(slot_name=g["slot"], wardrobe_item=wi)
        inst.set_single_slot_selection(slot_name=g["slot"], item_key=key)
        keys[g["slot"]] = (key, g)
    sub.on_edit_preview_collection(c)
    sub.assemble_for_preview(character=c)
    out = {}
    for slot, (key, g) in keys.items():
        ps = inst.get_instance_parameters(item_path=unreal.MetaHumanPaletteItemPath(item_key=key))
        T = unreal.MetaHumanCharacterInstanceParameterType
        avail, applied = {}, {}
        for p in ps:
            n = str(p.name)
            avail[n] = (round(p.get_float(), 3) if p.type == T.FLOAT else p.get_bool() if p.type == T.BOOL
                        else [round(x, 3) for x in p.get_color().to_tuple()] if p.type == T.COLOR else str(p.type))
            if n in g.get("params", {}):
                v = g["params"][n]
                if p.type == T.BOOL:
                    p.set_bool(value=bool(v))
                elif p.type == T.COLOR:
                    p.set_color(value=color(v))
                else:
                    p.set_float(value=float(v))
                applied[n] = v
        out[slot] = {"item": g["item"], "applied": applied, "available": avail}
    sub.on_edit_preview_collection(c)
    return out

if not sub.try_add_object_to_edit(c):
    raise RuntimeError("cannot open character for editing")
try:
    if "body" in LOOK:
        step("body", body)
    if "skin" in LOOK:
        step("skin", skin)
    if "eyes" in LOOK:
        step("eyes", eyes)
    if "makeup" in LOOK:
        step("makeup", makeup)
    if LOOK.get("grooms"):
        step("grooms", grooms)
finally:
    if sub.is_object_added_for_editing(c):
        sub.remove_object_to_edit(c)
    step("save", lambda: unreal.EditorAssetLibrary.save_asset(CHAR.split(".")[0]))

with open(os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), f"mh_style_{c.get_name()}.json"), "w", encoding="utf-8") as f:
    json.dump(report, f, indent=1, default=str)

if params.get("QuitWhenDone"):
    unreal.SystemLibrary.quit_editor()
