<#
Ask My Model - the Server Panel's access to this WINDOWS server, set at the server (PowerShell as Administrator).

    .\panel-access.ps1 -Key C:\Users\me\Downloads\askmymodel-panel.pub -AnyAddress        (the first admin)
    .\panel-access.ps1 -Key C:\...\askmymodel-panel.pub -From 203.0.113.10                (only from that address)
    .\panel-access.ps1 -Key C:\...\new-panel.pub -Name asha                              (admin "asha", or a new key for her)
    .\panel-access.ps1 -KitKey C:\...\askmymodel-approval.pub [-Name admin]               (an admin's approval key)
    .\panel-access.ps1 -Remove                                                           (all panel access away)

Day to day, an admin adds and removes people in the panel (People). This tool is for the first admin, for
the addresses the panel may connect from (-From / -AnyAddress), and when no admin can sign in any more (a lost PC,
key or password). Everything is kept in the people list (<base>\secure\people, administrators only) and written from
it by askmymodel-admin.js access-rebuild: the accounts askadmin / askview (no known password, no desktop or Remote Desktop
sign-in), their key files (each key runs only AskMyModel-Host.exe ssh: the fixed actions; the AI's port on 127.0.0.1
only) and the SSH server's settings for them (checked with sshd -t first; a mistake leaves the SSH server as it was).
#>
[CmdletBinding()]
param([string]$Key = '', [string]$Name = '', [string]$From = '', [switch]$AnyAddress, [string]$KitKey = '', [switch]$Remove)
$ErrorActionPreference = 'Stop'
$Base = Split-Path -Parent $PSScriptRoot
$Secure = Join-Path $Base 'secure'; $People = Join-Path $Secure 'people'; $FromF = Join-Path $Secure 'panel-from'
$Node = Join-Path $Base 'bin\node\node.exe'; $Admin = Join-Path $PSScriptRoot 'askmymodel-admin.js'
function Stop-Here([string]$m) { Write-Output $m; exit 1 }
$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Stop-Here 'run it in PowerShell opened as Administrator' }
function Write-Text([string]$file, [string]$text) { [IO.File]::WriteAllText($file, $text, (New-Object Text.UTF8Encoding($false))) }
$now = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")

if ($Remove) {
    foreach ($f in (Join-Path $Secure 'panel-keys\askadmin'), (Join-Path $Secure 'panel-keys\askview'), $People, "$People.prev", $FromF) { Remove-Item -LiteralPath $f -Force -ErrorAction SilentlyContinue }
    foreach ($u in 'askadmin', 'askview') { if (Get-LocalUser -Name $u -ErrorAction SilentlyContinue) { Disable-LocalUser -Name $u; taskkill.exe /F /FI "USERNAME eq $u" 2>$null | Out-Null } }
    Write-Output 'all Server Panel access is removed (open connections are closed)'; exit 0
}
if (-not (Test-Path -LiteralPath $Admin)) { Stop-Here 'askmymodel-admin.js is not installed: run install.ps1 first' }
if (-not ($Key -or $KitKey -or $From -or $AnyAddress)) { Stop-Here 'nothing to do (see the top of this file)' }
if ($Name -and $Name -cnotmatch '^[a-z][a-z0-9._-]{1,31}$') { Stop-Here 'a name is 2 to 32 small letters, digits, dot, dash or underscore, starting with a letter' }
# (Windows PowerShell 5.1 ends the script here when a program it runs writes an error, which is what this tool is there to repair)
$ErrorActionPreference = 'Continue'; & $Node $Admin access-rebuild 2>$null | Out-Null; $ErrorActionPreference = 'Stop'

