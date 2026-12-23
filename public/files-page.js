// 「资料」页：它交给你的文件、你放进资料库的文件、它定好的事。还有聊天里的文件卡片
// 点文件卡片可以在线查看（Word / Excel / PPT / PDF / Markdown / CSV / 文本），也可以下载原件。
import { renderMarkdown } from '/assets/2.3.38-e673d22097edcda508db/doc.js';

const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text != null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const sizeText = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`);
const TAG = { docx: 'DOC', xlsx: 'XLS', pptx: 'PPT', pdf: 'PDF', csv: 'CSV', json: 'JSON', md: 'MD', txt: 'TXT', svg: 'SVG', html: 'HTM', tsv: 'CSV', png: 'IMG', jpg: 'IMG', jpeg: 'IMG', webp: 'IMG', bmp: 'IMG' };
const extOf = (name) => (String(name).match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
const pad = (n) => String(n).padStart(2, '0');
const when = (at) => { const d = new Date(at); return `${d.getMonth() + 1}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };

let activeViewer = null;
function onViewerKey(e) { if (e.key === 'Escape') closeViewer(); }
function closeViewer() {
  if (!activeViewer) return;
  const cleanups = activeViewer._cleanup || [];
  activeViewer.remove();
  activeViewer = null;
  document.removeEventListener('keydown', onViewerKey);
  for (const fn of cleanups) { try { fn(); } catch {} }
}

/** 在线查看用的弹窗外壳：纸张质感，标题栏 + 关闭 / 下载 */
function openViewer({ name, tag, meta, downloadHref, downloadName }) {
  closeViewer();
  const modal = el('div', undefined, 'viewer-modal');
  modal._cleanup = [];
  modal.setAttribute('role', 'dialog');
  modal.setAttribute('aria-modal', 'true');
  modal.setAttribute('aria-label', `在线查看 ${name}`);
  const sheet = el('article', undefined, 'viewer-sheet');
  const bar = el('header', undefined, 'doc-bar');
  const info = el('div', undefined, 'doc-head-info');
  const title = el('div', undefined, 'doc-name');
  title.append(el('i', tag), el('b', name));
  info.append(title, el('span', meta || '', 'doc-meta'));
  const acts = el('div', undefined, 'doc-acts');
  if (downloadHref) {
    const dl = el('a', '下载原件', 'qbtn viewer-dl');
    dl.href = downloadHref;
    dl.download = downloadName || name;
    dl.title = `下载《${name}》`;
    acts.append(dl);
  }
  const closeBtn = el('button', '关闭', 'qbtn');
  closeBtn.type = 'button';
  closeBtn.onclick = closeViewer;
  acts.append(closeBtn);
  bar.append(info, acts);
  const body = el('div', undefined, 'viewer-body');
  body.append(el('p', '正在打开…', 'viewer-loading'));
  sheet.append(bar, body);
  modal.append(sheet);
  modal.addEventListener('click', (e) => { if (e.target === modal) closeViewer(); });
  document.addEventListener('keydown', onViewerKey);
  document.body.append(modal);
  activeViewer = modal;
  closeBtn.focus();
  return { modal, body };
}

function renderTextBody(body, data) {
  body.className = 'viewer-body';
  if (data.note) body.append(el('p', data.note, 'viewer-note'));
  if (data.mode === 'md') {
    body.classList.add('doc-body');
    const content = el('div', undefined, 'viewer-doc');
    content.append(renderMarkdown(data.text || '', { headings: [] }));
    body.append(content);
  } else {
    body.append(el('pre', data.text || '', 'viewer-pre'));
  }
  if (data.truncated) body.append(el('p', '文件太长，只显示了前面一部分；完整内容请下载原件。', 'viewer-note'));
}

