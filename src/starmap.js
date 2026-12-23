'use strict';

// 知远中枢记忆星图：把内核导出的完整记忆编译成 starmap.json v1 契约。
// 零依赖，只读输入、不写文件；渲染层只认 nodes / links / days / stats / fingerprint。
// 数据全部来自本机 store.sqlite（经 server.js 的 memory 快照），不依赖 AstrBot / 工作台。

const crypto = require('node:crypto');
const { memoryKindOf } = require('./memory');

const MAX_FULL = 1800;
const MAX_NODES = 700;
const MAX_LINKS = 1800;

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const num = (v, fb = 0) => (Number.isFinite(Number(v)) ? Number(v) : fb);
function round2(v) { return Math.round(v * 100) / 100; }

// 稀有词共现连边（memory-starmap 的第一类真实关系）：中文 2-gram + 英文/数字词。
// 停用词与口水词不参与，避免「所有点连成一团」。df 太高（口水）或太低（孤词）都跳过。
const STOP_TOKENS = new Set(('的 了 和 是 在 我 你 他 她 它 这 那 有 就 不 也 都 与 及 或 但 而 被 把 从 到 对 为 以 之 其 一个 一种 我们 你们 他们 自己 这个 那个 因为 所以 如果 可以 已经 还是 没有 这样 那样 什么 怎么 这些 那些 以及 进行 通过 表示 认为 使用 需要 http https com cn www').split(' '));
function tokenize(text) {
  const s = String(text == null ? '' : text).toLowerCase();
  const out = new Set();
  const parts = s.match(/[a-z0-9]{2,}|[\u4e00-\u9fa5]+/g) || [];
  for (const part of parts) {
    if (/^[a-z0-9]+$/.test(part)) {
      if (!STOP_TOKENS.has(part)) out.add(part);
      continue;
    }
    if (part.length === 1) continue;
    for (let i = 0; i < part.length - 1; i++) {
      const bg = part.slice(i, i + 2);
      if (!STOP_TOKENS.has(bg)) out.add(bg);
    }
  }
  return Array.from(out);
}

function clean(value, max = 180) {
  const s = String(value == null ? '' : value).replace(/\s+/g, ' ').trim();
  return s.length > max ? s.slice(0, max - 1) + '…' : s;
}

