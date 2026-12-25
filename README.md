# gh-copilot-desktop-cn

**桌面 GitHub Copilot 的中文补丁** —— 针对桌面上那个 `GitHub Copilot` 图标（`github.exe`，1.8.0），不是 github.com 网页，也不是 GitHub Desktop。

不改客户端安装文件、不改桌面快捷方式、词典放远程仓库按客户端版本加载词条，所以软件升级或界面改版时不用重做补丁。

> 非官方项目，与 GitHub, Inc. 无关。只翻译界面文字，不读取聊天内容、账号或凭据，不联网上报。

---

## 这个软件是什么，为什么换方案

`github.exe` 约 675 MB，是 **Tauri + WebView2** 应用（不是 Electron，没有 `app.asar` / `chrome.dll`）。界面由宿主通过 `http://tauri.localhost/` 提供，前端资源打包在 exe 内，用户数据在 `%LOCALAPPDATA%\com.github.githubapp\EBWebView`。

因此：

- 不能改 HTML/JS 文件，也不能用 Electron 的 `preload` / `NODE_OPTIONS` 注入；
- 0.1.0 的 **CDP 注入方案在本机不成立**：自动化环境启动的客户端只有 `browser`/`gpu-process`，没有 renderer，CDP 只给一个 url/title 为空的虚拟 page target，`Runtime.evaluate` 全部超时；
- 0.2.0 改为 **WebView2 扩展注入**，实机验证内容脚本可执行、界面文字被翻译。

```
双击原来的桌面快捷方式
  │  用户级环境变量 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS
  │    = --load-extension=<扩展目录> --disable-extensions-except=<扩展目录>
  ▼
github.exe（Tauri 宿主，WebView2 环境创建时读取该参数）
  ▼
MV3 扩展 content.js（run_at: document_start）
  ├─ 内嵌 translator.js 与词典（避免 fetch / CORS / 资源可见性限制）
  ├─ 精确词条 / 正则 / 属性翻译
  ├─ MutationObserver 跟随动态界面重译
  └─ 排除聊天正文、代码、输入框、Markdown
```

两个开关**必须同时给**：实测只给 `--load-extension` 时扩展虽被注册进 `Secure Preferences`，内容脚本并不执行；加上 `--disable-extensions-except` 才真正生效。

用**用户级环境变量**而不是改快捷方式：.NET 的 `SetEnvironmentVariable(..., 'User')` 会广播 `WM_SETTINGCHANGE`，已登录的 explorer 立即拿到新值，双击原快捷方式即可；客户端升级替换 exe 也不会影响。扩展的 `matches` 限定为 `http://tauri.localhost/*`，所以这个用户级环境变量不会让其他 WebView2 应用被翻译。

## 为什么"不依赖补丁自身版本"

| 变化 | 本补丁 |
|---|---|
| 软件升级、exe 被替换 | 不改 exe，环境变量照常传入 |
| 界面出现新文案 | 改 `dict/zh-CN.json` 并 push，运行 `update.cmd` 立即生效 |
| 译法写错 | 同上，无需重装 |
| 断网 | 扩展内嵌内置词典，装完即用；更新失败时回退缓存 |
| 新版本界面差异 | 词典 `groups[].versionRange` 按客户端版本加载不同词条 |

---

## 安装

要求：Windows、已安装桌面 GitHub Copilot、**Node.js 20+**。

```powershell
node tools/check.mjs
powershell -ExecutionPolicy Bypass -File .\tools\install.ps1
```

