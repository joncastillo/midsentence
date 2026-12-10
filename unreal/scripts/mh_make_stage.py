"""Build the interview stage map: the interviewer (tagged "Interviewer"), three-point lighting, backdrop and the camera.

Run: .\\unreal\\mh.ps1 mh_make_stage.py -Name=Sienna      ->  /Game/Maps/Interview
AInterviewerDirector attaches Audio2Face to the tagged actor at BeginPlay. DefaultEngine.ini points GameDefaultMap at this map.
"""
import unreal

_, _, params = unreal.SystemLibrary.parse_command_line(unreal.SystemLibrary.get_command_line())
NAME = params.get("Name", "Sienna")
MAP = "/Game/Maps/Interview"
HEAD_Z = 168.0     # eye height of the assembled character

les = unreal.get_editor_subsystem(unreal.LevelEditorSubsystem)
eas = unreal.get_editor_subsystem(unreal.EditorActorSubsystem)
if unreal.EditorAssetLibrary.does_asset_exist(MAP):
    les.load_level(MAP)
else:
    les.new_level(MAP)
for a in eas.get_all_level_actors():
    if not isinstance(a, (unreal.WorldSettings, unreal.Brush)):
        try:
            eas.destroy_actor(a)
        except Exception:
            pass


def spawn(cls, loc=(0, 0, 0), rot=(0, 0, 0)):
    return eas.spawn_actor_from_class(cls, unreal.Vector(*loc), unreal.Rotator(roll=rot[0], pitch=rot[1], yaw=rot[2]))


# MetaHumans face +Y.
character = eas.spawn_actor_from_object(unreal.load_asset(f"/Game/MetaHumans/MHC_{NAME}/BP_MHC_{NAME}"), unreal.Vector(0, 0, 0), unreal.Rotator(0, 0, 0))
character.set_actor_label("Interviewer")
character.tags = [unreal.Name("Interviewer")]


def rect(loc, yaw, pitch, intensity, w, h, temp):
    c = spawn(unreal.RectLight, loc, (0, pitch, yaw)).light_component
    c.set_mobility(unreal.ComponentMobility.MOVABLE)
    c.set_editor_property("intensity_units", unreal.LightUnits.CANDELAS)
    c.set_intensity(intensity)
    c.set_editor_property("source_width", w)
    c.set_editor_property("source_height", h)
    c.set_editor_property("use_temperature", True)
    c.set_editor_property("temperature", temp)


rect((55, 170, HEAD_Z + 40), -108, -14, 260, 170, 170, 5200)     # key: large and nearly frontal (beauty light); a side key carves lines into the face
rect((-130, 130, HEAD_Z - 5), -45, 0, 90, 180, 180, 6200)         # fill: strong enough to lift the shadows under eyes and nose
rect((-70, -150, HEAD_Z + 75), 65, -26, 300, 40, 90, 7200)        # rim: separates hair and shoulders from the backdrop
sky = spawn(unreal.SkyLight).light_component
sky.set_mobility(unreal.ComponentMobility.MOVABLE)
sky.set_editor_property("source_type", unreal.SkyLightSourceType.SLS_SPECIFIED_CUBEMAP)
sky.set_editor_property("cubemap", unreal.load_asset("/Engine/EngineResources/GrayLightTextureCube"))
sky.set_intensity(0.5)
wall = spawn(unreal.StaticMeshActor, (0, -260, 150), (90, 0, 0))
wall.static_mesh_component.set_static_mesh(unreal.load_asset("/Engine/BasicShapes/Plane"))
wall.static_mesh_component.set_material(0, unreal.load_asset("/Engine/BasicShapes/BasicShapeMaterial"))
wall.set_actor_scale3d(unreal.Vector(14, 9, 1))

pp = spawn(unreal.PostProcessVolume)
pp.set_editor_property("unbound", True)
s = pp.settings
for k, v in (("auto_exposure_method", unreal.AutoExposureMethod.AEM_MANUAL), ("auto_exposure_apply_physical_camera_exposure", False),
             ("auto_exposure_bias", -5.5)):
    s.set_editor_property("override_" + k, True)
    s.set_editor_property(k, v)
pp.set_editor_property("settings", s)

# Video-call framing for a 16:9 stream: head and shoulders, eyes on the upper third.
# Her eyes are at z = 168 cm. A 16:9 frame with a 30 degree horizontal FOV at 150 cm spans about 45 cm vertically.
cam = spawn(unreal.CameraActor, (0, 150, 163), (0, 0, -90))
cam.set_actor_label("InterviewCamera")
cam.camera_component.set_field_of_view(30.0)
cam.camera_component.set_editor_property("constrain_aspect_ratio", False)
cam.set_editor_property("auto_activate_for_player", unreal.AutoReceiveInput.PLAYER0)

les.save_current_level()
unreal.log(f"[mh_make_stage] saved {MAP} with {len(eas.get_all_level_actors())} actors")
