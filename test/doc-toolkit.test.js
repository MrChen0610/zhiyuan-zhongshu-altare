'use strict';

// 文档工作能力：PDF 工具箱（合并/拆分/抽取/旋转/图片转 PDF/信息）、图片与扫描版 PDF 的本机 OCR、资料库原件留存与工具接线
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { PDFDocument, StandardFonts } = require(require.resolve('pdf-lib', { paths: [path.join(__dirname, '..', 'tools', 'files')] }));
const { createCanvas } = require(require.resolve('@napi-rs/canvas', { paths: [path.join(__dirname, '..', 'tools', 'files')] }));
const pdfTool = require('../src/pdftool');
const ocr = require('../src/ocr');
const { createFiles, extract } = require('../src/files');
const { createMade } = require('../src/made');
const { Memory } = require('../src/memory');
const agent = require('../src/agent');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'zy-doc-toolkit-'));

async function samplePdf(pages, title = '') {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([300 + i * 10, 400]);
    p.drawText(`Sample page ${i + 1}`, { x: 40, y: 340, size: 16, font });
  }
  if (title) doc.setTitle(title);
  return Buffer.from(await doc.save());
}

function pngOf(w, h, text) {
  const c = createCanvas(w, h);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  ctx.fillStyle = '#000000';
  ctx.font = '48px "Microsoft YaHei", "SimHei", sans-serif';
  ctx.fillText(text, 30, Math.round(h / 2));
  return c.toBuffer('image/png');
}

function memDb() {
  const data = new Map();
  return {
    async list(c, { prefix } = {}) { return [...data.entries()].filter(([k]) => k.startsWith(prefix || '')).map(([, v]) => ({ data: v })); },
    async get(c, k) { return data.has(k) ? { data: data.get(k) } : null; },
    async put(c, k, v) { data.set(k, v); },
    async del(c, k) { data.delete(k); },
  };
}

test('PDF 工具箱：合并、抽页、拆分、旋转、图片转 PDF、看页数', async () => {
  const a = await samplePdf(2, '甲文档');
  const b = await samplePdf(3, '乙文档');

  const merged = await pdfTool.mergePdfs([a, b], { title: '合并稿' });
  const doc = await PDFDocument.load(merged);
  assert.equal(doc.getPageCount(), 5);
  assert.equal(doc.getTitle(), '合并稿');

  const extracted = await pdfTool.extractPages(merged, '2-3,5');
  assert.equal((await PDFDocument.load(extracted)).getPageCount(), 3);
  await assert.rejects(() => pdfTool.extractPages(a, '9'), /超出范围/);
  await assert.rejects(() => pdfTool.extractPages(a, 'abc'), /写法不对/);

  const parts = await pdfTool.splitPdf(b, ['1', '2-3']);
  assert.equal(parts.length, 2);
  assert.equal((await PDFDocument.load(parts[0])).getPageCount(), 1);
  assert.equal((await PDFDocument.load(parts[1])).getPageCount(), 2);

  const rotated = await pdfTool.rotatePages(a, '1', 90);
  const rd = await PDFDocument.load(rotated);
  assert.equal(rd.getPage(0).getRotation().angle, 90);
  assert.equal(rd.getPage(1).getRotation().angle, 0);

  const wide = pngOf(600, 300, '宽图');
  const tall = pngOf(300, 600, '竖图');
  const pdfFromImgs = await pdfTool.imagesToPdf([{ buffer: wide, ext: 'png' }, { buffer: tall, ext: 'png' }]);
  const idoc = await PDFDocument.load(pdfFromImgs);
  assert.equal(idoc.getPageCount(), 2);
  const s0 = idoc.getPage(0).getSize();
  const s1 = idoc.getPage(1).getSize();
  assert.ok(s0.width > s0.height, '横图应放在 A4 横向页');
  assert.ok(s1.height > s1.width, '竖图应放在 A4 竖向页');

  const info = await pdfTool.pdfInfo(b);
  assert.equal(info.pages, 3);
  assert.equal(info.title, '乙文档');

  assert.deepEqual(pdfTool.parsePages(undefined, 4), [1, 2, 3, 4]);
  assert.deepEqual(pdfTool.parsePages('1,3-4', 4), [1, 3, 4]);
  assert.deepEqual(pdfTool.parsePages('3-', 4), [3, 4]);
});

