'use strict';
// 听写：页面断句、送声音的格式、它这边的 /api/hear、共用的听写服务（装了模型才测真的识别）。

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { startTestStore } = require('./helpers/store');
const { hearClient, hearInstalled, pcmFromBase64, createLocalHearing, RATE } = require('../src/hear');

const ROOT = path.join(__dirname, '..');
const listen = () => import(pathToFileURL(path.join(ROOT, 'frontend-src', 'listen.js')).href);
const pipeName = (name) => (process.platform === 'win32' ? `\\\\.\\pipe\\gm-hear-test-${process.pid}-${name}` : path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gm-hear-')), `${name}.sock`));
const pcm = (samples) => { const b = Buffer.alloc(samples.length * 2); samples.forEach((v, i) => b.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(v * 32767))), i * 2)); return b; };

test('页面断句：安静时跟着底噪走，开口 60 毫秒算开始，安静 endMs 算说完，一句最长 maxMs', async () => {
  const { Endpointer } = await listen();
  const run = (ep, levels) => levels.map((x) => ep.feed(x)).map((e, i) => e && `${i}:${e}`).filter(Boolean);
  const quiet = (n, x = 0.003) => Array(n).fill(x);
  assert.deepEqual(run(new Endpointer({ endMs: 800 }), [...quiet(50), ...quiet(20, 0.1), ...quiet(50)]), ['52:start', '109:end']);
  // 一下子的响声（咳一声、碰一下桌子）不算开口
  assert.deepEqual(run(new Endpointer(), [...quiet(50), 0.2, ...quiet(50)]), []);
  // 吵的地方底噪高：同样的音量不算开口，响得多才算
  const noisy = new Endpointer();
  assert.deepEqual(run(noisy, [...quiet(200, 0.05), ...quiet(10, 0.1)]), []);
  assert.deepEqual(run(noisy, quiet(10, 0.4)), ['2:start']);
  // 说个不停：到 maxMs 就切一句
  const long = new Endpointer({ maxMs: 1000 });
  assert.deepEqual(run(long, [...quiet(10), ...quiet(60, 0.2)]), ['12:start', '59:end', '62:start'], '切开后接着说就是下一句');
  // 句中停顿短于 endMs 不算说完
  assert.deepEqual(run(new Endpointer({ endMs: 800 }), [...quiet(20), ...quiet(10, 0.1), ...quiet(30), ...quiet(10, 0.1), ...quiet(45)]), ['22:start', '109:end']);
});

test('送声音的格式：16 位 PCM 的 base64，任意采样率先降到 16kHz；不合规矩的服务器直接拒', async () => {
  const { pcmBase64, resample } = await listen();
  const back = pcmFromBase64(pcmBase64(Float32Array.from([0, 0.5, -0.5, 1, -1])));
  assert.deepEqual([0, 1, 2, 3, 4].map((i) => back.readInt16LE(i * 2)), [0, 16384, -16383, 32767, -32767]);
  assert.equal(resample(new Float32Array(48000), 48000).length, RATE);
  assert.equal(resample(new Float32Array(1600), RATE).length, 1600);
  for (const bad of ['', 'not base64!', 'AA==', 'A'.repeat(3e6)]) assert.throws(() => pcmFromBase64(bad), (e) => e.status === 400, bad.slice(0, 10));
});

test('降采样接着上一块算：麦克风一块 128 个样本送来，和整段一次降出来的一样，块和块之间不丢样本', async () => {
  const { Resampler, resample } = await listen();
  for (const from of [48000, 44100, 22050]) {
    const input = Float32Array.from({ length: from }, (_, i) => Math.sin((2 * Math.PI * 440 * i) / from));
    const whole = resample(input, from);
    const rs = new Resampler(from);
    const parts = [];
    for (let i = 0; i < input.length; i += 128) parts.push(...rs.push(input.subarray(i, i + 128)));
    assert.equal(parts.length, whole.length, `${from}：样本数`);
    assert.ok(Math.abs(parts.length - RATE) <= 1, `${from}：一秒是 ${parts.length} 个`);
    let worst = 0;
    for (let i = 0; i < whole.length; i++) worst = Math.max(worst, Math.abs(parts[i] - whole[i]));
    assert.ok(worst < 1e-5, `${from}：最大差 ${worst}`);
  }
});

