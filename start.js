#!/usr/bin/env node
// 本机版：一键启动。起每个没暂停的它 → 开一个本机网页入口，打开浏览器。
// 用法：node start.js [--no-open] [--port 7788] [--data ./data]
// 数据都在 data/ 里（store.sqlite 和它们的文件）。备份就是关掉后复制整个 data/ 文件夹。
//
// 网页入口：
//   /hub/*      会话列表：新开一个它、切换、暂停、继续、改名、删除（页面上“会话”用的就是这几个）
//   /hub/update 设置里的“更新”：看 GitHub 上有没有新版本；知远定制版只提示，不下载、不覆盖（见 local/update.js）
//   其余请求    转给这台浏览器正在看的那个它（记在 cookie gm_ai 里）
// 每个它是一个 server.js 进程，记忆各自分开，API 设置默认大家共用一份。
'use strict';

const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { pipeline } = require('node:stream');
const { readJson, sendStatic } = require('./src/http-io');
const { liveAssetUrls } = require('./src/asset-urls');
const { check: checkZhiyuanLink } = require('./src/zhiyuan-link');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');
const ASSETS = liveAssetUrls(PUBLIC);
const args = process.argv.slice(2);
const argOf = (name, fallback) => {
  const i = args.indexOf(name);
  if (i >= 0 && args[i + 1]) return args[i + 1];
  const eq = args.find((a) => a.startsWith(`${name}=`));
  return eq ? eq.slice(name.length + 1) : fallback;
};
function fail(message) { console.error(`\n✖ ${message}\n`); process.exit(1); }

// 存储用 Node 自带的 SQLite，需要 Node 22.13 以上
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) fail(`需要 Node.js 22.13 或更高版本（推荐 24），现在是 ${process.versions.node}。到 https://nodejs.org 下载安装后再试。`);

const DATA = path.resolve(argOf('--data', process.env.GM_HOME || path.join(ROOT, 'data')));
const WANT_PORT = Number(argOf('--port', process.env.PORT || 7788));
// 云端（Altare App Hosting）模式：Altare 自动注入 ALTARE=1
const CLOUD = process.env.ALTARE === '1' || process.env.GM_PUBLIC === '1';
const BIND_HOST = CLOUD ? '0.0.0.0' : '127.0.0.1';
const OPEN = !CLOUD && !args.includes('--no-open');
const MAX_AIS = Math.max(1, Number(process.env.GM_MAX_AIS) || 5);
const MAIN = 'local';
const AI_COOKIE = 'gm_ai';
const PAUSED_PAGE = ASSETS().rewrite(fs.readFileSync(path.join(ROOT, 'local', 'paused.html'), 'utf8'));
for (const dir of ['app', 'logs']) fs.mkdirSync(path.join(DATA, dir), { recursive: true });
// 所有它的记忆、聊天和设置都在这一个文件里（几个它各用各的集合）
const STORE = path.join(DATA, 'store.sqlite');
const HUB_TOKEN = crypto.randomBytes(24).toString('hex'); // 请它存好再退出用

function freePort(start, host = '127.0.0.1', { waitForStartMs = 0 } = {}) {
  const deadline = Date.now() + Math.max(0, waitForStartMs);
  return new Promise((resolve, reject) => {
    const tryPort = (port) => {
      if (port > start + 50) return reject(new Error('找不到空闲端口'));
      const srv = net.createServer();
      srv.once('error', () => {
        if (port === start && Date.now() < deadline) return setTimeout(() => tryPort(start), 250);
        return tryPort(port + 1);
      });
      srv.listen(port, host, () => srv.close(() => resolve(port)));
    };
    tryPort(start);
  });
}
function openBrowser(url) {
  const cmd = process.platform === 'win32' ? ['cmd', ['/c', 'start', '""', url]]
    : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  execFile(cmd[0], cmd[1], { windowsHide: true }, () => { /* 打不开就让用户自己点 */ });
}
const pipeName = (name) => (process.platform === 'win32' ? `\\\\.\\pipe\\gm-${process.pid}-${name}` : path.join(DATA, `.${name}.sock`));
const httpError = (status, message) => Object.assign(new Error(message), { status });

// ---------- 进程 ----------
let stopping = false;
const updater = require('./local/update');
let updating = { busy: false, step: '' };
let sight = null;
let hearing = null;
let client = null;
const minds = new Map(); // id -> { proc, socket, ready, fails, timer, stopping }

