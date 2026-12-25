<#
.SYNOPSIS
  卸载桌面 GitHub Copilot 中文补丁。
.DESCRIPTION
  清除用户级环境变量 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 与补丁数据目录。
  不卸载软件、不改桌面快捷方式、不改动客户端安装目录。
  运行后请完全退出并重新打开 GitHub Copilot，界面即恢复英文。
#>
$ErrorActionPreference = 'Continue'
$Data = Join-Path $env:LOCALAPPDATA 'gh-copilot-cn'

[Environment]::SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $null, 'User')
Write-Host '已清除用户级环境变量 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS。'

foreach ($f in @('client-version.txt', 'config.json', 'update.cmd', 'launch.cmd', 'launch-hidden.vbs')) {
  $p = Join-Path $Data $f
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}
foreach ($d in @('patch', 'extension')) {
  $p = Join-Path $Data $d
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Recurse -Force }
}
foreach ($f in @('dict-cache.json', 'dict-meta.json', 'update.log', 'injector.log')) {
  $p = Join-Path $Data $f
  if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force }
}

Write-Host '补丁已移除。请完全退出并重新打开 GitHub Copilot，界面将恢复英文。'
