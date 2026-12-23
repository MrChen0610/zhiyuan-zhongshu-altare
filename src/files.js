// 对方发来的文件（txt / md / pdf / docx / csv / json / xlsx / pptx / 图片）：服务器取出文字存进数据库，它像读网页一样一段一段地读。
// 原件另存在 data/library/ 里（PDF 合并拆分、图片转 PDF 时要用）；旧文件没有原件也能照常读文字。
'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const MAX_BYTES = 8 * 1024 * 1024; // 一个文件最多 8MB
const MAX_CHARS = 300000; // 取出的文字最多留这么多
const PART_CHARS = 60000; // 每个数据库文档存这么多字（中文约 180KB，远低于单文档上限）
const EXT_BY_KIND = { txt: 'txt', md: 'md', pdf: 'pdf', docx: 'docx', csv: 'csv', json: 'json', xlsx: 'xlsx', pptx: 'pptx', image: 'png' };
const IMAGE_EXTS = ['png', 'jpg', 'jpeg', 'webp', 'bmp'];
const KINDS = { '.txt': 'txt', '.md': 'md', '.markdown': 'md', '.pdf': 'pdf', '.docx': 'docx', '.csv': 'csv', '.tsv': 'csv', '.json': 'json', '.xlsx': 'xlsx', '.pptx': 'pptx' };
for (const e of IMAGE_EXTS) KINDS[`.${e}`] = 'image';
const KIND_LIST = 'txt、md、pdf、docx、csv、json、xlsx、pptx、png、jpg、webp、bmp';

/** 文本文件：先按 UTF-8 读，读出乱码再按 GB18030（国内 Windows 记事本常用）读。 */
function decodeText(buffer) {
  let text = new TextDecoder('utf-8').decode(buffer);
  if (text.includes('�')) {
    try {
      const gb = new TextDecoder('gb18030').decode(buffer);
      if ((gb.match(/�/g) || []).length < (text.match(/�/g) || []).length) text = gb;
    } catch { /* 没有 GB18030 解码器就按 UTF-8 */ }
  }
  return text.replace(/^﻿/, '');
}

const MAX_ZIP_TOTAL = 64 * 1024 * 1024; // 一次解压累计总字节上限（防 zip 炸弹吃光内存）
const MAX_ZIP_ENTRIES = 300; // 单次匹配解压最多允许的条目数

/** 从 zip 里取出符合条件的全部条目（docx / xlsx / pptx 都是 zip）。只认 stored 和 deflate。 */
function unzipMatching(buffer, match, { maxTotal = MAX_ZIP_TOTAL, maxEntries = MAX_ZIP_ENTRIES } = {}) {
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 65557); i--) {
    if (buffer.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('不是有效的 docx / xlsx / pptx 文件');
  const count = buffer.readUInt16LE(eocd + 10);
  let p = buffer.readUInt32LE(eocd + 16);
  const found = [];
  let totalBytes = 0;
  for (let n = 0; n < count && p + 46 <= buffer.length; n++) {
    if (buffer.readUInt32LE(p) !== 0x02014b50) break;
    const method = buffer.readUInt16LE(p + 10);
    const size = buffer.readUInt32LE(p + 20);
    const nameLen = buffer.readUInt16LE(p + 28);
    const extraLen = buffer.readUInt16LE(p + 30);
    const commentLen = buffer.readUInt16LE(p + 32);
    const local = buffer.readUInt32LE(p + 42);
    const name = buffer.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!match(name)) continue;
    if (found.length >= maxEntries) throw new Error('文件里的页数/条目太多了，已拒绝');
    if (buffer.readUInt32LE(local) !== 0x04034b50) throw new Error('文件损坏');
    const start = local + 30 + buffer.readUInt16LE(local + 26) + buffer.readUInt16LE(local + 28);
    const data = buffer.subarray(start, start + size);
    const remain = maxTotal - totalBytes;
    if (remain <= 0) throw new Error('文件解压后太大了，已拒绝');
    let content;
    if (method === 0) {
      if (data.length > remain) throw new Error('文件解压后太大了，已拒绝');
      content = data;
    } else if (method === 8) {
      try { content = zlib.inflateRawSync(data, { maxOutputLength: remain }); }
      catch { throw new Error('文件解压后太大了，已拒绝'); }
    } else throw new Error('文件用了不认识的压缩方式');
    totalBytes += content.length;
    found.push({ name, content });
  }
  return found;
}

