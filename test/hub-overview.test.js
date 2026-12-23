'use strict';

// 智能中枢总览（HUB-13）：技能目录（/api/skills）前端区块回归（Orca 已取消）
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const hub = read('frontend-src/hub.js');
const css = read('frontend-src/style.css');
const built = read('public/hub.js');
const manifest = JSON.parse(read('public/asset-build.json'));

test('总览接入技能目录，不再请求 Orca 协同快照', () => {
  assert.match(hub, /api\('\/api\/skills'\)/);
  assert.ok(!/\/api\/orca/.test(hub), '取消 Orca 后不应再请求协同快照');
  assert.ok(hub.includes('id="hubSkillCatalog"'), '缺少技能目录挂载点');
  assert.ok(hub.includes('技能目录'));
  assert.ok(!hub.includes('hubOrcaOverview'), '不应再保留 ORCA 概览挂载点');
});

test('区块渲染、计数与跳转入口', () => {
  assert.ok(hub.includes('data-hub-sk-count'), '缺少技能计数徽标');
  assert.ok(hub.includes('data-hub-goto="learning"'), '缺少去技能开关入口');
  assert.ok(hub.includes('paintOverviewExtras') && hub.includes('ensureOverviewExtras'));
  assert.match(hub, /if \(force\) \{[\s\S]{0,160}ovExtras = \{ skills: null/, '刷新时应清空 extras 缓存');
  assert.match(hub, /Date\.now\(\) - ovExtras\.at < 15000/, '应做 15 秒内缓存');
});

test('样式与构建产物同步', () => {
  assert.ok(css.includes('.hub-skill-list') && css.includes('.hub-skill-item'));
  assert.ok(manifest.paths.includes('/hub.js'), '资源清单缺 /hub.js');
  assert.ok(built.includes("api('/api/skills')") && !built.includes("api('/api/orca')"), '构建产物未同步取消 Orca');
});
