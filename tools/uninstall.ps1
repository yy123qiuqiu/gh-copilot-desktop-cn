<#
.SYNOPSIS
  卸载桌面 GitHub Copilot 中文补丁，恢复原始快捷方式。
  不会卸载软件，也不会删除词典缓存与日志。
#>
$ErrorActionPreference = 'Continue'
$Data = Join-Path $env:LOCALAPPDATA 'gh-copilot-cn'
$shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'GitHub Copilot.lnk'
$backup = Join-Path $Data 'GitHub Copilot.lnk.bak'

if (Test-Path -LiteralPath $backup) {
  Copy-Item -LiteralPath $backup -Destination $shortcut -Force
  Write-Host '已恢复原始桌面快捷方式。'
} elseif (Test-Path -LiteralPath $shortcut) {
  Write-Host '未找到快捷方式备份，未改动现有快捷方式。' -ForegroundColor Yellow
}

foreach ($f in @('launch.cmd', 'launch-hidden.vbs', 'client-version.txt', 'config.json')) {
  $p = Join-Path $Data $f
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}
$patch = Join-Path $Data 'patch'
if (Test-Path -LiteralPath $patch) { Remove-Item -LiteralPath $patch -Recurse -Force }

Write-Host '补丁已移除。请完全退出并重新打开 GitHub Copilot，界面将恢复英文。'
Write-Host ("缓存与日志保留在: " + $Data)
