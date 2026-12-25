/**
 * gh-copilot-desktop-cn 自检：词典格式 + JS 语法 + 翻译核心冒烟 + 注入脚本生成
 * node tools/check.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import os from 'node:os';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const dictPath = path.join(root, 'dict', 'zh-CN.json');
const T = require(path.join(root, 'src', 'translator.js'));
let failed = 0;
function ok(name, cond, detail) {
  if (cond) console.log('  PASS  ' + name);
  else { failed++; console.log('  FAIL  ' + name + (detail ? ' :: ' + detail : '')); }
}

console.log('== 1. 文件与语法 ==');
for (const f of ['src/translator.js', 'dict/zh-CN.json',
  'tools/build-extension.mjs', 'tools/update-dict.mjs',
  'tools/install.ps1', 'tools/uninstall.ps1', 'README.md', 'LICENSE']) {
  ok('存在 ' + f, fs.existsSync(path.join(root, f)));
}
for (const f of ['src/translator.js']) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); ok('语法 ' + f, true); }
  catch (e) { ok('语法 ' + f, false, String(e.stderr || e.message).slice(0, 250)); }
}

console.log('== 2. 词典格式 ==');
const text = fs.readFileSync(dictPath, 'utf8');
let dict;
try { dict = JSON.parse(text); ok('JSON 可解析', true); }
catch (e) { ok('JSON 可解析', false, e.message); process.exit(1); }
function duplicateKeys(src) {
  const dup = [], stack = [];
  let inStr = false, str = '', esc = false, i = 0;
  while (i < src.length) {
    const c = src[i];
    if (inStr) {
      if (esc) { str += c; esc = false; }
      else if (c === '\\') esc = true;
      else if (c === '"') {
        inStr = false;
        let j = i + 1;
        while (j < src.length && /\s/.test(src[j])) j++;
        if (src[j] === ':' && stack.length && stack[stack.length - 1].type === 'o') {
          const top = stack[stack.length - 1];
          if (top.keys.has(str)) dup.push(str);
          top.keys.add(str);
        }
        str = '';
      } else str += c;
    } else {
      if (c === '"') { inStr = true; str = ''; }
      else if (c === '{') stack.push({ type: 'o', keys: new Set() });
      else if (c === '[') stack.push({ type: 'a', keys: null });
      else if (c === '}' || c === ']') stack.pop();
    }
    i++;
  }
  return dup;
}
const dup = duplicateKeys(text);
ok('无重复键', dup.length === 0, dup.join(', '));
ok('schema 为 1', dict.schema === 1);
ok('词条数量充足', Object.keys(dict.static || {}).length > 100,
  '当前 ' + Object.keys(dict.static || {}).length + ' 条');
const bad = [];
function checkMap(m, w) { if (m) for (const [k, v] of Object.entries(m)) if (typeof v !== 'string' || !v.trim()) bad.push(w + '.' + k); }
checkMap(dict.static, 'static'); checkMap(dict.phrases, 'phrases');
for (const [a, m] of Object.entries(dict.attributes || {})) checkMap(m, 'attributes.' + a);
for (const g of dict.groups || []) checkMap(g.static, 'groups.' + g.name);
ok('词条值均为非空字符串', bad.length === 0, bad.slice(0, 5).join(', '));
const badRe = [];
for (const r of dict.regex || []) {
  try { new RegExp(r.pattern, r.flags || ''); if (typeof r.replace !== 'string') badRe.push(r.pattern); }
  catch (e) { badRe.push(r.pattern); }
}
ok('正则规则合法', badRe.length === 0, badRe.join(', '));
ok('聊天内容排除规则存在', (dict.excludeSelectors || []).some((s) => /message|markdown|textbox/i.test(s)));
ok('版本分组 >=1.8 有效', T.matchesRange('1.8.0', '>=1.8') && !T.matchesRange('1.7.9', '>=1.8'));

console.log('== 3. 翻译核心冒烟（模拟 DOM） ==');
class N {
  constructor(t, v) {
    this.nodeType = t; this.nodeValue = t === 3 ? String(v) : null;
    this.childNodes = []; this.children = [];
    this.parentElement = null; this.nextSibling = null; this.tagName = 'DIV';
    this.attrs = {}; this.selectors = []; this.isContentEditable = false;
  }
  append(c) {
    c.parentElement = this;
    if (this.childNodes.length) this.childNodes[this.childNodes.length - 1].nextSibling = c;
    c.nextSibling = null;
    this.childNodes.push(c);
    if (c.nodeType === 1) this.children.push(c);
    return c;
  }
  appendChild(c) { return this.append(c); }
  get firstChild() { return this.childNodes[0] || null; }
  getAttribute(n) { return Object.prototype.hasOwnProperty.call(this.attrs, n) ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = v; }
  matches(s) { return this.selectors.includes(s); }
  querySelectorAll() {
    const out = [];
    (function w(n) { if (n.nodeType === 1 && (n.attrs.placeholder || n.attrs['aria-label'] || n.attrs.title)) out.push(n); for (const c of n.childNodes) w(c); })(this);
    return out;
  }
}
function el(tag, text, attrs, sels) {
  const e = new N(1); e.tagName = tag.toUpperCase();
  if (attrs) e.attrs = Object.assign({}, attrs);
  if (sels) e.selectors = sels;
  if (text != null) e.append(new N(3, text));
  return e;
}
const html = new N(1), body = new N(1); html.append(body);
const doc = {
  documentElement: html, body, readyState: 'complete',
  createTreeWalker(node) {
    const list = [];
    (function w(n) { if (n.nodeType === 3) list.push(n); else for (const c of n.childNodes) w(c); })(node);
    let i = -1; return { nextNode() { i++; return i < list.length ? list[i] : null; } };
  },
  addEventListener() {},
  getElementById() { return null; },
  createElement(tag) { const e = new N(1); e.tagName = String(tag).toUpperCase(); return e; }
};
const observers = [];
class MutationObserver { constructor(cb) { this.cb = cb; observers.push(this); } observe() {} disconnect() {} }
const win = { MutationObserver, requestAnimationFrame: (fn) => fn() };

body.append(el('div', 'New Chat'));
body.append(el('button', 'Send', { 'aria-label': 'Send' }));
body.append(el('div', 'Ask anything', { placeholder: 'Ask anything' }));
const code = el('pre', 'Copy'); body.append(code);
const chat = el('div', 'Copy', null, ['.message-content']); body.append(chat);
const t = T.create(dict, { version: '1.8.0' }, doc, win);
t.start();
ok('精确匹配 New Chat -> 新建对话', body.childNodes[0].childNodes[0].nodeValue === '新建对话');
ok('属性 aria-label Send -> 发送', body.childNodes[1].getAttribute('aria-label') === '发送');
ok('属性 placeholder -> 随便问', body.childNodes[2].getAttribute('placeholder') === '随便问');
ok('代码区 pre 不翻译', code.childNodes[0].nodeValue === 'Copy');
ok('聊天消息 .message-content 不翻译', chat.childNodes[0].nodeValue === 'Copy');
ok('MutationObserver 已挂载', observers.length === 1);
const added = el('span', 'Agent Mode'); body.append(added);
observers[0].cb([{ type: 'childList', addedNodes: [added], target: body }]);
ok('动态新增节点被翻译', added.childNodes[0].nodeValue === '智能体模式');
ok('正则 3 hours ago -> 3 小时前', t.translateText('3 hours ago').value === '3 小时前');

console.log('== 4. 扩展构建与内容脚本冒烟 ==');
import vm from 'node:vm';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ghcopilot-ext-'));
let content = '';
try {
  execFileSync(process.execPath, [path.join(root, 'tools', 'build-extension.mjs'),
    '--out', path.join(tmp, 'ext'), '--dict', dictPath, '--version', '1.8.0'],
    { encoding: 'utf8', timeout: 15000 });
  const man = JSON.parse(fs.readFileSync(path.join(tmp, 'ext', 'manifest.json'), 'utf8'));
  ok('manifest_version = 3', man.manifest_version === 3);
  ok('matches 限定 tauri.localhost',
    (man.content_scripts[0].matches || []).some((m) => m.indexOf('tauri.localhost') >= 0));
  ok('run_at = document_start', man.content_scripts[0].run_at === 'document_start');
  content = fs.readFileSync(path.join(tmp, 'ext', 'content.js'), 'utf8');
  ok('内容脚本外层屏蔽 UMD 的 module', content.indexOf('var module;') >= 0 && content.indexOf('var module;') < 40);
  ok('内容脚本内嵌词典', content.indexOf('"Pull requests"') > 0 && content.indexOf('"拉取请求"') > 0);
} catch (e) { ok('扩展可构建', false, String(e.stderr || e.message).slice(0, 250)); }

// 用第二套 DOM 跑真实 content.js，并故意给 vm 上下文一个 CommonJS module
const h2 = new N(1), b2 = new N(1); h2.append(b2);
const doc2 = {
  documentElement: h2, body: b2, readyState: 'complete',
  createTreeWalker(node) {
    const list = [];
    (function w(n) { if (n.nodeType === 3) list.push(n); else for (const c of n.childNodes) w(c); })(node);
    let i = -1; return { nextNode() { i++; return i < list.length ? list[i] : null; } };
  },
  addEventListener() {},
  getElementById() { return null; },
  createElement(tag) { const e = new N(1); e.tagName = String(tag).toUpperCase(); return e; }
};
b2.append(el('span', 'New'));
b2.append(el('span', 'Pull requests'));
b2.append(el('span', 'Automations'));
const chat2 = el('div', 'hello', null, ['[class*="group/message"]']); b2.append(chat2);
try {
  const ctx = { document: doc2, window: win, module: { exports: {} }, console, setTimeout, clearTimeout };
  vm.createContext(ctx);
  vm.runInContext(content, ctx, { timeout: 5000 });
  const texts = [];
  (function collect(n) { if (n.nodeType === 3) texts.push(n.nodeValue); else for (const c of n.childNodes) collect(c); })(b2);
  ok('UMD 被屏蔽，GhCnTranslator 挂到 globalThis', !!ctx.GhCnTranslator && !!ctx.__ghCn,
    'module.exports=' + JSON.stringify(ctx.module.exports).slice(0, 80));
  ok('内容脚本翻译 New -> 新建', texts.indexOf('新建') >= 0);
  ok('内容脚本翻译 Pull requests -> 拉取请求', texts.indexOf('拉取请求') >= 0);
  ok('内容脚本翻译 Automations -> 自动化', texts.indexOf('自动化') >= 0);
  ok('聊天正文被排除，不翻译', chat2.childNodes[0].nodeValue === 'hello');
} catch (e) { ok('内容脚本冒烟', false, e.message); }
finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }

console.log('== 5. 安装与热更新链路 ==');
for (const f of ['tools/build-extension.mjs', 'tools/update-dict.mjs']) {
  try { execFileSync(process.execPath, ['--check', path.join(root, f)], { stdio: 'pipe' }); ok('语法 ' + f, true); }
  catch (e) { ok('语法 ' + f, false, String(e.stderr || e.message).slice(0, 250)); }
}
const installSrc = fs.readFileSync(path.join(root, 'tools', 'install.ps1'), 'utf8');
ok('安装器设置用户级环境变量', installSrc.indexOf("SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'") > 0 && installSrc.indexOf("'User'") > 0);
ok('两个扩展开关同时给', installSrc.indexOf('--load-extension') > 0 && installSrc.indexOf('--disable-extensions-except') > 0);
ok('安装器不改桌面快捷方式', installSrc.indexOf('CreateShortcut') < 0);
ok('安装器用内置词典离线生成扩展', installSrc.indexOf('build-extension.mjs') > 0);
const updSrc = fs.readFileSync(path.join(root, 'tools', 'update-dict.mjs'), 'utf8');
ok('词典多源回退', updSrc.indexOf('dictFallbackUrls') > 0 && updSrc.indexOf('CACHE') > 0);
ok('检查间隔做 32 位定时器钳制', updSrc.indexOf('500') > 0);
const unSrc = fs.readFileSync(path.join(root, 'tools', 'uninstall.ps1'), 'utf8');
ok('卸载清理用户级环境变量', unSrc.indexOf("SetEnvironmentVariable('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS', $null, 'User')") > 0);
ok('旧 CDP 注入器已移除', !fs.existsSync(path.join(root, 'src', 'injector.mjs')));

console.log('');
if (failed) { console.log('自检失败 ' + failed + ' 项'); process.exit(1); }
console.log('自检全部通过：' + Object.keys(dict.static).length + ' 条静态词条，' +
  (dict.regex || []).length + ' 条正则规则，1 个版本分组。');
