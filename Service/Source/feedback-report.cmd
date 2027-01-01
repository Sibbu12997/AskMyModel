@echo off
rem Makes logs\feedback-report.html (thumbs down, unanswered questions, thumbs up) and opens it. Reads only.
cd /d "%~dp0"
node scripts\feedback-report.js %1
set LOGDIR=logs
for /f "delims=" %%d in ('node scripts\check-config.js --get logDir 2^>nul') do set LOGDIR=%%d
if exist "%LOGDIR%\feedback-report.html" start "" "%LOGDIR%\feedback-report.html"