# the addresses the panel may connect from (all people)
if ($From) {
    foreach ($p in $From.Split(',')) { if ($p -notmatch '^([0-9]{1,3}\.){3}[0-9]{1,3}(/([0-9]|[12][0-9]|3[0-2]))?$') { Stop-Here "not an IPv4 address or range: $p" } }
    Write-Text $FromF "$From`n"
} elseif ($AnyAddress) { Write-Text $FromF "any`n" }
if ($Key -and -not (Test-Path -LiteralPath $FromF)) {
    Write-Output 'give the address(es) the panel connects from: -From 203.0.113.10 (or a.b.c.d/nn, comma-separated)'
    Stop-Here '(-AnyAddress allows every address)'
}
function Read-Key([string]$file, [string]$pattern, [string]$what) {
    if (-not (Test-Path -LiteralPath $file)) { Stop-Here "no such file: $file" }
    $k = ((Get-Content -LiteralPath $file -TotalCount 1).Trim() -split '\s+')[0..1] -join ' '
    if ($k -cnotmatch $pattern) { Stop-Here "that is not $what" }
    return $k
}
$rows = @(); if (Test-Path -LiteralPath $People) { $rows = @(Get-Content -LiteralPath $People | Where-Object { $_ } | ForEach-Object { , ($_ -split "`t") }) }
if (Test-Path -LiteralPath $People) { Copy-Item -LiteralPath $People -Destination "$People.prev" -Force }

# an admin's panel key (a new admin, or a new key for one)
if ($Key) {
    $k = Read-Key $Key '^(ssh-ed25519|ecdsa-sha2-nistp256|ecdsa-sha2-nistp384) [A-Za-z0-9+/=]{60,}$' 'an ed25519 or ECDSA SSH public key (it starts with ssh-ed25519 ...)'
    $n = if ($Name) { $Name } else { 'admin' }
    if ($rows | Where-Object { $_[2] -eq $k -and $_[0] -ne $n }) { Stop-Here 'that panel key already belongs to someone else in the people list' }
    if ($rows | Where-Object { $_[0] -eq $n }) { $rows = @($rows | ForEach-Object { if ($_[0] -eq $n) { , @($_[0], 'admin', $k, $_[3], $_[4], $_[5]) } else { , $_ } }) }
    else { $rows += , @($n, 'admin', $k, '-', $now, 'panel-access.ps1') }
}
# an admin's approval key (the key updates and people changes must be signed with)
if ($KitKey) {
    $a = Read-Key $KitKey '^ssh-ed25519 [A-Za-z0-9+/=]{60,}$' 'an ssh-ed25519 public key (the approval key starts with ssh-ed25519 ...)'
    $n = if ($Name) { $Name } else { 'admin' }
    if (-not ($rows | Where-Object { $_[0] -eq $n -and $_[1] -eq 'admin' })) { Stop-Here "nobody called $n is an admin in the people list (give their panel key first: -Key ... -Name $n)" }
    if ($rows | Where-Object { $_[3] -eq $a -and $_[0] -ne $n }) { Stop-Here 'that approval key already belongs to someone else' }
    $rows = @($rows | ForEach-Object { if ($_[0] -eq $n) { , @($_[0], $_[1], $_[2], $a, $_[4], $_[5]) } else { , $_ } })
}
if ($Key -or $KitKey) { Write-Text $People ((($rows | ForEach-Object { $_ -join "`t" }) -join "`n") + "`n") }
& $Node $Admin access-rebuild
if ($LASTEXITCODE -ne 0) {
    if (-not (Test-Path -LiteralPath "$People.prev")) { Remove-Item -LiteralPath $People -Force -ErrorAction SilentlyContinue }   # (the first one: there was no list)
    else { Move-Item -LiteralPath "$People.prev" -Destination $People -Force; & $Node $Admin access-rebuild | Out-Null }
    Stop-Here 'the access could not be written: left as it was'
}
Remove-Item -LiteralPath "$People.prev" -Force -ErrorAction SilentlyContinue
Write-Output ''
Write-Output ('  allowed addresses: ' + $(if (Test-Path -LiteralPath $FromF) { (Get-Content -LiteralPath $FromF -TotalCount 1) } else { '-' }))
Write-Output "  put this server's SSH fingerprint in the panel (it proves the panel talks to this server):"
$keygen = Join-Path $env:SystemRoot 'System32\OpenSSH\ssh-keygen.exe'
foreach ($f in 'ssh_host_ed25519_key.pub', 'ssh_host_ecdsa_key.pub') {
    $k = Join-Path $env:ProgramData "ssh\$f"
    if (Test-Path -LiteralPath $k) { $l = (& $keygen -lf $k) -split '\s+'; Write-Output ('    ' + $l[1] + ' ' + $l[-1]) }
}
Write-Output 'done. In the panel: Add a server (or Settings), paste the fingerprint, then Check and save.'
