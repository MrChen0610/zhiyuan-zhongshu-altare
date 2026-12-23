'use strict';

// 记忆画像：五类构成固化/回填、人格内核实测、记忆特质、认知流、检索内核契约与记忆搜索
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { Memory, MEMORY_KINDS, memoryKindOf } = require('../src/memory');
const { buildProfile, searchMemory, evalRetrieval } = require('../src/memory-profile');
const { compile: compileStarmap } = require('../src/starmap');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function sampleMemory() {
  const m = new Memory();
  m.plant('用户说周五去工地看钢筋保护层验收', ['钢筋', '验收'], { origin: 'user' });
  m.plant('我想到把验收分成三段来做更稳', ['验收'], { origin: 'self' });
  m.plant('以后报价先留变更余量', ['报价'], { origin: 'self', learned: { kind: 'lesson', confidence: 0.7 } });
  m.plant('网上看到规范要求混凝土保护层厚度', ['规范'], { origin: 'web' });
  m.putDown('记得回访张工', ['张工']);
  m.jot('明天要不要先算钢筋量', ['钢筋']);
  return m;
}

test('记忆构成五类：写入固化、旧库回填、练熟后改口径', () => {
  const m = sampleMemory();
  const kinds = Object.values(m.sources).map((s) => memoryKindOf(s)).sort();
  assert.deepEqual(kinds, ['doc', 'lesson', 'msg', 'preference']);
  const snap = m.snapshot();
  const byId = Object.fromEntries(snap.sources.map((s) => [s.id, s]));
  for (const s of snap.sources) {
    assert.ok(MEMORY_KINDS[s.mkind], 'snapshot 应带 mkind');
    assert.equal(s.mkindName, MEMORY_KINDS[s.mkind].name);
  }
  const msg = snap.sources.find((s) => s.mkind === 'msg');
  assert.ok(msg, '用户说的应归原话');
  assert.equal(m.sourceDetail(msg.id).mkindName, '原话');
  // 旧库没有 mkind：构造时 _migrate 回填
  const legacy = JSON.parse(JSON.stringify(m));
  for (const s of Object.values(legacy.sources)) delete s.mkind;
  const reloaded = new Memory(legacy);
  for (const s of Object.values(reloaded.sources)) assert.ok(MEMORY_KINDS[s.mkind], '旧库应回填 mkind');
  // 同一个 source 练成熟练技能后，口径从偏好改成教训
  const target = Object.values(m.sources).find((s) => s.fragments[0].origin === 'self' && !s.fragments[0].kind);
  target.fragments.forEach((f) => { f.skill = true; });
  assert.equal(memoryKindOf(target), 'lesson');
});

test('buildProfile：构成/人格内核/特质/认知流/检索内核字段齐全且为实测量', async () => {
  const m = sampleMemory();
  const embedder = { status: () => ({ ready: false, vectors: 0, broken: '未安装模型' }), near: async () => null };
  const p = await buildProfile(m, { embedder, model: 'Xenova/bge-small-zh-v1.5', now: Date.UTC(2026, 11, 21, 2, 0, 0) });
  assert.ok(p.composition.total >= 4);
  assert.equal(p.composition.list.length, 5);
  assert.equal(p.composition.list.reduce((a, x) => a + x.count, 0), p.composition.total);
  assert.ok(p.persona && Array.isArray(p.persona.metrics));
  assert.deepEqual(p.persona.metrics.map((x) => x.key), ['retrieval', 'expression', 'judgment', 'energy']);
  for (const x of p.persona.metrics) {
    assert.ok(x.value >= 0 && x.value <= 1);
    assert.ok(Number.isFinite(x.pct));
    assert.ok(x.detail && x.detail.length > 4);
  }
  const metric = Object.fromEntries(p.persona.metrics.map((x) => [x.key, x]));
  assert.match(metric.judgment.detail, /学成心得\/信念 1 条/);
  assert.match(metric.expression.detail, /原话占比/);
  assert.match(metric.retrieval.detail, /语义索引未就绪/);
  assert.match(metric.energy.detail, /身体精力/);
  assert.ok(Array.isArray(p.traits) && p.traits.some((t) => t.key === 'clarity') && p.traits.some((t) => t.key === 'span'));
  assert.ok(p.flow.some((f) => f.type === 'thought') && p.flow.some((f) => f.type === 'desk'));
  assert.equal(p.retrieval.ready, false);
  assert.ok(p.retrieval.vec && p.retrieval.vec.dream && p.retrieval.vec.cold, '检索内核需给 vec 契约');
  assert.ok('r5' in p.retrieval.eval && 'kw' in p.retrieval.eval && 'nl' in p.retrieval.eval && 'neg' in p.retrieval.eval);
  assert.equal(p.retrieval.eval.r5, null, '语义未就绪时 R@5 应为 null');
});

