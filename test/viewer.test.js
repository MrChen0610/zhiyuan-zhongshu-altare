'use strict';

// 资料在线查看：docx / xlsx / pptx 转 HTML 片段，md / txt / csv / json 返回文字，pdf / svg 给内联地址；
// 从文件里读出的文字必须转义，不能把文件里的标签当 HTML 执行。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { previewMade } = require('../src/viewer');
const { createMade } = require('../src/made');

async function sample() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-'));
  const made = createMade({ dir });
  const doc = await made.make({
    format: 'docx', name: '报告',
    content: '# 标题\n\n正文 **粗体** 和 *斜体* 和 `code`。\n\n## 二级\n\n- 项一\n- 项二\n\n1. 第一\n2. 第二\n\n> 引用\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\n```js\nconsole.log(1)\n```\n',
  });
  const sheet = await made.make({
    format: 'xlsx', name: '表',
    sheets: [{ name: '一', rows: [['标题'], ['甲', '1'], ['乙', '2']] }, { name: '二', rows: [['x', 'y']] }],
  });
  const deck = await made.make({
    format: 'pptx', name: '演示',
    slides: [{ title: '封面标题', subtitle: '副标题文字' }, { title: '第二页', bullets: ['要点一', { text: '要点二', level: 1 }] }],
  });
  const md = await made.make({ format: 'md', name: '说明', content: '# 说明\n\n正文' });
  const csv = await made.make({ format: 'csv', name: '数据', rows: [['名', '值'], ['甲', '1,5']] });
  return { dir, made, doc, sheet, deck, md, csv };
}

test('docx 在线查看：标题、行内样式、列表、表格、代码块都转成 HTML', async () => {
  const s = await sample();
  const out = previewMade(s.made.fileOf(s.doc.id).path, { id: s.doc.id, name: s.doc.name, ext: 'docx', kind: 'Word 文档' });
  assert.equal(out.mode, 'doc');
  assert.match(out.html, /<h1>标题<\/h1>/);
  assert.match(out.html, /<strong>粗体<\/strong>/);
  assert.match(out.html, /<em>斜体<\/em>/);
  assert.match(out.html, /<code>code<\/code>/);
  assert.match(out.html, /<h2>二级<\/h2>/);
  assert.match(out.html, /<ul><li>项一<\/li><li>项二<\/li><\/ul>/);
  assert.match(out.html, /<ol><li>第一<\/li><li>第二<\/li><\/ol>/);
  assert.match(out.html, /<blockquote><p>引用<\/p><\/blockquote>/);
  assert.match(out.html, /<table class="viewer-doc-table">/);
  assert.match(out.html, /<th><p style="text-align:right"><strong>A<\/strong><\/p><\/th>/);
  assert.match(out.html, /<pre><code>console\.log\(1\)<\/code><\/pre>/);
});

test('docx 里的 HTML 标签会被转义，不会原样拼进页面', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-xss-'));
  const made = createMade({ dir });
  const doc = await made.make({ format: 'docx', name: '危险', content: '# 标题\n\n<script>alert(1)</script> **<img src=x onerror=alert(1)>**' });
  const out = previewMade(made.fileOf(doc.id).path, { id: doc.id, name: doc.name, ext: 'docx' });
  assert.equal(out.mode, 'doc');
  assert.ok(!out.html.includes('<script>'), '不能有未转义的 script');
  assert.ok(out.html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(!out.html.includes('<img src=x'));
  assert.ok(out.html.includes('&lt;img src=x onerror=alert(1)&gt;'));
});

test('xlsx 在线查看：多工作表、合并单元格、表头与数字对齐', async () => {
  const s = await sample();
  const out = previewMade(s.made.fileOf(s.sheet.id).path, { id: s.sheet.id, name: s.sheet.name, ext: 'xlsx', kind: 'Excel 表格' });
  assert.equal(out.mode, 'xlsx');
  assert.equal(out.sheets.length, 2);
  assert.equal(out.sheets[0].name, '一');
  assert.match(out.sheets[0].html, /<table class="viewer-table">/);
  assert.match(out.sheets[0].html, /<td class="vx-head">标题<\/td>/);
  assert.match(out.sheets[0].html, /甲/);
  assert.match(out.sheets[1].html, /x/);
  // 生成器写的合并单元格（标题横跨两列）要带上 colspan
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-merge-'));
  const made = createMade({ dir });
  const merged = await made.make({ format: 'xlsx', name: '合并', sheets: [{ name: '表', title: '大标题', subtitle: '副标题', rows: [['检查项', '标准', '备注'], ['一', '二', '']] }] });
  const mout = previewMade(made.fileOf(merged.id).path, { id: merged.id, name: merged.name, ext: 'xlsx' });
  assert.match(mout.sheets[0].html, /colspan="3"/);
  assert.match(mout.sheets[0].html, /class="vx-title"/);
  assert.match(mout.sheets[0].html, /class="vx-head"/);
});

test('pptx 在线查看：每页幻灯片、标题、要点都渲染出来', async () => {
  const s = await sample();
  const out = previewMade(s.made.fileOf(s.deck.id).path, { id: s.deck.id, name: s.deck.name, ext: 'pptx', kind: 'PPT' });
  assert.equal(out.mode, 'pptx');
  assert.equal((out.html.match(/class="viewer-slide"/g) || []).length, 2);
  assert.match(out.html, /第 1 页/);
  assert.match(out.html, /第 2 页/);
  assert.match(out.html, /封面标题/);
  assert.match(out.html, /副标题文字/);
  assert.match(out.html, /要点一/);
  assert.match(out.html, /要点二/);
  assert.match(out.html, /class="viewer-slide-canvas"/);
});

test('文字类：md / csv / json / txt / html，以及 pdf / svg 内联地址', async () => {
  const s = await sample();
  const md = previewMade(s.made.fileOf(s.md.id).path, { id: s.md.id, name: s.md.name, ext: 'md' });
  assert.equal(md.mode, 'md');
  assert.match(md.text, /^# 说明/);
  const csv = previewMade(s.made.fileOf(s.csv.id).path, { id: s.csv.id, name: s.csv.name, ext: 'csv' });
  assert.equal(csv.mode, 'csv');
  assert.deepEqual(csv.rows, [['名', '值'], ['甲', '1,5']]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'viewer-txt-'));
  fs.writeFileSync(path.join(dir, 'a.json'), '{"a":1,"b":[1,2]}');
  fs.writeFileSync(path.join(dir, 'a.html'), '<h1>hi</h1>');
  const json = previewMade(path.join(dir, 'a.json'), { id: 'out-1', name: 'a.json', ext: 'json' });
  assert.equal(json.mode, 'txt');
  assert.match(json.text, /\n  "a": 1/);
  const html = previewMade(path.join(dir, 'a.html'), { id: 'out-2', name: 'a.html', ext: 'html' });
  assert.equal(html.mode, 'txt');
  assert.match(html.note, /源码/);
  const pdf = previewMade(path.join(dir, 'nope.pdf'), { id: 'out-3', name: 'a.pdf', ext: 'pdf' });
  assert.equal(pdf.mode, 'pdf');
  assert.equal(pdf.url, '/api/made/out-3?inline=1');
  const svg = previewMade(path.join(dir, 'nope.svg'), { id: 'out-4', name: 'a.svg', ext: 'svg' });
  assert.equal(svg.mode, 'svg');
  assert.equal(svg.url, '/api/made/out-4?inline=1');
  const none = previewMade(path.join(dir, 'a.bin'), { id: 'out-5', name: 'a.bin', ext: 'bin' });
  assert.equal(none.mode, 'none');
});
