# Unreal side

`Midsentence/` is a UE 5.8 C++ project. Status: **source written, not yet compiled** (see "Toolchain" below).

## Layout

- `Midsentence/Plugins/MidsentenceBridge/` — TCP bridge to the backend (`UMidsentenceBridgeSubsystem`) and the voice
  player (`UInterviewerVoiceComponent`). Protocol is documented at the top of `MidsentenceBridgeSubsystem.h` and
  mirrored in `backend/midsentence/avatar/bridge.py`.
- `Midsentence/Source/Midsentence/` — `AInterviewerDirector` (behaviour values for the Animation Blueprint: blink,
  saccades, drift, nods, lean, breathing, interrupted reaction) and a game mode that spawns it.
- `build.ps1`, `run.ps1` — compile and launch.

## Toolchain

UE 5.8.4's build tool refuses MSVC 14.40–14.43. MSVC 14.38 is accepted by the build tool but
fails on an engine header (C7539), so both the editor and game targets need 14.44 or later: update Visual Studio 2022 to 17.14. Close every Unreal 5.8 editor before building:
Live Coding blocks editor builds.

Signalling server: `.\unreal\signalling.ps1` (first run builds it under `vendor/`).

## Audio2Face-3D

Not present yet. NVIDIA's downloads need a developer login. Put these in `vendor/ace/` (git-ignored):

- `nv_ace_reference-ue5.6-v2.5.0rc3.zip` (core plugin with C++ source)
- `ace_2.5_v2.3_a2f_models.zip` (regression models, ~3 GiB VRAM)
- `ace_3.0_a2f_models.zip` (diffusion models, ~4.4 GiB VRAM; optional)

The plugin is built for UE 5.6; it has to be recompiled for 5.8 and may need source fixes. Once it is unpacked to
`Midsentence/Plugins/NV_ACE_Reference/`, `MidsentenceBridge.Build.cs` switches `WITH_ACE` on automatically. The
`WITH_ACE` code path in `InterviewerVoiceComponent.cpp` was written from the 2.4 documentation and has never been compiled.

## Test without the backend

```
.\unreal\run.ps1 -Windowed
uv run --project backend python scripts/avatar_send_wav.py some_clip.wav --interrupt-after 2
```
