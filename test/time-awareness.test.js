'use strict';

// 时间观念：自然语言时间（今晚八点、明天下午三点、下周三…）和模型看到的当前时间
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zone = require('../src/zone');
const { parseWhen, describe } = require('../src/schedule');
const { Memory } = require('../src/memory');

const LOCAL = (ms) => new Date(ms + 8 * 3600000).toISOString().slice(0, 16).replace('T', ' ');

test('定时时间：今晚/明早/明天下午/周X/上午下午晚上/中文数字都按用户时区理解', () => {
  zone.setZone('Asia/Shanghai');
  const now = Date.parse('2026-12-21T15:46:00+08:00'); // 周一
  const at = (w) => LOCAL(parseWhen({ when: w }, now));
  try {
    assert.equal(at('今晚八点'), '2026-12-21 20:00');
    assert.equal(at('今晚8点'), '2026-12-21 20:00');
    assert.equal(at('明早八点'), '2026-12-22 08:00');
    assert.equal(at('明晚八点'), '2026-12-22 20:00');
    assert.equal(at('明天下午三点'), '2026-12-22 15:00');
    assert.equal(at('明天下午3点'), '2026-12-22 15:00');
    assert.equal(at('周三 9:00'), '2026-12-23 09:00');
    assert.equal(at('本周三 9:00'), '2026-12-23 09:00');
    assert.equal(at('下周三 9:00'), '2026-12-30 09:00');
    assert.equal(at('周六 9:00'), '2026-12-26 09:00');
    assert.equal(at('下周六 9:00'), '2027-01-02 09:00');
    assert.equal(at('10:00'), '2026-12-22 10:00');
    assert.equal(at('晚上8点'), '2026-12-21 20:00');
    assert.equal(at('晚上一点'), '2026-12-22 01:00');
    assert.equal(at('中午一点'), '2026-12-22 13:00');
    assert.equal(at('凌晨一点'), '2026-12-22 01:00');
    assert.equal(at('今晚十二点'), '2026-12-22 00:00');
    assert.equal(at('25分钟后'), '2026-12-21 16:11');
    assert.equal(at('半小时后'), '2026-12-21 16:16');
    assert.equal(at('12月22日 9点'), '2026-12-22 09:00');
    assert.equal(describe(parseWhen({ when: '今晚八点' }, now), now), '今天 20:00');
    assert.throws(() => parseWhen({ when: '今晚8点' }, Date.parse('2026-12-21T21:00:00+08:00')), /过去/);
    assert.throws(() => parseWhen({ when: '2月30日' }, now), /日期不存在/);
  } finally {
    zone.setZone(null);
  }
});

test('模型看到的当前时间：在状态最前面，带【当前时间】和以它为准的说明', () => {
  const m = new Memory();
  const p = m.timePrompt();
  assert.match(p, /^【当前时间】现在是 \d{4}年\d{1,2}月\d{1,2}日周[日一二三四五六] \d{2}:\d{2}/);
  assert.ok(p.includes('回答时间、日期、星期几的问题以此为准'));
  const agent = fs.readFileSync(path.join(__dirname, '..', 'src/agent.js'), 'utf8');
  assert.ok(agent.includes('时间：你有一个真实的钟'));
  assert.ok(agent.includes('不要用训练知识或旧记忆去猜'));
  const st = agent.slice(agent.indexOf('function statePrompt('), agent.indexOf('/** 看一张已经存好的图'));
  assert.ok(st.indexOf('memory.timePrompt()') > 0 && st.indexOf('memory.timePrompt()') < st.indexOf('memory.voicePrompt()'), '当前时间应放在状态最前面');
});
