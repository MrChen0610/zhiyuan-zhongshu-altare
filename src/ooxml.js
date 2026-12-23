// 交文件：自己写出 Word（docx）、Excel（xlsx）、PowerPoint（pptx）和 PDF HTML，不靠第三方库。
// 内置 doc-kit 主题色系与组件库（KPI 指标卡、提示框、双栏对比、流程步骤、PPT 9 种版式、Excel 财务报表样式）。
'use strict';

const zlib = require('zlib');
const { getTheme } = require('./doc-kit');

// ---------- zip ----------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** entries：[[路径, 字符串或 Buffer]] → zip 的 Buffer */
function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const time = ((12 << 11) | (0 << 5)) & 0xffff;
  const date = (((2026 - 1980) << 9) | (1 << 5) | 1) & 0xffff;
  for (const [name, content] of entries) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const packed = zlib.deflateRawSync(data, { level: 9 });
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(packed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, packed);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + packed.length;
  }
  const dir = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, dir, end]);
}

// ---------- 共用 ----------
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const esc = (s) => String(s ?? '')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PKG_REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
const rels = (list) => `${XML_HEAD}<Relationships xmlns="${PKG_REL}">${list.map(([id, type, target, external]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;
const types = (overrides, defaults = []) => `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${defaults.map(([ext, t]) => `<Default Extension="${ext}" ContentType="${t}"/>`).join('')}${overrides.map(([part, t]) => `<Override PartName="${part}" ContentType="${t}"/>`).join('')}</Types>`;
const core = (title) => `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(title)}</dc:title><dc:creator>知远中枢</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</dcterms:created></cp:coreProperties>`;
const CORE_TYPE = ['/docProps/core.xml', 'application/vnd.openxmlformats-package.core-properties+xml'];

// ---------- Markdown + 组件块 → 块 ----------
const parseNum = (raw) => {
  const s = String(raw || '').replace(/,/g, '').trim();
  const m = s.match(/-?\d+(?:\.\d+)?/);
  return m ? Number(m[0]) : 0;
};
const parsePct = (raw) => {
  const s = String(raw || '').trim();
  const n = parseNum(s);
  if (!Number.isFinite(n)) return 0;
  if (s.includes('%')) return Math.max(0, Math.min(100, n));
  if (n > 0 && n <= 1) return Math.round(n * 100);
  return Math.max(0, Math.min(100, n));
};
/**
 * 支持标准 Markdown 与 9 类组件围栏块：
 *   :::callout[标题] / :::tip[标题] / :::warn[标题] / :::danger[标题] / :::note[标题]
 *   :::kpi       每行 "- 指标名 | 数值 | 说明"
 *   :::columns   中间用 "|||" 分隔左右两栏
 *   :::steps     每行 "1. 标题 | 说明"
 *   :::chart[标题|bar/hbar/line/donut]  每行 "- 类目 | 数值 | 说明(可选)"
 *   :::progress[标题]  每行 "- 项目 | 85% | 说明(可选)"
 *   :::timeline[标题]  每行 "- 时间 | 标题 | 说明(可选) | done/active/next"
 *   :::matrix[标题]    每行 "- 象限名 | 要点1；要点2"（2×2 四象限/SWOT）
 *   :::badges          每行 "- 标签 | ok/warn/danger/info/muted"
 */
function blocks(text) {
  const lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  const out = [];
  let i = 0;
  const isTableSep = (l) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(l || '');
  const cells = (l) => l.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const lang = line.trim().slice(3).trim();
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      out.push({ type: 'code', lang, lines: body });
      continue;
    }
    const comp = line.match(/^\s*:::(callout|tip|warn|warning|danger|note|kpi|columns|steps|chart|progress|timeline|matrix|badges|tags)(?:\s*\[([^\]]*)\]|\s+(.+))?\s*$/i);
    if (comp) {
      const kind = comp[1].toLowerCase();
      const title = (comp[2] || comp[3] || '').trim();
      const body = [];
      i++;
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      if (kind === 'kpi') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [label = '', value = '', note = ''] = l.split('|').map((x) => x.trim());
          return { label, value, note };
        }).filter((x) => x.label || x.value);
        if (items.length) out.push({ type: 'kpi', items: items.slice(0, 4) });
      } else if (kind === 'columns') {
        const sepIdx = body.findIndex((l) => /^\s*\|\|\|\s*$/.test(l));
        const leftText = (sepIdx >= 0 ? body.slice(0, sepIdx) : body).join('\n');
        const rightText = (sepIdx >= 0 ? body.slice(sepIdx + 1) : []).join('\n');
        out.push({ type: 'columns', left: blocks(leftText), right: blocks(rightText) });
      } else if (kind === 'steps') {
        const items = body.map((l) => l.trim()).filter(Boolean).map((l, idx) => {
          const m = l.match(/^(?:(\d+)[.)]\s*|[-*+•]\s*)?(.*)$/);
          const [stTitle = '', desc = ''] = (m ? m[2] : l).split('|').map((x) => x.trim());
          return { step: m && m[1] ? m[1] : String(idx + 1), title: stTitle, desc };
        });
        if (items.length) out.push({ type: 'steps', items: items.slice(0, 6) });
      } else if (kind === 'chart') {
        const headParts = title.split('|').map((x) => x.trim()).filter(Boolean);
        let chartKind = 'bar';
        let chartTitle = '';
        for (const hp of headParts) {
          if (/^(bar|hbar|line|donut|pie)$/i.test(hp)) chartKind = hp.toLowerCase() === 'pie' ? 'donut' : hp.toLowerCase();
          else if (!chartTitle) chartTitle = hp;
        }
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [label = '', rawVal = '0', note = ''] = l.split('|').map((x) => x.trim());
          return { label, value: parseNum(rawVal), raw: rawVal || '0', note };
        }).filter((x) => x.label).slice(0, 10);
        if (items.length) out.push({ type: 'chart', chartKind, title: chartTitle, items });
      } else if (kind === 'progress') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [label = '', rawPct = '0', note = ''] = l.split('|').map((x) => x.trim());
          const pct = parsePct(rawPct);
          return { label, pct, raw: rawPct || `${pct}%`, note };
        }).filter((x) => x.label).slice(0, 10);
        if (items.length) out.push({ type: 'progress', title, items });
      } else if (kind === 'timeline') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [when = '', evTitle = '', desc = '', status = ''] = l.split('|').map((x) => x.trim());
          const st = /^(done|active|next|warn)$/i.test(status) ? status.toLowerCase() : '';
          return { when, title: evTitle || when, desc, status: st };
        }).filter((x) => x.when || x.title).slice(0, 10);
        if (items.length) out.push({ type: 'timeline', title, items });
      } else if (kind === 'matrix') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [quad = '', content = ''] = l.split('|').map((x) => x.trim());
          const points = content.split(/[;；]/).map((x) => x.trim()).filter(Boolean);
          return { title: quad, points };
        }).filter((x) => x.title).slice(0, 4);
        if (items.length) out.push({ type: 'matrix', title, items });
      } else if (kind === 'badges' || kind === 'tags') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).flatMap((l) => {
          if (l.includes('|')) {
            const [label = '', tone = 'info'] = l.split('|').map((x) => x.trim());
            const normTone = /^(ok|success|green)$/i.test(tone) ? 'ok' : /^(warn|warning|amber|orange)$/i.test(tone) ? 'warn' : /^(danger|err|error|red)$/i.test(tone) ? 'danger' : /^(muted|gray|neutral)$/i.test(tone) ? 'muted' : 'info';
            return label ? [{ label, tone: normTone }] : [];
          }
          return l.split(/[,，]/).map((x) => x.trim()).filter(Boolean).map((label) => ({ label, tone: 'info' }));
        }).slice(0, 16);
        if (items.length) out.push({ type: 'badges', items });
      } else {
        const normKind = kind === 'warning' ? 'warn' : kind;
        const defaultTitle = { callout: '核心要点', tip: '建议与提示', warn: '注意事项', danger: '风险警示', note: '说明' }[normKind] || '要点';
        out.push({ type: 'callout', kind: normKind, title: title || defaultTitle, lines: body.filter((l) => l.trim()) });
      }
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) { out.push({ type: 'heading', level: h[1].length, text: h[2].replace(/\s+#+\s*$/, '') }); i++; continue; }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push({ type: 'hr' }); i++; continue; }
    if (/^\s*>/.test(line)) {
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      out.push({ type: 'quote', lines: body.filter((l) => l.trim()) });
      continue;
    }
    if (line.includes('|') && isTableSep(lines[i + 1])) {
      const rows = [cells(line)];
      const sep = cells(lines[i + 1]);
      i += 2;
      while (i < lines.length && lines[i].includes('|') && lines[i].trim()) rows.push(cells(lines[i++]));
      const NUM = /^[-+]?[¥$€£]?\s*\d[\d,]*(\.\d+)?\s*(%|元|万|亿|k|K|M)?$/;
      const align = rows[0].map((_, c) => {
        const s = sep[c] || '';
        if (/^:-+:$/.test(s)) return 'center';
        if (/^-+:$/.test(s)) return 'right';
        if (/^:-+$/.test(s)) return 'left';
        const body = rows.slice(1).map((r) => (r[c] || '').replace(/\*\*/g, '').trim()).filter(Boolean);
        return body.length && body.every((v) => NUM.test(v)) ? 'right' : 'left';
      });
      out.push({ type: 'table', rows, align });
      continue;
    }
    const li = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const items = [];
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
        if (!m || (/\d/.test(m[2]) !== ordered && m[1].length < 2)) break;
        items.push({ level: Math.min(2, Math.floor(m[1].replace(/\t/g, '    ').length / 2)), text: m[3], ordered: /\d/.test(m[2]) });
        i++;
      }
      out.push({ type: 'list', ordered, items });
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|```|:::|>|([-*+•]|\d+[.)])\s)/.test(lines[i]) && !(lines[i].includes('|') && isTableSep(lines[i + 1]))) para.push(lines[i++].trim());
    if (!para.length) para.push(lines[i++].trim());
    out.push({ type: 'para', text: para.join('\n') });
  }
  return out;
}

/** 行内：拆成一段段 {text, bold, italic, code, strike, link} */
function spans(text) {
  const out = [];
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*|__[^_\n]+__)|(\*[^*\s][^*\n]*\*)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m;
  const s = String(text || '');
  while ((m = re.exec(s))) {
    if (m.index > last) out.push({ text: s.slice(last, m.index) });
    if (m[1]) out.push({ text: m[1].slice(1, -1), code: true });
    else if (m[2]) out.push({ text: m[2].slice(2, -2), bold: true });
    else if (m[3]) out.push({ text: m[3].slice(1, -1), italic: true });
    else if (m[4]) out.push({ text: m[4].slice(2, -2), strike: true });
    else out.push({ text: m[5].slice(1, m[5].indexOf('](')), link: m[6] });
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ text: s.slice(last) });
  return out;
}
const plain = (text) => spans(text).map((x) => x.text).join('');

// ---------- Word (docx) ----------
const W_NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const FONT_LATIN = 'Calibri';
const FONT_EA = 'Microsoft YaHei';

