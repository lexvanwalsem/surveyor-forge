# Removes Desktop & Start Menu icons and the per-user `surveyor-forge://` protocol handler.
$ErrorActionPreference = 'Stop'

$desktopLnk = Join-Path ([Environment]::GetFolderPath('Desktop')) 'Surveyor Forge.lnk'
$startMenuLnk = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs\Surveyor Forge.lnk'

foreach ($path in @($desktopLnk, $startMenuLnk)) {
  if (Test-Path $path) {
    Remove-Item -Force $path
    Write-Host "Removed shortcut: $path"
  }
}

$protoKey = 'HKCU:\Software\Classes\surveyor-forge'
if (Test-Path $protoKey) {
  Remove-Item -Recurse -Force $protoKey
  Write-Host 'Removed URL protocol: surveyor-forge://'
}

Write-Host 'Uninstall complete.'
