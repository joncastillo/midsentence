@echo off
setlocal
set "HELPER=%~dp0midsentence-helper.py"
if not exist "%HELPER%" (
    set "HELPER=%TEMP%\midsentence-helper.py"
    powershell -NoProfile -Command "$ErrorActionPreference='Stop'; Invoke-WebRequest 'https://midsentence.joncastillo.dev/midsentence-helper.py' -OutFile (Join-Path $env:TEMP 'midsentence-helper.py')"
    if errorlevel 1 goto failed
)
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
exit /b 0

:failed
echo MidSentence could not start. Check the message above.
pause
exit /b 1
