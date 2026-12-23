// 在线查看「资料」里的文件：docx / xlsx / pptx 转成能直接看的 HTML 片段，md / txt / csv / json 返回文字，
// pdf / svg 走原文件的内联地址。从文件里读出来的文字全部转义后再拼进 HTML，链接只放行 http(s) / mailto。
'use strict';

const fs = require('fs');
const path = require('path');
const { unzipEntry, unzipMatching, decodeText } = require('./files');
const { rowsOf } = require('./made');

const MAX_TEXT = 2 * 1024 * 1024; // 文字类文件最多在线看 2MB
const MAX_ROWS = 2000; // 表格 / CSV 最多显示这么多行

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function unxml(s) {
  return String(s == null ? '' : s).replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => {
    if (e[0] === '#') {
      const n = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
      try { return String.fromCodePoint(n); } catch { return m; }
    }
    return Object.prototype.hasOwnProperty.call(ENT, e) ? ENT[e] : m;
  });
}
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
function safeHref(raw) {
  const href = unxml(String(raw || '').trim());
  return /^(https?:\/\/|mailto:)/i.test(href) ? href : '';
}

/* ---------------- 通用 XML 扫描 ---------------- */
function isOpenAt(xml, pos, name) {
  if (!xml.startsWith(`<${name}`, pos)) return false;
  const c = xml[pos + name.length + 1];
  return c === '>' || c === ' ' || c === '\t' || c === '\n' || c === '\r' || c === '/';
}
const isCloseAt = (xml, pos, name) => xml.startsWith(`</${name}>`, pos);
function openTagEnd(xml, pos) {
  const gt = xml.indexOf('>', pos);
  return gt < 0 ? xml.length : gt + 1;
}
function findElement(xml, start, name) {
  let depth = 0;
  let pos = start;
  while (pos < xml.length) {
    const lt = xml.indexOf('<', pos);
    if (lt < 0) return null;
    if (isOpenAt(xml, lt, name)) {
      const end = openTagEnd(xml, lt);
      if (xml[end - 2] === '/') {
        if (depth === 0) return { contentStart: end, contentEnd: end, end, selfClose: true };
      } else depth++;
      pos = end;
    } else if (isCloseAt(xml, lt, name)) {
      depth--;
      const end = lt + name.length + 3;
      if (depth === 0) return { contentStart: openTagEnd(xml, start), contentEnd: lt, end };
      pos = end;
    } else pos = lt + 1;
  }
  return null;
}
function scanElements(xml, names) {
  const out = [];
  let i = 0;
  while (i < xml.length) {
    const lt = xml.indexOf('<', i);
    if (lt < 0) break;
    let hit = null;
    for (const name of names) if (isOpenAt(xml, lt, name)) { hit = name; break; }
    if (!hit) { i = lt + 1; continue; }
    const el = findElement(xml, lt, hit);
    if (!el) { i = lt + 1; continue; }
    out.push({ name: hit, ...el });
    i = el.end;
  }
  return out;
}

