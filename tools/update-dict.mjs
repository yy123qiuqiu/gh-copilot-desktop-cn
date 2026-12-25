/**
 * gh-copilot-desktop-cn / update-dict.mjs
 * 从远程仓库拉取最新词典，重建扩展里的 content.js。
 * 启动器每次启动客户端前调用一次；到检查周期才真正联网，失败按
 * 远程 → 缓存 → 内置词典逐级回退，断网也能正常汉化。
 *
 *   node tools/update-dict.mjs [--data <数据目录>] [--force]
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import https from 'node:https';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { buildExtension } from './build-extension.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.argv.includes('--data')
  ? process.argv[process.argv.indexOf('--data') + 1]
  : path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'gh-copilot-cn');
const FORCE = process.argv.includes('--force');
const CONFIG = path.join(DATA, 'config.json');
const CACHE = path.join(DATA, 'dict-cache.json');
const META = path.join(DATA, 'dict-meta.json');
const LOG = path.join(DATA, 'update.log');
const EXT = path.join(DATA, 'extension');
const BUILTIN = path.join(ROOT, 'dict', 'zh-CN.json');

function log(msg) {
  try {
    fs.mkdirSync(DATA, { recursive: true });
    const line = new Date().toISOString() + ' ' + msg + '\n';
    const size = fs.existsSync(LOG) ? fs.statSync(LOG).size : 0;
    if (size > 256 * 1024) fs.writeFileSync(LOG, line);
    else fs.appendFileSync(LOG, line);
  } catch (e) {}
  console.log(msg);
}
function readJson(p, fallback) {
  // Windows PowerShell 写出的 UTF-8 常带 BOM，JSON.parse 不接受 U+FEFF
  try { return JSON.parse(fs.readFileSync(p, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { return fallback; }
}
function validDict(o) {
  return !!(o && typeof o === 'object' && o.schema === 1 && (o.static || o.groups));
}

const config = Object.assign({
  dictUrl: 'https://api.github.com/repos/yy123qiuqiu/gh-copilot-desktop-cn/contents/dict/zh-CN.json?ref=main',
  dictFallbackUrls: [
    'https://raw.githubusercontent.com/yy123qiuqiu/gh-copilot-desktop-cn/main/dict/zh-CN.json',
    'https://cdn.jsdelivr.net/gh/yy123qiuqiu/gh-copilot-desktop-cn@main/dict/zh-CN.json'
  ],
  checkIntervalHours: 6
}, readJson(CONFIG, {}));

const hours = Math.min(Math.max(1, Number(config.checkIntervalHours) || 6), 500);
const CHECK_MS = hours * 3600 * 1000;

function get(url, headers, redirects) {
  return new Promise((resolve, reject) => {
    redirects = redirects || 0;
    if (redirects > 3) return reject(new Error('too many redirects'));
    const lib = url.startsWith('https:') ? https : http;
    const req = lib.get(url, { headers: headers || {}, timeout: 8000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return get(new URL(res.headers.location, url).toString(), headers, redirects + 1).then(resolve, reject);
      }
      if (res.statusCode === 304) { res.resume(); return resolve({ notModified: true, etag: res.headers.etag || '' }); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ body: Buffer.concat(chunks).toString('utf8'), etag: res.headers.etag || '' }));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', reject);
  });
}
function headersFor(url, base) {
  const h = { ...(base || {}) };
  if (/api\.github\.com\/repos\/[^/]+\/[^/]+\/contents\//i.test(url)) {
    h['Accept'] = 'application/vnd.github.raw';
    h['X-GitHub-Api-Version'] = '2022-11-28';
  }
  return h;
}

function clientVersion() {
  try { return fs.readFileSync(path.join(DATA, 'client-version.txt'), 'utf8').trim(); }
  catch (e) { return '0'; }
}

function rebuild(dict, source) {
  const r = buildExtension({ out: EXT, dict: CACHE, version: clientVersion() });
  log('扩展已重建（' + source + '），' + Object.keys(dict.static || {}).length + ' 条静态词条');
}

async function main() {
  fs.mkdirSync(EXT, { recursive: true });
  const meta = readJson(META, {});
  const cache = readJson(CACHE, null);
  const fresh = meta.checkedAt && Date.now() - meta.checkedAt < CHECK_MS;
  if (!FORCE && fresh && validDict(cache)) { rebuild(cache, 'cache'); return; }

  const urls = [config.dictUrl, ...(Array.isArray(config.dictFallbackUrls) ? config.dictFallbackUrls : [])]
    .filter(u => typeof u === 'string' && u);
  let result = null;
  for (let i = 0; i < urls.length; i++) {
    const url = urls[i];
    const h = { 'User-Agent': 'gh-copilot-desktop-cn' };
    if (i === 0 && meta.etag) h['If-None-Match'] = meta.etag;
    try {
      const res = await get(url, headersFor(url, h));
      if (res.notModified) {
        if (validDict(cache)) { result = { dict: cache, etag: meta.etag, source: '304' }; break; }
        continue;
      }
      const obj = JSON.parse(res.body);
      if (!validDict(obj)) throw new Error('invalid schema');
      result = { dict: obj, etag: res.etag || '', source: url };
      break;
    } catch (e) { log('词典源失败 ' + url + ' : ' + e.message); }
  }

  if (result) {
    try {
      if (result.source !== '304') fs.writeFileSync(CACHE, JSON.stringify(result.dict), 'utf8');
      fs.writeFileSync(META, JSON.stringify({ checkedAt: Date.now(), etag: result.etag || meta.etag || '' }), 'utf8');
    } catch (e) { log('缓存写入失败: ' + e.message); }
    rebuild(result.dict, result.source);
    return;
  }

  log('所有远程源失败，使用缓存/内置词典');
  if (validDict(cache)) { rebuild(cache, 'cache-fallback'); return; }
  const builtin = readJson(BUILTIN, null);
  if (validDict(builtin)) {
    fs.writeFileSync(CACHE, JSON.stringify(builtin), 'utf8');
    fs.writeFileSync(META, JSON.stringify({ checkedAt: Date.now(), etag: '' }), 'utf8');
    rebuild(builtin, 'builtin');
    return;
  }
  log('无可用的词典，扩展保持上一次生成的内容');
}

main().catch(e => { log('更新失败: ' + e.message); process.exitCode = 1; });