test('检索内核：语义就绪时按真实向量算 R@5，合约形状与渲染层一致', async () => {
  const m = sampleMemory();
  const active = Object.values(m.sources);
  const target = active[0];
  const embedder = {
    status: () => ({ ready: true, vectors: active.length, broken: null }),
    near: async () => new Map([[target.id, 0.9], [active[1].id, 0.7]]),
  };
  const ev = await evalRetrieval(m, embedder, active);
  assert.equal(ev.semantic_ready, true);
  assert.ok(typeof ev.r5 === 'number' && ev.r5 > 0);
  const p = await buildProfile(m, { embedder, model: 'bge' });
  assert.equal(p.retrieval.ready, true);
  assert.equal(p.retrieval.coverage, 1);
  assert.match(p.persona.metrics[0].detail, /语义索引覆盖/);
  // starmap 编译透传 retrieval 后同时保留 cold/dream 与 vec/eval
  const sm = compileStarmap(m, { retrieval: p.retrieval });
  assert.ok(sm.stats.retrieval.cold && sm.stats.retrieval.dream);
  assert.ok(sm.stats.retrieval.vec && sm.stats.retrieval.vec.cold);
  assert.equal(sm.stats.retrieval.eval.r5, ev.r5);
  assert.equal(sm.stats.retrieval.ready, true);
  // 星图节点用固化 mkind，学成心得不再落进偏好
  const learned = target && Object.keys(m.sources).length >= 4;
  assert.ok(learned);
  const nodeKinds = sm.nodes.map((n) => n.t);
  assert.ok(nodeKinds.includes('lesson') && nodeKinds.includes('msg'));
});

test('记忆搜索：字面+语义命中，返回五类标签与预览，peek 不产生回忆副作用', async () => {
  const m = sampleMemory();
  const acts = m.turn.acts;
  const r = await searchMemory(m, '钢筋', { limit: 10 });
  assert.equal(r.q, '钢筋');
  assert.ok(r.hits.length > 0);
  assert.ok(r.hits.some((h) => h.mkindName === '原话'));
  assert.ok(r.hits.every((h) => h.preview && h.id));
  assert.equal(m.turn.acts, acts, '控制台搜索不应计作回忆次数');
  assert.equal(m.turn.acts, 0);
  const sem = await searchMemory(m, '完全不同的说法', { embedder: { status: () => ({ ready: true, vectors: 4 }), near: async () => new Map([[m.sources.s2.id, 0.8]]) }, limit: 5 });
  assert.equal(sem.semantic, true);
  assert.ok(sem.hits.some((h) => h.id === 's2'));
  assert.equal((await searchMemory(m, '   ')).hits.length, 0);
});

test('突变测试：五类构成口径在快照与构建产物里一致', () => {
  const hub = read('frontend-src/hub.js');
  const css = read('frontend-src/style.css');
  const built = read('public/hub.js');
  for (const s of ['/api/memory/profile', '/api/memory/search', 'hubMemProfile', 'paintMemProfile', 'paintAdviceProfile', '记忆构成', '人格内核', '记忆特质', '认知流', '检索内核', 'hubMemQ', 'hub-mem-preview']) {
    assert.ok(hub.includes(s), `hub.js 缺少 ${s}`);
  }
  assert.ok(built.includes('/api/memory/profile') && built.includes('/api/memory/search'), '构建产物 public/hub.js 未同步');
  assert.ok(css.includes('.hub-prof-card') && css.includes('.hub-pk-grid') && css.includes('.hub-mix'), 'style.css 缺少画像样式');
  assert.ok(read('public/style.css').includes('.hub-prof-card'), '构建产物 style.css 未同步');
  assert.ok(read('server.js').includes("'GET /api/memory/profile'") && read('server.js').includes("'GET /api/memory/search'"));
  assert.ok(read('src/starmap.js').includes('vec: (retr && retr.vec)'), 'starmap 检索契约未对齐');
});
