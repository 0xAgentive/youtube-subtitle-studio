Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()

$dialog = New-Object System.Windows.Forms.FolderBrowserDialog
$dialog.Description = "Выберите папку для сохранения субтитров / Select export folder"
$dialog.ShowNewFolderButton = $true
if ($env:SS_INITIAL_DIR) {
    $initPath = ($env:SS_INITIAL_DIR -replace '/', '\')
    if (Test-Path $initPath) {
        $dialog.SelectedPath = $initPath
    }
}

$topForm = New-Object System.Windows.Forms.Form
$topForm.TopMost = $true
$topForm.ShowInTaskbar = $false
$topForm.FormBorderStyle = [System.Windows.Forms.FormBorderStyle]::None
$topForm.StartPosition = [System.Windows.Forms.FormStartPosition]::CenterScreen
$topForm.Size = New-Object System.Drawing.Size(1, 1)
$topForm.Opacity = 0.01
$topForm.Show()
$topForm.Activate()
[System.Windows.Forms.Application]::DoEvents()

$res = $dialog.ShowDialog($topForm)
$topForm.Close()
$topForm.Dispose()

if ($res -eq [System.Windows.Forms.DialogResult]::OK -and $dialog.SelectedPath) {
    [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
    Write-Output $dialog.SelectedPath
}
