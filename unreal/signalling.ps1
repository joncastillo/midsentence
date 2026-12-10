# Start the Pixel Streaming signalling server (Wilbur, UE5.8 branch) for the interviewer stream.
#   .\unreal\signalling.ps1
# First use: .\unreal\signalling.ps1 -Setup   (clones, installs and builds it under vendor/)
param(
    [switch]$Setup,
    [int]$StreamerPort = 8888,
    [int]$PlayerPort = 8880
)
$ErrorActionPreference = 'Stop'
$repo = Join-Path $PSScriptRoot '..\vendor\PixelStreamingInfrastructure'
$server = Join-Path $repo 'SignallingWebServer'

if ($Setup -or -not (Test-Path "$server\dist\index.js")) {
    if (-not (Test-Path $repo)) {
        git clone --depth 1 --branch UE5.8 https://github.com/EpicGamesExt/PixelStreamingInfrastructure $repo
    }
    Push-Location $repo; npm install --no-audit --no-fund; Pop-Location
    foreach ($step in @('Common', 'build:cjs'), @('Signalling', 'build:cjs'), @('SignallingWebServer', 'build')) {
        Push-Location (Join-Path $repo $step[0]); npm run $step[1]; Pop-Location
    }
}

# The player port has no bind-address option and listens on every interface, so players must present a token.
# The backend reads the same file and hands the token to the local UI only.
$keys = Join-Path $PSScriptRoot '..\data\keys'
New-Item -ItemType Directory -Force $keys | Out-Null
$tokenFile = Join-Path $keys 'pixelstreaming_player_token'
$bytes = [byte[]]::new(24); [System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
[IO.File]::WriteAllText($tokenFile, [Convert]::ToHexString($bytes).ToLower())

Push-Location $server
try {
    node dist\index.js --streamer_port $StreamerPort --streamer_host 127.0.0.1 --player_port $PlayerPort `
        --player_token_file $tokenFile --console_messages basic
} finally { Pop-Location }
