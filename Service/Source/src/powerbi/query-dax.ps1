# Executes ONE read-only DAX query against the running Power BI Desktop model.
# Input  (stdin, UTF-8 JSON): {"dax":"EVALUATE ...","maxRows":200,"timeoutSeconds":45,"port":52278}  (port optional)
# Output (stdout, UTF-8 JSON): {"ok":true,"port":n,"adomd":"ver","columns":[..],"rows":[..],"truncated":bool}
# Errors (stderr, UTF-8 JSON): {"ok":false,"stage":"input|connect|execute|read","message":"..."}
# Exit codes: 0 ok, 2 Power BI not reachable, 3 query rejected by the model, 4 timed out (cancelled in Power BI),
#             5 not enough memory in Power BI, 1 other failure.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::InputEncoding = $utf8
[Console]::OutputEncoding = $utf8

. (Join-Path $PSScriptRoot "pbi-connection.ps1")

function Write-Failure([string]$stage, [string]$message, [int]$code) {
    $obj = [ordered]@{ ok = $false; stage = $stage; message = $message }
    [Console]::Error.WriteLine(($obj | ConvertTo-Json -Compress))
    exit $code
}

$stage = "input"
try {
    $inputText = [Console]::In.ReadToEnd()
    if ([string]::IsNullOrWhiteSpace($inputText)) { throw "No DAX request was provided on stdin." }
    $payload = $inputText | ConvertFrom-Json
    $dax = [string]$payload.dax
    if ([string]::IsNullOrWhiteSpace($dax) -or $dax -notmatch '^\s*EVALUATE\b') {
        throw "Only a single read-only DAX query starting with EVALUATE is accepted."
    }
    # (same length limit as validateDaxSafety in dax-runner.js: the value profile of a model with many text
    # columns is one long UNION query)
    if ($dax.Length -gt 200000 -or $dax.Contains(';')) { throw "DAX query rejected by safety checks." }
    $maxRows = 200
    if ($payload.maxRows) { $maxRows = [Math]::Min(50000, [Math]::Max(1, [int]$payload.maxRows)) }
    $timeoutSeconds = 45
    if ($payload.timeoutSeconds) { $timeoutSeconds = [Math]::Min(300, [Math]::Max(5, [int]$payload.timeoutSeconds)) }

    $stage = "connect"
    $adomd = Import-AskMyModelAdomdClient
    # The bridge names the model to use (the report the question came from); otherwise discover one.
    if ($payload.port) { $port = [int]$payload.port } else { $port = Get-PowerBIDesktopPort }
    # Timeout in the connection string is enforced by Power BI's engine itself: when it expires the query is
    # cancelled there and its memory released (killing this script alone would leave the query running).
    $conn = [Microsoft.AnalysisServices.AdomdClient.AdomdConnection]::new("Data Source=localhost:$port;Timeout=$timeoutSeconds;")
    try {
        $conn.Open()
        $stage = "execute"
        $cmd = $conn.CreateCommand()
        $cmd.CommandText = $dax
        $cmd.CommandTimeout = $timeoutSeconds
        $reader = $cmd.ExecuteReader()
        try {
            $stage = "read"
            $columns = @()
            for ($i = 0; $i -lt $reader.FieldCount; $i++) { $columns += $reader.GetName($i) }
            $rows = [System.Collections.Generic.List[object]]::new()
            $truncated = $false
            while ($reader.Read()) {
                if ($rows.Count -ge $maxRows) { $truncated = $true; break }
                $row = [ordered]@{}
                for ($i = 0; $i -lt $reader.FieldCount; $i++) {
                    $value = $reader.GetValue($i)
                    if ($null -eq $value -or $value -is [DBNull]) { $row[$columns[$i]] = $null }
                    elseif ($value -is [DateTime]) { $row[$columns[$i]] = $value.ToString("yyyy-MM-ddTHH:mm:ss") }
                    elseif ($value -is [double] -or $value -is [single]) {
                        if ([double]::IsNaN($value) -or [double]::IsInfinity($value)) { $row[$columns[$i]] = $null } else { $row[$columns[$i]] = [double]$value }
                    }
                    elseif ($value -is [decimal] -or $value -is [int64] -or $value -is [int32] -or $value -is [int16] -or $value -is [byte]) { $row[$columns[$i]] = $value }
                    elseif ($value -is [bool]) { $row[$columns[$i]] = $value }
                    else { $row[$columns[$i]] = [string]$value }
                }
                $rows.Add([pscustomobject]$row)
            }
        }
        finally { $reader.Close(); $cmd.Dispose() }
    }
    finally { $conn.Dispose() }

    $result = [ordered]@{
        ok = $true
        port = $port
        adomd = $adomd.Version
        columns = @($columns)
        rows = @($rows.ToArray())
        truncated = $truncated
    }
    [Console]::Out.Write(($result | ConvertTo-Json -Depth 6 -Compress))
    exit 0
}
catch {
    $detail = Get-AskMyModelErrorDetail $_.Exception
    if ($detail -match 'POWERBI_NOT_RUNNING' -or ($stage -eq "connect" -and $detail -match 'connect|refused|No connection|actively refused')) {
        Write-Failure "connect" $detail 2
    }
    if ($detail -match 'timed out|timeout|was cancelled|operation was canceled') { Write-Failure $stage $detail 4 }
    if ($detail -match 'not enough memory|out of memory|memory error|exceeds? the (allowed )?memory') { Write-Failure $stage $detail 5 }
    if ($stage -eq "execute" -or $stage -eq "read") { Write-Failure $stage $detail 3 }
    Write-Failure $stage $detail 1
}
