// 「工作」交来的文档：在聊天里显示成一张精致的文档卡片。Markdown 自己解析成 DOM（不用 innerHTML，不执行任何东西）
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};

/** 行内：`代码`、**粗体**、*斜体*、~~删除线~~、[文字](http 链接) */
function inline(text) {
  const frag = document.createDocumentFragment();
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|(\*[^*\s][^*\n]*\*)|(~~[^~\n]+~~)|(\[[^\]\n]+\]\((https?:\/\/[^)\s]+)\))/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    if (m[1]) frag.append(el('code', m[1].slice(1, -1)));
    else if (m[2]) frag.append(el('strong', m[2].slice(2, -2)));
    else if (m[3]) frag.append(el('em', m[3].slice(1, -1)));
    else if (m[4]) frag.append(el('del', m[4].slice(2, -2)));
    else {
      const a = el('a', m[5].slice(1, m[5].indexOf('](')));
      a.href = m[6];
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      frag.append(a);
    }
    last = re.lastIndex;
  }
  if (last < text.length) frag.append(text.slice(last));
  return frag;
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const svgEl = (tag, attrs = {}, text) => {
  const e = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  if (text != null) e.textContent = String(text);
  return e;
};
const parseNum = (raw) => {
  const m = String(raw || '').replace(/,/g, '').trim().match(/-?\d+(?:\.\d+)?/);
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
const CHART_COLORS = ['var(--amber)', 'var(--pass)', '#38BDF8', '#A78BFA', '#F472B6', '#FB923C'];

function renderWebChart(chartKind, chartTitle, items) {
  const box = el('div', undefined, 'doc-chart');
  if (chartTitle) {
    const hd = el('div', undefined, 'doc-comp-head');
    hd.append(el('span', chartKind.toUpperCase(), 'doc-comp-tag'), inline(chartTitle));
    box.append(hd);
  }
  const maxV = Math.max(1, ...items.map((x) => Math.abs(x.value || 0)));
  if (chartKind === 'hbar') {
    const list = el('div', undefined, 'doc-hbar-list');
    items.forEach((it, idx) => {
      const row = el('div', undefined, 'doc-hbar-row');
      const lbl = el('div', undefined, 'doc-hbar-lbl');
      lbl.append(inline(it.label));
      const track = el('div', undefined, 'doc-hbar-track');
      const fill = el('div', undefined, 'doc-hbar-fill');
      fill.style.width = `${Math.max(2, Math.round((Math.abs(it.value || 0) / maxV) * 100))}%`;
      fill.style.background = CHART_COLORS[idx % CHART_COLORS.length];
      track.append(fill);
      const val = el('div', it.raw, 'doc-hbar-val');
      if (it.note) val.append(el('small', ` · ${it.note}`));
      row.append(lbl, track, val);
      list.append(row);
    });
    box.append(list);
    return box;
  }
  if (chartKind === 'donut') {
    const total = items.reduce((s, x) => s + Math.max(0, x.value || 0), 0) || 1;
    const wrap = el('div', undefined, 'doc-donut-wrap');
    const svg = svgEl('svg', { viewBox: '0 0 160 160', class: 'doc-donut-svg' });
    const r = 56, cx = 80, cy = 80, circ = 2 * Math.PI * r;
    let acc = 0;
    items.forEach((it, idx) => {
      const frac = Math.max(0, it.value || 0) / total;
      const dash = frac * circ;
      const seg = svgEl('circle', {
        cx, cy, r, fill: 'none',
        stroke: CHART_COLORS[idx % CHART_COLORS.length],
        'stroke-width': 22,
        'stroke-dasharray': `${dash.toFixed(2)} ${(circ - dash).toFixed(2)}`,
        'stroke-dashoffset': (-acc * circ).toFixed(2),
        transform: `rotate(-90 ${cx} ${cy})`,
      });
      seg.append(svgEl('title', {}, `${it.label}: ${it.raw} (${Math.round(frac * 100)}%)`));
      svg.append(seg);
      acc += frac;
    });
    svg.append(svgEl('text', { x: cx, y: cy - 5, 'text-anchor': 'middle', class: 'doc-svg-sub' }, 'TOTAL'));
    svg.append(svgEl('text', { x: cx, y: cy + 14, 'text-anchor': 'middle', class: 'doc-svg-big' }, String(Math.round(total * 100) / 100)));
    const leg = el('div', undefined, 'doc-donut-leg');
    items.forEach((it, idx) => {
      const pct = Math.round((Math.max(0, it.value || 0) / total) * 100);
      const row = el('div', undefined, 'doc-donut-row');
      const dot = el('span', undefined, 'doc-donut-dot');
      dot.style.background = CHART_COLORS[idx % CHART_COLORS.length];
      const lbl = el('span', undefined, 'doc-donut-lbl');
      lbl.append(inline(it.label));
      row.append(dot, lbl, el('b', `${it.raw} (${pct}%)`, 'doc-donut-val'));
      leg.append(row);
    });
    wrap.append(svg, leg);
    box.append(wrap);
    return box;
  }
  const W = 560, H = 204, padL = 32, padR = 18, padT = 26, padB = 34;
  const plotW = W - padL - padR, plotH = H - padT - padB;
  const svg = svgEl('svg', { viewBox: `0 0 ${W} ${H}`, class: 'doc-chart-svg' });
  for (let g = 0; g <= 3; g++) {
    const y = padT + (plotH * g) / 3;
    svg.append(svgEl('line', {
      x1: padL, y1: y.toFixed(1), x2: W - padR, y2: y.toFixed(1),
      class: g === 3 ? 'doc-svg-axis' : 'doc-svg-grid',
    }));
  }
  if (chartKind === 'line') {
    const step = items.length > 1 ? plotW / (items.length - 1) : 0;
    const pts = items.map((it, idx) => ({
      x: items.length === 1 ? padL + plotW / 2 : padL + idx * step,
      y: padT + plotH - (Math.max(0, it.value || 0) / maxV) * plotH,
      it,
    }));
    const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const area = `${padL},${padT + plotH} ${poly} ${pts[pts.length - 1].x.toFixed(1)},${padT + plotH}`;
    svg.append(svgEl('polygon', { points: area, class: 'doc-svg-area' }));
    svg.append(svgEl('polyline', { points: poly, class: 'doc-svg-line' }));
    for (const p of pts) {
      const c = svgEl('circle', { cx: p.x.toFixed(1), cy: p.y.toFixed(1), r: 4.2, class: 'doc-svg-dot' });
      c.append(svgEl('title', {}, `${p.it.label}: ${p.it.raw}`));
      svg.append(c);
      svg.append(svgEl('text', { x: p.x.toFixed(1), y: (p.y - 9).toFixed(1), 'text-anchor': 'middle', class: 'doc-svg-val' }, p.it.raw));
      svg.append(svgEl('text', { x: p.x.toFixed(1), y: H - 12, 'text-anchor': 'middle', class: 'doc-svg-lbl' }, p.it.label.slice(0, 10)));
    }
  } else {
    const slot = plotW / items.length;
    const bw = Math.min(46, slot * 0.56);
    items.forEach((it, idx) => {
      const bh = Math.max(4, (Math.abs(it.value || 0) / maxV) * plotH);
      const x = padL + idx * slot + (slot - bw) / 2;
      const y = padT + plotH - bh;
      const rect = svgEl('rect', {
        x: x.toFixed(1), y: y.toFixed(1), width: bw.toFixed(1), height: bh.toFixed(1), rx: 2.5,
        fill: CHART_COLORS[idx % 2], class: 'doc-svg-bar',
      });
      rect.append(svgEl('title', {}, `${it.label}: ${it.raw}${it.note ? ` · ${it.note}` : ''}`));
      svg.append(rect);
      svg.append(svgEl('text', { x: (x + bw / 2).toFixed(1), y: (y - 6).toFixed(1), 'text-anchor': 'middle', class: 'doc-svg-val' }, it.raw));
      svg.append(svgEl('text', { x: (x + bw / 2).toFixed(1), y: H - 12, 'text-anchor': 'middle', class: 'doc-svg-lbl' }, it.label.slice(0, 10)));
    });
  }
  box.append(svg);
  return box;
}

const cells = (line) => line.trim().replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
const alignOf = (sep) => {
  const s = sep.trim();
  if (s.startsWith(':') && s.endsWith(':')) return 'center';
  if (s.endsWith(':')) return 'right';
  return '';
};

/** 块：标题、分隔线、引用、表格、有序/无序/任务列表、带复制的代码块、段落 */
export function renderMarkdown(text, { headings } = {}) {
  const out = document.createDocumentFragment();
  const lines = String(text || '').replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      const lang = line.trim().slice(3).trim();
      const body = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      i++;
      const rawCode = body.join('\n');
      const box = el('div', undefined, 'doc-code');
      const head = el('div', undefined, 'doc-code-bar');
      head.append(el('span', (lang || 'CODE').toUpperCase(), 'doc-code-lang'));
      const copyCode = el('button', '复制代码', 'doc-code-copy');
      copyCode.type = 'button';
      copyCode.onclick = async () => {
        try { await navigator.clipboard.writeText(rawCode); copyCode.textContent = '已复制'; } catch { copyCode.textContent = '复制不了'; }
        setTimeout(() => { copyCode.textContent = '复制代码'; }, 1500);
      };
      head.append(copyCode);
      const pre = el('pre');
      const code = el('code', rawCode);
      if (lang) pre.dataset.lang = lang;
      pre.append(code);
      box.append(head, pre);
      out.append(box);
      continue;
    }
    const comp = line.match(/^\s*:::(callout|tip|warn|warning|danger|note|kpi|columns|steps|chart|progress|timeline|matrix|badges|tags)(?:\s*\[([^\]]*)\]|\s+(.+))?\s*$/i);
    if (comp) {
      const kind = comp[1].toLowerCase();
      const cTitle = (comp[2] || comp[3] || '').trim();
      const body = [];
      i++;
      while (i < lines.length && !/^\s*:::\s*$/.test(lines[i])) body.push(lines[i++]);
      i++;
      if (kind === 'kpi') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [label = '', value = '', note = ''] = l.split('|').map((x) => x.trim());
          return { label, value, note };
        }).filter((x) => x.label || x.value).slice(0, 4);
        if (items.length) {
          const grid = el('div', undefined, `doc-kpi cols-${items.length}`);
          for (const it of items) {
            const card = el('div', undefined, 'doc-kpi-card');
            card.append(el('div', undefined, 'doc-kpi-label'));
            card.lastChild.append(inline(it.label));
            const val = el('div', undefined, 'doc-kpi-val');
            val.append(inline(it.value));
            card.append(val);
            if (it.note) {
              const note = el('div', undefined, 'doc-kpi-note');
              note.append(inline(it.note));
              card.append(note);
            }
            grid.append(card);
          }
          out.append(grid);
        }
      } else if (kind === 'columns') {
        const sepIdx = body.findIndex((l) => /^\s*\|\|\|\s*$/.test(l));
        const leftText = (sepIdx >= 0 ? body.slice(0, sepIdx) : body).join('\n');
        const rightText = (sepIdx >= 0 ? body.slice(sepIdx + 1) : []).join('\n');
        const grid = el('div', undefined, 'doc-cols');
        const leftCol = el('div', undefined, 'doc-col');
        leftCol.append(renderMarkdown(leftText));
        const rightCol = el('div', undefined, 'doc-col alt');
        rightCol.append(renderMarkdown(rightText));
        grid.append(leftCol, rightCol);
        out.append(grid);
      } else if (kind === 'steps') {
        const items = body.map((l) => l.trim()).filter(Boolean).map((l, idx) => {
          const m = l.match(/^(?:(\d+)[.)]\s*|[-*+•]\s*)?(.*)$/);
          const [stTitle = '', desc = ''] = (m ? m[2] : l).split('|').map((x) => x.trim());
          return { step: m && m[1] ? m[1] : String(idx + 1), title: stTitle, desc };
        }).slice(0, 6);
        if (items.length) {
          const wrap = el('div', undefined, 'doc-steps');
          for (const st of items) {
            const row = el('div', undefined, 'doc-step');
            row.append(el('div', String(st.step).padStart(2, '0'), 'doc-step-no'));
            const sb = el('div', undefined, 'doc-step-body');
            const stEl = el('div', undefined, 'doc-step-title');
            stEl.append(inline(st.title));
            sb.append(stEl);
            if (st.desc) {
              const sdEl = el('div', undefined, 'doc-step-desc');
              sdEl.append(inline(st.desc));
              sb.append(sdEl);
            }
            row.append(sb);
            wrap.append(row);
          }
          out.append(wrap);
        }
      } else if (kind === 'chart') {
        const headParts = cTitle.split('|').map((x) => x.trim()).filter(Boolean);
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
        if (items.length) out.append(renderWebChart(chartKind, chartTitle, items));
      } else if (kind === 'progress') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [label = '', rawPct = '0', note = ''] = l.split('|').map((x) => x.trim());
          const pct = parsePct(rawPct);
          return { label, pct, note };
        }).filter((x) => x.label).slice(0, 10);
        if (items.length) {
          const box = el('div', undefined, 'doc-prog');
          if (cTitle) {
            const hd = el('div', undefined, 'doc-comp-head');
            hd.append(el('span', 'PROGRESS', 'doc-comp-tag'), inline(cTitle));
            box.append(hd);
          }
          for (const it of items) {
            const item = el('div', undefined, 'doc-prog-item');
            const top = el('div', undefined, 'doc-prog-top');
            const lbl = el('span'); lbl.append(inline(it.label));
            top.append(lbl, el('b', `${it.pct}%`));
            const track = el('div', undefined, 'doc-prog-track');
            const fill = el('div', undefined, 'doc-prog-fill');
            fill.style.width = `${it.pct}%`;
            track.append(fill);
            item.append(top, track);
            if (it.note) { const nt = el('div', undefined, 'doc-prog-note'); nt.append(inline(it.note)); item.append(nt); }
            box.append(item);
          }
          out.append(box);
        }
      } else if (kind === 'timeline') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [when = '', evTitle = '', desc = '', status = ''] = l.split('|').map((x) => x.trim());
          const st = /^(done|active|next|warn)$/i.test(status) ? status.toLowerCase() : '';
          return { when, title: evTitle || when, desc, status: st };
        }).filter((x) => x.when || x.title).slice(0, 10);
        if (items.length) {
          const box = el('div', undefined, 'doc-tl');
          if (cTitle) {
            const hd = el('div', undefined, 'doc-comp-head');
            hd.append(el('span', 'TIMELINE', 'doc-comp-tag'), inline(cTitle));
            box.append(hd);
          }
          const list = el('div', undefined, 'doc-tl-list');
          for (const it of items) {
            const row = el('div', undefined, `doc-tl-item${it.status ? ` st-${it.status}` : ''}`);
            row.append(el('div', undefined, 'doc-tl-dot'));
            const bd = el('div', undefined, 'doc-tl-body');
            if (it.when) { const w = el('div', undefined, 'doc-tl-when'); w.append(inline(it.when)); bd.append(w); }
            const t = el('div', undefined, 'doc-tl-title'); t.append(inline(it.title)); bd.append(t);
            if (it.desc) { const d = el('div', undefined, 'doc-tl-desc'); d.append(inline(it.desc)); bd.append(d); }
            row.append(bd);
            list.append(row);
          }
          box.append(list);
          out.append(box);
        }
      } else if (kind === 'matrix') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).map((l) => {
          const [quad = '', content = ''] = l.split('|').map((x) => x.trim());
          const points = content.split(/[;；]/).map((x) => x.trim()).filter(Boolean);
          return { title: quad, points };
        }).filter((x) => x.title).slice(0, 4);
        if (items.length) {
          const box = el('div', undefined, 'doc-mx');
          if (cTitle) {
            const hd = el('div', undefined, 'doc-comp-head');
            hd.append(el('span', 'MATRIX', 'doc-comp-tag'), inline(cTitle));
            box.append(hd);
          }
          const grid = el('div', undefined, 'doc-mx-grid');
          items.forEach((it, idx) => {
            const card = el('div', undefined, `doc-mx-card q-${idx}`);
            const qt = el('div', undefined, 'doc-mx-title'); qt.append(inline(it.title)); card.append(qt);
            if (it.points.length) {
              const ul = el('ul');
              for (const pt of it.points) { const liEl = el('li'); liEl.append(inline(pt)); ul.append(liEl); }
              card.append(ul);
            }
            grid.append(card);
          });
          box.append(grid);
          out.append(box);
        }
      } else if (kind === 'badges' || kind === 'tags') {
        const items = body.map((l) => l.replace(/^\s*[-*+•]\s*/, '').trim()).filter(Boolean).flatMap((l) => {
          if (l.includes('|')) {
            const [label = '', tone = 'info'] = l.split('|').map((x) => x.trim());
            const normTone = /^(ok|success|green)$/i.test(tone) ? 'ok' : /^(warn|warning|amber|orange)$/i.test(tone) ? 'warn' : /^(danger|err|error|red)$/i.test(tone) ? 'danger' : /^(muted|gray|neutral)$/i.test(tone) ? 'muted' : 'info';
            return label ? [{ label, tone: normTone }] : [];
          }
          return l.split(/[,，]/).map((x) => x.trim()).filter(Boolean).map((label) => ({ label, tone: 'info' }));
        }).slice(0, 16);
        if (items.length) {
          const row = el('div', undefined, 'doc-badges');
          for (const it of items) {
            const chip = el('span', undefined, `doc-badge tone-${it.tone}`);
            chip.append(inline(it.label));
            row.append(chip);
          }
          out.append(row);
        }
      } else {
        const norm = kind === 'warning' ? 'warn' : kind;
        const def = { callout: '核心要点', tip: '建议与提示', warn: '注意事项', danger: '风险警示', note: '说明' }[norm] || '要点';
        const box = el('div', undefined, `doc-callout kind-${norm}`);
        const head = el('div', undefined, 'doc-callout-title');
        head.append(inline(cTitle || def));
        box.append(head, renderMarkdown(body.join('\n')));
        out.append(box);
      }
      continue;
    }
    if (!line.trim()) { i++; continue; }
    const h = line.match(/^\s*(#{1,6})\s+(.*)$/);
    if (h) {
      const level = Math.min(6, h[1].length + 1);
      const e = el(`h${level}`);
      e.append(inline(h[2]));
      if (headings && level <= 3) headings.push({ level, text: h[2].replace(/[*`~]/g, '').trim(), el: e });
      out.append(e);
      i++;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.append(el('hr')); i++; continue; }
    if (/^\s*>/.test(line)) {
      const q = el('blockquote');
      const body = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ''));
      q.append(renderMarkdown(body.join('\n')));
      out.append(q);
      continue;
    }
    if (/\|/.test(line) && i + 1 < lines.length && /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      const aligns = cells(lines[i + 1]).map(alignOf);
      const wrap = el('div', undefined, 'doc-table');
      const table = el('table');
      const head = el('tr');
      cells(line).forEach((c, idx) => {
        const th = el('th');
        if (aligns[idx]) th.style.textAlign = aligns[idx];
        th.append(inline(c));
        head.append(th);
      });
      const thead = el('thead'); thead.append(head); table.append(thead);
      const tbody = el('tbody');
      i += 2;
      while (i < lines.length && /\|/.test(lines[i]) && lines[i].trim()) {
        const tr = el('tr');
        cells(lines[i]).forEach((c, idx) => {
          const td = el('td');
          if (aligns[idx]) td.style.textAlign = aligns[idx];
          td.append(inline(c));
          tr.append(td);
        });
        tbody.append(tr);
        i++;
      }
      table.append(tbody);
      wrap.append(table);
      out.append(wrap);
      continue;
    }
    const li = line.match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
    if (li) {
      const ordered = /\d/.test(li[2]);
      const list = el(ordered ? 'ol' : 'ul');
      while (i < lines.length) {
        const m = lines[i].match(/^(\s*)([-*+•]|\d+[.)])\s+(.*)$/);
        if (!m || /\d/.test(m[2]) !== ordered) break;
        const item = el('li');
        if (m[1].length >= 2) item.className = 'sub';
        const task = !ordered && m[3].match(/^\[([ xX])\]\s+(.*)$/);
        if (task) {
          const done = task[1].toLowerCase() === 'x';
          item.classList.add('doc-task');
          if (done) item.classList.add('done');
          item.append(el('span', done ? '✓' : '', 'doc-check'), inline(task[2]));
        } else {
          item.append(inline(m[3]));
        }
        list.append(item);
        i++;
      }
      out.append(list);
      continue;
    }
    const para = [];
    while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|```|:::|>|([-*+•]|\d+[.)])\s)/.test(lines[i])) para.push(lines[i++]);
    if (!para.length) para.push(lines[i++]);
    const p = el('p');
    para.forEach((t, k) => { if (k) p.append(el('br')); p.append(inline(t)); });
    out.append(p);
  }
  return out;
}

/** 第一行“# 标题”当文档名；没有就取第一行 */
export function docTitle(text) {
  const first = String(text || '').split('\n').find((l) => l.trim()) || '';
  return first.replace(/^\s*#{1,6}\s*/, '').replace(/[*`~]/g, '').trim().slice(0, 60) || '文档';
}

function downloadMd(title, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = el('a');
  a.href = url;
  a.download = `${title.replace(/[\\/:*?"<>|]+/g, '_')}.md`;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function makeCopyBtn(text, onCopied) {
  const copy = el('button', '复制', 'qbtn');
  copy.type = 'button';
  copy.onclick = async () => {
    try { await navigator.clipboard.writeText(text); copy.textContent = '已复制'; } catch { copy.textContent = '复制不了'; }
    setTimeout(() => { copy.textContent = '复制'; }, 1500);
    if (onCopied) onCopied();
  };
  return copy;
}

function makeSaveBtn(title, text) {
  const save = el('button', '下载 .md', 'qbtn');
  save.type = 'button';
  save.onclick = () => downloadMd(title, text);
  return save;
}

function buildToc(headings, onPick) {
  const nav = el('nav', undefined, 'doc-toc');
  nav.setAttribute('aria-label', '文档目录');
  for (const h of headings) {
    const btn = el('button', h.text, h.level >= 3 ? 'doc-toc-item sub' : 'doc-toc-item');
    btn.type = 'button';
    btn.onclick = () => {
      if (onPick) onPick();
      h.el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    };
    nav.append(btn);
  }
  return nav;
}

/** 全屏精读弹窗：在宽幅纸面上看长报告和宽表格 */
function openDocReader(title, text, { onCopied } = {}) {
  const modal = el('div', undefined, 'doc-modal');
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', title);
  const sheet = el('article', undefined, 'doc-sheet');
  const bar = el('header', undefined, 'doc-bar');
  const info = el('div', undefined, 'doc-head-info');
  const name = el('div', undefined, 'doc-name');
  name.append(el('i', 'DOC //'), el('b', title));
  const len = String(text).length;
  const mins = Math.max(1, Math.round(len / 420));
  const headings = [];
  const body = el('div', undefined, 'doc-body');
  body.append(renderMarkdown(text, { headings }));
  const metaParts = [`${len} 字`, `约 ${mins} 分钟`];
  if (headings.length >= 2) metaParts.push(`${headings.length} 节`);
  info.append(name, el('span', metaParts.join(' · '), 'doc-meta'));
  const acts = el('div', undefined, 'doc-acts');
  let toc = null;
  if (headings.length >= 2) {
    toc = buildToc(headings);
    toc.hidden = true;
    const tocBtn = el('button', '目录', 'qbtn');
    tocBtn.type = 'button';
    tocBtn.setAttribute('aria-expanded', 'false');
    tocBtn.onclick = () => {
      toc.hidden = !toc.hidden;
      tocBtn.setAttribute('aria-expanded', String(!toc.hidden));
    };
    acts.append(tocBtn);
  }
  const closeBtn = el('button', '关闭', 'qbtn');
  closeBtn.type = 'button';
  const close = () => {
    document.removeEventListener('keydown', onKey);
    modal.remove();
  };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  closeBtn.onclick = close;
  acts.append(makeCopyBtn(text, onCopied), makeSaveBtn(title, text), closeBtn);
  bar.append(info, acts);
  sheet.append(bar);
  if (toc) sheet.append(toc);
  sheet.append(body);
  modal.append(sheet);
  modal.addEventListener('click', (e) => { if (e.target === modal) close(); });
  document.addEventListener('keydown', onKey);
  document.body.append(modal);
  closeBtn.focus();
}

/** 文档卡片：标题栏（目录、全屏阅读、复制、下载 .md）、正文，太长先收起 */
export function docCard(text, { onCopied } = {}) {
  const title = docTitle(text);
  const card = el('article', undefined, 'doc-card');
  const bar = el('header', undefined, 'doc-bar');
  const info = el('div', undefined, 'doc-head-info');
  const name = el('div', undefined, 'doc-name');
  name.append(el('i', 'DOC //'), el('b', title));

  const headings = [];
  const body = el('div', undefined, 'doc-body');
  body.append(renderMarkdown(text, { headings }));

  const len = String(text).length;
  const mins = Math.max(1, Math.round(len / 420));
  const metaParts = [`${len} 字`, `约 ${mins} 分钟`];
  if (headings.length >= 2) metaParts.push(`${headings.length} 节`);
  info.append(name, el('span', metaParts.join(' · '), 'doc-meta'));

  const acts = el('div', undefined, 'doc-acts');
  let toc = null;
  const unfold = () => {
    if (!card.classList.contains('folded')) return;
    card.classList.remove('folded');
    const more = card.querySelector('.doc-more');
    if (more) more.textContent = '收起文档';
  };
  if (headings.length >= 2) {
    toc = buildToc(headings, unfold);
    toc.hidden = true;
    const tocBtn = el('button', '目录', 'qbtn');
    tocBtn.type = 'button';
    tocBtn.setAttribute('aria-expanded', 'false');
    tocBtn.onclick = () => {
      toc.hidden = !toc.hidden;
      tocBtn.setAttribute('aria-expanded', String(!toc.hidden));
    };
    acts.append(tocBtn);
  }
  const expand = el('button', '全屏', 'qbtn');
  expand.type = 'button';
  expand.title = '大窗精读';
  expand.onclick = () => openDocReader(title, text, { onCopied });
  acts.append(expand, makeCopyBtn(text, onCopied), makeSaveBtn(title, text));

  bar.append(info, acts);
  card.append(bar);
  if (toc) card.append(toc);
  card.append(body);

  // 太长先收起，点“展开全文”看完
  requestAnimationFrame(() => {
    if (body.scrollHeight <= 540) return;
    card.classList.add('folded');
    const more = el('button', '展开全文', 'doc-more');
    more.type = 'button';
    more.onclick = () => {
      const folded = card.classList.toggle('folded');
      more.textContent = folded ? '展开全文' : '收起文档';
      if (folded) card.scrollIntoView({ block: 'nearest' });
    };
    card.append(more);
  });
  return card;
}
