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
for (const f of ['src/injector.mjs', 'src/translator.js', 'dict/zh-CN.json',
  'tools/install.ps1', 'tools/uninstall.ps1', 'README.md', 'LICENSE']) {
  ok('存在 ' + f, fs.existsSync(path.join(root, f)));
}
for (const f of ['src/injector.mjs', 'src/translator.js']) {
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
    this.childNodes = []; this.parentElement = null; this.tagName = 'DIV';
    this.attrs = {}; this.selectors = []; this.isContentEditable = false;
  }
  append(c) { c.parentElement = this; this.childNodes.push(c); return c; }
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
  addEventListener() {}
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

console.log('== 4. 注入器启动链路 ==');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ghcopilot-'));
let bootOk = false, bootDetail = '';
try {
  fs.writeFileSync(path.join(tmp, 'config.json'), JSON.stringify({
    enabled: true, debugPort: 65530, dictUrl: 'https://example.invalid/dict.json',
    checkIntervalHours: 6, logLevel: 'info'
  }));
  fs.writeFileSync(path.join(tmp, 'dict-cache.json'), JSON.stringify(dict));
  fs.writeFileSync(path.join(tmp, 'dict-meta.json'), JSON.stringify({ checkedAt: Date.now(), etag: '' }));
  fs.writeFileSync(path.join(tmp, 'client-version.txt'), '1.8.0');
  const probe = path.join(tmp, 'probe.mjs');
  fs.writeFileSync(probe, `
    import { spawn } from 'node:child_process';
    const p = spawn(process.execPath, [${JSON.stringify(path.join(root, 'src', 'injector.mjs'))}], {
      env: Object.assign({}, process.env, { GH_COPILOT_CN_DATA: ${JSON.stringify(tmp)} }),
      stdio: ['ignore','pipe','pipe']
    });
    let out = '';
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    setTimeout(() => { p.kill(); console.log(out); }, 3500);
  `);
  const out = execFileSync(process.execPath, [probe], { encoding: 'utf8', timeout: 15000 });
  bootOk = out.includes('注入器启动') && out.includes('词典已加载');
  bootDetail = out.trim().split('\n').slice(-3).join(' | ').slice(0, 220);
} catch (e) { bootDetail = String(e.stderr || e.message).slice(0, 250); }
finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) {} }
ok('注入器可启动并加载词典', bootOk, bootDetail);
const injectorSrc = fs.readFileSync(path.join(root, 'src', 'injector.mjs'), 'utf8');
ok('使用 CDP addScriptToEvaluateOnNewDocument', injectorSrc.includes('Page.addScriptToEvaluateOnNewDocument'));
ok('词典定时刷新', injectorSrc.includes('checkIntervalHours') && injectorSrc.includes('refresh'));
ok('调试端口仅本机', injectorSrc.includes('127.0.0.1'));
const installSrc = fs.readFileSync(path.join(root, 'tools', 'install.ps1'), 'utf8');
ok('安装器写入 WebView2 调试参数', installSrc.includes('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS'));

console.log('');
if (failed) { console.log('自检失败 ' + failed + ' 项'); process.exit(1); }
console.log('自检全部通过：' + Object.keys(dict.static).length + ' 条静态词条，' +
  (dict.regex || []).length + ' 条正则规则，1 个版本分组。');
