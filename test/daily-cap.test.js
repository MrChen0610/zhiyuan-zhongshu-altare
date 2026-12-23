'use strict';

// 每日用量上限：0 = 不限制；默认 300；可在周报「AI 剩余额度」里自定义并持久化。
// 模型调用门（llm.setBeforeCall）在达到上限时拦下所有模型调用。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startTestStore } = require('./helpers/store.js');
const { normalizeCap, capError, DEFAULT_CAP, MAX_CAP } = require('../src/daily-cap');
const { setBeforeCall, complete } = require('../src/llm');
const { Memory } = require('../src/memory');

const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('normalizeCap：默认值、0=不限制、负数/非法回落、超过上限截断', () => {
  assert.equal(DEFAULT_CAP, 300);
  assert.equal(normalizeCap(undefined), 300);
  assert.equal(normalizeCap(''), 300);
  assert.equal(normalizeCap('abc'), 300);
  assert.equal(normalizeCap(-1), 300);
  assert.equal(normalizeCap(0), 0);
  assert.equal(normalizeCap('120'), 120);
  assert.equal(normalizeCap(12.6), 13);
  assert.equal(normalizeCap(MAX_CAP + 1), MAX_CAP);
  assert.equal(normalizeCap(50, 300), 50);
  assert.match(capError(300), /周报.*AI 剩余额度|AI 剩余额度/);
  assert.match(capError(300), /0.*不限制/);
});

test('museAllowed：上限 0 视为不限制（以前会被当成用完了）', () => {
  const m = new Memory();
  m.noteMuse({ counted: true });
  assert.equal(m.museAllowed(0), true);
  assert.equal(m.museAllowed(1), false);
});

test('模型调用门：门返回原因时不发请求、直接报该原因', async () => {
  setBeforeCall(() => '今日模型调用已达上限（测试）');
  try {
    await assert.rejects(
      complete({ cfg: { format: 'openai', baseUrl: 'http://127.0.0.1:1', model: 'm' }, system: '', messages: [{ role: 'user', content: 'hi' }] }),
      /今日模型调用已达上限/,
    );
  } finally {
    setBeforeCall(null);
  }
});

test('自定义用量接口：保存、回读、0 不限、非法值 400', { timeout: 60e3 }, async () => {
  const store = startTestStore();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-cap-'));
  const port = 19100 + Math.floor(Math.random() * 200);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...store.env, GM_ACCOUNT_ID: '777', MEMORY_DATA_DIR: dataDir, PORT: String(port), MUSE_DAILY: '300', MUSE_TICK_MS: '600000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', () => {});
  const base = `http://127.0.0.1:${port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    for (let i = 0; i < 150 && !out.includes('MIND_SOCKET_READY'); i++) await wait(100);
    let r = await fetch(base + '/api/hub');
    let hub = await r.json();
    assert.equal(hub.quota.dailyCap, 300);
    assert.equal(hub.quota.dailyUsed, 0);

    r = await post('/api/config/daily-cap', { dailyCap: 120 });
    assert.equal(r.status, 200);
    let j = await r.json();
    assert.equal(j.dailyCap, 120);

    hub = await (await fetch(base + '/api/hub')).json();
    assert.equal(hub.quota.dailyCap, 120, '保存后 /api/hub 应返回新上限');

    r = await post('/api/config/daily-cap', { dailyCap: 0 });
    assert.equal(r.status, 200);
    j = await r.json();
    assert.equal(j.dailyCap, 0);
    hub = await (await fetch(base + '/api/hub')).json();
    assert.equal(hub.quota.dailyCap, 0);

    r = await post('/api/config/daily-cap', { dailyCap: -1 });
    assert.equal(r.status, 400);
    r = await post('/api/config/daily-cap', { dailyCap: 'abc' });
    assert.equal(r.status, 400);
    r = await post('/api/config/daily-cap', {});
    assert.equal(r.status, 400);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 8000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    await store.stop();
    try { fs.rmSync(dataDir, { recursive: true, force: true }); } catch { /* 临时目录 */ }
  }
});