/** 假的浏览器麦克风：没有 AudioWorklet，走 ScriptProcessor；feed(样本) 就像麦克风送来一块 */
function fakeBrowser(t, hearStatus = 200) {
  const state = { opened: 0, stopped: 0, closed: 0, posts: 0, nodes: [] };
  const track = { stop: () => { state.stopped++; } };
  const g = globalThis;
  const saved = { navigator: Object.getOwnPropertyDescriptor(g, 'navigator'), AudioContext: g.AudioContext, fetch: g.fetch, btoa: g.btoa };
  Object.defineProperty(g, 'navigator', { value: { mediaDevices: { getUserMedia: async () => { state.opened++; return { getTracks: () => [track] }; } } }, configurable: true, writable: true });
  g.AudioContext = class {
    constructor() { this.sampleRate = 48000; this.state = 'running'; this.audioWorklet = { addModule: async () => { throw new Error('没有'); } }; this.destination = {}; }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { const n = { connect: (x) => x, disconnect() {}, onaudioprocess: null }; state.nodes.push(n); return n; }
    createGain() { return { gain: {}, connect: (x) => x }; }
    close() { state.closed++; return Promise.resolve(); }
  };
  g.fetch = async () => { state.posts++; return new Response(JSON.stringify(hearStatus === 200 ? { text: '你好' } : { error: '服务器的听写服务还没起来' }), { status: hearStatus }); };
  t.after(() => { if (saved.navigator) Object.defineProperty(g, 'navigator', saved.navigator); else delete g.navigator; g.AudioContext = saved.AudioContext; g.fetch = saved.fetch; });
  // 0.3 秒安静、1 秒说话、1 秒安静，按 48kHz 一块 4096 送
  state.speak = () => {
    const sr = 48000, all = new Float32Array(sr * 2.3);
    for (let i = sr * 0.3; i < sr * 1.3; i++) all[i] = 0.3 * Math.sin(i / 7);
    for (let i = 0; i < all.length; i += 4096) for (const n of state.nodes) n.onaudioprocess && n.onaudioprocess({ inputBuffer: { getChannelData: () => all.subarray(i, i + 4096) } });
  };
  return state;
}

test('麦克风整页共用：通话拿着时，一句一句听不会重新拿麦克风；都放开了才关', async (t) => {
  const fake = fakeBrowser(t);
  const { holdMic, createListener } = await import(`${pathToFileURL(path.join(ROOT, 'frontend-src', 'listen.js')).href}?share`);
  const release = await holdMic();
  const got = [];
  for (const n of [1, 2]) {
    const l = createListener({ endMs: 500, onText: (x) => got.push(`${n}:${x}`) });
    assert.equal(await l.start(), true);
    fake.speak();
    l.stop();
  }
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, ['1:你好', '2:你好']);
  assert.equal(fake.opened, 1, '只拿了一次麦克风');
  assert.equal(fake.stopped, 0, '通话还拿着，没关');
  release();
  await new Promise((r) => setTimeout(r, 0));
  assert.equal(fake.stopped, 1);
  assert.equal(fake.closed, 1);
});

test('服务器听写回 503：报 down，页面五分钟内不再交给服务器', async (t) => {
  const fake = fakeBrowser(t, 503);
  const { createListener, hearUp } = await import(`${pathToFileURL(path.join(ROOT, 'frontend-src', 'listen.js')).href}?down`);
  const errors = [];
  const l = createListener({ endMs: 500, onError: (code) => errors.push(code) });
  await l.start();
  fake.speak();
  l.stop();
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(errors, ['down']);
  assert.equal(hearUp(), false);
});

test('通话静音释放麦克风，解除静音重新打开，挂断后再次释放', async (t) => {
  const fake = fakeBrowser(t);
  globalThis.window = { AudioContext: globalThis.AudioContext };
  t.after(() => { delete globalThis.window; });
  const { setupCall } = await import(pathToFileURL(path.join(ROOT, 'frontend-src', 'call.js')).href);
  const button = new EventTarget();
  const controls = new Map();
  const overlay = Object.assign(new EventTarget(), {
    dataset: {},
    querySelector(selector) {
      if (!controls.has(selector)) controls.set(selector, Object.assign(new EventTarget(), { setAttribute() {} }));
      return controls.get(selector);
    },
  });
  const click = (element) => element.dispatchEvent(new Event('click'));
  const settle = () => new Promise(setImmediate);
  const call = setupCall({ button, overlay, server: () => true, interrupt() {} });
  t.after(() => call.hangUp());
  click(button);
  await settle();
  assert.equal(fake.opened, 1);
  click(controls.get('.call-mic'));
  await settle();
  assert.equal(overlay.dataset.phase, 'paused');
  assert.equal(fake.stopped, 1);
  click(controls.get('.call-mic'));
  await settle();
  assert.equal(overlay.dataset.phase, 'listening');
  assert.equal(fake.opened, 2);
  click(controls.get('.call-end'));
  await settle();
  assert.equal(fake.stopped, 2);
});

