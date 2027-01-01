@echo off
rem Ask My Model 1.24: makes the Service visual package for this server's public address (ASKMYMODEL_PUBLIC_URL in
rem ..\..\Service\Source\.env). Run it after every tunnel restart (a quick tunnel gets a new address), then import
rem stamped\<newest>.pbiviz into each report. Only ASKMYMODEL_PUBLIC_URL is read from .env.
cd /d "%~dp0"
node stamp-visual.js %*
if errorlevel 1 (echo. & echo Not stamped: see the message above.) else (echo. & echo Done.)
pause