function renderCsvBody(body, data) {
  body.className = 'viewer-body';
  const rows = Array.isArray(data.rows) ? data.rows : [];
  if (!rows.length) { body.append(el('p', '这个表格是空的', 'viewer-note')); return; }
  const wrap = el('div', undefined, 'viewer-table-wrap');
  const table = el('table', undefined, 'viewer-table');
  rows.forEach((row, i) => {
    const tr = el('tr');
    for (const cell of row) tr.append(el(i === 0 ? 'th' : 'td', String(cell ?? '')));
    table.append(tr);
  });
  wrap.append(table);
  body.append(wrap);
  if (data.truncated) body.append(el('p', `只显示了前 ${rows.length} 行，完整内容请下载原件`, 'viewer-note'));
}

function renderXlsxBody(body, data) {
  body.className = 'viewer-body';
  const sheets = Array.isArray(data.sheets) ? data.sheets : [];
  if (!sheets.length) { body.append(el('p', '这个表格里没有可显示的工作表', 'viewer-note')); return; }
  const pane = el('div', undefined, 'viewer-sheet-pane');
  const tabs = el('div', undefined, 'viewer-tabs');
  const show = (idx) => {
    pane.innerHTML = sheets[idx].html || '';
    for (const b of tabs.querySelectorAll('button')) b.classList.toggle('on', Number(b.dataset.idx) === idx);
  };
  sheets.forEach((s, i) => {
    const b = el('button', s.name || `表${i + 1}`, 'qbtn');
    b.type = 'button';
    b.dataset.idx = String(i);
    b.onclick = () => show(i);
    tabs.append(b);
  });
  if (sheets.length > 1) body.append(tabs);
  body.append(pane);
  show(0);
}

function renderSlidesBody(body, data) {
  body.className = 'viewer-body viewer-slides';
  const wrap = el('div', undefined, 'viewer-slides-wrap');
  wrap.innerHTML = data.html || '';
  body.append(wrap);
}

