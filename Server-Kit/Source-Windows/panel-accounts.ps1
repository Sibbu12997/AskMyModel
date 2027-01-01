# Ask My Model - the Server Panel's two Windows accounts on this server (Windows server kit, first made 18 Dec 2026).
# Run by askmymodel-admin.js (access-rebuild) as SYSTEM or an administrator; safe to run again.
#
#   askadmin  (admins' panels)   askview  (viewers' panels)
#   - local accounts, NOT administrators; a long random password nobody knows (never shown or kept), never expires;
#   - may NOT sign in at this server's screen or by Remote Desktop (Windows' "Deny log on locally" and "Deny log on
#     through Remote Desktop Services" rights);
#   - sign in only through the SSH server with a panel's key, which runs only AskMyModel-Host.exe ssh (no shell, no
#     terminal, no file copy) and reaches only the AI's port on 127.0.0.1 (the key file's command= and the SSH
#     server's settings, written by askmymodel-admin.js).
$ErrorActionPreference = 'Stop'
foreach ($u in 'askadmin', 'askview') {
    $user = Get-LocalUser -Name $u -ErrorAction SilentlyContinue
    if (-not $user) {
        $bytes = New-Object byte[] 48
        [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
        # (letters, digits and signs, so any password rule of the server is met; nobody ever sees it)
        $pw = ConvertTo-SecureString ([Convert]::ToBase64String($bytes) + 'aZ9!') -AsPlainText -Force
        $role = if ($u -eq 'askadmin') { 'admin' } else { 'viewer' }
        New-LocalUser -Name $u -Password $pw -PasswordNeverExpires -UserMayNotChangePassword -AccountNeverExpires `
            -Description "Ask My Model Server Panel ($role), SSH key only" | Out-Null   # (Windows takes at most 48 letters here)
        Write-Output "made the account $u"
    } elseif (-not $user.Enabled) {
        Enable-LocalUser -Name $u
    }
    # never in a group with more rights
    foreach ($g in 'Administrators', 'Remote Desktop Users', 'Remote Management Users', 'Backup Operators', 'Power Users') {
        try { Remove-LocalGroupMember -Group $g -Member $u -ErrorAction Stop } catch { }
    }
}

# no sign-in at the screen or by Remote Desktop: add both accounts to the two "deny" rights (keeps what is there)
$sids = foreach ($u in 'askadmin', 'askview') { '*' + (Get-LocalUser -Name $u).SID.Value }
$work = Join-Path $env:TEMP ("askmymodel-rights-" + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $work | Out-Null
try {
    $inf = Join-Path $work 'rights.inf'
    secedit /export /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
    $lines = Get-Content -LiteralPath $inf
    $changed = $false
    foreach ($right in 'SeDenyInteractiveLogonRight', 'SeDenyRemoteInteractiveLogonRight') {
        $i = [Array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l -match "^$right\s*=" })
        if ($i -ge 0) {
            $have = ($lines[$i] -replace "^$right\s*=\s*", '') -split ',' | ForEach-Object { $_.Trim() } | Where-Object { $_ }
            $need = $sids | Where-Object { $have -notcontains $_ }
            if ($need) { $lines[$i] = "$right = " + (($have + $need) -join ','); $changed = $true }
        } else {
            $at = [Array]::FindIndex([string[]]$lines, [Predicate[string]] { param($l) $l -eq '[Privilege Rights]' })
            if ($at -lt 0) { $lines += '[Privilege Rights]'; $at = $lines.Count - 1 }
            $lines = $lines[0..$at] + @("$right = " + ($sids -join ',')) + $(if ($at + 1 -lt $lines.Count) { $lines[($at + 1)..($lines.Count - 1)] } else { @() })
            $changed = $true
        }
    }
    if ($changed) {
        Set-Content -LiteralPath $inf -Value $lines -Encoding Unicode
        secedit /configure /db (Join-Path $work 'rights.sdb') /cfg $inf /areas USER_RIGHTS /quiet | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "secedit could not set the sign-in rights ($LASTEXITCODE)" }
        Write-Output "askadmin and askview may not sign in at the screen or by Remote Desktop"
    }
} finally {
    Remove-Item -LiteralPath $work -Recurse -Force -ErrorAction SilentlyContinue
}