test('取消已经停止录音的听写，迟到的结果不会再写回', async (t) => {
  const fake = fakeBrowser(t);
  const { createListener } = await listen();
  let answer, signal;
  globalThis.fetch = (_, options) => {
    signal = options.signal;
    return new Promise((resolve) => { answer = resolve; });
  };
  const got = [];
  const idle = Promise.withResolvers();
  const listener = createListener({ endMs: 500, onText: (x) => got.push(x), onIdle: idle.resolve });
  assert.equal(await listener.start(), true);
  fake.speak();
  listener.stop();
  listener.abort();
  answer(new Response('{"text":"不写回"}'));
  await idle.promise;
  assert.equal(signal.aborted, true);
  assert.deepEqual(got, []);
});

test('服务器听写回过 503 之后五分钟里当它停了（页面退回浏览器自带的识别），之后再试', async () => {
  const { hearUp, markHearDown } = await listen();
  const now = Date.now();
  assert.equal(hearUp(now), true);
  markHearDown(now);
  assert.equal(hearUp(now + 60e3), false);
  assert.equal(hearUp(now + 5 * 60e3), true);
});

/** 假的听写服务：回收到了多少个样本 */
function fakeService(socket, handler = (body) => ({ text: `收到${body.length / 2}个样本`, lang: 'zh', emotion: 'neutral' })) {
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const out = handler(Buffer.concat(chunks), req);
      res.writeHead(out.status || 200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    });
  });
  return new Promise((r) => server.listen(socket, () => r(server)));
}

test('它这边的听写客户端：拿回字；服务出错、没起来都给出明白的错误和状态码', async () => {
  const socket = pipeName('client');
  const server = await fakeService(socket, (body, req) => (body.length === 4 ? { status: 500, error: '坏了' } : { text: req.url, lang: 'en' }));
  try {
    const hear = hearClient(socket);
    assert.deepEqual(await hear(Buffer.alloc(32000)), { text: '/hear', lang: 'en', emotion: '' });
    await assert.rejects(hear(Buffer.alloc(4)), (e) => /听写出错：坏了/.test(e.message) && e.status === 502);
  } finally { server.close(); }
  await assert.rejects(hearClient(pipeName('none'))(Buffer.alloc(4)), (e) => /还没起来/.test(e.message) && e.status === 503);
});

