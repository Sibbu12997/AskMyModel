# check.ps1 on a pretended server: Windows' own commands are answered here, so it runs without a server and without administrator rights.
# It proves the check's own logic: a right server passes, and each fault is found. It does NOT prove a real Windows Server.
$chk = Join-Path (Split-Path $PSScriptRoot) 'check.ps1'; $T = Join-Path ([IO.Path]::GetTempPath()) "am-check-$PID"; $B = "$T\srv"; $pass = 0; $fail = 0
foreach ($d in 'config', 'secure', 'backups', 'incoming') { New-Item -ItemType Directory -Force "$B\$d" | Out-Null }
"ASKMYMODEL_PORT=3220`nASKMYMODEL_OLLAMA_MODEL=qwen2.5:3b-instruct`nASKMYMODEL_EMBED_MODEL=nomic-embed-text`nASKMYMODEL_SERVICE_ACCESS_KEY=SECRET-KEY-1" | Set-Content "$B\config\.env"
$gz = New-Object IO.Compression.GZipStream([IO.File]::Create("$B\backups\ask-my-model-20261229-020000.tar.gz"), [IO.Compression.CompressionMode]::Compress); $x = [Text.Encoding]::UTF8.GetBytes('backup' * 5000); $gz.Write($x, 0, $x.Length); $gz.Dispose()
$W = @{}
function global:Get-CimInstance { param($ClassName, $Filter) if ($ClassName -eq 'Win32_OperatingSystem') { return [pscustomobject]@{ Caption = 'Pretended Server'; Version = '1'; TotalVisibleMemorySize = 16MB; LastBootUpTime = (Get-Date).AddHours(-3) } }; $n = $Filter -replace "^Name='|'$"; [pscustomobject]@{ State = $(if ($global:W.stopped -eq $n) { 'Stopped' } else { 'Running' }); StartMode = $(if ($global:W.manual -eq $n) { 'Manual' } else { 'Auto' }); StartName = $(if ($global:W.system -eq $n) { 'LocalSystem' } else { "NT SERVICE\$n" }) } }
function global:Invoke-RestMethod { param($Uri, $TimeoutSec) if ($global:W.dead) { throw 'no answer' }; if ("$Uri" -match 'tags') { return [pscustomobject]@{ models = @([pscustomobject]@{ name = 'qwen2.5:3b-instruct' }) + $(if ($global:W.nomodel) { @() } else { @([pscustomobject]@{ name = 'nomic-embed-text:latest' }) }) } }; [pscustomobject]@{ ok = $true; version = '9.9.9' } }
function global:Get-NetTCPConnection { [pscustomobject]@{ LocalAddress = $(if ($global:W.open) { '0.0.0.0' } else { '127.0.0.1' }) } }
function global:Get-NetFirewallPortFilter { if ($global:W.rule) { [pscustomobject]@{ LocalPort = '3220' } } }
function global:Get-NetFirewallRule { [pscustomobject]@{ Enabled = 'True'; Direction = 'Inbound'; Action = 'Allow' } }
function global:Get-LocalUser { }
function global:Get-Acl { param($LiteralPath) $who = @('S-1-5-18', 'S-1-5-32-544'); if ($global:W.acl -and "$LiteralPath" -like "*$($global:W.acl)") { $who += 'S-1-5-32-545' }; [pscustomobject]@{ Access = @($who | ForEach-Object { [pscustomobject]@{ AccessControlType = 'Allow'; IdentityReference = New-Object Security.Principal.SecurityIdentifier $_ } }) } }
function Check([string]$name, [hashtable]$world, [string]$expect, [int]$wrong) {
    $global:W = $world; $o = (& $chk -Base $B) -join "`n"
    if ($o -match $expect -and $o -match "right, $wrong wrong" -and $o -notmatch 'SECRET-KEY') { $script:pass++ } else { $script:fail++; Write-Output "FAIL: ${name}: $($o.Substring(0, [Math]::Min(1500, $o.Length)))" }
}
Check 'a right server' @{} 'port 3220 listens on this server only' 0
Check 'a stopped service' @{ stopped = 'AskMyModel-Ollama' } 'FAIL  AskMyModel-Ollama runs' 1
Check 'a service that does not start by itself' @{ manual = 'AskMyModel-AI' } 'FAIL  AskMyModel-AI starts by itself' 1
Check 'the AI service as SYSTEM' @{ system = 'AskMyModel-AI' } 'FAIL  the AI service and the AI engine run under accounts' 1
Check 'a port open to the network' @{ open = 1 } 'FAIL  port 3220 listens' 2
Check 'a firewall rule for the port' @{ rule = 1 } 'FAIL  no firewall rule' 1
Check 'settings everybody can read' @{ acl = '.env' } 'FAIL  the settings with the secret keys' 1
Check 'backups everybody can read' @{ acl = 'backups' } 'FAIL  the folder backups' 1
Check 'a missing model' @{ nomodel = 1 } 'FAIL  the model nomic-embed-text' 1
Check 'nothing answers' @{ dead = 1 } 'FAIL  the AI service answers' 4
[IO.File]::WriteAllBytes("$B\backups\ask-my-model-20261229-020000.tar.gz", ([IO.File]::ReadAllBytes("$B\backups\ask-my-model-20261229-020000.tar.gz")[0..30])); Check 'a damaged backup' @{} 'FAIL  it can be read to its end' 1
Remove-Item -LiteralPath $T -Recurse -Force
Write-Output "check.ps1 tests: $pass passed, $fail failed"; exit $(if ($fail) { 1 } else { 0 })
