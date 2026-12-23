// 自己排查、自己提改动：它能读自己的代码、看出错记录、跑固定的自检；
// 想改代码只能写成改动申请，用户同意、测试通过才生效，不过就原样退回。
// 管着它安全边界的文件（不访问内网、只从官方下声音、本机才能访问、这个文件自己）它能读，不能提改动。
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const SELFCODE = { readLines: 200, searchHits: 50, maxEdits: 10, maxChars: 20000, errorsKept: 30, testMs: 240e3 };
const READABLE = [/^server\.js$/, /^src\/[\w.-]+\.js$/, /^public\/[\w.-]+\.(js|html|css)$/, /^test\/[\w.-]+\.js$/];
const PROTECTED = new Set(['server.js', 'src/web.js', 'src/snapshot.js', 'src/voicepack.js', 'src/selfcode.js', 'src/browser.js']);

function createSelfcode({ root, data, runTests, initialProposals = null, saveProposals = null }) {
  const errors = [];
  let proposals = Array.isArray(initialProposals) ? initialProposals : [];
  const save = () => { if (saveProposals) saveProposals(proposals.slice(-100)); };

  function clean(rel) {
    const p = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '').trim();
    if (!READABLE.some((r) => r.test(p))) throw new Error(`读不了 ${rel || '（没写）'}：只能看 server.js、src/、public/、test/ 里的代码`);
    const full = path.join(root, p);
    if (!fs.existsSync(full)) throw new Error(`没有 ${p}`);
    return { rel: p, full };
  }

  function files() {
    const out = ['server.js'];
    for (const d of ['src', 'public', 'test']) {
      for (const n of fs.readdirSync(path.join(root, d))) {
        const rel = `${d}/${n}`;
        if (READABLE.some((r) => r.test(rel))) out.push(rel);
      }
    }
    return out.map((rel) => ({ file: rel, lines: fs.readFileSync(path.join(root, rel), 'utf8').split('\n').length, ...(PROTECTED.has(rel) ? { protected: true } : {}) }));
  }

  function read(rel, from = 1, count = SELFCODE.readLines) {
    const { rel: p, full } = clean(rel);
    const lines = fs.readFileSync(full, 'utf8').split('\n');
    const start = Math.max(1, Math.floor(+from || 1));
    const n = Math.min(SELFCODE.readLines, Math.max(1, Math.floor(+count || SELFCODE.readLines)));
    const body = lines.slice(start - 1, start - 1 + n).map((l, i) => `${start + i}\t${l}`).join('\n');
    return { file: p, total: lines.length, from: start, to: Math.min(lines.length, start + n - 1), ...(PROTECTED.has(p) ? { protected: '这个文件管着安全边界，只能看不能改' } : {}), code: body };
  }

  function search(text) {
    const q = String(text || '');
    if (!q.trim()) throw new Error('要写搜什么');
    const hits = [];
    for (const { file } of files()) {
      const lines = fs.readFileSync(path.join(root, file), 'utf8').split('\n');
      lines.forEach((l, i) => { if (hits.length < SELFCODE.searchHits && l.includes(q)) hits.push(`${file}:${i + 1}  ${l.trim().slice(0, 200)}`); });
    }
    return { hits, more: hits.length >= SELFCODE.searchHits };
  }

  function noteError(where, message) {
    errors.push({ at: new Date().toISOString(), where: String(where).slice(0, 80), message: String(message).slice(0, 500) });
    if (errors.length > SELFCODE.errorsKept) errors.shift();
  }
  const recentErrors = () => [...errors];

  /** 写一份改动申请：每处都是“把这段原文换成那段”，原文必须在文件里刚好出现一次。 */
  function propose(edits, why) {
    const list = Array.isArray(edits) ? edits : [];
    if (!list.length) throw new Error('至少要有一处改动');
    if (list.length > SELFCODE.maxEdits) throw new Error(`一次最多 ${SELFCODE.maxEdits} 处`);
    const checked = list.map((e) => {
      const { rel } = clean(e.file);
      if (PROTECTED.has(rel)) throw new Error(`${rel} 管着安全边界，不能提改动；需要的话告诉用户`);
      const find = String(e.find ?? '');
      const replace = String(e.replace ?? '');
      if (!find) throw new Error('find 不能是空的：要写清楚换掉哪段原文');
      if (find.length + replace.length > SELFCODE.maxChars) throw new Error('这一处太长了，拆小一点');
      if (find === replace) throw new Error('find 和 replace 一样，等于没改');
      const n = count(rel, find);
      if (n !== 1) throw new Error(`${rel} 里这段原文出现了 ${n} 次，要刚好一次（多带几行上下文）`);
      return { file: rel, find, replace };
    });
    const p = { id: `p${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`, at: Date.now(), why: String(why || '').slice(0, 1000), edits: checked, status: 'pending' };
    proposals.push(p);
    save();
    return p;
  }
  function count(rel, find) { return fs.readFileSync(path.join(root, rel), 'utf8').split(find).length - 1; }

  const list = (status) => proposals.filter((p) => !status || p.status === status);
  const find = (id) => proposals.find((p) => p.id === id);

  function reject(id) {
    const p = find(id);
    if (!p || p.status !== 'pending') throw new Error('没有这份待批的改动');
    p.status = 'rejected';
    p.doneAt = Date.now();
    save();
    return p;
  }

  /** 用户同意后：先备份，改上，跑测试；测试不过就全部退回。 */
  async function apply(id) {
    const p = find(id);
    if (!p || p.status !== 'pending') throw new Error('没有这份待批的改动');
    const touched = [...new Set(p.edits.map((e) => e.file))];
    const backup = Object.fromEntries(touched.map((f) => [f, fs.readFileSync(path.join(root, f), 'utf8')]));
    const restore = () => { for (const [f, text] of Object.entries(backup)) fs.writeFileSync(path.join(root, f), text); };
    p.status = 'testing';
    try {
      const next = { ...backup };
      for (const e of p.edits) {
        if (PROTECTED.has(e.file)) throw new Error(`${e.file} 不能改`);
        const n = next[e.file].split(e.find).length - 1;
        if (n !== 1) throw new Error(`${e.file} 已经变了，原文现在出现 ${n} 次，这份改动对不上了`);
        next[e.file] = next[e.file].replace(e.find, () => e.replace);
      }
      const dir = path.join(data, 'code-backup', p.id);
      fs.mkdirSync(dir, { recursive: true });
      for (const [f, text] of Object.entries(backup)) fs.writeFileSync(path.join(dir, f.replace(/\//g, '__')), text);
      for (const [f, text] of Object.entries(next)) fs.writeFileSync(path.join(root, f), text);
      const result = await runTests();
      if (!result.ok) {
        restore();
        p.status = 'failed';
        p.result = result.summary;
      } else {
        p.status = 'applied';
        p.result = result.summary;
        p.restart = touched.some((f) => !f.startsWith('public/') && !f.startsWith('test/'));
      }
    } catch (err) {
      restore();
      p.status = 'failed';
      p.result = err.message;
    }
    p.doneAt = Date.now();
    save();
    return p;
  }

  return { files, read, search, noteError, recentErrors, propose, list, find, reject, apply };
}

/** 跑一遍测试：用测试自己的临时目录，不碰真数据。 */
function nodeTests(root) {
  return () => new Promise((resolve) => {
    execFile(process.execPath, ['--test', '--test-timeout=8000', 'test/memory.test.js'], { cwd: root, timeout: SELFCODE.testMs, windowsHide: true, maxBuffer: 32e6 }, (err, out = '', errOut = '') => {
      const text = `${out}\n${errOut}`;
      const pass = (text.match(/^ℹ pass (\d+)/m) || [])[1];
      const fail = (text.match(/^ℹ fail (\d+)/m) || [])[1];
      const failing = [...text.matchAll(/^✖ (.+)$/gm)].map((m) => m[1]).slice(0, 5);
      const ok = !err && fail === '0';
      resolve({ ok, summary: ok ? `测试全过（${pass} 项）` : `测试没过：${fail ?? '?'} 项失败${failing.length ? `：${failing.join('；')}` : err ? `（${err.message.slice(0, 200)}）` : ''}` });
    });
  });
}

module.exports = { createSelfcode, nodeTests, SELFCODE, PROTECTED };
