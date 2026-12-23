// 本机版的“在线更新”：到 GitHub 上看有没有新版本，有就下载那一版的源码包，换掉程序文件，然后重启。
//   - 只换程序：data/（它的记忆、聊天、设置）、.git/、setup.js 装的模型和依赖都不碰
//   - 换掉的旧文件先备份到 data/update/backup-<旧版本>/，出了问题可以拷回去
//   - 只从固定的仓库 mooxy3/xuqiongshu 下载，走 https；不需要登录，也不需要密钥
//   - 包要过两道校验，不过就一个文件都不换：发布清单（update-manifest.json）的 Ed25519 签名对得上内置的公钥，
//     下载的源码包的 sha256 和清单里写的一样。没有签名的版本不能在线更新（到 GitHub 上手动下载）
// 发新版的约定：GitHub 上发一个 Release，标签是 v<package.json 里的版本号>，说明写在 Release 正文里；
// 附件放三个：源码包 xuqiongshu-vX.Y.Z.tar.gz、update-manifest.json、update-manifest.json.sig（tools/sign-release.js 生成，私钥不进仓库）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');

const REPO = 'mooxy3/xuqiongshu';
const UA = 'zhiyuanzhongshu-updater';
// 发布签名的公钥（Ed25519，SPKI DER 的十六进制）。私钥只在发版的人手里，不在任何仓库里
const UPDATE_PUBLIC_KEY = crypto.createPublicKey({ key: Buffer.from('302a300506032b65700321009bb01cd0199d4c44a60db84a6f3dd43dc7df501e5342a61be484827614245c7b', 'hex'), format: 'der', type: 'spki' }).export({ type: 'spki', format: 'pem' });
const MANIFEST = 'update-manifest.json';
const SIGNATURE = 'update-manifest.json.sig';
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

// 知远定制版（分支 zhiyuan）：只保留版本检查（提示新版本），不再用官方包覆盖程序文件。
// 官方 2.3.38 之后的包不含智能中枢 HUB / 办公模型桥 / AI 额度 / 在线查看器等定制，
// 一键覆盖会让这些功能直接消失。要升级请按 README 在 zhiyuan 分支合并上游、跑完测试后重新打包。
const NOTIFY_ONLY = true;
const NOTIFY_ONLY_MESSAGE = '这是知远定制版，已关闭一键更新：官方包会覆盖中枢 / 办公模型等定制功能。这里只提示新版本，升级请按 README 手动合并上游后重新打包。';

/** 验发布清单：签名对得上公钥，写的是这个仓库、这个标签。返回清单；不对就抛错 */
function verifyManifest(manifestBuf, signatureText, { tag, publicKey = UPDATE_PUBLIC_KEY } = {}) {
  let sig;
  try { sig = Buffer.from(String(signatureText || '').trim(), 'base64'); } catch { sig = Buffer.alloc(0); }
  let ok = false;
  try { ok = sig.length === 64 && crypto.verify(null, manifestBuf, publicKey, sig); } catch { ok = false; }
  if (!ok) throw new Error('这一版的发布签名对不上，不更新（包可能被改过）');
  let m;
  try { m = JSON.parse(manifestBuf.toString('utf8')); } catch { throw new Error('发布清单坏了，不更新'); }
  if (m.schema !== 1 || m.repo !== REPO || m.tag !== tag || m.version !== String(tag).replace(/^v/, '')) throw new Error('发布清单写的不是这一版，不更新');
  if (!/^[0-9a-f]{64}$/.test(String(m.sha256)) || !/^[\w.-]+\.tar\.gz$/.test(String(m.file))) throw new Error('发布清单坏了，不更新');
  return m;
}
// 这些目录或文件是你自己的或装出来的，更新时不动
const KEEP = [
  /^data\//,
  /^\.git\//,
  /(^|\/)node_modules\//,
  /^tools\/vision\/models\//,
  /^tools\/embed\/models\//,
  /^tools\/hear\/models\//,
  /^tools\/voice\/models\//,
  /^tools\/sherpa-onnx\//,
  /^\.env/,
];

function currentVersion(root) {
  return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
}
/** 版本号比大小：'2.3.16' > '2.3.9' */
function newer(a, b) {
  const pa = String(a).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  const pb = String(b).replace(/^v/, '').split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0);
  }
  return false;
}

function noProxyMatch(hostname, noProxy) {
  if (!noProxy) return false;
  const host = String(hostname || '').toLowerCase();
  for (const raw of String(noProxy).split(',')) {
    const item = raw.trim().toLowerCase().replace(/:\d+$/, '');
    if (!item) continue;
    if (item === '*' || host === item) return true;
    const suffix = item.startsWith('.') ? item : `.${item}`;
    if (host.endsWith(suffix)) return true;
  }
  return false;
}