/** PDF 在页面里自己画出来：不交给浏览器自带的 PDF 查看器，免得它直接弹下载框 */
async function renderPdfBody(body, data, name) {
  body.className = 'viewer-body viewer-pdf-body';
  const bar = el('div', undefined, 'viewer-pdf-bar');
  const info = el('span', '正在加载…', 'viewer-pdf-info');
  const zoomBox = el('div', undefined, 'viewer-pdf-zoom');
  const zoomOut = el('button', '−', 'qbtn');
  const zoomVal = el('span', '整宽', 'viewer-pdf-pct');
  const zoomIn = el('button', '+', 'qbtn');
  zoomOut.type = 'button'; zoomIn.type = 'button';
  zoomOut.title = '缩小'; zoomIn.title = '放大';
  zoomBox.append(zoomOut, zoomVal, zoomIn);
  bar.append(info, zoomBox);
  const pane = el('div', undefined, 'viewer-pdf-pages');
  pane.append(el('p', '正在打开 PDF…', 'viewer-pdf-loading'));
  body.append(bar, pane);

  const pdfjs = await import('./vendor/pdfjs/pdf.min.js');
  pdfjs.GlobalWorkerOptions.workerSrc = new URL('./vendor/pdfjs/pdf.worker.min.js', import.meta.url).href;
  const res = await fetch(data.url);
  if (!res.ok) throw new Error(`打不开（${res.status}）`);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), isEvalSupported: false }).promise;

  const total = doc.numPages;
  const MAX_PAGES = 60;
  const count = Math.min(total, MAX_PAGES);
  let zoom = 1;
  let token = 0;
  let tasks = [];
  const alive = () => body.isConnected;
  const label = () => { zoomVal.textContent = zoom === 1 ? '整宽' : `${Math.round(zoom * 100)}%`; };

  async function drawAll() {
    const my = ++token;
    for (const t of tasks) { try { t.cancel(); } catch {} }
    tasks = [];
    label();
    pane.replaceChildren();
    const avail = Math.max(260, pane.clientWidth - 32);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    for (let n = 1; n <= count; n++) {
      if (my !== token || !alive()) return;
      const page = await doc.getPage(n);
      if (my !== token || !alive()) return;
      const base = page.getViewport({ scale: 1 });
      const cssW = avail * zoom;
      const viewport = page.getViewport({ scale: (cssW / base.width) * dpr });
      const holder = el('div', undefined, 'viewer-pdf-page');
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));
      canvas.style.width = `${Math.round(cssW)}px`;
      canvas.style.height = `${Math.round(cssW * (base.height / base.width))}px`;
      canvas.setAttribute('role', 'img');
      canvas.setAttribute('aria-label', `${name} 第 ${n} 页`);
      holder.append(canvas);
      pane.append(holder);
      const task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport });
      tasks.push(task);
      try { await task.promise; } catch (err) { if (my === token) throw err; return; }
    }
    if (my !== token || !alive()) return;
    info.textContent = total > count ? `共 ${total} 页，先显示前 ${count} 页` : `共 ${total} 页`;
    if (total > count) pane.append(el('p', `后面还有 ${total - count} 页，完整内容请下载原件。`, 'viewer-pdf-loading'));
  }

  let timer = 0;
  const bump = (step) => {
    zoom = Math.min(3, Math.max(0.5, Math.round((zoom + step) * 100) / 100));
    drawAll().catch((err) => { if (alive()) pane.replaceChildren(el('p', `打不开：${err.message}`, 'viewer-pdf-loading')); });
  };
  zoomOut.onclick = () => bump(-0.15);
  zoomIn.onclick = () => bump(0.15);
  zoomVal.onclick = () => { if (zoom !== 1) { zoom = 1; drawAll().catch(() => {}); } };
  zoomVal.title = '点一下回到整宽';
  const onResize = () => { clearTimeout(timer); timer = setTimeout(() => { if (alive() && zoom === 1) drawAll().catch(() => {}); }, 180); };
  window.addEventListener('resize', onResize);
  const modal = body.closest('.viewer-modal');
  modal?._cleanup?.push(() => {
    window.removeEventListener('resize', onResize);
    clearTimeout(timer);
    token++;
    for (const t of tasks) { try { t.cancel(); } catch {} }
    tasks = [];
    try { doc.destroy(); } catch {}
  });
  await drawAll();
}

/** 在线查看它交给你的文件 */
export async function openMadeViewer(f) {
  const ext = extOf(f.name);
  const meta = [f.kind, f.size ? sizeText(f.size) : '', f.at ? when(f.at) : ''].filter(Boolean).join(' · ');
  const { body } = openViewer({
    name: f.name,
    tag: TAG[ext] || 'FILE',
    meta,
    downloadHref: `/api/made/${encodeURIComponent(f.id)}`,
    downloadName: f.name,
  });
  try {
    const res = await fetch(`/api/made/${encodeURIComponent(f.id)}/preview`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `打不开（${res.status}）`);
    body.replaceChildren();
    if (data.mode === 'pdf') {
      await renderPdfBody(body, data, f.name);
    } else if (data.mode === 'svg') {
      body.className = 'viewer-body viewer-svg-body';
      const img = el('img', undefined, 'viewer-img');
      img.src = data.url;
      img.alt = f.name;
      body.append(img);
    } else if (data.mode === 'doc') {
      body.className = 'viewer-body doc-body';
      const content = el('div', undefined, 'viewer-doc');
      content.innerHTML = data.html || '';
      body.append(content);
    } else if (data.mode === 'pptx') {
      renderSlidesBody(body, data);
    } else if (data.mode === 'xlsx') {
      renderXlsxBody(body, data);
    } else if (data.mode === 'csv') {
      renderCsvBody(body, data);
    } else if (data.mode === 'md' || data.mode === 'txt') {
      renderTextBody(body, data);
    } else {
      body.className = 'viewer-body';
      body.append(el('p', data.note || '这种文件不能在线查看，请下载原件', 'viewer-note'));
    }
  } catch (err) {
    body.className = 'viewer-body';
    body.replaceChildren(el('p', `打不开：${err.message}`, 'viewer-note'));
  }
}

