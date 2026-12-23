// 不靠浏览器也能交 PDF：把 Markdown 排成 A4 页，直接写出 PDF 文件。
// 中文用 PDF 规范里的标准中文字体（Adobe-GB1 的 STSong-Light，阅读器自带，不用把字体塞进文件），所以文件很小，
// Acrobat、Edge/Chrome、WPS、苹果预览、手机上的阅读器都能显示。有浏览器时还是优先用浏览器排（made.js 里决定）。
'use strict';

const zlib = require('zlib');
const { blocks, spans } = require('./ooxml');
const { getTheme, hexToRgb } = require('./doc-kit');

const PAGE = { w: 595.28, h: 841.89 }; // A4，单位是点
const MARGIN = { top: 62, bottom: 64, left: 58, right: 58 };
const BODY = 10.5;
function colorsOf(theme) {
  const raw = getTheme(theme);
  const T = raw.dark ? getTheme('slate') : raw;
  return {
    text: hexToRgb(T.ink), soft: hexToRgb(T.muted), faint: hexToRgb(T.faint),
    accent: hexToRgb(T.primary), accent2: hexToRgb(T.accent), link: hexToRgb(T.accent),
    code: hexToRgb(T.inlineCodeFg), rule: hexToRgb(T.borderStrong), grid: hexToRgb(T.border),
    head: hexToRgb(T.headerBg), headFg: hexToRgb(T.headerFg), band: hexToRgb(T.band),
    surface: hexToRgb(T.surface), surface2: hexToRgb(T.surface2),
    codeBg: hexToRgb(T.inlineCodeBg), quote: hexToRgb(T.accent),
    ok: hexToRgb(T.ok), okBg: hexToRgb(T.okBg),
    warn: hexToRgb(T.warn), warnBg: hexToRgb(T.warnBg),
    danger: hexToRgb(T.danger), dangerBg: hexToRgb(T.dangerBg),
  };
}

// ASCII 32–126 在 Adobe-GB1 里是 CID 1–95 的比例字；宽度按 Helvetica 给，其余（中文、全角）一律一个字宽
const ASCII_W = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
  1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
  333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const charW = (c) => { const n = c.charCodeAt(0); return n >= 32 && n <= 126 ? ASCII_W[n - 32] : n === 9 ? 1112 : 1000; };
const textW = (s, size) => { let w = 0; for (const c of s) w += charW(c); return (w * size) / 1000; };

// 标准中文字体里没有的字（表情、杂项符号、变体选择符）去掉，免得显示成方框
const clean = (s) => String(s ?? '')
  .replace(/[\u{10000}-\u{10FFFF}]/gu, '')
  .replace(/[☀-➿︀-️​-‍⁠]/g, '')
  .replace(/\t/g, '    ')
  .replace(/[\u0000-\u0008\u000b-\u001f]/g, '');
const hex = (s) => {
  let out = '';
  for (const c of s) out += c.charCodeAt(0).toString(16).padStart(4, '0');
  return out;
};
const rgb = (c) => c.map((v) => (v / 255).toFixed(3)).join(' ');
const n2 = (v) => (Math.round(v * 100) / 100).toString();

// 行首不该出现的标点：挤到上一行末尾
const NO_START = new Set('，。、；：？！）》」』】〕’”%,.;:?!)]}…·');

/**
 * 把一串带样式的片段排成行。runs：[{text, style}]；style 里 size 决定宽度。
 * 返回 [{runs: [{text, style, w}], w}]
 */
