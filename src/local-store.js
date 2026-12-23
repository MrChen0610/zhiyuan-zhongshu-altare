'use strict';
// 本机版的存储：一个 SQLite 文件（Node 自带的 node:sqlite），按“集合 + 编号 → 一份 JSON”存。
// 只做它用到的几样：存、取、删、按前缀列出。几个它（几个进程）同时打开同一个文件也没问题（WAL）。
// 接口和服务器上用的数据库客户端一样（get / put / del / list / ensureCollection），上层代码不用分两套。

const fs = require('node:fs');
const path = require('node:path');
// 有的 Node 版本载入 node:sqlite 时会打一行“实验性功能”的警告；只压掉这一行，别的警告照常
const emitWarning = process.emitWarning;
process.emitWarning = (warning, ...rest) => (String(warning).includes('SQLite') ? undefined : emitWarning.call(process, warning, ...rest));
let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } finally { process.emitWarning = emitWarning; }

const END = '￿'; // 按前缀列出时的上界

function openStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 10000; PRAGMA synchronous = NORMAL;');
  db.exec(`CREATE TABLE IF NOT EXISTS docs (
    collection TEXT NOT NULL,
    id TEXT NOT NULL,
    data TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (collection, id)
  ) WITHOUT ROWID`);
  const q = {
    get: db.prepare('SELECT data, updated_at FROM docs WHERE collection = ? AND id = ?'),
    put: db.prepare(`INSERT INTO docs (collection, id, data, updated_at) VALUES (?, ?, ?, ?)
      ON CONFLICT (collection, id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`),
    del: db.prepare('DELETE FROM docs WHERE collection = ? AND id = ?'),
    list: db.prepare('SELECT id, data, updated_at FROM docs WHERE collection = ? AND id >= ? AND id < ? ORDER BY id'),
    ids: db.prepare('SELECT id, updated_at FROM docs WHERE collection = ? AND id >= ? AND id < ? ORDER BY id'),
    collections: db.prepare('SELECT DISTINCT collection AS name FROM docs ORDER BY collection'),
  };
  const doc = (id, row) => ({ id, data: JSON.parse(row.data), updatedAt: row.updated_at });
  let closed = false;

  return {
    file,
    async ensureCollection(name) { return name; }, // 集合不用事先建
    async listCollections() { return q.collections.all(); },
    async get(collection, id) {
      const row = q.get.get(collection, String(id));
      return row ? doc(String(id), row) : null;
    },
    async put(collection, id, data) {
      const at = Date.now();
      q.put.run(collection, String(id), JSON.stringify(data === undefined ? null : data), at);
      return { id: String(id), data, updatedAt: at };
    },
    async del(collection, id) { return q.del.run(collection, String(id)).changes > 0; },
    /** 按编号前缀列出（按编号排序）；summary 为 true 时只要编号，不读内容。 */
    async list(collection, { prefix = '', summary = false } = {}) {
      const from = String(prefix);
      const to = from + END;
      if (summary) return q.ids.all(collection, from, to).map((row) => ({ id: row.id, updatedAt: row.updated_at }));
      return q.list.all(collection, from, to).map((row) => doc(row.id, row));
    },
    close() { if (!closed) { closed = true; db.close(); } },
  };
}

module.exports = { openStore };
