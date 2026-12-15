@echo off
rem One-off deploy started by Claude: applies the table changes (each logged; one applied before fails harmlessly and the
rem deploy goes on), builds the frontend and deploys the hosted site. Output in deploy_last.log.
cd /d "%~dp0"
echo started %date% %time% > deploy_last.log
call pnpm --dir hosted exec wrangler d1 execute utility-forge --remote --yes --file migrations/jobs_2026-12-15.sql >> deploy_last.log 2>&1
call pnpm --dir hosted exec wrangler d1 execute utility-forge --remote --yes --file migrations/practice_per_job_2026-12-15.sql >> deploy_last.log 2>&1
call pnpm --dir hosted exec wrangler d1 execute utility-forge --remote --yes --file migrations/job_context_2026-12-15.sql >> deploy_last.log 2>&1
call pnpm --dir frontend run build >> deploy_last.log 2>&1
if errorlevel 1 goto fail
call pnpm --dir hosted run deploy >> deploy_last.log 2>&1
if errorlevel 1 goto fail
echo DEPLOY OK >> deploy_last.log
exit /b 0
:fail
echo DEPLOY FAILED >> deploy_last.log
exit /b 1
