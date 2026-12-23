'use strict';

// 智能中枢 HUB：服务端汇总口径（/api/hub）与「按你的意思忘掉一条记忆」
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHub, costOf, labelOfPurpose, PRICE_TABLE } = require('../src/hub');
const { Memory } = require('../src/memory');

const DAY = 86400000;
const pad = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => {
  const d = new Date(Number(ms) || 0);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const noon = (offsetDays) => {
  const d = new Date();
  d.setHours(12, 0, 0, 0);
  return d.getTime() - offsetDays * DAY;
};

function fakeMemory() {
  return {
    snapshot: () => ({
      sources: [
        { id: 's1', title: '滨江路项目', region: 'work', kind: 'lesson', chars: 120, clarity: 0.8, reads: 5, tone: { name: '平稳' } },
        { id: 's2', title: '安全交底', region: 'work', kind: 'belief', chars: 80, clarity: 0.4, reads: 2 },
        { id: 's3', title: '用户偏好', region: 'self', kind: 'self', chars: 50, clarity: 0.9, reads: 9, skill: true },
      ],
      tunnels: [[ 's1', 's2', 1, 2, 0, 1, 3 ], [ 's1', 's3', 1, 1, 0, 0, 1 ]],
      regions: { work: { name: '工作', order: 1 }, self: { name: '自我', order: 2 }, empty: { name: '空白', order: 3 } },
      learned: { lesson: 2, belief: 1, gap: 0, self: 3 },
      forgotten: 4,
      sleeping: false,
      lastChatAgo: '3 分钟前',
      psyche: { mood: 0.2, moodText: '平静', emotions: [], wants: [], cares: [], self: [{ text: '我是知远中枢', confidence: 0.7 }] },
      clock: { hour: 10 },
      notebook: [{ id: 'n1' }],
      desk: [],
    }),
  };
}

function makeHub(overrides = {}) {
  const usage = [
    { at: noon(0), purpose: 'chat', model: 'deepseek-chat', input: 1000, cached: 200, output: 500 },
    { at: noon(1), purpose: 'sleep', model: 'deepseek-reasoner', input: 2000, cached: 0, output: 1000 },
    { at: noon(1), purpose: 'tidy', model: 'deepseek-chat', input: 400, cached: 0, output: 100 },
    { at: noon(20), purpose: 'chat', model: 'deepseek-chat', input: 999, cached: 0, output: 999 },
  ];
  const stream = {
    entries: [
      { at: noon(0), kind: 'wrote', text: '写了一篇' },
      { at: noon(0), kind: 'felt', text: '有点累' },
      { at: noon(0), kind: 'internal', text: '不该出现' },
      { at: noon(9), kind: 'wrote', text: '太久以前' },
    ],
  };
  return createHub({
    memory: fakeMemory(),
    getHistory: () => [
      { at: noon(0), role: 'user', text: '你好' },
      { at: noon(0), role: 'assistant', text: '你好' },
      { at: noon(2), role: 'user', text: '在吗' },
      { at: noon(30), role: 'user', text: '太久以前' },
    ],
    getFeed: () => ({ items: [{ at: noon(1), q: '问题' }, { at: noon(40), q: '很久' }] }),
    usageRows: usage,
    made: { list: () => [{ at: noon(0) }, { at: noon(0) }] },
    files: { list: () => [{ at: noon(1) }] },
    stream,
    skills: { list: () => [{ id: 'web', name: '上网', desc: '查资料', on: true }, { id: 'code', name: '跑代码', on: false }] },
    methods: { list: () => [{ name: '拆解需求', when: '多步骤任务', steps: '1. 列清单' }] },
    selfcode: { list: () => [{ id: 'p1', title: '改一下', status: 'pending', at: noon(0) }] },
    getConfig: () => ({ baseUrl: 'http://127.0.0.1:11434/v1', model: 'deepseek-chat' }),
    getVersion: () => '9.9.9',
    zone: { dayOf },
    ...overrides,
  });
}

test('智能中枢：用途归类与参考价估算', () => {
  assert.equal(labelOfPurpose('chat'), '对话');
  assert.equal(labelOfPurpose('work'), '工作');
  assert.equal(labelOfPurpose('sleep'), '睡眠整理');
  assert.equal(labelOfPurpose('tidy'), '整理记忆');
  assert.equal(labelOfPurpose(''), '其他');
  assert.equal(labelOfPurpose('未知用途'), '其他');
  // deepseek-chat：未命中 2 元/百万、命中 0.2 元/百万、输出 3 元/百万
  const c = costOf('deepseek-chat', 1000, 200, 500);
  assert.ok(Math.abs(c - ((800 * 2 + 200 * 0.2 + 500 * 3) / 1e6)) < 1e-12);
  assert.equal(costOf('unknown-model', 1000, 0, 1000), null);
  assert.ok(PRICE_TABLE['deepseek-reasoner']);
});

test('智能中枢：报告口径（7 天窗口、用量、经历流、学习）', () => {
  const h = makeHub().report();
  assert.equal(h.version, '9.9.9');
  assert.deepEqual(h.profile, { version: '9.9.9', model: 'deepseek-chat', ready: true });

  // 记忆
  assert.equal(h.memory.sources, 3);
  assert.equal(h.memory.tunnels, 2);
  assert.equal(h.memory.dormantTunnels, 1);
  assert.equal(h.memory.forgotten, 4);
  assert.equal(h.memory.chars, 250);
  assert.equal(h.memory.clarity, 0.7);
  assert.equal(h.memory.reads, 16);
  assert.equal(h.memory.learnedTotal, 6);
  assert.deepEqual(h.memory.learned, { lesson: 2, belief: 1, gap: 0, self: 3 });
  assert.deepEqual(h.memory.regions.map((r) => r.key), ['work', 'self', 'empty']);
  assert.equal(h.memory.regions[2].count, 0);

  // 活动：7 天窗口
  assert.equal(h.activity.days.length, 7);
  assert.equal(h.activity.days[6].date, dayOf(Date.now()));
  const t = h.activity.totals;
  assert.equal(t.chat, 3, '30 天前的不算');
  assert.equal(t.chatUser, 2);
  assert.equal(t.feed, 1);
  assert.equal(t.events, 3, '白名单外的不算，9 天前的不算');
  assert.equal(t.wrote, 1);
  assert.equal(t.made, 2);
  assert.equal(t.files, 1);
  assert.equal(t.costKnown, true);
  assert.ok(t.cost > 0);

  // 用量：只统计 7 天内
  assert.equal(h.activity.usage.calls, 3);
  assert.equal(h.activity.usage.input, 3400);
  assert.equal(h.activity.usage.cached, 200);
  assert.equal(h.activity.usage.output, 1600);
  const labels = h.activity.purposes.map((p) => p.label).sort();
  assert.deepEqual(labels, ['对话', '睡眠整理', '整理记忆'].sort());

  // 经历流
  assert.equal(h.journal.length, 2);
  assert.equal(h.journal[0].kind, 'felt', '最新在前');
  assert.ok(h.journal.every((e) => e.text !== '不该出现'));

  // 学习与文件
  assert.equal(h.learning.skills.length, 2);
  assert.equal(h.learning.skills[0].on, true);
  assert.equal(h.learning.methods[0].name, '拆解需求');
  assert.equal(h.learning.proposals[0].id, 'p1');
  assert.equal(h.notebook, 1);
  assert.deepEqual(h.files, { made: 2, library: 1 });
  assert.equal(h.psyche.moodText, '平静');
});

test('智能中枢：没配置模型、没有流时也能出报告', () => {
  const h = makeHub({
    getConfig: () => ({}),
    stream: null,
    getFeed: () => null,
    made: null,
    files: null,
    skills: null,
    methods: null,
    selfcode: null,
  }).report();
  assert.equal(h.profile.ready, false);
  assert.deepEqual(h.journal, []);
  assert.deepEqual(h.learning.skills, []);
  assert.deepEqual(h.files, { made: 0, library: 0 });
  assert.equal(h.activity.totals.chat, 3);
});

test('忘掉一条记忆：碎片归档、节点与隧道移除、不再出现在快照里', () => {
  const m = new Memory();
  const a = m.plant('喜欢喝手冲咖啡', ['咖啡']).id;
  const b = m.plant('周末常去咖啡店', ['咖啡', '周末']).id;
  assert.ok(m.sources[a] && m.sources[b]);
  const before = m.snapshot();
  assert.ok(before.sources.length >= 2);

  const r = m.forget(a);
  assert.equal(r.id, a);
  assert.equal(typeof r.title, 'string');
  assert.ok(r.title.length > 0);
  assert.ok(r.archived >= 1);
  assert.equal(m.sources[a], undefined, '节点已移除');
  assert.ok(m.sources[b], '别的记忆还在');
  assert.ok(m.tunnels.every((t) => t.a !== a && t.b !== a), '相连的隧道一并移除');
  assert.ok(m.archive.some((x) => x.byUser === true && /手冲咖啡/.test(x.text) && x.forgottenAt > 0));
  assert.equal(m.forget('不存在的编号'), null);
});
