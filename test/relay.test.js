'use strict';

// 中转站（src/relay.js）：Key 生命周期、模型解析、/v1 转发（非流式 / 流式）、失败降级、限额、管理接口
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRelay, estimateTokens, usageOf, costOf } = require('../src/relay');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

// 假上游：/fail/* 一律 500；/ok/* 按 model 返回 JSON 或 SSE
function mockUpstream() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      if (req.url.startsWith('/fail/')) {
        res.writeHead(500, { 'content-type': 'application/json' });
        return res.end(JSON.stringify({ error: { message: '上游炸了' } }));
      }
      let body = {};
      try { body = JSON.parse(raw); } catch { /* 忽略 */ }
      if (body.model === 'stream-model') {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '你' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: '好' } }] })}\n\n`);
        res.write(`data: ${JSON.stringify({ choices: [], usage: { prompt_tokens: 8, completion_tokens: 4, prompt_tokens_details: { cached_tokens: 0 } } })}\n\n`);
        res.write('data: [DONE]\n\n');
        return res.end();
      }
      const usage = body.model === 'shared-model'
        ? { prompt_tokens: 100, completion_tokens: 10 }
        : { prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } };
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ id: 'cmpl-1', choices: [{ message: { role: 'assistant', content: `回声:${body.model}` } }], usage }));
    });
  });
  return listen(server).then((base) => ({ server, base }));
}

async function setup() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-test-'));
  const mock = await mockUpstream();
  const relay = createRelay({
    dataDir: tmp,
    getMainConfig: () => ({ format: 'openai', baseUrl: `${mock.base}/ok`, apiKey: 'sk-main', model: 'main-model' }),
  });
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/v1')) return relay.handle(req, res);
    if (req.url.startsWith('/api/relay/')) return relay.handleAdmin(req, res, new URL(req.url, 'http://localhost'));
    res.writeHead(404); res.end();
  });
  const base = await listen(server);
  // 通过管理接口加两个服务商：坏上游优先（100），好上游兜底（50）
  await post(`${base}/api/relay/providers/save`, { id: 'bad', name: '坏上游', baseUrl: `${mock.base}/fail`, apiKey: 'k-bad', models: ['shared-model'], priority: 100 });
  await post(`${base}/api/relay/providers/save`, { id: 'ok', name: '好上游', baseUrl: `${mock.base}/ok`, apiKey: 'k-ok', models: ['deepseek-chat', 'stream-model', 'shared-model'], priority: 50 });
  const close = () => new Promise((resolve) => { server.close(resolve); mock.server.close(() => resolve()); });
  return { relay, base, close, tmp };
}

async function post(url, body, headers = {}) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch { /* 忽略 */ }
  return { status: r.status, headers: r.headers, json };
}

test('中转站：token 粗估、usage 解析与费用计算', () => {
  assert.equal(estimateTokens(''), 0);
  assert.equal(estimateTokens('你好世界'), 4);
  assert.ok(estimateTokens('hello world hello world') >= 4);

  assert.deepEqual(usageOf({ prompt_tokens: 10, completion_tokens: 5, prompt_tokens_details: { cached_tokens: 2 } }), { prompt: 10, completion: 5, cached: 2 });
  assert.deepEqual(usageOf({ prompt_tokens: 9, completion_tokens: 3, prompt_cache_hit_tokens: 4 }), { prompt: 9, completion: 3, cached: 4 });
  assert.equal(usageOf({}), null);
  assert.equal(usageOf(null), null);

  // deepseek-chat：命中 0.2，未命中 2，输出 3（元 / 百万 token）
  assert.equal(costOf('deepseek-chat', 10, 2, 5), Math.round(((8 * 2 + 2 * 0.2 + 5 * 3) / 1e6) * 1e8) / 1e8);
  assert.equal(costOf('unknown-model', 10, 0, 5), 0);
  assert.equal(costOf('p/deepseek-chat', 1000000, 0, 0, {}), 2);
});

test('中转站：Key 生命周期与鉴权', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'relay-key-'));
  let clock = 1000000;
  const relay = createRelay({ dataDir: tmp, getMainConfig: () => null, now: () => clock });

  const a = relay.createKey({ name: 'Cursor', allowedModels: 'deepseek-chat', rpm: 10, dailyTokens: 500, dailyCost: 2.5 });
  assert.match(a.key, /^zy-/);
  assert.equal(a.record.name, 'Cursor');
  assert.deepEqual(a.record.allowedModels, ['deepseek-chat']);
  assert.equal(relay.authenticateToken(a.key).id, a.record.id);
  assert.equal(relay.authenticateToken('zy-wrong'), null);
  assert.equal(relay.authenticateToken('Bearer ' + a.key), null, '只接受纯 Key，不接受带前缀');

  // 落盘的只有哈希，没有明文 Key
  const raw = fs.readFileSync(path.join(tmp, 'relay.json'), 'utf8');
  assert.equal(raw.includes(a.key), false);
  assert.equal(raw.includes('hash'), true);

  // 过期
  const b = relay.createKey({ name: '临时', expiresAt: clock + 1000 });
  assert.ok(relay.authenticateToken(b.key));
  clock += 2000;
  assert.equal(relay.authenticateToken(b.key), null);

  // 停用与删除
  relay.revokeKey(a.record.id);
  assert.equal(relay.authenticateToken(a.key), null);
  relay.updateKey(a.record.id, { disabled: false });
  assert.ok(relay.authenticateToken(a.key));
  assert.equal(relay.deleteKey(a.record.id), true);
  assert.equal(relay.authenticateToken(a.key), null);

  // 远程管理必须带令牌；本机直接放行
  assert.equal(relay.adminAllowed({ headers: { host: '127.0.0.1:7788' } }), true);
  assert.equal(relay.adminAllowed({ headers: { host: 'zhiyuan.go.altare.global' } }), false);
  assert.equal(relay.adminAllowed({ headers: { host: 'zhiyuan.go.altare.global', 'x-relay-admin': relay.adminToken() } }), true);
  assert.equal(relay.adminAllowed({ headers: { host: 'zhiyuan.go.altare.global', 'x-relay-admin': 'nope' } }), false);
});

test('中转站：/v1 转发、降级、流式、限额与管理接口', async (t) => {
  const { relay, base, close } = await setup();
  t.after(close);

  const created = await post(`${base}/api/relay/keys`, { name: '主 Key' });
  assert.equal(created.status, 200);
  const key = created.json.key;
  const auth = { authorization: `Bearer ${key}` };
  assert.match(key, /^zy-/);

  await t.test('未带 Key 一律 401，OPTIONS 预检放行', async () => {
    const r = await fetch(`${base}/v1/models`);
    assert.equal(r.status, 401);
    const chat = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] });
    assert.equal(chat.status, 401);
    const opt = await fetch(`${base}/v1/chat/completions`, { method: 'OPTIONS' });
    assert.equal(opt.status, 204);
    assert.equal(opt.headers.get('access-control-allow-origin'), '*');
  });

  await t.test('/v1/models 列出上游模型、主模型与别名', async () => {
    const r = await fetch(`${base}/v1/models`, { headers: auth });
    assert.equal(r.status, 200);
    const ids = (await r.json()).data.map((m) => m.id);
    for (const id of ['deepseek-chat', 'stream-model', 'shared-model', 'main-model']) assert.ok(ids.includes(id), `缺少模型 ${id}`);
    const bad = await post(`${base}/v1/chat/completions`, { model: 'no-such-model', messages: [{ role: 'user', content: 'hi' }] }, auth);
    assert.equal(bad.status, 404);
    assert.equal(bad.json.error.code, 'model_not_found');
  });

  await t.test('非流式转发：返回上游结果、记账、算费', async () => {
    const before = relay.statusPayload().today;
    const r = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: '你好' }] }, auth);
    assert.equal(r.status, 200);
    assert.equal(r.json.choices[0].message.content, '回声:deepseek-chat');
    assert.equal(r.headers.get('x-relay-upstream'), 'ok/deepseek-chat');
    const after = relay.statusPayload().today;
    assert.equal(after.req - before.req, 1);
    assert.equal(after.promptTokens - before.promptTokens, 10);
    assert.equal(after.completionTokens - before.completionTokens, 5);
    assert.equal(after.cachedTokens - before.cachedTokens, 2);
    const expectCost = (8 * 2 + 2 * 0.2 + 5 * 3) / 1e6;
    assert.ok(Math.abs((after.cost - before.cost) - expectCost) < 1e-9);
    const log = relay.logs()[0];
    assert.equal(log.ok, true);
    assert.equal(log.upstream, 'ok/deepseek-chat');
    assert.equal(log.model, 'deepseek-chat');
    assert.equal(JSON.stringify(log).includes('你好'), false, '日志不记对话正文');
  });

  await t.test('失败自动降级：坏上游 500 → 好上游 200', async () => {
    const r = await post(`${base}/v1/chat/completions`, { model: 'shared-model', messages: [{ role: 'user', content: 'hi' }] }, auth);
    assert.equal(r.status, 200);
    assert.equal(r.json.choices[0].message.content, '回声:shared-model');
    assert.equal(r.headers.get('x-relay-upstream'), 'ok/shared-model');
    assert.equal(r.headers.get('x-relay-failover'), '1');
    assert.equal(relay.logs()[0].failover, 1);
  });

  await t.test('流式透传：SSE 原样到客户端，usage 从最后一块取', async () => {
    const before = relay.statusPayload().today;
    const r = await fetch(`${base}/v1/chat/completions`, {
      method: 'POST', headers: { 'content-type': 'application/json', ...auth },
      body: JSON.stringify({ model: 'stream-model', stream: true, messages: [{ role: 'user', content: 'hi' }] }),
    });
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/event-stream/);
    const text = await r.text();
    assert.ok(text.includes('"content":"你"'));
    assert.ok(text.includes('[DONE]'));
    const after = relay.statusPayload().today;
    assert.equal(after.promptTokens - before.promptTokens, 8);
    assert.equal(after.completionTokens - before.completionTokens, 4);
    assert.equal(relay.logs()[0].stream, true);
  });

  await t.test('Key 限额：可用模型、每分次数、每日 token', async () => {
    const limited = (await post(`${base}/api/relay/keys`, { name: '受限', allowedModels: ['deepseek-chat'], rpm: 2, dailyTokens: 12 })).json;
    const h = { authorization: `Bearer ${limited.key}` };

    const denied = await post(`${base}/v1/chat/completions`, { model: 'stream-model', messages: [{ role: 'user', content: 'hi' }] }, h);
    assert.equal(denied.status, 403);
    assert.equal(denied.json.error.code, 'model_not_allowed');

    const first = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, h);
    assert.equal(first.status, 200);
    // 这一轮记了 15 token，超过每日 12 的上限：下一次直接被拦
    const over = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, h);
    assert.equal(over.status, 429);
    assert.equal(over.json.error.code, 'daily_limit_exceeded');

    const rpmKey = (await post(`${base}/api/relay/keys`, { name: '限速', rpm: 1 })).json;
    const hr = { authorization: `Bearer ${rpmKey.key}` };
    const ok1 = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, hr);
    assert.equal(ok1.status, 200);
    const ok2 = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, hr);
    assert.equal(ok2.status, 429);
    assert.equal(ok2.json.error.code, 'rate_limit_exceeded');
    assert.ok(Number(ok2.headers.get('retry-after')) >= 1);

    // 停用后立刻失效
    await post(`${base}/api/relay/keys/revoke`, { id: limited.record.id });
    const gone = await post(`${base}/v1/chat/completions`, { model: 'deepseek-chat', messages: [{ role: 'user', content: 'hi' }] }, h);
    assert.equal(gone.status, 401);
  });

  await t.test('别名与统计接口', async () => {
    await post(`${base}/api/relay/aliases/save`, { name: 'smart', targets: ['deepseek-chat', 'main-model'] });
    const r = await post(`${base}/v1/chat/completions`, { model: 'smart', messages: [{ role: 'user', content: 'hi' }] }, auth);
    assert.equal(r.status, 200);
    assert.equal(r.json.choices[0].message.content, '回声:deepseek-chat');

    const usage = await (await fetch(`${base}/api/relay/usage?days=7`)).json();
    assert.ok(usage.days.length >= 1);
    assert.ok(usage.days[usage.days.length - 1].byKey);
    const keys = await (await fetch(`${base}/api/relay/keys`)).json();
    assert.equal(keys.keys.some((k) => k.hash), false, '列表不返回哈希');
    const status = await (await fetch(`${base}/api/relay/status`)).json();
    assert.equal(status.providers.some((p) => p.id === 'bad' && p.hasKey && !p.apiKey), true);
    assert.equal(JSON.stringify(status).includes('k-bad'), false, '状态接口不泄露上游 Key');
  });
});