/** 在线查看资料库里的文字（资料库只存了文字，原文件不在了） */
export async function openLibraryViewer(f) {
  const ext = extOf(f.name);
  const { body } = openViewer({
    name: f.name,
    tag: TAG[ext] || 'TXT',
    meta: `${f.chars.toLocaleString()} 字${f.cut ? '（太长，只留了前面）' : ''} · ${when(f.at)} · 资料库文字内容`,
  });
  try {
    const res = await fetch(`/api/library/${encodeURIComponent(f.id)}/text`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || `打不开（${res.status}）`);
    body.replaceChildren();
    body.append(el('p', f.kind === 'image' ? '下面的文字是本机 OCR 从图片里认出来的（原件已保留）' : '资料库保存了原件和文字内容，下面是在线查看的文字版', 'viewer-note'));
    if (f.kind === 'md' || ext === 'md' || ext === 'markdown') {
      body.className = 'viewer-body doc-body';
      const content = el('div', undefined, 'viewer-doc');
      content.append(renderMarkdown(data.text || '', { headings: [] }));
      body.append(content);
    } else {
      body.className = 'viewer-body';
      body.append(el('pre', data.text || '', 'viewer-pre'));
    }
  } catch (err) {
    body.className = 'viewer-body';
    body.replaceChildren(el('p', `打不开：${err.message}`, 'viewer-note'));
  }
}

/** 它交来的一个文件：点了在线查看，旁边的「下载 ↓」下载原件 */
export function madeCard(f) {
  const ext = extOf(f.name);
  const wrap = el('div', undefined, 'made-card-wrap');
  const card = el('button', undefined, `made-card ext-${ext}`);
  card.type = 'button';
  card.title = `在线查看《${f.name}》`;
  card.append(el('span', TAG[ext] || 'FILE', 'made-tag'));
  const info = el('span', undefined, 'made-info');
  info.append(el('b', f.name), el('small', [f.kind, f.size ? sizeText(f.size) : ''].filter(Boolean).join(' · ')));
  card.append(info, el('span', '查看', 'made-get'));
  card.onclick = () => openMadeViewer(f);
  const dl = el('a', '下载 ↓', 'made-dl');
  dl.href = `/api/made/${encodeURIComponent(f.id)}`;
  dl.download = f.name;
  dl.title = `下载《${f.name}》`;
  wrap.append(card, dl);
  return wrap;
}

