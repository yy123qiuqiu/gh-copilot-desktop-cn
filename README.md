# gh-copilot-desktop-cn

**桌面 GitHub Copilot 的中文补丁** —— 针对桌面上那个 `GitHub Copilot` 图标（`F:\gitgub\GitHub Copilot\github.exe`，版本 1.8.0），不是 github.com 网页，也不是 GitHub Desktop。

思路和另一套 `gh-desktop-cn` 一致：**不改软件安装文件、词典放远程仓库、按客户端版本加载词条**，所以软件升级或界面改版时不用重做补丁。

> 非官方项目，与 GitHub, Inc. 无关。只翻译界面文字，不读取聊天内容、账号或凭据，不联网上报。

---

## 这个软件是什么

`github.exe` 约 675 MB，**不是 Electron**（没有 `app.asar`、`chrome.dll`），二进制里有 `WebView2` 标记，用户数据在 `%LOCALAPPDATA%\com.github.githubapp\EBWebView`。也就是原生宿主 + WebView2 渲染界面，界面资源打包在 exe 内。

因此不能直接改 HTML/JS 文件，也不能用 Electron 的 preload 注入。本补丁改走 **WebView2 调试通道**：

```
桌面快捷方式 / launch.cmd
  │  设置 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223
  ▼
github.exe（WebView2 宿主，只有一个 127.0.0.1 的调试端口）
  ▼
injector.mjs（本机 Node 守护进程）
  ├─ 拉远程词典（api.github.com 主源 + 多源回退 + ETag + 缓存 + 内置回退 + 定时刷新）
  ├─ 连 http://127.0.0.1:9223/json/list 找到页面
  └─ CDP: Page.addScriptToEvaluateOnNewDocument + Runtime.evaluate
        ▼
      translator.js + 词典（与 gh-desktop-cn 共用同一份翻译核心）
        ├─ 精确词条 / 短语 / 正则
        ├─ MutationObserver 跟随动态界面重译
        ├─ 翻译 placeholder / aria-label / title
        └─ 排除聊天消息、代码、输入框、Markdown 正文
```

端口只绑定 `127.0.0.1`，注入器不对外提供任何服务。

## 为什么"不依赖它自身版本"

| 变化 | 本补丁 |
|---|---|
| 软件升级、exe 被替换 | 不改 exe，启动器与注入器照常工作 |
| 界面出现新文案 | 改 `dict/zh-CN.json` 并 push，最多 6 小时自动生效 |
| 译法写错 | 同上，无需重装 |
| 断网 | 用本地缓存词典，再不行回退内置词典 |
| 新版本界面差异 | 词典 `groups[].versionRange` 按客户端版本加载不同词条 |

---

## 安装

要求：Windows、已安装桌面 GitHub Copilot、**Node.js 20+**（用到内置 WebSocket）。

```powershell
node tools/check.mjs
powershell -ExecutionPolicy Bypass -File .\tools\install.ps1
```

安装器会：定位 `github.exe`、复制 `src/` 与 `dict/` 到 `%LOCALAPPDATA%\gh-copilot-cn\patch`、写 `config.json` 与 `client-version.txt`、生成 `launch.cmd`（可见注入日志）和 `launch-hidden.vbs`，并备份后改写桌面快捷方式。

**完全退出 GitHub Copilot，再从桌面快捷方式启动。** 看 `%LOCALAPPDATA%\gh-copilot-cn\injector.log`，出现「已注入页面」即成功。

```powershell
.\tools\install.ps1 -ClientExe 'D:\Apps\GitHub Copilot\github.exe' -DebugPort 9224 -DictUrl 'https://cdn.jsdelivr.net/gh/yy123qiuqiu/gh-copilot-desktop-cn@main/dict/zh-CN.json'
.\tools\uninstall.ps1      # 恢复
```

临时关闭：`config.json` 设 `enabled: false` 后重启注入器。

## 配置（`%LOCALAPPDATA%\gh-copilot-cn\config.json`）

| 字段 | 默认 | 说明 |
|---|---|---|
| `enabled` | `true` | 总开关 |
| `debugPort` | `9223` | 本机 CDP 端口 |
| `dictUrl` | 本仓库 API contents 地址 | 主词典源；走 `api.github.com`，匿名限额 60 次/小时 |
| `dictFallbackUrls` | raw、jsDelivr | 主源失败时按序尝试；装自己的 fork 时可改成对应地址 |
| `checkIntervalHours` | `6` | 词典刷新周期 |
| `logLevel` | `info` | `silent` / `warn` / `info` |

---

## 词典

`dict/zh-CN.json` 是唯一需要持续维护的文件，格式与 `gh-desktop-cn/dict/schema.md` 相同。当前约 170 条静态词条、6 条正则、1 个版本分组（`>=1.8`）。

默认从 `api.github.com` 的 contents 端点拉取（请求带 `Accept: application/vnd.github.raw`，直接得到词典原文）。国内网络下 `github.com` 与 `raw.githubusercontent.com` 的 TLS 握手常被重置，而 API 域名稳定；主源失败时自动依次尝试 `dictFallbackUrls` 中的 raw 与 jsDelivr 地址，最后回退到本地缓存或内置词典。

**聊天内容绝不翻译**：`excludeSelectors` 里排除了 `.message-content`、`.chat-message`、`.copilot-response`、`[data-message-id]`、`.markdown-body`、`[role="textbox"]`、`pre`、`code`；`phraseMaxLength` 只有 40，`phrases` 目前为空，主要靠精确匹配，尽量避免误改对话内容。

发现界面上还有英文，把原文加到 `static` 并 push 即可，用户端会自动拿到。

---

## 已知限制与待验证

- **需要重启软件**：调试参数在 WebView2 初始化时读取，必须完全退出 `github.exe` 再从启动器打开。
- **CDP 通道依赖宿主策略**：`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port` 是 WebView2 官方支持的调试手段，但个别宿主会禁用浏览器参数。若日志显示「等待 WebView2 调试端口超时」，说明该版本客户端不接受此方式，需要改用注入宿主进程或等待官方中文支持。**本机尚未做实机重启验证**（软件正在运行，未擅自关闭），因此界面汉化效果未实测。
- **Node 常驻**：`launch.cmd` 会保留一个显示注入日志的窗口，可用 `launch-hidden.vbs` 隐藏。
- 词典文案按常见 Copilot 界面术语整理，实际界面可能有出入，靠热更新补齐。

---

## 自检与目录

```
gh-copilot-desktop-cn/
├─ src/
│  ├─ injector.mjs      CDP 注入器、词典拉取与定时刷新
│  └─ translator.js     翻译核心（与 gh-desktop-cn 共用）
├─ dict/zh-CN.json      词典
├─ tools/
│  ├─ install.ps1       安装
│  ├─ uninstall.ps1     卸载
│  └─ check.mjs         词典/语法/翻译/注入链路自检
├─ package.json
└─ README.md
```

`node tools/check.mjs` 会验证：词典重复键与正则、JS 语法、模拟 DOM 的翻译与排除规则、注入器能否启动并加载词典。

## 许可

MIT，见 [LICENSE](LICENSE)。