function proxyFor(targetUrl, env = process.env) {
  if (noProxyMatch(targetUrl.hostname, env.NO_PROXY || env.no_proxy)) return null;
  const raw = env.HTTPS_PROXY || env.https_proxy || env.HTTP_PROXY || env.http_proxy || '';
  if (!raw.trim()) return null;
  try {
    const p = new URL(raw.includes('://') ? raw.trim() : `http://${raw.trim()}`);
    if (p.protocol !== 'http:' && p.protocol !== 'https:') return null;
    return p;
  } catch {
    return null;
  }
}

function connectViaProxy(proxy, target, timeout) {
  return new Promise((resolve, reject) => {
    const headers = { host: `${target.hostname}:${target.port || 443}` };
    if (proxy.username || proxy.password) {
      const auth = Buffer.from(`${decodeURIComponent(proxy.username)}:${decodeURIComponent(proxy.password)}`).toString('base64');
      headers['proxy-authorization'] = `Basic ${auth}`;
    }
    const client = proxy.protocol === 'https:' ? https : http;
    const req = client.request({
      host: proxy.hostname,
      port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
      method: 'CONNECT',
      path: `${target.hostname}:${target.port || 443}`,
      headers,
      timeout,
    });
    req.on('connect', (res, socket) => {
      if (res.statusCode !== 200) {
        socket.destroy();
        return reject(new Error(`代理连接失败（HTTP ${res.statusCode}）`));
      }
      resolve(socket);
    });
    req.on('timeout', () => req.destroy(new Error('通过代理连 GitHub 超时了')));
    req.on('error', (err) => reject(new Error(`代理连接失败：${err.message}`)));
    req.end();
  });
}

function downloadUrl(rawUrl, mirror = process.env.GITHUB_MIRROR) {
  const u = new URL(String(rawUrl || ''));
  if (u.protocol !== 'https:' || u.hostname !== 'github.com' || !u.pathname.startsWith(`/${REPO}/releases/download/`)) {
    throw new Error('附件地址不对，不更新');
  }
  const m = String(mirror || '').trim();
  if (!m) return u.href;
  let mu;
  try { mu = new URL(m); } catch { return u.href; }
  if (mu.protocol !== 'https:') return u.href;
  return `${m.replace(/\/+$/, '')}/${u.href}`;
}

/** GET 一个 https 地址（支持 HTTPS_PROXY、跟着跳转走），拿回整个内容 */
async function get(url, { json = false, max = 200 * 1024 * 1024, hops = 5, timeout = json ? 45000 : 120000, onProgress = null } = {}) {
  const u = new URL(url);
  if (u.protocol !== 'https:') throw new Error('只走 https');
  const proxy = proxyFor(u);
  const tunnelSocket = proxy ? await connectViaProxy(proxy, u, Math.min(timeout, 30000)) : null;
  return new Promise((resolve, reject) => {
    const opts = {
      hostname: u.hostname,
      port: u.port || 443,
      path: `${u.pathname}${u.search}`,
      headers: { 'user-agent': UA, accept: json ? 'application/vnd.github+json' : '*/*' },
      timeout,
    };
    if (tunnelSocket) {
      opts.socket = tunnelSocket;
      opts.servername = u.hostname;
      opts.agent = false;
    }
    const req = https.get(opts, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && hops > 0) {
        res.resume();
        return resolve(get(new URL(res.headers.location, u).href, { json, max, hops: hops - 1, timeout, onProgress }));
      }
      if (res.statusCode === 404) { res.resume(); return reject(new Error('GitHub 上还没有发布过版本')); }
      if (res.statusCode === 403) { res.resume(); return reject(new Error('GitHub 暂时不让查（每小时次数有限），过一会儿再试')); }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error(`GitHub 返回 ${res.statusCode}`)); }
      const chunks = [];
      const total = Number(res.headers['content-length']) || 0;
      let size = 0;
      let lastReport = 0;
      res.on('data', (c) => {
        size += c.length;
        if (size > max) { req.destroy(new Error('文件太大')); return; }
        chunks.push(c);
        if (onProgress && Date.now() - lastReport >= 250) {
          lastReport = Date.now();
          onProgress({ loaded: size, total });
        }
      });
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        if (onProgress) onProgress({ loaded: size, total: total || size });
        if (!json) return resolve(buf);
        try { resolve(JSON.parse(buf.toString('utf8'))); } catch { reject(new Error('GitHub 返回的不是 JSON')); }
      });
      res.on('error', reject);
      return undefined;
    });
    req.on('timeout', () => req.destroy(new Error('连 GitHub 超时了，检查一下网络或代理')));
    req.on('error', (err) => {
      if (tunnelSocket && !tunnelSocket.destroyed) tunnelSocket.destroy();
      const netErr = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT'].includes(err.code);
      reject(netErr ? new Error('连不上 GitHub，检查一下网络或配置 HTTPS_PROXY') : err);
    });
    return undefined;
  });
}

