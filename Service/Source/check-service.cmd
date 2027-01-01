@echo off
cd /d "%~dp0"
if not exist node_modules call npm.cmd ci --no-audit --no-fund
node scripts\check-service.js
pause
