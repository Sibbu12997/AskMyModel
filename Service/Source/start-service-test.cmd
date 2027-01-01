@echo off
rem Ask My Model in Power BI Service mode (port 3220 unless .env says otherwise). Keep this window open while testing.
rem Self-contained: uses only this folder (no other bridge needed). It does not start at sign-in.
rem Settings: this folder's .env only (copy service.env.example). See Ask-My-Model-Documentation.html.
cd /d "%~dp0"
title Ask My Model - Service mode
if not exist node_modules (
  echo First run: installing the one library it needs...
  call npm.cmd ci --no-audit --no-fund
)
rem Service mode needs ASKMYMODEL_MODE=service in .env: never the desktop bridge by mistake.
set MODE=
for /f "delims=" %%m in ('node scripts\check-config.js --get mode 2^>nul') do set MODE=%%m
if not "%MODE%"=="service" (
  node scripts\check-config.js
  echo.
  echo This folder is not set up for Service mode: copy service.env.example to .env and fill it in
  echo ^(see Ask-My-Model-Documentation.html^).
  pause
  exit /b 1
)
node server.js
pause
