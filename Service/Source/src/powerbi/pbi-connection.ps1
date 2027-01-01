# Shared helpers for connecting to the Power BI Desktop Analysis Services instance.
# Dot-source this file:  . (Join-Path $PSScriptRoot "pbi-connection.ps1")
#
# Overrides (optional environment variables):
#   ASKMYMODEL_AS_PORT    - force a specific Power BI Desktop port (e.g. 52278)
#   ASKMYMODEL_ADOMD_DLL  - force a specific Microsoft.AnalysisServices.AdomdClient.dll

function Import-AskMyModelAdomdClient {
    $candidates = @()
    if ($env:ASKMYMODEL_ADOMD_DLL) { $candidates += $env:ASKMYMODEL_ADOMD_DLL }
    $candidates += @(
        "C:\Program Files\DAX Studio\bin\Microsoft.AnalysisServices.AdomdClient.dll",
        "C:\Program Files\Microsoft Power BI Desktop\bin\Microsoft.AnalysisServices.AdomdClient.dll"
    )
    foreach ($dll in $candidates) {
        if ($dll -and (Test-Path -LiteralPath $dll)) {
            $asm = [System.Reflection.Assembly]::LoadFrom($dll)
            return [pscustomobject]@{ Path = $dll; Version = $asm.GetName().Version.ToString() }
        }
    }
    # Last resort: an ADOMD.NET client installed in the GAC.
    try {
        $asm = [System.Reflection.Assembly]::LoadWithPartialName("Microsoft.AnalysisServices.AdomdClient")
        if ($asm) { return [pscustomobject]@{ Path = $asm.Location; Version = $asm.GetName().Version.ToString() } }
    } catch { }
    throw "ADOMD.NET client not found. Install DAX Studio or set ASKMYMODEL_ADOMD_DLL."
}

function Test-AskMyModelPort([int]$Port, [int]$TimeoutMs = 400) {
    $client = [System.Net.Sockets.TcpClient]::new()
    try {
        $task = $client.ConnectAsync("127.0.0.1", $Port)
        return ($task.Wait($TimeoutMs) -and $client.Connected)
    } catch { return $false }
    finally { $client.Dispose() }
}

# Returns the port of the running Power BI Desktop model.
# Power BI Desktop writes its local Analysis Services port to msmdsrv.port.txt (UTF-16)
# every time it starts, so the port is re-discovered instead of hard-coded.
function Get-PowerBIDesktopPort {
    if ($env:ASKMYMODEL_AS_PORT) { return [int]$env:ASKMYMODEL_AS_PORT }

    $roots = @(
        (Join-Path $env:LOCALAPPDATA "Microsoft\Power BI Desktop\AnalysisServicesWorkspaces"),
        (Join-Path $env:USERPROFILE "Microsoft\Power BI Desktop Store App\AnalysisServicesWorkspaces")
    ) | Where-Object { Test-Path -LiteralPath $_ }

    $portFiles = foreach ($root in $roots) {
        Get-ChildItem -LiteralPath $root -Directory -ErrorAction SilentlyContinue | ForEach-Object {
            $f = Join-Path $_.FullName "Data\msmdsrv.port.txt"
            if (Test-Path -LiteralPath $f) { Get-Item -LiteralPath $f }
        }
    }
    $listening = @()
    foreach ($file in ($portFiles | Sort-Object LastWriteTime -Descending)) {
        $raw = Get-Content -LiteralPath $file.FullName -Raw -Encoding Unicode -ErrorAction SilentlyContinue
        $digits = ($raw -replace '[^0-9]', '')
        if ($digits -and (Test-AskMyModelPort ([int]$digits))) { $listening += [int]$digits }
    }
    if ($listening.Count -ge 1) { return $listening[0] }   # newest running instance

    # Fallback: ask Windows which port msmdsrv.exe is listening on.
    $procs = Get-Process -Name msmdsrv -ErrorAction SilentlyContinue
    foreach ($p in $procs) {
        $conn = Get-NetTCPConnection -State Listen -OwningProcess $p.Id -ErrorAction SilentlyContinue |
            Where-Object { $_.LocalAddress -in @("127.0.0.1", "::1", "0.0.0.0", "::") } | Select-Object -First 1
        if ($conn) { return [int]$conn.LocalPort }
    }
    throw "POWERBI_NOT_RUNNING: No running Power BI Desktop model was found. Open the .pbix in Power BI Desktop (or set ASKMYMODEL_AS_PORT)."
}

# Flattens nested .NET exceptions so the real server message is not hidden
# behind a generic wrapper such as "Interface not implemented".
function Get-AskMyModelErrorDetail($exception) {
    $parts = @()
    $e = $exception
    $depth = 0
    while ($e -and $depth -lt 6) {
        $msg = "$($e.GetType().FullName): $($e.Message)"
        if ($e.PSObject.Properties.Name -contains 'Errors' -and $e.Errors) {
            foreach ($err in $e.Errors) { $msg += " | server: $($err.Message)" }
        }
        $parts += $msg
        $e = $e.InnerException
        $depth++
    }
    return ($parts -join " <- ")
}