/* ---------------- Word（docx） ---------------- */
function docxRels(buf) {
  const rels = {};
  try {
    const xml = unzipEntry(buf, 'word/_rels/document.xml.rels').toString('utf8');
    for (const m of xml.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = (/Id="([^"]+)"/.exec(m[0]) || [])[1];
      const target = (/Target="([^"]+)"/.exec(m[0]) || [])[1];
      if (id && target) rels[id] = target;
    }
  } catch { /* 没有链接关系就算了 */ }
  return rels;
}
function docxNumbering(buf) {
  const map = {};
  let xml = '';
  try { xml = unzipEntry(buf, 'word/numbering.xml').toString('utf8'); } catch { return map; }
  const abs = {};
  for (const m of xml.matchAll(/<w:abstractNum\b[^>]*w:abstractNumId="(\d+)"[^>]*>([\s\S]*?)<\/w:abstractNum>/g)) {
    const lvls = {};
    for (const lm of m[2].matchAll(/<w:lvl\b[^>]*w:ilvl="(\d+)"[^>]*>([\s\S]*?)<\/w:lvl>/g)) {
      lvls[Number(lm[1])] = (/<w:numFmt\b[^>]*w:val="([^"]+)"/.exec(lm[2]) || [])[1] || 'bullet';
    }
    abs[m[1]] = lvls;
  }
  for (const m of xml.matchAll(/<w:num\b[^>]*w:numId="(\d+)"[^>]*>([\s\S]*?)<\/w:num>/g)) {
    const aid = (/<w:abstractNumId\b[^>]*w:val="(\d+)"/.exec(m[2]) || [])[1];
    if (aid && abs[aid]) map[m[1]] = abs[aid];
  }
  return map;
}
function docxRunText(rxml) {
  let text = '';
  const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
  let m;
  while ((m = re.exec(rxml))) {
    if (m[0].startsWith('<w:tab')) text += '\t';
    else if (m[0].startsWith('<w:br') || m[0].startsWith('<w:cr')) text += '\n';
    else text += unxml(m[1]);
  }
  return text;
}
function docxRunHtml(rxml) {
  const rPr = (/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/.exec(rxml) || [])[1] || '';
  const bold = /<w:b\b(?![^>]*w:val="(?:0|false|none)")/.test(rPr);
  const italic = /<w:i\b(?![^>]*w:val="(?:0|false|none)")/.test(rPr);
  const strike = /<w:strike\b(?![^>]*w:val="(?:0|false|none)")/.test(rPr);
  const code = /Consolas/.test(rPr);
  const szm = /<w:sz\b[^>]*w:val="(\d+)"/.exec(rPr);
  const sz = szm ? Number(szm[1]) / 2 : 0;
  let text = '';
  const re = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:(?:br|cr)\b[^>]*\/>/g;
  let m;
  while ((m = re.exec(rxml))) {
    if (m[0].startsWith('<w:tab')) text += '\t';
    else if (m[0].startsWith('<w:br') || m[0].startsWith('<w:cr')) text += '<br>';
    else text += esc(unxml(m[1]));
  }
  if (!text) return '';
  if (code) text = `<code>${text}</code>`;
  if (strike) text = `<del>${text}</del>`;
  if (italic) text = `<em>${text}</em>`;
  if (bold) text = `<strong>${text}</strong>`;
  if (sz && sz !== 10.5) text = `<span style="font-size:${sz}pt">${text}</span>`;
  return text;
}
function docxInline(pxml, rels) {
  const body = pxml.replace(/<w:pPr\b[^>]*>[\s\S]*?<\/w:pPr>/, '');
  let out = '';
  let i = 0;
  while (i < body.length) {
    const lt = body.indexOf('<', i);
    if (lt < 0) break;
    if (isOpenAt(body, lt, 'w:hyperlink')) {
      const el = findElement(body, lt, 'w:hyperlink');
      if (!el) break;
      const openTag = body.slice(lt, el.contentStart);
      const rid = (/\br:id="([^"]+)"/.exec(openTag) || [])[1];
      const inner = docxInline(body.slice(el.contentStart, el.contentEnd), rels);
      const href = rid && rels[rid] ? safeHref(rels[rid]) : '';
      out += href && inner ? `<a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${inner}</a>` : inner;
      i = el.end;
    } else if (isOpenAt(body, lt, 'w:r')) {
      const el = findElement(body, lt, 'w:r');
      if (!el) break;
      out += docxRunHtml(body.slice(el.contentStart, el.contentEnd));
      i = el.end;
    } else i = lt + 1;
  }
  return out;
}
function docxParaInfo(pxml) {
  const pPr = (/<w:pPr\b[^>]*>([\s\S]*?)<\/w:pPr>/.exec(pxml) || [])[1] || '';
  const style = (/<w:pStyle\b[^>]*w:val="([^"]+)"/.exec(pPr) || [])[1] || '';
  const numPr = (/<w:numPr\b[^>]*>([\s\S]*?)<\/w:numPr>/.exec(pPr) || [])[1] || '';
  const numId = (/<w:numId\b[^>]*w:val="([^"]+)"/.exec(numPr) || [])[1] || '';
  const ilvl = Number((/<w:ilvl\b[^>]*w:val="([^"]+)"/.exec(numPr) || [])[1] || 0);
  const jc = (/<w:jc\b[^>]*w:val="([^"]+)"/.exec(pPr) || [])[1] || '';
  return { style, numId, ilvl, jc };
}
function docxTable(txml, rels, numbering) {
  const rows = scanElements(txml, ['w:tr']).map((tr) => {
    const rxml = txml.slice(tr.contentStart, tr.contentEnd);
    const trPr = (/<w:trPr\b[^>]*>([\s\S]*?)<\/w:trPr>/.exec(rxml) || [])[1] || '';
    const header = /<w:tblHeader\b/.test(trPr);
    const cells = scanElements(rxml, ['w:tc']).map((tc) => {
      const cxml = rxml.slice(tc.contentStart, tc.contentEnd);
      const tcPr = (/<w:tcPr\b[^>]*>([\s\S]*?)<\/w:tcPr>/.exec(cxml) || [])[1] || '';
      const span = Number((/<w:gridSpan\b[^>]*w:val="(\d+)"/.exec(tcPr) || [])[1] || 1);
      return { html: docxBlocks(cxml, rels, numbering), span: Math.max(1, span) };
    });
    return { header, cells };
  }).filter((r) => r.cells.length);
  if (!rows.length) return '';
  const spaced = /<w:tblCellSpacing\b/.test(txml);
  if (rows.length === 1 && rows[0].cells.length === 1) {
    return `<blockquote class="viewer-callout">${rows[0].cells[0].html}</blockquote>`;
  }
  if (rows.length === 1 && rows[0].cells.length > 1 && spaced) {
    return `<div class="viewer-cards cols-${Math.min(4, rows[0].cells.length)}">${rows[0].cells.map((c) => `<div class="viewer-card">${c.html}</div>`).join('')}</div>`;
  }
  const cellHtml = (c, tag) => `<${tag}${c.span > 1 ? ` colspan="${c.span}"` : ''}>${c.html || ''}</${tag}>`;
  const rowHtml = (r, tag) => `<tr>${r.cells.map((c) => cellHtml(c, tag)).join('')}</tr>`;
  const head = rows[0].header;
  const body = head ? rows.slice(1) : rows;
  return `<div class="viewer-table-wrap"><table class="viewer-doc-table">${head ? `<thead>${rowHtml(rows[0], 'th')}</thead>` : ''}<tbody>${body.map((r) => rowHtml(r, 'td')).join('')}</tbody></table></div>`;
}
function docxBlocks(xml, rels, numbering) {
  const els = scanElements(xml, ['w:p', 'w:tbl']);
  const out = [];
  let list = null;
  let code = null;
  let quote = null;
  const flushList = () => {
    if (!list) return;
    const tag = list.ordered ? 'ol' : 'ul';
    out.push(`<${tag}>${list.items.map((it) => `<li${it.lv ? ` style="margin-left:${it.lv * 1.2}em"` : ''}>${it.html}</li>`).join('')}</${tag}>`);
    list = null;
  };
  const flushCode = () => { if (!code) return; out.push(`<pre><code>${code.map((l) => esc(l)).join('\n')}</code></pre>`); code = null; };
  const flushQuote = () => { if (!quote) return; out.push(`<blockquote>${quote.map((q) => `<p>${q}</p>`).join('')}</blockquote>`); quote = null; };
  const flushAll = () => { flushList(); flushCode(); flushQuote(); };
  for (const el of els) {
    if (el.name === 'w:tbl') {
      flushAll();
      out.push(docxTable(xml.slice(el.contentStart, el.contentEnd), rels, numbering));
      continue;
    }
    const pxml = xml.slice(el.contentStart, el.contentEnd);
    const info = docxParaInfo(pxml);
    if (info.style === 'Code') {
      flushList(); flushQuote();
      let line = '';
      for (const r of scanElements(pxml, ['w:r'])) line += docxRunText(pxml.slice(r.contentStart, r.contentEnd));
      (code || (code = [])).push(line);
      continue;
    }
    flushCode();
    const html = docxInline(pxml, rels);
    if (info.style === 'Quote') {
      flushList();
      if (html.trim()) (quote || (quote = [])).push(html);
      continue;
    }
    flushQuote();
    const isList = info.numId || info.style === 'ListParagraph';
    if (isList) {
      if (!html.trim()) continue;
      const fmt = info.numId && numbering[info.numId] ? numbering[info.numId][info.ilvl] : '';
      const ordered = fmt ? fmt !== 'bullet' && fmt !== 'none' : info.numId !== '1';
      if (!list || list.ordered !== ordered) { flushList(); list = { ordered, items: [] }; }
      list.items.push({ html, lv: info.ilvl });
      continue;
    }
    flushList();
    if (!html.trim()) continue;
    const tag = info.style === 'Title' ? 'h1'
      : info.style === 'Heading1' ? 'h2'
        : info.style === 'Heading2' ? 'h3'
          : info.style === 'Heading3' ? 'h4'
            : info.style === 'Heading4' ? 'h5' : 'p';
    const align = info.jc === 'center' ? ' style="text-align:center"' : info.jc === 'right' ? ' style="text-align:right"' : '';
    out.push(`<${tag}${align}>${html}</${tag}>`);
  }
  flushAll();
  return out.join('');
}
function docxPreview(buf) {
  let xml;
  try { xml = unzipEntry(buf, 'word/document.xml').toString('utf8'); } catch { throw new Error('这个 docx 里读不到正文'); }
  const m = /<w:body\b[^>]*>([\s\S]*)<\/w:body>/.exec(xml);
  const body = m ? m[1] : xml;
  return docxBlocks(body, docxRels(buf), docxNumbering(buf));
}

