[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$scriptDir = $PSScriptRoot
$productDir = (Get-Item $scriptDir).Parent.FullName
$launchScript = Join-Path $scriptDir "launch-web.ps1"
$iconFile = Join-Path $productDir "resources\icon.ico"
$desktopDir = [Environment]::GetFolderPath('Desktop')
$shortcutPath = Join-Path $desktopDir "Subtitle Studio.lnk"

$wsh = New-Object -ComObject WScript.Shell
$shortcut = $wsh.CreateShortcut($shortcutPath)
$shortcut.TargetPath = "powershell.exe"
$shortcut.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$launchScript`""
$shortcut.WorkingDirectory = $productDir
if (Test-Path $iconFile) {
    $shortcut.IconLocation = "$iconFile,0"
}
$shortcut.Description = "Subtitle Studio Web"
$shortcut.Save()

Write-Output $shortcutPath
