<#
.SYNOPSIS
  安装桌面 GitHub Copilot 中文补丁（WebView2 扩展注入，不改动 github.exe）。
.DESCRIPTION
  客户端是 Tauri + WebView2 应用，界面来自 http://tauri.localhost/。
  本补丁生成一个 MV3 扩展（内容脚本里内嵌翻译核心与词典），再通过用户级
  环境变量 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS 把
  --load-extension / --disable-extensions-except 传给 WebView2。

  两个开关必须同时给：实测只给 --load-extension 时扩展虽被注册，内容脚本并不执行。
  扩展的 matches 限定为 http://tauri.localhost/*，因此该用户级环境变量
  不会影响其他 WebView2 应用。

  不改桌面快捷方式，也不改客户端安装目录；客户端升级后补丁依然有效。
.PARAMETER ClientExe
  github.exe 绝对路径；不填则自动查找。
.PARAMETER NodeExe
  node.exe 绝对路径；不填则从 PATH 查找（需 Node.js 20+）。
.PARAMETER DictUrl
  远程词典地址，默认走 api.github.com。
.PARAMETER DebugPort
  可选，附带 --remote-debugging-port 便于排查；默认不开。
#>
param(
  [string]$ClientExe = '',
  [string]$NodeExe = '',
  [string]$DictUrl = 'https://api.github.com/repos/yy123qiuqiu/gh-copilot-desktop-cn/contents/dict/zh-CN.json?ref=main',
  [int]$DebugPort = 0
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $env:LOCALAPPDATA 'gh-copilot-cn'
$Patch = Join-Path $Data 'patch'
$Ext = Join-Path $Data 'extension'

function Find-Client {
  $c = @(
    'F:\gitgub\GitHub Copilot\github.exe',
    'C:\Program Files\GitHub Copilot\github.exe',
    (Join-Path $env:LOCALAPPDATA 'GitHub Copilot\github.exe')
  )
  foreach ($p in $c) { if (Test-Path -LiteralPath $p -PathType Leaf) { return $p } }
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
if (-not $NodeExe) { $NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source }
if (-not $NodeExe -or -not (Test-Path -LiteralPath $NodeExe -PathType Leaf)) {
  Write-Host '需要 Node.js 20+ 来生成扩展与更新词典，请先安装 Node.js 或用 -NodeExe 指定。' -ForegroundColor Yellow
  exit 3
}

# 1. 把运行所需文件复制到本地数据目录（升级仓库后可重新运行安装器）
New-Item -ItemType Directory -Force -Path $Patch | Out-Null
foreach ($d in @('src', 'dict', 'tools')) {
  $dest = Join-Path $Patch $d
  if (Test-Path -LiteralPath $dest) { Remove-Item -LiteralPath $dest -Recurse -Force }
  Copy-Item -LiteralPath (Join-Path $Root $d) -Destination $dest -Recurse -Force
}

# 2. 客户端版本（版本分组与词典回退都要用）
$version = (Get-Item -LiteralPath $ClientExe).VersionInfo.ProductVersion
if (-not $version) { $version = (Get-Item -LiteralPath $ClientExe).VersionInfo.FileVersion }
if (-not $version) { $version = '0' }
Set-Content -LiteralPath (Join-Path $Data 'client-version.txt') -Value $version -Encoding ASCII

# 3. 配置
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
  dictUrl            = $DictUrl
  dictFallbackUrls   = $fallbacks
  checkIntervalHours = 6
  clientExe          = $ClientExe
  nodeExe            = $NodeExe
  extensionPath      = $Ext
  installedAt        = (Get-Date).ToString('o')
  patchVersion       = '0.2.0'
}
# 用无 BOM 的 UTF-8：Node 的 JSON.parse 不接受 U+FEFF 前缀
$configText = $config | ConvertTo-Json -Depth 4
[System.IO.File]::WriteAllText((Join-Path $Data 'config.json'), $configText,
  (New-Object System.Text.UTF8Encoding($false)))

# 4. 用内置词典生成扩展（离线也能装上）
& $NodeExe (Join-Path $Patch 'tools\build-extension.mjs') `
  --out $Ext --dict (Join-Path $Patch 'dict\zh-CN.json') --version $version
if ($LASTEXITCODE -ne 0) { Write-Host '扩展生成失败。' -ForegroundColor Yellow; exit 4 }

# 5. 用户级环境变量（.NET 的 User 级设置会广播 WM_SETTINGCHANGE，
#    所以已经登录的 explorer 会立刻拿到新值，双击原快捷方式即可生效）
$browserArgs = '--load-extension="' + $Ext + '" --disable-extensions-except="' + $Ext + '"'
if ($DebugPort -gt 0) { $browserArgs += ' --remote-debugging-port=' + $DebugPort + ' --remote-allow-origins=*' }
[Environment]::SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $browserArgs, 'User')

# 6. 词典热更新入口
$update = '@echo off' + "`r`n" +
  '"' + $NodeExe + '" "' + (Join-Path $Patch 'tools\update-dict.mjs') + '" --data "' + $Data + '" --force' + "`r`n"
Set-Content -LiteralPath (Join-Path $Data 'update.cmd') -Value $update -Encoding ASCII

Write-Host ''
Write-Host '安装完成。' -ForegroundColor Green
Write-Host ("  客户端   : " + $ClientExe + "  (版本 " + $version + ")")
Write-Host ("  扩展目录 : " + $Ext)
Write-Host ("  词典     : " + $DictUrl)
Write-Host ("  环境变量 : " + $browserArgs)
Write-Host ("  词典更新 : " + (Join-Path $Data 'update.cmd'))
Write-Host ''
Write-Host '请完全退出 GitHub Copilot，再从原来的桌面快捷方式打开。'
Write-Host '不需要改快捷方式；客户端升级后补丁仍然有效。'