function dataDirOf(id) { return path.join(DATA, id === MAIN ? 'app' : `app-${id}`); }

function launch(id, m) {
  m.ready = new Promise((resolve, reject) => {
    const dir = dataDirOf(id);
    fs.mkdirSync(dir, { recursive: true });
    const socket = pipeName(id);
    if (process.platform !== 'win32') try { fs.unlinkSync(socket); } catch { /* 没有旧的 */ }
    const log = fs.openSync(path.join(DATA, 'logs', `${id}.log`), 'a');
    const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', path.join(ROOT, 'server.js')], {
      cwd: ROOT,
      stdio: ['ignore', 'pipe', log],
      windowsHide: true,
      env: {
        ...process.env,
        GM_ACCOUNT_ID: id,
        MEMORY_DATA_DIR: dir,
        MEMORY_SHARED_CONFIG: '1', // API 设置默认大家共用
        MEMORY_VOICES_ROOT: DATA, // 下载的本地声音大家共用（data/voices）
        MIND_SOCKET: socket,
        GM_STORE: STORE,
        HUB_TOKEN,
        ...(sight ? { VISION_SOCKET: sight.socket } : {}),
        ...(hearing ? { HEAR_SOCKET: hearing.socket } : {}),
      },
    });
    fs.closeSync(log);
    m.proc = proc;
    let buf = '';
    const timer = setTimeout(() => { reject(new Error('它醒得太慢了，稍后再试')); proc.kill(); }, 120e3);
    proc.stdout.on('data', (chunk) => {
      fs.appendFile(path.join(DATA, 'logs', `${id}.log`), chunk, () => {});
      if (m.socket) return;
      buf += chunk;
      if (buf.includes('MIND_SOCKET_READY')) { clearTimeout(timer); m.socket = socket; m.fails = 0; resolve(socket); }
    });
    proc.once('exit', (code) => {
      clearTimeout(timer);
      m.proc = null; m.socket = '';
      reject(new Error('它的进程没起来，看 data/logs 里的日志'));
      if (m.stopping || stopping) return;
      // 意外退出：越常挂等得越久，最多一分钟
      m.fails += 1;
      const wait = Math.min(60e3, 1000 * 2 ** Math.min(m.fails, 6));
      console.warn(`[${id}] 退出了（${code}），${Math.round(wait / 1000)} 秒后重新叫醒。日志：data/logs/${id}.log`);
      m.timer = setTimeout(() => launch(id, m), wait);
    });
  });
  m.ready.catch(() => {});
  return m.ready;
}
function ensure(id) {
  let m = minds.get(id);
  if (!m) { m = { proc: null, socket: '', ready: null, fails: 0, timer: null, stopping: false }; minds.set(id, m); launch(id, m); }
  return m.socket ? Promise.resolve(m.socket) : m.ready;
}
/** 直接对某个它发一个请求。 */
function askMind(socketPath, method, pathname, body, extraHeaders = {}) {
  return new Promise((resolve, reject) => {
    const data = body === undefined ? null : Buffer.from(JSON.stringify(body));
    const r = http.request({ socketPath, path: pathname, method, headers: { host: 'localhost', ...extraHeaders, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } }, (res) => { res.resume(); res.on('end', resolve); });
    r.on('error', reject);
    r.end(data || undefined);
  });
}
/** 请它存好记忆再退出（Windows 上直接 kill 是掐掉，存不了）。 */
async function stopMind(id) {
  const m = minds.get(id);
  if (!m) return;
  m.stopping = true;
  clearTimeout(m.timer);
  minds.delete(id);
  const proc = m.proc;
  if (!proc || proc.exitCode !== null) return;
  await new Promise((resolve) => {
    const hard = setTimeout(() => { try { proc.kill('SIGKILL'); } catch { /* 已经退了 */ } resolve(); }, 10000);
    proc.once('exit', () => { clearTimeout(hard); resolve(); });
    if (m.socket) askMind(m.socket, 'POST', '/api/hub/quit', {}, { 'x-hub-token': HUB_TOKEN }).catch(() => proc.kill('SIGTERM'));
    else proc.kill('SIGTERM');
  });
}