function docxStyles(T) {
  return `${XML_HEAD}<w:styles ${W_NS}>
<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="${FONT_LATIN}" w:hAnsi="${FONT_LATIN}" w:eastAsia="${FONT_EA}" w:cs="${FONT_LATIN}"/><w:color w:val="${T.ink}"/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="en-US" w:eastAsia="zh-CN"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="130" w:line="320" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>
<w:style w:type="paragraph" w:styleId="Title"><w:name w:val="Title"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="0" w:after="240"/><w:pBdr><w:bottom w:val="single" w:sz="16" w:space="8" w:color="${T.primary}"/></w:pBdr></w:pPr><w:rPr><w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="44"/><w:szCs w:val="44"/></w:rPr></w:style>
${[1, 2, 3, 4].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:spacing w:before="${[0, 340, 260, 200, 160][n]}" w:after="${[0, 140, 110, 90, 70][n]}"/><w:outlineLvl w:val="${n - 1}"/>${n === 1 ? `<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${T.border}"/></w:pBdr>` : ''}</w:pPr><w:rPr><w:b/><w:color w:val="${['', T.primary, T.primaryDark, T.ink, T.muted][n]}"/><w:sz w:val="${[0, 32, 26, 23, 21][n]}"/><w:szCs w:val="${[0, 32, 26, 23, 21][n]}"/></w:rPr></w:style>`).join('\n')}
<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="260" w:right="160"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="${T.accent}"/></w:pBdr><w:spacing w:before="60" w:after="80" w:line="300" w:lineRule="auto"/></w:pPr><w:rPr><w:color w:val="${T.muted}"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="140" w:right="140"/><w:spacing w:after="0" w:line="250" w:lineRule="auto"/><w:shd w:val="clear" w:color="auto" w:fill="${T.inlineCodeBg}"/><w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="${T.borderStrong}"/></w:pBdr></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:eastAsia="${FONT_EA}"/><w:color w:val="${T.ink}"/><w:sz w:val="18"/></w:rPr></w:style>
<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="70"/></w:pPr></w:style>
<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="${T.accent}"/><w:u w:val="single"/></w:rPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:pPr><w:spacing w:after="0"/></w:pPr><w:tblPr><w:tblBorders>${['top', 'bottom', 'insideH'].map((b) => `<w:${b} w:val="single" w:sz="4" w:space="0" w:color="${T.border}"/>`).join('')}<w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="${T.border}"/></w:tblBorders><w:tblCellMar><w:top w:w="95" w:type="dxa"/><w:left w:w="130" w:type="dxa"/><w:bottom w:w="95" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
</w:styles>`;
}
const fld = (code, color = '94A3B8') => `<w:r><w:rPr><w:color w:val="${color}"/><w:sz w:val="17"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="${color}"/><w:sz w:val="17"/></w:rPr><w:instrText xml:space="preserve"> ${code} </w:instrText></w:r><w:r><w:rPr><w:color w:val="${color}"/><w:sz w:val="17"/></w:rPr><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:color w:val="${color}"/><w:sz w:val="17"/></w:rPr><w:t>1</w:t></w:r><w:r><w:rPr><w:color w:val="${color}"/><w:sz w:val="17"/></w:rPr><w:fldChar w:fldCharType="end"/></w:r>`;
const docxHeader = (title, T) => `${XML_HEAD}<w:hdr ${W_NS}><w:p><w:pPr><w:jc w:val="right"/><w:spacing w:after="0"/><w:pBdr><w:bottom w:val="single" w:sz="4" w:space="4" w:color="${T.border}"/></w:pBdr></w:pPr><w:r><w:rPr><w:color w:val="${T.faint}"/><w:sz w:val="17"/></w:rPr><w:t>${esc(title || '文档')}</w:t></w:r></w:p></w:hdr>`;
const docxFooter = (T) => `${XML_HEAD}<w:ftr ${W_NS}><w:p><w:pPr><w:jc w:val="center"/><w:spacing w:after="0"/></w:pPr>${fld('PAGE', T.faint)}<w:r><w:rPr><w:color w:val="${T.faint}"/><w:sz w:val="17"/></w:rPr><w:t xml:space="preserve"> / </w:t></w:r>${fld('NUMPAGES', T.faint)}</w:p></w:ftr>`;
const lvls = (ordered) => [0, 1, 2].map((l) => `<w:lvl w:ilvl="${l}"><w:start w:val="1"/><w:numFmt w:val="${ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][l] : 'bullet'}"/><w:lvlText w:val="${ordered ? `%${l + 1}.` : ['•', '◦', '▪'][l]}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${420 * (l + 1)}" w:hanging="300"/></w:pPr></w:lvl>`).join('');

function docx(markdown, { title, theme } = {}) {
  const rawTheme = getTheme(theme);
  const T = rawTheme.dark ? getTheme('slate') : rawTheme;
  const links = [];
  const ordered = [];
  const run = (s, extra = '') => {
    const rpr = `${s.bold ? '<w:b/>' : ''}${s.italic ? '<w:i/>' : ''}${s.strike ? '<w:strike/>' : ''}${s.code ? `<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:color w:val="${T.inlineCodeFg}"/><w:shd w:val="clear" w:color="auto" w:fill="${T.inlineCodeBg}"/>` : ''}${extra}`;
    return String(s.text).split('\n').map((t, k) => `<w:r>${rpr ? `<w:rPr>${rpr}</w:rPr>` : ''}${k ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(t)}</w:t></w:r>`).join('');
  };
  const inline = (text, extra) => spans(text).map((s) => {
    if (!s.link) return run(s, extra);
    links.push(s.link);
    return `<w:hyperlink r:id="rIdL${links.length}">${run(s, `<w:rStyle w:val="Hyperlink"/>${extra || ''}`)}</w:hyperlink>`;
  }).join('');
  const p = (body, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${body}</w:p>`;

  const renderBlocks = (list, isRoot = false) => {
    const out = [];
    let first = isRoot;
    for (const b of list) {
      if (b.type === 'heading') {
        const style = first && b.level === 1 ? 'Title' : `Heading${Math.min(4, b.level === 1 ? 1 : b.level - 1 || 1)}`;
        out.push(p(inline(b.text), `<w:pStyle w:val="${style}"/>`));
      } else if (b.type === 'para') {
        out.push(p(inline(b.text)));
      } else if (b.type === 'hr') {
        out.push(p('', `<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="${T.borderStrong}"/></w:pBdr>`));
      } else if (b.type === 'quote') {
        for (const l of b.lines) out.push(p(inline(l), '<w:pStyle w:val="Quote"/>'));
      } else if (b.type === 'code') {
        const ls = b.lines.length ? b.lines : [''];
        ls.forEach((l, k) => out.push(p(`<w:r><w:t xml:space="preserve">${esc(l)}</w:t></w:r>`, `<w:pStyle w:val="Code"/>${k === ls.length - 1 ? '<w:spacing w:after="160"/>' : ''}`)));
      } else if (b.type === 'list') {
        let num = 1;
        if (b.ordered) { ordered.push(ordered.length + 2); num = ordered[ordered.length - 1]; }
        for (const it of b.items) out.push(p(inline(it.text), `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${it.level}"/><w:numId w:val="${it.ordered === b.ordered ? num : (it.ordered ? 2 : 1)}"/></w:numPr>`));
      } else if (b.type === 'callout') {
        const palette = {
          tip: { bar: T.ok, bg: T.okBg },
          warn: { bar: T.warn, bg: T.warnBg },
          danger: { bar: T.danger, bg: T.dangerBg },
          note: { bar: T.muted, bg: T.surface },
          callout: { bar: T.primary, bg: T.surface2 },
        }[b.kind] || { bar: T.primary, bg: T.surface2 };
        const cellBody = [
          p(inline(b.title, `<w:b/><w:color w:val="${palette.bar}"/><w:sz w:val="22"/>`), '<w:spacing w:after="60"/>'),
          ...b.lines.map((l) => p(inline(l, `<w:color w:val="${T.ink}"/>`), '<w:spacing w:after="40"/>')),
        ].join('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/><w:right w:val="single" w:sz="4" w:color="${T.border}"/><w:left w:val="single" w:sz="24" w:color="${palette.bar}"/></w:tblBorders><w:tblCellMar><w:top w:w="120" w:type="dxa"/><w:left w:w="180" w:type="dxa"/><w:bottom w:w="120" w:type="dxa"/><w:right w:w="160" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="9300"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="9300" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${palette.bg}"/></w:tcPr>${cellBody}</w:tc></w:tr></w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'kpi') {
        const cols = b.items.length;
        const cw = Math.floor(9300 / cols);
        const cellsXml = b.items.map((it) => {
          const content = [
            p(inline(it.label, `<w:color w:val="${T.muted}"/><w:sz w:val="18"/>`), '<w:spacing w:after="40"/>'),
            p(inline(it.value, `<w:b/><w:color w:val="${T.primary}"/><w:sz w:val="34"/>`), '<w:spacing w:after="40"/>'),
            it.note ? p(inline(it.note, `<w:color w:val="${T.faint}"/><w:sz w:val="17"/>`), '<w:spacing w:after="0"/>') : '',
          ].join('');
          return `<w:tc><w:tcPr><w:tcW w:w="${cw}" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/><w:tcBorders><w:top w:val="single" w:sz="16" w:color="${T.primary}"/><w:left w:val="single" w:sz="4" w:color="${T.border}"/><w:right w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/></w:tcBorders></w:tcPr>${content}</w:tc>`;
        }).join('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblCellSpacing w:w="70" w:type="dxa"/><w:tblCellMar><w:top w:w="130" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="130" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${cw}"/>`).join('')}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>${cellsXml}</w:tr></w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'columns') {
        const leftXml = renderBlocks(b.left).join('') || p('');
        const rightXml = renderBlocks(b.right).join('') || p('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblCellSpacing w:w="80" w:type="dxa"/><w:tblCellMar><w:top w:w="130" w:type="dxa"/><w:left w:w="150" w:type="dxa"/><w:bottom w:w="130" w:type="dxa"/><w:right w:w="150" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4650"/><w:gridCol w:w="4650"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="4650" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/><w:tcBorders><w:top w:val="single" w:sz="12" w:color="${T.primary}"/><w:left w:val="single" w:sz="4" w:color="${T.border}"/><w:right w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/></w:tcBorders></w:tcPr>${leftXml}</w:tc><w:tc><w:tcPr><w:tcW w:w="4650" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface2}"/><w:tcBorders><w:top w:val="single" w:sz="12" w:color="${T.accent}"/><w:left w:val="single" w:sz="4" w:color="${T.border}"/><w:right w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/></w:tcBorders></w:tcPr>${rightXml}</w:tc></w:tr></w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'steps') {
        const rows = b.items.map((st) => `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="820" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.primary}"/><w:vAlign w:val="center"/></w:tcPr>${p(`<w:r><w:rPr><w:b/><w:color w:val="${T.headerFg}"/><w:sz w:val="22"/></w:rPr><w:t>${esc(String(st.step).padStart(2, '0'))}</w:t></w:r>`, '<w:jc w:val="center"/><w:spacing w:after="0"/>')}</w:tc><w:tc><w:tcPr><w:tcW w:w="8480" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/></w:tcPr>${p(inline(st.title, `<w:b/><w:color w:val="${T.primaryDark}"/>`), '<w:spacing w:after="20"/>')}${st.desc ? p(inline(st.desc, `<w:color w:val="${T.muted}"/><w:sz w:val="19"/>`), '<w:spacing w:after="0"/>') : ''}</w:tc></w:tr>`).join('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/><w:insideH w:val="single" w:sz="4" w:color="${T.border}"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders><w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:left w:w="130" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="820"/><w:gridCol w:w="8480"/></w:tblGrid>${rows}</w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'chart' || b.type === 'progress') {
        if (b.title) out.push(p(inline(b.title, `<w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="22"/>`), '<w:spacing w:before="60" w:after="60"/>'));
        const maxVal = b.type === 'progress' ? 100 : Math.max(1, ...b.items.map((x) => Math.abs(x.value || 0)));
        const rows = b.items.map((it, idx) => {
          const ratio = Math.max(0, Math.min(1, (b.type === 'progress' ? it.pct : Math.abs(it.value || 0)) / maxVal));
          const filled = Math.max(1, Math.round(ratio * 18));
          const barText = '█'.repeat(filled) + '░'.repeat(Math.max(0, 18 - filled));
          const barClr = idx % 2 === 0 ? T.primary : T.accent;
          const valText = b.type === 'progress' ? `${it.pct}%` : it.raw;
          return `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="2600" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/></w:tcPr>${p(inline(it.label, `<w:b/><w:color w:val="${T.ink}"/><w:sz w:val="19"/>`), '<w:spacing w:after="0"/>')}</w:tc><w:tc><w:tcPr><w:tcW w:w="4700" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/></w:tcPr>${p(`<w:r><w:rPr><w:color w:val="${barClr}"/><w:sz w:val="18"/></w:rPr><w:t>${barText}</w:t></w:r>`, '<w:spacing w:after="0"/>')}</w:tc><w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/></w:tcPr>${p(inline(valText + (it.note ? ` · ${it.note}` : ''), `<w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="19"/>`), '<w:jc w:val="right"/><w:spacing w:after="0"/>')}</w:tc></w:tr>`;
        }).join('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/><w:insideH w:val="single" w:sz="4" w:color="${T.border}"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders><w:tblCellMar><w:top w:w="75" w:type="dxa"/><w:left w:w="110" w:type="dxa"/><w:bottom w:w="75" w:type="dxa"/><w:right w:w="110" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="2600"/><w:gridCol w:w="4700"/><w:gridCol w:w="2000"/></w:tblGrid>${rows}</w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'timeline') {
        if (b.title) out.push(p(inline(b.title, `<w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="22"/>`), '<w:spacing w:before="60" w:after="60"/>'));
        const rows = b.items.map((it) => {
          const accent = it.status === 'done' ? T.ok : it.status === 'warn' ? T.warn : it.status === 'active' ? T.accent : T.primary;
          return `<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="2100" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface2}"/><w:tcBorders><w:right w:val="single" w:sz="18" w:color="${accent}"/></w:tcBorders></w:tcPr>${p(inline(it.when, `<w:b/><w:color w:val="${accent}"/><w:sz w:val="19"/>`), '<w:jc w:val="right"/><w:spacing w:after="0"/>')}</w:tc><w:tc><w:tcPr><w:tcW w:w="7200" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${T.surface}"/></w:tcPr>${p(inline(it.title, `<w:b/><w:color w:val="${T.primaryDark}"/>`), '<w:spacing w:after="20"/>')}${it.desc ? p(inline(it.desc, `<w:color w:val="${T.muted}"/><w:sz w:val="19"/>`), '<w:spacing w:after="0"/>') : ''}</w:tc></w:tr>`;
        }).join('');
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/><w:insideH w:val="single" w:sz="4" w:color="${T.border}"/><w:left w:val="none"/><w:right w:val="none"/><w:insideV w:val="none"/></w:tblBorders><w:tblCellMar><w:top w:w="85" w:type="dxa"/><w:left w:w="130" w:type="dxa"/><w:bottom w:w="85" w:type="dxa"/><w:right w:w="130" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="2100"/><w:gridCol w:w="7200"/></w:tblGrid>${rows}</w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'matrix') {
        if (b.title) out.push(p(inline(b.title, `<w:b/><w:color w:val="${T.primaryDark}"/><w:sz w:val="22"/>`), '<w:spacing w:before="60" w:after="60"/>'));
        const qClrs = [T.primary, T.accent, T.ok, T.warn];
        const cellOf = (idx) => {
          const it = b.items[idx];
          if (!it) return `<w:tc><w:tcPr><w:tcW w:w="4650" w:type="dxa"/></w:tcPr>${p('')}</w:tc>`;
          const c = qClrs[idx % qClrs.length];
          const pts = it.points.length ? it.points.map((pt) => p(inline(`• ${pt}`, `<w:color w:val="${T.ink}"/><w:sz w:val="19"/>`), '<w:spacing w:after="30"/>')).join('') : p('');
          return `<w:tc><w:tcPr><w:tcW w:w="4650" w:type="dxa"/><w:shd w:val="clear" w:color="auto" w:fill="${idx % 2 === 0 ? T.surface : T.surface2}"/><w:tcBorders><w:top w:val="single" w:sz="16" w:color="${c}"/><w:left w:val="single" w:sz="4" w:color="${T.border}"/><w:right w:val="single" w:sz="4" w:color="${T.border}"/><w:bottom w:val="single" w:sz="4" w:color="${T.border}"/></w:tcBorders></w:tcPr>${p(inline(it.title, `<w:b/><w:color w:val="${c}"/><w:sz w:val="21"/>`), '<w:spacing w:after="50"/>')}${pts}</w:tc>`;
        };
        const r1 = `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellOf(0)}${cellOf(1)}</w:tr>`;
        const r2 = b.items.length > 2 ? `<w:tr><w:trPr><w:cantSplit/></w:trPr>${cellOf(2)}${cellOf(3)}</w:tr>` : '';
        out.push(`<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblCellSpacing w:w="70" w:type="dxa"/><w:tblCellMar><w:top w:w="110" w:type="dxa"/><w:left w:w="140" w:type="dxa"/><w:bottom w:w="110" w:type="dxa"/><w:right w:w="140" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid><w:gridCol w:w="4650"/><w:gridCol w:w="4650"/></w:tblGrid>${r1}${r2}</w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      } else if (b.type === 'badges') {
        const toneClr = { ok: [T.ok, T.okBg], warn: [T.warn, T.warnBg], danger: [T.danger, T.dangerBg], muted: [T.muted, T.surface], info: [T.primary, T.surface2] };
        const runs = b.items.map((it) => {
          const [fg, bg] = toneClr[it.tone] || toneClr.info;
          return `<w:r><w:rPr><w:b/><w:color w:val="${fg}"/><w:shd w:val="clear" w:color="auto" w:fill="${bg}"/><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve"> ${esc(it.label)} </w:t></w:r><w:r><w:t xml:space="preserve">  </w:t></w:r>`;
        }).join('');
        out.push(p(runs, '<w:spacing w:after="100"/>'));
      } else if (b.type === 'table') {
        const cols = Math.max(...b.rows.map((r) => r.length));
        const width = Math.floor(9300 / cols);
        const fill = (ri) => (ri === 0 ? T.headerBg : ri % 2 === 0 ? T.band : '');
        const rows = b.rows.map((r, ri) => `<w:tr>${ri === 0 ? '<w:trPr><w:cantSplit/><w:tblHeader/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>'}${Array.from({ length: cols }, (_, ci) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/>${fill(ri) ? `<w:shd w:val="clear" w:color="auto" w:fill="${fill(ri)}"/>` : ''}</w:tcPr>${p(inline(r[ci] || '', ri === 0 ? `<w:b/><w:color w:val="${T.headerFg}"/>` : ''), `<w:spacing w:after="0"/>${b.align && b.align[ci] === 'right' ? '<w:jc w:val="right"/>' : b.align && b.align[ci] === 'center' ? '<w:jc w:val="center"/>' : ''}`)}</w:tc>`).join('')}</w:tr>`).join('');
        out.push(`<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="5000" w:type="pct"/><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr><w:tblGrid>${Array.from({ length: cols }, () => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows}</w:tbl>`);
        out.push(p('', '<w:spacing w:after="80"/>'));
      }
      first = false;
    }
    return out;
  };

  const body = renderBlocks(blocks(markdown), true);
  if (!body.length) body.push(p(''));
  const docTitle = title || '文档';
  const document = `${XML_HEAD}<w:document ${W_NS}><w:body>${body.join('')}<w:sectPr><w:headerReference w:type="default" r:id="rIdH"/><w:footerReference w:type="default" r:id="rIdF"/><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1300" w:bottom="1440" w:left="1300" w:header="680" w:footer="680" w:gutter="0"/></w:sectPr></w:body></w:document>`;
  const numbering = `${XML_HEAD}<w:numbering ${W_NS}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(false)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${lvls(true)}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>${[2, ...ordered].filter((v, k, a) => a.indexOf(v) === k).map((id) => `<w:num w:numId="${id}"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>`).join('')}</w:numbering>`;
  return zip([
    ['[Content_Types].xml', types([
      ['/word/document.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml'],
      ['/word/styles.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml'],
      ['/word/numbering.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml'],
      ['/word/header1.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml'],
      ['/word/footer1.xml', 'application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml'],
      CORE_TYPE,
    ])],
    ['_rels/.rels', rels([['rId1', 'officeDocument', 'word/document.xml'], ['rId2', 'metadata/core-properties', 'docProps/core.xml']]).replace(`${REL}/metadata/core-properties`, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties')],
    ['docProps/core.xml', core(docTitle)],
    ['word/document.xml', document],
    ['word/styles.xml', docxStyles(T)],
    ['word/numbering.xml', numbering],
    ['word/header1.xml', docxHeader(docTitle, T)],
    ['word/footer1.xml', docxFooter(T)],
    ['word/_rels/document.xml.rels', rels([['rIdS', 'styles', 'styles.xml'], ['rIdN', 'numbering', 'numbering.xml'], ['rIdH', 'header', 'header1.xml'], ['rIdF', 'footer', 'footer1.xml'], ...links.map((u, k) => [`rIdL${k + 1}`, 'hyperlink', u, true])])],
  ]);
}

// ---------- Excel (xlsx) ----------
const colName = (n) => { let s = ''; for (n += 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s; return s; };
const sheetName = (name, used, k) => {
  let base = String(name || `表${k + 1}`).replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31) || `表${k + 1}`;
  let n = base;
  for (let i = 2; used.has(n.toLowerCase()); i++) n = `${base.slice(0, 28)}(${i})`;
  used.add(n.toLowerCase());
  return n;
};
const width = (v) => [...String(v ?? '')].reduce((w, c) => w + (c.charCodeAt(0) > 0x2e80 ? 2 : 1), 0);

/**
 * sheets：[{name, title?, subtitle?, rows: [[...]], header?: boolean}]
 * 样式表（cellXfs）：
 *   0 普通文本 | 1 深色表头 | 2 斑马纹文本 | 3 普通数字 | 4 斑马纹数字
 *   5 百分比   | 6 斑马纹百分比 | 7 合计文本 | 8 合计数字 | 9 大标题横幅 | 10 副标题
 */
function xlsx(sheets, { title, theme } = {}) {
  const rawTheme = getTheme(theme);
  const T = rawTheme.dark ? getTheme('slate') : rawTheme;
  const used = new Set();
  const list = (sheets.length ? sheets : [{ rows: [] }]).map((s, k) => ({
    name: sheetName(s.name, used, k),
    title: s.title ? String(s.title) : '',
    subtitle: s.subtitle ? String(s.subtitle) : '',
    rows: Array.isArray(s.rows) ? s.rows : [],
    header: s.header !== false,
  }));

  const isTotalRow = (r, ri, totalRows, hasHeader) => {
    if (!Array.isArray(r) || ri < (hasHeader ? 2 : 1) || ri !== totalRows - 1) return false;
    const first = String(r[0] ?? '').trim();
    return /^(合计|总计|小计|汇总|总计|Total|Sum|Subtotal)\b/i.test(first);
  };

  const sheetXml = (s) => {
    const cols = Math.max(1, ...s.rows.map((r) => (Array.isArray(r) ? r.length : 1)));
    const widths = Array.from({ length: cols }, (_, c) => Math.min(54, Math.max(10, ...s.rows.slice(0, 300).map((r) => width(Array.isArray(r) ? r[c] : c ? '' : r) + 4))));
    const merges = [];
    const rowXml = [];
    let rowNum = 1;
    const lastCol = colName(cols - 1);

    if (s.title) {
      rowXml.push(`<row r="${rowNum}" ht="30" customHeight="1"><c r="A${rowNum}" t="inlineStr" s="9"><is><t xml:space="preserve">${esc(s.title)}</t></is></c></row>`);
      if (cols > 1) merges.push(`A${rowNum}:${lastCol}${rowNum}`);
      rowNum++;
    }
    if (s.subtitle) {
      rowXml.push(`<row r="${rowNum}" ht="19" customHeight="1"><c r="A${rowNum}" t="inlineStr" s="10"><is><t xml:space="preserve">${esc(s.subtitle)}</t></is></c></row>`);
      if (cols > 1) merges.push(`A${rowNum}:${lastCol}${rowNum}`);
      rowNum++;
    }

    const headerRowNum = s.header && s.rows.length ? rowNum : 0;
    s.rows.forEach((r, ri) => {
      const isHead = ri === 0 && s.header;
      const isTotal = isTotalRow(r, ri, s.rows.length, s.header);
      const isBand = !isHead && !isTotal && ((s.header ? ri : ri + 1) % 2 === 0);
      const arr = Array.isArray(r) ? r : [r];
      const cells = Array.from({ length: cols }, (_, ci) => {
        const v = arr[ci];
        const ref = `${colName(ci)}${rowNum}`;
        const strStyle = isHead ? 1 : isTotal ? 7 : isBand ? 2 : 0;
        const numStyle = isHead ? 1 : isTotal ? 8 : isBand ? 4 : 3;
        const pctStyle = isHead ? 1 : isTotal ? 8 : isBand ? 6 : 5;
        if (v === null || v === undefined || v === '') return `<c r="${ref}" s="${strStyle}"/>`;
        if (typeof v === 'boolean') return `<c r="${ref}" t="b" s="${strStyle}"><v>${v ? 1 : 0}</v></c>`;
        if (typeof v === 'number' && Number.isFinite(v)) return `<c r="${ref}" s="${numStyle}"><v>${v}</v></c>`;
        const t = String(v);
        const trimmed = t.trim();
        if (/^=[^=]/.test(trimmed) && !isHead) return `<c r="${ref}" s="${numStyle}"><f>${esc(trimmed.slice(1))}</f></c>`;
        if (!isHead && /^-?\d+(\.\d+)?%$/.test(trimmed)) return `<c r="${ref}" s="${pctStyle}"><v>${Number(trimmed.slice(0, -1)) / 100}</v></c>`;
        if (/^-?\d+(\.\d+)?$/.test(trimmed) && trimmed.length < 16 && !/^0\d/.test(trimmed)) return `<c r="${ref}" s="${numStyle}"><v>${Number(trimmed)}</v></c>`;
        return `<c r="${ref}" t="inlineStr" s="${strStyle}"><is><t xml:space="preserve">${esc(t.slice(0, 32000))}</t></is></c>`;
      }).join('');
      const ht = isHead ? 26 : isTotal ? 24 : 21;
      rowXml.push(`<row r="${rowNum}" ht="${ht}" customHeight="1">${cells}</row>`);
      rowNum++;
    });

    const freezeY = headerRowNum && s.rows.length > 1 ? headerRowNum : 0;
    const freeze = freezeY ? `<pane ySplit="${freezeY}" topLeftCell="A${freezeY + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${freezeY + 1}" sqref="A${freezeY + 1}"/>` : '';
    const autoFilter = headerRowNum && s.rows.length > 1 ? `<autoFilter ref="A${headerRowNum}:${lastCol}${rowNum - 1}"/>` : '';
    const mergeXml = merges.length ? `<mergeCells count="${merges.length}">${merges.map((m) => `<mergeCell ref="${m}"/>`).join('')}</mergeCells>` : '';
    return `${XML_HEAD}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><sheetPr><tabColor rgb="FF${T.primary}"/></sheetPr><sheetViews><sheetView workbookViewId="0">${freeze}</sheetView></sheetViews><sheetFormatPr defaultRowHeight="21"/><cols>${widths.map((w, c) => `<col min="${c + 1}" max="${c + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rowXml.join('')}</sheetData>${autoFilter}${mergeXml}</worksheet>`;
  };

  const styles = `${XML_HEAD}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2">
  <numFmt numFmtId="164" formatCode="#,##0.##"/>
  <numFmt numFmtId="165" formatCode="0.0%"/>
</numFmts>
<fonts count="5">
  <font><sz val="10.5"/><color rgb="FF${T.ink}"/><name val="${FONT_EA}"/></font>
  <font><b/><sz val="10.5"/><color rgb="FF${T.headerFg}"/><name val="${FONT_EA}"/></font>
  <font><b/><sz val="10.5"/><color rgb="FF${T.primaryDark}"/><name val="${FONT_EA}"/></font>
  <font><b/><sz val="15"/><color rgb="FF${T.primaryDark}"/><name val="${FONT_EA}"/></font>
  <font><sz val="9.5"/><color rgb="FF${T.muted}"/><name val="${FONT_EA}"/></font>
</fonts>
<fills count="5">
  <fill><patternFill patternType="none"/></fill>
  <fill><patternFill patternType="gray125"/></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF${T.headerBg}"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF${T.band}"/><bgColor indexed="64"/></patternFill></fill>
  <fill><patternFill patternType="solid"><fgColor rgb="FF${T.surface2}"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="4">
  <border><left/><right/><top/><bottom/><diagonal/></border>
  <border><left style="thin"><color rgb="FF${T.border}"/></left><right style="thin"><color rgb="FF${T.border}"/></right><top style="thin"><color rgb="FF${T.border}"/></top><bottom style="thin"><color rgb="FF${T.border}"/></bottom><diagonal/></border>
  <border><left/><right/><top style="thin"><color rgb="FF${T.primary}"/></top><bottom style="double"><color rgb="FF${T.primaryDark}"/></bottom><diagonal/></border>
  <border><left/><right/><top/><bottom style="medium"><color rgb="FF${T.primary}"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="11">
  <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>
  <xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
  <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  <xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  <xf numFmtId="165" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  <xf numFmtId="0" fontId="2" fillId="4" borderId="2" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  <xf numFmtId="164" fontId="2" fillId="4" borderId="2" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>
  <xf numFmtId="0" fontId="3" fillId="0" borderId="3" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
  <xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

  const workbook = `${XML_HEAD}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${REL}"><bookViews><workbookView/></bookViews><sheets>${list.map((s, k) => `<sheet name="${esc(s.name)}" sheetId="${k + 1}" r:id="rId${k + 1}"/>`).join('')}</sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`;
  return zip([
    ['[Content_Types].xml', types([
      ['/xl/workbook.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'],
      ['/xl/styles.xml', 'application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml'],
      ...list.map((_, k) => [`/xl/worksheets/sheet${k + 1}.xml`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml']),
      CORE_TYPE,
    ])],
    ['_rels/.rels', rels([['rId1', 'officeDocument', 'xl/workbook.xml'], ['rId2', 'metadata/core-properties', 'docProps/core.xml']]).replace(`${REL}/metadata/core-properties`, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties')],
    ['docProps/core.xml', core(title || '表格')],
    ['xl/workbook.xml', workbook],
    ['xl/_rels/workbook.xml.rels', rels([...list.map((_, k) => [`rId${k + 1}`, 'worksheet', `worksheets/sheet${k + 1}.xml`]), [`rId${list.length + 1}`, 'styles', 'styles.xml']])],
    ['xl/styles.xml', styles],
    ...list.map((s, k) => [`xl/worksheets/sheet${k + 1}.xml`, sheetXml(s)]),
  ]);
}

// ---------- PowerPoint (pptx) 9 种版式 + 视觉组件 ----------
const A = 'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const P_NS = `${A} xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"`;
const SLIDE = { cx: 12192000, cy: 6858000 }; // 16:9 宽屏 (13.333 × 7.5 in)
const GROUP = '<p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr><p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>';
const CLR_MAP = '<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>';

function pptTheme(T) {
  return `${XML_HEAD}<a:theme ${A} name="GM"><a:themeElements><a:clrScheme name="GM"><a:dk1><a:srgbClr val="${T.ink}"/></a:dk1><a:lt1><a:srgbClr val="${T.bg}"/></a:lt1><a:dk2><a:srgbClr val="${T.primaryDark}"/></a:dk2><a:lt2><a:srgbClr val="${T.surface}"/></a:lt2><a:accent1><a:srgbClr val="${T.primary}"/></a:accent1><a:accent2><a:srgbClr val="${T.accent}"/></a:accent2><a:accent3><a:srgbClr val="${T.ok}"/></a:accent3><a:accent4><a:srgbClr val="${T.warn}"/></a:accent4><a:accent5><a:srgbClr val="${T.danger}"/></a:accent5><a:accent6><a:srgbClr val="${T.muted}"/></a:accent6><a:hlink><a:srgbClr val="${T.accent}"/></a:hlink><a:folHlink><a:srgbClr val="${T.primary}"/></a:folHlink></a:clrScheme><a:fontScheme name="GM"><a:majorFont><a:latin typeface="${FONT_LATIN}"/><a:ea typeface="${FONT_EA}"/><a:cs typeface=""/></a:majorFont><a:minorFont><a:latin typeface="${FONT_LATIN}"/><a:ea typeface="${FONT_EA}"/><a:cs typeface=""/></a:minorFont></a:fontScheme><a:fmtScheme name="GM"><a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst><a:lnStyleLst><a:ln w="6350"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="12700"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;
}
const MASTER = `${XML_HEAD}<p:sldMaster ${P_NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:schemeClr val="bg1"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}</p:spTree></p:cSld>${CLR_MAP}<p:sldLayoutIdLst><p:sldLayoutId id="2147483649" r:id="rId1"/></p:sldLayoutIdLst></p:sldMaster>`;
const LAYOUT = `${XML_HEAD}<p:sldLayout ${P_NS} type="blank" preserve="1"><p:cSld name="Blank"><p:spTree>${GROUP}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sldLayout>`;

function textBox(id, name, { x, y, cx, cy }, paras, { anchor = 't', lIns = 91440, tIns = 45720, rIns = 91440, bIns = 45720 } = {}) {
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="${esc(name)}"/><p:cNvSpPr txBox="1"/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/></p:spPr><p:txBody><a:bodyPr wrap="square" lIns="${lIns}" tIns="${tIns}" rIns="${rIns}" bIns="${bIns}" anchor="${anchor}"><a:normAutofit/></a:bodyPr><a:lstStyle/>${paras}</p:txBody></p:sp>`;
}
function shapeBox(id, { x, y, cx, cy }, { fill, line, lineW = 12700, geom = 'rect', av = '' } = {}) {
  const fillXml = fill ? `<a:solidFill><a:srgbClr val="${fill}"/></a:solidFill>` : '<a:noFill/>';
  const lineXml = line ? `<a:ln w="${lineW}"><a:solidFill><a:srgbClr val="${line}"/></a:solidFill></a:ln>` : '<a:ln><a:noFill/></a:ln>';
  return `<p:sp><p:nvSpPr><p:cNvPr id="${id}" name="s${id}"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr><a:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(cy)}"/></a:xfrm><a:prstGeom prst="${geom}"><a:avLst>${av}</a:avLst></a:prstGeom>${fillXml}${lineXml}</p:spPr></p:sp>`;
}
const pptRuns = (text, { size, bold, color = '1F2937', codeColor = '9A3412' }) => spans(text).map((s) => `<a:r><a:rPr lang="zh-CN" sz="${size}"${bold || s.bold ? ' b="1"' : ''}${s.italic ? ' i="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${s.code ? codeColor : color}"/></a:solidFill>${s.code ? '<a:latin typeface="Consolas"/>' : ''}</a:rPr><a:t>${esc(s.text)}</a:t></a:r>`).join('') || `<a:endParaRPr lang="zh-CN" sz="${size}"/>`;

function pptTable(id, { x, y, cx, cy }, { headers = [], rows = [] }, T) {
  const allRows = headers.length ? [headers, ...rows] : rows;
  const cols = Math.max(1, ...allRows.map((r) => r.length));
  const colW = Math.floor(cx / cols);
  const rowH = Math.min(540000, Math.max(320000, Math.floor(cy / Math.max(1, allRows.length))));
  const grid = Array.from({ length: cols }, () => `<a:gridCol w="${colW}"/>`).join('');
  const NUM = /^[-+]?[¥$€£]?\s*\d[\d,]*(\.\d+)?\s*(%|元|万|亿|k|K|M)?$/;
  const trs = allRows.map((r, ri) => {
    const isH = ri === 0 && headers.length > 0;
    const fill = isH ? T.headerBg : ri % 2 === 0 ? T.band : T.bg;
    const fg = isH ? T.headerFg : T.ink;
    const tcs = Array.from({ length: cols }, (_, ci) => {
      const val = String(r[ci] ?? '');
      const algn = !isH && NUM.test(val.trim()) ? ' algn="r"' : '';
      return `<a:tc><a:txBody><a:bodyPr anchor="ctr" lIns="91440" rIns="91440" tIns="45720" bIns="45720"/><a:lstStyle/><a:p><a:pPr${algn}/>${pptRuns(val, { size: isH ? 1400 : 1350, bold: isH, color: fg, codeColor: T.inlineCodeFg })}</a:p></a:txBody><a:tcPr><a:lnL w="6350"><a:solidFill><a:srgbClr val="${T.border}"/></a:solidFill></a:lnL><a:lnR w="6350"><a:solidFill><a:srgbClr val="${T.border}"/></a:solidFill></a:lnR><a:lnT w="6350"><a:solidFill><a:srgbClr val="${T.border}"/></a:solidFill></a:lnT><a:lnB w="6350"><a:solidFill><a:srgbClr val="${T.border}"/></a:solidFill></a:lnB><a:solidFill><a:srgbClr val="${fill}"/></a:solidFill></a:tcPr></a:tc>`;
    }).join('');
    return `<a:tr h="${rowH}">${tcs}</a:tr>`;
  }).join('');
  return `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="${id}" name="Table${id}"/><p:cNvGraphicFramePr><a:graphicFrameLocks noGrp="1"/></p:cNvGraphicFramePr><p:nvPr/></p:nvGraphicFramePr><p:xfrm><a:off x="${Math.round(x)}" y="${Math.round(y)}"/><a:ext cx="${Math.round(cx)}" cy="${Math.round(rowH * allRows.length)}"/></p:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table"><a:tbl><a:tblPr firstRow="1" bandRow="1"/><a:tblGrid>${grid}</a:tblGrid>${trs}</a:tbl></a:graphicData></a:graphic></p:graphicFrame>`;
}

function inferSlideLayout(s, k) {
  if (s.layout) return String(s.layout).toLowerCase();
  if ((s.chart && Array.isArray(s.chart.items) && s.chart.items.length) || (Array.isArray(s.bars) && s.bars.length)) return 'chart';
  if (s.metrics && s.metrics.length) return 'kpi';
  if (s.cards && s.cards.length) return 'cards';
  if (s.left || s.right) return 'two-col';
  if (s.steps && s.steps.length) return 'steps';
  if (s.table && ((s.table.rows && s.table.rows.length) || (s.table.headers && s.table.headers.length))) return 'table';
  if (s.quote) return 'quote';
  if (k === 0 && !(s.bullets && s.bullets.length)) return 'cover';
  if (!(s.bullets && s.bullets.length) && s.title) return 'section';
  return 'bullets';
}

function pptx(slides, { title, theme } = {}) {
  const T = getTheme(theme);
  const list = slides.length ? slides : [{ title: title || '演示' }];
  const total = list.length;

  const slideXml = (s, k) => {
    const shapes = [];
    let sid = 2;
    const nextId = () => sid++;
    const layout = inferSlideLayout(s, k);
    const isDarkSlide = layout === 'cover' || layout === 'section' || T.dark;
    const bgHex = layout === 'cover' || layout === 'section' ? T.primaryDark : T.bg;
    const fgMain = isDarkSlide ? 'FFFFFF' : T.ink;
    const fgMuted = isDarkSlide ? 'CBD5E1' : T.muted;
    const fgFaint = isDarkSlide ? '94A3B8' : T.faint;

    const addHeader = () => {
      if (s.tag) shapes.push(textBox(nextId(), 'Tag', { x: 762000, y: 310000, cx: 4000000, cy: 260000 }, `<a:p>${pptRuns(String(s.tag).toUpperCase(), { size: 1050, bold: true, color: T.accent })}</a:p>`));
      shapes.push(shapeBox(nextId(), { x: 609600, y: s.tag ? 570000 : 457200, cx: 76200, cy: 560000 }, { fill: T.primary }));
      shapes.push(textBox(nextId(), 'Title', { x: 762000, y: s.tag ? 510000 : 400000, cx: 10820400, cy: 680000 }, `<a:p>${pptRuns(s.title || '', { size: 2800, bold: true, color: fgMain, codeColor: T.inlineCodeFg })}</a:p>`, { anchor: 'ctr' }));
      shapes.push(shapeBox(nextId(), { x: 609600, y: 1240000, cx: 10972800, cy: 12700 }, { fill: T.border }));
    };

    const addBullets = (items, box, baseSize = 1900) => {
      const norm = (items || []).map((b) => (typeof b === 'string' ? { text: b, level: 0 } : { text: String(b.text || ''), level: Math.max(0, Math.min(2, Number(b.level) || 0)) }));
      if (!norm.length) return;
      const sz = norm.length > 8 ? baseSize - 350 : norm.length > 5 ? baseSize - 150 : baseSize;
      const paras = norm.map((it) => `<a:p><a:pPr marL="${320000 + it.level * 400000}" indent="-320000"><a:spcBef><a:spcPts val="${it.level ? 350 : 850}"/></a:spcBef><a:buClr><a:srgbClr val="${T.accent}"/></a:buClr><a:buFont typeface="Arial"/><a:buChar char="${it.level ? '–' : '▪'}"/></a:pPr>${pptRuns(it.text, { size: it.level ? sz - 200 : sz, color: it.level ? fgMuted : fgMain, codeColor: T.inlineCodeFg })}</a:p>`).join('');
      shapes.push(textBox(nextId(), 'Body', box, paras));
    };

    if (layout === 'cover') {
      // 几何装饰侧块与主题横杠
      shapes.push(shapeBox(nextId(), { x: 0, y: 0, cx: 380000, cy: SLIDE.cy }, { fill: T.primary }));
      shapes.push(shapeBox(nextId(), { x: 380000, y: 0, cx: 65000, cy: SLIDE.cy }, { fill: T.accent }));
      shapes.push(shapeBox(nextId(), { x: 960000, y: 2050000, cx: 900000, cy: 65000 }, { fill: T.accent }));
      if (s.tag) shapes.push(textBox(nextId(), 'Tag', { x: 960000, y: 1620000, cx: 9600000, cy: 360000 }, `<a:p>${pptRuns(String(s.tag).toUpperCase(), { size: 1300, bold: true, color: T.accent })}</a:p>`));
      shapes.push(textBox(nextId(), 'Title', { x: 960000, y: 2240000, cx: 10200000, cy: 1750000 }, `<a:p>${pptRuns(s.title || title || '', { size: 4600, bold: true, color: 'FFFFFF' })}</a:p>`, { anchor: 't' }));
      if (s.subtitle) shapes.push(textBox(nextId(), 'Subtitle', { x: 960000, y: 4080000, cx: 9600000, cy: 1100000 }, `<a:p>${pptRuns(s.subtitle, { size: 2100, color: 'CBD5E1' })}</a:p>`));
      const meta = s.meta || title || '';
      if (meta && meta !== s.title) shapes.push(textBox(nextId(), 'Meta', { x: 960000, y: 5850000, cx: 9600000, cy: 400000 }, `<a:p>${pptRuns(meta, { size: 1300, color: '94A3B8' })}</a:p>`));
    } else if (layout === 'section') {
      const secNo = String(s.number || k).padStart(2, '0');
      shapes.push(shapeBox(nextId(), { x: 0, y: 0, cx: SLIDE.cx, cy: 140000 }, { fill: T.primary }));
      shapes.push(textBox(nextId(), 'SecNo', { x: 960000, y: 1650000, cx: 3000000, cy: 1200000 }, `<a:p>${pptRuns(secNo, { size: 7200, bold: true, color: T.accent })}</a:p>`));
      shapes.push(shapeBox(nextId(), { x: 960000, y: 2950000, cx: 1200000, cy: 65000 }, { fill: T.accent }));
      shapes.push(textBox(nextId(), 'Title', { x: 960000, y: 3180000, cx: 10200000, cy: 1350000 }, `<a:p>${pptRuns(s.title || '', { size: 4000, bold: true, color: 'FFFFFF' })}</a:p>`));
      if (s.subtitle) shapes.push(textBox(nextId(), 'Subtitle', { x: 960000, y: 4550000, cx: 9800000, cy: 900000 }, `<a:p>${pptRuns(s.subtitle, { size: 1900, color: 'CBD5E1' })}</a:p>`));
    } else if (layout === 'kpi') {
      addHeader();
      const metrics = (s.metrics || []).slice(0, 4);
      const count = metrics.length || 1;
      const gap = 260000;
      const totalW = 10972800;
      const cw = (totalW - gap * (count - 1)) / count;
      const hasBullets = s.bullets && s.bullets.length;
      const ch = hasBullets ? 2250000 : 3200000;
      const topY = 1580000;
      metrics.forEach((m, idx) => {
        const cx = 609600 + idx * (cw + gap);
        shapes.push(shapeBox(nextId(), { x: cx, y: topY, cx: cw, cy: ch }, { fill: T.surface, line: T.border }));
        shapes.push(shapeBox(nextId(), { x: cx, y: topY, cx: cw, cy: 76000 }, { fill: idx % 2 === 0 ? T.primary : T.accent }));
        shapes.push(textBox(nextId(), `KL${idx}`, { x: cx + 180000, y: topY + 220000, cx: cw - 360000, cy: 400000 }, `<a:p>${pptRuns(m.label || '', { size: 1450, color: fgMuted })}</a:p>`));
        shapes.push(textBox(nextId(), `KV${idx}`, { x: cx + 180000, y: topY + 660000, cx: cw - 360000, cy: 860000 }, `<a:p>${pptRuns(String(m.value ?? ''), { size: count >= 4 ? 3200 : 3800, bold: true, color: T.primary })}</a:p>`, { anchor: 'ctr' }));
        const sub = [m.delta, m.note].filter(Boolean).join(' · ');
        if (sub) {
          const isUp = /^\+|增长|上升/.test(String(m.delta || ''));
          const isDown = /^-|下降|减少/.test(String(m.delta || ''));
          shapes.push(textBox(nextId(), `KN${idx}`, { x: cx + 180000, y: topY + ch - 560000, cx: cw - 360000, cy: 420000 }, `<a:p>${pptRuns(sub, { size: 1300, bold: isUp || isDown, color: isUp ? T.ok : isDown ? T.danger : fgMuted })}</a:p>`));
        }
      });
      if (hasBullets) addBullets(s.bullets, { x: 609600, y: 4080000, cx: 10972800, cy: 2050000 }, 1650);
    } else if (layout === 'cards') {
      addHeader();
      const cards = (s.cards || []).slice(0, 6);
      const cols = cards.length <= 3 ? cards.length : cards.length === 4 ? 2 : 3;
      const rowsCnt = Math.ceil(cards.length / cols);
      const gapX = 250000;
      const gapY = 240000;
      const totalW = 10972800;
      const totalH = 4560000;
      const cw = (totalW - gapX * (cols - 1)) / cols;
      const ch = (totalH - gapY * (rowsCnt - 1)) / rowsCnt;
      cards.forEach((c, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const cx = 609600 + col * (cw + gapX);
        const cy = 1560000 + row * (ch + gapY);
        shapes.push(shapeBox(nextId(), { x: cx, y: cy, cx: cw, cy: ch }, { fill: T.surface, line: T.border }));
        shapes.push(shapeBox(nextId(), { x: cx, y: cy, cx: cw, cy: 65000 }, { fill: idx % 2 === 0 ? T.primary : T.accent }));
        const badge = c.tag || String(idx + 1).padStart(2, '0');
        shapes.push(textBox(nextId(), `CTag${idx}`, { x: cx + 180000, y: cy + 160000, cx: cw - 360000, cy: 280000 }, `<a:p>${pptRuns(badge, { size: 1100, bold: true, color: T.accent })}</a:p>`));
        shapes.push(textBox(nextId(), `CT${idx}`, { x: cx + 180000, y: cy + 440000, cx: cw - 360000, cy: 460000 }, `<a:p>${pptRuns(c.title || '', { size: 1750, bold: true, color: fgMain })}</a:p>`));
        if (c.body) shapes.push(textBox(nextId(), `CB${idx}`, { x: cx + 180000, y: cy + 920000, cx: cw - 360000, cy: ch - 1060000 }, `<a:p>${pptRuns(c.body, { size: 1400, color: fgMuted })}</a:p>`));
      });
    } else if (layout === 'two-col') {
      addHeader();
      const cw = 5320000;
      const gap = 332800;
      const topY = 1560000;
      const ch = 4560000;
      const renderCol = (col, x, accentHex, fillHex) => {
        if (!col) return;
        shapes.push(shapeBox(nextId(), { x, y: topY, cx: cw, cy: ch }, { fill: fillHex, line: T.border }));
        shapes.push(shapeBox(nextId(), { x, y: topY, cx: cw, cy: 80000 }, { fill: accentHex }));
        if (col.title) shapes.push(textBox(nextId(), 'ColTitle', { x: x + 220000, y: topY + 200000, cx: cw - 440000, cy: 480000 }, `<a:p>${pptRuns(col.title, { size: 2000, bold: true, color: fgMain })}</a:p>`));
        if (col.bullets && col.bullets.length) addBullets(col.bullets, { x: x + 220000, y: topY + 760000, cx: cw - 440000, cy: ch - 920000 }, 1650);
        else if (col.body) shapes.push(textBox(nextId(), 'ColBody', { x: x + 220000, y: topY + 760000, cx: cw - 440000, cy: ch - 920000 }, `<a:p>${pptRuns(col.body, { size: 1600, color: fgMuted })}</a:p>`));
      };
      renderCol(s.left, 609600, T.primary, T.surface);
      renderCol(s.right, 609600 + cw + gap, T.accent, T.surface2);
    } else if (layout === 'steps') {
      addHeader();
      const steps = (s.steps || []).slice(0, 5);
      const count = steps.length || 1;
      const gap = 220000;
      const totalW = 10972800;
      const cw = (totalW - gap * (count - 1)) / count;
      const lineY = 2300000;
      if (count > 1) shapes.push(shapeBox(nextId(), { x: 609600 + cw / 2, y: lineY, cx: totalW - cw, cy: 25400 }, { fill: T.borderStrong }));
      steps.forEach((st, idx) => {
        const cx = 609600 + idx * (cw + gap);
        const r = 420000;
        const bx = cx + (cw - r) / 2;
        const by = lineY - r / 2;
        shapes.push(shapeBox(nextId(), { x: bx, y: by, cx: r, cy: r }, { fill: idx % 2 === 0 ? T.primary : T.accent, geom: 'ellipse' }));
        shapes.push(textBox(nextId(), `SN${idx}`, { x: bx, y: by, cx: r, cy: r }, `<a:p><a:pPr algn="ctr"/>${pptRuns(String(st.step || idx + 1).padStart(2, '0'), { size: 1500, bold: true, color: 'FFFFFF' })}</a:p>`, { anchor: 'ctr', lIns: 0, rIns: 0, tIns: 0, bIns: 0 }));
        shapes.push(shapeBox(nextId(), { x: cx, y: 2780000, cx: cw, cy: 3250000 }, { fill: T.surface, line: T.border }));
        shapes.push(textBox(nextId(), `ST${idx}`, { x: cx + 150000, y: 2960000, cx: cw - 300000, cy: 520000 }, `<a:p><a:pPr algn="ctr"/>${pptRuns(st.title || '', { size: 1650, bold: true, color: fgMain })}</a:p>`));
        if (st.desc) shapes.push(textBox(nextId(), `SD${idx}`, { x: cx + 150000, y: 3560000, cx: cw - 300000, cy: 2280000 }, `<a:p>${pptRuns(st.desc, { size: 1350, color: fgMuted })}</a:p>`));
      });
    } else if (layout === 'table') {
      addHeader();
      shapes.push(pptTable(nextId(), { x: 609600, y: 1560000, cx: 10972800, cy: 4450000 }, s.table || {}, T));
    } else if (layout === 'chart') {
      addHeader();
      const rawItems = (s.chart && s.chart.items) || s.bars || [];
      const items = rawItems.slice(0, 8).map((it) => ({
        label: String(it.label || it.name || ''),
        value: parseNum(it.value),
        raw: String(it.raw ?? it.value ?? '0'),
      }));
      const kind = String((s.chart && s.chart.type) || 'bar').toLowerCase();
      const hasNotes = s.bullets && s.bullets.length;
      const areaX = 609600;
      const areaY = 1600000;
      const areaW = hasNotes ? 7000000 : 10972800;
      const areaH = 4350000;
      const maxV = Math.max(1, ...items.map((x) => Math.abs(x.value)));
      shapes.push(shapeBox(nextId(), { x: areaX, y: areaY, cx: areaW, cy: areaH }, { fill: T.surface, line: T.border }));
      if (kind === 'hbar') {
        const padX = 240000, padY = 260000, lblW = 1650000, valW = 1100000;
        const barMaxW = Math.max(800000, areaW - padX * 2 - lblW - valW - 200000);
        const rowH = (areaH - padY * 2) / Math.max(1, items.length);
        const barH = Math.min(340000, rowH * 0.54);
        items.forEach((it, idx) => {
          const ry = areaY + padY + idx * rowH;
          const by = ry + (rowH - barH) / 2;
          const bw = Math.max(120000, Math.round((Math.abs(it.value) / maxV) * barMaxW));
          shapes.push(textBox(nextId(), `CL${idx}`, { x: areaX + padX, y: ry, cx: lblW, cy: rowH }, `<a:p><a:pPr algn="r"/>${pptRuns(it.label, { size: 1300, bold: true, color: fgMain })}</a:p>`, { anchor: 'ctr' }));
          shapes.push(shapeBox(nextId(), { x: areaX + padX + lblW + 120000, y: by, cx: barMaxW, cy: barH }, { fill: T.surface2 }));
          shapes.push(shapeBox(nextId(), { x: areaX + padX + lblW + 120000, y: by, cx: bw, cy: barH }, { fill: idx % 2 === 0 ? T.primary : T.accent }));
          shapes.push(textBox(nextId(), `CV${idx}`, { x: areaX + padX + lblW + 180000 + barMaxW, y: ry, cx: valW, cy: rowH }, `<a:p>${pptRuns(it.raw, { size: 1300, bold: true, color: T.primary })}</a:p>`, { anchor: 'ctr' }));
        });
      } else {
        const padX = 360000, topPad = 560000, botPad = 620000;
        const chartH = areaH - topPad - botPad;
        const baseY = areaY + topPad + chartH;
        for (let g = 0; g <= 3; g++) {
          const gy = baseY - (chartH * g) / 3;
          shapes.push(shapeBox(nextId(), { x: areaX + padX, y: gy, cx: areaW - padX * 2, cy: g === 0 ? 19050 : 9525 }, { fill: g === 0 ? T.borderStrong : T.border }));
        }
        const slotW = (areaW - padX * 2) / Math.max(1, items.length);
        const barW = Math.min(820000, slotW * 0.56);
        items.forEach((it, idx) => {
          const bh = Math.max(120000, Math.round((Math.abs(it.value) / maxV) * chartH));
          const bx = areaX + padX + idx * slotW + (slotW - barW) / 2;
          const by = baseY - bh;
          shapes.push(shapeBox(nextId(), { x: bx, y: by, cx: barW, cy: bh }, { fill: idx % 2 === 0 ? T.primary : T.accent }));
          shapes.push(textBox(nextId(), `CV${idx}`, { x: bx - 120000, y: by - 360000, cx: barW + 240000, cy: 320000 }, `<a:p><a:pPr algn="ctr"/>${pptRuns(it.raw, { size: 1250, bold: true, color: fgMain })}</a:p>`, { anchor: 'b' }));
          shapes.push(textBox(nextId(), `CL${idx}`, { x: bx - 140000, y: baseY + 80000, cx: barW + 280000, cy: 460000 }, `<a:p><a:pPr algn="ctr"/>${pptRuns(it.label, { size: 1200, color: fgMuted })}</a:p>`, { anchor: 't' }));
        });
      }
      if (hasNotes) addBullets(s.bullets, { x: areaX + areaW + 300000, y: areaY, cx: 10972800 - areaW - 300000, cy: areaH }, 1550);
    } else if (layout === 'quote') {
      shapes.push(shapeBox(nextId(), { x: 609600, y: 1450000, cx: 10972800, cy: 3950000 }, { fill: T.surface, line: T.border }));
      shapes.push(shapeBox(nextId(), { x: 609600, y: 1450000, cx: 120000, cy: 3950000 }, { fill: T.primary }));
      shapes.push(textBox(nextId(), 'QMark', { x: 980000, y: 1580000, cx: 900000, cy: 850000 }, `<a:p>${pptRuns('“', { size: 6800, bold: true, color: T.accent })}</a:p>`));
      shapes.push(textBox(nextId(), 'Quote', { x: 1150000, y: 2280000, cx: 9850000, cy: 2100000 }, `<a:p>${pptRuns(s.quote || s.title || '', { size: 2800, bold: true, color: fgMain })}</a:p>`, { anchor: 'ctr' }));
      const credit = s.subtitle || (s.quote && s.title ? s.title : '');
      if (credit) shapes.push(textBox(nextId(), 'Credit', { x: 1150000, y: 4520000, cx: 9850000, cy: 520000 }, `<a:p><a:pPr algn="r"/>${pptRuns(`— ${credit}`, { size: 1500, color: fgMuted })}</a:p>`));
    } else {
      // 升级版标准要点页
      addHeader();
      addBullets(s.bullets, { x: 700000, y: 1480000, cx: 10780000, cy: 4580000 }, 1950);
    }

    // 底部说明、进度条与页码
    if (s.subtitle && layout !== 'cover' && layout !== 'section' && layout !== 'quote') {
      shapes.push(textBox(nextId(), 'Note', { x: 609600, y: 6260000, cx: 9600000, cy: 380000 }, `<a:p>${pptRuns(s.subtitle, { size: 1150, color: fgFaint })}</a:p>`));
    }
    if (layout !== 'cover') {
      const progW = Math.max(120000, Math.round((SLIDE.cx * (k + 1)) / total));
      shapes.push(shapeBox(nextId(), { x: 0, y: SLIDE.cy - 45000, cx: progW, cy: 45000 }, { fill: T.accent }));
      shapes.push(textBox(nextId(), 'Page', { x: 10400000, y: 6320000, cx: 1180000, cy: 360000 }, `<a:p><a:pPr algn="r"/>${pptRuns(`${String(k + 1).padStart(2, '0')} / ${String(total).padStart(2, '0')}`, { size: 1050, color: fgFaint })}</a:p>`));
    }
    return `${XML_HEAD}<p:sld ${P_NS}><p:cSld><p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bgHex}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg><p:spTree>${GROUP}${shapes.join('')}</p:spTree></p:cSld><p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr></p:sld>`;
  };

  const presentation = `${XML_HEAD}<p:presentation ${P_NS} saveSubsetFonts="1"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${list.map((_, k) => `<p:sldId id="${256 + k}" r:id="rId${k + 3}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${SLIDE.cx}" cy="${SLIDE.cy}"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  return zip([
    ['[Content_Types].xml', types([
      ['/ppt/presentation.xml', 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml'],
      ['/ppt/slideMasters/slideMaster1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml'],
      ['/ppt/slideLayouts/slideLayout1.xml', 'application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml'],
      ['/ppt/theme/theme1.xml', 'application/vnd.openxmlformats-officedocument.theme+xml'],
      ...list.map((_, k) => [`/ppt/slides/slide${k + 1}.xml`, 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml']),
      CORE_TYPE,
    ])],
    ['_rels/.rels', rels([['rId1', 'officeDocument', 'ppt/presentation.xml'], ['rId2', 'metadata/core-properties', 'docProps/core.xml']]).replace(`${REL}/metadata/core-properties`, 'http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties')],
    ['docProps/core.xml', core(title || list[0].title || '演示')],
    ['ppt/presentation.xml', presentation],
    ['ppt/_rels/presentation.xml.rels', rels([['rId1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ['rId2', 'theme', 'theme/theme1.xml'], ...list.map((_, k) => [`rId${k + 3}`, 'slide', `slides/slide${k + 1}.xml`])])],
    ['ppt/slideMasters/slideMaster1.xml', MASTER],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml'], ['rId2', 'theme', '../theme/theme1.xml']])],
    ['ppt/slideLayouts/slideLayout1.xml', LAYOUT],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', rels([['rId1', 'slideMaster', '../slideMasters/slideMaster1.xml']])],
    ['ppt/theme/theme1.xml', pptTheme(T)],
    ...list.flatMap((s, k) => [
      [`ppt/slides/slide${k + 1}.xml`, slideXml(s, k)],
      [`ppt/slides/_rels/slide${k + 1}.xml.rels`, rels([['rId1', 'slideLayout', '../slideLayouts/slideLayout1.xml']])],
    ]),
  ]);
}

// ---------- PDF 用的 HTML（出版级主题 + 组件库） ----------
function html(markdown, { title, theme } = {}) {
  const T = getTheme(theme);
  const inline = (t) => spans(t).map((s) => {
    const x = esc(s.text).replace(/\n/g, '<br>');
    if (s.link) return `<a href="${esc(s.link)}">${x}</a>`;
    if (s.code) return `<code>${x}</code>`;
    if (s.bold) return `<strong>${x}</strong>`;
    if (s.italic) return `<em>${x}</em>`;
    if (s.strike) return `<del>${x}</del>`;
    return x;
  }).join('');

  const renderSvgChart = (b) => {
    const items = b.items || [];
    if (!items.length) return '';
    const palette = [T.primary, T.accent, T.ok, T.warn, T.primaryDark, T.danger];
    const maxV = Math.max(1, ...items.map((x) => Math.abs(x.value || 0)));
    const head = b.title ? `<div class="chart-title">${inline(b.title)}</div>` : '';
    if (b.chartKind === 'hbar') {
      const rows = items.map((it, idx) => {
        const pct = Math.max(2, Math.round((Math.abs(it.value || 0) / maxV) * 100));
        const clr = palette[idx % palette.length];
        return `<div class="hbar-row"><div class="hbar-lbl">${inline(it.label)}</div><div class="hbar-track"><div class="hbar-fill" style="width:${pct}%;background:#${clr}"></div></div><div class="hbar-val">${esc(it.raw)}${it.note ? `<span class="hbar-note"> · ${esc(it.note)}</span>` : ''}</div></div>`;
      }).join('');
      return `<div class="chart-box">${head}<div class="hbar-list">${rows}</div></div>`;
    }
    if (b.chartKind === 'donut') {
      const total = items.reduce((s, x) => s + Math.max(0, x.value || 0), 0) || 1;
      const r = 54, cx = 76, cy = 76, circ = 2 * Math.PI * r;
      let acc = 0;
      const segs = items.map((it, idx) => {
        const v = Math.max(0, it.value || 0);
        const frac = v / total;
        const dash = frac * circ;
        const offset = -acc * circ;
        acc += frac;
        const clr = palette[idx % palette.length];
        return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="#${clr}" stroke-width="22" stroke-dasharray="${dash.toFixed(2)} ${(circ - dash).toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"/>`;
      }).join('');
      const legend = items.map((it, idx) => {
        const pct = Math.round((Math.max(0, it.value || 0) / total) * 100);
        const clr = palette[idx % palette.length];
        return `<div class="donut-leg-item"><span class="donut-dot" style="background:#${clr}"></span><span class="donut-lbl">${inline(it.label)}</span><span class="donut-val">${esc(it.raw)} (${pct}%)</span></div>`;
      }).join('');
      return `<div class="chart-box">${head}<div class="donut-wrap"><svg viewBox="0 0 152 152" width="142" height="142" class="chart-svg">${segs}<text x="${cx}" y="${cy - 4}" text-anchor="middle" font-size="9" fill="#${T.muted}">总计</text><text x="${cx}" y="${cy + 14}" text-anchor="middle" font-size="14" font-weight="700" fill="#${T.primaryDark}">${esc(String(Math.round(total * 100) / 100))}</text></svg><div class="donut-leg">${legend}</div></div></div>`;
    }
    const W = 560, H = 200, padL = 36, padR = 20, padT = 24, padB = 34;
    const plotW = W - padL - padR, plotH = H - padT - padB;
    const grids = [0, 1, 2, 3].map((g) => {
      const y = padT + (plotH * g) / 3;
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#${g === 3 ? T.borderStrong : T.border}" stroke-width="${g === 3 ? 1.2 : 0.8}"${g === 3 ? '' : ' stroke-dasharray="3 3"'}/>`;
    }).join('');
    if (b.chartKind === 'line') {
      const step = items.length > 1 ? plotW / (items.length - 1) : 0;
      const pts = items.map((it, idx) => {
        const x = items.length === 1 ? padL + plotW / 2 : padL + idx * step;
        const y = padT + plotH - (Math.max(0, it.value || 0) / maxV) * plotH;
        return { x, y, it };
      });
      const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      const area = `${padL},${padT + plotH} ${poly} ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH}`;
      const dots = pts.map((p) => `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="4" fill="#${T.bg}" stroke="#${T.primary}" stroke-width="2.2"/><text x="${p.x.toFixed(1)}" y="${(p.y - 8).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#${T.primaryDark}">${esc(p.it.raw)}</text><text x="${p.x.toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="9.5" fill="#${T.muted}">${esc(p.it.label.slice(0, 10))}</text>`).join('');
      return `<div class="chart-box">${head}<svg viewBox="0 0 ${W} ${H}" class="chart-svg full">${grids}<polygon points="${area}" fill="#${T.primary}" fill-opacity="0.12"/><polyline points="${poly}" fill="none" stroke="#${T.primary}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>${dots}</svg></div>`;
    }
    const slot = plotW / items.length;
    const bw = Math.min(44, slot * 0.56);
    const bars = items.map((it, idx) => {
      const bh = Math.max(4, (Math.abs(it.value || 0) / maxV) * plotH);
      const x = padL + idx * slot + (slot - bw) / 2;
      const y = padT + plotH - bh;
      const clr = palette[idx % 2];
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="2.5" fill="#${clr}"/><text x="${(x + bw / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="middle" font-size="9.5" font-weight="700" fill="#${T.primaryDark}">${esc(it.raw)}</text><text x="${(x + bw / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" font-size="9.5" fill="#${T.muted}">${esc(it.label.slice(0, 10))}</text>`;
    }).join('');
    return `<div class="chart-box">${head}<svg viewBox="0 0 ${W} ${H}" class="chart-svg full">${grids}${bars}</svg></div>`;
  };

  const renderHtmlBlocks = (list, isRoot = false) => {
    let first = isRoot;
    return list.map((b) => {
      const isTitle = first && b.type === 'heading' && b.level === 1;
      first = false;
      if (isTitle) {
        const today = new Date().toISOString().slice(0, 10);
        return `<header class="doc-hero"><div class="doc-kicker">REPORT // ${today}</div><h1 class="title">${inline(b.text)}</h1></header>`;
      }
      if (b.type === 'heading') { const l = Math.min(6, b.level === 1 ? 2 : b.level); return `<h${l}>${inline(b.text)}</h${l}>`; }
      if (b.type === 'para') return `<p>${inline(b.text)}</p>`;
      if (b.type === 'hr') return '<hr>';
      if (b.type === 'quote') return `<blockquote>${b.lines.map((l) => `<p>${inline(l)}</p>`).join('')}</blockquote>`;
      if (b.type === 'code') return `<div class="code-box">${b.lang ? `<div class="code-lang">${esc(b.lang.toUpperCase())}</div>` : ''}<pre><code>${esc(b.lines.join('\n'))}</code></pre></div>`;
      if (b.type === 'callout') return `<div class="callout callout-${esc(b.kind)}"><div class="callout-title">${inline(b.title)}</div>${b.lines.map((l) => `<p>${inline(l)}</p>`).join('')}</div>`;
      if (b.type === 'kpi') return `<div class="kpi-grid cols-${b.items.length}">${b.items.map((it) => `<div class="kpi-card"><div class="kpi-label">${inline(it.label)}</div><div class="kpi-val">${inline(it.value)}</div>${it.note ? `<div class="kpi-note">${inline(it.note)}</div>` : ''}</div>`).join('')}</div>`;
      if (b.type === 'columns') return `<div class="cols-grid"><div class="col-card">${renderHtmlBlocks(b.left)}</div><div class="col-card alt">${renderHtmlBlocks(b.right)}</div></div>`;
      if (b.type === 'steps') return `<div class="steps-list">${b.items.map((st) => `<div class="step-item"><div class="step-no">${esc(String(st.step).padStart(2, '0'))}</div><div class="step-body"><div class="step-title">${inline(st.title)}</div>${st.desc ? `<div class="step-desc">${inline(st.desc)}</div>` : ''}</div></div>`).join('')}</div>`;
      if (b.type === 'chart') return renderSvgChart(b);
      if (b.type === 'progress') return `<div class="prog-box">${b.title ? `<div class="chart-title">${inline(b.title)}</div>` : ''}${b.items.map((it) => `<div class="prog-item"><div class="prog-top"><span>${inline(it.label)}</span><b>${it.pct}%</b></div><div class="prog-track"><div class="prog-fill" style="width:${it.pct}%"></div></div>${it.note ? `<div class="prog-note">${inline(it.note)}</div>` : ''}</div>`).join('')}</div>`;
      if (b.type === 'timeline') return `<div class="tl-box">${b.title ? `<div class="chart-title">${inline(b.title)}</div>` : ''}<div class="tl-list">${b.items.map((it) => `<div class="tl-item ${it.status ? `st-${esc(it.status)}` : ''}"><div class="tl-dot"></div><div class="tl-body"><div class="tl-when">${inline(it.when)}</div><div class="tl-title">${inline(it.title)}</div>${it.desc ? `<div class="tl-desc">${inline(it.desc)}</div>` : ''}</div></div>`).join('')}</div></div>`;
      if (b.type === 'matrix') return `<div class="mx-box">${b.title ? `<div class="chart-title">${inline(b.title)}</div>` : ''}<div class="mx-grid">${b.items.map((it, idx) => `<div class="mx-card q-${idx}"><div class="mx-title">${inline(it.title)}</div><ul>${it.points.map((pt) => `<li>${inline(pt)}</li>`).join('')}</ul></div>`).join('')}</div></div>`;
      if (b.type === 'badges') return `<div class="badge-row">${b.items.map((it) => `<span class="badge tone-${esc(it.tone)}">${inline(it.label)}</span>`).join('')}</div>`;
      if (b.type === 'list') {
        let out = '';
        const stack = [];
        for (const it of b.items) {
          const lv = Math.min(it.level || 0, stack.length);
          while (stack.length > lv + 1) out += `</li></${stack.pop()}>`;
          if (stack.length === lv + 1 && stack[lv] !== (it.ordered ? 'ol' : 'ul')) out += `</li></${stack.pop()}>`;
          if (stack.length === lv) { const tag = it.ordered ? 'ol' : 'ul'; stack.push(tag); out += `<${tag}><li>`; } else out += '</li><li>';
          out += inline(it.text);
        }
        while (stack.length) out += `</li></${stack.pop()}>`;
        return out;
      }
      if (b.type === 'table') {
        const al = (i) => (b.align && b.align[i] && b.align[i] !== 'left' ? ` style="text-align:${b.align[i]}"` : '');
        return `<table><thead><tr>${b.rows[0].map((c, i) => `<th${al(i)}>${inline(c)}</th>`).join('')}</tr></thead><tbody>${b.rows.slice(1).map((r) => `<tr>${b.rows[0].map((_, i) => `<td${al(i)}>${inline(r[i] || '')}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      }
      return '';
    }).join('\n');
  };

  const body = renderHtmlBlocks(blocks(markdown), true);
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>${esc(title || '文档')}</title><style>
@page { size: A4; margin: 19mm 18mm 21mm; }
* { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
body { margin: 0; background: #${T.bg}; font-family: "Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", "WenQuanYi Micro Hei", sans-serif; font-size: 10.2pt; line-height: 1.78; color: #${T.ink}; text-align: justify; }
.doc-hero { margin: 0 0 20px; padding: 0 0 14px; border-bottom: 2.5px solid #${T.primary}; }
.doc-kicker { font-size: 8.5pt; font-weight: 700; letter-spacing: 1.8px; color: #${T.accent}; margin-bottom: 6px; }
h1.title { font-size: 23pt; line-height: 1.3; letter-spacing: .4px; color: #${T.primaryDark}; margin: 0; text-align: left; }
h2 { position: relative; font-size: 14.5pt; color: #${T.primary}; margin: 24px 0 10px; padding: 0 0 6px 11px; border-bottom: 1px solid #${T.border}; }
h2::before { content: ""; position: absolute; left: 0; top: 3px; width: 3.5px; height: 15px; background: #${T.primary}; }
h3 { font-size: 12pt; color: #${T.primaryDark}; margin: 16px 0 7px; padding-left: 8px; border-left: 2px solid #${T.borderStrong}; }
h4, h5, h6 { font-size: 10.5pt; margin: 12px 0 5px; color: #${T.accent}; }
h2, h3, h4, h5, h6 { text-align: left; break-after: avoid; page-break-after: avoid; }
p { margin: 0 0 9px; orphans: 2; widows: 2; }
ul, ol { margin: 0 0 10px; padding-left: 1.55em; } li { margin: 3.5px 0; } li::marker { color: #${T.primary}; font-weight: 700; }
strong { color: #${T.primaryDark}; font-weight: 600; }
del { color: #${T.faint}; }
blockquote { margin: 12px 0; padding: 10px 15px; border-left: 3.5px solid #${T.accent}; background: #${T.surface}; color: #${T.muted}; border-radius: 0 4px 4px 0; }
blockquote p:last-child { margin-bottom: 0; }
code { font-family: "Cascadia Mono", Consolas, "Courier New", monospace; background: #${T.inlineCodeBg}; color: #${T.inlineCodeFg}; padding: 1px 5px; border-radius: 3px; font-size: 9pt; }
.code-box { margin: 12px 0; border-radius: 6px; overflow: hidden; border: 1px solid #${T.border}; background: #${T.codeBg}; page-break-inside: avoid; }
.code-lang { padding: 4px 12px; font: 700 8pt/1.4 monospace; letter-spacing: 1px; color: #${T.faint}; border-bottom: 1px solid rgba(255,255,255,.08); }
pre { margin: 0; padding: 11px 14px; white-space: pre-wrap; word-break: break-all; line-height: 1.55; text-align: left; }
pre code { background: none; padding: 0; color: #${T.codeFg}; font-size: 8.8pt; }
table { border-collapse: collapse; width: 100%; margin: 10px 0 14px; font-size: 9.4pt; line-height: 1.55; page-break-inside: auto; text-align: left; border: 1px solid #${T.border}; }
tr { page-break-inside: avoid; } thead { display: table-header-group; }
th, td { border-bottom: 1px solid #${T.border}; border-right: 1px solid #${T.border}; padding: 7px 10px; vertical-align: top; }
th:last-child, td:last-child { border-right: 0; }
th { background: #${T.headerBg}; color: #${T.headerFg}; font-weight: 600; }
tbody tr:nth-child(even) td { background: #${T.band}; }
hr { border: 0; border-top: 1px dashed #${T.borderStrong}; margin: 18px 0; }
a { color: #${T.accent}; text-decoration: none; border-bottom: 1px solid #${T.accentSoft}; }
/* 组件库 */
.callout { margin: 12px 0; padding: 11px 15px; border-radius: 4px; border: 1px solid #${T.border}; border-left: 4px solid #${T.primary}; background: #${T.surface2}; page-break-inside: avoid; }
.callout-title { font-weight: 700; font-size: 10pt; color: #${T.primary}; margin-bottom: 5px; }
.callout p { margin: 3px 0; } .callout p:last-child { margin-bottom: 0; }
.callout-tip { border-left-color: #${T.ok}; background: #${T.okBg}; } .callout-tip .callout-title { color: #${T.ok}; }
.callout-warn { border-left-color: #${T.warn}; background: #${T.warnBg}; } .callout-warn .callout-title { color: #${T.warn}; }
.callout-danger { border-left-color: #${T.danger}; background: #${T.dangerBg}; } .callout-danger .callout-title { color: #${T.danger}; }
.callout-note { border-left-color: #${T.muted}; background: #${T.surface}; } .callout-note .callout-title { color: #${T.muted}; }
.kpi-grid { display: grid; gap: 10px; margin: 12px 0 14px; page-break-inside: avoid; }
.kpi-grid.cols-1 { grid-template-columns: 1fr; } .kpi-grid.cols-2 { grid-template-columns: repeat(2, 1fr); }
.kpi-grid.cols-3 { grid-template-columns: repeat(3, 1fr); } .kpi-grid.cols-4 { grid-template-columns: repeat(4, 1fr); }
.kpi-card { padding: 11px 13px; background: #${T.surface}; border: 1px solid #${T.border}; border-top: 3px solid #${T.primary}; border-radius: 3px; }
.kpi-label { font-size: 8.5pt; color: #${T.muted}; margin-bottom: 4px; }
.kpi-val { font-size: 17pt; font-weight: 700; color: #${T.primary}; line-height: 1.25; }
.kpi-note { font-size: 8.2pt; color: #${T.faint}; margin-top: 4px; }
.cols-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin: 12px 0 14px; page-break-inside: avoid; }
.col-card { padding: 12px 14px; background: #${T.surface}; border: 1px solid #${T.border}; border-top: 3px solid #${T.primary}; border-radius: 3px; }
.col-card.alt { background: #${T.surface2}; border-top-color: #${T.accent}; }
.col-card > :first-child { margin-top: 0; } .col-card > :last-child { margin-bottom: 0; }
.steps-list { margin: 12px 0 14px; display: flex; flex-direction: column; gap: 8px; }
.step-item { display: flex; align-items: stretch; border: 1px solid #${T.border}; border-radius: 3px; overflow: hidden; page-break-inside: avoid; }
.step-no { width: 38px; flex: none; display: flex; align-items: center; justify-content: center; background: #${T.primary}; color: #${T.headerFg}; font: 700 10.5pt monospace; }
.step-body { flex: 1; padding: 8px 12px; background: #${T.surface}; }
.step-title { font-weight: 600; color: #${T.primaryDark}; font-size: 10pt; }
.step-desc { color: #${T.muted}; font-size: 9.2pt; margin-top: 2px; }
.chart-box, .prog-box, .tl-box, .mx-box { margin: 12px 0 14px; padding: 12px 14px; background: #${T.surface}; border: 1px solid #${T.border}; border-radius: 4px; page-break-inside: avoid; }
.chart-title { font-weight: 700; font-size: 9.6pt; color: #${T.primaryDark}; margin-bottom: 10px; padding-left: 8px; border-left: 3px solid #${T.primary}; }
.chart-svg.full { width: 100%; height: auto; display: block; }
.hbar-list { display: flex; flex-direction: column; gap: 7px; }
.hbar-row { display: grid; grid-template-columns: 96px 1fr auto; gap: 10px; align-items: center; font-size: 9pt; }
.hbar-lbl { color: #${T.ink}; font-weight: 600; text-align: right; }
.hbar-track { height: 11px; background: #${T.surface2}; border-radius: 3px; overflow: hidden; }
.hbar-fill { height: 100%; border-radius: 3px; }
.hbar-val { font-weight: 700; color: #${T.primaryDark}; white-space: nowrap; }
.hbar-note { font-weight: 400; color: #${T.muted}; font-size: 8.4pt; }
.donut-wrap { display: flex; align-items: center; gap: 18px; }
.donut-leg { flex: 1; display: flex; flex-direction: column; gap: 6px; font-size: 9pt; }
.donut-leg-item { display: flex; align-items: center; gap: 8px; }
.donut-dot { width: 9px; height: 9px; border-radius: 2px; flex: none; }
.donut-lbl { flex: 1; color: #${T.ink}; }
.donut-val { font-weight: 700; color: #${T.primaryDark}; }
.prog-item { margin-bottom: 9px; } .prog-item:last-child { margin-bottom: 0; }
.prog-top { display: flex; justify-content: space-between; font-size: 9.2pt; margin-bottom: 4px; color: #${T.ink}; }
.prog-top b { color: #${T.primary}; }
.prog-track { height: 8px; background: #${T.surface2}; border-radius: 99px; overflow: hidden; }
.prog-fill { height: 100%; background: linear-gradient(90deg, #${T.primary}, #${T.accent}); border-radius: 99px; }
.prog-note { font-size: 8.3pt; color: #${T.muted}; margin-top: 3px; }
.tl-list { position: relative; padding-left: 18px; border-left: 2px solid #${T.borderStrong}; margin-left: 6px; display: flex; flex-direction: column; gap: 10px; }
.tl-item { position: relative; }
.tl-dot { position: absolute; left: -24px; top: 4px; width: 10px; height: 10px; border-radius: 50%; background: #${T.primary}; border: 2px solid #${T.bg}; }
.tl-item.st-done .tl-dot { background: #${T.ok}; }
.tl-item.st-active .tl-dot { background: #${T.accent}; }
.tl-item.st-warn .tl-dot { background: #${T.warn}; }
.tl-item.st-next .tl-dot { background: #${T.bg}; border-color: #${T.muted}; }
.tl-when { font-size: 8.2pt; font-weight: 700; color: #${T.accent}; letter-spacing: .5px; }
.tl-title { font-weight: 600; color: #${T.primaryDark}; font-size: 9.8pt; }
.tl-desc { font-size: 9pt; color: #${T.muted}; margin-top: 2px; }
.mx-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.mx-card { padding: 10px 12px; background: #${T.bg}; border: 1px solid #${T.border}; border-top: 3px solid #${T.primary}; border-radius: 3px; }
.mx-card.q-1 { border-top-color: #${T.accent}; } .mx-card.q-2 { border-top-color: #${T.ok}; } .mx-card.q-3 { border-top-color: #${T.warn}; }
.mx-title { font-weight: 700; font-size: 9.6pt; color: #${T.primaryDark}; margin-bottom: 5px; }
.mx-card ul { margin: 0; padding-left: 1.2em; font-size: 9pt; }
.badge-row { display: flex; flex-wrap: wrap; gap: 6px; margin: 10px 0 12px; }
.badge { display: inline-block; padding: 2px 9px; border-radius: 99px; font-size: 8.5pt; font-weight: 600; background: #${T.surface2}; color: #${T.primary}; border: 1px solid #${T.border}; }
.badge.tone-ok { background: #${T.okBg}; color: #${T.ok}; border-color: #${T.ok}; }
.badge.tone-warn { background: #${T.warnBg}; color: #${T.warn}; border-color: #${T.warn}; }
.badge.tone-danger { background: #${T.dangerBg}; color: #${T.danger}; border-color: #${T.danger}; }
.badge.tone-muted { background: #${T.surface}; color: #${T.muted}; }
</style></head><body>${body}</body></html>`;
}

module.exports = { zip, crc32, blocks, spans, plain, docx, xlsx, pptx, html, colName };
