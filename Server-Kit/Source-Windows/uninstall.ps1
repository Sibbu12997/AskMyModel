<#
Ask My Model - remove Ask My Model from this WINDOWS server (PowerShell as Administrator).

    .\uninstall.ps1                 services, the panel's accounts and SSH settings, firewall rule; the folder is KEPT
                                    (settings, model definitions, saved questions, backups, the AI models)
    .\uninstall.ps1 -RemoveData     also deletes the whole Ask My Model folder (asks first)

Windows' OpenSSH Server is left installed (other tools may use it); only Ask My Model's part of its settings goes.
#>
[CmdletBinding()]
param([switch]$RemoveData)
$ErrorActionPreference = 'Stop'
$Base = Split-Path -Parent $PSScriptRoot
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Write-Output 'run it in PowerShell opened as Administrator'; exit 1 }
if (-not (Test-Path -LiteralPath (Join-Path $Base 'kit\askmymodel-admin.js'))) { Write-Output "no Ask My Model installation in $Base"; exit 1 }
if ($RemoveData) {
    $ok = Read-Host "Delete $Base with every setting, model definition, saved question, backup and AI model? Type DELETE"
    if ($ok -cne 'DELETE') { Write-Output 'nothing was removed'; exit 1 }
}
foreach ($n in 'AskMyModel-QuickTunnel', 'AskMyModel-NamedTunnel', 'AskMyModel-AI', 'AskMyModel-Ollama', 'AskMyModel-Admin') {
    if (Get-Service -Name $n -ErrorAction SilentlyContinue) { Stop-Service -Name $n -Force -ErrorAction SilentlyContinue; sc.exe delete $n | Out-Null; Write-Output "removed the service $n" }
}
foreach ($u in 'askadmin', 'askview') {
    if (Get-LocalUser -Name $u -ErrorAction SilentlyContinue) { taskkill.exe /F /FI "USERNAME eq $u" 2>$null | Out-Null; Remove-LocalUser -Name $u; Write-Output "removed the account $u" }
}
$cfg = Join-Path $env:ProgramData 'ssh\sshd_config'
if (Test-Path -LiteralPath $cfg) {
    $lines = Get-Content -LiteralPath $cfg; $keep = @(); $inside = $false
    foreach ($l in $lines) {
        if ($l -like '# BEGIN Ask My Model Control Panel*') { $inside = $true; continue }
        if ($inside -and $l -like '# END Ask My Model Control Panel*') { $inside = $false; continue }
        if (-not $inside) { $keep += $l }
    }
    if ($keep.Count -ne $lines.Count) { Set-Content -LiteralPath $cfg -Value $keep -Encoding ASCII; Restart-Service sshd -ErrorAction SilentlyContinue; Write-Output 'removed Ask My Model from the SSH server settings' }
}
# the nightly backup of the guide runs a file of this folder as SYSTEM: left behind, whoever makes the folder again decides what runs
try { Unregister-ScheduledTask -TaskName 'Ask My Model backup' -Confirm:$false -ErrorAction Stop; Write-Output 'removed the nightly backup task' } catch { }
Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { "$($_.Actions.Execute) $($_.Actions.Arguments)" -like "*$Base\*" } | ForEach-Object { Write-Output "WARNING: the task '$($_.TaskName)' still runs a file of ${Base}: remove it" }
Get-NetFirewallRule -DisplayName 'Ask My Model tunnel: no private networks' -ErrorAction SilentlyContinue | Remove-NetFirewallRule
if ($RemoveData) { Set-Location $env:TEMP; Remove-Item -LiteralPath $Base -Recurse -Force; Write-Output "deleted $Base" }
else { Write-Output "Ask My Model is removed; its folder $Base is kept (run with -RemoveData to delete it)" }
