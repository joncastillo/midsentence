# MidSentence companion for this computer (Windows): checks the computer, fetches what it needs once, then starts it
# with a pairing code. Run with:
#   powershell -ExecutionPolicy Bypass -c "irm https://midsentence.joncastillo.dev/install/companion.ps1 | iex"
# Everything goes under %USERPROFILE%\MidSentence (uv, the Python tool manager, under %USERPROFILE%\.local\bin); no
# administrator rights. Running it again updates the app.
# First (user, 2026-12-13) it looks at the computer: memory and disk for the text companion (Whisper hears and Kokoro
# speaks on the processor), the graphics card's free memory for the face, and whether Claude Code and Codex are signed in
# and answer (one short question to each). When both answer it asks which should write. MS_CHECK_ONLY=1 stops after the
# checks; MS_COMPANION_ARGS adds options to the companion.
& {
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$site = 'https://midsentence.joncastillo.dev'
$repo = 'https://github.com/joncastillo/midsentence'
$root = Join-Path $HOME 'MidSentence'
$app = Join-Path $root 'app'
$bin = Join-Path $root 'bin'
$check = Join-Path $root 'check'
New-Item -ItemType Directory -Force -Path $check | Out-Null
$env:Path = "$bin;$HOME\.local\bin;$env:Path"
$GB = 1GB

Write-Host 'MidSentence companion: looking at this computer.'

# --- Memory, disk and graphics card -----------------------------------------------------------------------------
$ram = [math]::Round((Get-CimInstance Win32_ComputerSystem).TotalPhysicalMemory / $GB, 1)
$drive = (Split-Path $HOME -Qualifier).TrimEnd(':')
$disk = [math]::Round((Get-PSDrive $drive).Free / $GB, 1)
Write-Host "- memory $ram GB, free on ${drive}: $disk GB"
$problems = @()
if ($ram -lt 8) { $problems += "it has $ram GB of memory; the text companion needs at least 8 GB (Whisper and Kokoro run in it)" }
if ($disk -lt 8) { $problems += "drive ${drive}: has $disk GB free; the companion needs about 8 GB (Python packages and the two speech models)" }
if ($problems.Count) {
  Write-Host ''
  Write-Host 'This computer cannot run the companion:' -ForegroundColor Yellow
  $problems | ForEach-Object { Write-Host "  - $_" -ForegroundColor Yellow }
  Write-Host 'Nothing was installed. The site still works without a companion (its own models write, hear and speak).'
  return
}
$card = $null
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $row = (& nvidia-smi --query-gpu=name,memory.total,memory.free --format=csv,noheader,nounits 2>$null | Select-Object -First 1)
  if ($row) {
    $f = $row -split ',\s*'
    $card = @{ name = $f[0]; total = [math]::Round([double]$f[1] / 1024, 1); free = [math]::Round([double]$f[2] / 1024, 1) }
  }
}
if ($card) {
  Write-Host "- graphics card $($card.name): $($card.free) of $($card.total) GB free"
  if ($card.free -ge 16) {
    Write-Host '  Enough for the moving face, but this installer does not set the face up yet: starting the text companion.'
  } else {
    Write-Host '  Not enough free for the moving face (about 16 GB): starting the text companion, which does not use the card.'
  }
} else {
  Write-Host '- no NVIDIA graphics card found: the text companion, which runs on the processor'
}

