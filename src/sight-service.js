// 看图服务：只开一个，几个它共用（模型只占一份内存，一次只看一张）。
// start.js 把它开起来，只听一个本机私有套接字（MIND 同一个目录），它们把图片字节发过来，拿回看到的东西。
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createLocalSight } = require('./see-local');

const SOCKET = process.env.VISION_SOCKET;
if (!SOCKET) { console.error('缺少 VISION_SOCKET'); process.exit(1); }
const ROOT = path.join(__dirname, '..');
const MAX = 12e6;

const sight = createLocalSight({
  runtimeRoot: path.join(ROOT, 'tools', 'embed'),
  modelRoot: process.env.VISION_MODEL_DIR || path.join(ROOT, 'tools', 'vision', 'models'),
  caption: process.env.VISION_CAPTION !== '0',
  threads: Number(process.env.VISION_THREADS) || undefined,
});

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || (req.url !== '/see' && req.url !== '/read')) { res.writeHead(404).end(); return; }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size > MAX) { res.writeHead(413).end(); req.destroy(); } else chunks.push(c); });
  req.on('end', async () => {
    if (res.writableEnded) return;
    try {
      const out = req.url === '/read' ? await sight.read(Buffer.concat(chunks)) : await sight.see(Buffer.concat(chunks));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: err.message }));
    }
  });
});
if (process.platform !== 'win32') try { fs.unlinkSync(SOCKET); } catch { /* 没有旧的 */ }
server.listen(SOCKET, () => {
  if (process.platform !== 'win32') try { fs.chmodSync(SOCKET, 0o600); } catch { /* 目录本身已是私有的 */ }
  console.log('VISION_READY');
});
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { server.close(); sight.unload().finally(() => process.exit(0)); });
// 本机版：启动器没了就跟着退出
const parent = Number(process.env.GM_EXIT_WITH_PID) || 0;
if (parent) setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 5000).unref();
