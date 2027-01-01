<#
Ask My Model - install, update or go back on a WINDOWS server (Windows server kit).
Windows Server 2019 / 2022 / 2025, or Windows 10 / 11 (64-bit, version 1809 or newer). Run in PowerShell opened as
Administrator, from the extracted kit folder:

    .\install.ps1                                   first install (C:\AskMyModel-Server)
    .\install.ps1 -Base D:\AskMyModel-Server        first install on another drive (a path without spaces)
    .\install.ps1 -ClientId <guid> -TenantId <guid> also fills the sign-in settings (else: edit config\.env later)
    .\install.ps1 -Update -Base <base>              update from THIS (newer) kit; run by the Server Panel's
                                                    "Install update..." through askmymodel-admin.js
    .\install.ps1 -Rollback -Base <base>            go back to the release before
Options: -SkipModels (don't download the AI models now), -KeepSleep (a Windows 10/11 PC keeps its sleep settings),
-NoSsh (don't install or touch the OpenSSH server: the Server Panel can't connect until it is set up).

What it sets up (safe to run again; .env, model definitions, saved state and the people list are never replaced):
  <base>\bin        Node.js 26 LTS, Ollama (the tested version), cloudflared, AskMyModel-Host.exe - each download checked
                    against its published checksum and/or Windows' signature check before it is used
  <base>\releases   the AI service's releases; <base>\current points to the one in use (the newest 3 are kept)
  <base>\config     .env (settings, access keys), the services' settings          (administrators; the AI reads)
  <base>\secure     people, trusted approval key, tunnel token, the action log  (administrators only)
  <base>\models  \state  \logs  \ollama-models  \backups  \incoming
  Windows services  AskMyModel-AI (the AI service, 127.0.0.1:3220 only), AskMyModel-Ollama (the AI engine, 127.0.0.1:11434
                    only), AskMyModel-QuickTunnel / AskMyModel-NamedTunnel (Cloudflare; switched on from the panel),
                    AskMyModel-Admin (the panel's fixed actions). Each runs as its own Windows service account with no
                    password (NT SERVICE\<name>); only AskMyModel-Admin runs as SYSTEM.
  OpenSSH Server    Windows' own (installed if missing), for the Server Panel's encrypted connection
  No inbound firewall port is opened except SSH (22) by Windows' own OpenSSH rule; IIS is not installed or touched.
#>
[CmdletBinding()]
param(
    [string]$Base = 'C:\AskMyModel-Server',
    [switch]$Update,
    [switch]$Rollback,
    [string]$ClientId = '',
    [string]$TenantId = '',
    [string]$PublicUrl = '',
    [switch]$SkipModels,
    [switch]$KeepSleep,
    [switch]$NoSsh
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$Kit = $PSScriptRoot
function Say([string]$m) { Write-Output ''; Write-Output "== $m" }
function Stop-Here([string]$m) { Write-Output ''; Write-Output "STOPPED: $m"; exit 1 }

# ------------------------------------------------------------------------------------------------ checks
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Here 'run it in PowerShell opened as Administrator' }
if ($Base -notmatch '^[A-Za-z]:\\[A-Za-z0-9_.\\-]+$') { Stop-Here "the folder must be a plain path without spaces, e.g. C:\AskMyModel-Server (it is: $Base)" }
$Base = $Base.TrimEnd('\')
$SYSTEM = '*S-1-5-18'; $ADMINS = '*S-1-5-32-544'; $AUTH = '*S-1-5-11'
$Svc = [ordered]@{ AI = 'AskMyModel-AI'; Ollama = 'AskMyModel-Ollama'; Quick = 'AskMyModel-QuickTunnel'; Named = 'AskMyModel-NamedTunnel'; Admin = 'AskMyModel-Admin' }
$ai = "NT SERVICE\$($Svc.AI)"; $ol = "NT SERVICE\$($Svc.Ollama)"; $qt = "NT SERVICE\$($Svc.Quick)"; $nt = "NT SERVICE\$($Svc.Named)"
$Bin = Join-Path $Base 'bin'; $Config = Join-Path $Base 'config'; $Secure = Join-Path $Base 'secure'; $EnvF = Join-Path $Config '.env'
$Node = Join-Path $Bin 'node\node.exe'; $Ollama = Join-Path $Bin 'ollama\ollama.exe'; $Cloudflared = Join-Path $Bin 'cloudflared\cloudflared.exe'
$HostExe = Join-Path $Bin 'AskMyModel-Host.exe'

function Get-EnvValue([string]$key) {
    if (-not (Test-Path -LiteralPath $EnvF)) { return '' }
    $v = ''
    foreach ($l in Get-Content -LiteralPath $EnvF) { if ($l -match "^\s*(export\s+)?$key\s*=(.*)$") { $v = ($Matches[2] -replace '\s+#.*$', '').Trim().Trim('"').Trim("'") } }
    return $v
}
function Get-Port { $p = Get-EnvValue 'ASKMYMODEL_PORT'; if ($p -match '^\d{2,5}$') { [int]$p } else { 3220 } }
function Test-Alive([int]$tries = 30) {
    for ($i = 0; $i -lt $tries; $i++) {
        try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri ("http://127.0.0.1:{0}/ping" -f (Get-Port)); return $true } catch { Start-Sleep 1 }
    }
    return $false
}
function Test-Ollama([int]$tries = 60) {
    for ($i = 0; $i -lt $tries; $i++) { try { $null = Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 -Uri 'http://127.0.0.1:11434/api/tags'; return $true } catch { Start-Sleep 1 } }
    return $false
}
function Restart-RpService([string]$n) {
    $s = Get-Service -Name $n -ErrorAction SilentlyContinue
    if (-not $s) { return }
    if ($s.Status -ne 'Stopped') { Stop-Service -Name $n -Force -ErrorAction SilentlyContinue; $s.WaitForStatus('Stopped', '00:00:40') }
    Start-Service -Name $n
}
function Switch-Current([string]$rel) {
    $cur = Join-Path $Base 'current'
    if (Test-Path -LiteralPath $cur) { cmd.exe /c rmdir "$cur" | Out-Null }   # (a junction: only the link goes)
    New-Item -ItemType Junction -Path $cur -Target $rel | Out-Null
    # (the link itself: the AI service's account may pass through it; the release's own access list does the rest)
    icacls.exe $cur /L /grant "$($ai):RX" /Q | Out-Null
}
# the release to go back to: the one BEFORE the one in use; only when there is none, the newest other one
# (an update cut off while it copied left a half copy that "Go back" took for a release) finished releases
# only: one being made is called ".new" until everything before the switch is done
function Get-Releases([string]$dir) { @(Get-ChildItem -LiteralPath $dir -Directory | Where-Object { $_.Name -notlike '.*' } | Sort-Object LastWriteTime -Descending) }
# (after a "Go back" and a new update, "Go back" went to the release that had been left) the one that ran until now is the one
# before the new one, whatever its date
function Set-ReleaseOrder([string]$prev, [string]$rel) {
    $now = Get-Date
    if ($prev -and (Test-Path -LiteralPath $prev)) { (Get-Item -LiteralPath $prev).LastWriteTime = $now.AddSeconds(-2) }
    (Get-Item -LiteralPath $rel).LastWriteTime = $now
}
function Get-OlderRelease([string]$dir, [string]$prev) {
    $all = @(Get-Releases $dir)
    $at = -1; for ($i = 0; $i -lt $all.Count; $i++) { if ($all[$i].FullName -eq $prev) { $at = $i } }
    if ($at -ge 0 -and $at + 1 -lt $all.Count) { return $all[$at + 1] }
    return $all | Where-Object { $_.FullName -ne $prev } | Select-Object -First 1
}
# a service that is slow to stop or start is judged by whether it answers, never by an error that ends the update
function Restart-Checked([string]$n) { try { Restart-RpService $n } catch { Write-Output "($n was slow to restart: $($_.Exception.Message))" } }
function Get-CurrentRelease { try { (Get-Item -LiteralPath (Join-Path $Base 'current')).Target | Select-Object -First 1 } catch { '' } }

# ------------------------------------------------------------------------------------------------ go back
if ($Rollback) {
    $prev = Get-CurrentRelease
    $older = Get-OlderRelease (Join-Path $Base 'releases') $prev
    if (-not $older) { Stop-Here 'no earlier release to go back to' }
    $was = if ($prev) { Split-Path $prev -Leaf } else { '(none)' }   # (a power cut in the middle of a switch leaves none)
    Write-Output "going back: $was -> $($older.Name)"
    Switch-Current $older.FullName; Restart-Checked $Svc.AI
    if (Test-Alive) { Write-Output "running $($older.Name)"; exit 0 }
    # back to the one that was in use: the service never stays down on a release that doesn't answer
    Write-Output "$($older.Name) did not answer: staying on $was"
    if ($prev) { Switch-Current $prev; Restart-Checked $Svc.AI; if (Test-Alive) { Write-Output "running $(Split-Path $prev -Leaf)" } }
    Stop-Here "$($older.Name) did not answer: see $Base\logs\AskMyModel-AI\service.log"
}

# ------------------------------------------------------------------------------------------------ the system
$os = Get-CimInstance Win32_OperatingSystem
if ([int]$os.BuildNumber -lt 17763) { Stop-Here "Windows 10 / Server 2019 (build 17763) or newer is needed (this is build $($os.BuildNumber))" }
if (-not [Environment]::Is64BitOperatingSystem) { Stop-Here 'a 64-bit Windows is needed' }
if (-not (Test-Path -LiteralPath (Join-Path $Kit 'bridge\server.js'))) { Stop-Here 'run it from the extracted kit folder (bridge\server.js not found)' }
$Version = 'unknown'; try { $Version = (Get-Content -Raw -LiteralPath (Join-Path $Kit 'VERSION.json') | ConvertFrom-Json).version } catch { }
$drive = Get-PSDrive -Name $Base.Substring(0, 1)
# (an update was refused, too, on a server that has the models and the engine already)
if ($Update -and $drive.Free -lt 3GB) { Stop-Here ("less than 3 GB free on {0}: an update needs room for the new version and a backup" -f $drive.Name) }
if (-not $Update -and $drive.Free -lt 15GB) { Stop-Here ("less than 15 GB free on {0}: (the AI models need about 5 GB, the engine about 2 GB)" -f $drive.Name) }
$ramGb = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
if ($ramGb -lt 8) { Write-Output "WARNING: this computer has $ramGb GB of memory; Ask My Model needs 8 GB or more (16 GB recommended)" }
$workstation = ($os.ProductType -eq 1)
if ($Update -and -not (Test-Path -LiteralPath $EnvF)) { Stop-Here "no Ask My Model installation in $Base (run install.ps1 without -Update first)" }

Say "Ask My Model $Version on $($os.Caption) (build $($os.BuildNumber)), into $Base"
if ($Update) {
    # no update without a backup (it said "backup made" also when it had failed). (it was made after
    # .env and the model definitions had been changed) before anything is changed, with the admin tool that is installed
    & $Node (Join-Path $Base 'kit\askmymodel-admin.js') backup | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Here 'the backup could not be made (is the disk full?): nothing was changed' }
    Write-Output 'backup made'
}
if (-not $Update) {
    foreach ($p in 3220, 11434) {
        $l = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($l) {
            $proc = (Get-Process -Id $l.OwningProcess -ErrorAction SilentlyContinue).Path
            if ($proc -and $proc -notlike "$Base\*") { Stop-Here "port $p is used by another program: $proc" }
        }
    }
}

# ------------------------------------------------------------------------------------------------ folders
Say 'folders'
function Set-Acl2([string]$path, [string[]]$grants, [switch]$Here) {
    $inherit = if ($Here) { '' } else { '(OI)(CI)' }
    $args2 = @($path, '/inheritance:r', '/grant:r', "$($SYSTEM):$($inherit)F", "$($ADMINS):$($inherit)F")
    foreach ($g in $grants) { $args2 += '/grant'; $args2 += $g }
    & icacls.exe @args2 /Q | Out-Null
    if ($LASTEXITCODE -ne 0) { Stop-Here "could not set who may use $path" }
}
# a new installation is administrators-only from its first moment: until the detailed rights below were set, other
# accounts of this computer could read the new .env and change the downloaded programs
if (-not $Update) { New-Item -ItemType Directory -Force -Path $Base | Out-Null; Set-Acl2 $Base @() }
foreach ($d in 'bin', 'kit', 'releases', 'config', 'config\services', 'secure', 'secure\panel-keys', 'models', 'state', 'logs', 'logs\bridge-app',
    'ollama-models', 'ollama-home', 'backups', 'incoming') { New-Item -ItemType Directory -Force -Path (Join-Path $Base $d) | Out-Null }
foreach ($n in $Svc.Values) { New-Item -ItemType Directory -Force -Path (Join-Path $Base "logs\$n") | Out-Null }

# ------------------------------------------------------------------------------------------------ downloads
function Get-Download([string]$url, [string]$file) {
    Write-Output "downloading $url"
    Invoke-WebRequest -UseBasicParsing -Uri $url -OutFile $file
}
function Assert-Signed([string]$file, [string]$publisher) {
    $s = Get-AuthenticodeSignature -LiteralPath $file
    if ($s.Status -ne 'Valid') { Stop-Here "$(Split-Path $file -Leaf) is not validly signed ($($s.Status)): not used" }
    if ($s.SignerCertificate.Subject -notmatch [regex]::Escape($publisher)) { Stop-Here "$(Split-Path $file -Leaf) is signed by $($s.SignerCertificate.Subject), not $($publisher): not used" }
}
function Get-Sha([string]$file) { (Get-FileHash -Algorithm SHA256 -LiteralPath $file).Hash.ToLowerInvariant() }
$dl = Join-Path $Base ("incoming\dl-" + [guid]::NewGuid().ToString('N').Substring(0, 8))
New-Item -ItemType Directory -Force -Path $dl | Out-Null
try {
    # the approved Node.js LTS line, named in the kit's node-version (one number, shared with the Linux kit;
    # 26 = Active LTS on 21 Dec 2026): its newest release, checked against nodejs.org's SHASUMS and Authenticode.
    # An update never replaces the Node.js the services are running on (the admin service runs this very update on it):
    # it says so, and a new install gets the approved line.
    $nodeMajor = 26; $nv = Join-Path $Kit 'node-version'
    if (Test-Path -LiteralPath $nv) { $x = ((Get-Content -Raw -LiteralPath $nv) -replace '[^0-9]', ''); if ($x -match '^\d{2,3}$') { $nodeMajor = [int]$x } }
    $needNode = $true
    if (Test-Path -LiteralPath $Node) {
        $v = [int](& $Node -p "process.versions.node.split('.')[0]")
        if ($v -ge $nodeMajor) { $needNode = $false }
        elseif ($Update) { $needNode = $false; Write-Output "Node.js $(& $Node -v) stays on this server (the approved line is $nodeMajor; on Windows it is installed with a new install)" }
    }
    if ($needNode) {
        Say "Node.js $nodeMajor LTS"
        $rel = (Invoke-RestMethod -UseBasicParsing -Uri 'https://nodejs.org/dist/index.json') | Where-Object { $_.version -like "v$nodeMajor.*" -and $_.lts -and ($_.files -contains 'win-x64-zip') } | Select-Object -First 1
        if (-not $rel) { Stop-Here "Node.js $nodeMajor was not found on nodejs.org" }
        $name = "node-$($rel.version)-win-x64.zip"
        Get-Download "https://nodejs.org/dist/$($rel.version)/SHASUMS256.txt" (Join-Path $dl 'node-sums.txt')
        $want = (Select-String -LiteralPath (Join-Path $dl 'node-sums.txt') -Pattern ("^([0-9a-f]{64})\s+" + [regex]::Escape($name) + "$")).Matches[0].Groups[1].Value
        Get-Download "https://nodejs.org/dist/$($rel.version)/$name" (Join-Path $dl $name)
        if ((Get-Sha (Join-Path $dl $name)) -ne $want) { Stop-Here 'the Node.js download does not match its published checksum' }
        tar.exe -xf (Join-Path $dl $name) -C $dl; if ($LASTEXITCODE -ne 0) { Stop-Here 'the Node.js archive could not be unpacked' }
        Assert-Signed (Join-Path $dl "node-$($rel.version)-win-x64\node.exe") 'OpenJS Foundation'
        if (Test-Path -LiteralPath (Join-Path $Bin 'node')) { Remove-Item -LiteralPath (Join-Path $Bin 'node') -Recurse -Force }
        Move-Item -LiteralPath (Join-Path $dl "node-$($rel.version)-win-x64") -Destination (Join-Path $Bin 'node')
    }
    Write-Output ("node " + (& $Node -v))

    # Ollama: the version the model library was tested with; checked against the release's sha256sum.txt and signature
    if (-not (Test-Path -LiteralPath $Ollama)) {
        $lib = Get-Content -Raw -LiteralPath (Join-Path $Kit 'bridge\data\model-library.json') | ConvertFrom-Json
        $ov = [string]$lib.engine.ollama
        if ($ov -notmatch '^\d+(\.\d+){1,3}$') { Stop-Here 'the model library names no tested Ollama version' }
        Say "Ollama $ov (the AI engine; models in $Base\ollama-models, 127.0.0.1 only)"
        $u = "https://github.com/ollama/ollama/releases/download/v$ov"
        Get-Download "$u/sha256sum.txt" (Join-Path $dl 'ollama-sums.txt')
        $m = Select-String -LiteralPath (Join-Path $dl 'ollama-sums.txt') -Pattern '^([0-9a-f]{64})\s+\*?\.?/?ollama-windows-amd64\.zip$'
        if (-not $m) { Stop-Here "Ollama $ov has no published checksum for ollama-windows-amd64.zip" }
        Get-Download "$u/ollama-windows-amd64.zip" (Join-Path $dl 'ollama.zip')
        if ((Get-Sha (Join-Path $dl 'ollama.zip')) -ne $m.Matches[0].Groups[1].Value) { Stop-Here 'the Ollama download does not match its published checksum' }
        New-Item -ItemType Directory -Force -Path (Join-Path $dl 'ollama') | Out-Null
        tar.exe -xf (Join-Path $dl 'ollama.zip') -C (Join-Path $dl 'ollama'); if ($LASTEXITCODE -ne 0) { Stop-Here 'the Ollama archive could not be unpacked' }
        Assert-Signed (Join-Path $dl 'ollama\ollama.exe') 'Ollama'
        Move-Item -LiteralPath (Join-Path $dl 'ollama') -Destination (Join-Path $Bin 'ollama')
    }

    # cloudflared (the Cloudflare tunnel; installed only, switched on from the panel): checked with Windows' signature check
    if (-not (Test-Path -LiteralPath $Cloudflared)) {
        Say 'cloudflared (installed only; the panel switches a tunnel on)'
        New-Item -ItemType Directory -Force -Path (Join-Path $Bin 'cloudflared') | Out-Null
        Get-Download 'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe' (Join-Path $dl 'cloudflared.exe')
        Assert-Signed (Join-Path $dl 'cloudflared.exe') 'Cloudflare'
        Move-Item -LiteralPath (Join-Path $dl 'cloudflared.exe') -Destination $Cloudflared
    }
} finally { Remove-Item -LiteralPath $dl -Recurse -Force -ErrorAction SilentlyContinue }

# ------------------------------------------------------------------------------------------------ Ask My Model's programs
Say 'Ask My Model service program and admin tool'
$hostChanged = $true
if (Test-Path -LiteralPath $HostExe) { $hostChanged = (Get-Sha $HostExe) -ne (Get-Sha (Join-Path $Kit 'bin\AskMyModel-Host.exe')) }
if ($hostChanged) {
    # (a running program can't be replaced but can be renamed: the services take the new one when they restart)
    Get-ChildItem -LiteralPath $Bin -Filter 'AskMyModel-Host.exe.old-*' -ErrorAction SilentlyContinue | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Force -ErrorAction SilentlyContinue }
    if (Test-Path -LiteralPath $HostExe) { Rename-Item -LiteralPath $HostExe -NewName ("AskMyModel-Host.exe.old-" + (Get-Date -Format 'yyyyMMddHHmmss')) }
    Copy-Item -LiteralPath (Join-Path $Kit 'bin\AskMyModel-Host.exe') -Destination $HostExe
}
$kitDir = Join-Path $Base 'kit'
foreach ($f in 'askmymodel-admin.js', 'askmymodel-admin.cmd', 'panel-accounts.ps1', 'panel-access.ps1', 'install.ps1', 'uninstall.ps1', 'check.ps1', 'env.windows.example', 'VERSION.json', 'README.txt') {
    Copy-Item -LiteralPath (Join-Path $Kit $f) -Destination $kitDir -Force
}
foreach ($d in 'iis', 'cloudflared') { Copy-Item -LiteralPath (Join-Path $Kit $d) -Destination $kitDir -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $Kit 'bridge\data\model-library.json') -Destination (Join-Path $kitDir 'model-library.json') -Force

