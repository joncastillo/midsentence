# Run one of unreal/scripts/*.py inside the full editor, offscreen, with a real renderer (texture baking needs one), then quit.
#   .\unreal\mh.ps1 mh_build_interviewer.py -Preset=Vivian -Name=Sienna -Steps=copy
#   .\unreal\mh.ps1 mh_render.py -Stay -Name=Sienna      # -Stay: the script quits the editor itself (it needs frames to render)
# Without -Stay the editor closes as soon as the script returns (-ExecutePythonScript behaviour).
param([Parameter(Mandatory)][string]$Script, [switch]$Stay, [Parameter(ValueFromRemainingArguments)][string[]]$Rest)
$engine = if ($env:MIDSENTENCE_UE) { $env:MIDSENTENCE_UE } else { 'D:\dev\tools\UE_5.8' }
$project = Join-Path $PSScriptRoot 'Midsentence\Midsentence.uproject'
$py = (Join-Path $PSScriptRoot "scripts\$Script") -replace '\\', '/'
$log = Join-Path $PSScriptRoot 'Midsentence\Saved\Logs\mh_script.log'
$run = if ($Stay) { "-ExecCmds=`"py $py`"" } else { "-ExecutePythonScript=`"$py`"" }
# AsyncSkinnedAssetCompilation=0 builds skeletal meshes one at a time: the parallel build is what eats the RAM.
$p = Start-Process -FilePath "$engine\Engine\Binaries\Win64\UnrealEditor.exe" -PassThru -ArgumentList (@("`"$project`"", $run, '-QuitWhenDone=1',
    '-RenderOffscreen', '-unattended', '-nosplash', '-NoSound', '-corelimit=8',
    '-ini:Engine:[ConsoleVariables]:Editor.AsyncAssetCompilationMaxConcurrency=2',
    '-ini:Engine:[ConsoleVariables]:Editor.AsyncSkinnedAssetCompilation=0',
    "-abslog=`"$log`"") + $Rest)
# Memory guard: MetaHuman assembly can exhaust RAM on a 32 GB machine (it hard-reset the PC once). Stop our editor
# if free memory stays under the floor, rather than letting Windows fall over.
$floorMb = if ($env:MIDSENTENCE_MEM_FLOOR_MB) { [int]$env:MIDSENTENCE_MEM_FLOOR_MB } else { 300 }
$low = 0; $min = [int]::MaxValue
while (-not $p.WaitForExit(2000)) {
    $free = [int]((Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory / 1KB)
    if ($free -lt $min) { $min = $free }
    $low = if ($free -lt $floorMb) { $low + 1 } else { 0 }
    if ($low -ge 8) { Stop-Process -Id $p.Id -Force; "MEMORY GUARD: free RAM under $floorMb MB for 16 s; editor stopped"; break }
}
"lowest free RAM during run: $min MB"
"editor exit code: $($p.ExitCode)"