# --- Claude Code and Codex: signed in and answering -----------------------------------------------------------
function Start-Ask($exe, $argline, $name) {
  $out = Join-Path $check "$name.out"; $err = Join-Path $check "$name.err"; $in = Join-Path $check 'empty.txt'
  Set-Content -Path $in -Value '' -NoNewline
  Remove-Item $out, $err -ErrorAction SilentlyContinue
  $p = Start-Process -FilePath $exe -ArgumentList $argline -WorkingDirectory $check -NoNewWindow -PassThru `
    -RedirectStandardOutput $out -RedirectStandardError $err -RedirectStandardInput $in
  $null = $p.Handle # read now, or Windows PowerShell reports no exit code at the end
  @{ p = $p; out = $out; err = $err }
}
function Test-Answer($job, $seconds) {
  if (-not $job) { return $false }
  if (-not $job.p.WaitForExit($seconds * 1000)) { try { $job.p.Kill() } catch {}; return 'timeout' }
  $text = (Get-Content $job.out -Raw -ErrorAction SilentlyContinue) + ''
  ($job.p.ExitCode -eq 0 -and $text -match 'OK')
}
$ask = 'Reply with the single word OK.'
$claudeExe = (Get-Command claude -ErrorAction SilentlyContinue).Source
$codexExe = (Get-Command codex -ErrorAction SilentlyContinue).Source
if (-not $codexExe) {
  $codexExe = (Get-ChildItem 'C:\Program Files\WindowsApps\OpenAI.Codex_*\app\resources\codex.exe' -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1).FullName
}
Write-Host '- asking Claude Code and Codex one short question each (up to a minute and a half)'
$cj = if ($claudeExe) { Start-Ask $claudeExe "-p `"$ask`" --output-format text" 'claude' } else { $null }
$xj = if ($codexExe) { Start-Ask $codexExe "exec --skip-git-repo-check --ephemeral -s read-only --color never `"$ask`"" 'codex' } else { $null }
$claudeOk = Test-Answer $cj 90
$codexOk = Test-Answer $xj 90
function Say-State($name, $exe, $ok, $fix) {
  if (-not $exe) { Write-Host "  $name`: not installed" }
  elseif ($ok -eq $true) { Write-Host "  $name`: signed in and answering" -ForegroundColor Green }
  elseif ($ok -eq 'timeout') { Write-Host "  $name`: installed, but did not answer within 90 s" -ForegroundColor Yellow }
  else { Write-Host "  $name`: installed, but not signed in or refused ($fix)" -ForegroundColor Yellow }
}
Say-State 'Claude Code' $claudeExe $claudeOk "run: claude, then /login"
Say-State 'Codex' $codexExe $codexOk "run: codex login"
$writer = 'auto'
if ($claudeOk -eq $true -and $codexOk -eq $true) {
  Write-Host ''
  Write-Host 'Both answer. Which should write the questions, scores and the interviewer''s lines here?'
  Write-Host '  1  Claude Code'
  Write-Host '  2  Codex'
  Write-Host '  3  Both (the order is set on the site, Companion settings > Writers)'
  $pick = ''
  while ($pick -notin '1', '2', '3') { $pick = (Read-Host 'Choose 1, 2 or 3').Trim() }
  $writer = @{ '1' = 'claude'; '2' = 'codex'; '3' = 'auto' }[$pick]
} elseif ($claudeOk -eq $true) { $writer = 'claude' }
elseif ($codexOk -eq $true) { $writer = 'codex' }
else {
  Write-Host ''
  Write-Host 'Neither Claude Code nor Codex answers here, so this companion will only hear and speak; the site''s other' -ForegroundColor Yellow
  Write-Host 'writers (stored API keys, then the free Llama) write. Sign one in and run this again to change that.' -ForegroundColor Yellow
}
Remove-Item -Recurse -Force $check -ErrorAction SilentlyContinue
if ($env:MS_CHECK_ONLY) { Write-Host "Check only: would start the text companion, writer $writer."; return }

# --- Install and start ------------------------------------------------------------------------------------------
Write-Host ''
Write-Host 'Getting ready (the first time takes several minutes).'
New-Item -ItemType Directory -Force -Path $app, $bin | Out-Null
if (-not (Get-Command uv -ErrorAction SilentlyContinue)) {
  Write-Host '- installing uv (Python tools)'
  powershell -ExecutionPolicy Bypass -NoProfile -c "irm https://astral.sh/uv/install.ps1 | iex" | Out-Null
}
if (-not (Get-Command cloudflared -ErrorAction SilentlyContinue)) {
  Write-Host '- downloading cloudflared (the connection to the site)'
  Invoke-WebRequest 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' -OutFile (Join-Path $bin 'cloudflared.exe')
}
Write-Host '- downloading the companion'
$zip = Join-Path $root 'app.zip'
$tmp = Join-Path $root 'unpack'
Invoke-WebRequest "$repo/archive/refs/heads/main.zip" -OutFile $zip
Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue
Expand-Archive $zip $tmp
$src = (Get-ChildItem $tmp | Select-Object -First 1).FullName
Copy-Item -Path (Join-Path $src '*') -Destination $app -Recurse -Force
Remove-Item -Recurse -Force $tmp, $zip
Write-Host '- setting up Python and its packages'
uv sync --project (Join-Path $app 'backend') --no-dev --quiet
if ($LASTEXITCODE -ne 0) { throw 'Setting up the Python packages failed.' }

Write-Host ''
Write-Host "Starting. Open $site on this computer and sign in: the page connects to it by itself."
Write-Host 'On another device, enter the pairing code printed below under (+) in the header. Ctrl+C stops it.'
Set-Location $app
$extra = if ($env:MS_COMPANION_ARGS) { $env:MS_COMPANION_ARGS -split ' ' } else { @() }
uv run --project backend --no-dev python -m midsentence.companion --pair --text --writer $writer --site $site @extra
}
