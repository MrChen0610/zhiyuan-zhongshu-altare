'use strict';

const fs = require('node:fs');
const path = require('node:path');

const MANIFEST = 'asset-build.json';

function createAssetUrls({ id, paths }) {
  if (!/^[\w.-]+-[a-f0-9]{20}$/.test(id) || !Array.isArray(paths)) throw new Error('静态资源清单无效，请重新构建');
  const prefix = `/assets/${id}`;
  const available = new Set(paths);
  const version = (url) => available.has(url.split(/[?#]/, 1)[0]) ? `${prefix}${url}` : url;
  return {
    prefix,
    resolve(pathname) {
      if (!pathname.startsWith('/assets/')) return pathname;
      if (!pathname.startsWith(`${prefix}/`)) return null;
      const file = pathname.slice(prefix.length);
      return available.has(file) ? file : null;
    },
    rewrite(text) {
      // 只改清单中存在的站内文件。API、站外链接和相对引用保持原样。
      return text.replace(/(["'`])(\/[^\s"'`]+)\1/g, (_, quote, url) => `${quote}${version(url)}${quote}`)
        .replace(/(url\(\s*)(\/[^\s"'`()]+)(\s*\))/g, (_, open, url, close) => `${open}${version(url)}${close}`);
    },
  };
}

function readAssetUrls(publicDir) {
  return createAssetUrls(JSON.parse(fs.readFileSync(path.join(publicDir, MANIFEST), 'utf8')));
}

// 长期运行的进程（start.js / server.js）用这个：每次取用时检查 asset-build.json 有没有变，
// 变了就重新读取清单。否则重新构建前端（node build.js）后旧进程还拿着旧版本号，
// 磁盘上的新 index.html 引用的 /assets/<新版本>/style.css 会被旧进程判成 404，页面整个没有样式。
function liveAssetUrls(publicDir) {
  const file = path.join(publicDir, MANIFEST);
  let stamp = '';
  let current = null;
  return function assets() {
    try {
      const stat = fs.statSync(file);
      const next = `${stat.mtimeMs}:${stat.size}`;
      if (!current || next !== stamp) {
        const parsed = createAssetUrls(JSON.parse(fs.readFileSync(file, 'utf8')));
        current = parsed;
        stamp = next;
      }
    } catch (err) {
      if (!current) throw err;
      // 清单正在被重写或暂时读不到：继续用上一份可用的，不让请求直接失败
    }
    return current;
  };
}

module.exports = { createAssetUrls, readAssetUrls, liveAssetUrls, MANIFEST };
