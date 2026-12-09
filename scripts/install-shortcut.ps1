$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
    Write-Error 'node not found. Install Node.js 22+ and make sure it is on PATH.'
    exit 1
}
$node = $nodeCmd.Source
$cli = Join-Path $root 'bin\session-map.mjs'
if (-not (Test-Path -LiteralPath $cli)) {
    Write-Error "Entry point not found: $cli"
    exit 1
}

$icon = Join-Path $root 'icon.ico'
if (-not (Test-Path -LiteralPath $icon)) {
    & $node (Join-Path $root 'scripts\make-icon.mjs')
}

$template = Get-Content -LiteralPath (Join-Path $root 'scripts\launcher.template.vbs') -Raw
$vbs = $template.Replace('__NODE__', $node).Replace('__CLI__', $cli)
$launcher = Join-Path $root 'launcher.vbs'
Set-Content -LiteralPath $launcher -Value $vbs -Encoding Unicode

$desktop = [Environment]::GetFolderPath('Desktop')
$shortcutName = 'Claude ' + (-join [char[]](0x5BF9, 0x8BDD, 0x5730, 0x56FE)) + '.lnk'
$lnkPath = Join-Path $desktop $shortcutName

$shell = New-Object -ComObject WScript.Shell
$shortcut = $shell.CreateShortcut($lnkPath)
$shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\wscript.exe'
$shortcut.Arguments = '"' + $launcher + '"'
$shortcut.WorkingDirectory = $root
$shortcut.IconLocation = $icon
$shortcut.Description = 'Claude Code conversation map'
$shortcut.WindowStyle = 7
$shortcut.Save()

Write-Host ''
Write-Host 'Desktop shortcut created:' -ForegroundColor Green
Write-Host "  $lnkPath"
Write-Host ''
Write-Host 'Double-click it to start the local server and open the browser.'
