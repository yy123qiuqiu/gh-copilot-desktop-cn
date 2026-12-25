/**
 * gh-copilot-desktop-cn / build-extension.mjs
 * 生成一个可被 WebView2 通过 --load-extension 加载的 MV3 扩展。
 * 词典直接内嵌进 content.js，避免 content script 读取扩展资源时的
 * web_accessible_resources / fetch 限制，也免去 CORS 与后台脚本。
 *
 *   node tools/build-extension.mjs [--out <扩展目录>] [--dict <词典路径>] [--version <客户端版本>]
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TRANSLATOR = path.join(ROOT, 'src', 'translator.js');
const DEFAULT_DICT = path.join(ROOT, 'dict', 'zh-CN.json');

export function buildExtension(opts = {}) {
  const out = opts.out || path.join(ROOT, 'extension-dist');
  const dictPath = opts.dict || DEFAULT_DICT;
  const version = opts.version || '0';
  const dict = JSON.parse(fs.readFileSync(dictPath, 'utf8'));
  const translator = fs.readFileSync(TRANSLATOR, 'utf8');

  fs.mkdirSync(out, { recursive: true });

  const manifest = {
    manifest_version: 3,
    name: 'GitHub Copilot 中文补丁',
    version: '0.2.0',
    description: '把桌面 GitHub Copilot 的界面文字翻译成中文，词典可远程热更新',
    content_scripts: [{
      // 只匹配 Tauri 前端；环境变量是用户级的，别的 WebView2 应用即使
      // 加载了这个扩展也不会注入任何脚本。
      matches: ['http://tauri.localhost/*'],
      js: ['content.js'],
      run_at: 'document_start',
      all_frames: true,
      match_about_blank: true
    }]
  };

  // 外层 IIFE 用 var module 屏蔽 UMD 的 CommonJS 分支，
  // 保证 translator.js 把 API 挂到 globalThis.GhCnTranslator。
  const content = '(function(){\nvar module;\n' + translator + '\n;(function(){\n' +
    'var dict = ' + JSON.stringify(dict) + ';\n' +
    'var meta = ' + JSON.stringify({ version, source: 'extension', patch: '0.2.0' }) + ';\n' +
    'try { if (globalThis.__ghCn) globalThis.__ghCn.stop(); } catch(e) {}\n' +
    'var api = globalThis.GhCnTranslator;\n' +
    'if (!api) return;\n' +
    'var t = api.create(dict, meta, document, window);\n' +
    'globalThis.__ghCn = t;\n' +
    'function start(){ try { t.start(); } catch(e) {} }\n' +
    'if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, {once:true});\n' +
    'else start();\n' +
    '})();\n})();\n';

  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  fs.writeFileSync(path.join(out, 'content.js'), content, 'utf8');
  return { out, entries: Object.keys(dict.static || {}).length };
}

function parseArgs(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--out') o.out = argv[++i];
    else if (argv[i] === '--dict') o.dict = argv[++i];
    else if (argv[i] === '--version') o.version = argv[++i];
  }
  return o;
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  const r = buildExtension(parseArgs(process.argv.slice(2)));
  console.log('扩展已生成: ' + r.out + '（' + r.entries + ' 条静态词条）');
}
