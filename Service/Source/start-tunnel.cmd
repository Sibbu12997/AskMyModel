@echo off
rem Opens a temporary public https address that forwards to the Service-mode bridge on this PC (its port is
rem ASKMYMODEL_PORT in this folder's .env, else 3220).
rem The address changes every time: put the https://....trycloudflare.com line in this folder's .env as
rem ASKMYMODEL_PUBLIC_URL, then run stamp-visual.cmd in C:\AskMyModel\Visual\Source and import the new package into each
rem report (Ask My Model 1.24: the visual has no Server address setting). Close this window to close the tunnel.
title Ask My Model - tunnel (close to stop)
where cloudflared >nul 2>nul
if errorlevel 1 (
  echo cloudflared is not installed. Install it with:
  echo     winget install --id Cloudflare.cloudflared
  echo then open a new window and run this again.
  pause
  exit /b 1
)
cd /d "%~dp0"
set PORT=
for /f "delims=" %%p in ('node scripts\check-config.js --get port 2^>nul') do set PORT=%%p
if "%PORT%"=="" (
  echo The bridge's settings are not valid. Run: node scripts\check-config.js
  pause
  exit /b 1
)
echo Forwarding to the bridge on port %PORT%
cloudflared tunnel --url http://localhost:%PORT%
pause