let cached = null; // { at, value }
/** 看看 GitHub 上最新的版本 */
async function check(root, { force = false, fetch = get } = {}) {
  const current = currentVersion(root);
  const hasGit = fs.existsSync(path.join(root, '.git'));
  if (!force && fetch === get && cached && Date.now() - cached.at < 10 * 60 * 1000) {
    return { ...cached.value, current, hasGit, available: newer(cached.value.latest, current) };
  }
  // 现在发的都是 Beta（GitHub 上标成预发布），releases/latest 不算预发布，所以自己在最近几个里挑版本号最大的
  const list = await fetch(`https://api.github.com/repos/${REPO}/releases?per_page=20`, { json: true, max: 4 * 1024 * 1024 });
  const ok = (Array.isArray(list) ? list : []).filter((x) => !x.draft && /^v?\d+(\.\d+)*$/.test(String(x.tag_name || '')));
  if (!ok.length) throw new Error('GitHub 上还没有发布过版本');
  const r = ok.reduce((best, x) => (newer(x.tag_name, best.tag_name) ? x : best));
  const assetNames = new Set((Array.isArray(r.assets) ? r.assets : []).map((a) => String(a && a.name || '')));
  const signed = assetNames.has(MANIFEST) && assetNames.has(SIGNATURE);
  const value = {
    latest: String(r.tag_name || '').replace(/^v/, ''),
    tag: String(r.tag_name || ''),
    name: String(r.name || r.tag_name || ''),
    notes: String(r.body || '').slice(0, 20000),
    publishedAt: r.published_at || null,
    page: r.html_url || `https://github.com/${REPO}/releases`,
    signed,
  };
  if (fetch === get) cached = { at: Date.now(), value };
  return { ...value, current, hasGit, available: newer(value.latest, current) };
}

/** 读 tar（GitHub 给的 .tar.gz 解压后）：只取普通文件和目录，路径去掉最外层那个文件夹 */
function untar(buf) {
  const files = [];
  let pax = null;
  let gnuLongName = null;
  let off = 0;
  const str = (b, s, n) => { const x = b.subarray(s, s + n); const z = x.indexOf(0); return x.subarray(0, z < 0 ? n : z).toString('utf8'); };
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    let name = str(h, 0, 100);
    const size = parseInt(str(h, 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(h[156] || 48);
    const prefix = str(h, 345, 155);
    if (prefix) name = `${prefix}/${name}`;
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'x') { // 下一条的扩展头：长路径在这里
      pax = {};
      for (const line of body.toString('utf8').split('\n')) { const m = line.match(/^\d+ ([^=]+)=(.*)$/); if (m) pax[m[1]] = m[2]; }
      continue;
    }
    if (type === 'L') { // GNU tar 长文件名扩展头
      gnuLongName = body.toString('utf8').replace(/\0+$/, '');
      continue;
    }
    if (type === 'g') continue; // 整包的说明（GitHub 放的是提交号）
    if (gnuLongName) { name = gnuLongName; gnuLongName = null; }
    if (pax && pax.path) name = pax.path;
    pax = null;
    if (type !== '0' && type !== '\0' && type !== '5') continue; // 链接之类的一律不要
    const clean = name.replace(/^\.\//, '');
    const rel = clean.split('/').slice(1).join('/').replace(/\/+$/, '');
    if (!rel) continue;
    if (rel.split('/').some((p) => p === '..' || p === '') || path.isAbsolute(rel) || /^[a-z]:/i.test(rel)) throw new Error(`包里有不安全的路径：${name}`);
    if (type === '5') continue;
    files.push({ path: rel, data: Buffer.from(body) });
  }
  return files;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** 原子替换单个文件，兼容 Windows 短暂文件占用（杀毒软件/句柄未释放） */
async function replaceFileSafe(dest, data) {
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const tmp = `${dest}.update-tmp`;
  fs.writeFileSync(tmp, data);
  const delays = [50, 120, 250, 500, 800];
  try {
    for (let i = 0; i <= delays.length; i++) {
      try {
        fs.renameSync(tmp, dest);
        return;
      } catch (err) {
        if (!['EPERM', 'EBUSY', 'EACCES'].includes(err.code)) throw err;
        if (i < delays.length) {
          await wait(delays[i]);
          continue;
        }
        // 最后兜底：直接覆盖写入并清理临时文件
        fs.writeFileSync(dest, data);
        fs.rmSync(tmp, { force: true });
        return;
      }
    }
  } catch (err) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* 清理失败忽略 */ }
    throw err;
  }
}

