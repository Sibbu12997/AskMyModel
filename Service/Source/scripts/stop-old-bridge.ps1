# Stops any Ask My Model bridge (node.exe) already listening on the bridge port, so only the newest one runs.
# Used by server.js at startup. Never stops a program that is not node.exe.
# Output lines:  STOPPED:<pid,pid>   BLOCKED:<process name>:<pid>
param([int]$Port = 3210, [int]$Self = 0)
$ErrorActionPreference = "SilentlyContinue"
$stopped = @()
$owners = @(Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess -Unique)
foreach ($procId in $owners) {
    if (-not $procId -or $procId -eq $Self) { continue }
    $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
    if ($p -and $p.ProcessName -eq "node") {
        Stop-Process -Id $procId -Force -ErrorAction SilentlyContinue
        $stopped += $procId
    } elseif ($p) {
        Write-Output "BLOCKED:$($p.ProcessName):$procId"
    }
}
# Give Windows a moment to release the port.
if ($stopped.Count) { Start-Sleep -Milliseconds 800 }
Write-Output ("STOPPED:" + ($stopped -join ","))
