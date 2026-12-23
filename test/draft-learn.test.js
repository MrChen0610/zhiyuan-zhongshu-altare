'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { Memory } = require('../src/memory');
const { DraftLearning, sameAnswer, diffLines, terms, jaccard, MAX_LESSONS } = require('../src/draft-learn');

test('一样 / 高度重合 / 截断：都不产生经验', () => {
  assert.equal(sameAnswer('明天去工地验收', '明天去工地验收'), true);
  assert.equal(sameAnswer('明天去工地验收钢筋', '明天去工地验收钢筋。'), true);
  assert.equal(sameAnswer('明天去工地验收钢筋', '明天去工地验收'), true);
  assert.equal(sameAnswer('这事得先查规范再说', '这事得先问问老师傅'), false);
});

test('diffLines 只挑草稿里没有的新句子', () => {
  const draft = '明天去工地验收钢筋。记得带卷尺。';
  const final = '明天去工地验收钢筋。记得带卷尺。不过验收前要先查隐蔽工程记录，别漏了。';
  const fresh = diffLines(draft, final);
  assert.equal(fresh.length, 1);
  assert.match(fresh[0], /隐蔽工程记录/);
});

test('learn：一样不记，不一样抽一条', () => {
  const dl = new DraftLearning();
  const same = dl.learn({ draft: '去工地验收', final: '去工地验收', scene: '验收' });
  assert.equal(same.learned, false);
  assert.equal(same.reason, 'same');
  assert.equal(dl.rows.length, 0);

  const got = dl.learn({
    draft: '直接去工地验收就行。带把卷尺。',
    final: '直接去工地验收就行。带把卷尺。不过验收前得先查隐蔽工程记录，别漏了。',
    scene: '验收', model: 'deepseek', now: 1000,
  });
  assert.equal(got.learned, true);
  assert.equal(dl.rows.length, 1);
  assert.match(dl.rows[0].rule, /隐蔽工程记录/);
  assert.equal(dl.rows[0].scene, '验收');
  assert.equal(dl.rows[0].model, 'deepseek');
});

test('learn：同一条经验反复学到只加分不重复记', () => {
  const dl = new DraftLearning();
  const a = { draft: '就这样定了。', final: '就这样定了。不过得先查一下规范。', now: 1000 };
  assert.equal(dl.learn(a).learned, true);
  const again = dl.learn({ ...a, now: 2000 });
  assert.equal(again.learned, false);
  assert.equal(again.reason, 'dup');
  assert.equal(again.hits, 2);
  assert.equal(dl.rows.length, 1);
});

test('learn：没有新句子 / 太短都不记', () => {
  const dl = new DraftLearning();
  assert.equal(dl.learn({ draft: '明天去验收', final: '明天去验收，好的' }).reason, 'no-diff');
  assert.equal(dl.learn({ draft: '甲', final: '乙' }).reason, 'no-diff');
  assert.equal(dl.rows.length, 0);
});

test('Memory 桥接：learnDraft / draftView / 序列化往返', () => {
  const m = new Memory();
  const r = m.learnDraft('按老办法做就行。', '按老办法做就行。不过这次得先问过甲方再动手。', '开工');
  assert.equal(r.learned, true);
  assert.equal(m.draftView().length, 1);
  const m2 = new Memory(JSON.parse(JSON.stringify(m.toJSON())));
  assert.equal(m2.draftView().length, 1);
  assert.match(m2.draftView()[0].rule, /问过甲方/);
});

test('drop：删掉一条不灵的经验', () => {
  const dl = new DraftLearning();
  const r = dl.learn({ draft: '先答应。', final: '先答应。不过得确认工期再说。', now: 1000 });
  assert.equal(dl.rows.length, 1);
  const gone = dl.drop(r.id);
  assert.equal(gone.id, r.id);
  assert.equal(dl.rows.length, 0);
  assert.equal(dl.drop('不存在'), null);
});

test('prompt 注入：带着经验想，不是想完再检查', () => {
  const dl = new DraftLearning();
  assert.equal(dl.prompt(), '');
  dl.learn({ draft: '先答应下来。', final: '先答应下来。不过得先确认工期再答应，别把话说死。', now: 1000 });
  const p = dl.prompt();
  assert.match(p, /【她的思维】/);
  assert.match(p, /确认工期/);
  assert.match(p, /不是想完再检查/);
});

test('stats 与限量：最多 40 条，reinforced 计数正确', () => {
  const dl = new DraftLearning();
  for (let i = 0; i < 45; i++) {
    dl.learn({
      draft: `这件事就这么办。`,
      final: `这件事就这么办。不过先查一下${i}号文件的第${i}条，别漏了。`,
      now: 1000 + i,
    });
  }
  assert.equal(dl.rows.length, MAX_LESSONS);
  const s = dl.stats();
  assert.equal(s.total, MAX_LESSONS);
  assert.equal(typeof s.reinforced, 'number');
  assert.match(s.rule, /草稿和终稿一样就不产生经验/);
});

test('terms / jaccard 中文滑窗与英文单词', () => {
  const a = terms('验收钢筋工程');
  assert.ok(a.has('验收') && a.has('钢筋') && a.has('工程'));
  assert.ok(jaccard(a, a) === 1);
  assert.ok(jaccard(a, terms('完全不相干的话题')) < 0.2);
});
