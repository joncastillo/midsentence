# Launch the interviewer app headless and stream it with Pixel Streaming 2.
#   .\unreal\run.ps1                      # uses the editor binary in -game mode (no packaging needed)
#   .\unreal\run.ps1 -Windowed            # show a window instead of rendering offscreen
# Start the signalling server first (see unreal/README.md).
param(
    [string]$Engine = $(if ($env:MIDSENTENCE_UE) { $env:MIDSENTENCE_UE } else { 'D:\dev\tools\UE_5.8' }),
    [string]$SignallingUrl = 'ws://127.0.0.1:8888',
    [int]$Width = 1920,
    [int]$Height = 1080,
    [int]$Fps = 30,
    [int]$BridgePort = 18790,
    [switch]$Windowed
)
$project = Join-Path $PSScriptRoot 'Midsentence\Midsentence.uproject'
$flags = @(
    "`"$project`"", '-game', '-log', '-Unattended',
    "-PixelStreamingURL=$SignallingUrl",
    "-ResX=$Width", "-ResY=$Height", '-ForceRes',
    "-BridgePort=$BridgePort",
    "-ExecCmds=t.MaxFPS $Fps"
)
if ($Windowed) { $flags += '-Windowed' } else { $flags += '-RenderOffscreen' }
& "$Engine\Engine\Binaries\Win64\UnrealEditor.exe" @flags
