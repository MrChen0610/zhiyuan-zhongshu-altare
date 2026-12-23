// 中转站（Relay）：把知远中枢变成一个 OpenAI 兼容的模型网关。
//
// 对外（/v1/*，带子 Key 才能调用，不要求同源）：
//   GET  /v1/models            可用模型列表（别名 + 各上游声明的模型）
//   POST /v1/chat/completions  转发到上游；流式（SSE）原样透传，非流式原样返回
//
// 路由：别名 → 多上游候选（优先级高者先试）；429/5xx/超时/连不上 自动换下一个，换上游前不会给客户端写任何字节。
// 限额：每把 Key 可限制 可用模型 / 每分钟请求数 / 每日 token / 每日费用（元）/ 有效期；0 = 不限制。
// 账本：按 天 × Key × 模型 记请求数、token、估算费用（元）；内存里保留最近请求日志（不存对话正文）。
// 管理：/api/relay/*（本机直接可用；来自非本机地址要带管理员令牌，首次启动自动生成，也支持 RELAY_ADMIN_TOKEN）。
//
// 配置存 data/relay.json，账本存 data/relay-usage.json，都是明文 JSON，备份 data/ 时一并带走。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson } = require('./http-io');

const KEY_PREFIX = 'zy-';
const RETRY_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 520, 521, 522, 524, 529]);
const RELAY_FORMATS = new Set(['openai', 'deepseek']);
const MAX_BODY = 12e6;
const MAX_LOGS = 300;
const USAGE_KEEP_DAYS = 60;
const DEFAULT_SETTINGS = { defaultRpm: 60, requestTimeoutMs: 120000, prices: {} };
// 参考价（元 / 百万 token），只用于估算，实际以服务商账单为准
const DEFAULT_PRICES = {
  'deepseek-chat': { miss: 2, hit: 0.2, out: 3 },
  'deepseek-reasoner': { miss: 4, hit: 1, out: 16 },
};

