'use strict';

// AI 剩余额度（src/quota.js）：DeepSeek 官方余额接口解析、缓存、降级与超时
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createQuota, parseBalance, isDeepSeekBase, BALANCE_URL } = require('../src/quota');

const okFetch = (payload, calls) => async (url, opts) => {
  calls.push({ url, opts });
  return { ok: true, status: 200, json: async () => payload };
};

test('AI 余额：官方响应解析与域名判断', () => {
  assert.equal(isDeepSeekBase('https://api.deepseek.com'), true);
  assert.equal(isDeepSeekBase('https://api.deepseek.com/v1'), true);
  assert.equal(isDeepSeekBase('http://api.deepseek.com'), false);
  assert.equal(isDeepSeekBase('https://api.deepseek.com.evil.example'), false);
  assert.equal(isDeepSeekBase('https://example.com'), false);
  assert.equal(isDeepSeekBase(''), false);

  const b = parseBalance({
    is_available: true,
    balance_infos: [{ currency: 'USD', total_balance: '1.00' }, { currency: 'CNY', total_balance: '6.74', granted_balance: '0.00', topped_up_balance: '6.74' }],
  });
  assert.deepEqual(b, { currency: 'CNY', totalBalance: 6.74, grantedBalance: 0, toppedUpBalance: 6.74, isAvailable: true });
  assert.equal(parseBalance({ is_available: true, balance_infos: [] }), null);
  assert.equal(parseBalance(null), null);
  assert.equal(parseBalance({ is_available: false, balance_infos: [{ currency: 'USD', total_balance: '0.5' }] }).isAvailable, false);
});

test('AI 余额：非 DeepSeek / 未配 Key 不发起网络请求', async () => {
  let called = 0;
  const q1 = createQuota({ getConfig: () => ({ baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-x', model: 'gpt' }), fetchImpl: async () => { called++; throw new Error('不应请求'); } });
  const r1 = await q1.get();
  assert.equal(r1.supported, false);
  assert.equal(r1.available, false);
  assert.match(r1.reason, /DeepSeek/);

  const q2 = createQuota({ getConfig: () => ({ baseUrl: 'https://api.deepseek.com', apiKey: '' }), fetchImpl: async () => { called++; throw new Error('不应请求'); } });
  const r2 = await q2.get();
  assert.equal(r2.supported, false);
  assert.match(r2.reason, /API Key/);
  assert.equal(called, 0);
});

test('AI 余额：查询成功、TTL 缓存与到期重查', async () => {
  const calls = [];
  let clock = 1000;
  const q = createQuota({
    getConfig: () => ({ baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' }),
    fetchImpl: okFetch({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '6.74', granted_balance: '0.5', topped_up_balance: '6.24' }] }, calls),
    now: () => clock,
    ttlMs: 60000,
  });
  const r = await q.get();
  assert.equal(r.supported, true);
  assert.equal(r.available, true);
  assert.equal(r.provider, 'DeepSeek');
  assert.equal(r.totalBalance, 6.74);
  assert.equal(r.grantedBalance, 0.5);
  assert.equal(r.toppedUpBalance, 6.24);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, BALANCE_URL);
  assert.equal(calls[0].opts.headers.Authorization, 'Bearer sk-test');

  clock += 30000;
  await q.get();
  assert.equal(calls.length, 1, 'TTL 内走缓存');
  clock += 31000;
  await q.get();
  assert.equal(calls.length, 2, 'TTL 到期重查');
});

test('AI 余额：失败降级与沿用上次成功值（stale）', async () => {
  let clock = 1000;
  let mode = 'ok';
  const q = createQuota({
    getConfig: () => ({ baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' }),
    fetchImpl: async () => {
      if (mode === 'ok') return { ok: true, status: 200, json: async () => ({ is_available: true, balance_infos: [{ currency: 'CNY', total_balance: '6.74', granted_balance: '0', topped_up_balance: '6.74' }] }) };
      return { ok: false, status: 401, json: async () => ({}) };
    },
    now: () => clock,
    ttlMs: 1000,
  });
  const a = await q.get();
  assert.equal(a.totalBalance, 6.74);

  mode = 'fail';
  clock += 5000;
  const b = await q.get();
  assert.equal(b.stale, true);
  assert.equal(b.totalBalance, 6.74, '失败时保留上次成功余额');
  assert.match(b.error, /401/);
  assert.equal(typeof b.checkedAt, 'number');

  // 没有历史成功值时直接报错，不抛异常
  const q2 = createQuota({
    getConfig: () => ({ baseUrl: 'https://api.deepseek.com', apiKey: 'sk-bad', model: 'deepseek-chat' }),
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) }),
    now: () => clock,
  });
  const c = await q2.get();
  assert.equal(c.supported, true);
  assert.equal(c.available, false);
  assert.match(c.error, /403/);
});

test('AI 余额：请求超时给出提示', async () => {
  const q = createQuota({
    getConfig: () => ({ baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' }),
    fetchImpl: (url, opts) => new Promise((resolve, reject) => {
      opts.signal.addEventListener('abort', () => { const e = new Error('aborted'); e.name = 'AbortError'; reject(e); });
    }),
    timeoutMs: 30,
  });
  const r = await q.get();
  assert.equal(r.available, false);
  assert.match(r.error, /超时/);
});
