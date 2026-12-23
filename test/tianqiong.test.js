'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const https = require('node:https');
const { EventEmitter } = require('node:events');
const { Readable } = require('node:stream');
const { accountFetch } = require('../src/model-url');
const { createTianqiong, normalizeBaseUrl, maskKey, MAX_WAIT_CAP } = require('../src/tianqiong');
const { Memory } = require('../src/memory');
const { runTool, setTianqiong, describeToolDoing } = require('../src/agent');
const skills = require('../src/skills');

const fixtureKey = 'tqa_test_secret_1234';
const localFixtureFetch = (url, options) => accountFetch(url, { ...options, allowPrivate: true });

function startMockWorld(validKey = fixtureKey, stepOverride = {}) {
  const calls = [];
  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const bodyText = Buffer.concat(chunks).toString('utf8');
    let body = null;
    try { body = bodyText ? JSON.parse(bodyText) : null; } catch { /* ignore */ }
    calls.push({ method: req.method, url: req.url, auth: req.headers.authorization || '', body });

    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };

    if (req.method === 'GET' && req.url === '/api/v1/agent/actions') {
      return send(200, {
        rules: '你是天穹世界里的一个人。',
        actions: [{ type: 'look', zh: '环顾四周', params: {} }, { type: 'gather', zh: '采集', params: { target: '材料代号' } }],
        craft_motions: { strike: '敲击' },
        craft_shapes: { edged: '薄而锋利的边' },
        craft_fits: { hands: '手' },
        build_blueprints: { hut: '窝棚：木杆 25kg' },
      });
    }
    if (req.headers.authorization !== `Bearer ${validKey}`) {
      return send(401, { error: '无效密钥' });
    }
    if (req.method === 'GET' && req.url.startsWith('/api/v1/agent/observation')) {
      return send(200, { alive: true, busy: false, observation: '你站在一片河谷草地上，东边有松林和鹅卵石。' });
    }
    if (req.method === 'POST' && req.url === '/api/v1/agent/step') {
      return send(200, {
        alive: true,
        busy: false,
        doing: '',
        result: { ok: true, done: true, result: `执行了 ${body?.action?.type || 'observe'}` },
        events: ['河边刮过一阵微风', '远处有人向你挥手'],
        observation: '你采集到了 2 公斤灰白色鹅卵石（M-7K3Q）。',
        ...stepOverride,
      });
    }
    return send(404, { error: '没有这个接口' });
  });
  return new Promise((resolve) => {
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      resolve({ url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((r) => srv.close(r)) });
    });
  });
}

test('normalizeBaseUrl 与 maskKey 基础校验', () => {
  assert.equal(normalizeBaseUrl(''), 'https://world.xuqiongshu.com');
  assert.equal(normalizeBaseUrl('https://world.xuqiongshu.com///'), 'https://world.xuqiongshu.com');
  assert.throws(() => normalizeBaseUrl('http://example.com'), /必须使用 https/);
  assert.equal(normalizeBaseUrl('http://127.0.0.1:9999/', { allowLocalHttp: true }), 'http://127.0.0.1:9999');
  assert.equal(maskKey('tqa_1234567890abcd'), 'tqa_••••abcd');
  assert.equal(maskKey(''), '');
});

test('tianqiong configure / step / actions / disconnect 完整流程', async (t) => {
  const mock = await startMockWorld();
  t.after(() => mock.close());
  let saved = null;
  const tq = createTianqiong({
    allowLocalHttp: true,
    fetchImpl: localFixtureFetch,
    save: (next) => { saved = next; },
  });
  assert.equal(tq.isReady(), false);

  // 错误密钥拒绝且不落盘
  await assert.rejects(() => tq.configure({ baseUrl: mock.url, key: 'tqa_wrong', enabled: true, test: true }), /密钥无效/);
  assert.equal(saved, null);
  assert.equal(tq.isReady(), false);

  // 正确密钥测试通过并保存
  const v = await tq.configure({ baseUrl: mock.url, key: 'tqa_test_secret_1234', enabled: true, autoPlay: true, test: true });
  assert.equal(v.ready, true);
  assert.equal(v.hasKey, true);
  assert.equal(v.keyMask, 'tqa_••••1234');
  assert.match(v.last.observation, /河谷草地/);
  assert.equal(saved.key, 'tqa_test_secret_1234');

  // actions 分区读取与缓存
  const buildDoc = await tq.actions({ section: 'build' });
  assert.match(buildDoc.text, /建筑蓝图/);
  assert.match(buildDoc.text, /窝棚/);
  const craftDoc = await tq.actions({ section: 'craft' });
  assert.match(craftDoc.text, /敲击/);
  assert.equal(mock.calls.filter((c) => c.url === '/api/v1/agent/actions').length, 1, 'actions 应命中缓存');

  // step 发送 request_id、钳制 max_wait 并更新状态
  const r = await tq.step({ action: { type: 'gather', target: 'M-7K3Q', kg: 2 }, thought: '捡点石头做工具', maxWait: 99 });
  assert.equal(r.alive, true);
  assert.equal(r.result.ok, true);
  assert.match(r.events, /挥手/);
  assert.match(r.observation, /鹅卵石/);
  const stepCall = mock.calls.find((c) => c.url === '/api/v1/agent/step');
  assert.equal(stepCall.body.max_wait, MAX_WAIT_CAP);
  assert.equal(stepCall.body.format, 'text');
  assert.equal(stepCall.body.thought, '捡点石头做工具');
  assert.ok(stepCall.body.request_id);

  // promptBlock 输出当前观察且不包含密钥
  const prompt = tq.promptBlock();
  assert.match(prompt, /天穹世界/);
  assert.match(prompt, /鹅卵石/);
  assert.equal(prompt.includes('tqa_test_secret_1234'), false);

  // 解绑清除密钥
  const off = tq.disconnect();
  assert.equal(off.ready, false);
  assert.equal(off.hasKey, false);
  assert.equal(saved.key, '');
});

