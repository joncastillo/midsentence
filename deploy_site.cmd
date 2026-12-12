@echo off
rem One-off deploy started by Claude: builds the frontend and deploys the hosted site. Output in deploy_last.log.
cd /d "%~dp0"
echo started %date% %time% > deploy_last.log
call pnpm --dir frontend run build >> deploy_last.log 2>&1
if errorlevel 1 goto fail
call pnpm --dir hosted run deploy >> deploy_last.log 2>&1
if errorlevel 1 goto fail
echo DEPLOY OK >> deploy_last.log
exit /b 0
:fail
echo DEPLOY FAILED >> deploy_last.log
exit /b 1
