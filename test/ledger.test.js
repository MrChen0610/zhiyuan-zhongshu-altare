'use strict';

// 大肥鱼记忆大脑四项机制：事件账本（append-only）、冻结快照（护前缀缓存）、
// 动态门线（宁缺勿滥）、压缩规则口径。零依赖、只读/纯函数，和五类记忆同构。
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Memory } = require('../src/memory');
const { EventLedger, recallGate, COMPRESS_RULES, stableId } = require('../src/ledger');

test('事件账本：一行一件事，只追加不删；更正另起一行指回原行', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  const a = l.append({ who: '用户', event: '周三下午去工地看钢筋保护层验收', certainty: 'confirmed' });
  const b = l.append({ who: '用户', event: '以后报价先留变更余量', certainty: 'confirmed' });
  assert.equal(l.rows.length, 2);
  assert.equal(a.id, 'L1');
  assert.equal(b.id, 'L2');
  // 更正不覆盖原行
  const fix = l.correct(a.id, '其实改到周四了', '用户');
  assert.equal(l.rows.length, 3);
  assert.equal(fix.kind, 'correction');
  assert.equal(fix.ref, a.id);
  assert.equal(l.rows[0].event, '周三下午去工地看钢筋保护层验收', '原行必须留着');
  // 不存在的 id 更正无效
  assert.equal(l.correct('L999', 'x'), null);
  assert.equal(l.rows.length, 3);
});

test('事件账本：确定性分层，vague/probable 不冒充 confirmed；空文本不记', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  l.append({ event: '确定发生的事', certainty: 'confirmed' });
  l.append({ event: '似乎提过一嘴', certainty: 'probable' });
  l.append({ event: '记不太清了', certainty: 'vague' });
  l.append({ event: '拿不准的', certainty: 'nonsense' }); // 非法值回落到 confirmed
  l.append({ event: '   ' }); // 空文本不记
  assert.equal(l.rows.length, 4);
  assert.deepEqual(l.rows.map((r) => r.certainty), ['confirmed', 'probable', 'vague', 'confirmed']);
  const v = l.view();
  assert.deepEqual(v.byCertainty, { confirmed: 2, probable: 1, vague: 1 });
  assert.equal(v.total, 4);
});

test('事件账本查询：按人、关键词、时间筛，只读不产生副作用', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  l.append({ who: '用户', event: '周五去工地看钢筋保护层验收', at: 100 });
  l.append({ who: '网上', event: '规范要求混凝土保护层厚度', at: 200 });
  l.append({ who: '用户', event: '晚上和张工吃饭', at: 300 });
  assert.equal(l.query({ who: '用户' }).length, 2);
  assert.equal(l.query({ since: 250 }).length, 1);
  assert.equal(l.query({ keyword: '钢筋' }).length, 1);
  const before = l.rows.length;
  l.view();
  l.query({ keyword: '钢筋' });
  assert.equal(l.rows.length, before, '读操作不能追加');
});

test('事件账本序列化：round-trip 后 id 连续、内容不变', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  l.append({ event: '一件事' });
  l.append({ event: '第二件事' });
  const json = JSON.parse(JSON.stringify(l.toJSON()));
  const l2 = new EventLedger(json);
  assert.equal(l2.rows.length, 2);
  assert.equal(l2.nextId, 3);
  l2.append({ event: '第三件事' });
  assert.equal(l2.rows[2].id, 'L3');
});

test('旧库回填：只收用户说过的，标 probable，不冒充确认事实', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  const sources = {
    s1: { origin: 'user', fragments: [{ text: '用户亲口说的验收安排', at: 100 }] },
    s2: { origin: 'self', fragments: [{ text: '我自己的想法' }] },
    s3: { origin: 'user', fragments: [{ text: '短' }] }, // 太短不收
  };
  const n = l.migrateFromSources(sources);
  assert.equal(n, 1);
  assert.equal(l.rows[0].certainty, 'probable');
  assert.equal(l.rows[0].source, 'migrate');
});

test('旧库回填（真实数据结构）：origin 记在片段上也收；不同人/重复不混进来', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  const sources = {
    s1: { fragments: [{ text: '用户亲口说：周五去工地验收', origin: 'user', at: 100 }, { text: '我说：好的', origin: 'said' }] },
    s2: { fragments: [{ text: '用户：周报还差一页', origin: 'user' }, { text: '用户：周报还差一页', origin: 'user' }] },
    s3: { fragments: [{ text: '一条没有标记的旧记忆' }] },
    s4: { fragments: [{ text: '源级别标 user 的旧数据', at: 5 }], origin: 'user' },
  };
  const n = l.migrateFromSources(sources);
  assert.equal(n, 3);
  assert.deepEqual(l.rows.map((r) => r.event), [
    '用户亲口说：周五去工地验收',
    '用户：周报还差一页',
    '源级别标 user 的旧数据',
  ]);
  assert.ok(l.rows.every((r) => r.certainty === 'probable' && r.source === 'migrate'));
});