/* ---------------- Excel（xlsx） ---------------- */
function colIndex(ref) {
  let n = 0;
  for (const c of String(ref || '').replace(/\d+$/, '')) n = n * 26 + c.toUpperCase().charCodeAt(0) - 64;
  return n - 1;
}
function xlsxStyles(buf) {
  let xml = '';
  try { xml = unzipEntry(buf, 'xl/styles.xml').toString('utf8'); } catch { return { xfs: [] }; }
  const fonts = [...xml.matchAll(/<font>([\s\S]*?)<\/font>/g)].map((m) => ({
    bold: /<b\s*\/>|<b\s/.test(m[1]),
    size: Number((/<sz\b[^>]*val="([\d.]+)"/.exec(m[1]) || [])[1] || 11),
    color: (((/<color\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/.exec(m[1]) || [])[1] || '').slice(-6)).toUpperCase(),
  }));
  const fills = [...xml.matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map((m) => {
    const fg = (/<fgColor\b[^>]*rgb="([0-9A-Fa-f]{6,8})"/.exec(m[1]) || [])[1];
    return { solid: /<patternFill\b[^>]*patternType="solid"/.test(m[1]), color: fg ? fg.slice(-6).toUpperCase() : '' };
  });
  const block = (/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(xml) || [])[1] || '';
  const xfs = [];
  for (const m of block.matchAll(/<xf\b([^>]*?)(?:\/>|>([\s\S]*?)<\/xf>)/g)) {
    const fontId = Number((/\bfontId="(\d+)"/.exec(m[1]) || [])[1] || 0);
    const fillId = Number((/\bfillId="(\d+)"/.exec(m[1]) || [])[1] || 0);
    const align = (/<alignment\b[^>]*horizontal="([^"]+)"/.exec(m[2] || '') || [])[1] || '';
    xfs.push({ font: fonts[fontId] || { bold: false, size: 11, color: '' }, fill: fills[fillId] || { solid: false, color: '' }, align });
  }
  return { xfs };
}
function xlsxShared(buf) {
  try {
    const xml = unzipEntry(buf, 'xl/sharedStrings.xml').toString('utf8');
    return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => {
      const clean = m[1].replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
      return unxml([...clean.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((t) => t[1]).join(''));
    });
  } catch { return []; }
}
function xlsxWorkbook(buf) {
  let wb = '';
  try { wb = unzipEntry(buf, 'xl/workbook.xml').toString('utf8'); } catch { throw new Error('这个 xlsx 里读不到工作簿'); }
  let relsXml = '';
  try { relsXml = unzipEntry(buf, 'xl/_rels/workbook.xml.rels').toString('utf8'); } catch { /* 单表文件可能没有 */ }
  const rels = {};
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = (/Id="([^"]+)"/.exec(m[0]) || [])[1];
    const target = (/Target="([^"]+)"/.exec(m[0]) || [])[1];
    if (id && target) rels[id] = target.replace(/^\/?(xl\/)?/, 'xl/');
  }
  const list = [];
  for (const m of wb.matchAll(/<sheet\b[^>]*>/g)) {
    const name = unxml((/\bname="([^"]*)"/.exec(m[0]) || [])[1] || '表');
    const rid = (/\br:id="([^"]+)"/.exec(m[0]) || [])[1];
    list.push({ name, path: rels[rid] || '' });
  }
  return list;
}
const isLightColor = (c) => { const n = parseInt(c, 16); return Number.isFinite(n) && ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255) > 560; };
const isDarkColor = (c) => { const n = parseInt(c, 16); return Number.isFinite(n) && ((n >> 16) & 255) + ((n >> 8) & 255) + (n & 255) < 260; };
function xlsxSheetHtml(buf, sheetPath, shared, styles) {
  let xml;
  try { xml = unzipEntry(buf, sheetPath).toString('utf8'); } catch { return { html: '', rows: 0 }; }
  const cols = [];
  for (const m of xml.matchAll(/<col\b[^>]*>/g)) {
    const min = Number((/\bmin="(\d+)"/.exec(m[0]) || [])[1] || 0);
    const max = Number((/\bmax="(\d+)"/.exec(m[0]) || [])[1] || 0);
    const width = Number((/\bwidth="([\d.]+)"/.exec(m[0]) || [])[1] || 0);
    if (min && max && width) for (let c = min; c <= Math.min(max, 60); c++) cols[c - 1] = Math.max(cols[c - 1] || 0, width);
  }
  const merges = [];
  const mergeStart = new Map();
  const covered = new Set();
  for (const m of xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
    const r1 = Number(m[1].replace(/[A-Z]+/g, '')) - 1;
    const c1 = colIndex(m[1]);
    const r2 = Number(m[2].replace(/[A-Z]+/g, '')) - 1;
    const c2 = colIndex(m[2]);
    const span = { colSpan: c2 - c1 + 1, rowSpan: r2 - r1 + 1 };
    merges.push({ r1, c1, r2, c2 });
    mergeStart.set(`${r1},${c1}`, span);
    for (let r = r1; r <= r2; r++) for (let c = c1; c <= c2; c++) if (r !== r1 || c !== c1) covered.add(`${r},${c}`);
  }
  const rows = [];
  let maxCol = 0;
  let truncated = false;
  for (const rm of xml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const rNum = Number((/\br="(\d+)"/.exec(rm[1]) || [])[1] || rows.length + 1) - 1;
    if (rows.length >= MAX_ROWS) { truncated = true; break; }
    const cells = [];
    let nextCol = 0;
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = cm[1];
      const body = cm[2] || '';
      const ref = (/\br="([A-Z]+\d+)"/.exec(attrs) || [])[1];
      const col = ref ? colIndex(ref) : nextCol;
      nextCol = col + 1;
      const t = (/\bt="(\w+)"/.exec(attrs) || [])[1] || '';
      const s = Number((/\bs="(\d+)"/.exec(attrs) || [])[1] || 0);
      let text = '';
      if (t === 'inlineStr') text = unxml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]).join(''));
      else {
        const v = (/<v>([\s\S]*?)<\/v>/.exec(body) || [])[1];
        if (t === 's') text = shared[Number(v)] ?? '';
        else if (t === 'b') text = v === '1' ? 'TRUE' : 'FALSE';
        else text = v !== undefined ? unxml(v) : '';
      }
      const xf = styles.xfs[s] || null;
      const cls = [];
      if (xf) {
        if (xf.font.size >= 14) cls.push('vx-title');
        else if (xf.font.bold && ((xf.font.color && isLightColor(xf.font.color)) || (xf.fill.solid && isDarkColor(xf.fill.color)))) cls.push('vx-head');
        else if (xf.font.size <= 10 && !xf.font.bold) cls.push('vx-sub');
        if (xf.align === 'right') cls.push('vx-right');
        else if (xf.align === 'center') cls.push('vx-center');
      }
      cells.push({ col, text, cls: cls.join(' ') });
      maxCol = Math.max(maxCol, col + 1);
    }
    if (cells.length) rows.push({ r: rNum, cells });
  }
  for (const mg of merges) maxCol = Math.max(maxCol, mg.c2 + 1);
  const body = [];
  for (const row of rows) {
    const byCol = new Map(row.cells.map((c) => [c.col, c]));
    const out = [];
    for (let c = 0; c < maxCol; c++) {
      const key = `${row.r},${c}`;
      if (covered.has(key)) continue;
      const cell = byCol.get(c);
      const span = mergeStart.get(key);
      if (!cell && !span) { out.push('<td></td>'); continue; }
      const attrs = `${span && span.colSpan > 1 ? ` colspan="${span.colSpan}"` : ''}${span && span.rowSpan > 1 ? ` rowspan="${span.rowSpan}"` : ''}${cell && cell.cls ? ` class="${cell.cls}"` : ''}`;
      out.push(`<td${attrs}>${esc(cell ? cell.text : '')}</td>`);
    }
    if (out.length) body.push(`<tr>${out.join('')}</tr>`);
  }
  const colgroup = cols.some((w) => w) ? `<colgroup>${Array.from({ length: maxCol }, (_, i) => `<col style="width:${Math.round((cols[i] || 8.43) * 7.2)}px">`).join('')}</colgroup>` : '';
  const html = body.length ? `<div class="viewer-table-wrap"><table class="viewer-table">${colgroup}<tbody>${body.join('')}</tbody></table></div>${truncated ? `<p class="viewer-note">只显示前 ${MAX_ROWS} 行，完整内容请下载原件</p>` : ''}` : '<p class="viewer-note">这张表是空的</p>';
  return { html, rows: rows.length, truncated };
}
function xlsxPreview(buf) {
  const shared = xlsxShared(buf);
  const styles = xlsxStyles(buf);
  const list = xlsxWorkbook(buf);
  const sheets = [];
  for (const s of list) {
    if (!s.path) continue;
    const r = xlsxSheetHtml(buf, s.path, shared, styles);
    sheets.push({ name: s.name, html: r.html });
  }
  if (!sheets.length) throw new Error('这个 xlsx 里没有可显示的工作表');
  return sheets;
}

