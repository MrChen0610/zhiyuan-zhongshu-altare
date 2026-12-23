// 全局搜索：跨「记忆 / 图书馆 / 资料库 / 交付文件 / 技能 / 做法 / 定好的事」做一次聚合查找（只读）。
// 记忆那一组复用 memory-profile 的 searchMemory（字面 + 隧道 + 语义），其余按标题/正文包含匹配，按命中位置排序。
// 这里只管汇总与排序，展示在 frontend-src/palette.js（Ctrl+K）。
'use strict';

const clip = (s, n = 90) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, n);

/**
 * @param {object} ctx
 *   memory, embedder, searchMemory(memory, q, {embedder, limit})
 *   notebook: bookPieces() 列表；library / made / skills / methods / schedule 各自 list() 列表
 * @param {string} query
 * @param {{limit?: number, now?: number}} [opts]
 */
async function searchAll(ctx, query, { limit = 6, now = Date.now() } = {}) {
  const q = String(query == null ? '' : query).trim().slice(0, 80);
  const max = Math.max(1, Math.min(20, Number(limit) || 6));
  const empty = { q, at: now, total: 0, semantic: false, counts: {}, groups: [] };
  if (!q) return empty;
  const c = ctx || {};
  const terms = q.toLowerCase().split(/\s+/).filter(Boolean);
  const lowQ = q.toLowerCase();

  /** 命中的话返回排序权重（越小越靠前），不命中返回 -1 */
  const rank = (hay, primary) => {
    const text = String(hay || '').toLowerCase();
    if (!terms.length || !terms.every((t) => text.includes(t))) return -1;
    const head = String(primary || '').toLowerCase();
    if (head === lowQ) return 0;
    if (head.startsWith(lowQ)) return 1;
    if (head.includes(lowQ)) return 2;
    return 3 + Math.max(0, text.indexOf(terms[0])) / 1000;
  };
  /** 从 list 里挑出命中项并排序，取前 max 条 */
  const pick = (list, hayOf, primaryOf, build) => {
    const out = [];
    for (const raw of list || []) {
      if (!raw) continue;
      const r = rank(hayOf(raw), primaryOf(raw));
      if (r < 0) continue;
      out.push({ r, item: build(raw) });
    }
    out.sort((a, b) => a.r - b.r);
    return out.slice(0, max).map((x) => x.item);
  };

  // 1) 记忆：字面 + 隧道扩散 + 语义（检索内核就绪时）
  let hits = [];
  let memTotal = 0;
  let semantic = false;
  if (c.memory && typeof c.searchMemory === 'function') {
    try {
      const r = await c.searchMemory(c.memory, q, { embedder: c.embedder || null, limit: max });
      hits = (r && r.hits ? r.hits : []).slice(0, max).map((h) => ({
        id: h.id,
        title: h.title || '（无标题）',
        preview: clip(h.preview || '', 96),
        mkind: h.mkind || 'fact',
        mkindName: h.mkindName || '',
        sim: typeof h.sim === 'number' ? h.sim : null,
      }));
      memTotal = Math.max(Number(r && r.total) || 0, hits.length);
      semantic = !!(r && r.semantic);
    } catch { hits = []; memTotal = 0; }
  }

  // 2) 图书馆（它自己写的篇目）
  const notebook = pick(
    c.notebook,
    (p) => `${p.title || ''}\n${p.subtitle || ''}\n${p.book || ''}\n${p.text || ''}`,
    (p) => p.title || '',
    (p) => ({
      id: p.id,
      title: p.title || '（无标题）',
      sub: `《${p.book || '未分册'}》${p.subtitle ? ` · ${p.subtitle}` : ''} · ${String(p.text || '').length} 字`,
      at: Number(p.at) || 0,
    }),
  );

  // 3) 资料库（用户发来的文件）
  const library = pick(
    c.library,
    (f) => f.name || '',
    (f) => f.name || '',
    (f) => ({ id: f.id, title: f.name || '（未命名）', sub: `${f.kind || '文件'} · ${Number(f.chars) || 0} 字`, at: Number(f.at) || 0 }),
  );

  // 4) 交付文件（它做出来的 Word / Excel / PPT / PDF 等）
  const made = pick(
    c.made,
    (f) => `${f.name || ''} ${f.about || ''}`,
    (f) => f.name || '',
    (f) => ({ id: f.id, title: f.name || '（未命名）', sub: `${f.kind || f.ext || '文件'}${f.about ? ` · ${clip(f.about, 40)}` : ''}`, at: Number(f.at) || 0 }),
  );

  // 5) 技能
  const skills = pick(
    c.skills,
    (s) => `${s.name || ''} ${s.id || ''} ${s.desc || ''}`,
    (s) => s.name || s.id || '',
    (s) => ({ id: s.id, title: s.name || s.id || '技能', sub: clip(s.desc || '', 70), on: !!s.on }),
  );

  // 6) 自己总结的做法
  const methods = pick(
    c.methods,
    (m) => `${m.name || ''} ${m.when || ''} ${m.steps || ''}`,
    (m) => m.name || '',
    (m) => ({ title: m.name || '未命名方法', sub: clip(`${m.when || ''}${m.when && m.steps ? ' · ' : ''}${m.steps || ''}`, 80) }),
  );

  // 7) 定好的事
  const schedule = pick(
    c.schedule,
    (s) => s.what || '',
    (s) => s.what || '',
    (s) => ({ id: s.id, title: s.what || '提醒', sub: `${s.when || ''}${s.repeat ? ` · ${s.repeat}` : ''}${s.task ? ' · 要做' : ''}`, at: Number(s.at) || 0 }),
  );

  const groups = [];
  const counts = {};
  const push = (key, name, items, count) => {
    counts[key] = count == null ? items.length : count;
    if (items.length) groups.push({ key, name, items });
  };
  push('memory', '记忆', hits, memTotal);
  push('notebook', '图书馆', notebook);
  push('library', '资料库', library);
  push('made', '交付文件', made);
  push('skills', '技能', skills);
  push('methods', '做法', methods);
  push('schedule', '定好的事', schedule);
  const total = groups.reduce((n, g) => n + g.items.length, 0);
  return { q, at: now, total, semantic, counts, groups };
}

module.exports = { searchAll, clip };
