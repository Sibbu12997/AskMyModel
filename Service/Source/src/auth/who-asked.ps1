# Which Power BI Desktop sent a request? Walks up from the process that owns the client side of the
# connection (the visual's browser process inside Power BI Desktop) to its PBIDesktop.exe ancestor.
# Used by server.js so each question is answered from the report it came from, with no setup.
# Output (stdout, JSON): {"pid":1234,"desktopPid":1200,"chain":"msedgewebview2.exe(1234) < msedgewebview2.exe(1220) < PBIDesktop.exe(1200)"}
param([int]$ProcessId = 0)
$ErrorActionPreference = "SilentlyContinue"
$ProgressPreference = "SilentlyContinue"
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)

$all = @{}
foreach ($p in @(Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, Name)) { $all[[int]$p.ProcessId] = $p }
$names = [System.Collections.Generic.List[string]]::new()
$desktop = 0
$id = $ProcessId
for ($i = 0; $i -lt 12 -and $id -gt 0 -and $all.ContainsKey($id); $i++) {
    $p = $all[$id]
    $names.Add("$($p.Name)($id)")
    if ($p.Name -match '^PBIDesktop') { $desktop = $id; break }
    if ([int]$p.ParentProcessId -eq $id) { break }
    $id = [int]$p.ParentProcessId
}
# Only trustworthy if every open Power BI Desktop has its own browser process: if two Desktops shared one,
# requests from both would trace to the same Desktop. In that case report 0 (unknown) and let the bridge
# fall back to its other rules.
$desktops = @($all.Values | Where-Object { $_.Name -match '^PBIDesktop' })
$withBrowser = @($desktops | Where-Object { $d = [int]$_.ProcessId; @($all.Values | Where-Object { [int]$_.ParentProcessId -eq $d -and $_.Name -match 'msedgewebview2|CefSharp|CefSubprocess' }).Count -gt 0 })
$shared = $desktops.Count -gt 1 -and $withBrowser.Count -lt $desktops.Count
if ($shared) { $desktop = 0 }
# Which program a WebView2 browser belongs to, from its own command line (Windows starts it with
# --webview-exe-name=<host program> and the host's --user-data-dir). Needed because the browser process can
# outlive the process that started it, and then its parent chain no longer reaches PBIDesktop.exe.
$webviewExe = ""; $webviewData = ""
foreach ($n in $names) {
    if ($n -notmatch '^msedgewebview2\.exe\((\d+)\)$') { continue }
    $cl = [string](Get-CimInstance Win32_Process -Filter "ProcessId=$($Matches[1])" -Property CommandLine).CommandLine
    if (-not $webviewExe -and $cl -match '--webview-exe-name=("?)([^" ]+)\1') { $webviewExe = $Matches[2] }
    if (-not $webviewData -and $cl -match '--user-data-dir=(?:"([^"]+)"|(\S+))') { $webviewData = if ($Matches[1]) { $Matches[1] } else { $Matches[2] } }
}
[Console]::Out.Write((ConvertTo-Json -Compress -InputObject ([ordered]@{ pid = $ProcessId; desktopPid = $desktop; chain = ($names -join " < "); desktops = $desktops.Count; desktopsWithOwnBrowser = $withBrowser.Count; shared = $shared; webviewExe = $webviewExe; webviewData = $webviewData })))
