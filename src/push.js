// 主动消息推送（Push）：把知远中枢「主动说的话」和「回神 / 浮现 / 过程」推到外面。
//
// 支持的通道：webhook（通用 JSON POST）、wecom（企业微信群机器人）、bark（iOS Bark）、
//            telegram（Bot）、serverchan（Server酱）。
// 触发来源（由 server.js 的 broadcast 调用 notify）：
//   speak — speakOut() 主动说出的话（spoke 事件）
//   trace — 回神（return）、翻到/浮现（surface）、回过神等过程（action）
// 开关：全局 enabled / speak / trace，再叠加每个通道自己的 enabled / speak / trace。
// 配置存 data/push.json（令牌明文，和 API Key 一样只存在自己机器上）；最近 100 条投递结果只在内存里。
// 管理接口 /api/push/*：本机直接可用，远程要带中转站管理员令牌（x-relay-admin）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson } = require('./http-io');

const TYPES = new Set(['webhook', 'wecom', 'bark', 'telegram', 'serverchan']);
const TYPE_NAMES = { webhook: 'Webhook', wecom: '企业微信群机器人', bark: 'Bark（iOS）', telegram: 'Telegram', serverchan: 'Server酱' };
const TIMEOUT_MS = 8000;
const KEEP_DELIVERIES = 100;
const MAX_TEXT = 4000;

