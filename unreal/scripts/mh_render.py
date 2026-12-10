"""Render portrait stills of an assembled MetaHuman, to judge the look.

Run through unreal/mh.ps1 (full editor, offscreen): .\\unreal\\mh.ps1 mh_render.py -Name=Sienna [-Wait=90]
Output: Saved/mh_renders/<Name>_portrait.png and <Name>_bust.png
"""
import os
import time

import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
NAME = params.get("Name", "Sienna")
WAIT = float(params.get("Wait", "90"))          # first run compiles shaders and builds hair: give it time
OUT = os.path.join(unreal.Paths.convert_relative_path_to_full(unreal.Paths.project_saved_dir()), "mh_renders")
os.makedirs(OUT, exist_ok=True)

reg = unreal.AssetRegistryHelpers.get_asset_registry()
reg.scan_paths_synchronous(["/Game/MetaHumans"], True)
bps = [a for a in reg.get_assets_by_path("/Game/MetaHumans", recursive=True)
       if str(a.asset_class_path.asset_name) == "Blueprint" and str(a.asset_name).lower() == f"bp_mhc_{NAME}".lower()]
if not bps:
    raise RuntimeError(f"no assembled Blueprint for {NAME} under /Game/MetaHumans")
bp = unreal.load_asset(str(bps[0].package_name))
unreal.log(f"[mh_render] using {bps[0].package_name}")

les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
les.new_level("/Game/Maps/_Preview") if not unreal.EditorAssetLibrary.does_asset_exist("/Game/Maps/_Preview") else les.load_level("/Game/Maps/_Preview")
for a in eas.get_all_level_actors():
    if not isinstance(a, (unreal.WorldSettings, unreal.Brush)):
        try:
            eas.destroy_actor(a)
        except Exception:
            pass


def spawn(cls, loc=(0, 0, 0), rot=(0, 0, 0)):
    return eas.spawn_actor_from_class(cls, unreal.Vector(*loc), unreal.Rotator(roll=rot[0], pitch=rot[1], yaw=rot[2]))


# MetaHumans face +Y. Head centre is roughly 92% of height.
character = eas.spawn_actor_from_object(bp, unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
head_z = 155.0


def rect(loc, yaw, pitch, intensity, w, h, temp):
    l = spawn(unreal.RectLight, loc, (0, pitch, yaw))
    c = l.light_component
    c.set_mobility(unreal.ComponentMobility.MOVABLE)
    c.set_editor_property("intensity_units", unreal.LightUnits.CANDELAS)
    c.set_intensity(intensity)
    c.set_editor_property("source_width", w)
    c.set_editor_property("source_height", h)
    c.set_editor_property("use_temperature", True)
    c.set_editor_property("temperature", temp)
    return l


rect((90, 150, head_z + 45), -120, -18, 240, 120, 120, 5200)     # key: large soft source, camera-left, slightly above
rect((-140, 110, head_z + 5), -40, -2, 70, 160, 160, 6500)        # fill: opposite side, cooler and weaker
rect((-60, -150, head_z + 70), 68, -25, 260, 40, 90, 7000)        # rim: behind, separates hair from the background
sky = spawn(unreal.SkyLight)
sky.light_component.set_mobility(unreal.ComponentMobility.MOVABLE)
sky.light_component.set_editor_property("source_type", unreal.SkyLightSourceType.SLS_SPECIFIED_CUBEMAP)
sky.light_component.set_editor_property("cubemap", unreal.load_asset("/Engine/EngineResources/GrayLightTextureCube"))
sky.light_component.set_intensity(0.6)
wall = spawn(unreal.StaticMeshActor, (0, -260, 150), (90, 0, 0))
wall.static_mesh_component.set_static_mesh(unreal.load_asset("/Engine/BasicShapes/Plane"))
wall.set_actor_scale3d(unreal.Vector(12, 8, 1))
wall.static_mesh_component.set_material(0, unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial"))
pp = spawn(unreal.PostProcessVolume)
pp.set_editor_property("unbound", True)
s = pp.settings
s.set_editor_property("override_auto_exposure_method", True)
s.set_editor_property("auto_exposure_method", unreal.AutoExposureMethod.AEM_MANUAL)
s.set_editor_property("override_auto_exposure_bias", True)
s.set_editor_property("override_auto_exposure_apply_physical_camera_exposure", True)
s.set_editor_property("auto_exposure_apply_physical_camera_exposure", False)    # exposure is then 2^bias and nothing else
s.set_editor_property("auto_exposure_bias", -3.5)
pp.set_editor_property("settings", s)


def set_bias(ev):
    st = pp.settings
    st.set_editor_property("auto_exposure_bias", ev)
    pp.set_editor_property("settings", st)


def camera(dist, z, fov):
    cam = spawn(unreal.CameraActor, (0, dist, z), (0, 0, -90))
    cam.camera_component.set_field_of_view(fov)
    cam.camera_component.set_editor_property("constrain_aspect_ratio", True)
    cam.camera_component.set_editor_property("aspect_ratio", 0.8)
    return cam


BIASES = [float(b) for b in params.get("Bias", "-3.5").split(",")]      # several values = an exposure bracket
portrait, bust = camera(165, head_z + 1, 15.0), camera(200, head_z - 12, 20.0)
shots = [(f"portrait{'' if len(BIASES) == 1 else f'_ev{b:g}'}", portrait, b) for b in BIASES] + [("bust", bust, BIASES[len(BIASES) // 2])]
for cmd in ("r.ForceLOD 0", "r.SkeletalMeshLODBias -5", "r.HairStrands.Enable 1", "r.Streaming.FramesForFullUpdate 1", "r.ScreenPercentage 100"):
    unreal.SystemLibrary.execute_console_command(None, cmd)

state = {"t0": time.time(), "i": 0, "next": WAIT, "handle": None}


def tick(_dt):
    t = time.time() - state["t0"]
    if t < state["next"]:
        return
    if state["i"] < len(shots):
        name, cam, bias = shots[state["i"]]
        set_bias(bias)
        path = os.path.join(OUT, f"{NAME}_{name}.png")
        state["i"] += 1            # advance first: the screenshot call pumps Slate, which re-enters this tick
        state["next"] = t + 10
        unreal.AutomationLibrary.take_high_res_screenshot(1200, 1500, path, camera=cam)
        unreal.log(f"[mh_render] requested {path}")
    else:
        unreal.unregister_slate_post_tick_callback(state["handle"])
        unreal.SystemLibrary.quit_editor()


state["handle"] = unreal.register_slate_post_tick_callback(tick)