# ------------------------------------------------------------------------------------------------ settings
Say 'settings (.env)'
function New-Secret { $b = New-Object byte[] 24; [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); -join ($b | ForEach-Object { $_.ToString('x2') }) }
if (-not (Test-Path -LiteralPath $EnvF)) {
    $t = (Get-Content -Raw -LiteralPath (Join-Path $Kit 'env.windows.example')).Replace('{{BASE}}', $Base)
    if ($ClientId -match '^[0-9a-fA-F-]{36}$') { $t = $t -replace '(?m)^ASKMYMODEL_SERVICE_CLIENT_ID=.*$', "ASKMYMODEL_SERVICE_CLIENT_ID=$ClientId" }
    if ($TenantId -match '^[0-9a-fA-F-]{36}$') { $t = $t -replace '(?m)^ASKMYMODEL_SERVICE_TENANT_ID=.*$', "ASKMYMODEL_SERVICE_TENANT_ID=$TenantId" }
    if ($PublicUrl -match '^https://[A-Za-z0-9.-]+(:\d+)?/?$') { $t = $t -replace '(?m)^ASKMYMODEL_PUBLIC_URL=.*$', ("ASKMYMODEL_PUBLIC_URL=" + $PublicUrl.TrimEnd('/')) }
    $t = $t.TrimEnd() + "`nASKMYMODEL_SERVICE_ACCESS_KEY=$(New-Secret)`nASKMYMODEL_SERVICE_VIEW_KEY=$(New-Secret)`n"
    [IO.File]::WriteAllText($EnvF, $t, (New-Object Text.UTF8Encoding($false)))
    Write-Output "made $EnvF (admin and view keys generated; they are never printed)"
} else {
    $t = [IO.File]::ReadAllText($EnvF)
    if ($t -notmatch '(?m)^ASKMYMODEL_SERVICE_VIEW_KEY=') { $t = $t.TrimEnd() + "`nASKMYMODEL_SERVICE_VIEW_KEY=$(New-Secret)`n"; Write-Output 'view key made (never printed)' }
    if ($t -notmatch '(?m)^ASKMYMODEL_EMBED_MODEL=') { $t = $t.TrimEnd() + "`nASKMYMODEL_EMBED_MODEL=nomic-embed-text`n" }
    $t = $t -replace '(?m)^ASKMYMODEL_AI_QUEUE=4\r?$', 'ASKMYMODEL_AI_QUEUE=6'
    [IO.File]::WriteAllText($EnvF, $t, (New-Object Text.UTF8Encoding($false)))
    Write-Output "kept the existing $EnvF"
}

