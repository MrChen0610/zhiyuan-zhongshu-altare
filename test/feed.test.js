'use strict';

// 总对话（/api/feed）：全部对话内容都要同步进来
// 1) 不带 emp 的直接提问（本机访客）也记；带 emp + ask 的记成匿名员工与真正的问句
// 2) 新建会话里的问答也会同步到总对话
// 3) 台账丢了 / 升级前漏记的，重启后从会话历史补齐
// 4) 删除会话前先同步，删了会话内容仍在总对话里

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startTestStore } = require('./helpers/store.js');

const ROOT = path.join(__dirname, '..');

function startMockModel() {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* ignore */ }
      res.setHeader('content-type', 'application/json');
      if ((body.tools || []).some((x) => (x.function || x).name === 'judge')) {
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: '{"feelings":{}}' } }] } }] }));
        return;
      }
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '好的，记下了。' } }] }));
    });
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startServer({ store, dataDir, modelPort }) {
  const port = 19000 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...store.env, XQS_ORCA_CHAT: '0', GM_ACCOUNT_ID: '777', MEMORY_DATA_DIR: dataDir, PORT: String(port), MUSE_TICK_MS: '100' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', () => {});
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 100; i++) {
    if (out.includes('MIND_SOCKET_READY')) break;
    await new Promise((r) => setTimeout(r, 100));
  }
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  const cfg = await post('/api/config', { format: 'openai', baseUrl: `http://127.0.0.1:${modelPort}`, apiKey: 'test', model: 'mock' });
  assert.equal(cfg.status, 200);
  return { child, base, post, get: (p) => fetch(base + p).then((r) => r.json()) };
}

test('总对话同步全部会话内容', async () => {
  const mock = await startMockModel();
  const store = startTestStore();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'feed-sync-'));
  let srv = await startServer({ store, dataDir, modelPort: mock.address().port });
  try {
    // 1) 直接提问（不带 emp）→ 本机访客
    let r = await srv.post('/api/chat', { message: '直接提问一' });
    assert.equal(r.status, 200);
    // 带 emp + ask 的员工提问 → 匿名员工 + 真正的问句
    r = await srv.post('/api/chat', { message: '【长上下文】员工提问二', ask: '员工提问二', emp: 'e12345678' });
    assert.equal(r.status, 200);
    let feed = await srv.get('/api/feed?limit=50');
    assert.equal(feed.total, 2);
    assert.deepEqual(feed.items.map((x) => x.q).sort(), ['员工提问二', '直接提问一']);
    const agent = feed.items.find((x) => x.q === '员工提问二');
    assert.match(agent.who, /^员工[A-Z]+$/);
    assert.equal(agent.a, '好的，记下了。');
    assert.equal(feed.items.find((x) => x.q === '直接提问一').who, '本机访客');

    // 2) 新建会话里提问 → 也要同步进总对话
    const created = await (await srv.post('/api/threads', { name: '另一个会话' })).json();
    assert.ok(created.id && created.id !== 'main');
    r = await srv.post('/api/chat', { message: '另一个会话里的提问' });
    assert.equal(r.status, 200);
    feed = await srv.get('/api/feed?limit=50');
    assert.equal(feed.total, 3);
    assert.ok(feed.items.some((x) => x.q === '另一个会话里的提问'));

    // 4) 删除会话前先同步：新会话里再问一句，然后直接删掉这个会话
    r = await srv.post('/api/chat', { message: '删会话前的提问' });
    assert.equal(r.status, 200);
    const del = await (await srv.post('/api/threads/delete', { id: created.id })).json();
    assert.ok(!del.threads.some((t) => t.id === created.id));
    feed = await srv.get('/api/feed?limit=50');
    assert.equal(feed.total, 4);
    assert.ok(feed.items.some((x) => x.q === '删会话前的提问'));

    // 3) 台账清空（模拟升级前漏记 / 台账丢失）→ 重启后从主会话历史补齐（已删掉的会话历史不再有，但删之前已同步进台账）
    srv.child.kill();
    await new Promise((r2) => srv.child.once('exit', r2));
    fs.writeFileSync(path.join(dataDir, 'company-feed.json'), JSON.stringify({ seq: 0, aliases: {}, items: [] }));
    srv = await startServer({ store, dataDir, modelPort: mock.address().port });
    feed = await srv.get('/api/feed?limit=50');
    assert.equal(feed.total, 2);
    const qs = feed.items.map((x) => x.q).sort();
    assert.deepEqual(qs, ['【长上下文】员工提问二', '直接提问一'].sort());
    assert.ok(feed.items.every((x) => x.a === '好的，记下了。'));
  } finally {
    try { srv.child.kill(); } catch { /* ignore */ }
    await store.stop();
    mock.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
