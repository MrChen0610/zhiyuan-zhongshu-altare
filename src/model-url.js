// 用户配置的外部接口使用的 HTTP 客户端，查验域名及实际连接地址。
'use strict';

const dns = require('dns');
const http = require('http');
const https = require('https');
const net = require('net');

const { blockedAddress } = require('./ip-guard');
const allowPrivateByDefault = () => false;

function hostnameOf(value) {
  const parsed = value instanceof URL ? value : new URL(String(value));
  return parsed.hostname.replace(/^\[|\]$/g, '').replace(/\.+$/, '').toLowerCase();
}

async function assertPublicModelUrl(value, { lookup = dns.promises.lookup, allowPrivate = allowPrivateByDefault() } = {}) {
  if (allowPrivate) return;
  const hostname = hostnameOf(value);
  if (hostname === 'localhost' || hostname.endsWith('.localhost') || blockedAddress(hostname)) {
    throw new Error('接口地址不能指向本机、内网、链路本地或保留地址');
  }
  let addresses;
  try {
    addresses = await lookup(hostname, { all: true, verbatim: true });
  } catch {
    throw new Error('接口地址的域名无法解析');
  }
  if (!Array.isArray(addresses) || !addresses.length) throw new Error('接口地址的域名无法解析');
  if (addresses.some((entry) => blockedAddress(typeof entry === 'string' ? entry : entry.address))) {
    throw new Error('接口地址不能解析到本机、内网、链路本地或保留地址');
  }
}

/**
 * 连接时再查一次：真正连的那个地址也不能是本机、内网（防 DNS 先给公网地址过检查、连的时候换成内网地址）。
 * 给 http.request 的 lookup 用；Node 开了 autoSelectFamily 时会要 all。
 */
function guardedLookup(base = dns.lookup) {
  return (hostname, options, callback) => {
    const opts = typeof options === 'function' ? {} : (typeof options === 'number' ? { family: options } : options || {});
    const cb = typeof options === 'function' ? options : callback;
    base(hostname, { ...opts, all: true }, (err, addresses) => {
      if (err) return cb(err);
      const list = Array.isArray(addresses) ? addresses : [{ address: addresses, family: net.isIP(addresses) }];
      if (!list.length || list.some((a) => blockedAddress(a.address))) {
        return cb(Object.assign(new Error('接口地址不能解析到本机、内网、链路本地或保留地址'), { code: 'EBLOCKED' }));
      }
      if (opts.all) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  };
}

/**
 * 先查地址，连的时候再查一次，不跟随任何跳转（3xx 原样返回，调用方拒绝）。
 * 返回和 fetch 的 Response 用得上的那几样：status、ok、headers、text()、arrayBuffer()。
 */
async function accountFetch(url, { method = 'GET', headers = {}, body, signal, maxBytes = 64 * 1024 * 1024, lookup, allowPrivate = allowPrivateByDefault() } = {}) {
  const u = new URL(String(url));
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('接口地址只能使用 http/https');
  await assertPublicModelUrl(u, { allowPrivate, ...(lookup ? { lookup: (h, o) => new Promise((ok, no) => lookup(h, o, (e, a) => (e ? no(e) : ok(a)))) } : {}) });
  const mod = u.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = mod.request(u, { method, headers, signal, ...(allowPrivate ? (lookup ? { lookup } : {}) : { lookup: guardedLookup(lookup) }) }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size > maxBytes) req.destroy(new Error('模型接口返回的内容太大')); else chunks.push(c); });
      res.on('error', reject);
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        resolve({ status: res.statusCode, ok: res.statusCode >= 200 && res.statusCode < 300, headers: res.headers, text: async () => buf.toString('utf8'), arrayBuffer: async () => buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length) });
      });
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : body);
  });
}

module.exports = { accountFetch, assertPublicModelUrl, blockedAddress, guardedLookup };