Say 'model definitions (metadata only)'
if (Test-Path -LiteralPath (Join-Path $Kit 'models')) {
    foreach ($d in Get-ChildItem -LiteralPath (Join-Path $Kit 'models') -Directory) {
        $have = Join-Path $Base "models\$($d.Name)\definition.json"
        $item = Get-Item -LiteralPath $have -ErrorAction SilentlyContinue
        if ($item -and ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { Write-Output "WARNING: $have is a link: left as it is"; continue }
        $made = { param($f) try { $s = [IO.File]::ReadAllText($f); if ($s.Length -gt 0) { ([regex]::Match($s.Substring(0, [Math]::Min(65536, $s.Length)), '"extractedAt":\s*"([^"]*)"')).Groups[1].Value } } catch { '' } }
        if (-not $item -or ((& $made (Join-Path $d.FullName 'definition.json')) -gt (& $made $have))) {
            New-Item -ItemType Directory -Force -Path (Split-Path $have) | Out-Null
            Copy-Item -LiteralPath (Join-Path $d.FullName 'definition.json') -Destination $have -Force
            Write-Output "model definition: $($d.Name)"
        }
    }
}

# ------------------------------------------------------------------------------------------------ services
Say 'Windows services'
$port = Get-Port
$parallel = '2'; $pf = Join-Path $Config 'ollama-parallel'
if (Test-Path -LiteralPath $pf) { $x = (Get-Content -LiteralPath $pf -TotalCount 1).Trim(); if ($x -match '^(1|2|3|4|6|8)$') { $parallel = $x } }
function Write-ServiceSettings([string]$name, [hashtable]$s) {
    $json = $s | ConvertTo-Json -Depth 4
    [IO.File]::WriteAllText((Join-Path $Config "services\$name.json"), $json, (New-Object Text.UTF8Encoding($false)))
}
Write-ServiceSettings $Svc.AI @{ exe = $Node; args = @("$Base\current\server.js"); cwd = "$Base\current"; restartSec = 5
    env = @{ ASKMYMODEL_STORE_DIR = "$Base\state"; NODE_ENV = 'production'; ASKMYMODEL_SUPERVISED = '1' } }
# (measured 17 Dec 2026, no GPU: 2 questions side by side answered the most in time; both models kept loaded)
Write-ServiceSettings $Svc.Ollama @{ exe = $Ollama; args = @('serve'); cwd = "$Base\ollama-home"; restartSec = 5
    env = @{ OLLAMA_HOST = '127.0.0.1:11434'; OLLAMA_MODELS = "$Base\ollama-models"; OLLAMA_KEEP_ALIVE = '-1'; OLLAMA_NUM_PARALLEL = $parallel
        OLLAMA_MAX_LOADED_MODELS = '2'; OLLAMA_MAX_QUEUE = '64'; USERPROFILE = "$Base\ollama-home"; HOME = "$Base\ollama-home" } }
# (60 s between retries: when Cloudflare refuses new quick tunnels, fast retries keep its limit hit)
Write-ServiceSettings $Svc.Quick @{ exe = $Cloudflared; args = @('tunnel', '--no-autoupdate', '--url', "http://127.0.0.1:$port"); restartSec = 60; env = @{} }
# (the token: read from secure\tunnel-token by this service's own account only, into the program's environment)
Write-ServiceSettings $Svc.Named @{ exe = $Cloudflared; args = @('tunnel', '--no-autoupdate', 'run'); restartSec = 30; envFile = "$Secure\tunnel-token"; env = @{} }

function Set-RpService([string]$name, [string]$what, [string]$mode, [string]$start, [string]$about) {
    # (no quotes needed: the folder has no spaces, checked above)
    $bin = "$HostExe $mode"
    $made = $false
    if (-not (Get-Service -Name $name -ErrorAction SilentlyContinue)) {
        $made = $true
        New-Service -Name $name -BinaryPathName $bin -DisplayName $what -StartupType Manual | Out-Null
        Write-Output "made the service $name"
    } else { sc.exe config $name binPath= $bin | Out-Null }
    if ($name -eq $Svc.Admin) { sc.exe config $name obj= LocalSystem | Out-Null } else { sc.exe config $name obj= "NT SERVICE\$name" | Out-Null }
    sc.exe sidtype $name unrestricted | Out-Null
    sc.exe description $name $about | Out-Null
    sc.exe failure $name reset= 86400 actions= restart/5000/restart/15000/restart/60000 | Out-Null
    if ($start -eq 'auto') { sc.exe config $name start= auto | Out-Null } elseif ($made) { sc.exe config $name start= demand | Out-Null }   # (running the installer again switched the tunnel's own start off)
}
Set-RpService $Svc.AI 'Ask My Model' "service $($Svc.AI)" 'auto' 'Ask My Model: answers Power BI questions (127.0.0.1 only; the tunnel or IIS is the way in)'
Set-RpService $Svc.Ollama 'Ask My Model engine (Ollama)' "service $($Svc.Ollama)" 'auto' 'Ask My Model: the local AI engine (127.0.0.1:11434 only)'
Set-RpService $Svc.Quick 'Ask My Model temporary address (Cloudflare)' "service $($Svc.Quick)" 'manual' 'Ask My Model: a Cloudflare quick tunnel (its address changes at every start); switched on from the Server Panel'
Set-RpService $Svc.Named 'Ask My Model fixed address (Cloudflare)' "service $($Svc.Named)" 'manual' 'Ask My Model: the Cloudflare named tunnel of the fixed address; switched on from the Server Panel'
Set-RpService $Svc.Admin 'Ask My Model admin actions' 'agent' 'auto' 'Ask My Model: the fixed actions the Server Panel may run (its two accounts only)'

# ------------------------------------------------------------------------------------------------ who may read what
Say 'access to the folders (each service account: only its own folders)'
Set-Acl2 $Base @("$($AUTH):RX")                           # (SYSTEM and administrators; others may only pass through)
Set-Acl2 $Bin @("$($AUTH):(OI)(CI)RX")                     # programs only: anyone may run them, nobody but administrators may change them
Set-Acl2 (Join-Path $Base 'kit') @()
Set-Acl2 (Join-Path $Base 'releases') @("$($ai):(OI)(CI)RX")
Set-Acl2 $Config @("$($ai):(OI)(CI)RX")
Set-Acl2 (Join-Path $Config 'services') @("$($ai):(OI)(CI)RX", "$($ol):(OI)(CI)RX", "$($qt):(OI)(CI)RX", "$($nt):(OI)(CI)RX")
Set-Acl2 $Secure @()
Set-Acl2 (Join-Path $Base 'logs') @()
foreach ($d in 'models', 'state', 'logs\bridge-app') { Set-Acl2 (Join-Path $Base $d) @("$($ai):(OI)(CI)M") }
Set-Acl2 (Join-Path $Base "logs\$($Svc.AI)") @("$($ai):(OI)(CI)M")
Set-Acl2 (Join-Path $Base "logs\$($Svc.Ollama)") @("$($ol):(OI)(CI)M")
Set-Acl2 (Join-Path $Base "logs\$($Svc.Quick)") @("$($qt):(OI)(CI)M")
Set-Acl2 (Join-Path $Base "logs\$($Svc.Named)") @("$($nt):(OI)(CI)M")
Set-Acl2 (Join-Path $Base "logs\$($Svc.Admin)") @()
foreach ($d in 'ollama-models', 'ollama-home') { Set-Acl2 (Join-Path $Base $d) @("$($ol):(OI)(CI)M") }
foreach ($d in 'backups', 'incoming') { Set-Acl2 (Join-Path $Base $d) @() }
if (Test-Path -LiteralPath "$Secure\tunnel-token") { icacls.exe "$Secure\tunnel-token" /grant "$($nt):(R)" /Q | Out-Null }

# the tunnel can't reach this server's private networks (only Cloudflare and 127.0.0.1)
$fw = 'Ask My Model tunnel: no private networks'
if (-not (Get-NetFirewallRule -DisplayName $fw -ErrorAction SilentlyContinue)) {
    New-NetFirewallRule -DisplayName $fw -Direction Outbound -Action Block -Program $Cloudflared `
        -RemoteAddress @('10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '169.254.0.0/16', '100.64.0.0/10') | Out-Null
}

# ------------------------------------------------------------------------------------------------ the encrypted link
if (-not $NoSsh) {
    Say 'OpenSSH Server (the Server Panel''s encrypted connection)'
    if (-not (Get-Service -Name sshd -ErrorAction SilentlyContinue)) {
        $cap = Get-WindowsCapability -Online | Where-Object { $_.Name -like 'OpenSSH.Server*' } | Select-Object -First 1
        if (-not $cap) { Stop-Here 'Windows offers no OpenSSH Server here (install it from Settings > Optional features, then run this again)' }
        Add-WindowsCapability -Online -Name $cap.Name | Out-Null
    }
    Set-Service -Name sshd -StartupType Automatic
    Start-Service -Name sshd
    $rule = Get-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -ErrorAction SilentlyContinue
    if (-not $rule) { New-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' -DisplayName 'OpenSSH Server (sshd)' -Enabled True -Direction Inbound -Protocol TCP -Action Allow -LocalPort 22 | Out-Null }
    elseif ($rule.Enabled -ne 'True') { Enable-NetFirewallRule -Name 'OpenSSH-Server-In-TCP' }
    Write-Output ("sshd " + (Get-Service sshd).Status)
}
if ($workstation -and -not $KeepSleep) {
    Say 'this is a Windows 10/11 PC: it no longer sleeps or hibernates while plugged in (Ask My Model must stay reachable)'
    powercfg.exe /change standby-timeout-ac 0 | Out-Null; powercfg.exe /change hibernate-timeout-ac 0 | Out-Null
}

# ------------------------------------------------------------------------------------------------ the release
Say "AI service release $Version"
$prev = Get-CurrentRelease
$final = Join-Path $Base ("releases\$Version-" + (Get-Date -Format 'yyyyMMdd-HHmmss'))
$rel = Join-Path $Base 'releases\.new'   # (in the same folder, so its access rights are the ones a release has)
if (Test-Path -LiteralPath $rel) { Remove-Item -LiteralPath $rel -Recurse -Force }
Copy-Item -LiteralPath (Join-Path $Kit 'bridge') -Destination $rel -Recurse
foreach ($d in 'models', 'logs') { if (Test-Path -LiteralPath (Join-Path $rel $d)) { Remove-Item -LiteralPath (Join-Path $rel $d) -Recurse -Force } }
New-Item -ItemType SymbolicLink -Path (Join-Path $rel '.env') -Target $EnvF | Out-Null
# the panel's people (admins, viewers) written again from the people list (accounts, key files, SSH settings)
if (Test-Path -LiteralPath (Join-Path $Secure 'people')) {
    & $Node (Join-Path $kitDir 'askmymodel-admin.js') access-rebuild
    if ($LASTEXITCODE -ne 0) { Write-Output "warning: the panel's access was not written again; at the server: $kitDir\panel-access.ps1 -Key <admin panel key> -AnyAddress" }
}

Write-Output ("switching: " + $(if ($prev) { Split-Path $prev -Leaf } else { '(none)' }) + " -> $(Split-Path $final -Leaf)")
Rename-Item -LiteralPath $rel -NewName (Split-Path $final -Leaf); $rel = $final; (Get-Item -LiteralPath $rel).LastWriteTime = Get-Date
Switch-Current $rel
# (a failure here ended the update on the new release with the old one still running) said, and judged below by whether it answers
try { Start-Service -Name $Svc.Ollama } catch { Write-Output "WARNING: the AI engine could not be started: $($_.Exception.Message)" }
if (-not (Test-Ollama)) { Write-Output "WARNING: the AI engine did not answer yet: see $Base\logs\$($Svc.Ollama)\service.log" }
if (-not $SkipModels) {
    $env:OLLAMA_HOST = '127.0.0.1:11434'
    $chat = Get-EnvValue 'ASKMYMODEL_OLLAMA_MODEL'; if (-not $chat) { $chat = 'qwen2.5:3b-instruct' }
    $embed = Get-EnvValue 'ASKMYMODEL_EMBED_MODEL'; if (-not $embed) { $embed = 'nomic-embed-text' }
    $tags = try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 -Uri 'http://127.0.0.1:11434/api/tags').Content } catch { '' }
    foreach ($m in @($chat, $embed)) {
        if ($m -match '^(off|none)$' -or $m -notmatch '^[a-z0-9][a-z0-9._-]{0,63}(:[a-z0-9._-]{1,32})?$') { continue }
        if ($tags -notmatch [regex]::Escape('"' + $m)) {
            Write-Output "downloading the AI model $m (this can take a while)"
            & $Ollama pull $m
            if ($LASTEXITCODE -ne 0) { Write-Output "WARNING: $m could not be downloaded now (AI model... in the panel downloads it later)" }
        }
    }
}
Start-Service -Name $Svc.Admin -ErrorAction SilentlyContinue
$signin = (Get-EnvValue 'ASKMYMODEL_SERVICE_CLIENT_ID') -and (Get-EnvValue 'ASKMYMODEL_SERVICE_TENANT_ID')
if ($signin -or $Update) {
    Restart-Checked $Svc.AI
    if (Test-Alive) {
        Write-Output ("the AI service answers: " + (Invoke-WebRequest -UseBasicParsing -Uri ("http://127.0.0.1:{0}/ping" -f (Get-Port))).Content)
        # keep the newest 3 releases (the running one and two to go back to)
        Set-ReleaseOrder $prev $rel
        Get-Releases (Join-Path $Base 'releases') | Select-Object -Skip 3 |
            Where-Object { $_.FullName -ne $rel } | ForEach-Object { Remove-Item -LiteralPath $_.FullName -Recurse -Force -ErrorAction SilentlyContinue }
        Write-Output "updated to $(Split-Path $rel -Leaf)"
    } elseif ($prev) {
        Write-Output "the new release did not answer: going back to $(Split-Path $prev -Leaf)"
        Get-Content -LiteralPath "$Base\logs\$($Svc.AI)\service.log" -Tail 40 -ErrorAction SilentlyContinue
        Switch-Current $prev; Restart-Checked $Svc.AI
        # the release that didn't answer is removed: never one to go back to, never in a good one's place
        if (Test-Alive) { Write-Output "back on $(Split-Path $prev -Leaf)"; Remove-Item -LiteralPath $rel -Recurse -Force -ErrorAction SilentlyContinue }
        else { Write-Output "$(Split-Path $prev -Leaf) does not answer either: see $Base\logs\$($Svc.AI)\service.log" }
        exit 1
    } else { Stop-Here "the AI service did not answer: see $Base\logs\$($Svc.AI)\service.log" }
} else {
    Write-Output ''
    Write-Output "NEXT: put ASKMYMODEL_SERVICE_CLIENT_ID and ASKMYMODEL_SERVICE_TENANT_ID in $EnvF (notepad, as Administrator),"
    Write-Output "      then: Start-Service $($Svc.AI)"
}
# (the admin service takes the new AskMyModel-Host.exe after this update has answered the panel)
if ($Update -and $hostChanged) {
    Start-Process -WindowStyle Hidden -FilePath powershell.exe -ArgumentList '-NoProfile', '-Command', "Start-Sleep 20; Restart-Service -Name $($Svc.Admin) -Force"
}
Say 'installed.'
if (-not $Update) {
    Write-Output "Next: give this server the Server Panel's key (the panel shows it):"
    Write-Output "      $kitDir\panel-access.ps1 -Key C:\path\askmymodel-panel.pub -AnyAddress     (or -From <the office's IP>)"
    Write-Output "Then in the panel: Security > Change address... (README.txt, step 3)."
}
exit 0
