@echo off
setlocal
set "SSLKEYLOGFILE="
set "HELPER=%TEMP%\MidSentence-helper-%RANDOM%-%RANDOM%.py"
powershell -NoProfile -NonInteractive -Command "$ErrorActionPreference='Stop'; $url='https://midsentence.joncastillo.dev/midsentence-helper.py?launch=' + [guid]::NewGuid(); Invoke-WebRequest -UseBasicParsing -Uri $url -UserAgent 'midsentence-companion' -Headers @{'Cache-Control'='no-cache'} -OutFile $env:HELPER"
if errorlevel 1 goto failed
where py >nul 2>nul
if errorlevel 1 (
    where python >nul 2>nul
    if errorlevel 1 (
        echo Install Python 3 to run the MidSentence helper.
        goto failed
    )
    python "%HELPER%" %*
) else (
    py -3 "%HELPER%" %*
)
if errorlevel 1 goto failed
call :cleanup
exit /b 0

:failed
call :cleanup
echo MidSentence could not start. Check the message above.
pause
exit /b 1

:cleanup
powershell -NoProfile -NonInteractive -Command "Remove-Item -LiteralPath $env:HELPER -ErrorAction SilentlyContinue"
exit /b 0