function dayOf(ts) {
  const d = new Date(num(ts, Date.now()));
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function fmtNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

// 来源 → 前端脑区类型（fact / lesson / preference / msg / doc）
function kindOf(origin) {
  const k = String(origin || '').toLowerCase();
  if (/^(talk|chat|user|heard)$/.test(k)) return 'msg';
  if (/^(self|thought|dream|reflect)$/.test(k)) return 'preference';
  if (/^(doc|file|read|library|book|import)$/.test(k)) return 'doc';
  if (/^(lesson|fix|error|correction)$/.test(k)) return 'lesson';
  return 'fact';
}

function collect(memory) {
  const nodes = [];
  const add = (row) => {
    const text = clean(row.text, 180);
    if (text.length < 3) return;
    nodes.push({
      key: row.key,
      day: dayOf(row.at),
      at: num(row.at, Date.now()),
      t: row.kind,
      text,
      full: clean(row.full || row.text, MAX_FULL).slice(0, MAX_FULL),
      ev: clean(row.ev || '', 120),
      w: round2(clamp(num(row.w, 0.6), 0.2, 1)),
      src: row.src,
      id: row.id || '',
    });
  };

  // L5 结论层：神经元（sources）。每个神经元取最常被回忆的片段作主文，其余并入全文。
  const sources = memory && memory.sources && typeof memory.sources === 'object' ? memory.sources : {};
  for (const [id, s] of Object.entries(sources)) {
    if (!s || typeof s !== 'object') continue;
    const frags = Array.isArray(s.fragments) ? s.fragments : [];
    if (!frags.length) continue;
    const top = frags.slice().sort((a, b) => num(b.recalls) - num(a.recalls))[0] || {};
    const at = num(top.at, num(s.excited, Date.now()));
    const body = clean(top.text || top.raw || s.title || '', 180);
    if (body.length < 3) continue;
    const full = frags.slice(0, 6).map((f) => clean(f.raw || f.text || '', 400)).filter(Boolean).join('\n\n');
    const kind = memoryKindOf(s);
    add({
      key: `src:${id}`, id, at, text: body, kind,
      w: 0.5 + Math.min(0.25, num(s.value, 0.5) * 0.2) + Math.min(0.2, num(s.reads) * 0.012) + Math.min(0.05, num(top.recalls) * 0.003),
      full: `${full || body}\n脑区：${clean(s.region, 40)} · 活跃度：${num(s.vigor, 1)} · 片段：${frags.length}`,
      ev: `回忆 ${Math.round(num(top.recalls))} 次 · 最近 ${dayOf(num(top.lastUsed, at))}`,
      src: 'dream',
    });
  }

  // 念头（cache）：当下正在想的事，归到偏好/教训层。
  (Array.isArray(memory.cache) ? memory.cache : []).forEach((c) => {
    if (!c || !c.text) return;
    add({
      key: `th:${c.id || c.tick || c.at}`, id: c.id || '', at: c.at,
      text: c.text, kind: kindOf(c.origin) === 'msg' ? 'preference' : kindOf(c.origin),
      w: 0.6 + Math.min(0.25, num(c.activity) * 0.06) + Math.min(0.1, num(c.hits) * 0.02),
      full: `${c.text}\n关键词：${(Array.isArray(c.keywords) ? c.keywords : []).join('、') || '无'} · 第 ${num(c.tick)} 轮`,
      ev: '', src: 'dream',
    });
  });

  // 笔记本：明确记下来的结论与核对。
  (Array.isArray(memory.notebook) ? memory.notebook : []).forEach((n) => {
    if (!n || !n.text) return;
    add({
      key: `nb:${n.id}`, id: n.id || '', at: n.touched || n.at,
      text: `${n.title || '笔记'}：${clean(n.text, 150)}`, kind: 'doc', w: 0.78,
      full: `${n.title || '笔记'}\n\n${n.text || ''}`, ev: `簿：${clean(n.book, 40)}`, src: 'daybook',
    });
  });

  // 待办桌：未完的事，属于教训/提醒。
  (Array.isArray(memory.desk) ? memory.desk : []).forEach((d) => {
    if (!d || !d.text) return;
    add({
      key: `dk:${d.id}`, id: d.id || '', at: d.touched || d.at,
      text: d.text, kind: 'lesson', w: 0.72 + (d.promised ? 0.08 : 0),
      full: `${d.text}\n关键词：${(Array.isArray(d.keywords) ? d.keywords : []).join('、') || '无'}${d.promised ? '\n已向对方承诺跟进' : ''}`,
      ev: '', src: 'daybook',
    });
  });

  // 人格在意的事：偏好层节点。
  const psyche = memory && memory.psyche && typeof memory.psyche === 'object' ? memory.psyche : {};
  (Array.isArray(psyche.cares) ? psyche.cares : []).slice(0, 60).forEach((c, i) => {
    if (!c || !c.text) return;
    add({
      key: `care:${i}:${clean(c.text, 18)}`, at: c.at,
      text: c.text, kind: 'preference', w: 0.55 + Math.min(0.35, num(c.w) * 0.3),
      full: `${c.text}\n权重：${num(c.w)} · 价值：${num(c.v)} · 出现 ${num(c.n)} 次`, ev: '', src: 'daybook',
    });
  });
  (Array.isArray(psyche.wants) ? psyche.wants : []).slice(0, 30).forEach((w, i) => {
    const text = typeof w === 'string' ? w : w && w.text;
    if (!text) return;
    add({ key: `want:${i}:${clean(text, 18)}`, at: (w && w.at) || Date.now(), text, kind: 'preference', w: 0.6, src: 'daybook' });
  });

  // 图片描述：证据链（cold 层），只有真正生成过描述的才进图。
  (Array.isArray(memory.images) ? memory.images : []).forEach((im) => {
    if (!im || !im.description) return;
    add({
      key: `img:${im.id}`, at: im.at, text: `图片：${clean(im.description, 170)}`,
      kind: 'doc', w: 0.55, full: `图片（${clean(im.ext, 8)}）：\n${im.description}`,
      ev: `由${clean(im.by, 20) === 'user' ? '对方' : '知远中枢'}提供`, src: 'cold',
    });
  });

  // 证据原话：从高频回忆的神经元里取一部分原文，作为 cold 层命中目标。
  const raws = [];
  for (const [id, s] of Object.entries(sources)) {
    for (const f of (Array.isArray(s && s.fragments) ? s.fragments : [])) {
      if (f.raw && clean(f.raw, 160).length >= 8) raws.push({ id, f });
    }
  }
  raws.sort((a, b) => num(b.f.recalls) - num(a.f.recalls));
  raws.slice(0, 40).forEach(({ id, f }) => {
    add({
      key: `raw:${id}:${num(f.tick)}`, at: f.at,
      text: `原话：${clean(f.raw, 170)}`, kind: 'msg', w: 0.5,
      full: f.raw, ev: `神经元 ${id} · 第 ${num(f.tick)} 轮`, src: 'cold',
    });
  });

  if (nodes.length > MAX_NODES) {
    // 结论层优先，其余按时间倒序取新。
    const head = nodes.filter((n) => n.src === 'dream').slice(0, MAX_NODES);
    const rest = nodes.filter((n) => n.src !== 'dream')
      .sort((a, b) => b.at - a.at).slice(0, MAX_NODES - head.length);
    return head.concat(rest);
  }
  return nodes;
}

function buildLinks(memory, nodes) {
  const index = new Map();
  nodes.forEach((n, i) => { if (n.id) index.set(n.id, i); });
  const seen = new Map();
  const put = (a, b, w) => {
    if (a == null || b == null || a === b || a < 0 || b < 0) return;
    const x = Math.min(a, b), y = Math.max(a, b), key = `${x}:${y}`;
    const weight = round2(clamp(w, 0.2, 1));
    if (!seen.has(key) || seen.get(key) < weight) seen.set(key, weight);
  };

  // 突触：内核里真实存在的隧道（长度/宽度/使用次数）。
  (Array.isArray(memory.tunnels) ? memory.tunnels : []).forEach((t) => {
    put(index.get(t.a), index.get(t.b), 0.28 + num(t.width) * 0.12 + Math.min(0.35, num(t.uses) * 0.04));
  });
  // 共现：片段的 ctx（当时一起被想起的神经元）。
  for (const s of Object.values(memory.sources || {})) {
    const si = index.get(s && s.id);
    if (si == null) continue;
    for (const f of (Array.isArray(s.fragments) ? s.fragments : [])) {
      for (const id of (Array.isArray(f.ctx) ? f.ctx : [])) put(si, index.get(id), 0.32);
    }
  }
  // 待办 → 关联神经元。
  (Array.isArray(memory.desk) ? memory.desk : []).forEach((d) => {
    const di = index.get(d && d.id);
    if (di == null) return;
    for (const id of (Array.isArray(d.near) ? d.near : [])) put(di, index.get(id), 0.48);
  });

  // 稀有词共现（memory-starmap 第一类真实关系）：df 在 [2, n*12%] 之间的词才连边，
  // 权重随稀有度上升；单个热点词最多连 10 个点，防止口水词把整图糊成一团。
  const toks = nodes.map((n) => tokenize(n.text));
  const df = new Map();
  toks.forEach((ts) => ts.forEach((t) => df.set(t, (df.get(t) || 0) + 1)));
  const byTerm = new Map();
  toks.forEach((ts, i) => ts.forEach((t) => {
    if (!byTerm.has(t)) byTerm.set(t, []);
    byTerm.get(t).push(i);
  }));
  const dfMax = Math.max(2, Math.floor(nodes.length * 0.12));
  for (const [term, arr] of byTerm) {
    const d = df.get(term) || 0;
    if (d < 2 || d > dfMax || arr.length < 2 || arr.length > 10) continue;
    const w = round2(clamp(0.22 + 0.30 * (1 - d / dfMax), 0.2, 0.52));
    for (let x = 0; x < arr.length; x++) {
      for (let y = x + 1; y < arr.length; y++) put(arr[x], arr[y], w);
    }
  }

  const links = Array.from(seen, ([key, w]) => {
    const [a, b] = key.split(':').map(Number);
    return [a, b, w];
  }).sort((x, y) => y[2] - x[2]);
  return links.slice(0, MAX_LINKS);
}

// 螺旋播种 / 旧坐标温启动 + 轻量力导向（与渲染层坐标尺度一致，范围约 ±150）
// prevMap: key -> [x,y,z]，来自上一版编译结果；命中率高就少跑几轮（cache/warm 分档），
// 让「同一条记忆」重建后仍在原位，避免每次刷新节点全乱跳。
function layout(nodes, links, iters = 36, prevMap = null) {
  const n = nodes.length;
  if (!n) return { hits: 0, by: 'empty' };
  const days = {};
  const dl = [];
  nodes.forEach((nd) => { if (!days[nd.day]) { days[nd.day] = 1; dl.push(nd.day); } });
  dl.sort();
  const span = Math.max(dl.length - 1, 1);
  const idx = {};
  dl.forEach((d, i) => { idx[d] = i; });
  const golden = Math.PI * (1 + Math.sqrt(5));
  let hits = 0;
  const pos = nodes.map((nd, i) => {
    const old = prevMap && prevMap[nd.key];
    if (Array.isArray(old) && old.length === 3 && old.every((v) => Number.isFinite(v))) {
      hits++;
      return [old[0], old[1], old[2]];
    }
    const k = (idx[nd.day] || 0) / span, ring = 45 + 100 * k;
    const phi = Math.acos(clamp(1 - 2 * ((i + 0.5) / n), -1, 1)), th = golden * i;
    return [ring * Math.sin(phi) * Math.cos(th), ring * Math.cos(phi) * 0.55, ring * Math.sin(phi) * Math.sin(th)];
  });
  const coverage = n ? hits / n : 0;
  const by = coverage >= 1 ? 'cache' : coverage >= 0.3 ? 'warm' : 'local';
  // cache 档：节点集合完全没变（覆盖率 100%），直接沿用旧坐标，O(1)，一点都不动。
  if (by === 'cache') {
    nodes.forEach((nd) => { nd.p = prevMap[nd.key].slice(); });
    return { hits, by };
  }
  if (by === 'warm') iters = Math.max(12, Math.round(iters * 0.45));
  for (let it = 0; it < iters; it++) {
    const cool = 1 - it / iters;
    const disp = pos.map(() => [0, 0, 0]);
    for (let i = 0; i < n; i++) {
      const pi = pos[i];
      for (let j = 0; j < n; j++) {
        if (i === j) continue;
        const pj = pos[j];
        const dx = pi[0] - pj[0], dy = pi[1] - pj[1], dz = pi[2] - pj[2];
        const d2 = dx * dx + dy * dy + dz * dz + 1e-3;
        if (d2 > 14400) continue;
        const f = 900 / d2 / Math.sqrt(d2);
        disp[i][0] += dx * f; disp[i][1] += dy * f; disp[i][2] += dz * f;
      }
    }
    for (const [a, b, w] of links) {
      const pa = pos[a], pb = pos[b];
      if (!pa || !pb) continue;
      const vx = pa[0] - pb[0], vy = pa[1] - pb[1], vz = pa[2] - pb[2];
      const dist = Math.sqrt(vx * vx + vy * vy + vz * vz) + 1e-6;
      const force = (dist - 34) * (0.02 + 0.05 * w) / dist;
      disp[a][0] -= vx * force; disp[a][1] -= vy * force; disp[a][2] -= vz * force;
      disp[b][0] += vx * force; disp[b][1] += vy * force; disp[b][2] += vz * force;
    }
    for (let i = 0; i < n; i++) {
      disp[i][0] -= pos[i][0] * 0.006;
      disp[i][1] -= pos[i][1] * 0.026;
      disp[i][2] -= pos[i][2] * 0.006;
      for (let q = 0; q < 3; q++) pos[i][q] += clamp(disp[i][q], -18, 18) * cool;
    }
  }
  const mean = [0, 0, 0];
  pos.forEach((p) => { mean[0] += p[0]; mean[1] += p[1]; mean[2] += p[2]; });
  mean.forEach((_, i) => { mean[i] /= n; });
  let scale = 0;
  pos.forEach((p) => { for (let i = 0; i < 3; i++) scale = Math.max(scale, Math.abs(p[i] - mean[i])); });
  nodes.forEach((nd, i) => {
    nd.p = scale > 0
      ? [0, 1, 2].map((q) => round2((pos[i][q] - mean[q]) / scale * 150))
      : [0, 0, 0];
  });
  return { hits, by };
}

function sha1(text) { return crypto.createHash('sha1').update(text).digest('hex'); }

function compile(memory, opts = {}) {
  const t0 = Date.now();
  const nodes = collect(memory || {});
  const links = buildLinks(memory || {}, nodes);
  const lay = layout(nodes, links, 36, opts.prevMap || null);
  const fingerprint = sha1(nodes.map((n) => n.key).sort().join('|')).slice(0, 16);

  const daysMap = {};
  nodes.forEach((n) => { (daysMap[n.day] = daysMap[n.day] || []).push(n); });
  const days = Object.keys(daysMap).sort().map((d) => {
    const arr = daysMap[d];
    const sum = [0, 0, 0];
    arr.forEach((n) => { for (let i = 0; i < 3; i++) sum[i] += n.p[i]; });
    return { day: d, p: sum.map((v) => round2(v / arr.length)), n: arr.length };
  });

  const bySrc = { dream: 0, cold: 0, daybook: 0 };
  nodes.forEach((n) => { bySrc[n.src] = (bySrc[n.src] || 0) + 1; });
  const deg = new Uint16Array(nodes.length);
  links.forEach(([a, b]) => { deg[a]++; deg[b]++; });
  let isolated = 0;
  for (let i = 0; i < nodes.length; i++) if (!deg[i]) isolated++;
  const isoRate = nodes.length ? Math.round(isolated / nodes.length * 100) : 0;
  const dayDensity = days.length ? round2(nodes.length / days.length) : 0;

  // 语料体检（memory-starmap README 用途一）：孤点率、日节点密度、连边质量评级。
  // 孤点 > 25% 视为连边质量差，给中枢页一句可读结论，便于发现分词/阈值问题。
  const quality = isoRate > 30 ? 'poor' : isoRate > 18 ? 'fair' : 'good';
  const verdict = {
    good: '连边质量良好：绝大多数记忆都能顺着关系找到邻居，适合逐日回放与主题追溯。',
    fair: '连边质量一般：约两成记忆成了孤点，可试着补充关键词或关联后再重建。',
    poor: '连边质量偏差：孤点过多，多半是文本过短或阈值太严，星图拓扑不易解读。',
  }[quality];
  const diagnostics = {
    isolatedRate: isoRate,
    isolatedCount: isolated,
    dayDensity,
    linkDensity: nodes.length ? round2(links.length / nodes.length) : 0,
    quality, verdict,
    layout: lay.by, reused: lay.hits,
  };

  const coldObj = { docs: bySrc.cold, chunks: bySrc.cold, built_at: fmtNow().slice(5, 16) };
  const dreamObj = { docs: bySrc.dream, chunks: bySrc.dream, built_at: fmtNow().slice(5, 16) };
  const retr = opts.retrieval && typeof opts.retrieval === 'object' ? opts.retrieval : null;
  const ev = (retr && retr.eval) || { at: '', r5: null, kw: null, nl: null, neg: null };
  const stats = {
    dream: bySrc.dream, cold: bySrc.cold, daybook: bySrc.daybook,
    nodes: nodes.length, links: links.length, days: days.length, demo: false,
    isolated: isoRate,
    diagnostics,
    // 检索内核：同时保留旧 cold/dream 与渲染层要的 vec/eval；有真实画像时带向量索引状态
    retrieval: {
      cold: coldObj,
      dream: dreamObj,
      vec: (retr && retr.vec) || { cold: coldObj, dream: dreamObj },
      eval: ev,
      ...(retr ? {
        ready: !!retr.ready, broken: retr.broken || null, vectors: Number(retr.vectors) || 0,
        sources: Number(retr.sources) || 0, coverage: Number(retr.coverage) || 0, model: retr.model || '',
      } : {}),
    },
  };

  return {
    schema: 1,
    generated_at: fmtNow(),
    build_seconds: Math.round((Date.now() - t0) / 100) / 10,
    layout_by: lay.by === 'cache' || lay.by === 'warm' ? `zhiyuan-hub-${lay.by}` : 'zhiyuan-hub-node',
    fingerprint,
    source: 'zhiyuan-hub',
    demo: false,
    nodes: nodes.map((n, i) => ({
      i, t: n.t, day: n.day, text: n.text, full: n.full, ev: n.ev,
      w: n.w, p: n.p, key: n.key, src: n.src,
    })),
    links,
    days,
    stats,
  };
}

module.exports = { compile, dayOf, kindOf };
