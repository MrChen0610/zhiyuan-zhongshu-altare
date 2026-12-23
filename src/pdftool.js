// PDF 工具箱：合并、拆分、抽取页面、旋转、图片转 PDF、看页数。
// 用 pdf-lib（纯 JS，在 tools/files 里装好）；原件从资料库或它交过的文件里取，做完仍是「交文件」卡片。
'use strict';

const path = require('path');

const FILES_ROOT = path.join(__dirname, '..', 'tools', 'files');
const A4 = [595.28, 841.89];
const MARGIN = 28;

let lib = null;
function pdfLib() {
  if (lib) return lib;
  try {
    const root = { paths: [FILES_ROOT] };
    const { PDFDocument, degrees } = require(require.resolve('pdf-lib', root));
    const { loadImage, createCanvas } = require(require.resolve('@napi-rs/canvas', root));
    lib = { PDFDocument, degrees, loadImage, createCanvas };
    return lib;
  } catch {
    throw new Error('服务器还没装 PDF 处理组件（tools/files 里要先 npm install）');
  }
}

async function loadPdf(buffer, label = 'PDF') {
  const { PDFDocument } = pdfLib();
  try {
    return await PDFDocument.load(buffer, { ignoreEncryption: true, updateMetadata: false });
  } catch (err) {
    if (/encrypt/i.test(String(err && err.message))) throw new Error(`${label} 有密码保护，打不开`);
    throw new Error(`${label} 不是有效的 PDF，或文件坏了`);
  }
}

/** "1-3,5,8-" → 页码数组（1 起）。不传就是全部页。 */
function parsePages(spec, count) {
  if (spec === undefined || spec === null || spec === '') return Array.from({ length: count }, (_, i) => i + 1);
  if (Array.isArray(spec)) return parsePages(spec.join(','), count);
  const text = String(spec).replace(/[，、;；\s]+/g, ',').replace(/^,|,$/g, '');
  const out = [];
  const seen = new Set();
  const push = (n) => {
    if (!Number.isInteger(n) || n < 1 || n > count) throw new Error(`页码 ${n} 超出范围（这份 PDF 一共 ${count} 页）`);
    if (!seen.has(n)) { seen.add(n); out.push(n); }
  };
  if (!text) return parsePages(undefined, count);
  for (const part of text.split(',')) {
    let m;
    if ((m = /^(\d+)\s*[-~]\s*(\d+)$/.exec(part))) {
      let a = Number(m[1]);
      let b = Number(m[2]);
      const step = a <= b ? 1 : -1;
      if (a > b) [a, b] = [b, a];
      for (let n = a; n <= b; n += Math.abs(step)) push(n);
    } else if ((m = /^(\d+)\s*[-~]?$/.exec(part)) && /[-~]$/.test(part)) {
      const a = Number(m[1]);
      if (a < 1 || a > count) throw new Error(`页码 ${a} 超出范围（这份 PDF 一共 ${count} 页）`);
      for (let n = a; n <= count; n++) push(n);
    } else if (/^\d+$/.test(part)) {
      push(Number(part));
    } else {
      throw new Error(`页码写法不对：「${part}」，应该像「1-3,5」这样`);
    }
  }
  return out;
}

async function mergePdfs(buffers, { title } = {}) {
  if (!Array.isArray(buffers) || buffers.length < 2) throw new Error('合并至少要两份 PDF');
  const { PDFDocument } = pdfLib();
  const out = await PDFDocument.create();
  for (let i = 0; i < buffers.length; i++) {
    const src = await loadPdf(buffers[i], `第 ${i + 1} 份 PDF`);
    const pages = await out.copyPages(src, src.getPageIndices());
    for (const p of pages) out.addPage(p);
  }
  if (title) { try { out.setTitle(String(title)); } catch { /* 标题设不上不影响 */ } }
  return Buffer.from(await out.save());
}

async function extractPages(buffer, pagesSpec) {
  const { PDFDocument } = pdfLib();
  const src = await loadPdf(buffer);
  const nums = parsePages(pagesSpec, src.getPageCount());
  if (!nums.length) throw new Error('没选页码');
  const out = await PDFDocument.create();
  const copied = await out.copyPages(src, nums.map((n) => n - 1));
  for (const p of copied) out.addPage(p);
  return Buffer.from(await out.save());
}

async function splitPdf(buffer, ranges) {
  if (!Array.isArray(ranges) || !ranges.length) throw new Error('拆开要给 ranges，比如 ["1-2","3-4"]');
  const out = [];
  for (const r of ranges) out.push(await extractPages(buffer, r));
  return out;
}

async function rotatePages(buffer, pagesSpec, angle = 90) {
  const { degrees } = pdfLib();
  const a = Number(angle);
  if (![90, 180, 270, -90, -180, -270].includes(a)) throw new Error('旋转角度只能是 90、180 或 270');
  const doc = await loadPdf(buffer);
  const nums = parsePages(pagesSpec, doc.getPageCount());
  const all = doc.getPages();
  for (const n of nums) {
    const page = all[n - 1];
    const cur = page.getRotation().angle || 0;
    page.setRotation(degrees(((cur + a) % 360 + 360) % 360));
  }
  return Buffer.from(await doc.save());
}

/** 图片 → PDF：每张图一页，按图片方向自动选 A4 横/竖，留 28pt 边距居中。 */
async function imagesToPdf(images) {
  if (!Array.isArray(images) || !images.length) throw new Error('要至少一张图片');
  const { PDFDocument, loadImage, createCanvas } = pdfLib();
  const doc = await PDFDocument.create();
  for (let i = 0; i < images.length; i++) {
    const { buffer, ext } = images[i];
    const e = String(ext || '').toLowerCase().replace(/^\./, '');
    let img;
    let w;
    let h;
    try {
      if (e === 'jpg' || e === 'jpeg') {
        img = await doc.embedJpg(buffer);
        w = img.width; h = img.height;
      } else if (e === 'png') {
        img = await doc.embedPng(buffer);
        w = img.width; h = img.height;
      } else {
        // webp / bmp 等：先用画布转成 PNG 再嵌
        const loaded = await loadImage(buffer);
        w = loaded.width; h = loaded.height;
        const c = createCanvas(Math.max(1, w), Math.max(1, h));
        const ctx = c.getContext('2d');
        ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(loaded, 0, 0, w, h);
        img = await doc.embedPng(c.toBuffer('image/png'));
      }
    } catch {
      throw new Error(`第 ${i + 1} 张图打不开或格式不支持（用 png / jpg / webp / bmp）`);
    }
    const landscape = w > h;
    const pw = landscape ? A4[1] : A4[0];
    const ph = landscape ? A4[0] : A4[1];
    const page = doc.addPage([pw, ph]);
    const scale = Math.min((pw - MARGIN * 2) / w, (ph - MARGIN * 2) / h);
    const dw = w * scale;
    const dh = h * scale;
    page.drawImage(img, { x: (pw - dw) / 2, y: (ph - dh) / 2, width: dw, height: dh });
  }
  return Buffer.from(await doc.save());
}

async function pdfInfo(buffer) {
  const doc = await loadPdf(buffer);
  let title = '';
  let author = '';
  try { title = doc.getTitle() || ''; } catch { title = ''; }
  try { author = doc.getAuthor() || ''; } catch { author = ''; }
  return { pages: doc.getPageCount(), ...(title ? { title } : {}), ...(author ? { author } : {}), size: buffer.length };
}

module.exports = { parsePages, mergePdfs, extractPages, splitPdf, rotatePages, imagesToPdf, pdfInfo, A4 };
