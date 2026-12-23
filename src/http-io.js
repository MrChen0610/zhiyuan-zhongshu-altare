'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');

const httpError = (status, message) => Object.assign(new Error(message), { status });

async function readJson(req, limit) {
  if (Number(req.headers['content-length']) > limit) {
    req.resume();
    throw httpError(413, '内容太大');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) {
      req.resume();
      throw httpError(413, '内容太大');
    }
    chunks.push(chunk);
  }
  if (!size) return {};
  try { return JSON.parse(Buffer.concat(chunks, size).toString('utf8')); }
  catch { throw httpError(400, '请求不是合法 JSON'); }
}

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.woff2': 'font/woff2',
  '.svg': 'image/svg+xml',
};

async function sendStatic(req, res, root, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw httpError(405, '只支持 GET 和 HEAD');
  let decoded;
  try { decoded = decodeURIComponent(pathname); }
  catch { throw httpError(400, '文件地址不对'); }
  const file = path.resolve(root, `.${decoded}`);
  if (/[\\:\0]/.test(decoded) || !file.startsWith(root + path.sep)) throw httpError(403, '禁止访问');

  const handle = await fs.open(file, 'r').catch((err) => {
    if (['ENOENT', 'ENOTDIR', 'EISDIR'].includes(err.code)) throw httpError(404, '没有这个文件');
    throw err;
  });
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) throw httpError(404, '没有这个文件');
    const etag = `W/"${stat.size.toString(16)}-${stat.mtimeMs.toString(16)}"`;
    res.setHeader('etag', etag);
    // 页面 HTML 不缓存：改完前端重建后刷新就能拿到新页面（静态资源带版本目录，可长期缓存）
    const isHtml = path.extname(file).toLowerCase() === '.html';
    res.setHeader('cache-control', isHtml ? 'no-store' : 'private, no-cache');
    if (!isHtml && req.headers['if-none-match']?.split(',').some((tag) => tag.trim() === etag || tag.trim() === '*')) {
      res.writeHead(304).end();
      return;
    }
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] || 'application/octet-stream',
      'content-length': stat.size,
      'x-content-type-options': 'nosniff',
    });
    if (req.method === 'HEAD') res.end();
    else await pipeline(handle.createReadStream(), res);
  } finally {
    await handle.close();
  }
}

module.exports = { readJson, sendStatic };
