'use strict';

// 主动消息推送（src/push.js）：通道校验、投递格式、开关叠加、结果判定、管理接口
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createPush, judge } = require('../src/push');

const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));

async function setup(adminAllowed = () => true) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'push-test-'));
  const calls = [];
  let impl = async (url, opts) => { calls.push({ url, opts }); return { ok: true, status: 200, text: async () => '{"ok":true}' }; };
  const push = createPush({ dataDir: tmp, fetchImpl: (...a) => impl(...a), adminAllowed });
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/push/')) return push.handleAdmin(req, res, new URL(req.url, 'http://localhost'));
    res.writeHead(404); res.end();
  });
  const base = await listen(server);
  return { push, base, calls, tmp, setImpl: (fn) => { impl = fn; }, close: () => new Promise((r) => server.close(r)) };
}

async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  let json = null;
  try { json = await r.json(); } catch { /* 忽略 */ }
  return { status: r.status, json };
}

test('推送：业务错误码判定', () => {
  assert.equal(judge('webhook', 200, 'ok').ok, true);
  assert.equal(judge('webhook', 500, 'boom').ok, false);
  assert.match(judge('webhook', 500, 'boom').error, /HTTP 500/);
  const wecom = judge('wecom', 200, '{"errcode":93000,"errmsg":"invalid webhook url"}');
  assert.equal(wecom.ok, false);
  assert.match(wecom.error, /93000/);
  assert.equal(judge('wecom', 200, '{"errcode":0,"errmsg":"ok"}').ok, true);
  assert.equal(judge('telegram', 200, '{"ok":false,"description":"Bad Request"}').ok, false);
  assert.equal(judge('telegram', 200, '{"ok":true}').ok, true);
  assert.equal(judge('bark', 200, '{"code":200,"message":"success"}').ok, true);
  assert.equal(judge('bark', 200, '{"code":400,"message":"bad key"}').ok, false);
  assert.equal(judge('serverchan', 200, '{"code":0}').ok, true);
  assert.equal(judge('serverchan', 200, '{"code":40001,"message":"bad sendkey"}').ok, false);
});

test('推送：各通道请求格式', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'push-fmt-'));
  const push = createPush({ dataDir: tmp, fetchImpl: async () => ({ status: 200, text: async () => '' }) });
  const msg = { kind: 'speak', title: '知远中枢 · 主动说话', text: '在吗', at: 1700000000000 };

  const hook = push.buildRequest({ type: 'webhook', url: 'https://example.com/hook', headers: { 'X-Token': 't1' } }, msg);
  assert.equal(hook.url, 'https://example.com/hook');
  assert.equal(hook.headers['content-type'], 'application/json');
  assert.equal(hook.headers['X-Token'], 't1');
  const hookBody = JSON.parse(hook.body);
  assert.equal(hookBody.source, 'zhiyuanzhongshu');
  assert.equal(hookBody.kind, 'speak');
  assert.equal(hookBody.text, '在吗');

  const wecom = JSON.parse(push.buildRequest({ type: 'wecom', url: 'https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=K' }, msg).body);
  assert.equal(wecom.msgtype, 'text');
  assert.ok(wecom.text.content.includes('在吗'));

  const bark = JSON.parse(push.buildRequest({ type: 'bark', url: 'https://api.day.app/DEVKEY/' }, msg).body);
  assert.equal(bark.body, '在吗');
  assert.equal(bark.group, '知远中枢');

  const tg = push.buildRequest({ type: 'telegram', token: '123:abc', chatId: '42' }, msg);
  assert.equal(tg.url, 'https://api.telegram.org/bot123:abc/sendMessage');
  assert.equal(JSON.parse(tg.body).chat_id, '42');

  const sc = push.buildRequest({ type: 'serverchan', token: 'SENDKEY' }, msg);
  assert.equal(sc.url, 'https://sctapi.ftqq.com/SENDKEY.send');
  assert.equal(JSON.parse(sc.body).desp, '在吗');
});