function wrap(runs, width) {
  const units = [];
  for (const r of runs) {
    const re = /\n|[A-Za-z0-9_\-+.,:;!?'"()[\]{}@#$%^&*=/\\<>~`|]+ */g;
    const s = clean(r.text);
    let last = 0;
    let m;
    const push = (t) => { if (t) units.push({ text: t, style: r.style }); };
    while ((m = re.exec(s))) {
      for (const c of s.slice(last, m.index)) push(c);
      push(m[0]);
      last = re.lastIndex;
    }
    for (const c of s.slice(last)) push(c);
  }
  const lines = [];
  let cur = [];
  let w = 0;
  const flush = () => {
    // 行尾空格不算宽
    if (cur.length) { const t = cur[cur.length - 1]; const trimmed = t.text.replace(/ +$/, ''); w -= t.w - textW(trimmed, t.style.size); t.text = trimmed; t.w = textW(trimmed, t.style.size); }
    lines.push({ runs: cur, w });
    cur = []; w = 0;
  };
  for (const u of units) {
    if (u.text === '\n') { flush(); continue; }
    let uw = textW(u.text, u.style.size);
    if (w + uw > width && cur.length) {
      if (NO_START.has(u.text[0]) && u.text.length === 1) { cur.push({ ...u, w: uw }); w += uw; flush(); continue; }
      flush();
      if (u.text.startsWith(' ')) { u.text = u.text.replace(/^ +/, ''); uw = textW(u.text, u.style.size); }
    }
    // 一个英文长词比一行还宽：按字母拆
    if (uw > width) {
      for (const c of u.text) {
        const cw = textW(c, u.style.size);
        if (w + cw > width && cur.length) flush();
        cur.push({ text: c, style: u.style, w: cw }); w += cw;
      }
      continue;
    }
    cur.push({ text: u.text, style: u.style, w: uw }); w += uw;
  }
  if (cur.length || !lines.length) flush();
  // 相邻同样式的并起来，少写几个 Tj
  for (const l of lines) {
    const merged = [];
    for (const r of l.runs) {
      const p = merged[merged.length - 1];
      if (p && p.style === r.style) { p.text += r.text; p.w += r.w; } else merged.push({ ...r });
    }
    l.runs = merged;
  }
  return lines;
}

/** 行内 Markdown → 片段；base 是这一块的基本样式，加粗、斜体、代码、链接在它上面变 */
function inlineRuns(text, base, COLOR) {
  const cache = new Map();
  const styleOf = (extra) => {
    const key = JSON.stringify(extra);
    if (!cache.has(key)) cache.set(key, { ...base, ...extra });
    return cache.get(key);
  };
  return spans(text).map((s) => ({
    text: s.text,
    style: styleOf({
      ...(s.bold ? { bold: true } : {}),
      ...(s.italic ? { italic: true } : {}),
      ...(s.code ? { color: COLOR.code } : {}),
      ...(s.link ? { color: COLOR.link, underline: true } : {}),
    }),
  }));
}

function render(markdown, { title = '文档', theme } = {}) {
  const COLOR = colorsOf(theme);
  const runsOf = (text, base) => inlineRuns(text, base, COLOR);
  const pages = [];
  let ops = null;
  let y = 0;
  const left = MARGIN.left;
  const width = PAGE.w - MARGIN.left - MARGIN.right;
  const bottom = MARGIN.bottom;
  const newPage = () => { ops = []; pages.push(ops); y = PAGE.h - MARGIN.top; };
  const room = (h) => { if (y - h < bottom) newPage(); };
  newPage();

  const fillRect = (x, yy, w, h, color) => ops.push(`${rgb(color)} rg ${n2(x)} ${n2(yy)} ${n2(w)} ${n2(h)} re f`);
  const line = (x1, y1, x2, y2, color, lw = 0.6) => ops.push(`${rgb(color)} RG ${n2(lw)} w ${n2(x1)} ${n2(y1)} m ${n2(x2)} ${n2(y2)} l S`);
  const dot = (cx, cy, r, color) => {
    const k = 0.5523 * r;
    ops.push(`${rgb(color)} rg ${n2(cx + r)} ${n2(cy)} m ${n2(cx + r)} ${n2(cy + k)} ${n2(cx + k)} ${n2(cy + r)} ${n2(cx)} ${n2(cy + r)} c ${n2(cx - k)} ${n2(cy + r)} ${n2(cx - r)} ${n2(cy + k)} ${n2(cx - r)} ${n2(cy)} c ${n2(cx - r)} ${n2(cy - k)} ${n2(cx - k)} ${n2(cy - r)} ${n2(cx)} ${n2(cy - r)} c ${n2(cx + k)} ${n2(cy - r)} ${n2(cx + r)} ${n2(cy - k)} ${n2(cx + r)} ${n2(cy)} c f`);
  };
  const drawRun = (x, base, r) => {
    const st = r.style;
    const c = st.color || COLOR.text;
    const skew = st.italic ? ' 0.2' : ' 0';
    const bold = st.bold ? ` 2 Tr ${n2(st.size * 0.035)} w ${rgb(c)} RG` : ' 0 Tr';
    ops.push(`BT /F1 ${n2(st.size)} Tf ${rgb(c)} rg${bold} 1 0${skew} 1 ${n2(x)} ${n2(base)} Tm <${hex(r.text)}> Tj ET`);
    if (st.underline) line(x, base - st.size * 0.15, x + r.w, base - st.size * 0.15, c, 0.5);
  };
  /** 画排好的行。lead 是行距；返回用掉的高度 */
  const drawLines = (lines, x, lead, { size, align = 'left', w = width } = {}) => {
    for (const l of lines) {
      room(lead);
      const base = y - lead + (lead - size) / 2 + size * 0.2;
      let cx = align === 'center' ? x + (w - l.w) / 2 : x;
      for (const r of l.runs) { if (r.text) drawRun(cx, base, r); cx += r.w; }
      y -= lead;
    }
  };

  const all = blocks(clean(markdown));
  let first = true;
  for (const b of all) {
    if (b.type === 'heading') {
      const isTitle = first && b.level === 1;
      const lvl = isTitle ? 0 : Math.min(4, b.level === 1 ? 1 : b.level - 1 || 1);
      const size = [22, 15.5, 13, 11.5, 10.5][lvl];
      const color = [COLOR.text, COLOR.accent, COLOR.text, COLOR.text, COLOR.soft][lvl];
      const before = isTitle ? 0 : [0, 18, 13, 9, 7][lvl];
      const lines = wrap(runsOf(b.text, { size, bold: true, color }), width - (lvl === 1 ? 10 : 0));
      room(before + lines.length * size * 1.4 + BODY * 3.2);
      y -= before;
      if (lvl === 1) {
        const topY = y;
        fillRect(left, topY - size * 1.15, 3, size * 0.95, COLOR.accent);
        drawLines(lines, left + 10, size * 1.4, { size });
      } else {
        drawLines(lines, left, size * 1.4, { size });
      }
      if (isTitle) { y -= 5; line(left, y, left + width, y, COLOR.accent, 1.8); y -= 14; } else if (lvl === 1) { y -= 2; line(left, y, left + width, y, COLOR.grid, 0.5); y -= 7; } else y -= 4;
    } else if (b.type === 'para') {
      drawLines(wrap(runsOf(b.text, { size: BODY }), width), left, BODY * 1.7, { size: BODY });
      y -= 6;
    } else if (b.type === 'hr') {
      room(14); y -= 6; line(left, y, left + width, y, COLOR.rule, 0.6); y -= 8;
    } else if (b.type === 'quote') {
      const lead = BODY * 1.65;
      for (const t of b.lines) {
        const lines = wrap(runsOf(t, { size: BODY, color: COLOR.soft }), width - 18);
        for (const l of lines) {
          room(lead);
          fillRect(left, y - lead, width, lead, COLOR.surface);
          fillRect(left, y - lead, 3, lead, COLOR.quote);
          drawLines([l], left + 14, lead, { size: BODY });
        }
      }
      y -= 7;
    } else if (b.type === 'callout') {
      const palette = {
        tip: { bar: COLOR.ok, bg: COLOR.okBg },
        warn: { bar: COLOR.warn, bg: COLOR.warnBg },
        danger: { bar: COLOR.danger, bg: COLOR.dangerBg },
        note: { bar: COLOR.soft, bg: COLOR.surface },
        callout: { bar: COLOR.accent, bg: COLOR.surface2 },
      }[b.kind] || { bar: COLOR.accent, bg: COLOR.surface2 };
      const lead = BODY * 1.6;
      const titleLines = wrap(runsOf(b.title, { size: BODY, bold: true, color: palette.bar }), width - 24);
      const bodyLines = b.lines.flatMap((t) => wrap(runsOf(t, { size: BODY - 0.3, color: COLOR.text }), width - 24));
      const boxH = (titleLines.length + bodyLines.length) * lead + 14;
      room(boxH + 6);
      fillRect(left, y - boxH, width, boxH, palette.bg);
      fillRect(left, y - boxH, 3.5, boxH, palette.bar);
      y -= 7;
      drawLines(titleLines, left + 14, lead, { size: BODY });
      drawLines(bodyLines, left + 14, lead, { size: BODY - 0.3 });
      y -= 13;
    } else if (b.type === 'kpi') {
      const items = b.items.slice(0, 4);
      const gap = 8;
      const cw = (width - gap * (items.length - 1)) / items.length;
      const boxH = 62;
      room(boxH + 8);
      const topY = y;
      items.forEach((it, idx) => {
        const cx = left + idx * (cw + gap);
        fillRect(cx, topY - boxH, cw, boxH, COLOR.surface);
        fillRect(cx, topY - 2.5, cw, 2.5, idx % 2 === 0 ? COLOR.accent : COLOR.accent2);
        const l1 = wrap(runsOf(it.label, { size: 8.5, color: COLOR.soft }), cw - 14)[0];
        const l2 = wrap(runsOf(it.value, { size: 15, bold: true, color: COLOR.accent }), cw - 14)[0];
        const l3 = it.note ? wrap(runsOf(it.note, { size: 8, color: COLOR.faint }), cw - 14)[0] : null;
        if (l1) { let x = cx + 7; for (const r of l1.runs) { drawRun(x, topY - 16, r); x += r.w; } }
        if (l2) { let x = cx + 7; for (const r of l2.runs) { drawRun(x, topY - 37, r); x += r.w; } }
        if (l3) { let x = cx + 7; for (const r of l3.runs) { drawRun(x, topY - 52, r); x += r.w; } }
      });
      y = topY - boxH - 10;
    } else if (b.type === 'steps') {
      const lead = BODY * 1.55;
      for (const st of b.items) {
        const tLines = wrap(runsOf(st.title, { size: BODY, bold: true, color: COLOR.text }), width - 48);
        const dLines = st.desc ? wrap(runsOf(st.desc, { size: BODY - 0.8, color: COLOR.soft }), width - 48) : [];
        const h = Math.max(26, (tLines.length + dLines.length) * lead + 10);
        room(h + 6);
        const topY = y;
        fillRect(left, topY - h, 28, h, COLOR.accent);
        fillRect(left + 28, topY - h, width - 28, h, COLOR.surface);
        const no = String(st.step).padStart(2, '0');
        const nw = textW(no, 10);
        drawRun(left + (28 - nw) / 2, topY - h / 2 - 3.5, { text: no, w: nw, style: { size: 10, bold: true, color: COLOR.headFg } });
        y = topY - 5;
        drawLines(tLines, left + 38, lead, { size: BODY });
        if (dLines.length) drawLines(dLines, left + 38, lead, { size: BODY - 0.8 });
        y = topY - h - 5;
      }
      y -= 5;
    } else if (b.type === 'columns') {
      const colText = (arr) => arr.map((x) => (x.text || (x.lines && x.lines.join('\n')) || (x.items && x.items.map((it) => `• ${it.text}`).join('\n')) || '')).filter(Boolean).join('\n');
      const gap = 10;
      const cw = (width - gap) / 2;
      const lead = BODY * 1.55;
      const lLines = wrap(runsOf(colText(b.left), { size: BODY - 0.5, color: COLOR.text }), cw - 16);
      const rLines = wrap(runsOf(colText(b.right), { size: BODY - 0.5, color: COLOR.text }), cw - 16);
      const h = Math.max(lLines.length, rLines.length) * lead + 16;
      room(h + 8);
      const topY = y;
      fillRect(left, topY - h, cw, h, COLOR.surface);
      fillRect(left, topY - 2.5, cw, 2.5, COLOR.accent);
      fillRect(left + cw + gap, topY - h, cw, h, COLOR.surface2);
      fillRect(left + cw + gap, topY - 2.5, cw, 2.5, COLOR.accent2);
      y = topY - 8;
      drawLines(lLines, left + 8, lead, { size: BODY - 0.5 });
      y = topY - 8;
      drawLines(rLines, left + cw + gap + 8, lead, { size: BODY - 0.5 });
      y = topY - h - 10;
    } else if (b.type === 'chart' || b.type === 'progress') {
      const lead = 17;
      const items = b.items || [];
      const h = (b.title ? 20 : 0) + items.length * lead + 14;
      room(h + 8);
      const topY = y;
      fillRect(left, topY - h, width, h, COLOR.surface);
      let cy = topY - 8;
      if (b.title) {
        fillRect(left + 8, cy - 11, 2.5, 11, COLOR.accent);
        const tl = wrap(runsOf(b.title, { size: 9.8, bold: true, color: COLOR.text }), width - 24)[0];
        if (tl) { let x = left + 15; for (const r of tl.runs) { drawRun(x, cy - 10, r); x += r.w; } }
        cy -= 20;
      }
      const maxV = b.type === 'progress' ? 100 : Math.max(1, ...items.map((x) => Math.abs(x.value || 0)));
      const lblW = 92, valW = 58, barW = width - lblW - valW - 26;
      items.forEach((it, idx) => {
        const val = b.type === 'progress' ? it.pct : Math.abs(it.value || 0);
        const ratio = Math.max(0.02, Math.min(1, val / maxV));
        const ll = wrap(runsOf(it.label, { size: 8.8, color: COLOR.text }), lblW)[0];
        if (ll) { let x = left + 8; for (const r of ll.runs) { drawRun(x, cy - 10, r); x += r.w; } }
        fillRect(left + lblW + 12, cy - 10, barW, 8, COLOR.surface2);
        fillRect(left + lblW + 12, cy - 10, barW * ratio, 8, idx % 2 === 0 ? COLOR.accent : COLOR.accent2);
        const vt = b.type === 'progress' ? `${it.pct}%` : it.raw;
        const vl = wrap(runsOf(vt, { size: 8.8, bold: true, color: COLOR.accent }), valW)[0];
        if (vl) { let x = left + lblW + barW + 18; for (const r of vl.runs) { drawRun(x, cy - 10, r); x += r.w; } }
        cy -= lead;
      });
      y = topY - h - 10;
    } else if (b.type === 'timeline') {
      const lead = BODY * 1.5;
      if (b.title) {
        room(22);
        drawLines(wrap(runsOf(b.title, { size: 10.2, bold: true, color: COLOR.accent }), width), left, 16, { size: 10.2 });
        y -= 2;
      }
      for (const it of b.items) {
        const tLines = wrap(runsOf(`${it.when}  ${it.title}`, { size: BODY - 0.3, bold: true, color: COLOR.text }), width - 22);
        const dLines = it.desc ? wrap(runsOf(it.desc, { size: BODY - 1, color: COLOR.soft }), width - 22) : [];
        const h = (tLines.length + dLines.length) * lead + 6;
        room(h + 4);
        const topY = y;
        line(left + 7, topY, left + 7, topY - h, COLOR.rule, 1);
        const dc = it.status === 'done' ? COLOR.ok : it.status === 'warn' ? COLOR.warn : it.status === 'active' ? COLOR.accent2 : COLOR.accent;
        dot(left + 7, topY - 7, 3.2, dc);
        drawLines(tLines, left + 18, lead, { size: BODY - 0.3 });
        if (dLines.length) drawLines(dLines, left + 18, lead, { size: BODY - 1 });
        y = topY - h;
      }
      y -= 8;
    } else if (b.type === 'matrix') {
      if (b.title) {
        room(20);
        drawLines(wrap(runsOf(b.title, { size: 10.2, bold: true, color: COLOR.accent }), width), left, 16, { size: 10.2 });
      }
      const gap = 8;
      const cw = (width - gap) / 2;
      const lead = BODY * 1.45;
      const qClrs = [COLOR.accent, COLOR.accent2, COLOR.ok, COLOR.warn];
      for (let r = 0; r < b.items.length; r += 2) {
        const pair = [b.items[r], b.items[r + 1]];
        const laid = pair.map((it) => (it ? {
          title: wrap(runsOf(it.title, { size: 9.8, bold: true, color: COLOR.text }), cw - 14),
          pts: it.points.flatMap((pt) => wrap(runsOf(`• ${pt}`, { size: 9, color: COLOR.soft }), cw - 14)),
        } : null));
        const h = Math.max(...laid.map((x) => (x ? (x.title.length + x.pts.length) * lead + 14 : 0)), 32);
        room(h + 8);
        const topY = y;
        laid.forEach((x, ci) => {
          if (!x) return;
          const cx = left + ci * (cw + gap);
          fillRect(cx, topY - h, cw, h, ci === 0 ? COLOR.surface : COLOR.surface2);
          fillRect(cx, topY - 2.5, cw, 2.5, qClrs[(r + ci) % qClrs.length]);
          y = topY - 7;
          drawLines(x.title, cx + 7, lead, { size: 9.8 });
          drawLines(x.pts, cx + 7, lead, { size: 9 });
        });
        y = topY - h - 8;
      }
      y -= 4;
    } else if (b.type === 'badges') {
      room(24);
      let cx = left;
      const chipH = 16;
      const toneMap = { ok: [COLOR.ok, COLOR.okBg], warn: [COLOR.warn, COLOR.warnBg], danger: [COLOR.danger, COLOR.dangerBg], muted: [COLOR.soft, COLOR.surface], info: [COLOR.accent, COLOR.surface2] };
      for (const it of b.items) {
        const [fg, bg] = toneMap[it.tone] || toneMap.info;
        const tw = textW(it.label, 8.6);
        const cw = tw + 12;
        if (cx + cw > left + width) { cx = left; y -= chipH + 5; room(chipH + 6); }
        fillRect(cx, y - chipH, cw, chipH, bg);
        drawRun(cx + 6, y - 11.5, { text: it.label, w: tw, style: { size: 8.6, bold: true, color: fg } });
        cx += cw + 6;
      }
      y -= chipH + 10;
    } else if (b.type === 'code') {
      const size = 9.2;
      const lead = size * 1.5;
      const st = { size, color: COLOR.text };
      const lines = (b.lines.length ? b.lines : ['']).flatMap((t) => wrap([{ text: t || ' ', style: st }], width - 20));
      y -= 2;
      let k = 0;
      while (k < lines.length) {
        room(lead + 8);
        const fit = Math.max(1, Math.min(lines.length - k, Math.floor((y - bottom - 8) / lead)));
        fillRect(left, y - fit * lead - 8, width, fit * lead + 8, COLOR.codeBg);
        fillRect(left, y - fit * lead - 8, 2.5, fit * lead + 8, COLOR.rule);
        y -= 4;
        drawLines(lines.slice(k, k + fit), left + 10, lead, { size });
        y -= 4;
        k += fit;
      }
      y -= 8;
    } else if (b.type === 'list') {
      const lead = BODY * 1.65;
      const counters = [0, 0, 0];
      for (const it of b.items) {
        const lv = it.level || 0;
        counters[lv] += 1;
        for (let j = lv + 1; j < 3; j++) counters[j] = 0;
        const indent = 16 + lv * 18;
        const lines = wrap(runsOf(it.text, { size: BODY }), width - indent);
        room(lead);
        const top = y;
        if (it.ordered) {
          const mark = `${lv === 1 ? String.fromCharCode(96 + ((counters[lv] - 1) % 26) + 1) : counters[lv]}.`;
          const mw = textW(mark, BODY);
          drawRun(left + indent - mw - 4, top - lead + (lead - BODY) / 2 + BODY * 0.2, { text: mark, w: mw, style: { size: BODY, color: COLOR.accent } });
        } else dot(left + indent - 9, top - lead / 2, lv ? 1.6 : 2, lv ? COLOR.soft : COLOR.accent);
        drawLines(lines, left + indent, lead, { size: BODY });
        y -= 1.5;
      }
      y -= 6;
    } else if (b.type === 'table') {
      const size = 9.5;
      const lead = size * 1.5;
      const pad = 5;
      const cols = Math.max(...b.rows.map((r) => r.length));
      const rows = b.rows.map((r) => Array.from({ length: cols }, (_, i) => r[i] || ''));
      const natural = Array.from({ length: cols }, (_, c) => Math.max(...rows.map((r, ri) => textW(spans(r[c]).map((s) => s.text).join(''), size) * (ri === 0 ? 1.05 : 1))) + pad * 2 + 2);
      const minW = Math.min(width / cols, 46);
      let colW = natural.map((v) => Math.max(minW, Math.min(v, width * 0.6)));
      const sum = colW.reduce((a, v) => a + v, 0);
      colW = colW.map((v) => (v * width) / sum);
      const layoutRow = (r, ri) => r.map((cell, c) => wrap(runsOf(cell, ri === 0 ? { size, bold: true, color: COLOR.headFg } : { size }), colW[c] - pad * 2));
      const drawRow = (cells, ri, header) => {
        const h = Math.max(...cells.map((ls) => ls.length)) * lead + pad * 2;
        const top = y;
        if (header) fillRect(left, top - h, width, h, COLOR.head);
        else if (ri % 2 === 0) fillRect(left, top - h, width, h, COLOR.band);
        let x = left;
        cells.forEach((ls, c) => {
          y = top - pad;
          for (const l of ls) {
            const base = y - lead + (lead - size) / 2 + size * 0.2;
            const a = b.align && b.align[c];
            const free = colW[c] - pad * 2 - l.w;
            let cx = x + pad + (a === 'right' ? free : a === 'center' ? free / 2 : 0);
            for (const r of l.runs) { if (r.text) drawRun(cx, base, r); cx += r.w; }
            y -= lead;
          }
          x += colW[c];
        });
        y = top - h;
        line(left, y, left + width, y, COLOR.grid, 0.5);
        return h;
      };
      const head = layoutRow(rows[0], 0);
      const headH = Math.max(...head.map((ls) => ls.length)) * lead + pad * 2;
      const startPage = () => { line(left, y, left + width, y, COLOR.grid, 0.8); drawRow(head, 0, true); };
      room(headH + lead + pad * 2 + 4);
      y -= 2;
      startPage();
      rows.slice(1).forEach((r, k) => {
        let cells = layoutRow(r, k + 1);
        const h = Math.max(...cells.map((ls) => ls.length)) * lead + pad * 2;
        if (y - h < bottom) {
          newPage(); startPage();
          // 一格比一整页还高：截掉放不下的
          const most = Math.floor((y - bottom - pad * 2) / lead);
          if (h > y - bottom) cells = cells.map((ls) => (ls.length > most ? [...ls.slice(0, most - 1), { runs: [{ text: '…', w: textW('…', size), style: { size, color: COLOR.faint } }], w: 0 }] : ls));
        }
        drawRow(cells, k + 1, false);
      });
      y -= 12;
    }
    first = false;
  }

  // 页脚：页码；第二页起页眉带标题
  const total = pages.length;
  const footSize = 8.5;
  const shortTitle = clean(title).slice(0, 40);
  pages.forEach((p, k) => {
    const num = `${k + 1} / ${total}`;
    const nw = textW(num, footSize);
    p.push(`BT /F1 ${footSize} Tf ${rgb(COLOR.faint)} rg 0 Tr 1 0 0 1 ${n2((PAGE.w - nw) / 2)} ${n2(MARGIN.bottom - 30)} Tm <${hex(num)}> Tj ET`);
    if (k > 0 && shortTitle) {
      p.push(`BT /F1 ${footSize} Tf ${rgb(COLOR.faint)} rg 0 Tr 1 0 0 1 ${n2(left)} ${n2(PAGE.h - MARGIN.top + 26)} Tm <${hex(shortTitle)}> Tj ET`);
      p.push(`${rgb(COLOR.rule)} RG 0.4 w ${n2(left)} ${n2(PAGE.h - MARGIN.top + 20)} m ${n2(PAGE.w - MARGIN.right)} ${n2(PAGE.h - MARGIN.top + 20)} l S`);
    }
  });
  return pages.map((p) => p.join('\n'));
}

/** 把每页的绘图指令装成 PDF 文件 */
function assemble(contents, { title }) {
  const objs = [];
  const add = (body) => { objs.push(body); return objs.length; };
  const catalog = add(null);
  const pagesId = add(null);
  const fontDesc = add('<< /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 880 /StemV 93 >>');
  const cidFont = add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /FontDescriptor ${fontDesc} 0 R /DW 1000 /W [1 [${ASCII_W.join(' ')}]] >>`);
  const font = add(`<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light-UniGB-UTF16-H /Encoding /UniGB-UTF16-H /DescendantFonts [${cidFont} 0 R] >>`);
  const kids = [];
  for (const c of contents) {
    const data = zlib.deflateSync(Buffer.from(c, 'latin1'));
    const stream = add({ dict: `<< /Length ${data.length} /Filter /FlateDecode >>`, data });
    kids.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${PAGE.w} ${PAGE.h}] /Resources << /Font << /F1 ${font} 0 R >> >> /Contents ${stream} 0 R >>`));
  }
  objs[pagesId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R /ViewerPreferences << /DisplayDocTitle true >> >>`;
  const d = new Date();
  const stamp = `D:${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}${String(d.getUTCHours()).padStart(2, '0')}${String(d.getUTCMinutes()).padStart(2, '0')}${String(d.getUTCSeconds()).padStart(2, '0')}Z`;
  const info = add(`<< /Title <feff${hex(clean(title))}> /Creator <feff${hex('知远中枢')}> /CreationDate (${stamp}) >>`);

  const parts = [Buffer.from('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let offset = parts[0].length;
  const offsets = [];
  objs.forEach((o, k) => {
    offsets.push(offset);
    const head = Buffer.from(`${k + 1} 0 obj\n`, 'latin1');
    const body = typeof o === 'string'
      ? Buffer.from(`${o}\nendobj\n`, 'latin1')
      : Buffer.concat([Buffer.from(`${o.dict}\nstream\n`, 'latin1'), o.data, Buffer.from('\nendstream\nendobj\n', 'latin1')]);
    parts.push(head, body);
    offset += head.length + body.length;
  });
  const xref = [`xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`, ...offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`)].join('');
  parts.push(Buffer.from(`${xref}trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R /Info ${info} 0 R >>\nstartxref\n${offset}\n%%EOF\n`, 'latin1'));
  return Buffer.concat(parts);
}

/** Markdown → PDF 的 Buffer */
function pdf(markdown, { title = '文档', theme } = {}) {
  return assemble(render(markdown, { title, theme }), { title });
}

module.exports = { pdf, wrap, textW };