/** 资料页。api、addNotice 从 brain.js 传进来；upload(file) 读成 base64 交上去 */
export function createFilesPage({ api, $, upload, onError }) {
  let loading = false;
  const box = (title, hint, body) => {
    const sec = el('section', undefined, 'pref-group files-group');
    sec.append(el('h3', title));
    const card = el('div', undefined, 'pref-card');
    card.append(body);
    sec.append(card);
    if (hint) sec.append(el('p', hint, 'hint group-foot'));
    return sec;
  };
  const empty = (text) => el('p', text, 'hint files-empty');

  function madeList(files) {
    if (!files.length) return empty('它还没交过文件。按「工作」让它整理资料、写文档，或者直接让它“做成 Word / 表格 / PPT”。');
    const list = el('div', undefined, 'files-made');
    for (const f of files) {
      const row = el('div', undefined, 'files-row');
      row.append(madeCard(f), el('time', when(f.at), 'files-when'));
      if (f.about) row.title = f.about;
      list.append(row);
    }
    return list;
  }

  function libraryList(files) {
    const wrap = el('div');
    const bar = el('div', undefined, 'files-bar');
    const add = el('button', '+ 放文件进来', 'qbtn');
    add.type = 'button';
    const input = el('input');
    input.type = 'file';
    input.multiple = true;
    input.hidden = true;
    input.accept = '.txt,.md,.markdown,.pdf,.docx,.pptx,.csv,.tsv,.json,.xlsx,.png,.jpg,.jpeg,.webp,.bmp';
    add.onclick = () => input.click();
    input.onchange = async () => {
      const chosen = [...input.files];
      input.value = '';
      add.disabled = true;
      for (const file of chosen) {
        add.textContent = `读取《${file.name}》…`;
        try { await upload(file); } catch (err) { onError(`《${file.name}》放不进来：${err.message}`); }
      }
      add.disabled = false;
      add.textContent = '+ 放文件进来';
      load();
    };
    bar.append(add, input, el('span', 'txt、md、pdf（扫描件可 OCR）、docx、pptx、csv、json、xlsx、图片，每个最多 8MB', 'hint'));
    wrap.append(bar);
    if (!files.length) { wrap.append(empty('资料库是空的。你在聊天里发过的文件、在这里放进来的文件，它以后都能翻出来用。')); return wrap; }
    const list = el('ul', undefined, 'files-lib');
    for (const f of files) {
      const li = el('li');
      li.append(el('span', TAG[extOf(f.name)] || 'TXT', 'made-tag'));
      const info = el('span', undefined, 'made-info');
      info.append(el('b', f.name), el('small', `${f.chars.toLocaleString()} 字${f.cut ? '（太长，只留了前面）' : ''} · ${when(f.at)} · ${f.id}`));
      const view = el('button', '查看', 'qbtn files-view');
      view.type = 'button';
      view.title = `在线查看《${f.name}》`;
      view.onclick = () => openLibraryViewer(f);
      const del = el('button', '删掉', 'qbtn files-del');
      del.type = 'button';
      del.onclick = async () => {
        if (!confirm(`从资料库里删掉《${f.name}》？它以后就读不到它了（聊天记录里的名字还在）。`)) return;
        try { await api('/api/library/delete', { id: f.id }); load(); } catch (err) { onError(err.message); }
      };
      li.append(info, view, del);
      list.append(li);
    }
    wrap.append(list);
    return wrap;
  }

  function scheduleList(items) {
    if (!items.length) return empty('还没有定好的事。跟它说“明早八点提醒我……”“每天晚上九点帮我看看……”，它会自己定下来。');
    const list = el('ul', undefined, 'files-sched');
    for (const x of items) {
      const li = el('li');
      const head = el('div', undefined, 'sched-when');
      head.append(el('b', x.when), x.repeat ? el('span', x.repeat, 'msg-tag') : '', el('span', x.task ? '去做' : '提醒', `msg-tag${x.task ? ' task' : ''}`));
      const cancel = el('button', '取消', 'qbtn files-del');
      cancel.type = 'button';
      cancel.onclick = async () => {
        if (!confirm(`取消这件定好的事？\n${x.what}`)) return;
        try { await api('/api/schedule/cancel', { id: x.id }); load(); } catch (err) { onError(err.message); }
      };
      li.append(head, el('p', x.what, 'sched-what'), cancel);
      list.append(li);
    }
    return list;
  }

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const [made, lib, sched] = await Promise.all([api('/api/made'), api('/api/library'), api('/api/schedule')]);
      $('filesBody').replaceChildren(
        box(`它交给你的文件 · ${made.files.length}`, '工作时、或你让它做成文件时交来的。点一下在线查看，也可以下载原件', madeList(made.files)),
        box(`定好的事 · ${sched.items.length}`, '时间按你这边的钟。到点了它会被叫起来去做，做完主动告诉你', scheduleList(sched.items)),
        box(`资料库 · ${lib.files.length}`, '你发给它的所有文件。它回答问题、写东西时会自己来这里翻', libraryList(lib.files)),
      );
    } catch (err) {
      $('filesBody').replaceChildren(empty(`读不出来：${err.message}`));
    } finally {
      loading = false;
    }
  }
  return { load, isOpen: () => $('files').open };
}
