'use strict';

// 知远中枢 · 记忆画像（记忆星图五个维度的数据内核，零依赖、只读）：
//   记忆构成（事实/教训/偏好/原话/知识库）· 人格内核（检索力/表达力/分辨力/能量）
//   记忆特质（清晰度/活跃度/固化/联结/脑区/跨度）· 认知流（念头/待办/记忆/笔记）
//   检索内核（本地向量索引状态 + 基于真实记忆的检索自评测）
// 所有数都从当前 Memory 与 embedder 现算，不编造；没有的指标给 null，界面显示 —。

const { MEMORY_KINDS, memoryKindOf, tokenize } = require('./memory');
const { REGIONS } = require('./regions');

const DAY = 86400000;
const KINDS = ['fact', 'lesson', 'preference', 'msg', 'doc'];
const round = (v, n = 2) => { const p = 10 ** n; return Math.round(v * p) / p; };
const pctText = (v) => `${Math.round((Number(v) || 0) * 100)}%`;
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

function activeSources(memory) {
  return Object.values((memory && memory.sources) || {})
    .filter((s) => s && Array.isArray(s.fragments) && s.fragments.length && !s.copyOf);
}
function fragmentText(s) {
  return (s.fragments || []).map((f) => f.text || '').join('\n');
}
function pad(n) { return String(n).padStart(2, '0'); }
function stamp(ts = Date.now()) {
  const d = new Date(ts);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
function dayKey(ts) {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}
function agoText(now, at) {
  const diff = Math.max(0, now - (Number(at) || now));
  if (diff < 60e3) return '刚刚';
  if (diff < 3600e3) return `${Math.round(diff / 60e3)} 分钟前`;
  if (diff < DAY) return `${Math.round(diff / 3600e3)} 小时前`;
  return `${Math.round(diff / DAY)} 天前`;
}

/** 一、记忆构成：按固化好的五类 mkind 统计有效神经元。 */
function composition(memory) {
  const counts = Object.fromEntries(KINDS.map((k) => [k, 0]));
  const active = activeSources(memory);
  for (const s of active) counts[memoryKindOf(s)] += 1;
  const total = active.length;
  const list = KINDS.map((key) => ({
    key,
    name: MEMORY_KINDS[key].name,
    count: counts[key],
    pct: total ? round(counts[key] / total * 100, 1) : 0,
    note: MEMORY_KINDS[key].note,
  }));
  return { total, list, counts };
}

/** 三、记忆特质：用 snapshot 里已有的真实量，不再重复画构成。 */
function traits(memory, snap, active, now) {
  const snapActive = (snap.sources || []).filter((s) => s && Number(s.fragments) > 0 && !s.copyOf);
  const n = snapActive.length || 1;
  const clarity = snapActive.reduce((a, s) => a + (Number(s.clarity) || 0), 0) / n;
  const vigor = snapActive.reduce((a, s) => a + (Number(s.vigor) || 0), 0) / n;
  const skills = snapActive.filter((s) => s.skill).length;
  const tunnels = snap.tunnels || [];
  const dormant = tunnels.filter((t) => t && t.dormant).length;
  const density = active.length ? tunnels.length / active.length : 0;
  const covered = new Set(snapActive.map((s) => s.region).filter(Boolean)).size;
  const regionTotal = Math.max(covered, Object.keys(REGIONS).length);
  let earliest = now;
  for (const s of active) for (const f of s.fragments) if (f && Number(f.at) && f.at < earliest) earliest = f.at;
  const spanDays = Math.max(1, Math.round((now - earliest) / DAY));
  return [
    { key: 'clarity', name: '清晰度', value: round(clarity), display: pctText(clarity), note: '平均清晰度：细节还清楚的比例，低于 50% 算模糊' },
    { key: 'vigor', name: '活跃度', value: round(vigor), display: pctText(vigor), note: '平均活跃度：最近被想起/用到的亮度，久不用会暗下去' },
    { key: 'skill', name: '固化技能', value: skills, display: `${skills} 条`, note: '练熟成肌肉记忆、几乎不忘的条目数' },
    { key: 'density', name: '联结密度', value: round(density), display: `${density.toFixed(1)} 条/神经元`, note: '平均每个神经元连着多少条隧道' },
    { key: 'dormant', name: '沉寂占比', value: round(tunnels.length ? dormant / tunnels.length : 0), display: pctText(tunnels.length ? dormant / tunnels.length : 0), note: `${dormant} / ${tunnels.length} 条隧道处于沉寂（还能再亮回来）` },
    { key: 'regions', name: '脑区覆盖', value: covered, display: `${covered} / ${regionTotal}`, note: '长出过内容的脑区数，空着的区说明那类话题经历得少' },
    { key: 'span', name: '记忆跨度', value: spanDays, display: `${spanDays} 天`, note: '最早一条记忆到现在的天数' },
  ];
}

/** 纯字面检索（自评测与语义未就绪时的兜底）：按词重合度排序。 */
function lexicalRank(memory, query, limit = 5) {
  const q = tokenize(query);
  if (!q.size) return [];
  const qs = [...q];
  const scored = [];
  for (const s of activeSources(memory)) {
    const toks = tokenize(fragmentText(s));
    let hit = 0;
    for (const t of qs) if (toks.has(t)) hit++;
    if (!hit) continue;
    scored.push({ id: s.id, score: hit / qs.length + Math.min(0.2, (Number(s.reads) || 0) * 0.002) });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.id);
}

const NEG_QUERIES = ['行星发动机冷却故障', '深海火山口热带雨林', 'zqxjv 99173 虚构条目'];

/** 检索自评测：从真实记忆抽样出问句，量字面与语义的 Top5 命中。 */
async function evalRetrieval(memory, embedder, active) {
  const pool = active
    .map((s) => ({ s, text: fragmentText(s).replace(/\s+/g, ' ').trim() }))
    .filter((x) => x.text.length >= 10)
    .sort((a, b) => String(a.s.id).localeCompare(String(b.s.id), 'en', { numeric: true }));
  const want = 6;
  const step = Math.max(1, Math.floor(pool.length / want));
  const samples = [];
  for (let i = 0; i < pool.length && samples.length < want; i += step) samples.push(pool[i]);
  const ready = !!(embedder && embedder.status && embedder.status().ready);
  let kw = 0, nl = 0, sem = 0, semN = 0;
  for (const { s, text } of samples) {
    const qKw = String(s.title || '').trim() || text.slice(0, 10);
    const qNl = text.slice(0, 28);
    if (lexicalRank(memory, qKw, 5).includes(s.id)) kw++;
    if (lexicalRank(memory, qNl, 5).includes(s.id)) nl++;
    if (ready) {
      let near = null;
      try { near = await embedder.near(memory, qNl); } catch { near = null; }
      if (near && near.size) {
        semN++;
        const top = [...near.keys()].slice(0, 5);
        if (top.includes(s.id)) sem++;
      }
    }
  }
  let negHit = 0;
  for (const q of NEG_QUERIES) if (lexicalRank(memory, q, 5).length) negHit++;
  const n = samples.length || 1;
  return {
    at: stamp(),
    samples: samples.length,
    kw: samples.length ? round(kw / n) : null,
    nl: samples.length ? round(nl / n) : null,
    r5: ready && semN ? round(sem / semN) : null,
    neg: round(negHit / NEG_QUERIES.length),
    semantic_ready: ready,
  };
}

/** 五、检索内核：向量索引真实状态 + 评测；vec 形状与星图渲染层契约一致。 */
function retrievalInfo(memory, embedder, ev, active, model) {
  const es = (embedder && typeof embedder.status === 'function' ? embedder.status() : null) || { ready: false, vectors: 0, broken: '未接入向量检索' };
  const vectors = Number(es.vectors) || 0;
  const coverage = active.length ? clamp01(vectors / active.length) : 0;
  const coldDocs = ((memory && memory.images) || []).filter((im) => im && im.description).length;
  const nowText = stamp();
  return {
    ready: !!es.ready,
    broken: es.broken || null,
    model: model || 'Xenova/bge-small-zh-v1.5',
    vectors,
    sources: active.length,
    coverage: round(coverage),
    coldDocs,
    cold: { docs: coldDocs, chunks: coldDocs, built_at: nowText },
    dream: { docs: active.length, chunks: active.length, built_at: nowText },
    vec: {
      cold: { docs: coldDocs, chunks: coldDocs, built_at: nowText },
      dream: { docs: active.length, chunks: active.length, built_at: nowText },
    },
    eval: ev,
  };
}

/** 二、人格内核：四个 0~1 的实测量（每项写明公式与原始量，不拿节点占比冒充）。 */
function persona(memory, snap, active, comp, retrieval, traitsList, now) {
  const total = active.length || 1;
  const clarity = Number((traitsList.find((t) => t.key === 'clarity') || {}).value) || 0;
  const ev = retrieval.eval || {};
  const msgCount = comp.counts.msg || 0;
  const learned = active.filter((s) => (s.fragments || []).some((f) => f && (f.kind === 'lesson' || f.kind === 'belief'))).length;
  const inhibited = Array.isArray(memory.inhibitions) ? memory.inhibitions : [];
  const correct = inhibited.filter((x) => x && (x.kind || 'correct') === 'correct').length;
  const snapActive = (snap.sources || []).filter((s) => s && Number(s.fragments) > 0 && !s.copyOf);
  const tones = snapActive.filter((s) => s.tone && s.tone.name).length;

  // 检索力：语义索引准备好了用「覆盖率+语义 R@5」，否则退回字面（关键词命中+清晰度）
  let retrievalVal, retrievalDetail;
  if (retrieval.ready && typeof ev.r5 === 'number') {
    retrievalVal = 0.5 * retrieval.coverage + 0.5 * ev.r5;
    retrievalDetail = `语义索引覆盖 ${pctText(retrieval.coverage)} × 0.5 + 语义召回 R@5 ${pctText(ev.r5)} × 0.5`;
  } else {
    const kw = typeof ev.kw === 'number' ? ev.kw : 0;
    retrievalVal = 0.6 * kw + 0.4 * clarity;
    retrievalDetail = retrieval.ready
      ? `语义评测暂无结果，退回字面：关键词命中 ${pctText(kw)} × 0.6 + 清晰度 ${pctText(clarity)} × 0.4`
      : `语义索引未就绪，按字面回忆：关键词命中 ${pctText(kw)} × 0.6 + 清晰度 ${pctText(clarity)} × 0.4`;
  }
  // 表达力：能被说出口的素材 = 原话占比 + 带情绪标记的记忆占比
  const msgShare = msgCount / total;
  const toneShare = tones / total;
  const expressionVal = 0.6 * msgShare + 0.4 * toneShare;
  // 分辨力：学成的教训层厚度 + 纠错抑制关系
  const learnedShare = learned / total;
  const correctShare = correct / Math.max(1, learned + correct);
  const judgmentVal = 0.7 * learnedShare + 0.3 * correctShare;
  // 能量：真实身体精力 + 今日记忆活跃度（相对近 7 天日均）
  const energy = clamp01(Number(snap.psyche && snap.psyche.body && snap.psyche.body.energy) || 0);
  const perDay = {};
  for (const s of active) {
    let latest = 0;
    for (const f of s.fragments) latest = Math.max(latest, Number(f.at) || 0);
    if (!latest) continue;
    const d = dayKey(latest);
    perDay[d] = (perDay[d] || 0) + 1;
  }
  const today = dayKey(now);
  const todayN = perDay[today] || 0;
  const dayVals = Object.values(perDay);
  const avg = dayVals.length ? dayVals.reduce((a, b) => a + b, 0) / dayVals.length : 0;
  const activeVal = avg > 0 ? clamp01(todayN / avg) : 0;
  const energyVal = 0.7 * energy + 0.3 * activeVal;

  return {
    score: Math.round((retrievalVal + expressionVal + judgmentVal + energyVal) / 4 * 100),
    metrics: [
      { key: 'retrieval', name: '检索力', value: round(retrievalVal), pct: Math.round(clamp01(retrievalVal) * 100), detail: retrievalDetail },
      { key: 'expression', name: '表达力', value: round(expressionVal), pct: Math.round(clamp01(expressionVal) * 100), detail: `原话占比 ${pctText(msgShare)} × 0.6 + 带情绪记忆占比 ${pctText(toneShare)} × 0.4` },
      { key: 'judgment', name: '分辨力', value: round(judgmentVal), pct: Math.round(clamp01(judgmentVal) * 100), detail: `学成心得/信念 ${learned} 条占 ${pctText(learnedShare)} × 0.7 + 纠错抑制 ${correct} 条占 ${pctText(correctShare)} × 0.3` },
      { key: 'energy', name: '能量', value: round(energyVal), pct: Math.round(clamp01(energyVal) * 100), detail: `身体精力 ${pctText(energy)} × 0.7 + 今日活跃 ${todayN} 条 / 日均 ${round(avg, 1)} 条（${pctText(activeVal)}）× 0.3` },
    ],
  };
}

/** 四、认知流：把正在想的念头、手边的待办、最近沉淀的记忆与笔记按时间汇成一条流。 */
function flow(memory, snap, now, limit = 14) {
  const out = [];
  for (const t of (memory.cache || [])) {
    if (!t || !t.text) continue;
    out.push({ type: 'thought', label: '念头', at: Number(t.at) || 0, text: String(t.text).slice(0, 120), meta: `活跃度 ${round(Number(t.activity) || 0)}${Number(t.hits) > 1 ? ` · 想过 ${Number(t.hits)} 次` : ''}` });
  }
  for (const d of (memory.desk || [])) {
    if (!d || !d.text) continue;
    out.push({ type: 'desk', label: '待办', at: Number(d.touched || d.at) || 0, text: String(d.text).slice(0, 120), meta: `${d.promised ? '答应过' : '放在手边'}${d.dueAt ? ` · 到期 ${dayKey(d.dueAt).slice(5)}` : ''}` });
  }
  for (const n of (memory.notebook || [])) {
    if (!n || !n.text) continue;
    out.push({ type: 'note', label: '笔记', at: Number(n.touched || n.at) || 0, text: `${n.title || '笔记'}：${String(n.text).replace(/\s+/g, ' ').slice(0, 70)}`, meta: `《${n.book || '簿'}》` });
  }
  for (const s of activeSources(memory)) {
    let latest = 0;
    for (const f of s.fragments) latest = Math.max(latest, Number(f.at) || 0);
    if (!latest) continue;
    const kind = memoryKindOf(s);
    out.push({ type: 'memory', label: MEMORY_KINDS[kind].name, at: latest, text: (`${s.title || ''}：${fragmentText(s).replace(/\s+/g, ' ').slice(0, 60)}`).slice(0, 120), meta: (REGIONS[s.region] && REGIONS[s.region].name) || s.region || '' });
  }
  out.sort((a, b) => b.at - a.at);
  return out.slice(0, limit).map((x) => ({ ...x, ago: agoText(now, x.at), day: dayKey(x.at) }));
}

/** 记忆管理搜索框：字面 + 隧道扩散 + 语义（如果检索内核可用），不产生副作用。 */
async function searchMemory(memory, query, { embedder = null, limit = 30 } = {}) {
  const q = String(query == null ? '' : query).trim().slice(0, 120);
  if (!q) return { q: '', hits: [], semantic: false, total: 0 };
  let meaning = null;
  let semantic = false;
  if (embedder && typeof embedder.near === 'function') {
    try {
      meaning = await embedder.near(memory, q);
      semantic = !!(meaning && meaning.size);
      if (!semantic) meaning = null;
    } catch { meaning = null; }
  }
  const max = Math.max(1, Math.min(60, Number(limit) || 30));
  let raw = [];
  try { raw = memory.search(q, max, { meaning, peek: true }) || []; } catch { raw = []; }
  // 字面兜底：memory.search 主要走分词与扩散，纯符号/长串可能漏，补一轮标题/正文包含匹配
  if (!raw.length) {
    const low = q.toLowerCase();
    for (const s of activeSources(memory)) {
      const body = `${s.title || ''}\n${fragmentText(s)}`.toLowerCase();
      if (body.includes(low)) raw.push({ id: s.id, title: s.title, sim: 1, activation: 0.5, rank: 0.5 });
      if (raw.length >= max) break;
    }
  }
  const hits = raw.map((h) => {
    const s = memory.sources[h.id];
    if (!s) return null;
    const kind = memoryKindOf(s);
    let preview = '';
    try { preview = (memory.recallHint(h.id, q) || {}).preview || ''; } catch { preview = ''; }
    return {
      id: h.id,
      title: s.title || '（无标题）',
      region: s.region || '',
      regionName: (REGIONS[s.region] && REGIONS[s.region].name) || s.region || '',
      mkind: kind,
      mkindName: MEMORY_KINDS[kind].name,
      skill: !!(s.fragments || []).length && (s.fragments || []).every((f) => f && f.skill),
      preview: preview || fragmentText(s).replace(/\s+/g, ' ').slice(0, 72),
      sim: typeof h.sim === 'number' ? round(h.sim) : null,
      activation: typeof h.activation === 'number' ? round(h.activation) : null,
      rank: typeof h.rank === 'number' ? round(h.rank) : null,
      recognized: !!h.recognized,
      when: h.when || null,
    };
  }).filter(Boolean);
  return { q, hits, semantic, total: hits.length };
}

async function buildProfile(memory, { embedder = null, model = '', now = Date.now() } = {}) {
  const snap = memory.snapshot();
  const active = activeSources(memory);
  const comp = composition(memory);
  const ev = await evalRetrieval(memory, embedder, active);
  const retrieval = retrievalInfo(memory, embedder, ev, active, model);
  const traitList = traits(memory, snap, active, now);
  return {
    at: now,
    generated_at: `${dayKey(now)} ${stamp(now)}`,
    sources: active.length,
    composition: comp,
    persona: persona(memory, snap, active, comp, retrieval, traitList, now),
    traits: traitList,
    flow: flow(memory, snap, now),
    retrieval,
    // 事实底账：一行一件事只追加，压不掉的那层；附冻结快照状态与门线口径
    ledger: memory.ledgerView ? {
      ...memory.ledgerView(8),
      rule: '事件账本：一行一件事，只追加不删；更正另起一行。冻结快照护前缀缓存，动态门线宁缺勿滥。',
    } : null,
    // 思维经验：草稿和终稿不一样才抽的一条，反复印证才当判断
    draftLearning: memory.draftLearning ? memory.draftLearning.stats() : null,
  };
}

module.exports = { buildProfile, searchMemory, composition, traits, persona, flow, evalRetrieval, lexicalRank };
