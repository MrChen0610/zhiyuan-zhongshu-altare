'use strict';

// 刷新页面不丢正在回的那一轮：
// 1) 回答落库前，/api/pending 能拿到刚发的提问（running=true + pending），/api/history 里还没有它
// 2) 答完落库后 /api/pending 清空，并通过 SSE 推 chat-done，刷新后的页面据此补齐记录
// 3) 中途叫停（/api/stop）推 chat-error、清掉 pending，且不把没答完的提问留在历史里

const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startTestStore } = require('./helpers/store.js');

const ROOT = path.join(__dirname, '..');

function startMockModel(delay = 500) {
  const state = { delay };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(raw || '{}'); } catch { /* ignore */ }
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        if ((body.tools || []).some((x) => (x.function || x).name === 'judge')) {
          res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: '{"feelings":{}}' } }] } }] }));
          return;
        }
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '慢慢想好了：答复正文。' } }] }));
      }, state.delay);
    });
  });
  server.state = state;
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

async function startServer({ store, dataDir, modelPort }) {
  const port = 19000 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...store.env, XQS_ORCA_CHAT: '0', GM_ACCOUNT_ID: '777', MEMORY_DATA_DIR: dataDir, PORT: String(port), MUSE_TICK_MS: '60000' },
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

function sseReader(url) {
  const ac = new AbortController();
  const events = [];
  const waiters = [];
  const ready = fetch(url, { signal: ac.signal }).then(async (res) => {
    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    (async () => {
      try {
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += dec.decode(value, { stream: true });
          let idx;
          while ((idx = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, idx);
            buf = buf.slice(idx + 2);
            for (const line of block.split('\n')) {
              if (!line.startsWith('data: ')) continue;
              let ev;
              try { ev = JSON.parse(line.slice(6)); } catch { continue; }
              events.push(ev);
              for (const w of waiters.splice(0)) w(ev);
            }
          }
        }
      } catch { /* aborted */ }
    })();
  }).catch(() => { /* aborted */ });
  return {
    ready,
    events,
    waitFor(type, timeout = 10000) {
      const hit = events.find((e) => e.type === type);
      if (hit) return Promise.resolve(hit);
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`等不到 ${type} 事件`)), timeout);
        const listen = (ev) => {
          if (ev.type === type) { clearTimeout(timer); resolve(ev); }
          else waiters.push(listen);
        };
        waiters.push(listen);
      });
    },
    close() { ac.abort(); },
  };
}

test('刷新页面不丢正在回的那一轮', async () => {
  const mock = await startMockModel(500);
  const store = startTestStore();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-pending-'));
  const srv = await startServer({ store, dataDir, modelPort: mock.address().port });
  const sse = sseReader(srv.base + '/api/events');
  try {
    await sse.ready;
    await new Promise((r) => setTimeout(r, 120)); // 等 SSE 注册进 clients

    // 1) 提问发出去、回答还没落库时：pending 拿得到，history 里还没有
    const chatP = srv.post('/api/chat', { message: '刷新测试提问' }).then((r) => r.json());
    await new Promise((r) => setTimeout(r, 200));
    const during = await srv.get('/api/pending');
    assert.equal(during.running, true);
    assert.equal(during.pending.message, '刷新测试提问');
    assert.equal(typeof during.pending.at, 'number');
    const histDuring = await srv.get('/api/history');
    assert.ok(!histDuring.some((m) => m.role === 'user' && m.content === '刷新测试提问'), '回答落库前提问不该在历史里');

    // 2) 答完：SSE 推 chat-done，pending 清空，问答只落库一次
    const done = await sse.waitFor('chat-done');
    assert.equal(typeof done.at, 'number');
    const reply = await chatP;
    assert.ok(reply.parts && reply.parts.length, '应返回回答分段');
    assert.deepEqual(await srv.get('/api/pending'), { running: false, pending: null });
    const histAfter = await srv.get('/api/history');
    const hits = histAfter.filter((m) => m.role === 'user' && m.content === '刷新测试提问');
    assert.equal(hits.length, 1);
    const at = histAfter.findIndex((m) => m.role === 'user' && m.content === '刷新测试提问');
    assert.ok(histAfter.slice(at + 1).some((m) => m.role === 'assistant' && /慢慢想好了/.test(m.content)));

    // 3) 中途叫停：推 chat-error（不带给用户看的报错文案）、pending 清空、没答完的不留历史
    mock.state.delay = 700;
    const stoppedP = srv.post('/api/chat', { message: '将被停止的提问' }).then((r) => r.json().catch(() => null));
    await new Promise((r) => setTimeout(r, 200));
    assert.equal((await srv.get('/api/pending')).running, true);
    const stop = await srv.post('/api/stop', {});
    assert.equal(stop.status, 200);
    const errEv = await sse.waitFor('chat-error');
    assert.equal(errEv.message, undefined, '叫停不该当成报错文案推给页面');
    await stoppedP;
    assert.deepEqual(await srv.get('/api/pending'), { running: false, pending: null });
    const histStop = await srv.get('/api/history');
    assert.ok(!histStop.some((m) => m.role === 'user' && m.content === '将被停止的提问'));

    // 叫停后还能接着问，且新的一轮正常落库
    mock.state.delay = 50;
    const next = await (await srv.post('/api/chat', { message: '叫停后的新提问' })).json();
    assert.ok(next.parts && next.parts.length);
    const histNext = await srv.get('/api/history');
    assert.ok(histNext.some((m) => m.role === 'user' && m.content === '叫停后的新提问'));
  } finally {
    sse.close();
    try { srv.child.kill(); } catch { /* ignore */ }
    await new Promise((r) => { if (srv.child.exitCode !== null) return r(); srv.child.once('exit', r); setTimeout(r, 2000); });
    await store.stop();
    mock.close();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