const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const round8 = (n) => Math.round((Number(n) || 0) * 1e8) / 1e8;
const hashKey = (k) => crypto.createHash('sha256').update(String(k)).digest('hex');
const normInt = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
};
const normNum = (v, fallback = 0) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? round6(n) : fallback;
};
function normalizeBase(baseUrl) {
  return String(baseUrl || '').trim().replace(/\/+$/, '');
}
function sameBase(a, b) {
  return normalizeBase(a).toLowerCase().replace(/\/v1$/, '') === normalizeBase(b).toLowerCase().replace(/\/v1$/, '');
}
function dayKey(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
function normModels(value) {
  let list;
  if (Array.isArray(value)) list = value.map((x) => String(x || '').trim()).filter(Boolean);
  else if (typeof value === 'string') list = value.split(/[\s,，;；\n]+/).map((x) => x.trim()).filter(Boolean);
  else list = [];
  return [...new Set(list)].slice(0, 200).length ? [...new Set(list)].slice(0, 200) : ['*'];
}
function clip(s, n) {
  const t = String(s || '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
}

/** 粗估 token 数：中日韩字符按 1 字 ≈ 1 token，其它按 4 字符 ≈ 1 token。只在上游没回 usage 时兜底。 */
function estimateTokens(text) {
  const s = String(text || '');
  if (!s) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of s) {
    if (/[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/.test(ch)) cjk++;
    else other++;
  }
  return Math.ceil(cjk + other / 4);
}

/** 把上游返回的 usage 规整成 { prompt, completion, cached }；兼容 OpenAI / DeepSeek 的缓存命中字段。 */
function usageOf(u) {
  if (!u || typeof u !== 'object') return null;
  const prompt = Number(u.prompt_tokens ?? u.input_tokens) || 0;
  const completion = Number(u.completion_tokens ?? u.output_tokens) || 0;
  const cached = Number(
    u.prompt_cache_hit_tokens
    ?? (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens)
    ?? (u.input_tokens_details && u.input_tokens_details.cached_tokens),
  ) || 0;
  if (!prompt && !completion) return null;
  return { prompt, completion, cached: Math.max(0, Math.min(cached, prompt)) };
}

function costOf(model, prompt, cached, completion, prices) {
  const name = String(model || '').toLowerCase();
  const bare = name.replace(/^.*\//, '');
  const p = (prices && (prices[model] || prices[name] || prices[bare])) || DEFAULT_PRICES[bare] || DEFAULT_PRICES[name];
  if (!p) return 0;
  const c = Math.max(0, Math.min(Number(cached) || 0, Number(prompt) || 0));
  const miss = Math.max(0, (Number(prompt) || 0) - c);
  return round8((miss * (Number(p.miss) || 0) + c * (Number(p.hit) || 0) + (Number(completion) || 0) * (Number(p.out) || 0)) / 1e6);
}

function apiError(message, type = 'invalid_request_error', code = '') {
  return { error: { message: String(message || '出错了'), type, code } };
}

function sendJson(res, status, body, extra) {
  if (res.destroyed) return;
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...(extra || {}) });
  res.end(JSON.stringify(body));
}

function upstreamMessage(text) {
  const raw = String(text || '').trim();
  if (!raw) return '';
  try {
    const j = JSON.parse(raw);
    const e = j && j.error;
    if (e && typeof e === 'object') return clip(e.message || e.msg || JSON.stringify(e), 300);
    if (typeof e === 'string') return clip(e, 300);
    if (typeof j.message === 'string') return clip(j.message, 300);
    if (typeof j.msg === 'string') return clip(j.msg, 300);
  } catch { /* 不是 JSON */ }
  return clip(raw, 300);
}

function createRelay({ dataDir, getMainConfig = () => null, fetchImpl = (...args) => fetch(...args), now = () => Date.now(), env = process.env } = {}) {
  if (!dataDir) throw new Error('createRelay 需要 dataDir');
  const file = path.join(dataDir, 'relay.json');
  const usageFile = path.join(dataDir, 'relay-usage.json');
  fs.mkdirSync(dataDir, { recursive: true });

  function emptyCfg() {
    return { version: 1, adminToken: '', keys: [], providers: [], aliases: {}, settings: { ...DEFAULT_SETTINGS } };
  }
  function loadJson(f, fallback) {
    try {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      return j && typeof j === 'object' ? j : fallback;
    } catch { return fallback; }
  }
  function writeJson(f, value) {
    const tmp = `${f}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2));
    fs.renameSync(tmp, f);
  }

  let cfg = loadJson(file, emptyCfg());
  cfg.keys = Array.isArray(cfg.keys) ? cfg.keys.filter((k) => k && k.id && k.hash) : [];
  cfg.providers = Array.isArray(cfg.providers) ? cfg.providers.filter((p) => p && p.id) : [];
  cfg.aliases = cfg.aliases && typeof cfg.aliases === 'object' ? cfg.aliases : {};
  cfg.settings = { ...DEFAULT_SETTINGS, ...(cfg.settings && typeof cfg.settings === 'object' ? cfg.settings : {}) };
  if (!cfg.settings.prices || typeof cfg.settings.prices !== 'object') cfg.settings.prices = {};
  let dirty = !fs.existsSync(file);
  if (!cfg.adminToken) {
    cfg.adminToken = `rat_${crypto.randomBytes(18).toString('base64url')}`;
    dirty = true;
  }
  const saveCfg = () => { try { writeJson(file, cfg); } catch (err) { console.error(`[中转站] 保存配置失败：${err.message}`); } };
  if (dirty) saveCfg();

  const usage = loadJson(usageFile, { days: {} });
  if (!usage.days || typeof usage.days !== 'object') usage.days = {};
  const saveUsage = () => {
    try {
      const keys = Object.keys(usage.days).sort();
      for (const old of keys.slice(0, Math.max(0, keys.length - USAGE_KEEP_DAYS))) delete usage.days[old];
      writeJson(usageFile, usage);
    } catch (err) { console.error(`[中转站] 保存账本失败：${err.message}`); }
  };

  // 运行期状态（不落盘）
  const rpmHits = new Map();
  const logs = [];

  function adminToken() {
    return String(env.RELAY_ADMIN_TOKEN || cfg.adminToken || '');
  }
  function isLocalReq(req) {
    const host = String(req.headers.host || '').replace(/:\d+$/, '').toLowerCase();
    return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
  }
  function adminAllowed(req) {
    if (isLocalReq(req)) return true;
    const want = adminToken();
    if (!want) return false;
    const x = String(req.headers['x-relay-admin'] || '').trim();
    const m = String(req.headers.authorization || '').match(/^Bearer\s+(.+)$/i);
    const got = x || (m ? m[1].trim() : '');
    if (!got || got.length !== want.length) return false;
    try { return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want)); } catch { return false; }
  }

  // ---------- 上游服务商 ----------

  function effectiveProviders() {
    const out = [];
    for (const p of cfg.providers) {
      if (p.enabled === false || !p.baseUrl || !p.apiKey) continue;
      out.push({ id: p.id, name: p.name || p.id, format: RELAY_FORMATS.has(p.format) ? p.format : 'openai', baseUrl: p.baseUrl, apiKey: p.apiKey, models: Array.isArray(p.models) ? p.models : ['*'], priority: Number(p.priority) || 0, timeoutMs: normInt(p.timeoutMs, 0), source: 'config' });
    }
    const m = getMainConfig && getMainConfig();
    if (m && m.baseUrl && m.apiKey && RELAY_FORMATS.has(m.format || 'openai')) {
      const dup = out.some((p) => sameBase(p.baseUrl, m.baseUrl) && p.apiKey === m.apiKey);
      if (!dup) out.push({ id: 'main', name: '知远主模型', format: m.format || 'openai', baseUrl: m.baseUrl, apiKey: m.apiKey, models: [m.model].filter(Boolean), priority: -1, timeoutMs: 0, source: 'main' });
    }
    // 优先级高的先试；同优先级保持配置顺序
    return out.map((p, i) => ({ p, i })).sort((a, b) => (b.p.priority - a.p.priority) || (a.i - b.i)).map((x) => x.p);
  }

  function forwardUrl(p) {
    const base = normalizeBase(p.baseUrl).replace(/\/chat\/completions$/, '');
    return `${base}/chat/completions`;
  }

  /** 把客户端请求的模型名解析成有序的上游候选列表：[{ provider, model }] */
  function resolveTargets(model, depth = 0) {
    const name = String(model || '').trim();
    if (!name) return [];
    if (depth < 3 && Object.prototype.hasOwnProperty.call(cfg.aliases, name)) {
      const a = cfg.aliases[name];
      const list = Array.isArray(a) ? a : (a && Array.isArray(a.targets) ? a.targets : [a]);
      const out = [];
      for (const t of list) for (const r of resolveTargets(t, depth + 1)) out.push(r);
      return out;
    }
    const providers = effectiveProviders();
    const slash = name.indexOf('/');
    if (slash > 0) {
      const pid = name.slice(0, slash);
      const real = name.slice(slash + 1);
      const p = providers.find((x) => x.id === pid || x.name === pid);
      return p && real ? [{ provider: p, model: real }] : [];
    }
    const hits = [];
    for (const p of providers) {
      if (p.models.includes(name) || p.models.includes('*')) hits.push({ provider: p, model: name });
    }
    return hits;
  }

  function modelList() {
    const seen = new Set();
    const out = [];
    const add = (id, owner, by) => {
      if (!id || seen.has(id)) return;
      seen.add(id);
      out.push({ id, object: 'model', created: Math.floor(now() / 1000), owned_by: owner, ...(by ? { relay_by: by } : {}) });
    };
    for (const alias of Object.keys(cfg.aliases)) add(alias, 'zhiyuan-relay');
    for (const p of effectiveProviders()) {
      for (const m of p.models) if (m !== '*') add(m, p.id);
    }
    return out;
  }

  // ---------- Key ----------

  function normalizeKeyInput(input, base) {
    const o = { ...base };
    if (input.name !== undefined) o.name = String(input.name || '').trim().slice(0, 40) || '未命名';
    if (input.allowedModels !== undefined) o.allowedModels = normModels(input.allowedModels);
    if (input.rpm !== undefined) o.rpm = normInt(input.rpm, 0);
    if (input.dailyTokens !== undefined) o.dailyTokens = normInt(input.dailyTokens, 0);
    if (input.dailyCost !== undefined) o.dailyCost = normNum(input.dailyCost, 0);
    if (input.expiresAt !== undefined) o.expiresAt = normInt(input.expiresAt, 0);
    if (input.disabled !== undefined) o.disabled = !!input.disabled;
    return o;
  }
  function publicKey(rec) {
    return {
      id: rec.id, name: rec.name, prefix: rec.prefix, last4: rec.last4, masked: `${rec.prefix}…${rec.last4}`,
      allowedModels: rec.allowedModels, rpm: rec.rpm || 0, dailyTokens: rec.dailyTokens || 0, dailyCost: rec.dailyCost || 0,
      expiresAt: rec.expiresAt || 0, disabled: !!rec.disabled, createdAt: rec.createdAt || 0,
      today: dayOfKey(rec.id),
    };
  }
  function createKey(input = {}) {
    if (!input || typeof input !== 'object') input = {};
    const raw = `${KEY_PREFIX}${crypto.randomBytes(24).toString('base64url')}`;
    const rec = normalizeKeyInput(input, {
      id: `k_${crypto.randomBytes(6).toString('hex')}`,
      name: '未命名', hash: hashKey(raw), prefix: raw.slice(0, 6), last4: raw.slice(-4),
      allowedModels: ['*'], rpm: 0, dailyTokens: 0, dailyCost: 0, expiresAt: 0, disabled: false, createdAt: now(),
    });
    cfg.keys.push(rec);
    saveCfg();
    return { key: raw, record: publicKey(rec) };
  }
  function findKey(id) {
    return cfg.keys.find((k) => k.id === id) || null;
  }
  function updateKey(id, input = {}) {
    const rec = findKey(id);
    if (!rec) return null;
    Object.assign(rec, normalizeKeyInput(input || {}, rec));
    saveCfg();
    return publicKey(rec);
  }
  function revokeKey(id) {
    const rec = findKey(id);
    if (!rec) return false;
    rec.disabled = true;
    saveCfg();
    return true;
  }
  function deleteKey(id) {
    const i = cfg.keys.findIndex((k) => k.id === id);
    if (i < 0) return false;
    cfg.keys.splice(i, 1);
    rpmHits.delete(id);
    saveCfg();
    return true;
  }
  function bearerOf(req) {
    const h = String(req.headers.authorization || '');
    const m = h.match(/^Bearer\s+(.+)$/i);
    return (m ? m[1] : (req.headers['x-api-key'] || req.headers['x-relay-key'] || '')).toString().trim();
  }
  /** 校验子 Key；查不到 / 已停用 / 已过期都返回 null */
  function authenticateToken(token) {
    const t = String(token || '').trim();
    if (!t.startsWith(KEY_PREFIX) || t.length > 200) return null;
    const h = hashKey(t);
    const rec = cfg.keys.find((k) => k.hash === h);
    if (!rec || rec.disabled) return null;
    if (rec.expiresAt && now() > rec.expiresAt) return null;
    return rec;
  }

  function keyAllows(rec, requested, targets) {
    const list = Array.isArray(rec.allowedModels) && rec.allowedModels.length ? rec.allowedModels : ['*'];
    if (list.includes('*')) return true;
    return list.some((p) => {
      if (p === requested) return true;
      if (p.endsWith('/*') && requested.startsWith(p.slice(0, -1))) return true;
      return targets.some((t) => t.model === p || t.provider.id === p || `${t.provider.id}/${t.model}` === p);
    });
  }

  // ---------- 限额 ----------

  function rpmLimitOf(rec) {
    return Number(rec.rpm) > 0 ? Number(rec.rpm) : Math.max(0, Number(cfg.settings.defaultRpm) || 0);
  }
  function checkRpm(rec) {
    const limit = rpmLimitOf(rec);
    if (!limit) return { ok: true };
    const t = now();
    const arr = (rpmHits.get(rec.id) || []).filter((x) => t - x < 60000);
    if (arr.length >= limit) {
      rpmHits.set(rec.id, arr);
      return { ok: false, retryAfter: Math.max(1, Math.ceil((60000 - (t - arr[0])) / 1000)) };
    }
    arr.push(t);
    rpmHits.set(rec.id, arr);
    return { ok: true };
  }
  function dayOfKey(keyId) {
    const d = usage.days[dayKey(now())];
    return (d && d.byKey && d.byKey[keyId]) || { req: 0, err: 0, prompt: 0, completion: 0, cached: 0, cost: 0 };
  }
  function checkDaily(rec) {
    const used = dayOfKey(rec.id);
    const tokens = (Number(used.prompt) || 0) + (Number(used.completion) || 0);
    if (Number(rec.dailyTokens) > 0 && tokens >= Number(rec.dailyTokens)) {
      return { ok: false, message: `这把 Key 今天的 token 额度已用完（${used.prompt + used.completion}/${rec.dailyTokens}），明天 0 点重置` };
    }
    if (Number(rec.dailyCost) > 0 && Number(used.cost) >= Number(rec.dailyCost)) {
      return { ok: false, message: `这把 Key 今天的费用额度已用完（￥${round6(used.cost)}/￥${rec.dailyCost}），明天 0 点重置` };
    }
    return { ok: true };
  }

  function addUsage(keyId, model, delta) {
    const day = dayKey(now());
    const d = usage.days[day] || (usage.days[day] = { req: 0, err: 0, prompt: 0, completion: 0, cached: 0, cost: 0, byKey: {}, byModel: {} });
    if (!d.byKey || typeof d.byKey !== 'object') d.byKey = {};
    if (!d.byModel || typeof d.byModel !== 'object') d.byModel = {};
    const blank = () => ({ req: 0, err: 0, prompt: 0, completion: 0, cached: 0, cost: 0 });
    const slots = [d, d.byKey[keyId] || (d.byKey[keyId] = blank()), d.byModel[model] || (d.byModel[model] = blank())];
    for (const s of slots) {
      s.req = (Number(s.req) || 0) + 1;
      if (delta.err) s.err = (Number(s.err) || 0) + 1;
      s.prompt = (Number(s.prompt) || 0) + (Number(delta.prompt) || 0);
      s.completion = (Number(s.completion) || 0) + (Number(delta.completion) || 0);
      s.cached = (Number(s.cached) || 0) + (Number(delta.cached) || 0);
      s.cost = round8((Number(s.cost) || 0) + (Number(delta.cost) || 0));
    }
    saveUsage();
  }

  function addLog(entry) {
    logs.unshift(entry);
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
  }

  // ---------- /v1 对外接口 ----------

  function cors(res) {
    res.setHeader('access-control-allow-origin', '*');
    res.setHeader('access-control-allow-headers', 'authorization, content-type, x-api-key, x-relay-key');
    res.setHeader('access-control-allow-methods', 'GET, POST, OPTIONS');
    res.setHeader('access-control-expose-headers', 'x-relay-upstream, retry-after');
  }

  function timeoutOf(p) {
    return Math.max(5000, Number(p.timeoutMs) || Number(cfg.settings.requestTimeoutMs) || DEFAULT_SETTINGS.requestTimeoutMs);
  }

  function promptEstimateOf(body) {
    let n = estimateTokens(JSON.stringify(body.messages || [])) + 8;
    if (body.tools) n += estimateTokens(JSON.stringify(body.tools));
    return n;
  }

  async function handleChat(req, res) {
    const started = now();
    const key = authenticateToken(bearerOf(req));
    if (!key) {
      return sendJson(res, 401, apiError('API Key 无效、已停用或已过期。请使用中转站签发的 zy- 开头的 Key', 'invalid_request_error', 'invalid_api_key'), { 'www-authenticate': 'Bearer' });
    }
    let body;
    try { body = await readJson(req, MAX_BODY); } catch (err) {
      return sendJson(res, err.status || 400, apiError(err.message || '请求体读不出来', 'invalid_request_error', 'invalid_body'));
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return sendJson(res, 400, apiError('请求体必须是 JSON 对象', 'invalid_request_error', 'invalid_body'));
    if (!Array.isArray(body.messages) || !body.messages.length) return sendJson(res, 400, apiError('缺少 messages', 'invalid_request_error', 'invalid_request'));
    const requested = String(body.model || '').trim();
    if (!requested) return sendJson(res, 400, apiError('缺少 model', 'invalid_request_error', 'invalid_request'));

    const targets = resolveTargets(requested);
    if (!targets.length) return sendJson(res, 404, apiError(`没有可用的模型：${requested}（检查中转站是否配置了对应的服务商或别名）`, 'invalid_request_error', 'model_not_found'));
    if (!keyAllows(key, requested, targets)) return sendJson(res, 403, apiError(`这把 Key 不能用模型：${requested}`, 'invalid_request_error', 'model_not_allowed'));

    const daily = checkDaily(key);
    if (!daily.ok) return sendJson(res, 429, apiError(daily.message, 'insufficient_quota', 'daily_limit_exceeded'));
    const rpm = checkRpm(key);
    if (!rpm.ok) {
      res.setHeader('retry-after', String(rpm.retryAfter));
      return sendJson(res, 429, apiError(`请求太频繁：每分钟最多 ${rpmLimitOf(key)} 次，${rpm.retryAfter} 秒后再试`, 'rate_limit_error', 'rate_limit_exceeded'));
    }

    const stream = body.stream === true;
    const promptEst = promptEstimateOf(body);
    let lastErr = null;

    for (let i = 0; i < targets.length; i++) {
      const { provider, model } = targets[i];
      const payload = { ...body, model };
      const ac = new AbortController();
      let clientGone = false;
      const onClose = () => { if (!res.writableEnded) { clientGone = true; ac.abort(new Error('client closed')); } };
      res.on('close', onClose);
      const timer = setTimeout(() => ac.abort(new Error('upstream timeout')), timeoutOf(provider));
      let resp;
      try {
        resp = await fetchImpl(forwardUrl(provider), {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${provider.apiKey}` },
          body: JSON.stringify(payload),
          signal: ac.signal,
        });
      } catch (err) {
        clearTimeout(timer);
        res.off('close', onClose);
        if (clientGone) return undefined;
        const timedOut = ac.signal.aborted;
        lastErr = { status: 0, message: timedOut ? '上游响应超时' : `连接上游失败：${clip(err && err.message ? err.message : err, 160)}` };
        if (i < targets.length - 1) continue;
        break;
      }
      clearTimeout(timer);

      if (!resp.ok) {
        res.off('close', onClose);
        let text = '';
        try { text = await resp.text(); } catch { /* 忽略 */ }
        const detail = upstreamMessage(text) || `HTTP ${resp.status}`;
        lastErr = { status: resp.status, message: detail };
        if (RETRY_STATUS.has(resp.status) && i < targets.length - 1) continue;
        const ms = now() - started;
        addUsage(key.id, requested, { err: 1 });
        addLog({ at: started, keyId: key.id, keyName: key.name, model: requested, upstream: `${provider.id}/${model}`, status: resp.status, ok: false, ms, stream, error: clip(detail, 200), failover: i });
        const mapped = RETRY_STATUS.has(resp.status) ? (resp.status === 429 ? 429 : 502) : ((resp.status === 401 || resp.status === 403) ? 502 : resp.status);
        const msg = (resp.status === 401 || resp.status === 403)
          ? `上游「${provider.name}」拒绝了中转站的 API Key（${detail}）`
          : `上游「${provider.name}」返回 ${resp.status}：${detail}`;
        return sendJson(res, mapped, apiError(msg, 'upstream_error', `upstream_http_${resp.status}`), resp.status === 429 && resp.headers.get('retry-after') ? { 'retry-after': resp.headers.get('retry-after') } : undefined);
      }

      const ms0 = now() - started;
      if (stream) return pipeStream({ req, res, resp, provider, model, requested, key, started, ac, onClose, promptEst, attempt: i });
      // 非流式：整段读完再回
      let text = '';
      try { text = await resp.text(); } catch (err) {
        res.off('close', onClose);
        lastErr = { status: 502, message: `读取上游回复失败：${clip(err.message || err, 120)}` };
        if (i < targets.length - 1) continue;
        break;
      }
      res.off('close', onClose);
      let json = null;
      try { json = JSON.parse(text); } catch { /* 原样转发 */ }
      const u = json ? usageOf(json.usage) : null;
      const prompt = u ? u.prompt : promptEst;
      const completion = u ? u.completion : estimateTokens(json ? JSON.stringify((json.choices && json.choices[0] && json.choices[0].message && json.choices[0].message.content) || '') : text);
      const cached = u ? u.cached : 0;
      const cost = costOf(model, prompt, cached, completion, cfg.settings.prices);
      addUsage(key.id, requested, { prompt, completion, cached, cost });
      addLog({ at: started, keyId: key.id, keyName: key.name, model: requested, upstream: `${provider.id}/${model}`, status: resp.status, ok: true, ms: ms0, stream: false, promptTokens: prompt, completionTokens: completion, cachedTokens: cached, cost, failover: i, estimated: !u });
      res.writeHead(200, { 'content-type': resp.headers.get('content-type') || 'application/json; charset=utf-8', 'x-relay-upstream': `${provider.id}/${model}`, 'x-relay-failover': String(i) });
      return res.end(text);
    }

    const ms = now() - started;
    addUsage(key.id, requested, { err: 1 });
    addLog({ at: started, keyId: key.id, keyName: key.name, model: requested, upstream: '', status: lastErr ? lastErr.status || 502 : 502, ok: false, ms, stream, error: clip(lastErr ? lastErr.message : '没有可用上游', 200), failover: targets.length });
    return sendJson(res, 502, apiError(`所有上游都失败了：${lastErr ? lastErr.message : '没有可用上游'}`, 'upstream_error', 'upstream_failed'));
  }

  function pipeStream({ req, res, resp, provider, model, requested, key, started, ac, onClose, promptEst, attempt }) {
    return new Promise((resolve) => {
      let finished = false;
      const done = () => { if (finished) return; finished = true; res.off('close', onClose); resolve(undefined); };
      res.writeHead(200, {
        'content-type': 'text/event-stream; charset=utf-8',
        'cache-control': 'no-cache, no-transform',
        'connection': 'keep-alive',
        'x-accel-buffering': 'no',
        'x-relay-upstream': `${provider.id}/${model}`,
        'x-relay-failover': String(attempt),
      });
      const decoder = new TextDecoder();
      let sseBuf = '';
      let outText = '';
      let streamUsage = null;
      const feed = (chunkText) => {
        sseBuf += chunkText;
        let idx;
        while ((idx = sseBuf.indexOf('\n')) >= 0) {
          const line = sseBuf.slice(0, idx).trim();
          sseBuf = sseBuf.slice(idx + 1);
          if (!line.startsWith('data:')) continue;
          const data = line.slice(5).trim();
          if (!data || data === '[DONE]') continue;
          try {
            const j = JSON.parse(data);
            const u = j && j.usage ? usageOf(j.usage) : null;
            if (u) streamUsage = u;
            const c = j && Array.isArray(j.choices) ? j.choices[0] : null;
            if (c && c.delta) {
              if (typeof c.delta.content === 'string') outText += c.delta.content;
              if (typeof c.delta.reasoning_content === 'string') outText += c.delta.reasoning_content;
            }
          } catch { /* 非 JSON 的 data 行忽略 */ }
        }
      };
      (async () => {
        try {
          const reader = resp.body && typeof resp.body.getReader === 'function' ? resp.body.getReader() : null;
          if (reader) {
            for (;;) {
              const { value, done: end } = await reader.read();
              if (end) break;
              if (!value || !value.length) continue;
              if (!res.writableEnded && !res.destroyed) res.write(Buffer.from(value));
              feed(decoder.decode(value, { stream: true }));
            }
          } else if (resp.body) {
            for await (const chunk of resp.body) {
              const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
              if (!res.writableEnded && !res.destroyed) res.write(buf);
              feed(decoder.decode(buf, { stream: true }));
            }
          }
          feed(decoder.decode());
        } catch (err) {
          // 客户端断开或上游中途断流：已经发出的部分收不回来，只能收尾记账
          streamUsage = streamUsage || null;
          if (!res.writableEnded && !res.destroyed) { try { res.end(); } catch { /* 忽略 */ } }
        }
        const ms = now() - started;
        const prompt = streamUsage ? streamUsage.prompt : promptEst;
        const completion = streamUsage ? streamUsage.completion : estimateTokens(outText);
        const cached = streamUsage ? streamUsage.cached : 0;
        const cost = costOf(model, prompt, cached, completion, cfg.settings.prices);
        addUsage(key.id, requested, { prompt, completion, cached, cost });
        addLog({ at: started, keyId: key.id, keyName: key.name, model: requested, upstream: `${provider.id}/${model}`, status: 200, ok: true, ms, stream: true, promptTokens: prompt, completionTokens: completion, cachedTokens: cached, cost, failover: attempt, estimated: !streamUsage });
        if (!finished) {
          try { if (!res.writableEnded) res.end(); } catch { /* 忽略 */ }
          done();
        } else {
          try { if (!res.writableEnded) res.end(); } catch { /* 忽略 */ }
        }
      })();
      // 客户端断开时，尽快掐断上游；上面的读取循环会以异常收尾并记账
      req.on('aborted', () => { try { ac.abort(new Error('client aborted')); } catch { /* 忽略 */ } });
    });
  }

  async function handle(req, res) {
    try {
      cors(res);
      const u = new URL(req.url || '/', 'http://localhost');
      const p = u.pathname;
      if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      if (p === '/v1/models' && req.method === 'GET') {
        const key = authenticateToken(bearerOf(req));
        if (!key) return sendJson(res, 401, apiError('API Key 无效、已停用或已过期', 'invalid_request_error', 'invalid_api_key'), { 'www-authenticate': 'Bearer' });
        const data = modelList().filter((m) => {
          const targets = resolveTargets(m.id);
          return keyAllows(key, m.id, targets);
        });
        return sendJson(res, 200, { object: 'list', data });
      }
      if (p === '/v1/chat/completions' && req.method === 'POST') return await handleChat(req, res);
      if (p === '/v1/messages' && req.method === 'POST') return sendJson(res, 501, apiError('中转站目前只开放 OpenAI 兼容接口（/v1/chat/completions）', 'invalid_request_error', 'unsupported_endpoint'));
      return sendJson(res, 404, apiError(`中转站没有这个接口：${req.method} ${p}`, 'invalid_request_error', 'not_found'));
    } catch (err) {
      try { sendJson(res, 500, apiError(`中转站内部错误：${clip(err && err.message ? err.message : err, 200)}`, 'server_error', 'relay_internal_error')); } catch { /* 忽略 */ }
    }
  }

  // ---------- 管理接口 /api/relay/* ----------

  function statusPayload() {
    const m = getMainConfig && getMainConfig();
    const providers = [];
    for (const p of cfg.providers) {
      providers.push({ id: p.id, name: p.name || p.id, source: 'config', format: p.format || 'openai', baseUrl: p.baseUrl, models: p.models || ['*'], priority: Number(p.priority) || 0, enabled: p.enabled !== false, hasKey: !!p.apiKey, keyHint: p.apiKey ? `…${String(p.apiKey).slice(-4)}` : '', timeoutMs: normInt(p.timeoutMs, 0) });
    }
    if (m && m.baseUrl && m.apiKey) {
      providers.push({ id: 'main', name: '知远主模型', source: 'main', format: m.format || 'openai', baseUrl: m.baseUrl, models: [m.model].filter(Boolean), priority: -1, enabled: true, hasKey: true, keyHint: `…${String(m.apiKey).slice(-4)}`, forwardable: RELAY_FORMATS.has(m.format || 'openai') });
    }
    const d = usage.days[dayKey(now())] || { req: 0, err: 0, prompt: 0, completion: 0, cached: 0, cost: 0 };
    return {
      ok: true,
      providers,
      aliases: cfg.aliases,
      settings: { defaultRpm: cfg.settings.defaultRpm, requestTimeoutMs: cfg.settings.requestTimeoutMs, prices: cfg.settings.prices },
      keyCount: cfg.keys.length,
      today: { day: dayKey(now()), req: d.req || 0, err: d.err || 0, promptTokens: d.prompt || 0, completionTokens: d.completion || 0, cachedTokens: d.cached || 0, cost: d.cost || 0 },
    };
  }

  async function handleAdmin(req, res, url) {
    const u = url || new URL(req.url || '/', 'http://localhost');
    if (!u.pathname.startsWith('/api/relay/')) return false;
    const sub = u.pathname.slice('/api/relay/'.length);
    const send = (status, body) => { sendJson(res, status, body, { 'cache-control': 'no-store' }); return true; };
    if (!adminAllowed(req)) return send(403, { error: '需要管理员令牌：请求头 x-relay-admin（或 Authorization: Bearer <令牌>）。令牌在 data/relay.json 的 adminToken，或用环境变量 RELAY_ADMIN_TOKEN 指定' });
    const read = async (limit = 128 * 1024) => {
      try { return await readJson(req, limit); } catch (err) { return { __error: err.message || '请求体不合法' }; }
    };

    if (req.method === 'GET' && sub === 'status') return send(200, statusPayload());
    if (req.method === 'GET' && sub === 'keys') return send(200, { keys: cfg.keys.map(publicKey) });
    if (req.method === 'POST' && sub === 'keys') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      return send(200, createKey(b));
    }
    if (req.method === 'POST' && sub === 'keys/update') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      const r = updateKey(String(b.id || ''), b);
      return r ? send(200, { record: r }) : send(404, { error: '没有这把 Key' });
    }
    if (req.method === 'POST' && sub === 'keys/revoke') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      return revokeKey(String(b.id || '')) ? send(200, { ok: true }) : send(404, { error: '没有这把 Key' });
    }
    if (req.method === 'POST' && sub === 'keys/delete') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      return deleteKey(String(b.id || '')) ? send(200, { ok: true }) : send(404, { error: '没有这把 Key' });
    }
    if (req.method === 'POST' && sub === 'providers/save') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      const name = String(b.name || '').trim().slice(0, 40) || '未命名服务商';
      const baseUrl = normalizeBase(b.baseUrl);
      if (!/^https?:\/\//i.test(baseUrl)) return send(400, { error: 'Base URL 要以 http:// 或 https:// 开头' });
      try { new URL(baseUrl); } catch { return send(400, { error: 'Base URL 格式不对' }); }
      let id = String(b.id || '').trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
      let existing = id ? cfg.providers.find((p) => p.id === id) : null;
      let apiKey = String(b.apiKey || '').trim().slice(0, 400);
      if (existing) {
        if (!apiKey) apiKey = existing.apiKey || '';
        Object.assign(existing, {
          name, format: RELAY_FORMATS.has(b.format) ? b.format : 'openai', baseUrl, apiKey,
          models: normModels(b.models), priority: Number.isFinite(Number(b.priority)) ? Number(b.priority) : 100,
          enabled: b.enabled !== false, timeoutMs: normInt(b.timeoutMs, 0),
        });
        saveCfg();
        return send(200, { provider: statusPayload().providers.find((p) => p.id === existing.id) });
      }
      if (!apiKey) return send(400, { error: '请填写 API Key' });
      if (!id) id = `p_${crypto.randomBytes(4).toString('hex')}`;
      if (cfg.providers.some((p) => p.id === id)) return send(409, { error: '服务商 id 重复' });
      const rec = {
        id, name, format: RELAY_FORMATS.has(b.format) ? b.format : 'openai', baseUrl, apiKey,
        models: normModels(b.models), priority: Number.isFinite(Number(b.priority)) ? Number(b.priority) : 100,
        enabled: b.enabled !== false, timeoutMs: normInt(b.timeoutMs, 0), createdAt: now(),
      };
      cfg.providers.push(rec);
      saveCfg();
      return send(200, { provider: statusPayload().providers.find((p) => p.id === rec.id) });
    }
    if (req.method === 'POST' && sub === 'providers/delete') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      const i = cfg.providers.findIndex((p) => p.id === String(b.id || ''));
      if (i < 0) return send(404, { error: '没有这个服务商' });
      cfg.providers.splice(i, 1);
      saveCfg();
      return send(200, { ok: true });
    }
    if (req.method === 'POST' && sub === 'aliases/save') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      const name = String(b.name || '').trim().slice(0, 40);
      if (!name || /[\s/]/.test(name)) return send(400, { error: '别名不能为空，也不能带空格或斜杠' });
      const rawTargets = Array.isArray(b.targets) ? b.targets : String(b.targets || '').split(/[\s,，;；\n]+/);
      const targetList = rawTargets.map((x) => String(x || '').trim()).filter(Boolean);
      if (!targetList.length) return send(400, { error: '请至少填一个目标模型或 服务商/模型' });
      cfg.aliases[name] = [...new Set(targetList)].slice(0, 20);
      saveCfg();
      return send(200, { aliases: cfg.aliases });
    }
    if (req.method === 'POST' && sub === 'aliases/delete') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      const name = String(b.name || '').trim();
      if (!Object.prototype.hasOwnProperty.call(cfg.aliases, name)) return send(404, { error: '没有这个别名' });
      delete cfg.aliases[name];
      saveCfg();
      return send(200, { aliases: cfg.aliases });
    }
    if (req.method === 'POST' && sub === 'settings') {
      const b = await read();
      if (b.__error) return send(400, { error: b.__error });
      if (b.defaultRpm !== undefined) cfg.settings.defaultRpm = normInt(b.defaultRpm, DEFAULT_SETTINGS.defaultRpm);
      if (b.requestTimeoutMs !== undefined) cfg.settings.requestTimeoutMs = Math.min(600000, Math.max(5000, normInt(b.requestTimeoutMs, DEFAULT_SETTINGS.requestTimeoutMs)));
      if (b.prices && typeof b.prices === 'object' && !Array.isArray(b.prices)) {
        const clean = {};
        for (const [k, v] of Object.entries(b.prices)) {
          if (!k || !v || typeof v !== 'object') continue;
          clean[String(k).slice(0, 80)] = { miss: normNum(v.miss, 0), hit: normNum(v.hit, 0), out: normNum(v.out, 0) };
        }
        cfg.settings.prices = clean;
      }
      saveCfg();
      return send(200, { settings: cfg.settings });
    }
    if (req.method === 'GET' && sub === 'usage') {
      const days = Math.min(60, Math.max(1, normInt(u.searchParams.get('days'), 7)));
      const cutoff = dayKey(now() - (days - 1) * 86400000);
      const list = Object.keys(usage.days).filter((d) => d >= cutoff).sort().map((day) => ({ day, ...usage.days[day] }));
      return send(200, { today: dayKey(now()), days: list });
    }
    if (req.method === 'GET' && sub === 'logs') {
      const limit = Math.min(MAX_LOGS, Math.max(1, normInt(u.searchParams.get('limit'), 100)));
      return send(200, { logs: logs.slice(0, limit) });
    }
    return send(404, { error: '中转站没有这个管理接口' });
  }

  return {
    handle, handleAdmin,
    adminToken, isLocalReq, adminAllowed,
    // 以下主要给测试与脚本用
    createKey, updateKey, revokeKey, deleteKey, authenticateToken, listKeys: () => cfg.keys.map(publicKey),
    resolveTargets, modelList, effectiveProviders, statusPayload, logs: () => logs.slice(),
    setConfigSync: () => saveCfg(),
    _files: { file, usageFile },
  };
}

module.exports = { createRelay, estimateTokens, usageOf, costOf, normalizeBase, DEFAULT_PRICES, KEY_PREFIX };
