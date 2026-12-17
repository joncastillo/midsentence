@echo off
rem Builds the frontend and deploys the hosted site. Output in deploy_last.log. Table changes are run by hand on the
rem site's own database: pnpm --dir hosted exec wrangler d1 execute midsentence --remote --file migrations/<name>.sql
rem (never on utility-forge, which belongs to the other sites).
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