function clip(s, n) {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}
function normalizeUrl(raw) {
  return String(raw || '').trim();
}
function cleanHeaders(value) {
  const out = {};
  let pairs = [];
  if (typeof value === 'string') {
    pairs = value.split(/\r?\n/).map((line) => {
      const i = line.indexOf(':');
      return i > 0 ? [line.slice(0, i), line.slice(i + 1)] : null;
    }).filter(Boolean);
  } else if (value && typeof value === 'object' && !Array.isArray(value)) {
    pairs = Object.entries(value);
  }
  for (const [k, v] of pairs.slice(0, 20)) {
    const name = String(k || '').trim();
    if (!/^[A-Za-z0-9-]{1,40}$/.test(name)) continue;
    out[name] = String(v == null ? '' : v).trim().slice(0, 300);
  }
  return out;
}
function sendJson(res, status, body) {
  if (res.destroyed) return;
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** 很多平台 HTTP 200 但 body 里带业务错误码，这里按通道判断真正的成败 */
function judge(type, status, bodyText) {
  if (status < 200 || status >= 300) return { ok: false, error: `HTTP ${status}${bodyText ? `：${clip(bodyText, 120)}` : ''}` };
  let j = null;
  try { j = JSON.parse(bodyText); } catch { /* 不是 JSON 就当成功 */ }
  if (!j || typeof j !== 'object') return { ok: true };
  if (type === 'wecom' && j.errcode) return { ok: false, error: `企业微信返回 ${j.errcode}：${clip(j.errmsg || '', 80)}` };
  if (type === 'telegram' && j.ok === false) return { ok: false, error: `Telegram 返回：${clip(j.description || 'ok=false', 100)}` };
  if (type === 'bark' && j.code !== undefined && Number(j.code) !== 200) return { ok: false, error: `Bark 返回 ${j.code}：${clip(j.message || '', 80)}` };
  if (type === 'serverchan' && j.code !== undefined && Number(j.code) !== 0) return { ok: false, error: `Server酱返回 ${j.code}：${clip(j.message || j.info || '', 80)}` };
  return { ok: true };
}

function createPush({ dataDir, fetchImpl = (...args) => fetch(...args), now = () => Date.now(), adminAllowed = () => true } = {}) {
  if (!dataDir) throw new Error('createPush 需要 dataDir');
  fs.mkdirSync(dataDir, { recursive: true });
  const file = path.join(dataDir, 'push.json');

  function emptyCfg() {
    return { version: 1, enabled: true, speak: true, trace: false, channels: [] };
  }
  let cfg = emptyCfg();
  try {
    const loaded = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (loaded && typeof loaded === 'object') {
      cfg = { ...emptyCfg(), ...loaded };
      cfg.channels = Array.isArray(loaded.channels) ? loaded.channels.filter((c) => c && c.id && TYPES.has(c.type)) : [];
      cfg.enabled = loaded.enabled !== false;
      cfg.speak = loaded.speak !== false;
      cfg.trace = !!loaded.trace;
    }
  } catch { /* 首次运行还没有配置文件 */ }
  function save() {
    try {
      const tmp = `${file}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2));
      fs.renameSync(tmp, file);
    } catch (err) { console.error(`[推送] 保存配置失败：${err.message}`); }
  }
  if (!fs.existsSync(file)) save();

  const deliveries = [];

  function hintOf(ch) {
    if (ch.type === 'telegram') return `chat ${ch.chatId || '—'} · …${String(ch.token || '').slice(-4)}`;
    if (ch.type === 'serverchan') return `…${String(ch.token || '').slice(-4)}`;
    let host = '';
    try { host = new URL(ch.url || '').hostname; } catch { host = ''; }
    return `${host || '—'}…${String(ch.url || '').slice(-4)}`;
  }
  function publicChannel(ch) {
    return {
      id: ch.id, name: ch.name, type: ch.type, typeName: TYPE_NAMES[ch.type] || ch.type,
      enabled: ch.enabled !== false, speak: ch.speak !== false, trace: !!ch.trace,
      hint: hintOf(ch), chatId: ch.type === 'telegram' ? ch.chatId : undefined,
      createdAt: ch.createdAt || 0,
    };
  }

  function saveChannel(input) {
    const b = input && typeof input === 'object' ? input : {};
    const type = TYPES.has(b.type) ? b.type : null;
    if (!type) return { error: `不支持的通道类型，可选：${[...TYPES].join(' / ')}` };
    const id = String(b.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
    const existing = id ? cfg.channels.find((c) => c.id === id) || null : null;
    const sameType = existing && existing.type === type;
    const ch = existing ? { ...existing } : { id: `c_${crypto.randomBytes(5).toString('hex')}`, createdAt: now(), enabled: true, speak: true, trace: false };
    ch.name = String(b.name || '').trim().slice(0, 40) || TYPE_NAMES[type];
    ch.type = type;
    ch.enabled = b.enabled !== undefined ? !!b.enabled : (existing ? ch.enabled !== false : true);
    ch.speak = b.speak !== undefined ? !!b.speak : (existing ? ch.speak !== false : true);
    ch.trace = b.trace !== undefined ? !!b.trace : (existing ? !!ch.trace : false);

    if (type === 'telegram') {
      const token = String(b.token || '').trim();
      ch.token = token || (sameType ? existing.token || '' : '');
      ch.chatId = String(b.chatId || (sameType ? existing.chatId || '' : '')).trim().slice(0, 64);
      if (!ch.token) return { error: '请填写 Telegram Bot Token' };
      if (!ch.chatId) return { error: '请填写 Telegram Chat ID' };
      delete ch.url;
      delete ch.headers;
    } else if (type === 'serverchan') {
      const token = String(b.token || '').trim();
      ch.token = token || (sameType ? existing.token || '' : '');
      if (!ch.token) return { error: '请填写 Server酱 SendKey' };
      delete ch.url;
      delete ch.headers;
      delete ch.chatId;
    } else {
      const url = normalizeUrl(b.url) || (sameType ? existing.url || '' : '');
      if (!/^https?:\/\//i.test(url)) return { error: '请填写 http(s):// 开头的地址' };
      try { new URL(url); } catch { return { error: '地址格式不对' }; }
      ch.url = url.slice(0, 1000);
      delete ch.token;
      delete ch.chatId;
      if (type === 'webhook') ch.headers = b.headers !== undefined ? cleanHeaders(b.headers) : (sameType ? existing.headers || {} : {});
      else delete ch.headers;
    }

    if (existing) Object.assign(existing, ch);
    else cfg.channels.push(ch);
    save();
    return { channel: publicChannel(existing || ch) };
  }

  function deleteChannel(id) {
    const i = cfg.channels.findIndex((c) => c.id === String(id || ''));
    if (i < 0) return false;
    cfg.channels.splice(i, 1);
    save();
    return true;
  }

  function buildRequest(ch, msg) {
    const title = String(msg.title || '知远中枢').slice(0, 80);
    const text = String(msg.text || '').slice(0, MAX_TEXT);
    if (ch.type === 'webhook') {
      return {
        url: ch.url,
        headers: { 'content-type': 'application/json', ...(ch.headers || {}) },
        body: JSON.stringify({ source: 'zhiyuanzhongshu', kind: msg.kind, title, text, at: new Date(msg.at).toISOString() }),
      };
    }
    if (ch.type === 'wecom') {
      return { url: ch.url, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ msgtype: 'text', text: { content: `${title}\n${text}`.slice(0, 2000) } }) };
    }
    if (ch.type === 'bark') {
      return { url: String(ch.url || '').replace(/\/+$/, ''), headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title, body: text.slice(0, 1200), group: '知远中枢' }) };
    }
    if (ch.type === 'telegram') {
      return { url: `https://api.telegram.org/bot${ch.token}/sendMessage`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chat_id: ch.chatId, text: `${title}\n${text}`.slice(0, 4000), disable_web_page_preview: true }) };
    }
    if (ch.type === 'serverchan') {
      return { url: `https://sctapi.ftqq.com/${encodeURIComponent(ch.token)}.send`, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: title.slice(0, 32), desp: text }) };
    }
    return null;
  }

  async function deliver(ch, msg) {
    const req = buildRequest(ch, msg);
    const rec = { at: now(), kind: msg.kind, title: clip(msg.title, 80), text: clip(msg.text, 300), channelId: ch.id, channelName: ch.name, type: ch.type, ok: false, status: 0, error: '', ms: 0 };
    if (!req) {
      rec.error = '未知通道类型';
    } else {
      const started = now();
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(new Error('timeout')), TIMEOUT_MS);
      try {
        const resp = await fetchImpl(req.url, { method: 'POST', headers: req.headers, body: req.body, signal: ac.signal });
        rec.status = Number(resp.status) || 0;
        let bodyText = '';
        try { bodyText = await resp.text(); } catch { /* 忽略 */ }
        const verdict = judge(ch.type, rec.status, bodyText);
        rec.ok = verdict.ok;
        rec.error = verdict.ok ? '' : verdict.error;
      } catch (err) {
        rec.error = ac.signal.aborted && ac.signal.reason && ac.signal.reason.message === 'timeout'
          ? `超时（${TIMEOUT_MS / 1000} 秒没有响应）`
          : clip(err && err.message ? err.message : err, 160);
      }
      clearTimeout(timer);
      rec.ms = now() - started;
    }
    deliveries.unshift(rec);
    if (deliveries.length > KEEP_DELIVERIES) deliveries.length = KEEP_DELIVERIES;
    return rec;
  }

  /** 推一条消息。kind: 'speak'（主动说的话）| 'trace'（回神/浮现/过程）| 'test'（测试，不受开关限制，只由调用方直接投递） */
  function notify(kind, title, text, meta = {}) {
    if (!cfg.enabled) return Promise.resolve([]);
    const k = kind === 'speak' ? 'speak' : 'trace';
    if (k === 'speak' && !cfg.speak) return Promise.resolve([]);
    if (k === 'trace' && !cfg.trace) return Promise.resolve([]);
    const msg = { kind: k, title: String(title || '知远中枢').slice(0, 80), text: String(text || '').slice(0, MAX_TEXT), at: now(), ...meta };
    if (!msg.text.trim()) return Promise.resolve([]);
    const chans = cfg.channels.filter((ch) => ch.enabled !== false && (k === 'speak' ? ch.speak !== false : !!ch.trace));
    if (!chans.length) return Promise.resolve([]);
    return Promise.all(chans.map((ch) => deliver(ch, msg)));
  }

  async function handleAdmin(req, res, url) {
    const u = url || new URL(req.url || '/', 'http://localhost');
    if (!u.pathname.startsWith('/api/push/')) return false;
    const sub = u.pathname.slice('/api/push/'.length);
    if (!adminAllowed(req)) return sendJson(res, 403, { error: '需要管理员令牌：请求头 x-relay-admin（见 data/relay.json 的 adminToken 或环境变量 RELAY_ADMIN_TOKEN）' }), true;
    const read = async (limit = 64 * 1024) => {
      try { return await readJson(req, limit); } catch (err) { return { __error: err.message || '请求体不合法' }; }
    };

    if (req.method === 'GET' && sub === 'status') {
      return sendJson(res, 200, {
        ok: true, enabled: cfg.enabled, speak: cfg.speak, trace: cfg.trace,
        channels: cfg.channels.map(publicChannel),
        recent: deliveries.slice(0, 30),
        types: [...TYPES].map((t) => ({ type: t, name: TYPE_NAMES[t] })),
      }), true;
    }
    if (req.method === 'POST' && sub === 'channels/save') {
      const b = await read();
      if (b.__error) return sendJson(res, 400, { error: b.__error }), true;
      const r = saveChannel(b);
      if (r.error) return sendJson(res, 400, { error: r.error }), true;
      return sendJson(res, 200, { channel: r.channel }), true;
    }
    if (req.method === 'POST' && sub === 'channels/delete') {
      const b = await read();
      if (b.__error) return sendJson(res, 400, { error: b.__error }), true;
      return deleteChannel(b.id) ? (sendJson(res, 200, { ok: true }), true) : (sendJson(res, 404, { error: '没有这个通道' }), true);
    }
    if (req.method === 'POST' && sub === 'settings') {
      const b = await read();
      if (b.__error) return sendJson(res, 400, { error: b.__error }), true;
      if (b.enabled !== undefined) cfg.enabled = !!b.enabled;
      if (b.speak !== undefined) cfg.speak = !!b.speak;
      if (b.trace !== undefined) cfg.trace = !!b.trace;
      save();
      return sendJson(res, 200, { enabled: cfg.enabled, speak: cfg.speak, trace: cfg.trace }), true;
    }
    if (req.method === 'POST' && sub === 'test') {
      const b = await read();
      if (b.__error) return sendJson(res, 400, { error: b.__error }), true;
      const id = String(b.id || '').trim();
      const targets = id ? cfg.channels.filter((c) => c.id === id) : cfg.channels.filter((c) => c.enabled !== false);
      if (id && !targets.length) return sendJson(res, 404, { error: '没有这个通道' }), true;
      if (!targets.length) return sendJson(res, 400, { error: '还没有启用的通道，先保存一个' }), true;
      const msg = { kind: 'test', title: '知远中枢 · 推送测试', text: '这是一条来自知远中枢的测试消息。收到说明这条通道通了。', at: now() };
      const results = await Promise.all(targets.map((ch) => deliver(ch, msg)));
      return sendJson(res, 200, { results }), true;
    }
    return sendJson(res, 404, { error: '推送没有这个管理接口' }), true;
  }

  return { notify, deliver, handleAdmin, buildRequest, publicChannels: () => cfg.channels.map(publicChannel), recent: () => deliveries.slice(), status: () => ({ enabled: cfg.enabled, speak: cfg.speak, trace: cfg.trace, channels: cfg.channels.map(publicChannel) }) };
}

module.exports = { createPush, judge, TYPES };
