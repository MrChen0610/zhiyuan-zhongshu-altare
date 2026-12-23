// 它交出来的文件（Word、Excel、PPT、PDF，还有跑代码存下的 csv、json 这些）：存在数据目录的 made/ 里，用户点一下就能下载。
'use strict';

const fs = require('fs');
const path = require('path');
const ooxml = require('./ooxml');

const MIME = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  pdf: 'application/pdf',
  csv: 'text/csv; charset=utf-8', json: 'application/json; charset=utf-8', txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8', svg: 'image/svg+xml', html: 'text/plain; charset=utf-8', // html 只给下载，不在网站上打开
};
const KIND_NAME = { docx: 'Word 文档', xlsx: 'Excel 表格', pptx: 'PPT', pdf: 'PDF', csv: 'CSV 表格', json: 'JSON', txt: '文本', md: 'Markdown', svg: 'SVG 图', html: '网页文件' };
const KEEP = 200; // 最多留这么多个，再多就删最早的
const MAX_BYTES = 20 * 1024 * 1024;

const cleanName = (name, fallback) => String(name || '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 80) || fallback;

/** 表格可以给二维数组，也可以给 CSV 文字 */
function rowsOf(value) {
  if (Array.isArray(value)) return value.map((r) => (Array.isArray(r) ? r : [r]));
  const text = String(value || '');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c; } else if (c === '"' && !cell) quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

function createMade({ dir, pdf = null }) {
  fs.mkdirSync(dir, { recursive: true });
  const indexFile = path.join(dir, 'index.json');
  let items = [];
  try { items = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { items = []; }
  let next = Math.max(0, ...items.map((m) => Number(String(m.id).slice(4)) || 0)) + 1;
  const fileOfItem = (m) => path.join(dir, `${m.id}.${m.ext}`);
  const saveIndex = () => fs.writeFileSync(indexFile, JSON.stringify(items));

  function store(buffer, ext, name, about) {
    if (buffer.length > MAX_BYTES) throw new Error('做出来的文件太大了');
    const meta = { id: `out-${next++}`, ext, name: `${cleanName(name, '文件')}.${ext}`, kind: KIND_NAME[ext] || ext, size: buffer.length, at: Date.now(), ...(about ? { about: String(about).slice(0, 200) } : {}) };
    fs.writeFileSync(fileOfItem(meta), buffer);
    items.push(meta);
    while (items.length > KEEP) { const gone = items.shift(); fs.rmSync(fileOfItem(gone), { force: true }); }
    saveIndex();
    return meta;
  }

  /**
   * 做一个文件。format：docx / pdf（content 是 Markdown）、xlsx（sheets 或 rows/csv）、pptx（slides）、
   * 或 csv / md / txt / json（content 原样存）
   */
  async function make({ format, name, content, sheets, rows, slides, about, theme }) {
    const f = String(format || '').toLowerCase();
    const title = cleanName(name, '');
    if (f === 'docx' || f === 'pdf') {
      const md = String(content || '');
      if (!md.trim()) throw new Error('content 是空的：要写成 Markdown 的正文');
      const t = title || ooxml.plain((ooxml.blocks(md).find((b) => b.type === 'heading') || {}).text || '') || '文档';
      if (f === 'docx') return store(ooxml.docx(md, { title: t, theme }), 'docx', t, about);
      // 有浏览器用浏览器排（字体、排版最好）；没有或排失败，用自己写的排版器，照样交得出 PDF
      let buffer = null;
      if (pdf) { try { buffer = await pdf(ooxml.html(md, { title: t, theme })); } catch { buffer = null; } }
      if (!buffer || !buffer.length) buffer = require('./pdf').pdf(md, { title: t, theme });
      return store(buffer, 'pdf', t, about);
    }
    if (f === 'xlsx') {
      let list = Array.isArray(sheets) && sheets.length ? sheets : [{ name: '表1', rows: rows !== undefined ? rows : content }];
      list = list.map((s, k) => ({
        name: s && s.name ? String(s.name) : `表${k + 1}`,
        title: s && s.title ? String(s.title) : '',
        subtitle: s && s.subtitle ? String(s.subtitle) : '',
        rows: rowsOf(s && (s.rows !== undefined ? s.rows : s.csv)),
        header: !(s && s.header === false),
      }));
      if (!list.some((s) => s.rows.length)) throw new Error('表格是空的：sheets 里每张表要有 rows（二维数组）或 csv');
      return store(ooxml.xlsx(list, { title, theme }), 'xlsx', title || list[0].name || '表格', about);
    }
    if (f === 'pptx') {
      const hasSlideBody = (s) => s && (s.title || (s.bullets && s.bullets.length) || (s.metrics && s.metrics.length) || (s.cards && s.cards.length) || (s.steps && s.steps.length) || s.left || s.right || s.table || s.quote);
      const list = (Array.isArray(slides) ? slides : []).filter(hasSlideBody);
      if (!list.length) throw new Error('slides 是空的：每页要有 title 或组件内容（bullets / metrics / cards / steps / left+right / table / quote）');
      if (list.length > 60) throw new Error('一份 PPT 最多 60 页');
      return store(ooxml.pptx(list, { title, theme }), 'pptx', title || list[0].title || '演示', about);
    }
    if (['csv', 'md', 'txt', 'json'].includes(f)) {
      const text = f === 'csv' && Array.isArray(rows) ? rows.map((r) => r.map((v) => { const t = String(v ?? ''); return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; }).join(',')).join('\n') : typeof content === 'string' ? content : JSON.stringify(content ?? null, null, 2);
      // CSV 加 BOM，Excel 打开中文不乱码
      return store(Buffer.from(`${f === 'csv' ? '﻿' : ''}${text}`, 'utf8'), f, title || '文件', about);
    }
    throw new Error('format 只能是 docx、pdf、xlsx、pptx、csv、md、txt、json');
  }

  /** 跑代码时存下的文件 */
  function saveText(name, text, about) {
    const ext = (String(name).match(/\.([a-z0-9]+)$/i) || [])[1];
    const e = ext ? ext.toLowerCase() : 'txt';
    if (!MIME[e]) throw new Error(`不支持存成 .${e}`);
    return store(Buffer.from(`${e === 'csv' ? '﻿' : ''}${text}`, 'utf8'), e, name, about);
  }

  function find(id) {
    const m = items.find((x) => x.id === String(id));
    if (!m) throw new Error(`没有文件 ${id}`);
    return m;
  }
  /** 已经有现成的二进制（比如合并/拆分后的 PDF）直接存成交付文件 */
  function saveBuffer(buffer, ext, name, about) {
    const e = String(ext || '').toLowerCase().replace(/^\./, '');
    if (!MIME[e]) throw new Error(`不支持存成 .${e}`);
    return store(buffer, e, name, about);
  }
  function fileOf(id) {
    const m = find(id);
    return { path: fileOfItem(m), mime: MIME[m.ext] || 'application/octet-stream', name: m.name, meta: m };
  }
  return { make, saveText, saveBuffer, find, fileOf, list: () => items.slice().reverse() };
}

module.exports = { createMade, rowsOf, MIME };
