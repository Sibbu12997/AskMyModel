@echo off
rem Shows what the background bridge is doing (close this window any time; the bridge keeps running).
title Ask My Model Bridge log
cd /d "%~dp0"
set LOGDIR=%~dp0logs
for /f "delims=" %%d in ('node scripts\check-config.js --get logDir 2^>nul') do set LOGDIR=%%d
powershell -NoProfile -Command "Get-Content -LiteralPath '%LOGDIR%\bridge.log' -Tail 40 -Wait"
