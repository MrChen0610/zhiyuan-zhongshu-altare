'use strict';
// 测试用的存储：临时目录里一个 SQLite 文件（和本机版同一种），用完即删。
// server.js 子进程通过 GM_STORE 打开同一个文件。

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { openStore } = require('../../src/local-store');

function startTestStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-store-'));
  const file = path.join(dir, 'store.sqlite');
  const client = openStore(file);
  let stopped = false;
  return {
    client,
    env: { GM_STORE: file },
    async stop() {
      if (stopped) return;
      stopped = true;
      try { client.close(); } catch { /* 已经关了 */ }
      // Windows 上 SQLite 关掉后文件句柄偶尔要晚一点才释放，立刻删会 EBUSY；重试几次
      for (let i = 0; i < 30; i++) {
        try { fs.rmSync(dir, { recursive: true, force: true }); return; } catch (err) {
          if (err && err.code !== 'EBUSY' && err.code !== 'EPERM' && err.code !== 'ENOTEMPTY') throw err;
          await new Promise((r) => setTimeout(r, 100));
        }
      }
      // 清理失败不该让测试结果变红：留下临时目录即可
      console.warn(`[test] 临时数据目录没删掉：${dir}`);
    },
  };
}

module.exports = { startTestStore };