async function startMind(extra) {
  const store = startTestStore();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-hear-mind-'));
  const port = 18100 + Math.floor(Math.random() * 800);
  const child = spawn(process.execPath, ['server.js'], { cwd: ROOT, env: { ...process.env, ...store.env, GM_ACCOUNT_ID: String(900 + Math.floor(Math.random() * 90)), MEMORY_DATA_DIR: dir, PORT: String(port), HEAR_SOCKET: '', ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let out = '';
    child.stdout.on('data', (c) => { out += c; const m = /http:\/\/localhost:(\d+)/.exec(out); if (m) resolve(`http://localhost:${m[1]}`); });
    child.once('exit', (code) => reject(new Error(`server.js 退出了：${code}`)));
  });
  const call = async (p, body) => {
    const res = await fetch(url + p, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {});
    return { status: res.status, body: await res.json() };
  };
  return { url, call, async stop() { child.kill(); await new Promise((r) => child.once('exit', r)); await store.stop(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('/api/hear：服务器能听写时页面知道（config.hear），一句话转成字；格式不对回 400；没装听写回 503', async () => {
  const socket = pipeName('mind');
  const server = await fakeService(socket);
  const mind = await startMind({ HEAR_SOCKET: socket }).catch((e) => { server.close(); throw e; });
  try {
    assert.equal((await mind.call('/api/config')).body.hear, true);
    const ok = await mind.call('/api/hear', { pcm: pcm(new Float32Array(RATE)).toString('base64') });
    assert.deepEqual(ok, { status: 200, body: { text: `收到${RATE}个样本`, lang: 'zh' } });
    assert.equal((await mind.call('/api/hear', { pcm: '不是声音' })).status, 400);
  } finally { await mind.stop(); server.close(); }
  // 一个它同时最多交两句给共用的听写服务，多的回 429
  const slowSocket = pipeName('slow');
  const slow = await fakeService(slowSocket);
  const stall = [];
  let hold = true; // 先压着不回，看第三句会不会被拒；放开以后来的直接回
  slow.removeAllListeners('request');
  slow.on('request', (req, res) => {
    const answer = () => res.writeHead(200, { 'content-type': 'application/json' }).end('{"text":"好","lang":"zh"}');
    req.resume();
    req.on('end', () => (hold ? stall.push(answer) : answer()));
  });
  const busy = await startMind({ HEAR_SOCKET: slowSocket }).catch((e) => { slow.close(); throw e; });
  try {
    const one = { pcm: pcm(new Float32Array(RATE)).toString('base64') };
    const first = [busy.call('/api/hear', one), busy.call('/api/hear', one)];
    for (let t = 0; stall.length < 2; t++) { if (t > 150) throw new Error(`只到了 ${stall.length} 句`); await new Promise((r) => setTimeout(r, 20)); }
    assert.equal((await busy.call('/api/hear', one)).status, 429);
    hold = false;
    for (const go of stall.splice(0)) go();
    for (const r of await Promise.all(first)) assert.deepEqual(r, { status: 200, body: { text: '好', lang: 'zh' } });
    assert.equal((await busy.call('/api/hear', one)).status, 200, '回来以后又能交了');
  } finally { hold = false; stall.splice(0).forEach((go) => go()); await busy.stop(); slow.close(); }
  const bare = await startMind({});
  try {
    assert.equal((await bare.call('/api/config')).body.hear, false);
    const r = await bare.call('/api/hear', { pcm: pcm(new Float32Array(10)).toString('base64') });
    assert.equal(r.status, 503);
    assert.match(r.body.error, /没装听写/);
  } finally { await bare.stop(); }
});

test('请求体按字节收齐再解：被切在两块之间的汉字不变成乱码；坏 JSON 回 400', async () => {
  const mind = await startMind({});
  try {
    const body = Buffer.from(JSON.stringify({ name: '你好世界' }));
    const cut = body.indexOf(Buffer.from('好')) + 1; // 切在“好”的三个字节中间
    const port = new URL(mind.url).port;
    const send = (parts) => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: '/api/ui', method: 'POST', headers: { host: `localhost:${port}`, 'content-type': 'application/json', 'content-length': parts.reduce((n, p) => n + p.length, 0) } }, (res) => {
        let out = ''; res.setEncoding('utf8'); res.on('data', (c) => { out += c; }); res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(out) }));
      });
      req.on('error', reject);
      (async () => { for (const p of parts) { req.write(p); await new Promise((r) => setTimeout(r, 30)); } req.end(); })();
    });
    const r = await send([body.subarray(0, cut), body.subarray(cut)]);
    assert.equal(r.body.name, '你好世界');
    assert.equal((await send([Buffer.from('{坏的')])).status, 400);
  } finally { await mind.stop(); }
});

const installed = hearInstalled(ROOT);
test('真的听写（装了 tools/hear 才测）：静音、噪声回空字；有 HEAR_TEST_WAV 时认出里面的话', { skip: !installed && '没装 tools/hear' }, async () => {
  const hearing = createLocalHearing({ runtimeRoot: path.join(ROOT, 'tools', 'hear'), modelRoot: path.join(ROOT, 'tools', 'hear', 'models') });
  assert.deepEqual(await hearing.hear(Buffer.alloc(RATE * 2 * 3)), { text: '', lang: '', emotion: '' });
  let seed = 7;
  const noise = Float32Array.from({ length: RATE * 3 }, () => { seed = (seed * 16807) % 2147483647; return (seed / 2147483647 - 0.5) * 0.05; });
  assert.equal((await hearing.hear(pcm(noise))).text, '');
  await assert.rejects(hearing.hear(Buffer.alloc(RATE * 2 * 61)), (e) => e.status === 413);
  if (process.env.HEAR_TEST_WAV) {
    const sherpa = require(path.join(ROOT, 'tools', 'hear', 'node_modules', 'sherpa-onnx-node'));
    const wave = sherpa.readWave(process.env.HEAR_TEST_WAV);
    const padded = new Float32Array(wave.samples.length + RATE * 2);
    padded.set(wave.samples, RATE);
    const r = await hearing.hear(pcm(padded));
    assert.ok(r.text.length > 3, r.text);
    console.log('听写结果：', r);
  }
});
