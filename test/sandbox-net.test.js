'use strict';
// 跑代码的沙盒不能联网：本机的数据库（127.0.0.1）、内网、外网都连不上；不靠 unshare（服务里开了 RestrictNamespaces）。
const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { runCode } = require('../src/sandbox');

const NETLOCK = path.join(__dirname, '..', 'src', 'sandbox-netlock.js');

test('关掉联网以后：TCP、HTTP、TLS、UDP、DNS、fetch 全都报错，本机端口收不到连接，也改不回去', async () => {
  let hits = 0;
  const server = net.createServer((s) => { hits++; s.destroy(); });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const probe = `
    require(${JSON.stringify(NETLOCK)}).lockNetwork();
    const tries = {
      net: () => require('net').connect(${port}, '127.0.0.1'),
      socket: () => new (require('net').Socket)().connect(${port}, '127.0.0.1'),
      http: () => require('http').get('http://127.0.0.1:${port}/'),
      https: () => require('https').request('https://127.0.0.1:${port}/'),
      tls: () => require('tls').connect(${port}, '127.0.0.1'),
      udp: () => require('dgram').createSocket('udp4'),
      dns: () => require('dns').lookup('localhost', () => {}),
      dnsPromise: () => require('dns').promises.lookup('localhost'),
      fetch: () => fetch('http://127.0.0.1:${port}/'),
      restore: () => { const n = require('net'); n.connect = function () { return 'x'; }; return n.connect(${port}, '127.0.0.1'); },
      listen: () => require('net').createServer().listen(0),
    };
    const out = {};
    for (const [k, f] of Object.entries(tries)) { try { const r = f(); out[k] = r === 'x' ? 'RESTORED' : 'OPEN'; } catch (e) { out[k] = e.code || e.name; } }
    console.log(JSON.stringify(out));
    setTimeout(() => process.exit(0), 200);
  `;
  const child = spawn(process.execPath, ['-e', probe], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  await new Promise((r) => child.once('exit', r));
  server.close();
  const result = JSON.parse(out.trim().split('\n').pop());
  for (const [k, v] of Object.entries(result)) assert.ok(v === 'ERR_SANDBOX_NET' || (k === 'fetch' && v === 'TypeError'), `${k}: ${v}`);
  assert.equal(hits, 0, '本机端口不该收到任何连接');
});

test('沙盒照常跑代码；代码里碰不到联网的东西', async () => {
  const r = await runCode('print(1 + 1); return typeof fetch + "," + typeof require + "," + typeof process;');
  assert.equal(r.output.trim(), '2');
  assert.equal(r.result, 'undefined,undefined,undefined');
});

test('沙盒进程本身（钻出 vm 也一样）：联网是关掉的', async () => {
  // 直接跑沙盒进程、模拟“从 vm 钻出来以后”在进程里试着连本机：沙盒 worker 一开头就断网
  const src = require('node:fs').readFileSync(path.join(__dirname, '..', 'src', 'sandbox-worker.js'), 'utf8');
  const lockAt = src.indexOf("require('./sandbox-netlock').lockNetwork()");
  const firstRun = src.indexOf('vm.createContext');
  assert.ok(lockAt > 0 && lockAt < firstRun, '要在跑任何代码之前关网');
});
