@echo off
rem Makes this bridge folder private to you: removes the access every Windows user on this PC gets by default
rem in a folder made under C:\ (they could read .env / data\pbi-token.txt, or change the bridge's
rem code, which then runs as you). Keeps: you, SYSTEM and Administrators. Run it once, as yourself.
rem To undo: icacls "%~dp0." /reset /T
cd /d "%~dp0"
echo This removes other Windows users' access to:
echo     %~dp0
echo and keeps access for %USERDOMAIN%\%USERNAME%, SYSTEM and Administrators.
choice /M "Continue"
if errorlevel 2 exit /b 1
icacls "%~dp0." /inheritance:r /grant:r "%USERDOMAIN%\%USERNAME%:(OI)(CI)F" "*S-1-5-18:(OI)(CI)F" "*S-1-5-32-544:(OI)(CI)F" /T /C /Q
if errorlevel 1 (
  echo Some files could not be changed. See the messages above.
) else (
  echo Done. Check it with:  node scripts\check-service.js
)
pause
