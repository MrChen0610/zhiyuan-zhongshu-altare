'use strict';

// 知远接入自检：本机模型 / 工作台 8099 / /api/xqs 反代三态 + 缓存
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { check, createChecker, probe } = require('../src/zhiyuan-link');

const MODEL = { baseUrl: 'http://llm.local/v1', model: 'qwen2.5-local', ready: true };

/** 构造一个假 fetch：home = 工作台根，api = /api/xqs/config 的响应，admin = 官网后台（虚穹京）的响应 */
function fakeFetch({ home = { ok: true, status: 200 }, api = null, admin = null } = {}) {
  return async (url) => {
    const u = String(url);
    let res = home;
    if (/\/api\/xqs\/config$/.test(u)) res = api === null ? home : api;
    else if (/\/admin\/site-admin\.html$/.test(u)) res = admin === null ? home : admin;
    if (!res.ok) throw Object.assign(new Error(res.error || 'connect ECONNREFUSED'), { code: 'ECONNREFUSED' });
    return {
      status: res.status || 200,
      text: async () => (res.body !== undefined ? res.body : '<html>workbench</html>'),
    };
  };
}
const apiProxy = (version = '2.3.38') => ({ ok: true, status: 200, body: JSON.stringify({ version, ready: true, model: 'qwen2.5-local' }) });

test('三链路全通 → connected，带模型名/耗时/提示', async () => {
  const zy = await check({ config: MODEL, port: 7788, fetchImpl: fakeFetch({ api: apiProxy() }) });
  assert.equal(zy.status, 'connected');
  assert.equal(zy.connected, true);
  assert.equal(zy.model.ready, true);
  assert.equal(zy.workbench.online, true);
  assert.equal(zy.proxy.ok, true);
  assert.match(zy.summary, /已接入知远工作台/);
  assert.ok(zy.at > 0);
});

test('本机模型未配置 → model-missing，即使工作台与反代都通', async () => {
  const zy = await check({ config: { baseUrl: '', model: '' }, fetchImpl: fakeFetch({ api: apiProxy() }) });
  assert.equal(zy.status, 'model-missing');
  assert.equal(zy.connected, false);
  assert.match(zy.hint, /设置 → API/);
});

test('模型配了但工作台离线 → workbench-offline', async () => {
  const zy = await check({ config: MODEL, fetchImpl: fakeFetch({ home: { ok: false, error: 'ECONNREFUSED' } }) });
  assert.equal(zy.status, 'workbench-offline');
  assert.equal(zy.workbench.online, false);
  assert.match(zy.hint, /8099/);
});

test('工作台在线但 /api/xqs 返回工作台页面（非本机 JSON）→ proxy-missing', async () => {
  const zy = await check({ config: MODEL, fetchImpl: fakeFetch({ home: { ok: true, status: 404 }, api: { ok: true, status: 404, body: '<html>404</html>' } }) });
  assert.equal(zy.status, 'proxy-missing');
  assert.equal(zy.proxy.ok, false);
  assert.match(zy.detail || zy.hint, /反代/);
});

test('config 可传函数；ready=true 即使没有 baseUrl/model 也算配好', async () => {
  const zy = await check({ config: () => ({ ready: true, model: 'x' }), fetchImpl: fakeFetch({ api: apiProxy() }) });
  assert.equal(zy.model.ready, true);
  assert.equal(zy.status, 'connected');
});

test('createChecker 带缓存：force 才重新探测', async () => {
  let calls = 0;
  const fetchImpl = async (url) => {
    calls++;
    if (/\/api\/xqs\/config$/.test(String(url))) return { status: 200, text: async () => JSON.stringify({ version: '2.3.38' }) };
    return { status: 200, text: async () => '<html>' };
  };
  const checker = createChecker({ config: MODEL, fetchImpl, cacheMs: 60000 });
  await checker.get();
  const after1 = calls;
  await checker.get();
  assert.equal(calls, after1, '缓存期内不再探测');
  await checker.get(true);
  assert.equal(calls, after1 + 3, 'force 重新探测三根链路（工作台根 + 反代 + 官网后台）');
});

test('官网后台（虚穹京）单独探测：site-admin.html 200 才在线，且不影响 connected 三态', async () => {
  const on = await check({ config: MODEL, fetchImpl: fakeFetch({ api: apiProxy() }) });
  assert.equal(on.siteAdmin.online, true);
  assert.equal(on.siteAdmin.url, 'http://127.0.0.1:8099/admin/site-admin.html');
  assert.equal(on.siteAdmin.home, 'http://127.0.0.1:8099/website/index.html');
  assert.equal(on.status, 'connected');

  const off = await check({ config: MODEL, fetchImpl: fakeFetch({ api: apiProxy(), admin: { ok: true, status: 404, body: 'not found' } }) });
  assert.equal(off.siteAdmin.online, false);
  assert.equal(off.siteAdmin.status, 404);
  assert.equal(off.status, 'connected', '官网后台离线不改变接入三态');

  const down = await check({ config: MODEL, fetchImpl: fakeFetch({ api: apiProxy(), admin: { ok: false, error: 'ECONNREFUSED' } }) });
  assert.equal(down.siteAdmin.online, false);
  assert.match(down.siteAdmin.detail, /ECONNREFUSED/);
});

test('反代返回的 config 超过 2000 字也能解析：长配置不会被截断误判成没反代', async () => {
  const long = JSON.stringify({ version: '2.3.38', ready: true, notes: 'x'.repeat(5000) });
  const zy = await check({ config: MODEL, fetchImpl: fakeFetch({ api: { ok: true, status: 200, body: long } }) });
  assert.equal(zy.proxy.ok, true);
  assert.equal(zy.status, 'connected');
});

test('probe 超时会返回 ok:false 而不是抛出', async () => {
  const p = await probe('http://127.0.0.1:1/', { timeoutMs: 300, fetchImpl: async () => { throw new Error('boom'); } });
  assert.equal(p.ok, false);
  assert.match(p.error, /boom/);
  assert.ok(p.ms >= 0);
});
