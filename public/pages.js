// 本子、图片、资料三页：打开、翻页、看大图、传资料（从 brain.js 拆出来）
import { createBook } from '/assets/2.3.38-e673d22097edcda508db/book.js';
import { createFilesPage } from '/assets/2.3.38-e673d22097edcda508db/files-page.js';

const $ = (id) => document.getElementById(id);

/** el、addMessage、addNotice 是页面上通用的；isDoc 判断能不能放进资料库 */
export function setupPages({ api, el, addMessage, addNotice, isDoc }) {
  // ---------- 它的图书馆 ----------
  const book = createBook({
    dialog: $('notebook'), shelf: $('bookShelf'), stage: $('bookStage'), prev: $('bookPrev'), next: $('bookNext'), toc: $('bookToc'), indicator: $('bookPage'),
    onError: (err) => addMessage('error', err.message),
  });
  function renderNotebook(list = []) {
    const books = new Set(list.map((n) => n.book || '随笔集')).size;
    $('bookCount').textContent = list.length || '';
    $('bookMeta').textContent = list.length ? `${books} 本 · ${list.length} 篇` : '';
    book.changed(list.map((n) => `${n.id}:${n.book || ''}:${n.chars}`).join());
  }
  $('openNotebook').onclick = () => book.open();
  $('closeNotebook').onclick = () => $('notebook').close();

  // ---------- 它画的画 ----------
  const gallery = { list: [], index: -1, count: 0 };
  const drawnAt = (at) => new Date(at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  function renderGalleryButton(count = 0) {
    $('galleryCount').textContent = count || '';
    if (count !== gallery.count && $('gallery').open) loadGallery();
    gallery.count = count;
  }
  function captionOf(d) {
    if (d.kind === 'page') {
      let host = d.about;
      try { host = new URL(d.about).host; } catch { /* 留原样 */ }
      return `截图：${host || '网页'}`;
    }
    if (d.kind === 'painted') return `AI 画：${d.about || '（没写画的是什么）'}`;
    return `画：${d.about || '（没写画的是什么）'}`;
  }
  function showGalleryGrid() {
    gallery.index = -1;
    $('galleryView').hidden = true;
    $('galleryBack').hidden = true;
    $('galleryGrid').hidden = false;
    $('galleryTitle').textContent = gallery.list.length ? `它的图片 · ${gallery.list.length} 张` : '它的图片';
    const grid = $('galleryGrid');
    grid.replaceChildren();
    if (!gallery.list.length) {
      grid.append(el('p', '还没有画过画，也没截过网页。', 'empty'));
      return;
    }
    gallery.list.forEach((d, i) => {
      const card = el('button', undefined, 'card');
      card.type = 'button';
      const img = el('img');
      img.src = `/api/image/${d.id}`;
      img.alt = captionOf(d);
      img.loading = 'lazy';
      card.append(img, el('span', captionOf(d), 'about'), el('span', drawnAt(d.at), 'when'));
      card.onclick = () => showDrawing(i);
      grid.append(card);
    });
  }
  function showDrawing(i) {
    const d = gallery.list[i];
    if (!d) return;
    gallery.index = i;
    $('galleryGrid').hidden = true;
    $('galleryView').hidden = false;
    $('galleryBack').hidden = false;
    $('galleryImg').src = `/api/image/${d.id}`;
    $('galleryImg').alt = captionOf(d);
    $('galleryCaption').textContent = `${captionOf(d)} · ${drawnAt(d.at)} · ${i + 1} / ${gallery.list.length}`;
    $('galleryPrev').disabled = i === 0;
    $('galleryNext').disabled = i === gallery.list.length - 1;
  }
  async function loadGallery() {
    try {
      const res = await fetch('/api/drawings');
      if (!res.ok) throw new Error(`读不到画（${res.status}）`);
      gallery.list = (await res.json()).drawings;
      if (gallery.index >= 0 && gallery.list[gallery.index]) showDrawing(gallery.index);
      else showGalleryGrid();
    } catch (err) {
      addMessage('error', err.message);
    }
  }
  $('openGallery').onclick = () => { gallery.index = -1; $('gallery').showModal(); loadGallery(); };
  // ---------- 资料：它交的文件、资料库、定好的事 ----------
  async function uploadToLibrary(file) {
    if (!isDoc(file.name)) throw new Error('只能放 txt、md、pdf、docx、pptx、csv、json、xlsx、png、jpg、webp、bmp');
    if (file.size > 8 * 1024 * 1024) throw new Error('太大了，最多 8MB');
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const r = await api('/api/file', { name: file.name, data: btoa(bin), library: true });
    if (r.cut) addNotice(`《${r.name}》太长，只留了前 ${r.chars} 字`);
  }
  const filesPage = createFilesPage({ api, $, upload: uploadToLibrary, onError: (text) => addMessage('error', text) });
  function refreshFiles() {
    if (filesPage.isOpen()) filesPage.load();
  }
  $('openFiles').onclick = () => { $('files').showModal(); filesPage.load(); };
  $('closeFiles').onclick = () => $('files').close();
  $('closeGallery').onclick = () => $('gallery').close();
  $('galleryBack').onclick = showGalleryGrid;
  $('galleryPrev').onclick = () => showDrawing(gallery.index - 1);
  $('galleryNext').onclick = () => showDrawing(gallery.index + 1);
  $('gallery').addEventListener('keydown', (e) => {
    if (gallery.index < 0) return;
    if (e.key === 'ArrowLeft') { e.preventDefault(); showDrawing(gallery.index - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); showDrawing(gallery.index + 1); }
    else if (e.key === 'Escape') { e.preventDefault(); showGalleryGrid(); }
  });


  return { renderNotebook, renderGalleryButton, refreshFiles };
}