/** 从 zip 里取出一个文件（docx 就是 zip）。只认 stored 和 deflate。 */
function unzipEntry(buffer, wanted) {
  const hit = unzipMatching(buffer, (name) => name === wanted)[0];
  if (hit) return hit.content;
  throw Object.assign(new Error(wanted.startsWith('xl/') ? 'xlsx 里缺东西' : wanted.startsWith('ppt/') ? 'pptx 里缺东西' : 'docx 里没有正文'), { missing: wanted });
}

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function docxText(buffer) {
  const xml = unzipEntry(buffer, 'word/document.xml').toString('utf8');
  return xml
    .replace(/<w:tab\/>/g, '\t')
    .replace(/<w:(?:br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML_ENTITIES[e] ?? m));
}

const unxml = (s) => String(s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : XML_ENTITIES[e] ?? m));
const XLSX_ROWS = 20000;
const XLSX_COLS = 200; // 一行最多读这么多列 // 每张表最多取这么多行
/** Excel：每张表变成一段 CSV，前面一行“# 工作表：名字” */
function xlsxText(buffer) {
  const read = (p) => { try { return unzipEntry(buffer, p).toString('utf8'); } catch (e) { if (e.missing) return ''; throw e; } };
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('不是有效的 xlsx 文件');
  const rels = {};
  for (const m of read('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (m[0].match(/\bId="([^"]+)"/) || [])[1];
    const target = (m[0].match(/\bTarget="([^"]+)"/) || [])[1];
    if (id && target) rels[id] = target.replace(/^\/?(xl\/)?/, 'xl/');
  }
  const texts = (xml) => unxml([...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
  const shared = [...read('xl/sharedStrings.xml').matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => texts(m[1]));
  const col = (ref) => { let n = 0; for (const c of String(ref).replace(/\d+$/, '')) n = n * 26 + c.charCodeAt(0) - 64; return n - 1; };
  const cell = (v) => (/[",\n\r]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const out = [];
  for (const m of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unxml((m[0].match(/\bname="([^"]*)"/) || [])[1] || '表');
    const rid = (m[0].match(/\br:id="([^"]+)"/) || [])[1];
    const xml = rels[rid] ? read(rels[rid]) : '';
    const lines = [];
    for (const r of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
      if (lines.length >= XLSX_ROWS) break;
      const row = [];
      for (const c of r[1].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const attrs = c[1];
        const body = c[2] || '';
        const ref = (attrs.match(/\br="([A-Z]+\d+)"/) || [])[1];
        const t = (attrs.match(/\bt="(\w+)"/) || [])[1];
        const v = (body.match(/<v>([\s\S]*?)<\/v>/) || [])[1];
        let text = '';
        if (t === 's') text = shared[Number(v)] ?? '';
        else if (t === 'inlineStr') text = texts(body);
        else if (t === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
        else text = v !== undefined ? unxml(v) : '';
        const at = ref ? col(ref) : row.length;
        if (at >= XLSX_COLS || (!text && at >= row.length)) continue; // 太靠右的、行尾的空格子不要
        while (row.length < at) row.push('');
        row[at] = cell(text);
      }
      while (row.length && row[row.length - 1] === '') row.pop();
      lines.push(row.join(','));
    }
    while (lines.length && !lines[lines.length - 1].replace(/,/g, '')) lines.pop();
    out.push(`# 工作表：${name}\n${lines.join('\n')}`);
  }
  return out.join('\n\n');
}

/** PowerPoint：按页码取出每页正文（及对应备注），每页前面一行“# 第 N 页” */
function pptxText(buffer) {
  const entries = unzipMatching(buffer, (name) => /^ppt\/(?:slides\/slide|notesSlides\/notesSlide)\d+\.xml$/i.test(name));
  const slideEntries = [];
  const notesByNum = new Map();
  const extractXmlText = (xml) => unxml(
    xml
      .replace(/<a:tab\b[^>]*\/>/g, '\t')
      .replace(/<a:br\b[^>]*\/>/g, '\n')
      .replace(/<\/a:p>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  ).replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  for (const e of entries) {
    const sm = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(e.name);
    if (sm) { slideEntries.push({ num: Number(sm[1]), xml: e.content.toString('utf8') }); continue; }
    const nm = /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i.exec(e.name);
    if (nm) notesByNum.set(Number(nm[1]), extractXmlText(e.content.toString('utf8')));
  }
  if (!slideEntries.length) throw new Error('不是有效的 pptx 文件');
  slideEntries.sort((a, b) => a.num - b.num);
  const out = [];
  for (const s of slideEntries) {
    const body = extractXmlText(s.xml);
    const note = notesByNum.get(s.num) || '';
    if (!body && !note) continue;
    const parts = [`# 第 ${s.num} 页`];
    if (body) parts.push(body);
    if (note) parts.push(`备注：${note}`);
    out.push(parts.join('\n'));
  }
  return out.join('\n\n');
}

let pdfjs = null;
async function pdfText(buffer, pdfRoot, allowOcr = false) {
  if (!pdfjs) {
    try {
      const entry = require.resolve('pdfjs-dist/legacy/build/pdf.mjs', { paths: [pdfRoot] });
      pdfjs = await import(require('url').pathToFileURL(entry).href);
    } catch { throw new Error('服务器还没装读 PDF 的组件（tools/files 里要先 npm install）'); }
  }
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const pages = [];
  let chars = 0;
  try {
    for (let i = 1; i <= doc.numPages && chars < MAX_CHARS; i++) {
      const page = await doc.getPage(i);
      const content = await page.getTextContent();
      let line = '';
      const lines = [];
      for (const item of content.items) {
        line += item.str || '';
        if (item.hasEOL) { lines.push(line); line = ''; }
      }
      if (line) lines.push(line);
      const text = lines.join('\n').trim();
      pages.push(text);
      chars += text.length;
      page.cleanup();
    }
  } finally { await doc.destroy(); }
  let text = pages.join('\n\n');
  if (!text.trim() && allowOcr) {
    // 扫描版 PDF：整页都是图，用本机 OCR 逐页认字（MarkItDown / Stirling-PDF 的做法）
    try {
      const ocr = require('./ocr');
      const r = await ocr.ocrPdf(buffer, { pdfRoot });
      if (r && r.text && r.text.trim()) {
        text = r.text + (r.truncated ? `\n\n（共 ${r.pages} 页，只识别了前 ${r.ocrPages} 页）` : '');
      }
    } catch (err) {
      throw new Error(`这个 PDF 是扫描件，只取出图片、没认出文字：${err.message}`);
    }
  }
  if (!text.trim()) {
    const err = new Error('这个 PDF 里没有可以取出的文字（可能是扫描件，只有图片）');
    err.scanned = true;
    throw err;
  }
  return text;
}

/** 取出文件里的文字。allowOcr：扫描件/图片用本机 OCR（需要主进程里跑，沙盒里不能用）。 */
async function extract(buffer, name, { pdfRoot, allowOcr = false } = {}) {
  const ext = path.extname(String(name || '')).toLowerCase();
  const kind = KINDS[ext];
  if (!kind) throw new Error(`只能读 ${KIND_LIST} 文件`);
  if (buffer.length > MAX_BYTES) throw new Error('文件太大了，最多 8MB');
  let raw;
  if (kind === 'image') {
    if (!allowOcr) {
      const err = new Error('图片要先在本机 OCR 里认字');
      err.needsOcr = true;
      throw err;
    }
    raw = await require('./ocr').ocrImage(buffer, ext.slice(1), { root: pdfRoot });
  } else {
    raw = kind === 'pdf' ? await pdfText(buffer, pdfRoot, allowOcr) : kind === 'docx' ? docxText(buffer) : kind === 'xlsx' ? xlsxText(buffer) : kind === 'pptx' ? pptxText(buffer) : decodeText(buffer);
  }
  const text = raw.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  if (!text) throw new Error(kind === 'image' ? '这张图里没认出文字' : '文件里没有文字');
  return { kind, text: text.slice(0, MAX_CHARS), cut: text.length > MAX_CHARS, total: text.length };
}

// 上传的文件不在它自己的进程里解析（它的进程拿着数据库密钥），而是交给一个用完就退出的沙盒进程：
// 干净的环境变量、Node 权限模型（只读自己的代码和 PDF 组件，不能写文件、开子进程、加载原生模块）、限内存、限时间。
const SANDBOX = { timeoutMs: 60e3, heapMb: 256, outBytes: 4 * 1024 * 1024 };
const PERMISSION_FLAG = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission'
  : process.allowedNodeEnvironmentFlags.has('--experimental-permission') ? '--experimental-permission' : null;

function extractSandboxed(buffer, name, { pdfRoot } = {}) {
  const kind = KINDS[path.extname(String(name || '')).toLowerCase()];
  if (!kind) return Promise.reject(new Error(`只能读 ${KIND_LIST} 文件`));
  if (kind === 'image') return Promise.reject(Object.assign(new Error('图片要在本机 OCR 里认字'), { needsOcr: true }));
  if (buffer.length > MAX_BYTES) return Promise.reject(new Error('文件太大了，最多 8MB'));
  const { spawn } = require('child_process');
  const worker = path.join(__dirname, 'extract-worker.js');
  const args = [`--max-old-space-size=${SANDBOX.heapMb}`];
  if (PERMISSION_FLAG) {
    args.push(PERMISSION_FLAG, `--allow-fs-read=${__dirname}`);
    if (pdfRoot) args.push(`--allow-fs-read=${path.resolve(pdfRoot)}`);
  }
  args.push(worker, path.basename(String(name)), pdfRoot ? path.resolve(pdfRoot) : '');
  const env = process.platform === 'win32' ? { SystemRoot: process.env.SystemRoot || 'C:\\Windows' } : {};
  // 知远中枢桌面版：内核跑在 Electron 自带的 Node 里（process.execPath 是 Electron 程序），
  // 子进程必须带 ELECTRON_RUN_AS_NODE=1 才按 Node 运行，否则会被当成图形程序启动、立刻失败。
  if (process.versions && process.versions.electron) env.ELECTRON_RUN_AS_NODE = '1';
  else if (process.env.ELECTRON_RUN_AS_NODE) env.ELECTRON_RUN_AS_NODE = process.env.ELECTRON_RUN_AS_NODE;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    let size = 0;
    let err = '';
    let done = false;
    const finish = (fn, value) => { if (done) return; done = true; clearTimeout(timer); fn(value); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(reject, new Error('读这个文件太久了，放弃了')); }, SANDBOX.timeoutMs);
    child.stdout.on('data', (c) => {
      size += c.length;
      if (size > SANDBOX.outBytes) { child.kill('SIGKILL'); finish(reject, new Error('文件取出的内容太多了')); return; }
      out.push(c);
    });
    child.stderr.on('data', (c) => { if (err.length < 2000) err += c; });
    child.on('error', (e) => finish(reject, e));
    child.on('close', (code) => {
      let result = null;
      try { result = JSON.parse(Buffer.concat(out).toString('utf8')); } catch { /* 下面按失败处理 */ }
      if (result && result.ok) { delete result.ok; finish(resolve, result); return; }
      if (result && result.error) { finish(reject, new Error(result.error)); return; }
      if (err) console.warn(`[文件] 读文件的进程异常退出（${code}）：${err.trim().slice(0, 300)}`);
      finish(reject, new Error('这个文件读不了（读文件的进程出错退出了）'));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

/** 它的文件：元信息 file.<id>，文字分段 filetext.<id>.<n>，都在它的 state 集合里；原件放在 rawDir（如果给了）。 */
async function createFiles({ db, collection, pdfRoot, rawDir = null }) {
  const metas = new Map();
  for (const row of await db.list(collection, { prefix: 'file.' })) if (row.data && row.data.id) metas.set(row.data.id, row.data);
  if (rawDir) fs.mkdirSync(rawDir, { recursive: true });
  let next = Math.max(0, ...[...metas.keys()].map((id) => Number(id.slice(5)) || 0)) + 1;
  const cache = new Map(); // id -> 全文（最近读过的几个）

  function find(id) {
    const meta = metas.get(String(id));
    if (!meta) throw new Error(`没有文件 ${id}`);
    return meta;
  }
  const extOfMeta = (meta) => {
    if (meta.ext) return meta.ext;
    const e = (String(meta.name || '').match(/\.([a-z0-9]+)$/i) || [])[1];
    return (e || EXT_BY_KIND[meta.kind] || 'bin').toLowerCase();
  };
  const rawPathOf = (meta) => (rawDir ? path.join(rawDir, `${meta.id}.${extOfMeta(meta)}`) : null);
  async function save(buffer, name) {
    const cleanName = path.basename(String(name || '文件')).replace(/[\u0000-\u001f]/g, '').slice(0, 120) || '文件';
    const ext = path.extname(cleanName).toLowerCase();
    const kind = KINDS[ext];
    if (!kind) throw new Error(`只能读 ${KIND_LIST} 文件`);
    let result;
    if (kind === 'image') {
      result = await extract(buffer, cleanName, { pdfRoot, allowOcr: true });
    } else {
      try {
        result = await extractSandboxed(buffer, cleanName, { pdfRoot });
      } catch (err) {
        // 扫描版 PDF：文字层是空的，改在主进程里逐页 OCR
        if (kind === 'pdf' && (err.scanned || /扫描件/.test(err.message || ''))) result = await extract(buffer, cleanName, { pdfRoot, allowOcr: true });
        else throw err;
      }
    }
    const { text, cut, total } = result;
    const id = `file-${next++}`;
    const parts = Math.ceil(text.length / PART_CHARS);
    for (let i = 0; i < parts; i++) await db.put(collection, `filetext.${id}.${i}`, { text: text.slice(i * PART_CHARS, (i + 1) * PART_CHARS) });
    const meta = { id, name: cleanName, kind, ext: ext.slice(1), size: buffer.length, chars: text.length, total, cut, parts, at: Date.now() };
    if (rawDir) {
      try { fs.writeFileSync(rawPathOf(meta), buffer); meta.hasRaw = true; } catch { /* 原件存不下就算了，文字还在 */ }
    }
    await db.put(collection, `file.${id}`, meta);
    metas.set(id, meta);
    cache.set(id, text);
    return meta;
  }
  /** 资料库里的原件（合并/拆分 PDF、图片转 PDF 用）。旧文件可能没留原件。 */
  function fileOf(id) {
    const meta = find(id);
    const p = rawPathOf(meta);
    if (!p || !fs.existsSync(p)) throw Object.assign(new Error(`《${meta.name}》没有留下原件（较早存进资料库的文件只留了文字）`), { status: 404 });
    return { path: p, name: meta.name, ext: extOfMeta(meta), kind: meta.kind, meta };
  }
  async function bufferOf(id) {
    return fs.readFileSync(fileOf(id).path);
  }
  async function textOf(id) {
    const meta = find(id);
    if (cache.has(id)) return cache.get(id);
    const parts = [];
    for (let i = 0; i < meta.parts; i++) {
      const row = await db.get(collection, `filetext.${id}.${i}`);
      parts.push(row && row.data ? row.data.text : '');
    }
    const text = parts.join('');
    cache.set(id, text);
    while (cache.size > 4) cache.delete(cache.keys().next().value);
    return text;
  }
  /** 从第 from 个字起读一段。 */
  async function read(id, from = 0, length = 6000) {
    const meta = find(id);
    const text = await textOf(meta.id);
    const start = Math.max(0, Math.min(text.length, Math.floor(Number(from) || 0)));
    const end = Math.min(text.length, start + Math.max(500, Math.min(12000, Math.floor(Number(length) || 6000))));
    return { id: meta.id, name: meta.name, from: start, to: end, total: text.length, text: text.slice(start, end), ...(end < text.length ? { more: `后面还有，接着读用 from=${end}` } : { end: true }), ...(meta.cut && end >= text.length ? { note: `原文有 ${meta.total} 字，只留了前 ${meta.chars} 字` } : {}) };
  }
  /** 从资料库里删掉一个文件 */
  async function remove(id) {
    const meta = find(id);
    for (let i = 0; i < meta.parts; i++) await db.del(collection, `filetext.${meta.id}.${i}`);
    await db.del(collection, `file.${meta.id}`);
    const p = rawPathOf(meta);
    if (p) { try { fs.rmSync(p, { force: true }); } catch { /* 原件删不掉也不影响 */ } }
    metas.delete(meta.id);
    cache.delete(meta.id);
    return meta;
  }
  return { find, save, read, remove, text: textOf, fileOf, buffer: bufferOf, list: () => [...metas.values()] };
}

module.exports = { createFiles, extract, extractSandboxed, unzipMatching, unzipEntry, decodeText, MAX_BYTES, KINDS, KIND_LIST };