安装器会：定位 `github.exe`、复制 `src/` `dict/` `tools/` 到 `%LOCALAPPDATA%\gh-copilot-cn\patch`、写 `config.json` 与 `client-version.txt`、用内置词典生成 `extension\`、设置用户级环境变量、生成 `update.cmd`。**不改动桌面快捷方式。**

**完全退出 GitHub Copilot，再从原来的桌面快捷方式打开**，侧边栏应显示「新建 / 拉取请求 / 自动化 / 自定义 / 项目 / 会话」。

```powershell
.\tools\install.ps1 -ClientExe 'D:\Apps\GitHub Copilot\github.exe' -NodeExe 'C:\Program Files\nodejs\node.exe'
.\tools\install.ps1 -DebugPort 9223      # 可选：附带本机 CDP 端口便于排查
%LOCALAPPDATA%\gh-copilot-cn\update.cmd  # 手动拉取最新词典并重建扩展
.\tools\uninstall.ps1                    # 清除环境变量与补丁目录，恢复英文
```

## 配置（`%LOCALAPPDATA%\gh-copilot-cn\config.json`）

| 字段 | 默认 | 说明 |
|---|---|---|
| `dictUrl` | 本仓库 API contents 地址 | 主词典源；走 `api.github.com`，匿名限额 60 次/小时 |
| `dictFallbackUrls` | raw、jsDelivr | 主源失败时按序尝试 |
| `checkIntervalHours` | `6` | 词典刷新周期；内部钳制到 1–500 小时，避免 Node 定时器 32 位溢出 |
| `clientExe` / `nodeExe` / `extensionPath` | 安装时写入 | 路径信息 |
| `patchVersion` | `0.2.0` | 补丁版本 |

---

## 词典

`dict/zh-CN.json` 是唯一需要持续维护的文件，格式与 `gh-desktop-cn/dict/schema.md` 相同。当前 194 条静态词条、11 条正则、1 个版本分组（`>=1.8`），词条来自实机读取的界面文本（`New`、`Pull requests`、`Automations`、`Customize`、`Projects`、`Sessions`、`Chats`、`Library`、`Terminal`、`Side chat` 等）。

默认从 `api.github.com` 的 contents 端点拉取（带 `Accept: application/vnd.github.raw`）。国内网络下 `github.com` 与 `raw.githubusercontent.com` 的 TLS 握手常被重置，API 域名稳定；主源失败时依次尝试 raw 与 jsDelivr，最后回退本地缓存或内置词典。

**聊天内容绝不翻译**：`excludeSelectors` 排除 `.message-content`、`.chat-message`、`.copilot-response`、`[data-message-id]`、`.markdown-body`、`[role="textbox"]`、`pre`、`code`，并额外排除 `[class*="group/message"]`（真实聊天容器）、`.prose`、`[class*="reasoning-activity"]`；`phraseMaxLength` 为 40 且 `phrases` 为空，主要靠精确匹配。

发现界面上还有英文，把原文加到 `static` 并 push 即可，用户端运行 `update.cmd` 就能拿到。

---

## 排查

| 现象 | 处理 |
|---|---|
| 全是英文 | 确认已完全退出 `github.exe` 再打开；查 `[Environment]::GetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS','User')` |
| 环境变量存在但不生效 | 确认 `%LOCALAPPDATA%\gh-copilot-cn\extension\manifest.json` 与 `content.js` 存在；重新运行安装器 |
| 界面白屏 / 无内容 | 用 `-DebugPort 9223` 重装后看 `http://127.0.0.1:9223/json/list` 是否有真实 page；排查端口冲突 |
| 部分英文 | 词典没覆盖，补 `static` 后运行 `update.cmd`；`update.log` 看词典拉取结果 |
| 想还原 | `tools/uninstall.ps1`，然后重启客户端 |

## 自检与目录

```
gh-copilot-desktop-cn/
├─ src/translator.js          翻译核心（与 gh-desktop-cn 共用）
├─ dict/zh-CN.json            词典
├─ tools/
│  ├─ build-extension.mjs     生成 MV3 扩展（内嵌词典）
│  ├─ update-dict.mjs         远程词典拉取 / 缓存 / 回退 / 重建扩展
│  ├─ install.ps1             安装
│  ├─ uninstall.ps1           卸载
│  ├─ check.mjs               自检
│  └─ push-via-api.mjs        整仓推送（发布用）
├─ package.json
└─ README.md
```

`node tools/check.mjs` 验证：词典重复键与正则、JS 语法、模拟 DOM 的翻译与排除规则、扩展构建与 content.js 在带 `module` 的 vm 上下文里冒烟、安装与热更新链路静态检查。

## 许可

MIT，见 [LICENSE](LICENSE)。
