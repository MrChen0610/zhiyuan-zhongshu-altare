// 给网页截图：在后台开一个全新的无头浏览器（没有用户的登录和 Cookie）打开网址，只截那个网页。
// 浏览器的每一个请求（跳转、图片、脚本）都先经过本地的守门代理，本机和内网地址一律拦下。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const net = require('net');
const dns = require('dns').promises;
const { execFile } = require('child_process');
const { isPrivateAddress } = require('./web');

const SNAPSHOT = { width: 1280, height: 1600, waitMs: 6000, timeoutMs: 40000 };
const BROWSERS = [
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/snap/bin/chromium', '/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
];

function findBrowser() {
  // 装在别处的可以用环境变量指过来；Windows 上只给自己装的 Chrome 在用户目录下
  const extra = [process.env.GM_BROWSER, process.env.CHROME_PATH,
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Microsoft', 'Edge', 'Application', 'msedge.exe')].filter(Boolean);
  return [...extra, ...BROWSERS].find((p) => { try { return fs.statSync(p).isFile(); } catch { return false; } }) || null;
}

/** 解析出一个公网地址；有任何一个是本机或内网就拒绝。连的就是检查过的这个地址，防止解析结果被偷换。 */
async function publicAddress(host, lookup = dns.lookup) {
  const bare = String(host).replace(/^\[|\]$/g, '');
  const addresses = net.isIP(bare) ? [bare] : (await lookup(bare, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('不能访问本机或内网地址');
  return addresses[0];
}

/** 守门代理：浏览器所有流量都走这里。 */
function startGuard(lookup) {
  const server = http.createServer(async (req, res) => {
    // 普通 http 请求：req.url 是完整网址
    try {
      const url = new URL(req.url);
      if (url.protocol !== 'http:') throw new Error('只转发 http');
      const ip = await publicAddress(url.hostname, lookup);
      const up = http.request({ host: ip, port: url.port || 80, path: url.pathname + url.search, method: req.method, headers: { ...req.headers, host: url.host } }, (r) => {
        res.writeHead(r.statusCode, r.headers);
        r.pipe(res);
      });
      up.on('error', () => res.destroy());
      req.pipe(up);
    } catch {
      res.writeHead(403).end();
    }
  });
  // https：CONNECT host:port
  server.on('connect', async (req, socket, head) => {
    socket.on('error', () => {});
    try {
      const m = String(req.url).match(/^\[?([^\]]+?)\]?:(\d+)$/);
      if (!m) throw new Error('地址不对');
      const [, host, port] = m;
      const ip = await publicAddress(host, lookup);
      const up = net.connect(Number(port), ip, () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n');
        if (head && head.length) up.write(head);
        up.pipe(socket);
        socket.pipe(up);
      });
      up.on('error', () => socket.destroy());
      socket.on('close', () => up.destroy());
    } catch {
      socket.end('HTTP/1.1 403 Forbidden\r\n\r\n');
    }
  });
  // 截完就把所有连接都断掉，不留尾巴
  const sockets = new Set();
  server.on('connection', (s) => { sockets.add(s); s.on('close', () => sockets.delete(s)); });
  const close = server.close.bind(server);
  server.close = () => { for (const s of sockets) s.destroy(); return close(); };
  return new Promise((resolve) => { server.listen(0, '127.0.0.1', () => resolve(server)); });
}

function run(file, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout, windowsHide: true }, (err, _out, stderr) => {
      if (err) reject(new Error(`截网页失败：${String(stderr || err.message).slice(0, 200)}`));
      else resolve();
    });
  });
}

/** 截一张网页，返回 PNG。 */
async function snapshotPage(href, { lookup = dns.lookup, browser = findBrowser(), runBrowser = run } = {}) {
  const url = new URL(String(href));
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('只能打开 http 或 https 网址');
  await publicAddress(url.hostname, lookup);
  if (!browser) throw new Error('这台电脑上没找到 Edge 或 Chrome，没法截网页');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'growing-memory-page-'));
  const shot = path.join(dir, 'shot.png');
  const guard = await startGuard(lookup);
  try {
    await runBrowser(browser, [
      ...(process.env.BROWSER_NO_SANDBOX === '1' ? ['--no-sandbox'] : []), // 容器里没有沙箱可用；隔离靠容器本身
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      `--user-data-dir=${path.join(dir, 'profile')}`,
      `--proxy-server=http://127.0.0.1:${guard.address().port}`, '--proxy-bypass-list=<-loopback>',
      `--window-size=${SNAPSHOT.width},${SNAPSHOT.height}`, `--virtual-time-budget=${SNAPSHOT.waitMs}`,
      `--screenshot=${shot}`, url.href,
    ], SNAPSHOT.timeoutMs);
    if (!fs.existsSync(shot)) throw new Error('截网页失败：浏览器没有生成图片');
    return fs.readFileSync(shot);
  } finally {
    guard.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

module.exports = { snapshotPage, publicAddress, startGuard, findBrowser, SNAPSHOT };
