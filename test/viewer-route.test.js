'use strict';

// 资料在线查看的接口：/api/made/:id/preview、PDF 内联、资料库文字查看
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { startTestStore } = require('./helpers/store.js');
const ooxml = require('../src/ooxml');

const ROOT = path.join(__dirname, '..');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('资料在线查看接口：预览数据、PDF 内联、资料库文字', { timeout: 60e3 }, async () => {
  const store = startTestStore();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-route-'));
  const madeDir = path.join(dataDir, 'made');
  fs.mkdirSync(madeDir, { recursive: true });
  const files = [
    ['out-1', 'docx', '报告.docx', 'Word 文档', ooxml.docx('# 报告\n\n正文 **粗**', { title: '报告' })],
    ['out-2', 'xlsx', '表.xlsx', 'Excel 表格', ooxml.xlsx([{ name: '表', rows: [['项', '值'], ['甲', '1']] }], { title: '表' })],
    ['out-3', 'pptx', '演示.pptx', 'PPT', ooxml.pptx([{ title: '封面', subtitle: '副标题' }], { title: '演示' })],
    ['out-4', 'md', '说明.md', 'Markdown', Buffer.from('# 说明\n\n正文', 'utf8')],
    ['out-5', 'pdf', '文件.pdf', 'PDF', Buffer.from('%PDF-1.4\n%%EOF\n', 'latin1')],
  ];
  const index = files.map(([id, ext, name, kind, buf]) => {
    fs.writeFileSync(path.join(madeDir, `${id}.${ext}`), buf);
    return { id, ext, name, kind, size: buf.length, at: Date.now() };
  });
  fs.writeFileSync(path.join(madeDir, 'index.json'), JSON.stringify(index));

  const port = 18800 + Math.floor(Math.random() * 80);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: ROOT,
    env: { ...process.env, ...store.env, GM_ACCOUNT_ID: '777', MEMORY_DATA_DIR: dataDir, PORT: String(port), MUSE_TICK_MS: '600000' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', () => {});
  const base = `http://127.0.0.1:${port}`;
  try {
    for (let i = 0; i < 120 && !out.includes('MIND_SOCKET_READY'); i++) await wait(100);

    const get = (p) => fetch(base + p);
    const doc = await (await get('/api/made/out-1/preview')).json();
    assert.equal(doc.mode, 'doc');
    assert.match(doc.html, /<h1>报告<\/h1>/);
    assert.match(doc.html, /<strong>粗<\/strong>/);
    const sheet = await (await get('/api/made/out-2/preview')).json();
    assert.equal(sheet.mode, 'xlsx');
    assert.match(sheet.sheets[0].html, /甲/);
    const deck = await (await get('/api/made/out-3/preview')).json();
    assert.equal(deck.mode, 'pptx');
    assert.match(deck.html, /封面/);
    const md = await (await get('/api/made/out-4/preview')).json();
    assert.equal(md.mode, 'md');
    assert.match(md.text, /^# 说明/);
    const pdf = await (await get('/api/made/out-5/preview')).json();
    assert.equal(pdf.mode, 'pdf');
    assert.equal(pdf.url, '/api/made/out-5?inline=1');

    // PDF 内联（页面里 iframe 打开），普通下载仍是 attachment
    const inline = await get('/api/made/out-5?inline=1');
    assert.equal(inline.status, 200);
    assert.equal(inline.headers.get('content-type'), 'application/pdf');
    assert.match(inline.headers.get('content-disposition'), /^inline;/);
    assert.match(await inline.text(), /^%PDF/);
    const dl = await get('/api/made/out-5');
    assert.match(dl.headers.get('content-disposition'), /^attachment;/);
    // 非 PDF / SVG 带 inline=1 也只给下载，不在页面里直接渲染
    const docInline = await get('/api/made/out-1?inline=1');
    assert.match(docInline.headers.get('content-disposition'), /^attachment;/);

    const missing = await get('/api/made/out-999/preview');
    assert.equal(missing.status, 404);

    // 资料库：上传一个文件，能在线读回文字
    const text = '# 笔记\n\n资料库文字内容';
    const up = await fetch(base + '/api/file', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: '笔记.md', data: Buffer.from(text, 'utf8').toString('base64'), library: true }),
    });
    const saved = await up.json();
    assert.equal(up.status, 200, JSON.stringify(saved));
    const view = await (await get(`/api/library/${saved.id}/text`)).json();
    assert.equal(view.name, '笔记.md');
    assert.match(view.text, /资料库文字内容/);
    assert.equal((await get('/api/library/file-999/text')).status, 404);
  } finally {
    try { child.kill(); } catch { /* ignore */ }
    // 等子进程真正退出再删数据库，否则 Windows 上会 EBUSY
    await new Promise((resolve) => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(resolve, 8000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
    await store.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
  }
});