test('agent runTool 调用 world_step / world_actions 并写入记忆与状态提示', async (t) => {
  const mock = await startMockWorld();
  t.after(() => {
    setTianqiong(null);
    skills.setup({ off: [], on: [], has: [], probe: {} });
    return mock.close();
  });

  const tq = createTianqiong({ allowLocalHttp: true, fetchImpl: localFixtureFetch });
  await tq.configure({ baseUrl: mock.url, key: 'tqa_test_secret_1234', enabled: true, test: true });
  setTianqiong(tq);
  skills.setup({ off: [], on: [], has: [], probe: { tianqiong: () => tq.isReady() } });

  assert.equal(skills.allowed('world_step'), true);
  assert.equal(describeToolDoing('world_step', { action: { type: 'gather' } }), '在天穹世界采集资源');
  assert.equal(describeToolDoing('world_actions', {}), '在查看天穹世界的行动规则');

  const memory = new Memory();
  const events = [];
  const ctx = { memory, emit: (e) => events.push(e), signal: new AbortController().signal };

  const outActions = JSON.parse(await runTool(ctx, { name: 'world_actions', args: { section: 'actions' } }, []));
  assert.equal(outActions.untrustedWorldContent, true);
  assert.match(outActions.text, /gather/);

  const outStep = JSON.parse(await runTool(ctx, { name: 'world_step', args: { action: { type: 'gather', target: 'M-7K3Q' }, thought: '试着采石头' } }, []));
  assert.equal(outStep.untrustedWorldContent, true);
  assert.equal(outStep.alive, true);
  assert.ok(events.some((e) => e.type === 'action' && /天穹世界\(gather\)/.test(e.text)));
  assert.ok(memory.stream.entries.some((e) => e.kind === 'world' && /gather/.test(e.text)));
});

test('天穹世界的公网端点返回 302 内网地址时拒绝跳转', async (t) => {
  const lookups = [];
  const publicHost = 'public-world.example';
  const lookup = (host, opts, callback) => {
    lookups.push(host);
    assert.equal(opts.all, true);
    callback(null, [{ address: '93.184.216.34', family: 4 }]);
  };
  // 用固定的 DNS 和 HTTP 响应模拟入口，测试不会向真实目标发送网络请求。
  const entry = t.mock.method(https, 'request', (url, options, response) => {
    assert.equal(url.hostname, publicHost);
    const req = new EventEmitter();
    req.end = () => options.lookup(url.hostname, { all: true }, (error, addresses) => {
      assert.ifError(error);
      assert.equal(addresses[0].address, '93.184.216.34');
      response(Object.assign(Readable.from([]), {
        statusCode: 302,
        headers: { location: 'http://127.0.0.1/' },
      }));
    });
    return req;
  });
  const internal = t.mock.method(http, 'request', () => assert.fail('不应向跳转目标发请求'));
  const tq = createTianqiong({
    state: { enabled: true, key: fixtureKey, baseUrl: `https://${publicHost}` },
    fetchImpl: (url, options) => accountFetch(url, { ...options, lookup }),
  });

  await assert.rejects(tq.step(), { status: 502, message: /不允许 HTTP 重定向（302）/ });
  assert.deepEqual(lookups, [publicHost, publicHost], '预检和建立连接时分别查地址');
  assert.equal(entry.mock.callCount(), 1);
  assert.equal(internal.mock.callCount(), 0);
});

test('天穹世界截短送给模型的观察、事件、状态和行动结果', async (t) => {
  const mock = await startMockWorld(fixtureKey, {
    observation: '景'.repeat(5000), events: ['事件'.repeat(3000)], busy: true,
    doing: '动'.repeat(500), result: { text: '成果'.repeat(4000) },
  });
  t.after(() => mock.close());
  const tq = createTianqiong({
    state: { enabled: true, key: fixtureKey, baseUrl: mock.url }, fetchImpl: localFixtureFetch,
  });
  const out = await tq.step();
  for (const [field, limit] of Object.entries({ observation: 1800, events: 800, doing: 160, result: 1000 })) {
    assert.equal(out[field].length, limit, field);
    assert.ok(out[field].endsWith('…'), field);
  }
  assert.equal(tq.view().last.observation, out.observation);
  assert(tq.promptBlock().length < 1000);
});

test('天穹世界拒绝超过 256 KiB 的响应体', async (t) => {
  const mock = await startMockWorld(fixtureKey, { observation: 'x'.repeat(256 * 1024) });
  t.after(() => mock.close());
  const tq = createTianqiong({
    state: { enabled: true, key: fixtureKey, baseUrl: mock.url }, fetchImpl: localFixtureFetch,
  });
  await assert.rejects(tq.step(), { status: 502, message: /内容太大/ });
  assert.equal(tq.view().last.ok, false);
});
