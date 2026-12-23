// 判断一个 IP 是不是本机、内网、链路本地、保留地址：上网（web.js、snapshot.js）用，自己填的模型地址也用。
// IPv6 里藏着的 IPv4 也认：::ffff:7f00:1（URL 会把 [::ffff:127.0.0.1] 规范成这样）、NAT64、6to4、老的兼容写法。
'use strict';

const net = require('net');

function ipv4Bytes(address) {
  if (net.isIP(address) !== 4) return null;
  const bytes = address.split('.').map(Number);
  return bytes.length === 4 && bytes.every((n) => Number.isInteger(n) && n >= 0 && n <= 255) ? bytes : null;
}

function ipv6Words(address) {
  let text = String(address || '').toLowerCase().replace(/^\[|\]$/g, '').split('%')[0];
  if (net.isIP(text) !== 6) return null;
  const dotted = text.match(/(?:^|:)(\d+\.\d+\.\d+\.\d+)$/);
  if (dotted) {
    const bytes = ipv4Bytes(dotted[1]);
    if (!bytes) return null;
    text = text.slice(0, -dotted[1].length) + `${((bytes[0] << 8) | bytes[1]).toString(16)}:${((bytes[2] << 8) | bytes[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const missing = 8 - left.length - right.length;
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null;
  const words = [...left, ...Array(missing).fill('0'), ...right].map((word) => Number.parseInt(word || '0', 16));
  return words.length === 8 && words.every((word) => Number.isInteger(word) && word >= 0 && word <= 0xffff) ? words : null;
}

function blockedIpv4(bytes) {
  const [a, b, c] = bytes;
  return a === 0 // 0.0.0.0/8
    || a === 10
    || a === 127
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && c === 0) // 192.0.0.0/24（协议保留）
    || (a === 198 && (b === 18 || b === 19)) // 198.18.0.0/15（测试网段，常被内网用）
    || a >= 224; // 组播、240/4 保留、广播
}

function blockedAddress(address) {
  const raw = String(address || '').replace(/^\[|\]$/g, '').split('%')[0];
  const v4 = ipv4Bytes(raw);
  if (v4) return blockedIpv4(v4);
  const words = ipv6Words(raw);
  if (!words) return false;
  if (words.every((word) => word === 0)) return true; // ::
  if (words.slice(0, 7).every((word) => word === 0) && words[7] === 1) return true; // ::1
  if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 组播
  // 64:ff9b::/96（NAT64）和 ::/96（老的 IPv4 兼容写法）里藏着的 IPv4
  if ((words[0] === 0x64 && words[1] === 0xff9b && words.slice(2, 6).every((w) => w === 0)) || words.slice(0, 6).every((w) => w === 0)) {
    return blockedIpv4([words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff]);
  }
  // 2002::/16（6to4）里藏着的 IPv4
  if (words[0] === 0x2002) return blockedIpv4([words[1] >> 8, words[1] & 0xff, words[2] >> 8, words[2] & 0xff]);
  // IPv4-mapped IPv6（例如 ::ffff:127.0.0.1）。
  if (words.slice(0, 5).every((word) => word === 0) && words[5] === 0xffff) {
    return blockedIpv4([words[6] >> 8, words[6] & 0xff, words[7] >> 8, words[7] & 0xff]);
  }
  return false;
}

module.exports = { blockedAddress, ipv4Bytes, ipv6Words };
