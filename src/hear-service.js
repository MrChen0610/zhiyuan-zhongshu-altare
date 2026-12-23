// 听写服务：整台机器只开一个，所有它共用（模型只占一份内存，一次认一段）。
// 只听一个本机私有套接字，它们把页面录到的声音（16kHz 单声道 16 位 PCM）发过来，拿回字。
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const { createLocalHearing, RATE, MAX_SECONDS } = require('./hear');

const SOCKET = process.env.HEAR_SOCKET;
if (!SOCKET) { console.error('缺少 HEAR_SOCKET'); process.exit(1); }
const ROOT = path.join(__dirname, '..');
const MAX = MAX_SECONDS * RATE * 2;

const hearing = createLocalHearing({
  runtimeRoot: path.join(ROOT, 'tools', 'hear'),
  modelRoot: process.env.HEAR_MODEL_DIR || path.join(ROOT, 'tools', 'hear', 'models'),
  threads: Number(process.env.HEAR_THREADS) || 2,
});

const server = http.createServer((req, res) => {
  if (req.method !== 'POST' || req.url !== '/hear') { res.writeHead(404).end(); return; }
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size > MAX) { res.writeHead(413, { 'content-type': 'application/json' }).end(JSON.stringify({ error: `一段太长了（最多 ${MAX_SECONDS} 秒）` })); req.destroy(); } else chunks.push(c); });
  req.on('end', async () => {
    if (res.writableEnded) return;
    try {
      const out = await hearing.hear(Buffer.concat(chunks));
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(out));
    } catch (err) {
      res.writeHead(err.status || 500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: err.message }));
    }
  });
});
if (process.platform !== 'win32') try { fs.unlinkSync(SOCKET); } catch { /* 没有旧的 */ }
server.listen(SOCKET, () => {
  if (process.platform !== 'win32') try { fs.chmodSync(SOCKET, 0o600); } catch { /* 目录本身已是私有的 */ }
  console.log('HEAR_READY');
});
for (const sig of ['SIGTERM', 'SIGINT']) process.once(sig, () => { server.close(); process.exit(0); });
// 本机版：启动器没了就跟着退出
const parent = Number(process.env.GM_EXIT_WITH_PID) || 0;
if (parent) setInterval(() => { try { process.kill(parent, 0); } catch { process.exit(0); } }, 5000).unref();