test('PDF 工具箱：加密或坏文件给清楚的错误', async () => {
  const one = await samplePdf(1);
  await assert.rejects(() => pdfTool.mergePdfs([Buffer.from('not a pdf'), one]), /第 1 份 PDF/);
  await assert.rejects(() => pdfTool.mergePdfs([one]), /至少.*两份/);
  await assert.rejects(() => pdfTool.imagesToPdf([]), /至少一张/);
});

test('本机 OCR：图片文字与扫描版 PDF 都能读出来', async (t) => {
  if (!(await ocr.available())) return t.skip('这台机器没有可用的 Windows OCR');
  const png = pngOf(640, 220, '工作能力测试 2026');
  const text = await ocr.ocrImage(png, 'png');
  assert.match(text, /工作能力测试/);
  assert.match(text, /2026/);

  // 把图片塞进 PDF 做成没有文字层的扫描件，走 extract 的 OCR 回退
  const pdf = await PDFDocument.create();
  const img = await pdf.embedPng(png);
  const page = pdf.addPage([640, 220]);
  page.drawImage(img, { x: 0, y: 0, width: 640, height: 220 });
  const scan = Buffer.from(await pdf.save());
  const got = await extract(scan, '扫描件.pdf', { pdfRoot: path.join(__dirname, '..', 'tools', 'files'), allowOcr: true });
  assert.match(got.text, /工作能力测试/);
});

test('资料库：保留原件，删掉时一起清掉', async () => {
  const dir = tmp();
  const rawDir = path.join(dir, 'raw');
  const db = memDb();
  const store = await createFiles({ db, collection: 'state', pdfRoot: path.join(__dirname, '..', 'tools', 'files'), rawDir });
  const pdf = await samplePdf(2, '原件');
  const meta = await store.save(pdf, '合同.pdf');
  assert.equal(meta.kind, 'pdf');
  assert.equal(meta.ext, 'pdf');
  assert.equal(meta.hasRaw, true);
  const f = store.fileOf(meta.id);
  assert.ok(fs.existsSync(f.path));
  assert.equal((await store.buffer(meta.id)).length, pdf.length);
  await store.remove(meta.id);
  assert.equal(fs.existsSync(f.path), false);
  assert.throws(() => store.fileOf(meta.id), /没有文件/);
});

test('pdf_tool 工具：用资料库和交付文件串起来（合并 → 交付卡片）', async () => {
  const dir = tmp();
  const rawDir = path.join(dir, 'raw');
  const store = await createFiles({ db: memDb(), collection: 'state', pdfRoot: path.join(__dirname, '..', 'tools', 'files'), rawDir });
  const made = createMade({ dir: path.join(dir, 'made') });
  const prevFiles = agent.setFiles ? true : false;
  agent.setFiles(store);
  agent.setMade(made);
  const m1 = await store.save(await samplePdf(2), '资料甲.pdf');
  const m2 = await store.save(await samplePdf(3), '资料乙.pdf');
  const memory = new Memory();
  const events = [];
  const ctx = { memory, emit: (e) => events.push(e) };
  const res = JSON.parse(await agent.runTool(ctx, { name: 'pdf_tool', args: { action: 'merge', sources: [m1.id, m2.id], name: '合并合同' } }, []));
  assert.equal(res.ok, true);
  assert.equal(res.files.length, 1);
  assert.equal(res.files[0].name, '合并合同.pdf');
  const out = made.fileOf(res.files[0].id);
  assert.equal((await PDFDocument.load(fs.readFileSync(out.path))).getPageCount(), 5);
  assert.ok(events.some((e) => e.type === 'made' && e.file.id === res.files[0].id));

  // 再把合并稿（out-数字）抽页，证明交付文件也能当输入
  const res2 = JSON.parse(await agent.runTool(ctx, { name: 'pdf_tool', args: { action: 'extract', source: res.files[0].id, pages: '2-4', name: '抽出来的三页' } }, []));
  assert.equal(res2.files.length, 1);
  const out2 = made.fileOf(res2.files[0].id);
  assert.equal((await PDFDocument.load(fs.readFileSync(out2.path))).getPageCount(), 3);

  const info = JSON.parse(await agent.runTool(ctx, { name: 'pdf_tool', args: { action: 'info', source: m2.id } }, []));
  assert.equal(info.pages, 3);
  assert.ok(prevFiles); // 保持变量被使用
  void dir;
});
