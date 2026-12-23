// 它的本子：一本能翻页的书。图片占固定高度，所以不用等加载完就能分页。分页靠实际量出来的高度，所以窗口大小变了会重新排。

const BREAK = '[[换页]]';
const MIN_SPLIT = 6; // 一段话拆开时，留在这一页至少这么多字
const LOOK_BACK = 24; // 往回找这么多字，尽量断在标点上
const FLIP_MS = 520;

/** 把一篇的正文拆成块：# 小标题、## 次级标题、> 引用、--- 分隔线、[[换页]]，其余是段落。 */
export function parseNote(text) {
  const blocks = [];
  let para = [];
  let quote = [];
  const flush = () => {
    if (para.length) blocks.push({ type: 'para', text: para.join('\n') });
    if (quote.length) blocks.push({ type: 'quote', text: quote.join('\n') });
    para = [];
    quote = [];
  };
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim();
    const quoted = line.match(/^>\s?(.*)$/);
    if (quoted) {
      if (para.length) flush();
      quote.push(quoted[1]);
      continue;
    }
    if (quote.length) flush();
    let match;
    if (!line) flush();
    else if ((match = line.match(/^!\[(.*)\]\((img-\d+)\)$/))) { flush(); blocks.push({ type: 'image', text: match[1], id: match[2] }); }
    else if (line === BREAK) { flush(); blocks.push({ type: 'break' }); }
    else if (/^(-{3,}|\*{3,}|—{2,})$/.test(line)) { flush(); blocks.push({ type: 'rule' }); }
    else if ((match = line.match(/^##+\s+(.+)$/))) { flush(); blocks.push({ type: 'subheading', text: match[1] }); }
    else if ((match = line.match(/^#\s+(.+)$/))) { flush(); blocks.push({ type: 'heading', text: match[1] }); }
    else para.push(raw.trimEnd());
  }
  flush();
  return blocks;
}

/** **粗体**、*斜体* 和 `代码`。全部用 DOM 文本节点，内容里的标签不会被当成 HTML。 */
function inline(parent, text) {
  const pattern = /\*\*(.+?)\*\*|\*([^*\n]+)\*|`([^`\n]+)`/gs;
  let at = 0;
  for (const m of text.matchAll(pattern)) {
    parent.append(text.slice(at, m.index));
    const mark = document.createElement(m[1] !== undefined ? 'strong' : m[2] !== undefined ? 'em' : 'code');
    mark.textContent = m[1] ?? m[2] ?? m[3];
    parent.append(mark);
    at = m.index + m[0].length;
  }
  parent.append(text.slice(at));
  return parent;
}

const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
};

function renderBlock(b) {
  if (b.node) return b.node;
  if (b.type === 'heading') return inline(make('h3'), b.text);
  if (b.type === 'subheading') return inline(make('h4'), b.text);
  if (b.type === 'quote') return inline(make('blockquote'), b.text);
  if (b.type === 'rule') return make('hr');
  if (b.type === 'image') {
    const figure = make('figure', 'note-figure');
    const img = make('img');
    img.src = `/api/image/${b.id}`;
    img.alt = b.text || `图片 ${b.id}`;
    figure.append(img);
    if (b.text) figure.append(make('figcaption', '', b.text));
    return figure;
  }
  return inline(make('p'), b.text);
}

export function createBook({ dialog, shelf, stage, prev, next, toc, indicator, onError }) {
  const left = make('div', 'slot');
  const right = make('div', 'slot');
  const leaf = make('div', 'leaf');
  const front = make('div', 'leaf-face');
  const back = make('div', 'leaf-face back');
  const measure = make('div', 'page measure');
  const measureBody = make('div', 'page-body');
  leaf.hidden = true;
  leaf.append(front, back);
  measure.append(measureBody);
  measure.setAttribute('aria-hidden', 'true');
  stage.append(left, right, leaf, measure);

  const wide = window.matchMedia('(min-width: 760px)');
  const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
  let allPieces = [];
  let activeBook = ''; // '' = 全部藏书
  let pieces = [];
  let pages = []; // 每页一个 div，显示时克隆
  let starts = new Map(); // 篇 id → 第几页开始
  let view = 0;
  let anim = null;
  let tocPage = 1;
  let signature = '';
  let loaded = '';

  function renderShelf() {
    if (!shelf) return;
    const counts = new Map();
    for (const p of allPieces) {
      const bk = p.book || '随笔集';
      counts.set(bk, (counts.get(bk) || 0) + 1);
    }
    if (activeBook && !counts.has(activeBook)) activeBook = '';
    const tabs = [];
    const mkTab = (key, label, count) => {
      const b = make('button', 'shelf-book');
      b.type = 'button';
      b.setAttribute('role', 'tab');
      b.setAttribute('aria-selected', String(activeBook === key));
      b.append(make('span', 'shelf-name', label), make('small', 'shelf-ct', String(count)));
      b.onclick = () => {
        if (activeBook === key) return;
        activeBook = key;
        pieces = activeBook ? allPieces.filter((p) => (p.book || '随笔集') === activeBook) : allPieces;
        renderShelf();
        view = 0;
        relayout();
      };
      return b;
    };
    tabs.push(mkTab('', '全部藏书', allPieces.length));
    for (const [bk, ct] of counts.entries()) tabs.push(mkTab(bk, `《${bk}》`, ct));
    shelf.replaceChildren(...tabs);
    shelf.hidden = allPieces.length === 0;
  }

  const spread = () => wide.matches;
  const lastView = () => (spread() ? Math.ceil((pages.length - 1) / 2) : pages.length - 1);
  const viewOf = (page) => (spread() ? Math.ceil(page / 2) : page);
  /** 双页时封面单独在右边，之后每次摊开两页。 */
  const slots = (v) => (spread() ? [v * 2 - 1, v * 2] : [v]);
  const firstPage = () => (spread() ? Math.max(0, view * 2 - 1) : view);

  const fits = () => measureBody.scrollHeight <= measureBody.clientHeight;

  /** 这一段最多能往当前页放多少字。放不下一点就返回 null。 */
  function splitPoint(b) {
    const probe = renderBlock({ ...b, text: '' });
    measureBody.append(probe);
    const fill = (n) => {
      probe.replaceChildren();
      inline(probe, b.text.slice(0, n));
    };
    let lo = 0;
    let hi = b.text.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      fill(mid);
      if (fits()) lo = mid;
      else hi = mid - 1;
    }
    probe.remove();
    if (lo < MIN_SPLIT) return null;
    let cut = lo;
    for (let i = lo; i > Math.max(MIN_SPLIT, lo - LOOK_BACK); i--) {
      if (/[。！？；，、,.!?;\n ]/.test(b.text[i - 1])) { cut = i; break; }
    }
    const code = b.text.charCodeAt(cut - 1);
    if (code >= 0xd800 && code <= 0xdbff) cut--;
    let head = b.text.slice(0, cut).trimEnd();
    let tail = b.text.slice(cut).trimStart();
    // 粗体跨页时，两边各自闭合
    if ((head.match(/\*\*/g) || []).length % 2) { head += '**'; tail = `**${tail}`; }
    return [head, tail];
  }

  /** 把一串块一页页排下去。 */
  function flow(blocks) {
    const out = [];
    measureBody.replaceChildren();
    const flush = () => {
      if (!measureBody.childNodes.length) return;
      const page = make('div');
      page.append(...measureBody.childNodes);
      out.push(page);
    };
    const queue = [...blocks];
    while (queue.length) {
      const b = queue.shift();
      if (b.type === 'break') { flush(); continue; }
      const node = renderBlock(b);
      measureBody.append(node);
      if (fits()) continue;
      node.remove();
      if (b.type === 'para' || b.type === 'quote') {
        const cut = splitPoint(b);
        if (cut) {
          measureBody.append(renderBlock({ ...b, text: cut[0] }));
          flush();
          queue.unshift({ ...b, text: cut[1] });
          continue;
        }
      }
      if (!measureBody.children.length) { // 空页也放不下，只能让它占满一页
        measureBody.append(node);
        flush();
        continue;
      }
      // 标题不留在页底，和下面的内容一起到下一页
      const lastNode = measureBody.lastElementChild;
      const carry = /^H[34]$/.test(lastNode.tagName) && measureBody.children.length > 1 ? lastNode : null;
      if (carry) carry.remove();
      flush();
      if (carry) measureBody.append(carry);
      queue.unshift(b);
    }
    flush();
    return out.length ? out : [make('div')];
  }

  function pieceHead(piece) {
    const head = make('header', 'note-head');
    if (!activeBook && piece.book) head.append(make('span', 'note-book-tag', `《${piece.book}》`));
    head.append(make('h2', '', piece.title));
    if (piece.subtitle) head.append(make('p', 'note-sub', piece.subtitle));
    head.append(make('small', '', new Date(piece.at).toLocaleDateString('zh-CN', { dateStyle: 'long' })));
    return head;
  }

  function layout() {
    measure.style.width = spread() ? '50%' : '100%';
    const cover = make('div', 'cover');
    const bookTotal = new Set(allPieces.map((p) => p.book || '随笔集')).size;
    const coverTitle = activeBook ? `《${activeBook}》` : '它的图书馆';
    const coverSub = !allPieces.length
      ? '书架还是空的，等它写下第一本书'
      : activeBook
        ? `收录 ${pieces.length} 篇`
        : `藏书 ${bookTotal} 本 · 共 ${allPieces.length} 篇`;
    cover.append(make('h2', '', coverTitle), make('p', '', coverSub));
    const bodies = pieces.map((p) => flow([{ node: pieceHead(p) }, ...parseNote(p.text)]));
    const rows = pieces.map((p, i) => {
      const row = make('button', 'toc-row');
      row.type = 'button';
      const name = make('span', 'toc-name', !activeBook && p.book ? `[${p.book}] ${p.title}` : p.title);
      if (p.subtitle) name.append(make('small', '', p.subtitle));
      row.append(name, make('span', 'toc-num'));
      row.dataset.toc = i;
      return row;
    });
    const tocPages = pieces.length ? flow([{ node: make('h3', 'toc-title', '目录') }, ...rows.map((node) => ({ node }))]) : [];
    tocPage = 1;
    pages = [cover, ...tocPages];
    starts = new Map();
    pieces.forEach((p, i) => {
      starts.set(p.id, pages.length);
      rows[i].dataset.page = pages.length;
      rows[i].lastChild.textContent = pages.length + 1;
      pages.push(...bodies[i]);
    });
    measureBody.replaceChildren();
  }

  function sheet(i) {
    const page = make('div', 'page');
    if (i === undefined || i < 0 || i >= pages.length) {
      page.classList.add('blank');
      return page;
    }
    const body = make('div', 'page-body');
    body.append(...[...pages[i].cloneNode(true).childNodes]);
    if (pages[i].className) body.classList.add(pages[i].className);
    page.append(body);
    if (i > 0) page.append(make('div', 'page-num', i + 1));
    return page;
  }

  function status() {
    const shown = slots(view).filter((i) => i >= 0 && i < pages.length).map((i) => i + 1);
    indicator.textContent = `${shown.join('–')} / ${pages.length}`;
    prev.disabled = view <= 0;
    next.disabled = view >= lastView();
  }

  function paint() {
    const [a, b] = slots(view);
    if (spread()) {
      left.hidden = false;
      left.replaceChildren(sheet(a));
      right.replaceChildren(sheet(b));
    } else {
      left.hidden = true;
      right.replaceChildren(sheet(a));
    }
    stage.classList.toggle('single', !spread());
    status();
  }

  function settle() {
    if (!anim) return;
    const running = anim;
    anim = null;
    running.cancel();
    leaf.hidden = true;
    paint();
  }

  function go(target) {
    settle();
    const to = Math.max(0, Math.min(lastView(), target));
    if (to === view) return;
    const from = view;
    const forward = to > from;
    view = to;
    if (calm.matches) { paint(); return; }
    let frames;
    if (spread()) {
      const [oldLeft, oldRight] = slots(from);
      const [newLeft, newRight] = slots(to);
      left.replaceChildren(sheet(forward ? oldLeft : newLeft));
      right.replaceChildren(sheet(forward ? newRight : oldRight));
      front.replaceChildren(sheet(forward ? oldRight : newRight));
      back.replaceChildren(sheet(forward ? newLeft : oldLeft));
      frames = forward ? [{ transform: 'rotateY(0deg)' }, { transform: 'rotateY(-180deg)' }] : [{ transform: 'rotateY(-180deg)' }, { transform: 'rotateY(0deg)' }];
    } else {
      right.replaceChildren(sheet(forward ? to : from));
      front.replaceChildren(sheet(forward ? from : to));
      back.replaceChildren();
      frames = forward ? [{ transform: 'rotateY(0deg)', opacity: 1 }, { transform: 'rotateY(-95deg)', opacity: 0.4 }] : [{ transform: 'rotateY(-95deg)', opacity: 0.4 }, { transform: 'rotateY(0deg)', opacity: 1 }];
    }
    leaf.hidden = false;
    status();
    const running = leaf.animate(frames, { duration: FLIP_MS, easing: 'ease-in-out', fill: 'both' });
    anim = running;
    running.onfinish = () => { if (anim === running) settle(); };
  }

  /** 重新排版，尽量停在原来读到的那一篇。 */
  function relayout() {
    settle();
    const page = firstPage();
    const here = [...starts].filter(([, start]) => start <= page).pop();
    const offset = here ? page - here[1] : 0;
    layout();
    const start = here ? starts.get(here[0]) : undefined;
    const target = start === undefined ? page : Math.min(start + offset, pages.length - 1);
    view = Math.min(lastView(), viewOf(target));
    paint();
  }

  async function load() {
    try {
      const res = await fetch('/api/notebook');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `请求失败 ${res.status}`);
      allPieces = Array.isArray(data.pieces) ? data.pieces : [];
      renderShelf();
      pieces = activeBook ? allPieces.filter((p) => (p.book || '随笔集') === activeBook) : allPieces;
      loaded = signature;
      relayout();
    } catch (err) {
      onError(err);
    }
  }

  prev.onclick = () => go(view - 1);
  next.onclick = () => go(view + 1);
  toc.onclick = () => go(viewOf(tocPage));
  stage.addEventListener('click', (e) => {
    const row = e.target.closest('[data-page]');
    if (row) go(viewOf(Number(row.dataset.page)));
  });
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowLeft' || e.key === 'PageUp') go(view - 1);
    else if (e.key === 'ArrowRight' || e.key === 'PageDown') go(view + 1);
    else if (e.key === 'Home') go(0);
    else if (e.key === 'End') go(lastView());
    else return;
    e.preventDefault();
  });
  let waiting = 0;
  new ResizeObserver(() => {
    if (!dialog.open) return;
    clearTimeout(waiting);
    waiting = setTimeout(relayout, 150);
  }).observe(stage);

  return {
    open() {
      dialog.showModal();
      load();
    },
    /** 它写了新东西：开着的话马上排进去。 */
    changed(next_) {
      signature = next_;
      if (dialog.open && signature !== loaded) load();
    },
    state: () => ({ view, pages: pages.length, starts: Object.fromEntries(starts) }),
  };
}