test('冻结快照：同一窗口内复用同一份，注入新事实才换 id 重建', () => {
  let now = 1000000;
  const l = new EventLedger({}, { clock: () => now });
  let builds = 0;
  const build = () => { builds++; return '最近发生的事原文'; };
  const a = l.frozenSnapshot(build, { compressionMark: 0 });
  const b = l.frozenSnapshot(build, { compressionMark: 0 });
  assert.equal(a.id, b.id);
  assert.equal(builds, 1, '同窗口内不应重复生成');
  // 经历流多了几句话：compressionMark 不变 → 仍复用（关键：不跟每轮变动）
  const c = l.frozenSnapshot(build, { compressionMark: 0 });
  assert.equal(c.id, a.id);
  assert.equal(builds, 1);
  // 压缩发生（遗忘数变化）→ 换 id、重建一次
  const d = l.frozenSnapshot(build, { compressionMark: 3 });
  assert.notEqual(d.id, a.id);
  assert.equal(builds, 2);
  // 时间窗口滚动（30 分钟后）→ 换 id
  now += 30 * 60 * 1000;
  const e = l.frozenSnapshot(build, { compressionMark: 3 });
  assert.notEqual(e.id, d.id);
  // 账本添确定事实也会让快照失效
  l.append({ event: '新的确定事实' });
  const f = l.frozenSnapshot(build, { compressionMark: 3 });
  assert.notEqual(f.id, e.id);
});

test('冻结快照：build 返回超长文本被截断到上限', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  const s = l.frozenSnapshot(() => '字'.repeat(5000));
  assert.ok(s.lines.length <= 1200);
});

test('动态门线：短句要求关键词全中，长句看绝对命中数', () => {
  // 短句：两个词都命中才触发
  assert.equal(recallGate('复查 钢筋', ['复查', '钢筋']).fire, true);
  assert.equal(recallGate('复查 验收', ['复查', '钢筋']).fire, false);
  // 长句：按比例会被动作/语气稀释，这里看绝对命中数 ≥ 3
  const long = '我上次说的那个复查的事，后来又跟张工聊了好几次，钢筋保护层验收改到了周五，你记得吧';
  const g = recallGate(long, ['复查', '钢筋', '验收', '周五', '张工']);
  assert.equal(g.fire, true);
  assert.ok(g.hits >= 3);
  assert.equal(g.short, false);
});

test('动态门线：代码块跳过、无关键词不触发，宁可不想也别想错的', () => {
  assert.equal(recallGate('```\nfunction foo() { recall(钢筋) }\n```', ['钢筋']).fire, false);
  assert.equal(recallGate('随便一句话', []).fire, false);
  assert.equal(recallGate('', ['钢筋']).fire, false);
  assert.equal(recallGate('肾炎', ['钢筋']).fire, false, '对不上就不触发');
});

test('账本门线：用账本里的事当关键词库，纯只读', () => {
  const l = new EventLedger({}, { clock: () => 1000 });
  l.append({ event: '周五去工地看钢筋保护层验收' });
  const g = l.gateFor('钢筋 验收');
  assert.equal(g.short, true);
  assert.equal(g.fire, true);
});

test('Memory 挂载账本：remember 路径外的桥接方法与迁移', () => {
  const m = new Memory();
  assert.ok(m.ledger, 'Memory 应有账本');
  const row = m.ledgerRecord('周五去工地验收', { who: '用户' });
  assert.ok(row && row.id);
  assert.equal(m.ledgerView().total, 1);
  const g = m.ledgerGate('周五 验收');
  assert.equal(g.fire, true);
  // 序列化后账本还在
  const m2 = new Memory(JSON.parse(JSON.stringify(m.toJSON())));
  assert.equal(m2.ledgerView().total, 1);
  // 压缩规则常量可用
  assert.ok(COMPRESS_RULES.includes('身上发生了什么') && COMPRESS_RULES.includes('不要写成项目报告'));
});

test('冻结快照 id 稳定可比较', () => {
  assert.equal(stableId('a|b|c'), stableId('a|b|c'));
  assert.notEqual(stableId('a|b|c'), stableId('a|b|d'));
});
