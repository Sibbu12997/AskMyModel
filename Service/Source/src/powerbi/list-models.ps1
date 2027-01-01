# Lists every running Power BI Desktop model on this PC.
# Output (stdout, UTF-8 JSON array):
#   [{"port":52278,"pid":1234,"desktopPid":1200,"title":"Sales Report","foreground":true,"started":"2026-10-15T09:00:00"}]
# title      = the .pbix name shown in the Power BI Desktop window title
# foreground = that Power BI Desktop window is the one the user is working in right now
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$utf8 = [System.Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = $utf8

$fgPid = [uint32]0
try {
    Add-Type -Namespace AskMyModel -Name Win -MemberDefinition @"
[DllImport("user32.dll")] public static extern System.IntPtr GetForegroundWindow();
[DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(System.IntPtr hWnd, out uint processId);
"@
    $h = [AskMyModel.Win]::GetForegroundWindow()
    [void][AskMyModel.Win]::GetWindowThreadProcessId($h, [ref]$fgPid)
} catch { }

$out = [System.Collections.Generic.List[object]]::new()
foreach ($p in @(Get-CimInstance Win32_Process -Filter "Name='msmdsrv.exe'" -ErrorAction SilentlyContinue)) {
    $port = 0
    # Power BI Desktop starts msmdsrv with -s "<workspace>\Data"; the port is written there.
    $m = [regex]::Match([string]$p.CommandLine, '-s\s+"?([^"]+?)"?(\s+-|$)')
    if ($m.Success) {
        $file = Join-Path $m.Groups[1].Value.Trim() "msmdsrv.port.txt"
        if (Test-Path -LiteralPath $file) {
            $digits = ((Get-Content -LiteralPath $file -Raw -Encoding Unicode) -replace '[^0-9]', '')
            if ($digits) { $port = [int]$digits }
        }
    }
    if (-not $port) {
        $c = Get-NetTCPConnection -State Listen -OwningProcess $p.ProcessId -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($c) { $port = [int]$c.LocalPort }
    }
    if (-not $port) { continue }

    $title = ""; $desktopPid = 0
    $parent = Get-Process -Id $p.ParentProcessId -ErrorAction SilentlyContinue
    if ($parent -and $parent.ProcessName -match 'PBIDesktop') {
        $desktopPid = $parent.Id
        $title = ([string]$parent.MainWindowTitle -replace '\s+-\s+Power BI Desktop.*$', '').Trim()
    }
    $started = ""
    try { $started = ([datetime]$p.CreationDate).ToString("yyyy-MM-ddTHH:mm:ss") } catch { }
    $out.Add([ordered]@{
        port = $port; pid = [int]$p.ProcessId; desktopPid = $desktopPid; title = $title
        foreground = ($desktopPid -ne 0 -and $desktopPid -eq [int]$fgPid); started = $started
    })
}
[Console]::Out.Write((ConvertTo-Json -InputObject @($out.ToArray()) -Compress -Depth 4))
