'use strict';

// 自定义用量 + 过程默认展开：前端接线与构建产物同步
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const hub = read('frontend-src/hub.js');
const builtHub = read('public/hub.js');
const brain = read('frontend-src/brain.js');
const builtBrain = read('public/brain.js');
const css = read('frontend-src/style.css');

test('周报「AI 剩余额度」可自定义每日调用上限', () => {
  for (const src of [hub, builtHub]) {
    assert.ok(src.includes('id="hubDailyCap"'), '缺少每日调用上限输入框');
    assert.ok(src.includes('data-hub-act="save-daily-cap"'), '缺少保存按钮');
    assert.ok(src.includes("api('/api/config/daily-cap'"), '缺少保存接口调用');
    assert.ok(src.includes('0 = 不限制'), '缺少不限说明');
    assert.ok(src.includes('q.dailyUsed'), '应优先使用服务端 dailyUsed');
  }
  assert.ok(css.includes('.hub-cap-row'), '缺少上限设置行样式');
});

test('思考过程框默认展开（可以手动收起）', () => {
  assert.match(brain, /const root = el\('details', undefined, 'trace-group'\);\s*\n\s*root\.open = true;/);
  assert.match(builtBrain, /root\.open = true;/);
});
