'use strict';

// DSML 工具标记清理：聊天记录/记忆里都不该留下模型写错的工具调用标记
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { hasToolMarkup, stripToolMarkup, cleanChatMarkup } = require('../src/tool-markup');
const { Memory } = require('../src/memory');

const BLOCK = '<｜｜DSML｜｜ calls>\n<｜｜DSML｜｜ invoke name="run_code">\n<｜｜DSML｜｜ parameter name="code" string="true">return 1</｜｜DSML｜｜ parameter>\n</｜｜DSML｜｜ invoke>\n</｜｜DSML｜｜ calls>';

test('stripToolMarkup：全角/半角竖线、完整块、截断标记都能清掉', () => {
  assert.equal(hasToolMarkup(BLOCK), true);
  assert.equal(hasToolMarkup('普通文字'), false);
  assert.equal(stripToolMarkup(`前文\n\n${BLOCK}\n\n后文`), '前文\n\n后文');
  assert.equal(stripToolMarkup('好的<｜DSML｜calls><｜DSML｜invoke name="recall">'), '好的');
  assert.equal(stripToolMarkup('没有标记'), '没有标记');
  assert.equal(hasToolMarkup('<| DSML partial'), true);
  assert.equal(stripToolMarkup('好的<| DSML partial'), '好的');
});

test('cleanChatMarkup：清掉助手正文标记，纯标记消息去掉，不改原数组', () => {
  const rows = [
    { role: 'user', content: '问题' },
    { role: 'assistant', content: `回答${BLOCK}` },
    { role: 'assistant', content: BLOCK },
    { role: 'assistant', content: '另一条正常回答' },
  ];
  const r = cleanChatMarkup(rows);
  assert.equal(r.changed, true);
  assert.equal(rows.length, 4, '原数组不改');
  assert.deepEqual(r.rows.map((m) => m.content), ['问题', '回答', '另一条正常回答']);
});

test('Memory.sanitizeToolMarkup：神经元、念头、经历流里的标记清理掉，纯标记的神经元移除', () => {
  const m = new Memory();
  m.sources.s1 = { id: 's1', title: '被污染的记忆', fragments: [{ text: `用户说的内容${BLOCK}` }] };
  m.sources.s2 = { id: 's2', title: '纯标记', fragments: [{ text: BLOCK }] };
  m.sources.s3 = { id: 's3', title: '干净的', fragments: [{ text: '干净的记忆' }] };
  m.cache = [{ text: `想到的事情${BLOCK}` }, { text: BLOCK }];
  m.stream.entries = [{ at: 1, kind: 'said', text: `好${BLOCK}` }, { at: 2, kind: 'said', text: BLOCK }];
  const changed = m.sanitizeToolMarkup();
  assert.ok(changed > 0);
  assert.equal(m.sources.s2, undefined, '只剩标记的神经元应移除');
  assert.ok(m.sources.s1 && m.sources.s1.fragments[0].text.startsWith('用户说的内容'));
  assert.ok(!/DSML/.test(m.sources.s1.fragments[0].text));
  assert.equal(m.sources.s3.fragments[0].text, '干净的记忆');
  assert.equal(m.cache.length, 1);
  assert.ok(!/DSML/.test(m.cache[0].text));
  assert.equal(m.stream.entries.length, 1);
  assert.ok(!/DSML/.test(m.stream.entries[0].text));
});
