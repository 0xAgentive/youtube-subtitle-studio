param(
    [switch]$NoOpen,
    [switch]$Restart,
    [switch]$Stop
)

[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$scriptDir = $PSScriptRoot
$productDir = (Get-Item $scriptDir).Parent.FullName
$watcherScript = Join-Path $scriptDir "web-watcher.mjs"
$healthUrl = "http://127.0.0.1:4173/api/health"
$pidFile = Join-Path ([Environment]::GetFolderPath('ApplicationData')) "youtube-subtitle-studio\web-watcher.pid"

$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
    $fallback = "C:\Program Files\nodejs\node.exe"
    if (Test-Path $fallback) { $nodeExe = $fallback } else { $nodeExe = "node" }
}

function Get-HealthResponse {
    try {
        $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -ErrorAction Stop
        if ($resp -and $resp.ok) { return $resp }
    } catch {}
    return $null
}

function Test-IsIdeHostedProcess {
    param([int]$TargetPid)
    if ($TargetPid -le 0) { return $false }

    $procs = @{}
    try {
        Get-CimInstance Win32_Process -ErrorAction Stop | ForEach-Object {
            $procs[[int]$_.ProcessId] = $_
        }
    } catch {
        return $false
    }

    $visited = New-Object 'System.Collections.Generic.HashSet[int]'
    $currentPid = $TargetPid
    for ($depth = 0; $depth -lt 12; $depth++) {
        if ($currentPid -le 0 -or -not $visited.Add($currentPid)) { break }
        $proc = $procs[$currentPid]
        if (-not $proc) { break }
        $name = [string]$proc.Name
        if ($name -match '^(Antigravity|language_server.*|Code|Cursor|codex|claude)(\.exe)?$') {
            return $true
        }
        $currentPid = [int]$proc.ParentProcessId
    }
    return $false
}

function Stop-SubtitleStudioServer {
    $pidsToKill = New-Object 'System.Collections.Generic.List[int]'
    $seen = New-Object 'System.Collections.Generic.HashSet[int]'

    try {
        $allNode = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue
        $nodeById = @{}
        foreach ($p in $allNode) {
            $nodeById[[int]$p.ProcessId] = $p
        }

        if (Test-Path $pidFile) {
            try {
                $rawPid = (Get-Content -Path $pidFile -Raw -ErrorAction Stop).Trim()
                $parsedPid = 0
                if ([int]::TryParse($rawPid, [ref]$parsedPid) -and $parsedPid -gt 0) {
                    $pidProc = $nodeById[$parsedPid]
                    if ($pidProc -and $pidProc.CommandLine -match 'web-watcher\.mjs' -and $seen.Add($parsedPid)) {
                        $pidsToKill.Add($parsedPid)
                    }
                }
            } catch {}
        }

        # Kill watchers first so they do not respawn serve-web.mjs during teardown
        foreach ($p in ($allNode | Where-Object { $_.CommandLine -match 'web-watcher\.mjs' })) {
            $pIdInt = [int]$p.ProcessId
            if ($seen.Add($pIdInt)) { $pidsToKill.Add($pIdInt) }
        }
        foreach ($p in ($allNode | Where-Object { $_.CommandLine -match 'serve-web\.mjs' })) {
            $pIdInt = [int]$p.ProcessId
            if ($seen.Add($pIdInt)) { $pidsToKill.Add($pIdInt) }
        }
    } catch {}

    foreach ($targetPid in $pidsToKill) {
        & taskkill /PID $targetPid /T /F 2>$null | Out-Null
    }
    Remove-Item -Path $pidFile -Force -ErrorAction SilentlyContinue

    $deadline = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $deadline) {
        $remaining = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
            Where-Object { $_.CommandLine -match 'web-watcher\.mjs|serve-web\.mjs' }
        $health = Get-HealthResponse
        if (-not $remaining -and -not $health) {
            break
        }
        Start-Sleep -Milliseconds 150
    }
}

function Start-IndependentWatcher {
    param(
        [string]$NodeExe,
        [string]$WatcherScript,
        [string]$WorkingDir
    )

    $launchedViaExplorer = $false
    try {
        $explorerProc = Get-Process -Name explorer -ErrorAction SilentlyContinue | Select-Object -First 1
        if ($explorerProc) {
            $shellWindowsType = [Type]::GetTypeFromCLSID([Guid]'9BA05972-F6A8-11CF-A442-00A0C90A8F39')
            if ($shellWindowsType) {
                $shellWindows = [Activator]::CreateInstance($shellWindowsType)
                $hwnd = 0
                # SWC_DESKTOP = 8, SWFO_NEEDDISPATCH = 1
                $desktop = $shellWindows.FindWindowSW(0, 0, 8, [ref]$hwnd, 1)
                if ($desktop -and $desktop.Document -and $desktop.Document.Application) {
                    # SW_HIDE = 0
                    $desktop.Document.Application.ShellExecute($NodeExe, "`"$WatcherScript`"", $WorkingDir, "open", 0)
                    $launchedViaExplorer = $true
                }
            }
        }
    } catch {
        $launchedViaExplorer = $false
    }

    if (-not $launchedViaExplorer) {
        Start-Process -FilePath $NodeExe -ArgumentList "`"$WatcherScript`"" -WorkingDirectory $WorkingDir -WindowStyle Hidden
    }
}

if ($Stop) {
    Stop-SubtitleStudioServer
    $remaining = Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -match 'web-watcher\.mjs|serve-web\.mjs' }
    if ($remaining -or (Get-HealthResponse)) {
        Write-Error "Failed to stop Subtitle Studio server cleanly."
        exit 1
    }
    Write-Output "Subtitle Studio stopped cleanly."
    exit 0
}

$health = Get-HealthResponse
$isHealthy = ($null -ne $health)

if ($isHealthy -and -not $Restart) {
    if (Test-IsIdeHostedProcess -TargetPid ([int]$health.pid)) {
        Stop-SubtitleStudioServer
        $isHealthy = $false
    }
}

if ($Restart -or -not $isHealthy) {
    Stop-SubtitleStudioServer
    Start-IndependentWatcher -NodeExe $nodeExe -WatcherScript $watcherScript -WorkingDir $productDir

    $isHealthy = $false
    $deadline = (Get-Date).AddSeconds(12)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 300
        $health = Get-HealthResponse
        if ($null -ne $health) {
            $isHealthy = $true
            break
        }
    }

    if (-not $isHealthy) {
        Write-Error "Failed to start Subtitle Studio web server on $healthUrl within 12s."
        exit 1
    }
}

if (-not $NoOpen) {
    Start-Process "http://127.0.0.1:4173/"
}
