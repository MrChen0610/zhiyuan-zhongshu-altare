'use strict';

// 脑图提升：图内查找定位 / 选中聚焦（相连的亮、其余压暗、连线走脉冲）/ 悬停读数 / 双击与查找飞到神经元 / 五类记忆筛选
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');

test('脑图结构：图内查找、聚焦提示与左侧五类记忆列表都在页面里', () => {
  const html = read('frontend-src/index.html');
  for (const id of ['brainFind', 'brainFindQ', 'brainFindN', 'brainFindList', 'brainFocus', 'brainFocusText', 'brainFocusClear', 'kindList']) {
    assert.ok(html.includes(`id="${id}"`), `index.html 缺少 #${id}`);
  }
  assert.ok(/id="kindList"[^>]*role="list"/.test(html));
  assert.ok(html.includes('KINDS // <b>记忆类型</b>'));
  assert.ok(html.includes('id="regionList" role="list"'));
});

test('脑图交互：查找、聚焦、悬停、双击与类型筛选的接线', () => {
  const brain = read('frontend-src/brain.js');
  for (const s of [
    'function findSources(q)', 'function renderFind()', 'function chooseFind(i)', 'function onFindInput()',
    'function flyToNode(n)', 'function updateFly(now)', 'function computeFocusSet()', 'function setSelected(p)',
    'function syncFocusPill()', 'function renderKinds()', 'function setFocusKind(k)', 'function hoverTip(e)',
    "canvas.addEventListener('dblclick'", "e.key !== '/'", 'SEL_DIM', 'LINK_SIBLING_DIM',
    "KIND_LIST = [['fact', '事实'], ['lesson', '教训'], ['preference', '偏好'], ['msg', '原话'], ['doc', '知识库']]",
    'if (selected) { closeInspector(); return; }',
  ]) assert.ok(brain.includes(s), `brain.js 缺少 ${s}`);
  // 选中一律走 setSelected，保证聚焦集合与顶部提示跟着更新
  assert.ok(!brain.includes('selected = {'), '还有直接赋值 selected 的地方');
  assert.ok(brain.includes('selected = p;\n  focusSet = computeFocusSet();'));
  // 输入法组合态里回车 / 方向键不抢
  assert.ok(brain.includes('if (e.isComposing) return;'));
});

test('脑图渲染：三种筛选可叠加、相连隧道高亮、压暗不再触发物理重排', () => {
  const brain = read('frontend-src/brain.js');
  assert.ok(brain.includes("if (focusKind && !(n.data && !n.data.shell && (n.data.mkind || 'fact') === focusKind)) dimTo = Math.min(dimTo, REGION_DIM);"));
  assert.ok(brain.includes('if (selected) dimTo = focusSet.has(n.id) ? 1 : Math.min(dimTo, SEL_DIM);'));
  assert.ok(brain.includes('l.active = Math.max(l.active, 0.55 + 0.2 * Math.sin(now / 240));'), '选中的神经元，相连隧道要有脉冲');
  assert.ok(brain.includes('l.active = Math.max(l.active, 0.85 + 0.15 * Math.sin(now / 180));'), '选中的隧道本身要亮起来');
  assert.ok(brain.includes('u.uDim.value = linkDim;'));
  assert.ok(!brain.includes('if (Math.abs(dimTo - n.dim) > 0.01) alpha = Math.max(alpha, 0.3);'), '压暗不该再触发物理重排');
  // Esc 一层层退：选中 → 脑区 → 类型
  assert.ok(brain.includes('if (focusRegion) { setFocusRegion(null); return; }\n  if (focusKind) setFocusKind(null);'));
  // 改图后重新算聚焦集合
  assert.ok(brain.includes('focusSet = computeFocusSet();\n    syncFocusPill();\n    refreshInspector();'));
  // 脑区 / 类型计数为 0 的项不可点
  assert.ok(brain.includes('b.disabled = !n;') && brain.includes('b.disabled = !!k && !n;'));
});

test('脑图样式与构建产物：查找浮层、聚焦提示、类型列表', () => {
  const css = read('frontend-src/style.css');
  for (const s of ['.brain-find', '.brain-find-list', '.bf-item', '.bf-empty', '.brain-focus', '.kind-row', '.region-row:disabled']) {
    assert.ok(css.includes(s), `style.css 缺少 ${s}`);
  }
  assert.ok(css.includes('#sessionList, #regionList, #kindList'), '类型列表要跟脑区列表同一套重置');
  const manifest = JSON.parse(read('public/asset-build.json'));
  assert.ok(manifest.paths.includes('/brain.js'));
  const built = read('public/brain.js');
  assert.ok(built.includes('computeFocusSet') && built.includes('brainFindQ') && built.includes('kindList'));
});
