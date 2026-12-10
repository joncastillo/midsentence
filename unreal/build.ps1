# Compile the Midsentence Unreal project.
#   .\unreal\build.ps1                 # editor target (needed to open the project and to run -game)
#   .\unreal\build.ps1 -Target Game    # standalone game target
param(
    [ValidateSet('Editor', 'Game')] [string]$Target = 'Editor',
    [string]$Engine = $(if ($env:MIDSENTENCE_UE) { $env:MIDSENTENCE_UE } else { 'D:\dev\tools\UE_5.8' }),
    [string]$Configuration = 'Development'
)
$ErrorActionPreference = 'Stop'
$project = Join-Path $PSScriptRoot 'Midsentence\Midsentence.uproject'
$name = if ($Target -eq 'Editor') { 'MidsentenceEditor' } else { 'Midsentence' }
& "$Engine\Engine\Build\BatchFiles\Build.bat" $name Win64 $Configuration "-project=$project" -WaitMutex -NoHotReload
exit $LASTEXITCODE
