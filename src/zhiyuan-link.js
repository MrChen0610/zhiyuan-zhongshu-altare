// 知远接入自检：判断本机知远中枢是否真的接进了知远工作台。
// 零依赖（用 Node 内置的 fetch），三态：connected / workbench-offline / not-connected。
//
// 判定三条链路（都可注入，方便测试）：
//   1) 本机模型：config.baseUrl && config.model —— 没有模型，接进来也答不了
//   2) 工作台在线：GET http://127.0.0.1:8099/ 有响应（502/404 也算在线，nginx 活着就行）
//   3) /api/xqs 反代：GET http://127.0.0.1:8099/api/xqs/config 能拿回本机 /api/config
//      （nginx 把 /api/xqs/config 改写成 /api/config 反代到 127.0.0.1:7788；
//        能拿回带 version/ready 的 JSON，证明工作台的对话通道确实指向本机）
//
// 顺带探测第 4 条：官网后台（admin/site-admin.html）是否在线，供「智能中枢 → 官网后台」卡片展示。
//
// 注意：工作台「设置 → AI 智能体」是否选了「知远中枢（本机）」存在浏览器 localStorage，
// 服务端读不到，所以这里只验证链路可达，选择与否由工作台自己显示。
'use strict';

const DEFAULT_WORKBENCH = 'http://127.0.0.1:8099';
const DEFAULT_TIMEOUT_MS = 2500;
const CACHE_MS = 15000; // 前端 15s 刷新，别每次都去 ping
const SITE_ADMIN_PATH = '/admin/site-admin.html'; // 官网后台（独立应用 site-admin.html）

function str(v, n = 200) { return String(v == null ? '' : v).slice(0, n); }

/** 带超时的 GET；返回 { ok, status, ms, error, body }。任何响应（含 4xx/5xx）都算 ok，网络失败才算 !ok */
async function probe(url, { timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch } = {}) {
  const started = Date.now();
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  try {
    const res = await fetchImpl(url, { signal: ac.signal, redirect: 'manual', headers: { accept: 'application/json,text/html,*/*' } });
    const status = Number(res.status) || 0;
    let body = '';
    // 反代拿回来的 /api/config 以后可能带更多字段，留足解析上限（只用于本地判定，不回传页面）
    try { body = str(await res.text(), 65536); } catch { /* 读不到正文不影响判定 */ }
    return { ok: true, status, ms: Date.now() - started, body };
  } catch (err) {
    return { ok: false, status: 0, ms: Date.now() - started, error: str(err && err.message || err, 160) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 做一次自检。
 * @param options.config      本机公开配置（至少有 baseUrl/model/ready；传函数则调用取值）
 * @param options.workbench   工作台根地址，默认 http://127.0.0.1:8099
 * @param options.timeoutMs   单次探测超时
 * @param options.fetchImpl   注入的 fetch（测试用）
 * @param options.port        本机端口（仅写进结果，便于提示）
 */
async function check({ config = {}, workbench = DEFAULT_WORKBENCH, timeoutMs = DEFAULT_TIMEOUT_MS, fetchImpl = fetch, port = 7788 } = {}) {
  const cfg = typeof config === 'function' ? (config() || {}) : (config || {});
  const model = {
    ready: !!(cfg.ready === true || (cfg.baseUrl && cfg.model)),
    model: str(cfg.model, 80),
  };

  const root = String(workbench).replace(/\/+$/, '');
  const [home, api, admin] = await Promise.all([
    probe(`${root}/`, { timeoutMs, fetchImpl }),
    probe(`${root}/api/xqs/config`, { timeoutMs, fetchImpl }),
    probe(`${root}${SITE_ADMIN_PATH}`, { timeoutMs, fetchImpl }),
  ]);
  // 反代拿回来的是本机 /api/config：有 version 字段且 JSON 可解析才算通
  let proxyJson = null;
  if (api.ok) {
    try { const parsed = JSON.parse(api.body); if (parsed && typeof parsed === 'object') proxyJson = parsed; } catch { /* 不是 JSON：多半命中的是工作台页面，不算反代 */ }
  }
  const proxy = {
    ok: !!proxyJson && !!(proxyJson.version || proxyJson.ready === true || proxyJson.baseUrl),
    status: api.status,
    ms: api.ms,
    detail: proxyJson
      ? `本机 /api/config（version ${str(proxyJson.version, 30) || '—'}）`
      : api.ok ? `HTTP ${api.status}（不是本机 /api/config，反代可能没配）` : (api.error || '连不上'),
  };
  const workbenchState = {
    online: home.ok,
    status: home.status,
    ms: home.ms,
    detail: home.ok ? `HTTP ${home.status}` : (home.error || '连不上'),
  };
  // 官网后台：admin/site-admin.html 返回 200 即在线（302 跳登录 / 404 都不算）
  const siteAdminState = {
    online: !!(admin.ok && admin.status === 200),
    status: admin.status,
    ms: admin.ms,
    url: `${root}${SITE_ADMIN_PATH}`,
    home: `${root}/website/index.html`,
    detail: admin.ok ? `HTTP ${admin.status}` : (admin.error || '连不上'),
  };

  const connected = !!(model.ready && workbenchState.online && proxy.ok);
  let status = 'connected';
  if (!model.ready) status = 'model-missing';
  else if (!workbenchState.online) status = 'workbench-offline';
  else if (!proxy.ok) status = 'proxy-missing';

  const hints = {
    'model-missing': '在知远中枢「设置 → API」填好模型与接口地址',
    'workbench-offline': '启动知远工作台（docker compose up -d），或确认 8099 端口',
    'proxy-missing': '确认工作台 nginx 已加载 /api/xqs 反代，指向本机 127.0.0.1:7788',
    connected: '链路正常。工作台「设置 → AI 智能体」选择「知远中枢（本机）」即可对话',
  };

  return {
    status,
    connected,
    at: Date.now(),
    port,
    model,
    workbench: workbenchState,
    proxy,
    siteAdmin: siteAdminState,
    hint: hints[status],
    summary: connected
      ? `已接入知远工作台 · ${model.model || '模型'}`
      : `未完全接入（${status}）：${hints[status]}`,
  };
}

/** 带短缓存的取状态：避免前端每次刷新都真去 ping 一遍 */
function createChecker(options = {}) {
  const cacheMs = Number(options.cacheMs) || CACHE_MS;
  let cache = null;
  return {
    async get(force = false) {
      if (!force && cache && Date.now() - cache.at < cacheMs) return cache.value;
      const value = await check(options);
      cache = { at: Date.now(), value };
      return value;
    },
    clear() { cache = null; },
    _check: check,
  };
}

// createZhiyuanLink 是 createChecker 的别名：调用方拿 { get(force) } 用
const createZhiyuanLink = createChecker;
module.exports = { check, createChecker, createZhiyuanLink, probe, DEFAULT_WORKBENCH, DEFAULT_TIMEOUT_MS, SITE_ADMIN_PATH };
