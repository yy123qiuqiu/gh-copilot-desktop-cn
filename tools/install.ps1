<#
.SYNOPSIS
  安装桌面 GitHub Copilot 中文补丁（不改动 github.exe）。
.DESCRIPTION
  通过 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 打开本地 CDP 调试端口，
  再由 Node 注入器把翻译脚本与远程词典送进 WebView2 页面。
.PARAMETER ClientExe
  github.exe 绝对路径；不填则自动查找。
.PARAMETER DictUrl
  远程词典地址。默认走 api.github.com（国内网络更稳定）；若填 api.github.com 的
  contents 地址，安装器会自动生成 raw / jsDelivr 两个备用源。
.PARAMETER NoShortcut
  不修改桌面快捷方式。
#>
param(
  [string]$ClientExe = '',
  [string]$DictUrl = 'https://api.github.com/repos/yy123qiuqiu/gh-copilot-desktop-cn/contents/dict/zh-CN.json?ref=main',
  [int]$DebugPort = 9223,
  [switch]$NoShortcut
)

$ErrorActionPreference = 'Stop'
$Root  = Split-Path -Parent $PSScriptRoot
$Data  = Join-Path $env:LOCALAPPDATA 'gh-copilot-cn'
$Patch = Join-Path $Data 'patch'

function Find-Client {
  $c = @(
    'F:\gitgub\GitHub Copilot\github.exe',
    'C:\Program Files\GitHub Copilot\github.exe',
    (Join-Path $env:LOCALAPPDATA 'GitHub Copilot\github.exe')
  )
  foreach ($p in $c) { if (Test-Path -LiteralPath $p -PathType Leaf) { return $p } }
  # 从卸载注册表项兜底
  $u = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*',
                       'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*' -ErrorAction SilentlyContinue |
       Where-Object { $_.DisplayName -eq 'GitHub Copilot' } | Select-Object -First 1
  if ($u -and $u.InstallLocation) {
    $p = Join-Path ($u.InstallLocation -replace '"','') 'github.exe'
    if (Test-Path -LiteralPath $p -PathType Leaf) { return $p }
  }
  return $null
}

if (-not $ClientExe) { $ClientExe = Find-Client }
if (-not $ClientExe -or -not (Test-Path -LiteralPath $ClientExe -PathType Leaf)) {
  Write-Host '未找到 github.exe，请用 -ClientExe 指定路径。' -ForegroundColor Yellow
  exit 2
}

$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { Write-Host '需要 Node.js 20+（自带 WebSocket）。请先安装 Node.js。' -ForegroundColor Yellow; exit 3 }

New-Item -ItemType Directory -Force -Path $Patch | Out-Null
foreach ($d in @('src', 'dict')) {
  $dest = Join-Path $Patch $d
  if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
  Copy-Item -LiteralPath (Join-Path $Root $d) -Destination $dest -Recurse -Force
}

$version = (Get-Item -LiteralPath $ClientExe).VersionInfo.ProductVersion
Set-Content -LiteralPath (Join-Path $Data 'client-version.txt') -Value $version -Encoding ASCII

$fallbacks = @()
$m = [regex]::Match($DictUrl, 'api\.github\.com/repos/([^/]+)/([^/]+)/contents/')
if ($m.Success) {
  $o = $m.Groups[1].Value
  $r = $m.Groups[2].Value
  $fallbacks = @(
    "https://raw.githubusercontent.com/$o/$r/main/dict/zh-CN.json",
    "https://cdn.jsdelivr.net/gh/$o/$r@main/dict/zh-CN.json"
  )
}

$config = [ordered]@{
  enabled            = $true
  debugPort          = $DebugPort
  dictUrl            = $DictUrl
  dictFallbackUrls   = $fallbacks
  checkIntervalHours = 6
  logLevel           = 'info'
  clientExe          = $ClientExe
  installedAt        = (Get-Date).ToString('o')
  patchVersion       = '0.1.0'
}
$config | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $Data 'config.json') -Encoding UTF8

$injector = Join-Path $Patch 'src\injector.mjs'
$cmd = @"
@echo off
title GitHub Copilot 中文补丁 - 注入器
set "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=$DebugPort"
start "" "$ClientExe"
echo 正在等待 WebView2 启动并注入中文补丁...
"$node" "$injector"
"@
Set-Content -LiteralPath (Join-Path $Data 'launch.cmd') -Value $cmd -Encoding ASCII

$vbs = @"
Option Explicit
Dim sh
Set sh = CreateObject("WScript.Shell")
sh.Run """" & sh.ExpandEnvironmentStrings("%LOCALAPPDATA%\gh-copilot-cn\launch.cmd") & """", 0, False
"@
Set-Content -LiteralPath (Join-Path $Data 'launch-hidden.vbs') -Value $vbs -Encoding ASCII

if (-not $NoShortcut) {
  $shortcut = Join-Path ([Environment]::GetFolderPath('Desktop')) 'GitHub Copilot.lnk'
  if (Test-Path -LiteralPath $shortcut) {
    Copy-Item -LiteralPath $shortcut -Destination (Join-Path $Data 'GitHub Copilot.lnk.bak') -Force
  }
  try {
    $shell = New-Object -ComObject WScript.Shell
    $lnk = $shell.CreateShortcut($shortcut)
    $lnk.TargetPath = Join-Path $env:WINDIR 'System32\wscript.exe'
    $lnk.Arguments = '"' + (Join-Path $Data 'launch-hidden.vbs') + '"'
    $lnk.WorkingDirectory = $Data
    $lnk.Description = 'GitHub Copilot 中文补丁启动器'
    $lnk.IconLocation = "$ClientExe,0"
    $lnk.Save()
    Write-Host ("快捷方式已更新: " + $shortcut)
  } catch {
    Write-Host ("快捷方式修改失败，可手动运行 launch.cmd: " + $_.Exception.Message) -ForegroundColor Yellow
  }
}

Write-Host ''
Write-Host '安装完成。' -ForegroundColor Green
Write-Host ("  客户端   : " + $ClientExe + "  (版本 " + $version + ")")
Write-Host ("  补丁目录 : " + $Patch)
Write-Host ("  启动器   : " + (Join-Path $Data 'launch.cmd'))
Write-Host ("  调试端口 : 127.0.0.1:" + $DebugPort + "（仅本机）")
Write-Host ("  词典     : " + $DictUrl)
Write-Host ''
Write-Host '请完全退出 GitHub Copilot，再从桌面快捷方式或 launch.cmd 启动。'
Write-Host '首次启动后看 %LOCALAPPDATA%\gh-copilot-cn\injector.log 确认「已注入页面」。'
