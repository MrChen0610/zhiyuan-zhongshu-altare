// 跑代码的沙盒进程里把联网整个关掉：跑代码用不着网，更不能碰到本机的数据库（127.0.0.1）和内网。
// 不靠 unshare（服务里开了 RestrictNamespaces，用户命名空间开不出来），在 Node 这一层把能连出去的口子都换成报错：
// TCP（net、http、https、http2、tls）、UDP（dgram）、DNS。换上去的不能再改回来。
// Node 25 起的权限模型（--permission 不带 --allow-net）本身就不让联网，这里是所有版本都有的那一层。
'use strict';

function denied(what) {
  return function blocked() {
    throw Object.assign(new Error(`沙盒里不能联网（${what}）`), { code: 'ERR_SANDBOX_NET' });
  };
}
function lock(target, names, what) {
  for (const name of names) {
    if (!target || !(name in target)) continue;
    try { Object.defineProperty(target, name, { value: denied(what), writable: false, configurable: false, enumerable: false }); } catch { /* 已经锁过 */ }
  }
}

function lockNetwork() {
  const net = require('net');
  lock(net, ['connect', 'createConnection', 'createServer'], 'TCP');
  lock(net.Socket.prototype, ['connect'], 'TCP');
  lock(net.Server.prototype, ['listen'], 'TCP');
  const tls = require('tls');
  lock(tls, ['connect', 'createServer'], 'TLS');
  for (const mod of ['http', 'https']) lock(require(mod), ['request', 'get', 'createServer'], mod.toUpperCase());
  try { lock(require('http2'), ['connect', 'createServer', 'createSecureServer'], 'HTTP2'); } catch { /* 没有 http2 */ }
  const dgram = require('dgram');
  lock(dgram, ['createSocket'], 'UDP');
  lock(dgram.Socket.prototype, ['send', 'bind', 'connect'], 'UDP');
  const dns = require('dns');
  const dnsNames = ['lookup', 'lookupService', 'resolve', 'resolve4', 'resolve6', 'resolveAny', 'resolveCname', 'resolveMx', 'resolveNs', 'resolveTxt', 'resolveSrv', 'resolvePtr', 'resolveNaptr', 'resolveSoa', 'resolveCaa', 'reverse'];
  lock(dns, dnsNames, 'DNS');
  lock(dns.promises, dnsNames, 'DNS');
  if (dns.Resolver) lock(dns.Resolver.prototype, dnsNames, 'DNS');
  if (dns.promises && dns.promises.Resolver) lock(dns.promises.Resolver.prototype, dnsNames, 'DNS');
  for (const k of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) {
    try { Object.defineProperty(globalThis, k, { value: undefined, writable: false, configurable: false }); } catch { /* 删不掉就算了 */ }
  }
}

module.exports = { lockNetwork };
