[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$scriptDir = $PSScriptRoot
$productDir = (Get-Item $scriptDir).Parent.FullName
$watcherScript = Join-Path $scriptDir "web-watcher.mjs"
$nodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $nodeExe) {
    $fallback = "C:\Program Files\nodejs\node.exe"
    if (Test-Path $fallback) { $nodeExe = $fallback } else { $nodeExe = "node" }
}

$healthUrl = "http://127.0.0.1:4173/api/health"
$isHealthy = $false
try {
    $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 2 -ErrorAction Stop
    if ($resp -and $resp.ok) { $isHealthy = $true }
} catch {
    $isHealthy = $false
}

if (-not $isHealthy) {
    Start-Process -FilePath $nodeExe -ArgumentList "`"$watcherScript`"" -WorkingDirectory $productDir -WindowStyle Hidden
    $deadline = (Get-Date).AddSeconds(10)
    while ((Get-Date) -lt $deadline) {
        Start-Sleep -Milliseconds 300
        try {
            $resp = Invoke-RestMethod -Uri $healthUrl -TimeoutSec 1 -ErrorAction Stop
            if ($resp -and $resp.ok) {
                $isHealthy = $true
                break
            }
        } catch {}
    }
}

Start-Process "http://127.0.0.1:4173/"
