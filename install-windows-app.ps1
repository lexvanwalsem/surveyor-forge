# Installs Desktop & Start Menu icons for Surveyor Forge Studio and registers the
# per-user `surveyor-forge://` protocol handler (no administrator privileges required).
$ErrorActionPreference = 'Stop'

$repoDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$vbsPath = Join-Path $repoDir 'start-studio-hidden.vbs'
$icoPath = Join-Path $repoDir 'icons\icon.ico'
$binPath = Join-Path $repoDir 'packages\cli\dist\src\bin.js'

if (-not (Test-Path $binPath)) {
  Write-Host 'Building Surveyor Forge...'
  Push-Location $repoDir
  npm run build
  Pop-Location
}

$wsh = New-Object -ComObject WScript.Shell
$desktopDir = [Environment]::GetFolderPath('Desktop')
$startMenuDir = Join-Path $env:APPDATA 'Microsoft\Windows\Start Menu\Programs'

foreach ($dir in @($desktopDir, $startMenuDir)) {
  $lnkPath = Join-Path $dir 'Surveyor Forge.lnk'
  $shortcut = $wsh.CreateShortcut($lnkPath)
  $shortcut.TargetPath = 'wscript.exe'
  $shortcut.Arguments = "`"$vbsPath`""
  $shortcut.WorkingDirectory = $repoDir
  $shortcut.IconLocation = "$icoPath,0"
  $shortcut.Description = 'Launch Surveyor Forge Studio'
  $shortcut.Save()
  Write-Host "Created shortcut: $lnkPath"
}

# Register per-user URL protocol so Surveyor can auto-start Forge Studio on click
$protoKey = 'HKCU:\Software\Classes\surveyor-forge'
New-Item -Path $protoKey -Force | Out-Null
Set-ItemProperty -Path $protoKey -Name '(Default)' -Value 'URL:Surveyor Forge Protocol'
Set-ItemProperty -Path $protoKey -Name 'URL Protocol' -Value ''

$iconKey = "$protoKey\DefaultIcon"
New-Item -Path $iconKey -Force | Out-Null
Set-ItemProperty -Path $iconKey -Name '(Default)' -Value "$icoPath,0"

$cmdKey = "$protoKey\shell\open\command"
New-Item -Path $cmdKey -Force | Out-Null
Set-ItemProperty -Path $cmdKey -Name '(Default)' -Value "wscript.exe `"$vbsPath`" `"%1`""

Write-Host 'Registered URL protocol: surveyor-forge://'
Write-Host 'Done! You can now launch Surveyor Forge from your Desktop or Start Menu.'