/* ---------------- PowerPoint（pptx） ---------------- */
function pptxNotes(buf) {
  const notes = new Map();
  let entries = [];
  try { entries = unzipMatching(buf, (name) => /^ppt\/notesSlides\/notesSlide\d+\.xml$/i.test(name)); } catch { return notes; }
  for (const e of entries) {
    const n = Number((/notesSlide(\d+)\.xml$/i.exec(e.name) || [])[1] || 0);
    const xml = e.content.toString('utf8');
    const text = [...xml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => unxml(m[1])).join(' ').replace(/\s+/g, ' ').trim();
    if (n && text) notes.set(n, text);
  }
  return notes;
}
function pptxShapeHtml(xml) {
  const off = /<a:off\b([^>]*)\/>/.exec(xml);
  const ext = /<a:ext\b([^>]*)\/>/.exec(xml);
  if (!off || !ext) return '';
  const num = (s, k) => Number((new RegExp(`\\b${k}="(-?\\d+)"`).exec(s) || [])[1] || 0);
  const x = num(off[1], 'x');
  const y = num(off[1], 'y');
  const cx = num(ext[1], 'cx');
  const cy = num(ext[1], 'cy');
  if (!cx || !cy) return '';
  const spPr = (/<p:spPr\b[^>]*>([\s\S]*?)<\/p:spPr>/.exec(xml) || [])[1] || '';
  const fill = (/<a:solidFill>\s*<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(spPr) || [])[1];
  const body = (/<p:txBody\b[^>]*>([\s\S]*?)<\/p:txBody>/.exec(xml) || [])[1] || '';
  const anchor = (/\banchor="([^"]+)"/.exec(body) || [])[1] || 't';
  let inner = '';
  if (body) {
    const paras = [];
    for (const pm of body.matchAll(/<a:p>([\s\S]*?)<\/a:p>/g)) {
      const pxml = pm[1];
      const pPr = (/<a:pPr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/a:pPr>)/.exec(pxml) || []);
      const pAttrs = pPr[1] || '';
      const pBody = pPr[2] || '';
      const algn = (/\balgn="([^"]+)"/.exec(pAttrs) || [])[1] || '';
      const marL = Number((/\bmarL="(-?\d+)"/.exec(pAttrs) || [])[1] || 0);
      const bu = (/<a:buChar\b[^>]*char="([^"]*)"/.exec(pBody) || [])[1];
      const buNone = /<a:buNone\b/.test(pBody);
      const runs = [];
      for (const rm of pxml.matchAll(/<a:r>([\s\S]*?)<\/a:r>/g)) {
        const rxml = rm[1];
        const rPr = (/<a:rPr\b([^>]*?)(?:\/>|>([\s\S]*?)<\/a:rPr>)/.exec(rxml) || []);
        const attrs = rPr[1] || '';
        const rBody = rPr[2] || '';
        const sz = Number((/\bsz="(\d+)"/.exec(attrs) || [])[1] || 1800);
        const bold = /\bb="1"/.test(attrs);
        const italic = /\bi="1"/.test(attrs);
        const color = (/<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(rBody) || [])[1];
        const text = [...rxml.matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((m) => unxml(m[1])).join('');
        if (!text) continue;
        let h = esc(text).replace(/\n/g, '<br>');
        if (bold) h = `<strong>${h}</strong>`;
        if (italic) h = `<em>${h}</em>`;
        const style = [`font-size:${(sz / 960).toFixed(3)}cqw`];
        if (color) style.push(`color:#${color}`);
        runs.push(`<span style="${style.join(';')}">${h}</span>`);
      }
      const brs = /<a:br\b/.test(pxml) && !runs.length ? '<br>' : '';
      const content = runs.join('') + brs;
      if (!content && !bu) continue;
      const pStyle = [];
      if (algn === 'ctr' || algn === 'center') pStyle.push('text-align:center');
      else if (algn === 'r') pStyle.push('text-align:right');
      if (marL > 0) pStyle.push(`padding-left:${(marL / 12192000 * 100).toFixed(2)}cqw`);
      const bullet = bu && !buNone ? `<span class="viewer-slide-bullet" style="font-size:${(1800 / 960).toFixed(3)}cqw">${esc(unxml(bu))}</span>` : '';
      paras.push(`<p style="${pStyle.join(';')}">${bullet}${content}</p>`);
    }
    inner = paras.join('');
  }
  const style = [
    `left:${(x / 12192000 * 100).toFixed(3)}%`,
    `top:${(y / 6858000 * 100).toFixed(3)}%`,
    `width:${(cx / 12192000 * 100).toFixed(3)}%`,
    `height:${(cy / 6858000 * 100).toFixed(3)}%`,
  ];
  if (fill) style.push(`background:#${fill}`);
  if (anchor === 'ctr') style.push('justify-content:center');
  else if (anchor === 'b') style.push('justify-content:flex-end');
  if (!inner && !fill) return '';
  return `<div class="viewer-slide-shape${anchor === 'ctr' ? ' anchor-ctr' : ''}" style="${style.join(';')}">${inner}</div>`;
}
function pptxFrameHtml(xml) {
  const off = /<a:off\b([^>]*)\/>/.exec(xml);
  const ext = /<a:ext\b([^>]*)\/>/.exec(xml);
  if (!off || !ext) return '';
  const num = (s, k) => Number((new RegExp(`\\b${k}="(-?\\d+)"`).exec(s) || [])[1] || 0);
  const x = num(off[1], 'x');
  const y = num(off[1], 'y');
  const cx = num(ext[1], 'cx');
  const cy = num(ext[1], 'cy');
  const tbl = (/<a:tbl>([\s\S]*?)<\/a:tbl>/.exec(xml) || [])[1];
  if (!tbl || !cx || !cy) return '';
  const rows = [...tbl.matchAll(/<a:tr\b[^>]*>([\s\S]*?)<\/a:tr>/g)].map((rm) => {
    const cells = [...rm[1].matchAll(/<a:tc\b[^>]*>([\s\S]*?)<\/a:tc>/g)].map((cm) => {
      const text = [...cm[1].matchAll(/<a:t\b[^>]*>([\s\S]*?)<\/a:t>/g)].map((t) => unxml(t[1])).join('');
      return `<td>${esc(text)}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('');
  return `<div class="viewer-slide-shape viewer-slide-table" style="left:${(x / 12192000 * 100).toFixed(3)}%;top:${(y / 6858000 * 100).toFixed(3)}%;width:${(cx / 12192000 * 100).toFixed(3)}%;height:${(cy / 6858000 * 100).toFixed(3)}%"><table>${rows}</table></div>`;
}
function pptxPreview(buf) {
  let entries = [];
  try { entries = unzipMatching(buf, (name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name)); } catch { throw new Error('这个 pptx 里读不到幻灯片'); }
  if (!entries.length) throw new Error('这个 pptx 里没有幻灯片');
  const notes = pptxNotes(buf);
  const list = entries.map((e) => ({ no: Number((/slide(\d+)\.xml$/i.exec(e.name) || [])[1] || 0), xml: e.content.toString('utf8') })).sort((a, b) => a.no - b.no);
  const html = list.map((s) => {
    const bg = (() => {
      const block = (/<p:bg>([\s\S]*?)<\/p:bg>/.exec(s.xml) || [])[1] || '';
      return (/<a:srgbClr\b[^>]*val="([0-9A-Fa-f]{6})"/.exec(block) || [])[1] || 'FFFFFF';
    })();
    const tree = (/<p:spTree>([\s\S]*?)<\/p:spTree>/.exec(s.xml) || [])[1] || s.xml;
    const shapes = [];
    for (const m of tree.matchAll(/<p:sp>([\s\S]*?)<\/p:sp>/g)) shapes.push({ kind: 'sp', xml: m[1], index: m.index });
    for (const m of tree.matchAll(/<p:graphicFrame\b[^>]*>([\s\S]*?)<\/p:graphicFrame>/g)) shapes.push({ kind: 'gf', xml: m[1], index: m.index });
    shapes.sort((a, b) => a.index - b.index);
    const inner = shapes.map((s2) => (s2.kind === 'sp' ? pptxShapeHtml(s2.xml) : pptxFrameHtml(s2.xml))).join('');
    const note = notes.get(s.no);
    return `<section class="viewer-slide"><div class="viewer-slide-head"><span>第 ${s.no} 页</span></div><div class="viewer-slide-canvas" style="background:#${bg}">${inner || '<div class="viewer-slide-empty">这一页没有文字</div>'}</div>${note ? `<div class="viewer-slide-notes">备注：${esc(note)}</div>` : ''}</section>`;
  }).join('');
  return html;
}

/* ---------------- 文字 / CSV ---------------- */
function splitTable(text, ext) {
  if (ext === 'tsv') {
    return String(text).split(/\r?\n/).filter((l) => l.length).map((l) => l.split('\t'));
  }
  return rowsOf(text);
}

/**
 * 生成一个交付文件的在线预览数据。
 * @param {string} filePath 原文件路径
 * @param {{ id:string, name:string, ext:string, kind?:string, size?:number, at?:number, about?:string }} meta
 */
function previewMade(filePath, meta) {
  const ext = String(meta.ext || path.extname(meta.name || '').replace(/^\./, '')).toLowerCase();
  const base = { id: meta.id, name: meta.name, ext, kind: meta.kind || '', size: meta.size || 0, at: meta.at || 0, ...(meta.about ? { about: meta.about } : {}) };
  if (ext === 'pdf') return { ...base, mode: 'pdf', url: `/api/made/${encodeURIComponent(meta.id)}?inline=1` };
  if (ext === 'svg') return { ...base, mode: 'svg', url: `/api/made/${encodeURIComponent(meta.id)}?inline=1` };
  if (!['docx', 'xlsx', 'pptx', 'md', 'markdown', 'txt', 'json', 'html', 'htm', 'csv', 'tsv'].includes(ext)) {
    return { ...base, mode: 'none', note: '这种文件不能在线查看，请下载原件' };
  }
  const buf = fs.readFileSync(filePath);
  if (ext === 'docx') return { ...base, mode: 'doc', html: docxPreview(buf) };
  if (ext === 'xlsx') return { ...base, mode: 'xlsx', sheets: xlsxPreview(buf) };
  if (ext === 'pptx') return { ...base, mode: 'pptx', html: pptxPreview(buf) };
  if (ext === 'md' || ext === 'markdown' || ext === 'txt' || ext === 'json' || ext === 'html' || ext === 'htm') {
    let text = decodeText(buf);
    const truncated = text.length > MAX_TEXT;
    if (truncated) text = text.slice(0, MAX_TEXT);
    if (ext === 'json') {
      try { text = JSON.stringify(JSON.parse(text), null, 2); } catch { /* 不是合法 JSON 就按原文显示 */ }
    }
    const mode = ext === 'md' || ext === 'markdown' ? 'md' : 'txt';
    return { ...base, mode, text, ...(truncated ? { truncated: true } : {}), ...(ext === 'html' || ext === 'htm' ? { note: '网页文件只显示源码，下载后可用浏览器打开' } : {}) };
  }
  if (ext === 'csv' || ext === 'tsv') {
    const text = decodeText(buf);
    const rows = splitTable(text, ext).slice(0, MAX_ROWS);
    const total = splitTable(text, ext).length;
    return { ...base, mode: 'csv', rows, ...(total > MAX_ROWS ? { truncated: true, total } : {}) };
  }
}

module.exports = { previewMade, docxPreview, xlsxPreview, pptxPreview };
