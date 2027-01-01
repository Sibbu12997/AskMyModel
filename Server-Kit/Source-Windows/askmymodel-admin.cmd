@echo off
rem Ask My Model - the server actions at this Windows server's console (Command Prompt or PowerShell opened as
rem Administrator):   askmymodel-admin.cmd status      askmymodel-admin.cmd logs bridge 100      askmymodel-admin.cmd help
"%~dp0..\bin\node\node.exe" "%~dp0askmymodel-admin.js" %*
