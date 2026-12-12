# MidSentence companion for this computer (Windows): fetches what it needs once, then starts it with a pairing code.
# Run with:  powershell -ExecutionPolicy Bypass -c "irm https://midsentence.joncastillo.dev/install/companion.ps1 | iex"
# Everything goes under %USERPROFILE%\MidSentence (uv, the Python tool manager, under %USERPROFILE%\.local\bin); no
# administrator rights. Running it again updates the app. Text only: Claude Code writes when it is installed and signed in
# here, Whisper hears and Kokoro speaks on the processor; the moving face needs a rented GPU.
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$site = 'https://midsentence.joncastillo.dev'
$repo = 'https://github.com/joncastillo/midsentence'
$root = Join-Path $HOME 'MidSentence'
$app = Join-Path $root 'app'
$bin = Join-Path $root 'bin'
New-Item -ItemType Directory -Force -Path $app, $bin | Out-Null
$env:Path = "$bin;$HOME\.local\bin;$env:Path"

Write-Host 'MidSentence companion: getting ready (the first time takes several minutes).'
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
uv run --project backend --no-dev python -m midsentence.companion --pair --text --site $site @extra