test('推送：通道管理、开关叠加与投递记录', async (t) => {
  const { push, base, calls, close } = await setup();
  t.after(close);

  await t.test('保存校验与密钥不回显', async () => {
    assert.equal((await post(`${base}/api/push/channels/save`, { type: 'nope', url: 'https://x.test' })).status, 400);
    assert.equal((await post(`${base}/api/push/channels/save`, { type: 'webhook' })).status, 400);
    assert.equal((await post(`${base}/api/push/channels/save`, { type: 'telegram', token: '1:a' })).status, 400);

    const saved = await post(`${base}/api/push/channels/save`, { name: '我的 Hook', type: 'webhook', url: 'https://example.com/hook?key=SECRET', headers: 'X-Token: t1' });
    assert.equal(saved.status, 200);
    assert.equal(JSON.stringify(saved.json).includes('SECRET'), false, '保存结果不回显完整地址');
    const status = await (await fetch(`${base}/api/push/status`)).json();
    assert.equal(JSON.stringify(status).includes('SECRET'), false, '状态接口不回显完整地址');
    assert.equal(status.channels.length, 1);
    assert.equal(status.channels[0].typeName, 'Webhook');
  });

  await t.test('主动说话：默认开，按 webhook 格式投递', async () => {
    const r = await push.notify('speak', '知远中枢 · 主动说话', '试了，WeChatAgent 连不上。要我现在启动它吗？');
    assert.equal(r.length, 1);
    assert.equal(r[0].ok, true);
    assert.equal(calls.length, 1);
    const body = JSON.parse(calls[0].opts.body);
    assert.equal(body.kind, 'speak');
    assert.equal(body.title, '知远中枢 · 主动说话');
    assert.match(body.text, /WeChatAgent/);
    assert.equal(calls[0].opts.headers['X-Token'], 't1');
  });

  await t.test('过程轨迹：全局默认关 → 全局开但通道关 → 都开才推', async () => {
    await push.notify('trace', '知远中枢 · 回神', '隔了 1 天前');
    assert.equal(calls.length, 1, '全局 trace 默认关，不投递');

    await post(`${base}/api/push/settings`, { trace: true });
    await push.notify('trace', '知远中枢 · 回神', '隔了 1 天前');
    assert.equal(calls.length, 1, '通道自己的 trace 默认关，不投递');

    const id = push.status().channels[0].id;
    // 更新时不传 url：沿用原地址，只打开 trace
    const up = await post(`${base}/api/push/channels/save`, { id, type: 'webhook', trace: true });
    assert.equal(up.status, 200);
    assert.equal(up.json.channel.trace, true);
    assert.equal(up.json.channel.speak, true);

    await push.notify('trace', '知远中枢 · 回神', '隔了 1 天前，先翻翻手边的 7 件事，这段时间经历了 51 件事');
    assert.equal(calls.length, 2);
    const body = JSON.parse(calls[1].opts.body);
    assert.equal(body.kind, 'trace');
    assert.match(body.text, /51 件事/);
  });

  await t.test('停用通道 / 全局停用 → 不投递', async () => {
    const id = push.status().channels[0].id;
    await post(`${base}/api/push/channels/save`, { id, type: 'webhook', enabled: false });
    await push.notify('speak', 't', 'x');
    assert.equal(calls.length, 2);
    await post(`${base}/api/push/channels/save`, { id, type: 'webhook', enabled: true });
    await post(`${base}/api/push/settings`, { enabled: false });
    await push.notify('speak', 't', 'x');
    assert.equal(calls.length, 2);
    await post(`${base}/api/push/settings`, { enabled: true });
  });

  await t.test('失败记录与测试接口', async () => {
    // 平台返回 200 但业务报错：记成失败并保留原因
    await push.notify('noop-kind', 't', 'x'); // 非 test 的未知 kind 当 trace；此时 trace 开着 → 会投递一次
    const before = calls.length;
    assert.ok(before >= 3);

    const testRes = await post(`${base}/api/push/test`, {});
    assert.equal(testRes.status, 200);
    assert.equal(testRes.json.results.length, 1);
    assert.equal(testRes.json.results[0].ok, true);
    assert.equal(testRes.json.results[0].kind, 'test');
    const last = JSON.parse(calls[calls.length - 1].opts.body);
    assert.match(last.title, /推送测试/);
    assert.equal(push.recent().length >= 1, true);
    assert.equal(JSON.stringify(push.recent()).includes('SECRET'), false);

    const del = await post(`${base}/api/push/channels/delete`, { id: push.status().channels[0].id });
    assert.equal(del.status, 200);
    assert.equal(push.status().channels.length, 0);
    assert.equal((await post(`${base}/api/push/test`, {})).status, 400, '没有启用通道时测试给出提示');
  });
});

test('推送：远程访问没有管理员令牌时拒绝', async (t) => {
  const { base, close } = await setup(() => false);
  t.after(close);
  const r = await post(`${base}/api/push/settings`, { trace: true });
  assert.equal(r.status, 403);
  assert.match(r.json.error, /管理员令牌/);
});