// ---------- 会话名单（存在 store.sqlite 里） ----------
const ROSTER = { collection: 'gm_local_hub', id: 'ais' };
let rosterLock = Promise.resolve();
const locked = (work) => { const next = rosterLock.then(work, work); rosterLock = next.catch(() => {}); return next; };
async function roster() {
  const doc = await client.get(ROSTER.collection, ROSTER.id);
  if (doc && Array.isArray(doc.data?.list)) return doc.data;
  return { next: 2, list: [{ id: MAIN, name: '', createdAt: Date.now(), paused: false }] };
}
const saveRoster = (r) => client.put(ROSTER.collection, ROSTER.id, r);
const live = (r) => r.list.filter((a) => !a.deleted);
const cleanName = (name) => String(name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
function findAi(r, id) {
  const ai = live(r).find((a) => a.id === String(id || ''));
  if (!ai) throw httpError(404, '没有这个会话');
  return ai;
}
/** 这台浏览器现在看的是哪个它：优先没暂停的；全都暂停了就是想看的那个（或最早的那个）。 */
async function pick(wanted) {
  const ais = live(await roster());
  const ai = ais.find((a) => a.id === wanted && !a.paused) || ais.find((a) => !a.paused) || ais.find((a) => a.id === wanted) || ais[0];
  return { id: ai.id, paused: !!ai.paused };
}
async function sessions(wanted) {
  const r = await roster();
  const current = (await pick(wanted)).id;
  return { sessions: live(r).map((a) => ({ id: a.id, name: a.name, createdAt: a.createdAt, paused: !!a.paused, current: a.id === current, main: a.id === MAIN })) };
}

// 更新策略（知远定制版）：只检查并提示新版本，不用官方包覆盖程序文件；界面据此隐藏「一键更新」按钮
const updatePolicy = () => (updater.NOTIFY_ONLY ? { notifyOnly: true, notice: updater.NOTIFY_ONLY_MESSAGE } : { notifyOnly: false });
const HUB = {
  'GET /hub/sessions': (body, ctx) => sessions(ctx.wanted),
  'POST /hub/sessions': (body, ctx) => locked(async () => {
    const r = await roster();
    if (live(r).length >= MAX_AIS) throw httpError(400, `最多 ${MAX_AIS} 个（可以用环境变量 GM_MAX_AIS 调）`);
    const id = `${MAIN}a${r.next}`;
    r.next += 1;
    const name = cleanName(body.name);
    r.list.push({ id, name, createdAt: Date.now(), paused: false });
    await saveRoster(r);
    ctx.setCookie(id);
    const socket = await ensure(id);
    if (name) await askMind(socket, 'POST', '/api/ui', { name }).catch(() => {});
    return sessions(id);
  }),
  'POST /hub/switch': async (body, ctx) => {
    const ai = findAi(await roster(), body.id);
    if (ai.paused) throw httpError(400, '这个会话暂停着，先点 ▶ 继续');
    ctx.setCookie(ai.id);
    ensure(ai.id).catch(() => {});
    return sessions(ai.id);
  },
  'POST /hub/pause': (body, ctx) => locked(async () => {
    const r = await roster();
    const ai = findAi(r, body.id);
    ai.paused = true;
    await saveRoster(r);
    await stopMind(ai.id);
    return sessions(ctx.wanted);
  }),
  'POST /hub/resume': (body, ctx) => locked(async () => {
    const r = await roster();
    const ai = findAi(r, body.id);
    ai.paused = false;
    await saveRoster(r);
    ensure(ai.id).catch(() => {});
    return sessions(ctx.wanted);
  }),
  'POST /hub/rename': (body, ctx) => locked(async () => {
    const r = await roster();
    findAi(r, body.id).name = cleanName(body.name);
    await saveRoster(r);
    return sessions(ctx.wanted);
  }),
  // 删除：它停下、从名单里拿掉；记忆留在数据库里不抹掉
  // 更新（知远定制版）：只检查并提示新版本，不下载、不换文件。
  // GET 看有没有新版本；GET /hub/update/status 只看本机版本与更新进度（不连 GitHub）；
  // POST /hub/update 一律拒绝——官方包不含智能中枢 / 办公模型等定制，覆盖会让它们消失。
  'GET /hub/update/status': async () => ({ current: updater.currentVersion(ROOT), state: updating, ...updatePolicy() }),
  'GET /hub/update': async () => ({ ...(await updater.check(ROOT).catch((err) => ({ current: updater.currentVersion(ROOT), error: err.message }))), state: updating, ...updatePolicy() }),
  'POST /hub/update/check': async () => ({ ...(await updater.check(ROOT, { force: true })), state: updating, ...updatePolicy() }),
  'POST /hub/update': () => { throw httpError(403, updater.NOTIFY_ONLY_MESSAGE); },
  'POST /hub/delete': (body, ctx) => locked(async () => {
    const r = await roster();
    const ai = findAi(r, body.id);
    if (ai.id === MAIN) throw httpError(400, '最早的那个不能删');
    ai.deleted = Date.now();
    await saveRoster(r);
    await stopMind(ai.id);
    return sessions(ctx.wanted);
  }),
};

// ---------- 网页入口 ----------
// 本机版：只认 localhost / 127.0.0.1，跨站来源一律拒绝
// 云端版（ALTARE=1）：允许公网域名访问，但仍要求 Origin 与 Host 同源，防跨站调用
function allowed(req) {
  const reqHost = String(req.headers.host || '');
  const host = reqHost.replace(/:\d+$/, '');
  const origin = req.headers.origin;
  if (CLOUD) {
    if (!host) return false;
    if (origin) {
      try {
        const u = new URL(origin);
        if (u.host !== reqHost) return false;
      } catch { return false; }
    }
    if (process.env.ALTARE_URL) {
      try {
        const allowedHost = new URL(process.env.ALTARE_URL).host;
        if (host !== allowedHost && host !== 'localhost' && host !== '127.0.0.1' && !host.endsWith('.go.altare.global')) return false;
      } catch { /* ALTARE_URL 无效时按同源规则放行 */ }
    }
  } else {
    if (!['localhost', '127.0.0.1'].includes(host)) return false;
    if (origin && origin !== `http://${req.headers.host}`) return false;
  }
  return req.method === 'GET' || req.method === 'HEAD' || String(req.headers['content-type'] || '').startsWith('application/json');
}
const cookieOf = (req) => (String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${AI_COOKIE}=([\\w]+)`)) || [])[1] || '';
function sendJSON(res, status, value, headers = {}) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(value));
}
function forward(socketPath, req, res) {
  const headers = { ...req.headers, host: 'localhost' };
  for (const k of ['origin', 'referer', 'cookie', 'connection']) delete headers[k];
  const upstream = http.request({ socketPath, path: req.url, method: req.method, headers }, (up) => {
    const out = { ...up.headers };
    delete out.connection; delete out['transfer-encoding'];
    res.writeHead(up.statusCode, out);
    pipeline(up, res, () => {});
  });
  upstream.on('error', (err) => {
    if (res.destroyed) return;
    if (!res.headersSent) sendJSON(res, 502, { error: `它暂时没回应：${err.message}` }); else res.destroy();
  });
  res.on('close', () => { if (!res.writableEnded) upstream.destroy(); });
  req.pipe(upstream);
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && new URL(req.url, 'http://localhost').pathname === '/health') {
      return sendJSON(res, 200, { ok: true, service: 'zhiyuanzhongshu', cloud: CLOUD });
    }
    if (!allowed(req)) return sendJSON(res, 403, { error: '禁止访问' });
    const url = new URL(req.url, 'http://localhost');
    const wanted = cookieOf(req);
    const hub = HUB[`${req.method} ${url.pathname}`];
    if (hub) {
      const ctx = {
        wanted,
        cookie: null,
        setCookie(id) { this.cookie = `${AI_COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${400 * 86400}`; },
      };
      const value = await hub(req.method === 'POST' ? await readJson(req, 100000) : {}, ctx);
      return sendJSON(res, 200, value, ctx.cookie ? { 'set-cookie': ctx.cookie } : {});
    }
    if (url.pathname !== '/' && !url.pathname.startsWith('/api/')) {
      const asset = ASSETS().resolve(url.pathname);
      if (!asset) return sendJSON(res, 404, { error: '这个静态资源版本已失效' });
      return await sendStatic(req, res, PUBLIC, asset);
    }
    const p = await pick(wanted);
    if (p.paused) {
      if (['GET', 'HEAD'].includes(req.method) && url.pathname === '/') { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); return res.end(PAUSED_PAGE); }
      return sendJSON(res, 409, { error: '它暂停着，先在首页点继续' });
    }
    return forward(await ensure(p.id), req, res);
  } catch (err) {
    if (!res.destroyed && !res.headersSent) {
      sendJSON(res, err.status || 500, { error: err.message }, err.status === 413 ? { connection: 'close' } : {});
    }
  }
  return undefined;
});

let activePort = WANT_PORT;
function waitExit(proc, ms = 2000) {
  if (!proc || proc.exitCode !== null) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    proc.once('exit', () => { clearTimeout(t); resolve(); });
  });
}
function stripPortAndNoOpen(argv) {
  const out = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--no-open' || a.startsWith('--port=')) continue;
    if (a === '--port') { i++; continue; }
    out.push(a);
  }
  return out;
}

// ---------- 启停 ----------
async function shutdown() {
  stopping = true;
  console.log('\n正在保存并关闭……');
  await new Promise((resolve) => { server.close(() => resolve()); server.closeAllConnections?.(); });
  await Promise.all([...minds.keys()].map((id) => stopMind(id)));
  const helpers = [];
  if (sight && sight.proc.exitCode === null) { sight.proc.kill('SIGTERM'); helpers.push(waitExit(sight.proc)); }
  if (hearing && hearing.proc.exitCode === null) { hearing.proc.kill('SIGTERM'); helpers.push(waitExit(hearing.proc)); }
  if (helpers.length) await Promise.all(helpers);
  try { if (client) client.close(); } catch { /* 已经关了 */ }
}
async function stopAll(code = 0) {
  if (stopping) return;
  await shutdown();
  setTimeout(() => process.exit(code), 500);
}
// 更新完原地重启：这个进程把它们都存好关掉，再用同一个窗口起一个新的 start.js（读的是新文件），
// 自己只留着等它退出——这样双击 start.bat 打开的窗口、Ctrl+C 都照常能用
async function restart() {
  if (stopping) return;
  await shutdown();
  await new Promise((r) => setTimeout(r, 800)); // 等它们的进程和端口真的放开
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) { process.removeAllListeners(sig); process.on(sig, () => { /* 交给新进程处理 */ }); }
  const keep = stripPortAndNoOpen(args);
  const child = spawn(process.execPath, [path.join(ROOT, 'start.js'), ...keep, '--port', String(activePort), '--no-open'], {
    cwd: ROOT, stdio: 'inherit', env: { ...process.env, GM_RESTART_PORT: String(activePort) },
  });
  child.on('exit', (code) => process.exit(code || 0));
  child.on('error', (err) => { console.error(`重启失败：${err.message}。请关掉窗口重新启动。`); process.exit(1); });
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('SIGHUP', () => stopAll(0)); // Windows：直接关掉命令行窗口

// 桌面版（Electron 外壳，desktop-app/main.js）：它把本进程当子进程拉起，通过 stdin 控制退出。
// 收到 "shutdown" 或管道断开（外壳退出/崩溃）时，和 Ctrl+C 一样先把记忆存好再关掉所有它。
// 普通命令行 / start.bat / 启动知远中枢.bat 不设这个环境变量，不受影响。
if (process.env.GM_CONTROL_STDIN === '1') {
  let control = '';
  process.stdin.resume();
  process.stdin.on('data', (chunk) => {
    control += chunk;
    if (control.includes('shutdown')) stopAll(0);
  });
  process.stdin.on('end', () => stopAll(0));
  process.stdin.on('error', () => stopAll(0));
}

(async () => {
  const { openStore } = require('./src/local-store');
  try { client = openStore(STORE); } catch (err) { fail(`打不开 ${STORE}：${err.message}`); }

  // 本机看图：装过 setup.js 的模型才开（关掉：VISION_LOCAL=0）。所有它共用一个
  const hasVision = fs.existsSync(path.join(ROOT, 'tools', 'vision', 'models', 'ppocr', 'ch_PP-OCRv4_rec_infer.onnx'))
    && fs.existsSync(path.join(ROOT, 'tools', 'embed', 'node_modules', '@huggingface', 'transformers'));
  if (hasVision && process.env.VISION_LOCAL !== '0') {
    const socket = pipeName('sight');
    if (process.platform !== 'win32') try { fs.unlinkSync(socket); } catch { /* 没有旧的 */ }
    const log = fs.openSync(path.join(DATA, 'logs', 'vision.log'), 'a');
    // 看图服务只解码图片，不需要任何密钥
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/(KEY|TOKEN|SECRET|PASSWORD)/i.test(k)));
    const proc = spawn(process.execPath, [path.join(ROOT, 'src', 'sight-service.js')], {
      cwd: ROOT, env: { ...env, VISION_SOCKET: socket, GM_EXIT_WITH_PID: String(process.pid) }, stdio: ['ignore', log, log], windowsHide: true,
    });
    fs.closeSync(log);
    sight = { proc, socket };
  }

  // 本机听写（SenseVoice）：装过 setup.js 的 tools/hear 才开（关掉：HEAR_LOCAL=0），所有它共用一个；没有时页面用浏览器自带的识别
  if (require('./src/hear').hearInstalled(ROOT) && process.env.HEAR_LOCAL !== '0') {
    const socket = pipeName('hear');
    if (process.platform !== 'win32') try { fs.unlinkSync(socket); } catch { /* 没有旧的 */ }
    const log = fs.openSync(path.join(DATA, 'logs', 'hear.log'), 'a');
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/(KEY|TOKEN|SECRET|PASSWORD)/i.test(k)));
    const proc = spawn(process.execPath, [path.join(ROOT, 'src', 'hear-service.js')], {
      cwd: ROOT, env: { ...env, HEAR_SOCKET: socket, GM_EXIT_WITH_PID: String(process.pid) }, stdio: ['ignore', log, log], windowsHide: true,
    });
    fs.closeSync(log);
    hearing = { proc, socket };
  }

  // 它们按真实时间过日子：一开机就把没暂停的都叫起来
  const r = await roster();
  if (!(await client.get(ROSTER.collection, ROSTER.id))) await saveRoster(r);
  const awake = live(r).filter((a) => !a.paused).map((a) => a.id);
  await Promise.allSettled(awake.map((id) => ensure(id)));

  const waitForStartMs = Number(process.env.GM_RESTART_PORT) === WANT_PORT ? 8000 : 0;
  // 云端首次启动：从环境变量初始化模型 API 设置（密钥不写入仓库，只存到运行时 data/）
  if (CLOUD && process.env.LLM_API_KEY) {
    const existing = await client.get('gm_local_state', 'set.config');
    if (!existing || !existing.data || !existing.data.apiKey) {
      const cfg = {
        format: process.env.LLM_FORMAT || 'openai',
        baseUrl: process.env.LLM_BASE_URL || 'https://api.deepseek.com/v1',
        apiKey: process.env.LLM_API_KEY,
        model: process.env.LLM_MODEL || 'deepseek-chat',
        deepModel: process.env.LLM_DEEP_MODEL || '',
      };
      await client.put('gm_local_state', 'set.config', cfg);
      console.log(`✔ 已从环境变量初始化模型配置：${cfg.baseUrl} / ${cfg.model}`);
    }
  }
  const port = await freePort(WANT_PORT, BIND_HOST, { waitForStartMs });
  activePort = port;
  server.listen(port, BIND_HOST, () => {
    const url = `http://localhost:${port}`;
    console.log(`\n✔ 知远中枢已启动：${url}`);
    console.log(`  醒着的：${awake.length} 个它。第一次用请在页面里打开「设置 → API」填你自己的模型。`);
    console.log('  关闭：在这个窗口按 Ctrl+C（会先把记忆存好）。日志在 data/logs/。\n');
    if (OPEN) openBrowser(url);
    // 知远接入自检：启动后安静地查一遍，打印结论；失败/未接入只提示，不阻断启动
    (async () => {
      let cfg = {};
      try {
        const doc = await client.get('gm_local_state', 'set.config');
        if (doc && doc.data && typeof doc.data === 'object' && !Array.isArray(doc.data.$array)) cfg = doc.data;
      } catch { /* 读不到配置就当作未配置 */ }
      try {
        const zy = await checkZhiyuanLink({ config: cfg, port });
        const mark = zy.connected ? '✔' : '!';
        console.log(`  ${mark} 知远接入自检：${zy.summary}`);
        console.log(`     本机模型 ${zy.model.ready ? '已配置' : '未配置'}${zy.model.model ? '（' + zy.model.model + '）' : ''} · 工作台 ${zy.workbench.online ? '在线' : '离线'} · /api/xqs 反代 ${zy.proxy.ok ? '通' : '不通'}`);
        if (!zy.connected) console.log(`     处理：${zy.hint}\n`);
      } catch (err) {
        console.log(`  ! 知远接入自检没能完成：${err.message}`);
      }
    })();
  });
})().catch((err) => { console.error(err); stopAll(1); });
