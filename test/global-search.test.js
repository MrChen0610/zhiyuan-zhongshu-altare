'use strict';

// 全局搜索（/api/search + Ctrl+K 命令面板）：聚合排序、分组、前后端契约与构建产物
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { searchAll } = require('../src/global-search');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

function sampleCtx(overrides = {}) {
  return {
    memory: { tag: 'mem' },
    embedder: { tag: 'emb' },
    searchMemory: async (memory, q) => ({
      q,
      semantic: /咖啡/.test(q),
      total: 2,
      hits: [
        { id: 's1', title: '喜欢喝手冲咖啡', preview: '…喜欢喝手冲咖啡…', mkind: 'preference', mkindName: '偏好', sim: 0.8 },
        { id: 's2', title: '周末去咖啡店', preview: '…咖啡店…', mkind: 'preference', mkindName: '偏好', sim: 0.5 },
      ],
    }),
    notebook: [{ id: 'n1', book: '口径核对簿', title: '咖啡采购口径', subtitle: '核对三处', text: '咖啡豆采购与合同口径', at: 10 }],
    library: [{ id: 'f1', name: '咖啡设备清单.txt', kind: 'txt', chars: 20, at: 10 }],
    made: [{ id: 'out-1', name: '咖啡店调研.docx', kind: 'Word 文档', about: '咖啡店调研', at: 10 }],
    skills: [
      { id: 'web', name: '上网查', desc: '搜索、读网页', on: true },
      { id: 'code', name: '跑代码', desc: '在沙盒里算东西', on: true },
    ],
    methods: [{ name: '先查资料再下结论', when: '资料类任务', steps: '先搜再写，最后核对来源' }],
    schedule: [{ id: 's1', what: '提醒咖啡豆到货验收', when: '明天 09:00', at: 10, task: false }],
    ...overrides,
  };
}

test('全局搜索：一次聚合七类来源，空组不返回，计数与语义标记一致', async () => {
  const r = await searchAll(sampleCtx(), '咖啡', { limit: 6 });
  assert.equal(r.q, '咖啡');
  assert.equal(r.semantic, true);
  const keys = r.groups.map((g) => g.key);
  assert.deepEqual(keys, ['memory', 'notebook', 'library', 'made', 'schedule']);
  assert.equal(r.groups.find((g) => g.key === 'memory').items.length, 2);
  assert.equal(r.groups.find((g) => g.key === 'memory').items[0].id, 's1');
  assert.equal(r.counts.memory, 2);
  assert.equal(r.counts.notebook, 1);
  assert.equal(r.total, 2 + 1 + 1 + 1 + 1);
  assert.ok(r.groups.find((g) => g.key === 'notebook').items[0].sub.includes('《口径核对簿》'));
  assert.ok(r.groups.find((g) => g.key === 'schedule').items[0].sub.includes('明天 09:00'));
});

test('全局搜索：技能/做法可命中；大小写不敏感；limit 限制每组条数', async () => {
  const sk = await searchAll(sampleCtx(), '跑代码', { limit: 6 });
  assert.ok(sk.groups.some((g) => g.key === 'skills'));
  assert.equal(sk.groups.find((g) => g.key === 'skills').items[0].on, true);

  const me = await searchAll(sampleCtx(), '资料', { limit: 6 });
  assert.ok(me.groups.some((g) => g.key === 'methods'));

  const up = await searchAll(sampleCtx({ notebook: [{ id: 'n2', book: '台账', title: 'Alpha 报告', text: 'alpha 正文', at: 1 }] }), 'alpha', { limit: 6 });
  assert.ok(up.groups.some((g) => g.key === 'notebook'));

  const lim = await searchAll(sampleCtx(), '咖啡', { limit: 1 });
  for (const g of lim.groups) assert.equal(g.items.length, 1, `${g.key} 应受 limit 限制`);
  assert.equal(lim.total, lim.groups.length);
});

test('全局搜索：空查询、记忆出错时也不拖垮其它组', async () => {
  const empty = await searchAll(sampleCtx(), '   ');
  assert.equal(empty.total, 0);
  assert.deepEqual(empty.groups, []);
  const broken = await searchAll(sampleCtx({ searchMemory: async () => { throw new Error('boom'); } }), '咖啡', { limit: 6 });
  assert.equal(broken.semantic, false);
  assert.ok(!broken.groups.some((g) => g.key === 'memory'));
  assert.ok(broken.groups.some((g) => g.key === 'library'), '记忆出错时其它来源仍可用');
});

test('接线与构建产物：/api/search 路由、命令面板、顶栏按钮、样式', () => {
  const server = read('server.js');
  assert.ok(server.includes("require('./src/global-search')"));
  assert.ok(server.includes("'GET /api/search'"));
  assert.ok(server.includes('notebook: memory.bookPieces()'));
  assert.ok(server.includes('schedule: scheduler.list()'));
  const pal = read('frontend-src/palette.js');
  for (const s of ['/api/search?q=', 'ArrowDown', 'ArrowUp', 'Escape', 'data-pal-idx', 'openMemory', 'globalSearchBtn', 'Ctrl']) {
    assert.ok(pal.includes(s), `palette.js 缺少 ${s}`);
  }
  assert.ok(read('frontend-src/index.html').includes('id="globalSearchBtn"'));
  const brain = read('frontend-src/brain.js');
  assert.ok(brain.includes("from '/palette.js'"));
  assert.ok(brain.includes('setupPalette({ api, go: hubGo, openMemory, ask: askHub })'));
  const css = read('frontend-src/style.css');
  assert.ok(css.includes('.zy-pal') && css.includes('.zy-pal-item') && css.includes('.top-search'));
  const manifest = JSON.parse(read('public/asset-build.json'));
  assert.ok(manifest.paths.includes('/palette.js'), '资源清单缺 /palette.js');
  assert.ok(read('public/palette.js').includes('/api/search?q='), '构建产物 public/palette.js 未同步');
});
