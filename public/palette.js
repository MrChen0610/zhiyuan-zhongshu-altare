// 全局搜索 / 命令面板（Ctrl+K）：一次查遍知远中枢里的内容——
// 记忆（字面 + 隧道 + 语义）、图书馆、资料库、交付文件、技能、自己总结的做法、定好的事。
// 数据来自 GET /api/search；输入即查，↑↓ 选择、Enter 打开、Esc 关闭；顶栏「搜索」按钮也能唤起。
// 记忆那条会带着检索内核的语义结果（后端 searchAll 调 memory-profile.searchMemory）。
const esc = (value) => String(value == null ? '' : value)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const GROUP_TAG = {
  memory: '记忆', notebook: '图书馆', library: '资料库', made: '交付', skills: '技能', methods: '做法', schedule: '日程',
};

export function setupPalette({ api, go, openMemory, ask }) {
  let el = null;
  let input = null;
  let body = null;
  let timer = 0;
  let seq = 0;
  let data = null;
  let items = [];
  let active = 0;
  let loading = false;
  let errored = '';

  function buildDom() {
    el = document.createElement('div');
    el.id = 'zyPalette';
    el.className = 'zy-pal';
    el.hidden = true;
    el.innerHTML = `
      <div class="zy-pal-box" role="dialog" aria-modal="true" aria-label="全局搜索">
        <div class="zy-pal-head">
          <svg class="ico sm" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.4"/><path d="M10.3 10.3L14 14"/></svg>
          <input id="zyPalQ" type="text" placeholder="全站搜索：记忆、图书馆、资料、文件、技能、做法、日程…" autocomplete="off" spellcheck="false" maxlength="80" aria-label="全局搜索关键词">
          <kbd>Esc</kbd>
        </div>
        <div class="zy-pal-body" id="zyPalBody"></div>
        <div class="zy-pal-foot"><span>↑↓ 选择 · Enter 打开 · Esc 关闭</span><span><kbd>Ctrl</kbd> <kbd>K</kbd> 随时唤起</span></div>
      </div>`;
    document.body.append(el);
    input = el.querySelector('#zyPalQ');
    body = el.querySelector('#zyPalBody');
    el.addEventListener('click', (e) => {
      if (e.target === el) { close(); return; }
      const row = e.target.closest ? e.target.closest('[data-pal-idx]') : null;
      if (row) { activate(Number(row.getAttribute('data-pal-idx'))); return; }
      const tip = e.target.closest ? e.target.closest('[data-pal-tip]') : null;
      if (tip) { input.value = tip.getAttribute('data-pal-tip') || ''; input.focus(); schedule(input.value); }
    });
    input.addEventListener('input', () => { active = 0; schedule(input.value); });
  }

  function isOpen() { return !!(el && !el.hidden); }
  function open() {
    if (!el) buildDom();
    el.hidden = false;
    document.body.classList.add('pal-open');
    requestAnimationFrame(() => { try { input.focus(); input.select(); } catch { /* 忽略 */ } });
    if (input.value.trim() && !data) schedule(input.value);
    else render();
  }
  function close() {
    if (!el || el.hidden) return;
    el.hidden = true;
    document.body.classList.remove('pal-open');
  }

  function schedule(raw) {
    clearTimeout(timer);
    const q = String(raw || '').trim();
    if (!q) { seq++; data = null; loading = false; errored = ''; items = []; active = 0; render(); return; }
    loading = true;
    errored = '';
    render();
    timer = setTimeout(async () => {
      const my = ++seq;
      let r = null;
      let err = '';
      try {
        r = await api(`/api/search?q=${encodeURIComponent(q.slice(0, 80))}&limit=6`);
      } catch (e) { err = (e && e.message) || '搜索失败'; }
      if (my !== seq) return;
      loading = false;
      errored = err;
      data = r || null;
      active = 0;
      render();
    }, 180);
  }

  function collect(d) {
    const list = [];
    if (!d) return list;
    if (typeof ask === 'function' && d.q) list.push({ kind: 'ask', q: d.q, title: `问知远中枢：${d.q}` });
    for (const g of d.groups || []) {
      for (const it of g.items || []) list.push({ kind: g.key, group: g.name || GROUP_TAG[g.key] || '', ...it });
    }
    return list;
  }

  function rowHtml(it, idx) {
    const on = idx === active ? ' on' : '';
    if (it.kind === 'ask') {
      return `<button type="button" class="zy-pal-item zy-pal-ask${on}" data-pal-idx="${idx}">
        <span class="zy-pal-kind">对话</span><b>${esc(it.title)}</b><small>把这句话发给知远中枢，由它查记忆、资料并回答</small><em>Enter ↵</em>
      </button>`;
    }
    const tag = GROUP_TAG[it.kind] || it.group || '';
    const sub = it.kind === 'memory' && it.preview ? it.preview : (it.sub || '');
    const right = it.kind === 'memory'
      ? (it.mkindName ? it.mkindName : '') + (typeof it.sim === 'number' ? ` · 字面 ${it.sim}` : '')
      : (it.kind === 'skills' ? (it.on ? '已开启' : '已关闭') : (it.mkindName || ''));
    return `<button type="button" class="zy-pal-item${on}" data-pal-idx="${idx}">
      <span class="zy-pal-kind">${esc(tag)}</span><b>${esc(it.title || '')}</b><small>${esc(sub)}</small><em>${esc(right || '')}</em>
    </button>`;
  }

  function render() {
    if (!body) return;
    const q = input ? input.value.trim() : '';
    if (!q) {
      items = [];
      body.innerHTML = `<div class="zy-pal-empty">
        <b>全局搜索 · 一处搜遍中枢</b>
        <span>输入关键词：记忆（带语义）、图书馆、资料库、交付文件、技能、做法、定好的事都会一起找</span>
        <div class="zy-pal-try">${['混凝土浇筑', '合同', '周报', '技能', '进度'].map((w) => `<button type="button" class="zy-pal-tipbtn" data-pal-tip="${esc(w)}">${esc(w)}</button>`).join('')}</div>
      </div>`;
      return;
    }
    if (loading && !data) {
      items = [];
      body.innerHTML = `<div class="zy-pal-empty"><b>正在找…</b><span>记忆走字面 + 隧道扩散 + 语义检索，其余按标题与正文匹配</span></div>`;
      return;
    }
    if (errored) {
      items = [];
      body.innerHTML = `<div class="zy-pal-empty"><b>搜索接口没响应</b><span>${esc(errored)}</span></div>`;
      return;
    }
    const d = data && data.q === q ? data : null;
    if (!d) { body.innerHTML = `<div class="zy-pal-empty"><b>正在找…</b><span>${esc(q)}</span></div>`; return; }
    items = collect(d);
    if (!items.length) {
      body.innerHTML = `<div class="zy-pal-empty"><b>没有找到「${esc(d.q)}」</b><span>换一个更短的词试试，或者直接在对话里问知远中枢</span></div>`;
      return;
    }
    let idx = 0;
    let html = '';
    if (d.q && typeof ask === 'function') { html += rowHtml(items[idx], idx); idx++; }
    for (const g of d.groups || []) {
      const count = Number((d.counts || {})[g.key]) || (g.items || []).length;
      const semantic = g.key === 'memory' && d.semantic ? ' · 语义参与' : '';
      html += `<div class="zy-pal-gh"><b>${esc(g.name || GROUP_TAG[g.key] || g.key)}</b><span>${count} 条${semantic}</span></div>`;
      for (const it of g.items || []) {
        html += rowHtml({ kind: g.key, group: g.name, ...it }, idx);
        idx++;
      }
    }
    body.innerHTML = html;
    const on = body.querySelector('.zy-pal-item.on');
    if (on && on.scrollIntoView) on.scrollIntoView({ block: 'nearest' });
  }

  function move(delta) {
    if (!items.length) return;
    active = (active + delta + items.length) % items.length;
    render();
  }

  function activate(i) {
    const it = items[i];
    if (!it) return;
    if (it.kind === 'ask') {
      if (typeof ask === 'function') { const q = it.q; close(); ask(q); }
      return;
    }
    close();
    if (it.kind === 'memory') {
      if (typeof openMemory === 'function' && it.id) openMemory(it.id);
      else if (typeof go === 'function') go('memory');
      return;
    }
    if (typeof go !== 'function') return;
    if (it.kind === 'notebook') go('notebook');
    else if (it.kind === 'skills' || it.kind === 'methods') go('learning');
    else go('files'); // 资料库 / 交付文件 / 定好的事都在 11 资料页
  }

  addEventListener('keydown', (e) => {
    const key = String(e.key || '').toLowerCase();
    if ((e.ctrlKey || e.metaKey) && !e.altKey && key === 'k') {
      // 输入法组字时不抢
      if (e.isComposing) return;
      e.preventDefault();
      if (isOpen()) close(); else open();
      return;
    }
    if (!isOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); move(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); }
    else if (e.key === 'Enter') { e.preventDefault(); activate(active); }
  });

  const btn = document.getElementById('globalSearchBtn');
  if (btn) btn.addEventListener('click', () => { if (isOpen()) close(); else open(); });

  return { open, close, isOpen };
}
