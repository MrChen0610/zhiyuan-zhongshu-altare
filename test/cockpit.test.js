'use strict';

// 全景升级：总览「今日一览」（today / 待办 / 日程 / 状态体检）+ 记忆详情「相关记忆」+ 画像导出 Markdown
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createHub } = require('../src/hub');
const { Memory } = require('../src/memory');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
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
      sources: [{ id: 's1', title: '滨江路项目', region: 'work', kind: 'lesson', chars: 120, clarity: 0.8, reads: 5 }],
      tunnels: [],
      regions: { work: { name: '工作', order: 1 } },
      learned: { lesson: 1, belief: 0, gap: 0, self: 0 },
      forgotten: 0,
      sleeping: false,
      lastChatAgo: '刚刚',
      psyche: { mood: 0.2, moodText: '平静', emotions: [], wants: [], cares: [], self: [] },
      clock: { hour: 10 },
      notebook: [],
      desk: [{ id: 'd1', text: '记得回访张工', ago: '2 小时前', promised: true, note: '明天打个电话', near: [] }],
    }),
  };
}

test('今日一览：report 带 today / deskItems / schedule，未传 getSchedule 时为空', () => {
  const base = {
    memory: fakeMemory(),
    getHistory: () => [
      { at: noon(0), role: 'user', text: '你好' },
      { at: noon(0), role: 'assistant', text: '你好' },
      { at: noon(1), role: 'user', text: '昨天的话' },
    ],
    getFeed: () => ({ items: [] }),
    usageRows: [{ at: noon(0), purpose: 'chat', model: 'deepseek-chat', input: 1000, cached: 0, output: 500 }],
    made: { list: () => [{ at: noon(0), name: '周报.docx' }] },
    files: { list: () => [] },
    stream: { entries: [{ at: noon(0), kind: 'wrote', text: '写了一篇' }] },
    skills: { list: () => [] },
    methods: { list: () => [] },
    selfcode: { list: () => [] },
    getConfig: () => ({ baseUrl: 'http://127.0.0.1:1/v1', model: 'deepseek-chat' }),
    getVersion: () => '2.3.38',
    zone: { dayOf },
  };
  const sched = [{ id: 's1', what: '明早提醒看图纸', when: '明天 09:00', task: false, at: noon(0) + 60000 }];
  const h = createHub({ ...base, getSchedule: () => sched }).report();
  assert.equal(h.today.date, dayOf(Date.now()));
  assert.equal(h.today.chat, 2);
  assert.equal(h.today.chatUser, 1);
  assert.equal(h.today.events, 1);
  assert.equal(h.today.wrote, 1);
  assert.equal(h.today.made, 1);
  assert.equal(h.deskItems.length, 1);
  assert.equal(h.deskItems[0].id, 'd1');
  assert.equal(h.deskItems[0].promised, true);
  assert.equal(h.deskItems[0].note, '明天打个电话');
  assert.equal(h.scheduleTotal, 1);
  assert.equal(h.schedule[0].what, '明早提醒看图纸');

  const plain = createHub(base).report();
  assert.deepEqual(plain.schedule, []);
  assert.equal(plain.scheduleTotal, 0);
});

test('记忆详情：sourceDetail 返回相关记忆（按隧道宽度排序、带类别）', () => {
  const m = new Memory();
  const a = m.plant('用户说周五去工地看钢筋保护层验收', ['钢筋']).id;
  const b = m.plant('钢筋保护层验收要提前约监理', ['钢筋']).id;
  const c = m.plant('混凝土浇筑前要检查模板支撑', ['混凝土']).id;
  let t1 = m.tunnels.find((t) => (t.a === a && t.b === b) || (t.a === b && t.b === a));
  if (!t1) { t1 = { a, b, length: 0.6, width: 0.4, uses: 1, settled: true }; m.tunnels.push(t1); }
  t1.a = a; t1.b = b; t1.width = 0.4; delete t1.dormant;
  let t2 = m.tunnels.find((t) => (t.a === a && t.b === c) || (t.a === c && t.b === a));
  if (!t2) { t2 = { a, b: c, length: 0.8, width: 0.8, uses: 1, settled: true }; m.tunnels.push(t2); }
  t2.a = a; t2.b = c; t2.width = 0.8; delete t2.dormant;
  const d = m.sourceDetail(a);
  assert.ok(Array.isArray(d.related));
  assert.equal(d.related.length, 2);
  assert.equal(d.related[0].id, c, '更宽的隧道排前面');
  assert.equal(d.related[0].width, 0.8);
  assert.equal(d.related[1].id, b);
  assert.ok(d.related.every((r) => r.title && r.mkindName));
  assert.ok(d.related.every((r) => r.id !== a), '相关记忆不应包含自己');
  // 往另一头看也能看到 a（关系是双向的）
  assert.ok(m.sourceDetail(b).related.some((r) => r.id === a));
});

test('前端契约：今日一览、相关记忆、画像导出与构建产物同步', () => {
  const hub = read('frontend-src/hub.js');
  for (const s of ['hub-cockpit', '今日一览', 'deskItems', 'scheduleTotal', '状态体检', 'hub-cpit-stats', 'mem-portrait', 'portraitMarkdown', '导出画像', 'hub-related', 'hub-rel', '相关记忆']) {
    assert.ok(hub.includes(s), `hub.js 缺少 ${s}`);
  }
  const css = read('frontend-src/style.css');
  for (const s of ['.hub-cockpit', '.hub-cpit-stats', '.hub-cpit-cols', '.hub-rel', '.hub-related']) assert.ok(css.includes(s), `style.css 缺少 ${s}`);
  const server = read('server.js');
  assert.ok(server.includes('getSchedule: () => scheduler.list()'));
  assert.ok(server.includes('meaning: embedder.status()'));
  assert.ok(read('src/memory.js').includes('related: related.slice(0, 8)'));
  const built = read('public/hub.js');
  assert.ok(built.includes('hub-cockpit') && built.includes('mem-portrait'), '构建产物 public/hub.js 未同步');
  assert.ok(read('public/style.css').includes('.hub-cockpit'), '构建产物 style.css 未同步');
});