/** 下载 tag 那一版并验过签名和 sha256，换掉程序文件。返回换了几个文件、备份在哪。fetch/publicKey 测试用 */
async function apply(root, dataDir, tag, onStep = () => {}, { fetch = get, publicKey = UPDATE_PUBLIC_KEY, mirror = process.env.GITHUB_MIRROR, allowCustomOverwrite = false } = {}) {
  if (NOTIFY_ONLY && !allowCustomOverwrite) {
    const err = new Error(NOTIFY_ONLY_MESSAGE);
    err.code = 'NOTIFY_ONLY';
    throw err;
  }
  if (!/^v?\d+(\.\d+)*$/.test(tag)) throw new Error('版本标签不对');
  const from = currentVersion(root);
  onStep('核对发布签名');
  const release = await fetch(`https://api.github.com/repos/${REPO}/releases/tags/${encodeURIComponent(tag)}`, { json: true, max: 4 * 1024 * 1024 });
  const assets = new Map((Array.isArray(release && release.assets) ? release.assets : []).map((a) => [String(a.name), a]));
  if (!assets.has(MANIFEST) || !assets.has(SIGNATURE)) throw new Error('这一版没有发布签名，不能在线更新；要更新请到 GitHub 上手动下载');
  const urlOf = (a) => downloadUrl(a.browser_download_url, mirror);
  const manifestBuf = await fetch(urlOf(assets.get(MANIFEST)), { max: 64 * 1024 });
  const signature = (await fetch(urlOf(assets.get(SIGNATURE)), { max: 4 * 1024 })).toString('utf8');
  const manifest = verifyManifest(manifestBuf, signature, { tag, publicKey });
  if (!assets.has(manifest.file)) throw new Error('这一版的源码包不在附件里，不更新');
  onStep(`下载 ${tag}`);
  const gz = await fetch(urlOf(assets.get(manifest.file)), {
    onProgress: ({ loaded, total }) => {
      if (total > 0) onStep(`下载 ${tag}（${Math.min(100, Math.round((loaded / total) * 100))}%）`);
      else if (loaded > 0) onStep(`下载 ${tag}（${(loaded / (1024 * 1024)).toFixed(1)} MB）`);
    },
  });
  if (sha256(gz) !== manifest.sha256) throw new Error('下载的源码包和发布清单里的 sha256 对不上，没换任何文件');
  onStep('解压');
  const files = untar(zlib.gunzipSync(gz)).filter((f) => !KEEP.some((re) => re.test(f.path)));
  const pkg = files.find((f) => f.path === 'package.json');
  if (!pkg || !files.some((f) => f.path === 'start.js') || !files.some((f) => f.path === 'server.js')) throw new Error('下载的包不完整，没换任何文件');
  const to = JSON.parse(pkg.data.toString('utf8')).version;
  if (to !== tag.replace(/^v/, '')) throw new Error(`包里的版本是 ${to}，和 ${tag} 对不上，没换任何文件`);

  onStep('备份旧文件');
  const backup = path.join(dataDir, 'update', `backup-${from}`);
  let changed = 0;
  const plan = [];
  for (const f of files) {
    const dest = path.join(root, f.path);
    let old = null;
    try { old = fs.readFileSync(dest); } catch { /* 新文件 */ }
    if (old && old.equals(f.data)) continue;
    plan.push({ f, dest, old });
  }
  for (const { f, old } of plan) {
    if (!old) continue;
    const b = path.join(backup, f.path);
    fs.mkdirSync(path.dirname(b), { recursive: true });
    fs.writeFileSync(b, old);
  }
  onStep('换文件');
  // 先写到旁边的临时文件再改名，一个文件不会只写一半；若中途出错自动回滚已替换的文件
  const applied = [];
  try {
    for (const item of plan) {
      await replaceFileSafe(item.dest, item.f.data);
      applied.push(item);
      changed++;
    }
  } catch (err) {
    for (let i = applied.length - 1; i >= 0; i--) {
      const { dest, old } = applied[i];
      try {
        if (old) fs.writeFileSync(dest, old);
        else fs.rmSync(dest, { force: true });
      } catch { /* 回滚尽力而为，备份仍在 backup 目录 */ }
    }
    throw new Error(`写入文件失败（已回滚）：${err.message}`);
  }
  fs.mkdirSync(path.join(dataDir, 'update'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'update', 'last.json'), JSON.stringify({ from, to, at: new Date().toISOString(), changed, backup }, null, 1));
  cached = null;
  return { from, to, changed, backup };
}

module.exports = { check, apply, untar, newer, currentVersion, verifyManifest, downloadUrl, proxyFor, KEEP, REPO, MANIFEST, SIGNATURE, UPDATE_PUBLIC_KEY, NOTIFY_ONLY, NOTIFY_ONLY_MESSAGE };
