<#
  Ask My Model on a Windows server: one look at everything, and the proof that this server is right .
  In PowerShell opened as Administrator:
      powershell -ExecutionPolicy Bypass -File C:\AskMyModel-Server\kit\check.ps1
      powershell -ExecutionPolicy Bypass -File C:\AskMyModel-Server\kit\check.ps1 -Report C:\Users\Public\askmymodel-check.txt
  It only looks: nothing is changed. The report holds no key, no password and no question, so it may be sent.
  To prove a NEW server: run it after the installation, restart Windows once, and run it again.
#>
param([string]$Base = 'C:\AskMyModel-Server', [string]$Report = '')
$ErrorActionPreference = 'Continue'
$script:lines = @(); $script:bad = 0; $script:good = 0
function Out-Line([string]$t) { $script:lines += $t; Write-Output $t }
function Test-That([string]$what, [scriptblock]$is, [string]$fix = '') {
    $r = $false; $why = ''
    try { $r = [bool](& $is) } catch { $why = " ($($_.Exception.Message))" }
    if ($r) { $script:good++; Out-Line "  OK    $what" } else { $script:bad++; Out-Line "  FAIL  $what$why"; if ($fix) { Out-Line "        $fix" } }
}
# who may do what with a folder or file, beside SYSTEM and administrators (their SIDs, whatever Windows' language)
function Get-Others([string]$path) {
    $sys = 'S-1-5-18', 'S-1-5-32-544', 'S-1-3-0', 'S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464'
    @((Get-Acl -LiteralPath $path).Access | Where-Object { $_.AccessControlType -eq 'Allow' } | ForEach-Object {
        $sid = try { $_.IdentityReference.Translate([Security.Principal.SecurityIdentifier]).Value } catch { "$($_.IdentityReference)" }
        if ($sys -notcontains $sid) { "$($_.IdentityReference)" } })
}
$os = Get-CimInstance Win32_OperatingSystem; $up = (Get-Date) - $os.LastBootUpTime
Out-Line "Ask My Model server check  $(Get-Date -Format 'yyyy-MM-dd HH:mm')"
Out-Line "  $($os.Caption) $($os.Version), $([Math]::Round($os.TotalVisibleMemorySize / 1MB)) GB memory, running for $([Math]::Floor($up.TotalHours)) h $($up.Minutes) min"
if (-not (Test-Path -LiteralPath "$Base\config\.env")) { Out-Line "  FAIL  Ask My Model is not installed in $Base (give another folder with -Base)"; exit 1 }
$port = 3220; $m = Select-String -LiteralPath "$Base\config\.env" -Pattern '^ASKMYMODEL_PORT=(\d+)' | Select-Object -Last 1; if ($m) { $port = [int]$m.Matches[0].Groups[1].Value }
Out-Line ''; Out-Line 'Services'
foreach ($n in 'AskMyModel-AI', 'AskMyModel-Ollama', 'AskMyModel-Admin') {
    $s = Get-CimInstance Win32_Service -Filter "Name='$n'"
    Test-That "$n runs" { $s -and $s.State -eq 'Running' } "see $Base\logs\$n\service.log"
    Test-That "$n starts by itself with Windows" { $s -and $s.StartMode -eq 'Auto' } "sc.exe config $n start= auto"
}
Test-That 'the AI service and the AI engine run under accounts of their own, not as SYSTEM' { @('AskMyModel-AI', 'AskMyModel-Ollama') | ForEach-Object { (Get-CimInstance Win32_Service -Filter "Name='$_'").StartName } | Where-Object { $_ -notlike 'NT SERVICE\*' } | Measure-Object | ForEach-Object { $_.Count -eq 0 } }
Out-Line ''; Out-Line 'Answers'
$ping = $null; try { $ping = Invoke-RestMethod "http://127.0.0.1:$port/ping" -TimeoutSec 8 } catch { }
Test-That "the AI service answers (version $($ping.version))" { $ping -and $ping.ok } "Restart-Service AskMyModel-AI, then look at $Base\logs\AskMyModel-AI\service.log"
$tags = $null; try { $tags = Invoke-RestMethod 'http://127.0.0.1:11434/api/tags' -TimeoutSec 8 } catch { }
Test-That 'the AI engine answers' { $null -ne $tags } 'Restart-Service AskMyModel-Ollama'
$want = @((Select-String -LiteralPath "$Base\config\.env" -Pattern '^ASKMYMODEL_(?:OLLAMA|EMBED)_MODEL=([A-Za-z0-9._:-]+)').Matches | ForEach-Object { $_.Groups[1].Value })
foreach ($w in $want) { Test-That "the model $w is on the server" { @($tags.models | Where-Object { $_.name -eq $w -or $_.name -eq "${w}:latest" }).Count -gt 0 } 'panel: AI > AI models... > Download' }
Out-Line ''; Out-Line 'Closed to the outside'
foreach ($p in $port, 11434) { Test-That "port $p listens on this server only" { $l = @(Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue); $l.Count -gt 0 -and @($l | Where-Object { $_.LocalAddress -notin '127.0.0.1', '::1' }).Count -eq 0 } 'it must never listen on a network address' }
Test-That 'no firewall rule opens these ports' { @(Get-NetFirewallPortFilter -ErrorAction SilentlyContinue | Where-Object { $_.LocalPort -in "$port", '11434' } | ForEach-Object { $_ | Get-NetFirewallRule } | Where-Object { $_.Enabled -eq 'True' -and $_.Direction -eq 'Inbound' -and $_.Action -eq 'Allow' }).Count -eq 0 }
Out-Line ''; Out-Line 'Secrets'
Test-That 'the settings with the secret keys: administrators and the AI service only' { @(Get-Others "$Base\config\.env" | Where-Object { $_ -notlike '*AskMyModel-AI' }).Count -eq 0 }
foreach ($d in 'secure', 'backups', 'incoming') { Test-That "the folder $d is for administrators only" { (Test-Path -LiteralPath "$Base\$d") -and @(Get-Others "$Base\$d").Count -eq 0 } }
Out-Line ''; Out-Line 'The panel'
Test-That 'the SSH server runs and starts with Windows' { $s = Get-CimInstance Win32_Service -Filter "Name='sshd'"; $s -and $s.State -eq 'Running' -and $s.StartMode -eq 'Auto' } 'Set-Service sshd -StartupType Automatic; Start-Service sshd'
$users = @(Get-LocalUser -ErrorAction SilentlyContinue | Where-Object { $_.Name -in 'askadmin', 'askview' })
if ($users.Count) {
    $admins = @(Get-LocalGroupMember -SID 'S-1-5-32-544' -ErrorAction SilentlyContinue | ForEach-Object { ($_.Name -split '\\')[-1] })
    Test-That "the panel's accounts are no administrators" { @($users | Where-Object { $admins -contains $_.Name }).Count -eq 0 }
    Test-That "the panel's accounts sign in with a key only, and run only the panel's actions" { $c = Get-Content -Raw -LiteralPath "$env:ProgramData\ssh\sshd_config"; $c -match 'Match User askadmin,askview' -and $c -match 'AuthenticationMethods publickey' -and $c -match 'PasswordAuthentication no' }
} else { Out-Line '  --    no panel is connected yet (panel-access.ps1)' }
Out-Line ''; Out-Line 'Backup'
$b = Get-ChildItem -LiteralPath "$Base\backups" -Filter 'ask-my-model-*.tar.gz' -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1
Test-That "a backup of the last 8 days is there$(if ($b) { " ($($b.LastWriteTime.ToString('yyyy-MM-dd HH:mm')))" })" { $b -and ((Get-Date) - $b.LastWriteTime).TotalDays -lt 8 } "$Base\kit\askmymodel-admin.cmd backup"
if ($b) { Test-That 'it can be read to its end' { $z = New-Object IO.Compression.GZipStream([IO.File]::OpenRead($b.FullName), [IO.Compression.CompressionMode]::Decompress); $n = 0; $buf = New-Object byte[] 1048576; try { while (($k = $z.Read($buf, 0, $buf.Length)) -gt 0) { $n += $k } } finally { $z.Dispose() }; $n -gt 0 } }
Out-Line ''; Out-Line "server check: $script:good right, $script:bad wrong"
if ($Report) { $script:lines | Out-File -LiteralPath $Report -Encoding utf8; Write-Output "written to $Report" }
exit $(if ($script:bad) { 1 } else { 0 })
