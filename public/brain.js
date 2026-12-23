import { initApiSettings, openApiTab } from '/assets/2.3.38-e673d22097edcda508db/api-settings.js';
import { createFace } from '/assets/2.3.38-e673d22097edcda508db/face.js';
import { sfx, sfxOn, setSfx } from '/assets/2.3.38-e673d22097edcda508db/sfx.js';
import { createHud } from '/assets/2.3.38-e673d22097edcda508db/hud.js';
import { setupMic } from '/assets/2.3.38-e673d22097edcda508db/mic.js';
import { setupCall } from '/assets/2.3.38-e673d22097edcda508db/call.js';
import { docCard } from '/assets/2.3.38-e673d22097edcda508db/doc.js';
import { madeCard } from '/assets/2.3.38-e673d22097edcda508db/files-page.js';
import { setupPages } from '/assets/2.3.38-e673d22097edcda508db/pages.js';
import { setupPrefsPanels } from '/assets/2.3.38-e673d22097edcda508db/prefs-panels.js';
import { setupSessions } from '/assets/2.3.38-e673d22097edcda508db/sessions.js';
import { setupHub } from '/assets/2.3.38-e673d22097edcda508db/hub.js';
import { setupPalette } from '/assets/2.3.38-e673d22097edcda508db/palette.js';

// 低性能模式：界面和功能一样，只是不画 3D 脑图——不下载 three.js、不开 WebGL、不跑布局和外皮的后台线程。
// 画图用的东西换成一个什么都不做的替身，原来的代码照常调用，只是全都落空
const PERF = document.documentElement.dataset.performanceMode === 'on';
const inert = new Proxy(function inert() {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : k === Symbol.iterator ? function* none() {} : k === 'then' ? undefined : inert),
  set: () => true,
  apply: () => inert,
  construct: () => inert,
});
const load = (url) => (PERF ? Promise.resolve(inert) : import(url));
const [THREE, { OrbitControls }, { EffectComposer }, { RenderPass }, { UnrealBloomPass }, { OutputPass }, neuron] = await Promise.all([
  load('/assets/2.3.38-e673d22097edcda508db/vendor/three.module.js'), load('/assets/2.3.38-e673d22097edcda508db/vendor/OrbitControls.js'), load('/assets/2.3.38-e673d22097edcda508db/vendor/jsm/postprocessing/EffectComposer.js'),
  load('/assets/2.3.38-e673d22097edcda508db/vendor/jsm/postprocessing/RenderPass.js'), load('/assets/2.3.38-e673d22097edcda508db/vendor/jsm/postprocessing/UnrealBloomPass.js'), load('/assets/2.3.38-e673d22097edcda508db/vendor/jsm/postprocessing/OutputPass.js'),
  load('/assets/2.3.38-e673d22097edcda508db/neuron.js'),
]);
const { shared, makeGlow, growDendrites, shapeSoma, makeSkin, setSolid, SKIN_SOMA, makeAxonBatch, makeSomaBatch, makeHaloBatch, makeDendriteBatch, axonShapeFor, axonPoint } = neuron;
if (PERF) document.body.classList.add('chat-only');

const $ = (id) => document.getElementById(id);
const api = async (path, body) => {
  const res = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `请求失败 ${res.status}`);
  return data;
};
initApiSettings({ api, onConfig: (next) => { config = next; } });
// 总对话：内嵌在工作台里时由外层通过 ?emp=<匿名键> 带入（工作台成员 id 单向散列，不含姓名/工号/账号）。
// 随每条提问一起交给服务端，回答完成后记入「总对话」台账，只显示匿名代号「员工A/B…」；直接打开则带 emp=local，记为「本机访客」。
const empKey = (() => {
  try { return String(new URLSearchParams(location.search).get('emp') || '').trim().slice(0, 80); } catch { return ''; }
})();

// ---------- 场景 ----------
const stage = $('stage');
const view = $('scene').parentElement; // 画布所在的那块黑框（脑图框里标题条下面）
let sceneWidth = 0;
let sceneHeight = 0;
const labelWidths = new WeakMap();
const labelSizes = new ResizeObserver((entries) => {
  for (const { target, contentRect } of entries) labelWidths.set(target, contentRect.width);
});
const renderer = new THREE.WebGLRenderer({ canvas: $('scene'), antialias: true });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
renderer.setClearColor(0x000000);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
camera.position.set(0, 6, 30);
const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
controls.autoRotate = !calm;
controls.autoRotateSpeed = 0.35;

// 全角度旋转：左键或单指拖动，按屏幕方向绕中心自由转，翻过头顶、倒过来都行。
// OrbitControls 只管缩放、平移和自转（它的旋转到头顶就卡住）
controls.enableRotate = false;
const drag = { x: 0, y: 0, last: null, pointers: new Set() };
renderer.domElement.addEventListener('pointerdown', (e) => {
  drag.pointers.add(e.pointerId);
  const other = e.pointerType === 'mouse' && (e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey);
  if (!controls.enabled || drag.pointers.size > 1 || other) { drag.last = null; return; }
  drag.last = [e.clientX, e.clientY];
  userMoved = true;
  controls.autoRotate = false;
});
addEventListener('pointermove', (e) => {
  if (!drag.last) return;
  const k = (2 * Math.PI) / (renderer.domElement.clientHeight || 1);
  drag.x += (e.clientX - drag.last[0]) * k;
  drag.y += (e.clientY - drag.last[1]) * k;
  drag.last = [e.clientX, e.clientY];
});
const endSpin = (e) => { drag.pointers.delete(e.pointerId); drag.last = null; };
addEventListener('pointerup', endSpin);
addEventListener('pointercancel', endSpin);
const WORLD_UP = new THREE.Vector3(0, 1, 0);
const spinQ = new THREE.Quaternion();
const spinQ2 = new THREE.Quaternion();
const spinRight = new THREE.Vector3();
const spinOffset = new THREE.Vector3();
function applySpin() {
  spinOffset.subVectors(camera.position, controls.target);
  if (Math.abs(drag.x) + Math.abs(drag.y) > 1e-5) {
    // 每帧走掉剩下的四分之一：跟手又顺滑，总转角正好等于拖的距离
    const dx = drag.x * 0.25;
    const dy = drag.y * 0.25;
    drag.x -= dx;
    drag.y -= dy;
    spinRight.crossVectors(camera.up, spinOffset).normalize();
    spinQ.setFromAxisAngle(camera.up, -dx);
    spinQ2.setFromAxisAngle(spinRight, -dy);
    spinQ.multiply(spinQ2);
    spinOffset.applyQuaternion(spinQ);
    camera.up.applyQuaternion(spinQ).normalize();
    camera.position.copy(controls.target).add(spinOffset);
    camera.lookAt(controls.target);
  } else if (!userMoved && camera.up.dot(WORLD_UP) < 0.9999) {
    // 点了“回到全景”：慢慢转回正
    if (camera.up.dot(WORLD_UP) < -0.9) camera.up.add(spinRight.crossVectors(camera.up, spinOffset).normalize().multiplyScalar(0.2));
    camera.up.lerp(WORLD_UP, 0.04).normalize();
  }
}
/** 镜头滑到某个神经元跟前：看它和它连着的那一小团。双击球或在图里找到一件事时用。 */
function flyToNode(n) {
  if (!n) return;
  drag.x = 0; drag.y = 0; drag.last = null;
  userMoved = true; userZoomed = true; controls.autoRotate = false;
  const dir = new THREE.Vector3().subVectors(camera.position, controls.target);
  if (dir.lengthSq() < 1e-6) dir.set(0, 0.2, 1);
  dir.normalize();
  const dist = THREE.MathUtils.clamp(n.r * 14 + 7, 9, 24);
  fly = {
    t0: performance.now(), dur: FLY_MS,
    fromPos: camera.position.clone(), fromTarget: controls.target.clone(),
    toPos: n.pos.clone().addScaledVector(dir, dist), toTarget: n.pos.clone(),
  };
}
function updateFly(now) {
  if (!fly) return;
  const p = Math.min(1, (now - fly.t0) / fly.dur);
  const e = p < 0.5 ? 4 * p * p * p : 1 - (-2 * p + 2) ** 3 / 2;
  camera.position.lerpVectors(fly.fromPos, fly.toPos, e);
  controls.target.lerpVectors(fly.fromTarget, fly.toTarget, e);
  if (p >= 1) fly = null;
}

const depth = shared.uDepth;
// 镜头飞行（找一件事 / 双击球）：从现在的机位平滑滑到目标球旁边
let fly = null;
const FLY_MS = 900;
const firingGlow = makeGlow(0xff7a45);
const restingGlow = makeGlow(0xb9ccff, 0.75);
// 所有隧道合成一批画：几千条也只要两次绘制
const axons = makeAxonBatch();
scene.add(...axons.meshes);
// 胞体、光晕也各合成一批
const somas = makeSomaBatch();
const halos = makeHaloBatch();
scene.add(...somas.meshes, halos.mesh);
const dendriteBatch = makeDendriteBatch(scene); // 树突也合批：每 128 个神经元一块

// 辉光：这是“发光的神经”观感的主要来源。太卡时自动关掉
// 默认的离屏缓冲没有抗锯齿，细树突会断成虚线，所以要多重采样
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const BLOOM_STRENGTH = 0.42;
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), BLOOM_STRENGTH, 0.4, 0.2);
composer.addPass(bloom);
composer.addPass(new OutputPass());
let useBloom = true;
let slowFrames = 0;

// 背景里飘着的微粒
const dust = (() => {
  const points = [];
  for (let i = 0; i < 320; i++) {
    const p = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize().multiplyScalar(14 + Math.random() * 60);
    points.push(p.x, p.y, p.z);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  return new THREE.Points(geometry, new THREE.PointsMaterial({ color: 0x8fa6d8, size: 0.09, transparent: true, opacity: 0.32, blending: THREE.AdditiveBlending, depthWrite: false }));
})();
scene.add(dust);

// ---------- 状态 ----------
const nodes = new Map();
const links = new Map();
let contacts = [];
let graph = { sources: [], tunnels: [], contacts: [] };
let alpha = 1;
let userMoved = false;
let userZoomed = false;
let selected = null;
let focusSet = new Set(); // 选中聚焦：选中的那个和直接连着的一小团（含它自己）
let focusKind = null; // 只看一类记忆（事实/教训/偏好/原话/知识库）；null = 全部
const pulses = [];
const key = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

const WARM_DECAY = 0.9997; // 每帧，大约半分钟余温减半
const WARM_SHOWN = 0.25;
const DESK_GLOW = 0.12;
// 眼睛会适应：东西越多越密，每一样就看得越暗，叠在一起也不会白成一片。
// 挤在一起的地方各自暗一点（拥挤度在 layout-worker.js 里量）
const TONES = {
  喜: '#f5c542', 怒: '#e5484d', 忧: '#7d93ad', 思: '#9b7ede', 悲: '#3f7fe0', 恐: '#3fb68b', 惊: '#35c9d6',
  羞愧: '#e58fa8', 内疚: '#a8687a', 自豪: '#f0a03c', 感激: '#e8d08a', 孤单: '#5f6f9e', 无聊: '#8a8a8a',
};
let chem = { da: 0.5, ne: 0.5, ach: 0.5, ht: 0.5 };
// 右栏的表格：一行一项，名字 | 条 | 读数。条是灰的；要紧的才变中黄、出事才变红
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0));
function trow(name, value, frac, { en, mid, tone, title, cls } = {}) {
  const row = el('div', undefined, cls ? `tr ${cls}` : 'tr');
  const k = el('span', undefined, 'k');
  k.append(name);
  if (en) k.append(el('span', en, 'en'));
  const bar = el('div', undefined, mid ? 'bar mid' : 'bar');
  const fill = el('i', undefined, tone);
  const f = clamp01(frac);
  if (mid) { fill.style.left = `${Math.min(f, 0.5) * 100}%`; fill.style.width = `${Math.abs(f - 0.5) * 100}%`; }
  else fill.style.width = `${f * 100}%`;
  bar.append(fill);
  row.append(k, bar);
  if (value !== undefined) row.append(el('span', value, 'v'));
  if (title) row.title = title;
  return row;
}
function tline(text, small) {
  const row = el('div', text, 'tr line');
  if (small) row.append(el('small', small));
  return row;
}
const tempty = (text) => el('div', text, 'tr empty');
const pct = (x) => `${Math.round(clamp01(x) * 100)}`;
const signed = (d) => (Math.abs(d) < 0.02 ? '基线' : d > 0 ? `+${d.toFixed(2)}` : d.toFixed(2));
// ---------- 数据动效：数字滚到新值，条从旧长度长到新长度，环转过去 ----------
const motionOK = () => !matchMedia('(prefers-reduced-motion: reduce)').matches && !document.hidden;
function countTo(node, to, { dec = 0, sign = false, from } = {}) {
  if (!node) return;
  const start = from ?? (node.dataset.n !== undefined ? Number(node.dataset.n) : 0);
  node.dataset.n = to;
  const fmt = (x) => {
    const r = Math.abs(x) < 0.5 / 10 ** dec ? 0 : x;
    return `${sign && r > 0 ? '+' : ''}${r.toFixed(dec)}`;
  };
  cancelAnimationFrame(node._raf);
  if (!motionOK() || !Number.isFinite(start) || Math.abs(start - to) < 1e-9) { node.textContent = fmt(to); return; }
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / 700);
    node.textContent = fmt(start + (to - start) * (1 - (1 - p) ** 3));
    if (p < 1) node._raf = requestAnimationFrame(step);
  };
  node._raf = requestAnimationFrame(step);
}
const NUM = /^(\+?)(-?\d+(?:\.\d+)?)(.*)$/;
/** 像 replaceChildren，但同名的行从旧的长度、旧的数接着动过去；新出来的行从 0 长出来 */
function animRows(box, ...rows) {
  const old = new Map();
  for (const r of box.querySelectorAll(':scope > .tr')) {
    const k = r.querySelector('.k');
    const i = r.querySelector('.bar i');
    const v = r.querySelector('.v');
    if (k) old.set(k.textContent, { left: i?.style.left, width: i?.style.width, n: v ? (v.querySelector('.n')?.dataset.n ?? v.textContent.match(NUM)?.[2]) : undefined });
  }
  box.replaceChildren(...rows);
  const moves = [];
  for (const r of rows) {
    if (!(r instanceof Element)) continue;
    const k = r.querySelector('.k');
    const o = k ? old.get(k.textContent) : undefined;
    const i = r.querySelector('.bar i');
    if (i) {
      const target = [i.style.left, i.style.width];
      if (o && o.width !== undefined) { i.style.left = o.left; i.style.width = o.width; } else i.style.width = '0%';
      moves.push([i, target]);
    }
    const v = r.querySelector('.v');
    const m = v && v.textContent.match(NUM);
    if (m) {
      const n = el('span', undefined, 'n');
      v.replaceChildren(n, m[3]);
      const to = Number(m[2]);
      countTo(n, to, { dec: (m[2].split('.')[1] || '').length, sign: m[1] === '+' || to < 0, from: o?.n !== undefined ? Number(o.n) : 0 });
    }
  }
  if (!moves.length) return;
  if (motionOK()) void box.offsetWidth; // 先停在旧长度，下一帧再过渡到新长度
  for (const [i, [left, width]] of moves) { i.style.left = left; i.style.width = width; }
}
const RINGS = Object.fromEntries([...document.querySelectorAll('.ring')].map((r) => [r.dataset.k, r]));

// ---------- 右栏实时真实内核代码流（VS Code Dark+ 配色 + 终端打字动画，只读真实源码） ----------
let kernelLines = [];
let kernelIdx = 0;
let kernelChar = 0;
let kernelTyped = []; // 已打完的历史行
const KERNEL_LINE_H = 19; // 与 style.css 的 .kernel-code 行高一致（11px × 1.72 ≈ 19px）
const kernelVisible = () => {
  const box = $('kernelCode');
  const h = box ? box.clientHeight : 0;
  return h > 40 ? Math.max(8, Math.floor((h - 32) / KERNEL_LINE_H)) : 26;
};
const JS_TOKEN = /(\/\/.*$)|('(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"|`(?:\\.|[^`\\])*`)|\b(if|else|for|of|in|while|return|await|try|catch|throw|continue|break|switch|case)\b|\b(const|let|var|function|async|class|new|this|true|false|null|undefined|typeof)\b|\b([A-Za-z_$][\w$]*)(?=\s*\()|\b(\d+(?:\.\d+)?)\b/g;
function highlightJsLine(text) {
  const frag = document.createDocumentFragment();
  let last = 0;
  let m;
  JS_TOKEN.lastIndex = 0;
  while ((m = JS_TOKEN.exec(text))) {
    if (m.index > last) frag.append(text.slice(last, m.index));
    const cls = m[1] ? 'kc-cm' : m[2] ? 'kc-st' : m[3] ? 'kc-ctl' : m[4] ? 'kc-kw' : m[5] ? 'kc-fn' : 'kc-nm';
    frag.append(el('span', m[0], cls));
    last = JS_TOKEN.lastIndex;
  }
  if (last < text.length) frag.append(text.slice(last));
  return frag;
}
function renderKernelCode() {
  const box = $('kernelCode');
  if (!box || !kernelLines.length) return;
  const vis = kernelVisible();
  const curRow = kernelLines[kernelIdx % kernelLines.length];
  const curPartial = (curRow.text || '').slice(0, kernelChar);
  // 代码行会按宽度折行：多渲染几行逻辑行，容器底部对齐、顶部超出部分自然裁掉（不截断任何一行）
  const shown = [...kernelTyped.slice(-(vis + 12)), { no: curRow.no, text: curPartial, active: true }];
  box.replaceChildren(...shown.map((row) => {
    const div = el('div', undefined, row.active ? 'kc-line active' : 'kc-line');
    const tx = el('span', undefined, 'kc-tx');
    tx.append(highlightJsLine(row.text || ' '));
    if (row.active) tx.append(el('span', '', 'kc-cur'));
    div.append(tx);
    return div;
  }));
}
function pulseKernel() {
  if (!kernelLines.length) return;
  const curRow = kernelLines[kernelIdx % kernelLines.length];
  kernelTyped.push(curRow);
  const cap = Math.max(40, kernelVisible() + 4);
  if (kernelTyped.length > cap) kernelTyped.shift();
  kernelIdx = (kernelIdx + 1) % kernelLines.length;
  kernelChar = 0;
  renderKernelCode();
}
fetch('/api/kernel-feed').then((r) => (r.ok ? r.json() : {})).then((data) => {
  const order = ['memory', 'agent', 'emotion', 'neuro', 'clock', 'sleep'];
  const stripComment = (s) => {
    const raw = String(s || '');
    if (/^\s*\/\//.test(raw)) return '';
    return raw.replace(/\s+\/\/.*$/, '').trimEnd();
  };
  const all = [];
  for (const k of order) {
    if (data && data[k] && Array.isArray(data[k].lines)) {
      for (const row of data[k].lines) {
        const text = stripComment(row && row.text);
        if (text.trim()) all.push({ no: row.no, text });
      }
    }
  }
  kernelLines = all;
  if (kernelLines.length) {
    const init = Math.min(Math.max(16, kernelVisible() - 1), kernelLines.length - 1);
    kernelTyped = kernelLines.slice(0, init);
    kernelIdx = init;
    kernelChar = 0;
    renderKernelCode();
  }
}).catch(() => {});
setInterval(() => {
  if (document.hidden || document.body.classList.contains('view-brain') || !kernelLines.length) return;
  const curRow = kernelLines[kernelIdx % kernelLines.length];
  const len = (curRow.text || '').length;
  if (kernelChar < len) {
    kernelChar = Math.min(len, kernelChar + 2);
  } else {
    kernelTyped.push(curRow);
    const cap = Math.max(40, kernelVisible() + 4);
    if (kernelTyped.length > cap) kernelTyped.shift();
    kernelIdx = (kernelIdx + 1) % kernelLines.length;
    kernelChar = 0;
  }
  renderKernelCode();
}, 48);

// 脑图底部 HUD（神经元 / 基础情绪 / 递质）显示与隐藏开关
if ($('toggleHud') && $('brainHud')) {
  let hudShown = true;
  try { hudShown = localStorage.getItem('brainHud') !== 'off'; } catch {}
  const syncHud = () => {
    $('brainHud').hidden = !hudShown;
    $('toggleHud').classList.toggle('on', hudShown);
    $('toggleHud').setAttribute('aria-pressed', String(hudShown));
  };
  syncHud();
  $('toggleHud').addEventListener('click', () => {
    hudShown = !hudShown;
    try { localStorage.setItem('brainHud', hudShown ? 'on' : 'off'); } catch {}
    syncHud();
  });
}
/** 环形读数：mid 时从正上方往两边转（心境），否则从正上方顺时针转 */
function setRing(k, v, { tone, mid, dec = 0, scale = 100, sign = false } = {}) {
  const r = RINGS[k];
  if (!r) return;
  const arc = r.querySelector('.arc');
  const a = mid ? Math.min(1, Math.abs(v)) * 50 : clamp01(v) * 100;
  arc.style.strokeDasharray = `${a} ${100 - a}`;
  arc.style.strokeDashoffset = mid && v < 0 ? String(a) : '0';
  r.dataset.tone = tone || '';
  countTo(r.querySelector('.n'), Math.round(v * scale * 10 ** dec) / 10 ** dec, { dec, sign });
}
function kpi(id, value, unit, note) {
  const v = $(id);
  const s = String(value);
  if (/^\d+$/.test(s)) {
    let n = v.querySelector('.n');
    if (!n) { n = el('span', undefined, 'n'); v.replaceChildren(n); if (unit) v.append(el('small', unit)); }
    countTo(n, Number(s));
  } else {
    v.replaceChildren(s);
    if (unit) v.append(el('small', unit));
  }
  if (note !== undefined) $(`${id}C`).textContent = note;
}

const CHEM_NAMES = { da: ['多巴胺', 'DA'], ne: ['去甲肾上腺素', 'NE'], ach: ['乙酰胆碱', 'ACH'], ht: ['血清素', '5-HT'] };
// 右栏顶上它的脸：只读真实状态（情绪、心境、精力、递质、睡没睡、在不在说话）
const face = createFace($('face'));
/** 通话时：灯屏按屏幕大小加灯铺满，脸整张在正中 */
function fitCallFace() {
  const box = $('call').querySelector('.call-face');
  const size = face.fit(box.clientWidth, box.clientHeight);
  if (size) Object.assign($('face').style, { width: size.width + 'px', height: size.height + 'px' });
}
// 表情下面的声音条、顶栏的三个小区块：也只跟着真实状态动
const hud = createHud({ wave: $('voiceWave'), line: $('hudLine'), grid: $('hudGrid'), flow: $('hudFlow') });
// 整屏的动画层：它睡着时整屏暗一下。不做装饰性的循环，也不在屏幕边上发光
function fx(kind) {
  const box = $('fx');
  if (!box || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  box.className = '';
  void box.offsetWidth; // 重新触发动画
  box.className = `fx-${kind}`;
}
function renderPsyche(psyche) {
  if (!psyche) return;
  face.setPsyche(psyche);
  const mood = psyche.mood || 0;
  $('moodText').textContent = `${psyche.moodText || '平和'} ${mood >= 0 ? '+' : ''}${mood.toFixed(2)}`;
  kpi('kMood', psyche.moodText || '平和', '', `心境 ${mood.toFixed(2)} · 底色 ${(psyche.moodBase || 0).toFixed(2)}`);
  setRing('mood', mood, { mid: true, dec: 0, scale: 100, sign: true, tone: mood > 0.15 ? 'pass' : mood < -0.5 ? 'bad' : mood < -0.15 ? 'warn' : undefined });
  const notes = [];
  if (psyche.blends && psyche.blends.length) notes.push(el('div', `混着：${psyche.blends.map((b) => `${b.name} ${b.value.toFixed(2)}`).join('、')}`));
  if (psyche.pent && psyche.pent.length) notes.push(el('div', `压着没露出来：${psyche.pent.map((p) => `${p.name} ${p.value.toFixed(2)}`).join('、')}`));
  if (psyche.rumination) notes.push(el('div', `总忍不住想起「${psyche.rumination}」`));
  if (psyche.affect) notes.push(el('div', `身体：${psyche.affect.text} · 精神 ${pct(psyche.affect.energy)}% · 底色 ${(psyche.moodBase || 0).toFixed(2)}`));
  $('moodInfo').replaceChildren(...notes);
  // 精力：困意（醒了多久 + 欠觉 + 昼夜）和脑力疲劳加起来，还剩多少
  const body = psyche.body;
  if (body) {
    const low = body.energy < 0.3 ? 'bad' : body.energy < 0.6 ? 'warn' : undefined;
    setRing('energy', body.energy, { tone: low || 'pass' });
    setRing('sleepy', body.sleepiness, { tone: body.sleepiness > 0.7 ? 'warn' : undefined });
    setRing('strain', body.strain, { tone: body.strain > 0.7 ? 'warn' : undefined });
    animRows($('energy'), ...(body.debtHours >= 0.5 && !document.body.classList.contains('no-fatigue') ? [trow('欠觉', `${body.debtHours}h`, body.debtHours / 8, { tone: 'warn' })] : []));
    $('bodyHour').textContent = `它的钟 ${body.hour} 点`;
    if (document.body.classList.contains('no-fatigue')) kpi('kEnergy', '满血', '', '没开精力与困意');
    else kpi('kEnergy', pct(body.energy), '%', `困意 ${body.sleepiness.toFixed(2)} · 疲劳 ${body.strain.toFixed(2)}${body.debtHours >= 0.5 ? ` · 欠觉 ${body.debtHours}h` : ''}`);
  }
  // 神经递质（已搬到脑图，使用分段圆环显示）
  if (psyche.chem) {
    chem = psyche.chem;
    for (const [k, [name]] of Object.entries(CHEM_NAMES)) {
      const v = psyche.chem[k] ?? 0.5;
      const tone = v >= 0.65 ? 'pass' : v <= 0.35 ? 'warn' : undefined;
      setRing(`chem_${k}`, v, { tone });
      if (RINGS[`chem_${k}`]) RINGS[`chem_${k}`].title = `${name} ${Math.round(v * 100)}%（基线 50%）`;
    }
    $('footChem').replaceChildren(...Object.entries(CHEM_NAMES).map(([k, [, en]]) => el('span', `${en} ${(psyche.chem[k] ?? 0.5).toFixed(2)}`)));
  }
  // 情绪（已搬到脑图，精简只留 4 个基础情绪分段圆环：喜、怒、忧、悲）
  const emotions = psyche.emotions || [];
  const emoMap = Object.fromEntries(emotions.map((e) => [e.name, e.value || 0]));
  for (const name of ['喜', '怒', '忧', '悲']) {
    const v = emoMap[name] || 0;
    const tone = name === '喜' ? (v >= 0.2 ? 'pass' : undefined) : v >= 0.45 ? 'bad' : v >= 0.2 ? 'warn' : undefined;
    setRing(`emo_${name}`, v, { tone });
    if (RINGS[`emo_${name}`]) RINGS[`emo_${name}`].title = `${name} ${pct(v)}%`;
  }
  if (typeof pulseKernel === 'function') pulseKernel('emotion');
  // 在乎的事：它自己的话，越在乎条越长
  const cares = psyche.cares || [];
  animRows($('cares'), ...(cares.length ? cares.map(({ text, weight, valence }) => trow(text, undefined, weight, {
    cls: 'wide', title: `${text}\n在乎 ${pct(weight)}% · ${valence > 0.3 ? '多半让它好受' : valence < -0.3 ? '多半让它难受' : '好受难受都有过'}`,
  })) : [tempty('还没有：等它为什么事动过情')]));
  // 想要的：被经历勾起来的；不想再遇到的写在前面
  const wants = psyche.wants || [];
  animRows($('wants'), ...(wants.length ? wants.map(({ text, weight, sign, got, word }) => trow(`${sign < 0 ? '不想再：' : ''}${text}`, undefined, weight, {
    cls: 'wide', tone: sign < 0 ? 'bad' : undefined, title: `${word} · 强度 ${pct(weight)}%${got ? ` · 得到过 ${got} 次` : ''}`,
  })) : [tempty('还没有：等哪件事勾起它想要什么')]));
  // 性格：没有维度，只有它自己认出的“我……”和它最常用的做法
  const self = psyche.self || [];
  const habits = psyche.habits || [];
  const rows = [
    ...self.map(({ text, confidence }) => tline(text, `把握 ${pct(confidence)}%`)),
    ...(habits.length ? [tline(`常这么做：${habits.map((h) => `${h.name} ${pct(h.share)}%`).join('、')}`)] : []),
  ];
  $('traits').replaceChildren(...(rows.length ? rows : [tempty('还没成形：它是什么样的人，要等它自己从经历里认出来')]));
}
// 脑区名字：默认显示，按一下隐藏
$('toggleRegions').onclick = () => {
  const shown = !stage.classList.toggle('hide-regions');
  $('toggleRegions').setAttribute('aria-pressed', shown);
  $('toggleRegions').classList.toggle('on', shown);
};

// ---------- 它自己的钟 ----------
function renderClock(c) {
  if (!c) return;
  const noFatigue = c.fatigue === false; // 没开精力与困意：不显示困意、疲劳
  if (noFatigue !== document.body.classList.contains('no-fatigue')) {
    document.body.classList.toggle('no-fatigue', noFatigue);
    if (noFatigue) kpi('kEnergy', '满血', '', '没开精力与困意');
  }
  const state = c.asleep ? '睡着了' : c.tired ? `醒了 ${c.awake}，困了` : `醒了 ${c.awake}`;
  const cut = c.reading.lastIndexOf(' ');
  $('clockTime').replaceChildren(...(cut > 0 ? [el('span', c.reading.slice(0, cut + 1), 'd'), c.reading.slice(cut + 1)] : [c.reading]));
  $('clockSub').textContent = `ITS CLOCK // ${state}`;
  $('clock').title = `它和你活在同一个时间里。真正在场 ${c.lived}，从第一次醒来过了 ${c.real}`;
  $('footAwake').textContent = c.asleep ? 'ASLEEP · 睡着' : `AWAKE ${c.awake}`;
}

// ---------- 手边：放下的事，相关的记忆一直微微亮着 ----------
let deskNear = new Set();
function renderDesk(list = []) {
  deskNear = new Set(list.flatMap((d) => d.near));
  $('deskTitle').textContent = list.length ? `手边 ${list.length}` : '手边';
  $('deskItems').replaceChildren(...(list.length
    ? list.map((d) => tline(d.text, d.note ? `后来想到：${d.note}` : `${d.ago}${d.promised ? '答应你的，还没做' : '放下'}`))
    : [tempty('空着')]));
}

// ---------- 控制台读数：顶栏、KPI、神经元格子、脑区列表、经过 ----------
const lit = new Map(); // 神经元 id → 最近一次在事件里亮起的时间
const LIT_MS = 60000;
function markLit(ids) {
  const now = Date.now();
  for (const id of ids) lit.set(id, now);
  if (ids.length) hud.pulse(ids.length);
  renderCells();
}
const hms = (d = new Date()) => d.toTimeString().slice(0, 8);
let evCount = 0;
let alertCount = 0;
function logEvent(tag, text, err = false, at = null) {
  if (err) { face.flash('error'); sfx('error'); }
  const box = $('evlog');
  const none = box.querySelector('.none');
  if (none) none.remove();
  const row = el('div', undefined, err ? 'err' : undefined);
  row.append(el('time', hms(at ? new Date(at) : undefined)), el('b', tag), el('span', text));
  row.title = text;
  const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 40;
  box.append(row);
  while (box.children.length > 200) box.firstChild.remove();
  if (atBottom) box.scrollTop = box.scrollHeight;
  $('evCount').textContent = String(++evCount).padStart(3, '0');
  if (err) {
    alertCount++;
    $('topAlert').hidden = false;
    $('topAlertN').textContent = String(alertCount).padStart(2, '0');
    $('footAlert').hidden = false;
    $('footAlert').textContent = `ALERT ${alertCount} · ${text.slice(0, 40)}`;
  }
}
$('evlog').append(el('div', '还没有动静', 'none'));
addEventListener('pointerdown', (e) => {
  const b = e.target.closest && e.target.closest('button, .button');
  if (!b || b.disabled || !motionOK()) return;
  b.classList.add('hit');
}, { capture: true });
addEventListener('animationend', (e) => { if (e.animationName === 'hit') e.target.classList.remove('hit'); });
// 点顶栏的出错计数：看经过，计数清零
$('topAlert').onclick = () => {
  setStateTab('log');
  setSummary(true);
  const last = $('evlog').querySelector('.err:last-of-type') || $('evlog').lastElementChild;
  if (last) last.scrollIntoView({ block: 'nearest' });
  alertCount = 0;
  $('topAlert').hidden = true;
  $('footAlert').hidden = true;
};
// 神经元格子：一格一个，越清楚越活跃越亮；刚在事件里亮过的、手边相关的是红的
const CELLS = 240;
function renderCells() {
  const all = graph.sources || [];
  const list = all.length > CELLS ? [...all].sort((a, b) => brightOf(b) - brightOf(a)).slice(0, CELLS) : all;
  const now = Date.now();
  for (const [id, t] of lit) if (now - t > LIT_MS) lit.delete(id);
  let hot = 0;
  const cells = list.map((src) => {
    const i = document.createElement('i');
    const b = brightOf(src);
    const r = lit.has(src.id) || deskNear.has(src.id);
    if (r) hot++;
    i.className = r ? 'r' : b > 0.6 ? 'b' : b > 0.25 ? 'a' : '';
    i.title = src.title;
    return i;
  });
  $('cells').replaceChildren(...(cells.length ? cells : [el('span', 'NO NEURON // 还没有记忆', 'none')]));
  $('litCount').textContent = all.length ? `${hot} 亮 / ${all.length}` : '';
}
setInterval(() => { if (!document.hidden && lit.size) renderCells(); }, 5000);
// 脑区列表（脑图视图的左栏）：点一下只看这个区
function renderRegions() {
  const counts = new Map();
  for (const src of graph.sources || []) if (src.region) counts.set(src.region, (counts.get(src.region) || 0) + 1);
  const keys = Object.keys(regionInfo).sort((a, b) => (regionInfo[a].order ?? 0) - (regionInfo[b].order ?? 0));
  for (const r of counts.keys()) if (!keys.includes(r)) keys.push(r);
  $('regionList').replaceChildren(...keys.map((r) => {
    const info = regionInfo[r];
    const n = counts.get(r) || 0;
    const b = el('button', undefined, 'region-row');
    b.type = 'button';
    b.append(el('span', undefined, 'sq'), info ? info.name : r, el('small', String(n)));
    b.title = info ? `${info.name} · ${info.role}${n ? '' : '（还没有记忆）'}` : r;
    b.setAttribute('aria-pressed', String(focusRegion === r));
    b.disabled = !n;
    b.onclick = () => setFocusRegion(focusRegion === r ? null : r);
    const li = el('li');
    li.append(b);
    return li;
  }));
  renderKinds();
}
// 记忆类型（KINDS）：事实 / 教训 / 偏好 / 原话 / 知识库，和 17 记忆管理同一个口径。点一类只看这一类
const KIND_LIST = [['fact', '事实'], ['lesson', '教训'], ['preference', '偏好'], ['msg', '原话'], ['doc', '知识库']];
function renderKinds() {
  const box = $('kindList');
  if (!box) return;
  const counts = new Map();
  for (const s of graph.sources || []) if (!s.shell) counts.set(s.mkind || 'fact', (counts.get(s.mkind || 'fact') || 0) + 1);
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const rows = [['', '全部', total], ...KIND_LIST.map(([k, name]) => [k, name, counts.get(k) || 0])];
  box.replaceChildren(...rows.map(([k, name, n]) => {
    const b = el('button', undefined, 'region-row kind-row');
    b.type = 'button';
    b.append(el('span', undefined, 'sq'), name, el('small', String(n)));
    b.title = k ? `只看「${name}」这一类记忆${n ? '' : '（还没有）'}` : '看全部记忆';
    b.setAttribute('aria-pressed', String((focusKind || '') === k));
    b.disabled = !!k && !n;
    b.onclick = () => setFocusKind((focusKind || '') === k ? null : (k || null));
    const li = el('li');
    li.append(b);
    return li;
  }));
}
/** 只看某一类记忆（再点一次恢复全部）。 */
function setFocusKind(k) {
  focusKind = k || null;
  alpha = Math.max(alpha, 0.8);
  renderKinds();
}
function renderCounts(next) {
  const S = next.sources.length;
  const T = next.tunnels.length;
  const C = next.cache.length;
  $('topMem').textContent = S;
  $('topTunnels').textContent = T;
  $('topThoughts').textContent = C;
  kpi('kMem', S, '', [next.forgotten ? `忘了 ${next.forgotten}` : '', next.lastChatAgo ? `上次聊天 ${next.lastChatAgo}` : ''].filter(Boolean).join(' · ') || '一件一事');
  kpi('kTun', T, '', `${(next.contacts || []).length} 处贴合`);
  kpi('kTho', C, '', next.sleeping ? '睡着，正在整理' : '还没整理进记忆');
  $('readout').replaceChildren(...[['NODES', S], ['LINKS', T], ['THOUGHTS', C]].map(([k, v]) => { const sp = el('span', k); sp.append(el('b', String(v))); return sp; }));
  $('pageMeta').textContent = `MEM ${S} · TUN ${T}`;
  renderRegions();
  renderCells();
}

// 本子、图片、资料三页（pages.js）
const { renderNotebook, renderGalleryButton, refreshFiles } = setupPages({ api, el, addMessage, addNotice, isDoc: (name) => DOC_RE.test(name) });

// ---------- 思绪缓存：飘在周围的光点 ----------
const thoughts = new Map();
const fates = new Map();
const thoughtGeo = new THREE.SphereGeometry(1, 10, 8);
const sceneCenter = new THREE.Vector3();
let sceneReach = 6;
let spin = 0;
let asleep = false;
function setSleeping(value) {
  asleep = !!value;
  face.setAsleep(asleep);
  hud.setAsleep(asleep);
  document.body.classList.toggle('asleep', asleep);
  stage.classList.toggle('sleeping', asleep);
  renderState();
}
// 它现在是什么状态，一眼能看到
// 工作模式：要它整理资料、写文档时才打开（按钮在输入栏）
let working = false;
const WORK_HINT = '说说要整理什么、写什么，可以附上文件…';
let busyAlone = false;
function renderState() {
  const state = asleep ? 'asleep' : busyAlone ? 'free' : 'awake';
  $('state').dataset.state = state;
  $('state').textContent = { asleep: '睡着了', free: '在做自己的事', awake: '醒着' }[state];
  $('stateEn').textContent = { asleep: 'ASLEEP', free: 'BUSY', awake: 'AWAKE' }[state];
  $('stateDot').classList.toggle('off', state === 'asleep');
  $('input').placeholder = asleep ? '它在睡觉，发消息会叫醒它…' : working ? WORK_HINT : '和它说点什么…';
}
function syncThoughts(list) {
  const live = new Set(list.map((t) => t.id));
  for (const [id, t] of thoughts) {
    if (!live.has(id) && !t.leaving) {
      t.leaving = fates.get(id) || {};
      t.life = 1;
      fates.delete(id);
    }
  }
  for (const data of list) {
    let t = thoughts.get(data.id);
    if (!t) {
      const mesh = new THREE.Mesh(thoughtGeo, new THREE.MeshBasicMaterial({ color: 0xa8a8a8, transparent: true }));
      scene.add(mesh);
      t = { mesh, dir: seedVector(), far: 0.9 + Math.random() * 0.35, scale: 0 };
      thoughts.set(data.id, t);
    }
    t.data = data;
    if (data.tone) t.mesh.material.color.set(TONES[data.tone]);
  }
}
const spot = new THREE.Vector3();
function updateThoughts(dt) {
  sceneCenter.set(0, 0, 0);
  sceneReach = 6;
  if (nodes.size) {
    for (const n of nodes.values()) sceneCenter.add(n.pos);
    sceneCenter.divideScalar(nodes.size);
    for (const n of nodes.values()) sceneReach = Math.max(sceneReach, n.pos.distanceTo(sceneCenter) + n.r);
  }
  spin += dt * (asleep ? 0.45 : 0.05);
  for (const [id, t] of thoughts) {
    if (t.leaving) {
      t.life -= dt * 1.2;
      const target = nodes.get(t.leaving.target);
      if (target) t.mesh.position.lerp(target.pos, Math.min(1, dt * 4));
      t.mesh.material.opacity = Math.max(0, t.life);
      if (t.life <= 0) {
        scene.remove(t.mesh);
        t.mesh.material.dispose();
        thoughts.delete(id);
      }
      continue;
    }
    spot.copy(t.dir).applyAxisAngle(up, spin).multiplyScalar(sceneReach * 1.1 * t.far).add(sceneCenter);
    t.mesh.position.lerp(spot, Math.min(1, dt * 3));
    t.scale += (0.07 + 0.16 * t.data.activity - t.scale) * Math.min(1, dt * 4);
    t.mesh.scale.setScalar(t.scale);
    t.mesh.material.opacity = 0.35 + 0.65 * t.data.activity;
  }
}

function seedVector() {
  return new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
}

/** 隧道按真实时间从一头长到另一头：0 刚冒头，1 长通了。 */
function reachOf(t) {
  if (!t.grow) return 1;
  return Math.min(1, Math.max(0, (Date.now() - t.grow.start) / (t.grow.end - t.grow.start)));
}

// 存得越多，树突越多
const branchesFor = (s) => Math.round(Math.min(26, 5 + s.fragments * 2 + Math.cbrt(s.chars) * 1.2) * 0.6);

const SKILL_GLOW = 0xf0b45a;
// 学来的四种神经元：各有自己的光和记号。信念、心得、自我越有把握越亮；没弄明白的空缺一明一暗
const KIND_LOOK = {
  lesson: { glow: 0x7fe0b0, mark: '◆' },
  belief: { glow: 0xb59cff, mark: '◇' },
  gap: { glow: 0xffffff, mark: '？' },
  self: { glow: 0xffe7a8, mark: '◎' },
};
const FADED_GLOW = 0x666666;

// 脑区的位置是长出来的：第一个区在中间，之后每个区按出现的先后，从它长出来的那个区旁边鼓出来。
// 方向由区名定（所以每次打开都一样），兄弟区按黄金角错开；区越大，离得越远
let regionInfo = {};
let regionAnchors = {};
const regionLabels = new Map();
const anchorVec = new THREE.Vector3();
function hash01(text, salt) {
  let h = 2166136261 ^ salt;
  for (const ch of text) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return ((h >>> 0) % 100000) / 100000;
}
// 神经元之间的疏密：最小间距、斥力、隧道长度、脑区大小一起放大
const SPREAD = 1.5;
const SOMA_SCALE = 0.6; // 胞体（数据源）画出来的大小，只影响显示，不影响排布间距
function developRegions(info, sources) {
  const counts = {};
  for (const s of sources) if (s.region) counts[s.region] = (counts[s.region] || 0) + 1;
  const size = (r) => (2 + 2.2 * Math.cbrt(counts[r] || 1)) * SPREAD;
  const born = Object.entries(info).filter(([, r]) => Number.isFinite(r.order)).sort((a, b) => a[1].order - b[1].order);
  const anchors = {};
  const kids = {};
  for (const [r, meta] of born) {
    const parent = meta.from && anchors[meta.from] ? meta.from : null;
    if (!parent) { anchors[r] = new THREE.Vector3(); continue; }
    const k = kids[parent] = (kids[parent] || 0) + 1;
    const theta = hash01(r, 1) * Math.PI * 2 + k * 2.39996;
    const phi = Math.acos(1.6 * hash01(r, 2) - 0.8);
    const dir = new THREE.Vector3(Math.sin(phi) * Math.cos(theta), Math.cos(phi), Math.sin(phi) * Math.sin(theta));
    anchors[r] = anchors[parent].clone().addScaledVector(dir, size(parent) + size(r));
  }
  regionAnchors = anchors;
}
function regionAnchor(region, out) {
  const a = regionAnchors[region];
  return a ? out.copy(a) : out.set(0, 0, 0);
}
// 亮度：内容越清楚、细胞越活跃越亮；空壳几乎是黑的
const brightOf = (s) => (s.shell ? 0.03 : s.clarity * (0.3 + 0.7 * (s.vigor ?? 1)));
// 隧道：越久没用越暗，沉寂的只剩一点点
const tunnelBright = (t) => (t.dormant ? 0.12 : 0.3 + 0.7 * Math.exp(-(t.idleDays || 0) / 14));

// ---- 搬家：一团光沿着弧线从旧神经元飞到新位置，留下一串尾巴，落地时散开一圈 ----
const moves = [];
const movedFrom = new Map();
function queueMove(from, to) {
  movedFrom.set(to, from);
  moves.push({ from, to, queued: performance.now(), delay: moves.length * 700, start: null });
}
const MOVE_MS = 1800;
const moveTmp = new THREE.Vector3();
function updateMoves(now) {
  for (let i = moves.length - 1; i >= 0; i--) {
    const m = moves[i];
    const a = nodes.get(m.from); const b = nodes.get(m.to);
    if (!m.start) {
      if (now - m.queued > 15000) { moves.splice(i, 1); continue; }
      if (!a || !b || now - m.queued < m.delay) continue;
      m.start = now;
      m.comet = new THREE.Sprite(makeGlow(0xffffff, 1));
      m.trail = Array.from({ length: 18 }, (_, k) => new THREE.Sprite(makeGlow(0xdfe8ff, 0.7 * (1 - k / 18))));
      m.history = [];
      scene.add(m.comet, ...m.trail);
      a.active = 1;
    }
    if (!m.burst && (!a || !b)) { m.start = now - MOVE_MS; }
    const p = Math.min(1, (now - m.start) / MOVE_MS);
    if (p < 1 && a && b) {
      const e = p < 0.5 ? 2 * p * p : 1 - (-2 * p + 2) ** 2 / 2;
      const lift = a.pos.distanceTo(b.pos) * 0.3 * Math.sin(Math.PI * e);
      moveTmp.lerpVectors(a.pos, b.pos, e);
      moveTmp.y += lift;
      m.comet.position.copy(moveTmp);
      m.comet.scale.setScalar(2.2 + 0.6 * Math.sin(now / 90));
      m.history.unshift(moveTmp.clone());
      m.history.length = Math.min(m.history.length, 40);
      m.trail.forEach((t, k) => {
        const at = m.history[Math.min(m.history.length - 1, k * 2)];
        t.position.copy(at);
        t.scale.setScalar(1.6 * (1 - k / 18));
      });
      a.active = Math.max(a.active, 1 - e); // 旧的那个慢慢暗下去
      continue;
    }
    if (!m.burst) {
      scene.remove(m.comet, ...m.trail);
      m.comet.material.dispose();
      m.trail.forEach((t) => t.material.dispose());
      m.burst = new THREE.Sprite(makeGlow(0xffffff, 1));
      if (b) { m.burst.position.copy(b.pos); b.active = 1; }
      scene.add(m.burst);
      m.burstAt = now;
    }
    const q = (now - m.burstAt) / 800;
    if (q >= 1) {
      scene.remove(m.burst);
      m.burst.material.dispose();
      moves.splice(i, 1);
      movedFrom.delete(m.to);
      continue;
    }
    if (b) m.burst.position.copy(b.pos);
    m.burst.scale.setScalar(2 + 9 * q);
    m.burst.material.opacity = 1 - q;
  }
}
const kindMark = (s) => (s.kind === 'gap' && !s.open ? '✓' : KIND_LOOK[s.kind].mark);
function kindGlow(s, now) {
  if (s.kind === 'gap') return s.open ? 1.3 + 0.7 * Math.sin(now / 500) : 0.6;
  if (s.doubted || s.outdated) return 0.5;
  return 0.6 + 1.4 * (s.confidence ?? 0.5);
}

function learnedText(next) {
  const l = next.learned || {};
  const parts = [['心得', l.lesson], ['信念', l.belief], ['空缺', l.gap], ['自我', l.self]].filter(([, n]) => n).map(([k, n]) => `${k} ${n}`);
  return parts.length ? ` · ${parts.join(' · ')}` : '';
}

/** 右栏 VOICE 条下面：正在干什么（常驻展示具体动态，不再只闪一下或只显示睡觉/休息） */
let lastDoingText = '';
function idleDoingText() {
  if (asleep) return '正在睡觉 · 整理记忆与巩固隧道';
  const deskN = graph && Array.isArray(graph.desk) ? graph.desk.length : 0;
  const cacheN = graph && Array.isArray(graph.cache) ? graph.cache.length : 0;
  const att = graph && graph.attention && graph.attention.on ? String(graph.attention.on).slice(0, 14) : '';
  if (att) return `醒着 · 心里挂念着「${att}」`;
  if (deskN) return `醒着 · 手边放着 ${deskN} 件事，等你开口`;
  if (cacheN) return `醒着 · 脑里有 ${cacheN} 个新念头，留意着你`;
  return '醒着 · 留意着你，随时可以聊';
}
function renderDoing(text) {
  const clean = String(text || '').trim();
  lastDoingText = clean;
  const isSleep = asleep || /睡/.test(clean);
  const isRest = !clean || /^在休息/.test(clean);
  face.setBusy(clean && !isRest ? clean : '');
  hud.setThinking(!!(clean && !isRest && !isSleep));
  const box = $('doing');
  if (!box) return;
  box.hidden = false;
  box.dataset.state = isSleep ? 'sleep' : (clean && !isRest) ? 'active' : 'idle';
  const shown = clean ? (/^(正|在|准备|刚)/.test(clean) ? (clean.startsWith('在') ? `正${clean}` : clean) : `正在${clean}`) : idleDoingText();
  const label = box.querySelector('.doing-text') || box.querySelector('span:last-child');
  if (label) { label.textContent = shown; label.title = shown; }
}
// ---------- 收图：打开时拿整张，之后只收变了的 ----------
// 隧道传过来是短数组 [a, b, 长度, 宽度, 方向, 标记, 用过几次, 上次用的时刻, 正在长]；
// 几天没用、每次读多少字按现在的时间和宽度现算，所以不变的隧道不用再传。
const DAY_MS = 86400000;
let graphSeq = -1;
let serverSkew = 0; // 服务器时钟 - 本机时钟
let charsPerWidth = 400;
const TunnelProto = {
  get idleDays() { return this.since ? Math.max(0, (Date.now() + serverSkew - this.since) / DAY_MS) : 0; },
  get bandwidth() { return Math.round(this.width * charsPerWidth); },
};
function unpackTunnel(r) {
  const t = Object.create(TunnelProto);
  t.a = r[0]; t.b = r[1]; t.length = r[2]; t.width = r[3]; t.dir = r[4];
  t.dormant = !!(r[5] & 1); t.settled = !(r[5] & 2); t.uses = r[6]; t.since = r[7] || 0; t.grow = r[8] || undefined;
  return t;
}
function graphClock(g) {
  if (g.now) serverSkew = g.now - Date.now();
  if (g.cpw) charsPerWidth = g.cpw;
}
/** 整张图（打开时，或者漏收了一段之后重新拿）。 */
function loadGraph(full) {
  graphClock(full);
  graphSeq = full.seq ?? -1;
  if (full.packed) full.tunnels = full.tunnels.map(unpackTunnel);
  applyGraph(full);
}
let refetching = false;
async function refetchGraph() {
  if (refetching) return;
  refetching = true;
  try { loadGraph(await api('/api/graph')); } catch { /* 下一次变化再说 */ } finally { refetching = false; }
}
/** 变了的那一点：并进手上的图，只重画变了的。 */
function applyGraphDelta(d) {
  if (graphSeq < 0 || d.seq <= graphSeq) return; // 整张图还没到，或者这段已经包含在手上的图里
  if (d.prev > graphSeq) { refetchGraph(); return; } // 中间漏了一段
  graphClock(d);
  graphSeq = d.seq;
  const sources = new Map(graph.sources.map((s) => [s.id, s]));
  for (const id of d.gone) sources.delete(id);
  for (const s of d.sources) sources.set(s.id, s);
  const tunnels = new Map(graph.tunnels.map((t) => [key(t.a, t.b), t]));
  for (const k of d.cut) { const [a, b] = k.split('|'); tunnels.delete(key(a, b)); }
  const changed = d.tunnels.map(unpackTunnel);
  for (const t of changed) tunnels.set(key(t.a, t.b), t);
  const next = { ...d.base, sources: [...sources.values()], tunnels: [...tunnels.values()] };
  applyGraph(next, { sources: new Set(d.sources.map((s) => s.id)), gone: d.gone, tunnels: changed, cut: d.cut.map((k) => { const [a, b] = k.split('|'); return key(a, b); }) });
}
/** dirty 为空时整张对一遍；有 dirty 时只碰变了的神经元和隧道。 */
function applyGraph(next, dirty = null) {
  if (PERF) return applyGraphLite(next);
  graph = next;
  const firstGraph = !savedLayout;
  if (firstGraph) loadLayout(next.born);
  let restored = 0;
  if ('sound' in next) setSound(next.sound);
  renderDoing(next.doing || '');
  regionInfo = next.regions || {};
  developRegions(regionInfo, next.sources); // 先算好各区长在哪，新神经元才知道往哪长
  contacts = next.contacts;
  let reshaped = false; // 多了或少了神经元、隧道：要重新排一排
  let regrown = false; // 只是大小变了：轻轻排一下
  const live = dirty ? null : new Set(next.sources.map((s) => s.id));
  const dropped = dirty ? dirty.gone.filter((id) => nodes.has(id)) : [...nodes.keys()].filter((id) => !live.has(id));
  for (const id of dropped) {
    const n = nodes.get(id);
    {
      reshaped = true;
      scene.remove(n.mesh);
      dendriteBatch.remove(n.dendrites);
      somas.remove(n.mesh);
      halos.remove(n.halo);
      dropSkin(n);
      n.dendrites.geometry.dispose();
      n.dendrites.material.dispose();
      labelSizes.unobserve(n.label);
      n.label.remove();
      nodes.delete(id);
      if (selected && selected.id === id) closeInspector();
    }
  }
  for (const s of next.sources) {
    let n = nodes.get(s.id);
    if (n && dirty && !dirty.sources.has(s.id)) continue; // 没变的不用重画
    if (!n) {
      // 新球从相连的球身上长出来；集群里的新神经元贴着旁边那个长出来
      const touch = next.contacts.find(([a, b]) => (a === s.id && nodes.has(b)) || (b === s.id && nodes.has(a)));
      const edge = next.tunnels.find((t) => (t.a === s.id && nodes.has(t.b)) || (t.b === s.id && nodes.has(t.a)));
      const parent = touch ? nodes.get(touch[0] === s.id ? touch[1] : touch[0]) : edge && nodes.get(edge.a === s.id ? edge.b : edge.a);
      const origin = movedFrom.has(s.id) && nodes.get(movedFrom.get(s.id));
      const kept = savedLayout.get(s.id);
      if (kept) restored++;
      const pos = kept ? kept.clone() : origin ? origin.pos.clone().add(seedVector().multiplyScalar(0.3))
        : parent ? parent.pos.clone().add(seedVector().multiplyScalar(parent.r * 0.5))
          : s.region ? regionAnchor(s.region, new THREE.Vector3()).add(seedVector()) : seedVector().multiplyScalar(nodes.size ? 8 : 0);
      const mesh = somas.add(s.id);
      mesh.userData.id = s.id;
      const dendrites = dendriteBatch.add(s.id, branchesFor(s), !calm);
      const halo = halos.add(0xb9ccff, 0.2);
      scene.add(mesh);
      const label = document.createElement('div');
      label.className = 'label';
      $('labels').append(label);
      labelSizes.observe(label);
      n = { id: s.id, mesh, dendrites, halo, label, pos, vel: new THREE.Vector3(), r: 0.01, target: s.radius, active: 0 };
      nodes.set(s.id, n);
      reshaped = true;
    }
    if (Math.abs(n.target - s.radius) > 0.05 * Math.max(n.target, 0.1)) regrown = true;
    n.target = s.radius;
    n.data = s;
    n.label.textContent = s.shell ? '' : s.kind ? `${kindMark(s)} ${s.title}` : s.title;
    n.label.dataset.kind = s.kind ? (s.doubted || s.outdated ? 'faded' : s.kind) : '';
    const u = n.mesh.material.uniforms;
    if (s.tone) u.uTone.value.set(TONES[s.tone.name]);
    u.uToneAmount.value = s.tone ? 0.35 + 0.6 * s.tone.strength : 0;
    n.bright = brightOf(s);
    u.uClarity.value = n.bright;
    growDendrites(n.dendrites, s.id, branchesFor(s));
    shapeSoma(n.mesh, s.id, branchesFor(s));
    const d = n.dendrites.material.uniforms;
    d.uClarity.value = n.bright;
    d.uToneAmount.value = u.uToneAmount.value * 0.8;
    d.uTone.value.copy(u.uTone.value);
    if (s.tone) n.halo.material.color.copy(u.uTone.value);
    // 练熟的：琥珀色的光，标签也换色
    if (s.skill) n.halo.material.color.set(SKILL_GLOW);
    else if (!s.tone) n.halo.material.color.set(0xb9ccff);
    if (s.kind) n.halo.material.color.set(s.doubted || s.outdated ? FADED_GLOW : KIND_LOOK[s.kind].glow);
    n.label.classList.toggle('skill', !!s.skill);
  }
  renderPsyche(next.psyche);
  renderDesk(next.desk);
  renderNotebook(next.notebook);
  renderGalleryButton(next.drawings);
  busyAlone = !!next.free;
  renderClock(next.clock);
  const liveLinks = dirty ? null : new Set();
  for (const t of dirty ? dirty.tunnels : next.tunnels) {
    const k = key(t.a, t.b);
    if (liveLinks) liveLinks.add(k);
    let l = links.get(k);
    if (!l) {
      const shape = axonShapeFor(k);
      const mesh = axons.add(shape);
      l = { mesh, shape, grow: 0, active: 0, shownWidth: t.width };
      links.set(k, l);
      reshaped = true;
    }
    l.data = t;
  }
  const kept = dirty && new Set(dirty.tunnels.map((t) => key(t.a, t.b)));
  const cutLinks = dirty ? dirty.cut.filter((k) => links.has(k) && !kept.has(k)) : [...links.keys()].filter((k) => !liveLinks.has(k));
  for (const k of cutLinks) {
    const l = links.get(k);
    {
      reshaped = true;
      axons.remove(l.mesh);
      if (l.tip) scene.remove(l.tip);
      l.mesh.material.dispose();
      links.delete(k);
    }
  }
  inhibitors = next.inhibitors || [];
  inhibitions = next.inhibitions || [];
  syncInhibitors();
  if (firstGraph && next.sources.length && restored >= next.sources.length * 0.9) alpha = 0.1; // 几乎都是摆好的：只轻轻理一理
  else if (reshaped) alpha = Math.max(alpha, 0.8);
  else if (regrown) alpha = Math.max(alpha, 0.15);
  sendLayout();
  $('stats').textContent = next.sources.length || next.cache.length
    ? `${next.sleeping ? '睡眠中 · ' : ''}${next.sources.length} 个数据源 · ${next.tunnels.length} 条隧道 · ${next.contacts.length} 处贴合 · ${next.cache.length} 个念头${next.forgotten ? ` · 忘了 ${next.forgotten} 件事` : ''}${learnedText(next)}${next.lastChatAgo ? ` · 上次聊天 ${next.lastChatAgo}` : ''}`
    : '';
  renderCounts(next);
  const empty = next.sources.length === 0 && next.cache.length === 0;
  $('tools').hidden = empty;
  syncThoughts(next.cache);
  setSleeping(next.sleeping);
  if (selected) {
    focusSet = computeFocusSet();
    syncFocusPill();
    refreshInspector();
  }
}
/** 低性能模式：不建网，只更新聊天旁边看得见的那些 */
function applyGraphLite(next) {
  graph = next;
  if ('sound' in next) setSound(next.sound);
  renderDoing(next.doing || '');
  regionInfo = next.regions || {};
  contacts = next.contacts;
  renderPsyche(next.psyche);
  renderDesk(next.desk);
  renderNotebook(next.notebook);
  renderGalleryButton(next.drawings);
  busyAlone = !!next.free;
  renderClock(next.clock);
  inhibitors = next.inhibitors || [];
  inhibitions = next.inhibitions || [];
  $('stats').textContent = next.sources.length || next.cache.length
    ? `${next.sleeping ? '睡眠中 · ' : ''}${next.sources.length} 个数据源 · ${next.tunnels.length} 条隧道 · ${next.cache.length} 个念头${next.forgotten ? ` · 忘了 ${next.forgotten} 件事` : ''}${learnedText(next)}${next.lastChatAgo ? ` · 上次聊天 ${next.lastChatAgo}` : ''}`
    : '';
  renderCounts(next);
  const empty = next.sources.length === 0 && next.cache.length === 0;
  $('tools').hidden = empty;
  setSleeping(next.sleeping);
}

// ---------- 布局：隧道的可见长度 = 它的长度值，贴合的球表面相接 ----------
const delta = new THREE.Vector3();

// 布局在后台线程里算（layout-worker.js）：画面每帧照常画，算好一步就把新位置拿回来
const layoutWorker = PERF ? { postMessage() {} } : new Worker('/assets/2.3.38-e673d22097edcda508db/layout-worker.js');
let layoutOrder = []; // 交给后台的神经元，按这个顺序对应数组
let layoutVersion = 0;
let layoutBusy = false;
let layoutMoved = false; // 上次存下摆放之后，球动过没有
function sendLayout() {
  layoutOrder = [...nodes.values()];
  const index = new Map(layoutOrder.map((n, i) => [n.id, i]));
  const pos = new Float64Array(layoutOrder.length * 3);
  const anchors = new Float64Array(layoutOrder.length * 3);
  const hasAnchor = new Uint8Array(layoutOrder.length);
  layoutOrder.forEach((n, i) => {
    pos[i * 3] = n.pos.x; pos[i * 3 + 1] = n.pos.y; pos[i * 3 + 2] = n.pos.z;
    if (n.data && n.data.region) {
      regionAnchor(n.data.region, anchorVec);
      anchors[i * 3] = anchorVec.x; anchors[i * 3 + 1] = anchorVec.y; anchors[i * 3 + 2] = anchorVec.z;
      hasAnchor[i] = 1;
    }
  });
  const rows = [];
  for (const l of links.values()) {
    const ia = index.get(l.data.a); const ib = index.get(l.data.b);
    if (ia === undefined || ib === undefined) continue;
    const a = layoutOrder[ia].data; const b = layoutOrder[ib].data;
    const across = a && b && a.region !== b.region ? 0.15 : 1;
    const g = l.data.grow;
    rows.push(ia, ib, l.data.length, across, g ? g.start : 0, g ? g.end : 0);
  }
  const pairs = [];
  for (const [x, y] of contacts) {
    const ia = index.get(x); const ib = index.get(y);
    if (ia !== undefined && ib !== undefined) pairs.push(ia, ib);
  }
  layoutVersion++;
  layoutWorker.postMessage({ type: 'structure', version: layoutVersion, ids: layoutOrder.map((n) => n.id), pos, anchors, hasAnchor, links: new Float64Array(rows), contacts: new Int32Array(pairs) });
}
layoutWorker.onmessage = (e) => {
  layoutBusy = false;
  const { version, pos, moved, crowd } = e.data;
  if (version !== layoutVersion || pos.length !== layoutOrder.length * 3) return;
  layoutOrder.forEach((n, i) => n.pos.set(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]));
  if (crowd) layoutOrder.forEach((n, i) => { n.crowd = crowd[i]; }); // 拥挤度也在后台量好了
  if (moved) layoutMoved = true;
};
function simulate() {
  if (layoutBusy || !layoutOrder.length) return;
  const r = new Float64Array(layoutOrder.length);
  layoutOrder.forEach((n, i) => { r[i] = n.r; });
  layoutBusy = true;
  layoutWorker.postMessage({ type: 'step', version: layoutVersion, r, alpha, frozen: false, now: Date.now() });
  if (alpha > 0.015) alpha *= 0.996;
}

// 记住摆放：下次打开从摆好的样子开始，不用整张图从头晃一遍。只存在这台浏览器里，只是个起点
let layoutKey = null;
let savedLayout = null;
function loadLayout(born) {
  layoutKey = born ? `gm-layout:${born}` : null;
  savedLayout = new Map();
  if (!layoutKey) return;
  try {
    // 以前的版本拿会变的时刻当名字，留下了一堆再也读不到的摆放：只清一次
    if (!localStorage.getItem('gm-layout-v2')) {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const k = localStorage.key(i);
        if (k && k.startsWith('gm-layout:')) localStorage.removeItem(k);
      }
      localStorage.setItem('gm-layout-v2', '1');
    }
    const raw = localStorage.getItem(layoutKey);
    if (raw) for (const [id, x, y, z] of JSON.parse(raw)) savedLayout.set(id, new THREE.Vector3(x, y, z));
  } catch { savedLayout = new Map(); }
}
function saveLayout() {
  if (!layoutKey || !layoutMoved) return;
  layoutMoved = false;
  const r2 = (v) => Math.round(v * 100) / 100;
  try {
    localStorage.setItem(layoutKey, JSON.stringify([...nodes.values()].map((n) => [n.id, r2(n.pos.x), r2(n.pos.y), r2(n.pos.z)])));
  } catch { /* 存不下就算了，下次从头摆 */ }
}
setInterval(saveLayout, 10000);
addEventListener('pagehide', saveLayout);

const up = new THREE.Vector3(0, 1, 0);
let lastFrame = performance.now();
function updateMeshes() {
  // 隧道生长按真实时间计算，帧率低时也不会一直断在半路
  const now = performance.now();
  const growStep = Math.min(1, (now - lastFrame) / 900);
  updateThoughts(Math.min(0.5, (now - lastFrame) / 1000));
  const frameMs = now - lastFrame;
  if (frameMs < 500) slowFrames = frameMs > 55 ? slowFrames + 1 : Math.max(0, slowFrames - 2);
  if (slowFrames > 180) useBloom = false;
  lastFrame = now;
  if (!calm) {
    shared.uTime.value = now / 1000;
    dust.rotation.y = now / 200000;
    fireAtRest(now);
  }
  updateMoves(now);
  if (moves.length) alpha = Math.max(alpha, 0.2);
  for (const n of nodes.values()) {
    n.r += (n.target - n.r) * 0.06;
    n.mesh.position.copy(n.pos);
    n.mesh.scale.setScalar(n.r * SOMA_SCALE * (asleep ? 1 + 0.025 * Math.sin(now / 900) : 1));
    n.active *= 0.975;
    // 余温：想过的记忆不会立刻暗下去；手边的事相关的记忆一直留一点光
    n.warm = Math.max((n.warm || 0) * WARM_DECAY, n.active);
    const shown = Math.max(n.active, n.warm * WARM_SHOWN, deskNear.has(n.id) ? DESK_GLOW : 0);
    n.mesh.material.uniforms.uActive.value = shown;
    n.mesh.material.uniforms.uSelected.value = selected && selected.id === n.id ? 1 : 0;
    // 只看一个脑区 / 只看一类记忆 / 选中聚焦：三重筛选可以叠加，选中的那一团优先亮回来
    let dimTo = focusRegion && !(n.data && n.data.region === focusRegion) ? REGION_DIM : 1;
    if (focusKind && !(n.data && !n.data.shell && (n.data.mkind || 'fact') === focusKind)) dimTo = Math.min(dimTo, REGION_DIM);
    if (selected) dimTo = focusSet.has(n.id) ? 1 : Math.min(dimTo, SEL_DIM);
    n.dim = (n.dim ?? 1) + (dimTo - (n.dim ?? 1)) * 0.08;
    n.mesh.material.uniforms.uDim.value = n.dim;
    n.dendrites.material.uniforms.uDim.value = n.dim * (n.crowd ?? 1);
    n.dendrites.position.copy(n.pos);
    n.dendrites.scale.setScalar(n.r * SOMA_SCALE);
    if (n.skin) { n.skin.position.copy(n.pos); n.skin.scale.copy(n.mesh.scale); }
    const d = n.dendrites.material.uniforms;
    d.uActive.value = shown;
    d.uBranches.value = Math.min(d.uBranches.value + growStep * 5, n.dendrites.userData.built);
    n.halo.position.copy(n.pos);
    n.halo.scale.setScalar(n.r * SOMA_SCALE * 4.6);
    n.halo.material.opacity = (n.dim ?? 1) * (n.crowd ?? 1) * Math.min(1, (0.1 + 0.55 * shown) * (0.2 + 0.8 * (n.bright ?? n.data.clarity)) * (n.data.kind ? kindGlow(n.data, performance.now()) : 1));
  }
  let growing = false;
  for (const [k, l] of links) {
    const a = nodes.get(l.data.a); const b = nodes.get(l.data.b);
    if (!a || !b) continue;
    l.grow = Math.min(1, l.grow + growStep);
    const reach = reachOf(l.data);
    l.shownWidth += (l.data.width - l.shownWidth) * 0.05;
    l.active *= 0.97;
    const u = l.mesh.material.uniforms;
    u.uA.value.copy(a.pos);
    u.uB.value.copy(b.pos);
    // 长的时候尖端细，长通了才慢慢变成该有的粗细
    u.uRadius.value = l.shownWidth * 0.03 * (0.45 + 0.55 * reach);
    u.uGrow.value = Math.min(l.grow, reach);
    u.uFrom.value = l.data.grow && l.data.grow.from === l.data.b ? 1 : 0;
    u.uRa.value = a.r * SOMA_SCALE;
    u.uRb.value = b.r * SOMA_SCALE;
    u.uLength.value = l.data.length;
    // 选中聚焦：和选中那颗相连的隧道亮着走脉冲，其它隧道暗到看不见
    let linkDim = ((a.dim ?? 1) + (b.dim ?? 1)) / 2; // 一头在选中的脑区/类型里就半亮
    if (selected) {
      if (selected.kind === 'tunnel') {
        if (k === selected.id) {
          linkDim = 1;
          l.active = Math.max(l.active, 0.85 + 0.15 * Math.sin(now / 180));
        } else linkDim = Math.min(linkDim, LINK_SIBLING_DIM);
      } else if (l.data.a === selected.id || l.data.b === selected.id) {
        linkDim = 1;
        l.active = Math.max(l.active, 0.55 + 0.2 * Math.sin(now / 240));
      } else linkDim = Math.min(linkDim, LINK_SIBLING_DIM);
    }
    u.uActive.value = l.active;
    u.uBright.value = tunnelBright(l.data) * ((a.crowd ?? 1) + (b.crowd ?? 1)) / 2;
    u.uDim.value = linkDim;
    // 生长锥：正在伸的那一头有一点光
    if (reach < 1) {
      growing = true;
      if (!l.tip) {
        l.tip = new THREE.Sprite(restingGlow);
        scene.add(l.tip);
      }
      const t = u.uFrom.value ? 1 - u.uGrow.value : u.uGrow.value;
      axonPoint(l.tip.position, a.pos, b.pos, l.shape, t);
      l.tip.scale.setScalar(0.5 + 0.12 * Math.sin(now / 260));
    } else if (l.tip) {
      scene.remove(l.tip);
      l.tip = null;
    }
  }
  if (growing) alpha = Math.max(alpha, 0.3);
  updateInhibitors(now);
  for (let i = pulses.length - 1; i >= 0; i--) {
    const p = pulses[i];
    p.t += p.speed;
    if (p.t >= 1) {
      p.index++; p.t = 0;
      if (p.index >= p.hops.length) { scene.remove(p.mesh); pulses.splice(i, 1); continue; }
      p.speed = hopSpeed(p.hops[p.index]);
    }
    const hop = p.hops[p.index];
    const a = nodes.get(hop.from); const b = nodes.get(hop.to);
    if (!a || !b) { scene.remove(p.mesh); pulses.splice(i, 1); continue; }
    const link = links.get(key(hop.from, hop.to));
    if (link) axonPoint(p.mesh.position, nodes.get(link.data.a).pos, nodes.get(link.data.b).pos, link.shape, link.data.a === hop.from ? p.t : 1 - p.t);
    else p.mesh.position.lerpVectors(a.pos, b.pos, p.t);
    if (p.t > 0.9 && !p.resting) b.active = 1;
  }
}
function addPulse(hops, { scale = 1, speed, resting = false } = {}) {
  if (PERF) return;
  const mesh = new THREE.Sprite(resting ? restingGlow : firingGlow);
  mesh.scale.setScalar(scale);
  scene.add(mesh);
  pulses.push({ mesh, hops, index: 0, t: 0, speed: speed || hopSpeed(hops[0]), resting });
}
// ---------- 抑制 ----------
// 抑制性中间神经元：一团记忆旁边的小星；抑制隧道和它伸出去的线是红的。团里有一件亮起来，它跟着亮
const INHIB_COLOR = new THREE.Color(0xff5c7a);
let inhibitors = [];
let inhibitions = [];
const interneurons = new Map();
const inhibLines = (() => {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(0), 3));
  const lines = new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.9, blending: THREE.AdditiveBlending, depthWrite: false }));
  lines.frustumCulled = false;
  scene.add(lines);
  return lines;
})();
function syncInhibitors() {
  const live = new Set(inhibitors.map((x) => x.id));
  for (const [id, n] of interneurons) {
    if (!live.has(id)) { scene.remove(n.core, n.glow); interneurons.delete(id); }
  }
  for (const x of inhibitors) {
    if (interneurons.has(x.id)) continue;
    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.55), new THREE.MeshBasicMaterial({ color: INHIB_COLOR, transparent: true }));
    const glow = new THREE.Sprite(makeGlow(INHIB_COLOR, 0.8));
    scene.add(core, glow);
    interneurons.set(x.id, { core, glow, pos: new THREE.Vector3(), lit: 0 });
  }
}
const inhibCenter = new THREE.Vector3();
function updateInhibitors(now) {
  const seg = [];
  const col = [];
  const push = (p, q, k) => {
    seg.push(p.x, p.y, p.z, q.x, q.y, q.z);
    for (let i = 0; i < 2; i++) col.push(INHIB_COLOR.r * k, INHIB_COLOR.g * k, INHIB_COLOR.b * k);
  };
  for (const x of inhibitors) {
    const n = interneurons.get(x.id);
    const members = x.members.map((id) => nodes.get(id)).filter(Boolean);
    if (!n || !members.length) continue;
    inhibCenter.set(0, 0, 0);
    for (const m of members) inhibCenter.add(m.pos);
    inhibCenter.divideScalar(members.length);
    n.pos.copy(inhibCenter).y += 1.6 + members.length * 0.08;
    n.lit = Math.max(n.lit * 0.96, ...members.map((m) => m.active || 0));
    const k = (0.55 + 0.45 * n.lit) * (0.6 + x.strength) * (members[0].dim ?? 1);
    n.core.position.copy(n.pos);
    n.core.rotation.y = now / 1400;
    n.core.material.opacity = 0.35 + 0.65 * k;
    n.glow.position.copy(n.pos);
    n.glow.scale.setScalar(2.6 + 2 * n.lit);
    n.glow.material.opacity = 0.25 + 0.6 * k;
    for (const m of members) push(n.pos, m.pos, 0.45 * k);
  }
  for (const x of inhibitions) {
    const a = nodes.get(x.from); const b = nodes.get(x.to);
    if (a && b) push(a.pos, b.pos, (0.35 + 0.65 * x.strength) * Math.min(a.dim ?? 1, b.dim ?? 1) * (0.6 + 0.4 * Math.max(a.active || 0, b.active || 0)));
  }
  const g = inhibLines.geometry;
  g.setAttribute('position', new THREE.Float32BufferAttribute(seg, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
}

// 平时也有零星放电，让网络看起来是活的；睡觉时放得更密
let nextFiring = 0;
function fireAtRest(now) {
  if (now < nextFiring || !links.size) return;
  const lively = 0.6 + 0.8 * (chem.da ?? 0.5); // 多巴胺高，自发放电多一点
  nextFiring = now + ((asleep ? 500 : 1400) + Math.random() * 2200) / lively;
  const list = [...links.values()].filter((l) => reachOf(l.data) >= 1); // 没长通的传不过去
  if (!list.length) return;
  const l = list[Math.floor(Math.random() * list.length)];
  const forward = Math.random() < 0.5 + 0.5 * (l.data.dir || 0); // 有方向的隧道多顺着放
  addPulse([{ from: forward ? l.data.a : l.data.b, to: forward ? l.data.b : l.data.a, width: l.data.width }], { scale: 0.55, resting: true });
}
// 脉冲速度随隧道宽度变化：宽隧道读得快
const hopSpeed = (hop) => (Number.isFinite(hop.width) ? 0.004 + hop.width * 0.004 : 0.08);

function fitCamera() {
  if (userMoved || !nodes.size) return;
  let reach = 4;
  const center = new THREE.Vector3();
  for (const n of nodes.values()) center.add(n.pos);
  center.divideScalar(nodes.size);
  for (const n of nodes.values()) reach = Math.max(reach, n.pos.distanceTo(center) + n.r * 1.8);
  controls.target.lerp(center, 0.04);
  if (userZoomed) return;
  const want = (reach / Math.sin(THREE.MathUtils.degToRad(camera.fov / 2))) * (thoughts.size ? 1.5 : 1.2);
  const dir = camera.position.clone().sub(controls.target);
  dir.setLength(dir.length() + (want - dir.length()) * 0.04);
  camera.position.copy(controls.target).add(dir);
}

// ---------- 标签 ----------
const v = new THREE.Vector3();
let frame = 0;
const regionCenter = new THREE.Vector3();
function updateRegionLabels(w, h) {
  const sums = new Map();
  for (const n of nodes.values()) {
    const r = n.data && n.data.region;
    if (!r) continue;
    const s = sums.get(r) || { p: new THREE.Vector3(), n: 0, lit: 0 };
    s.p.add(n.pos); s.n++; if (!n.data.shell) s.lit++;
    sums.set(r, s);
  }
  for (const [r, s] of sums) {
    let label = regionLabels.get(r);
    if (!label) {
      label = document.createElement('div');
      label.className = 'region-label';
      label.setAttribute('role', 'button');
      label.tabIndex = 0;
      label.title = '点一下只看这个脑区，再点一下恢复';
      const toggle = () => setFocusRegion(focusRegion === r ? null : r);
      label.onclick = toggle;
      label.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
      view.append(label); // 放在黑框里，不跟着“隐藏文字”一起藏
      regionLabels.set(r, label);
    }
    const info = regionInfo[r];
    label.textContent = info ? `${info.name} · ${info.role}` : r;
    regionCenter.copy(s.p).divideScalar(s.n);
    regionCenter.y += 2.5;
    v.copy(regionCenter).project(camera);
    const behind = v.z > 1;
    label.style.transform = `translate(${(v.x + 1) / 2 * w}px, ${(1 - v.y) / 2 * h}px) translate(-50%, -50%)`;
    const base = s.lit ? 0.55 : 0.2;
    label.style.opacity = behind ? 0 : !focusRegion ? base : focusRegion === r ? 1 : 0.15;
    label.classList.toggle('focused', focusRegion === r);
    label.style.pointerEvents = behind ? 'none' : '';
  }
  for (const [r, label] of regionLabels) if (!sums.has(r)) label.style.opacity = 0;
}

// ---------- 只看一个脑区 ----------
const REGION_DIM = 0.18; // 别的脑区 / 别的类型暗到这么多
const SEL_DIM = 0.14; // 选中聚焦时，不和它相连的神经元暗到这么多
const LINK_SIBLING_DIM = 0.1; // 选中聚焦时，不相干的隧道暗到这么多
let focusRegion = null;
function setFocusRegion(r) {
  focusRegion = r;
  alpha = Math.max(alpha, 0.8);
  renderRegions();
}
// Esc 一层层退：先退掉选中的聚焦，再退脑区筛选，再退类型筛选
window.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || document.querySelector('dialog[open]:not(.modpage)')) return;
  if (selected) { closeInspector(); return; }
  if (focusRegion) { setFocusRegion(null); return; }
  if (focusKind) setFocusKind(null);
});

// ---------- 近看时：胞体和树突融成一整张皮，越近越细；远了换回便宜的样子 ----------
// 外皮在后台线程里算（skin-worker.js），一次算一个；同时最多留 SKIN.max 个，最近的优先。
const SKIN = { nearPx: 24, farPx: 18, finePx: 160, coarse: 0.04, fine: 0.022, max: 32 };
const skinWorker = PERF ? { postMessage() {} } : new Worker('/assets/2.3.38-e673d22097edcda508db/skin-worker.js');
let skinBusy = null;
skinWorker.onmessage = (e) => {
  const job = skinBusy;
  skinBusy = null;
  const n = nodes.get(e.data.id);
  if (n && job && n.wantSkin && n.dendrites.userData.built === job.built) {
    dropSkin(n);
    n.skin = makeSkin(n.mesh, e.data);
    n.skin.userData.built = job.built;
    n.skin.userData.step = job.step;
    n.skin.userData.cut = job.cut;
    n.skin.position.copy(n.pos);
    n.skin.scale.copy(n.mesh.scale);
    scene.add(n.skin);
  }
  pumpSkins();
};
function dropSkin(n) {
  if (!n.skin) return;
  scene.remove(n.skin);
  n.skin.geometry.dispose();
  n.skin.material.dispose();
  n.skin = null;
}
const skinStep = (n) => (n.pixels > SKIN.finePx ? SKIN.fine : SKIN.coarse);
function skinStale(n) {
  return !n.skin || n.skin.userData.built !== n.dendrites.userData.built || n.skin.userData.step !== skinStep(n);
}
/** 每帧：谁该有外皮、谁该换回去；需要的话交一个给后台去算。 */
function updateSkins() {
  const list = [...nodes.values()];
  for (const n of list) {
    const px = n.pixels || 0;
    if (px > SKIN.nearPx) n.wantSkin = true;
    else if (px < SKIN.farPx) n.wantSkin = false;
  }
  const wanting = list.filter((n) => n.wantSkin).sort((a, b) => b.pixels - a.pixels);
  for (const n of wanting.slice(SKIN.max)) n.wantSkin = false;
  for (const n of list) {
    const ready = n.wantSkin && n.skin && n.skin.userData.built === n.dendrites.userData.built;
    if (n.skin) n.skin.visible = !!ready;
    n.mesh.material.visible = !ready; // 胞体只是不画了，点选照样点得到
    setSolid(n.dendrites, !!ready, ready ? n.skin.userData.cut : 1e9);
    if (!n.wantSkin && n.skin && (n.pixels || 0) < SKIN.farPx * 0.5) dropSkin(n);
  }
  pumpSkins();
}
function pumpSkins() {
  if (skinBusy) return;
  const n = [...nodes.values()].filter((x) => x.wantSkin && skinStale(x)).sort((a, b) => b.pixels - a.pixels)[0];
  if (!n) return;
  const all = n.dendrites.geometry.userData.segs;
  // 先给一张粗的，马上能看；离得够近再换细的
  const fresh = !n.skin || n.skin.userData.built !== n.dendrites.userData.built;
  skinBusy = { id: n.id, built: n.dendrites.userData.built, step: fresh ? SKIN.coarse : skinStep(n) };
  // 外皮只管它画得清楚的那几段：至少两格那么粗。更细的交给管子
  const cut = skinBusy.step * 2;
  skinBusy.cut = cut;
  const keep = [];
  for (let o = 0; o < all.length; o += 11) if (Math.min(all[o + 3], all[o + 8]) >= cut) for (let k = 0; k < 11; k++) keep.push(all[o + k]);
  skinWorker.postMessage({ id: n.id, soma: SKIN_SOMA, segs: new Float32Array(keep), step: skinBusy.step });
}

function updateLabels() {
  const w = sceneWidth; const h = sceneHeight;
  updateRegionLabels(w, h);
  const items = [];
  let near = Infinity; let far = 0;
  for (const n of nodes.values()) {
    const dist = camera.position.distanceTo(n.pos);
    near = Math.min(near, dist - n.r); far = Math.max(far, dist + n.r);
    v.copy(n.pos).project(camera);
    const pixels = (n.r / (dist * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))) * (h / 2);
    n.dendrites.material.uniforms.uThick.value = THREE.MathUtils.clamp(34 / pixels, 1, 3.5);
    n.pixels = pixels;
    const x = (v.x + 1) / 2 * w; const y = (1 - v.y) / 2 * h + pixels + 8;
    if (labelsShown && (n.labelOn || frame % 12 === 0)) n.label.style.transform = `translate(${x}px, ${y}px) translateX(-50%)`;
    items.push({ n, x, y, dist });
  }
  depth.value.set(near, Math.max(far, near + 1));
  if (frame++ % 12) return;
  // 重叠时优先显示近的和被选中的
  items.sort((a, b) => (selected && a.n.id === selected.id ? -1 : b.n.active - a.n.active) || a.dist - b.dist);
  const placed = [];
  for (const { n, x, y, dist } of items) {
    const half = (labelWidths.get(n.label) || 0) / 2;
    const box = [x - half, y, x + half, y + 20];
    const hit = placed.some((p) => box[0] < p[2] && box[2] > p[0] && box[1] < p[3] && box[3] > p[1]);
    if (!hit) placed.push(box);
    const fade = 1 - 0.6 * ((dist - near) / Math.max(far - near, 1));
    n.label.style.opacity = hit ? 0 : fade * (n.dim ?? 1);
    n.labelOn = !hit && fade * (n.dim ?? 1) > 0.02;
  }
}

// 脑图在自己的框里：框多大画多大；切到对话视图时框是 0，不动
function resize() {
  const w = view.clientWidth; const h = view.clientHeight;
  sceneWidth = w;
  sceneHeight = h;
  if (!w || !h) return;
  camera.clearViewOffset();
  renderer.setSize(w, h, false);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(w, h);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(view);
resize();

function loop() {
  if (!sceneWidth || !sceneHeight) { requestAnimationFrame(loop); return; }
  // 看不见脑图（在对话视图）时不算也不画，省电；切回来接着长
  if (!document.body.classList.contains('view-brain')) { requestAnimationFrame(loop); return; }
  const now = performance.now();
  updateFly(now);
  simulate();
  updateMeshes();
  fitCamera(); applySpin(); controls.update();
  camera.updateMatrixWorld();
  axons.sync(camera, sceneHeight);
  somas.sync(camera, sceneHeight);
  halos.sync(camera);
  dendriteBatch.sync(camera);
  updateLabels();
  updateSkins();
  bloom.strength = BLOOM_STRENGTH * (0.8 + 0.4 * (chem.ne ?? 0.5));
  if (useBloom) composer.render();
  else renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

// ---------- 神经网里的文字 ----------
let labelsShown = true;
function setLabels(shown) {
  labelsShown = shown;
  $('labels').hidden = !shown;
  $('toggleLabels').textContent = shown ? '隐藏文字' : '显示文字';
  try { localStorage.setItem('labels', shown ? 'on' : 'off'); } catch { /* 存不了就只对这次生效 */ }
}
let savedLabels = 'on';
try { savedLabels = localStorage.getItem('labels') || 'on'; } catch { /* 用默认值 */ }
setLabels(savedLabels !== 'off');
$('toggleLabels').onclick = () => setLabels($('labels').hidden);

// ---------- 选取 ----------
const sample = new THREE.Vector3();
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
function pick(event) {
  const rect = renderer.domElement.getBoundingClientRect();
  const px = event.clientX - rect.left; const py = event.clientY - rect.top;
  pointer.set((px / rect.width) * 2 - 1, -(py / rect.height) * 2 + 1);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects([...nodes.values()].map((n) => n.mesh))[0];
  if (hit) return { kind: 'source', id: hit.object.userData.id };
  // 隧道很细，按屏幕距离判断
  const toScreen = (p) => { v.copy(p).project(camera); return [(v.x + 1) / 2 * rect.width, (1 - v.y) / 2 * rect.height]; };
  let best = null; let bestD = 7;
  for (const [k, l] of links) {
    const a = nodes.get(l.data.a); const b = nodes.get(l.data.b);
    if (!a || !b) continue;
    let [ax, ay] = toScreen(a.pos);
    for (let i = 1; i <= 10; i++) {
      const [bx, by] = toScreen(axonPoint(sample, a.pos, b.pos, l.shape, i / 10));
      const dx = bx - ax; const dy = by - ay;
      const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
      const d = Math.hypot(px - ax - t * dx, py - ay - t * dy);
      if (d < bestD) { bestD = d; best = k; }
      ax = bx; ay = by;
    }
  }
  return best ? { kind: 'tunnel', id: best } : null;
}
const titleOf = (id) => (nodes.get(id) ? nodes.get(id).data.title : id);

let downAt = null;
const canvas = renderer.domElement;
canvas.addEventListener('pointerdown', (e) => { downAt = [e.clientX, e.clientY]; });
canvas.addEventListener('pointerup', (e) => {
  if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
  const p = pick(e);
  if (p) { setSelected(p); sfx('pick'); } else { closeInspector(); if (focusRegion) setFocusRegion(null); }
});
canvas.addEventListener('dblclick', (e) => {
  const p = pick(e);
  if (!p || p.kind !== 'source') return;
  setSelected(p);
  const n = nodes.get(p.id);
  if (n) flyToNode(n);
  sfx('pick');
});
// 悬停读数：移到球上看它是什么、清楚到什么程度；移到线上看这条隧道多长多宽。最多约 30 帧/秒算一次
let hoverAt = 0;
function hoverTip(e) {
  const p = pick(e);
  canvas.style.cursor = p ? 'pointer' : 'grab';
  const tip = $('tip');
  if (!p) { tip.hidden = true; return; }
  let text = '';
  if (p.kind === 'tunnel') {
    const l = links.get(p.id);
    if (!l) { tip.hidden = true; return; }
    const t = l.data;
    text = `隧道 · 长 ${t.length} · 宽 ${t.width} · 每次读 ${t.bandwidth} 字${t.dormant ? ' · 沉寂' : ''}`;
  } else {
    const n = nodes.get(p.id);
    const s = n && n.data;
    if (!s) { tip.hidden = true; return; }
    const rg = s.region && regionInfo[s.region] ? regionInfo[s.region].name : '';
    const head = [s.mkindName || '', s.skill ? '练熟了' : '', rg].filter(Boolean).join(' · ');
    text = `${clipText(s.title || '（无标题）', 30)}${head ? ` · ${head}` : ''}${s.shell ? ' · 空壳' : ` · 清晰 ${Math.round((s.clarity ?? 0) * 100)}% · 读过 ${s.reads || 0} 次`}`;
  }
  tip.textContent = text;
  tip.hidden = false;
  const r = view.getBoundingClientRect();
  const x = e.clientX - r.left; const y = e.clientY - r.top;
  tip.style.left = `${Math.max(4, Math.min(x + 14, r.width - tip.offsetWidth - 8))}px`;
  tip.style.top = `${Math.max(4, Math.min(y + 16, r.height - tip.offsetHeight - 8))}px`;
}
canvas.addEventListener('pointermove', (e) => {
  if (e.buttons) { $('tip').hidden = true; return; }
  const now = performance.now();
  if (now - hoverAt < 33) return;
  hoverAt = now;
  hoverTip(e);
});
canvas.addEventListener('pointerleave', () => { $('tip').hidden = true; });
// 拖动才算接管镜头；滚轮只是放大缩小，运镜照转，只是远近听你的
controls.addEventListener('start', () => {
  fly = null; // 你一动镜头，就不跟它抢
  if (controls.state === -1) { userZoomed = true; return; }
  userMoved = true; controls.autoRotate = false;
});
$('fit').onclick = () => { fly = null; userMoved = false; userZoomed = false; controls.autoRotate = !calm; };

// ---------- 选中聚焦 + 在脑图里找一件事 ----------
function clipText(text, max) {
  const s = String(text ?? '');
  return s.length > max ? `${s.slice(0, max)}…` : s;
}
/** 选中聚焦的那一小团：选中的神经元自己 + 隧道两头 / 贴合的邻居；选中的是隧道时只看两头。 */
function computeFocusSet() {
  const set = new Set();
  if (!selected) return set;
  if (selected.kind === 'tunnel') {
    const l = links.get(selected.id);
    if (l) { set.add(l.data.a); set.add(l.data.b); }
    return set;
  }
  if (!nodes.has(selected.id)) return set;
  set.add(selected.id);
  for (const t of graph.tunnels || []) {
    if (t.a === selected.id) set.add(t.b);
    else if (t.b === selected.id) set.add(t.a);
  }
  for (const [a, b] of graph.contacts || []) {
    if (a === selected.id) set.add(b);
    else if (b === selected.id) set.add(a);
  }
  return set;
}
function syncFocusPill() {
  const box = $('brainFocus');
  if (!box) return;
  if (!selected) { box.hidden = true; return; }
  let text = '';
  if (selected.kind === 'tunnel') {
    const l = links.get(selected.id);
    if (l) text = `聚焦隧道 · 「${clipText(titleOf(l.data.a), 9)}」—「${clipText(titleOf(l.data.b), 9)}」`;
  } else if (nodes.has(selected.id)) {
    text = `聚焦「${clipText(titleOf(selected.id), 16)}」· 相关 ${Math.max(0, focusSet.size - 1)}`;
  }
  if (!text) { box.hidden = true; return; }
  $('brainFocusText').textContent = text;
  box.hidden = false;
}
/** 选中一个神经元或一条隧道：记下聚焦的那一团，更新顶部提示，再刷新右侧详情。 */
function setSelected(p) {
  selected = p;
  focusSet = computeFocusSet();
  syncFocusPill();
  refreshInspector();
}
let findActive = 0;
const findState = { q: '', hits: [] };
/** 按标题/类型找神经元：标题命中排在前面，同分按清晰度。最多 8 条。 */
function findSources(q) {
  const terms = String(q || '').toLowerCase().split(/\s+/).map((t) => t.trim()).filter(Boolean);
  if (!terms.length) return [];
  const out = [];
  for (const s of graph.sources || []) {
    if (s.shell) continue;
    const title = String(s.title || '');
    const lowTitle = title.toLowerCase();
    const hay = `${lowTitle} ${String(s.mkindName || '').toLowerCase()}`;
    if (!terms.every((t) => hay.includes(t))) continue;
    const inTitle = terms.every((t) => lowTitle.includes(t));
    const score = inTitle ? (lowTitle.startsWith(terms[0]) ? 0 : 1) : 2;
    out.push({ s, score });
  }
  out.sort((a, b) => a.score - b.score || (Number(b.s.clarity) || 0) - (Number(a.s.clarity) || 0) || String(a.s.title).localeCompare(String(b.s.title), 'zh'));
  return out.slice(0, 8).map(({ s }) => s);
}
function renderFind() {
  const list = $('brainFindList');
  const count = $('brainFindN');
  if (!list || !count) return;
  const q = findState.q.trim();
  if (!q) { list.hidden = true; list.replaceChildren(); count.textContent = ''; return; }
  const hits = findState.hits;
  count.textContent = hits.length ? `${hits.length} 条` : '';
  if (!hits.length) {
    list.replaceChildren(el('div', `没有找到「${clipText(q, 18)}」`, 'bf-empty'));
    list.hidden = false;
    return;
  }
  list.replaceChildren(...hits.map((s, i) => {
    const b = el('button', undefined, `bf-item${i === findActive ? ' on' : ''}`);
    b.type = 'button';
    b.setAttribute('role', 'option');
    b.setAttribute('aria-selected', String(i === findActive));
    b.append(el('b', clipText(s.title || '（无标题）', 26)));
    const sub = [s.mkindName || '', s.region && regionInfo[s.region] ? regionInfo[s.region].name : '', s.shell ? '空壳' : `清晰 ${Math.round((s.clarity ?? 0) * 100)}%`].filter(Boolean).join(' · ');
    b.append(el('small', sub));
    b.addEventListener('mousedown', (ev) => ev.preventDefault()); // 点条目时输入框不失焦
    b.onclick = () => chooseFind(i);
    return b;
  }));
  list.hidden = false;
}
function onFindInput() {
  findState.q = $('brainFindQ').value || '';
  findState.hits = findSources(findState.q);
  findActive = 0;
  renderFind();
}
function chooseFind(i) {
  const s = findState.hits[i];
  if (!s) return;
  // 找到的那件事可能被脑区 / 类型筛选压暗着：先放开筛选，再选中并飞过去
  if (focusKind || focusRegion) {
    focusKind = null;
    focusRegion = null;
    renderRegions();
    alpha = Math.max(alpha, 0.5);
  }
  setSelected({ kind: 'source', id: s.id });
  const n = nodes.get(s.id);
  if (n) flyToNode(n);
  sfx('pick');
  $('brainFindList').hidden = true;
}
$('brainFindQ').addEventListener('input', onFindInput);
$('brainFindQ').addEventListener('focus', () => { if (findState.q.trim()) renderFind(); });
$('brainFindQ').addEventListener('click', () => { if (findState.q.trim()) renderFind(); });
$('brainFindQ').addEventListener('keydown', (e) => {
  if (e.isComposing) return;
  const hits = findState.hits;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    if (!hits.length) return;
    e.preventDefault();
    findActive = (findActive + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length;
    renderFind();
  } else if (e.key === 'Enter') {
    if (!hits.length) return;
    e.preventDefault();
    chooseFind(findActive);
  } else if (e.key === 'Escape') {
    e.preventDefault();
    e.stopPropagation();
    if ($('brainFindQ').value) { $('brainFindQ').value = ''; onFindInput(); } else $('brainFindQ').blur();
  }
});
document.addEventListener('pointerdown', (e) => {
  const box = $('brainFind');
  if (box && !box.contains(e.target)) $('brainFindList').hidden = true;
});
// 在脑图页按 / 直接开始找
window.addEventListener('keydown', (e) => {
  if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
  if (!document.body.classList.contains('view-brain')) return;
  if (document.querySelector('dialog[open]:not(.modpage)')) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  e.preventDefault();
  $('brainFindQ').focus();
  $('brainFindQ').select();
});

// ---------- 详情 ----------
/** 学来的神经元：哪一种、把握多少、现在怎样。 */
function kindFacts(d) {
  if (!d.kind) return [];
  const state = d.kind === 'gap' ? (d.open ? '还没弄明白' : '已经补上了')
    : d.doubted ? '动摇了，拿不准' : d.outdated ? '不灵了' : '';
  const conf = d.confidence == null || d.kind === 'gap' ? '' : `把握 ${Math.round(d.confidence * 100)}%`;
  return [['学来的', [d.kindName, conf, state].filter(Boolean).join(' · ')]];
}
function closeInspector() {
  selected = null;
  focusSet = new Set();
  syncFocusPill();
  $('inspector').hidden = true;
}
$('closeInspector').onclick = closeInspector;
$('brainFocusClear').onclick = closeInspector;

function el(tag, text, cls) {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function facts(pairs) {
  const box = el('div', undefined, 'tbl');
  for (const [k, val] of pairs) {
    const row = el('div', undefined, 'tr kv');
    row.append(el('span', k, 'k'), el('span', String(val), 'v'));
    box.append(row);
  }
  return box;
}
const secLab = (en, cn, right) => {
  const lab = el('div', undefined, 'lab');
  const l = el('span', `${en} // `);
  l.append(el('b', cn));
  lab.append(l);
  if (right !== undefined) lab.append(el('span', right));
  return lab;
};
const sec = (...kids) => { const s2 = el('section', undefined, 'sec'); s2.append(...kids); return s2; };
const ORIGIN_NAMES = { user: '你说的', self: '它想的', web: '网上看的' };
function fragmentView(f) {
  const box = el('div', undefined, `fragment stage-${f.stage}`);
  box.append(el('small', [f.ago, f.stage, ORIGIN_NAMES[f.origin] || '来源不明', f.skill ? '熟练' : '', f.recalls ? `想起 ${f.recalls} 次` : '', f.practiceDays ? `在 ${f.practiceDays} 天里用过` : '', f.emotion || ''].filter(Boolean).join(' · ')), el('pre', f.text));
  if (f.raw) {
    const raw = el('details');
    raw.append(el('summary', '原始记录（AI 看不到）'), el('pre', f.raw));
    box.append(raw);
  }
  return box;
}
/** 和它贴在一起的一团有几个神经元。 */
function groupSize(id) {
  const seen = new Set([id]);
  const stack = [id];
  while (stack.length) {
    const cur = stack.pop();
    for (const [a, b] of graph.contacts) {
      const other = a === cur ? b : b === cur ? a : null;
      if (other && !seen.has(other)) { seen.add(other); stack.push(other); }
    }
  }
  return seen.size;
}
let inspectToken = 0;
async function refreshInspector() {
  const body = $('inspectorBody');
  const token = ++inspectToken;
  if (selected.kind === 'tunnel') {
    const l = links.get(selected.id);
    if (!l) return closeInspector();
    const t = l.data;
    const reach = reachOf(t);
    $('inspectorLab').replaceChildren('TUNNEL // ', el('b', '数据隧道'));
    body.replaceChildren(
      el('h2', `「${titleOf(t.a)}」— 「${titleOf(t.b)}」`),
      facts([
        ['长度', `${t.length}（越长越不重要）`], ['宽度', `${t.width}（越宽读取越快）`], ['状态', t.dormant ? '沉寂了，很暗，但还在' : t.idleDays >= 1 ? `${Math.round(t.idleDays)} 天没用` : '最近用过'], ['每次读取', `${t.bandwidth} 字`],
        ['状态', reach < 1 ? `从「${titleOf(t.grow.from)}」那头长出来，长了 ${Math.round(reach * 100)}%` : t.settled === false ? '还没定型，睡一觉才稳' : '已定型'],
        ['用过', `约 ${Math.round(t.uses || 0)} 次`],
      ]),
    );
  } else {
    const n = nodes.get(selected.id);
    if (!n) return closeInspector();
    const detail = await api(`/api/source/${selected.id}`).catch(() => null);
    if (token !== inspectToken || !detail) return undefined;
    const related = el('div', undefined, 'tbl');
    for (const t of graph.tunnels) {
      if (t.a !== selected.id && t.b !== selected.id) continue;
      const other = t.a === selected.id ? t.b : t.a;
      const b = el('button', titleOf(other), 'link');
      b.append(el('small', `长 ${t.length} · 宽 ${t.width}`));
      b.onclick = () => setSelected({ kind: 'source', id: other });
      related.append(b);
    }
    for (const [a, c] of graph.contacts) {
      if (a !== selected.id && c !== selected.id) continue;
      const other = a === selected.id ? c : a;
      const b = el('button', titleOf(other), 'link');
      b.append(el('small', '贴合'));
      b.onclick = () => setSelected({ kind: 'source', id: other });
      related.append(b);
    }
    $('inspectorLab').replaceChildren('NEURON // ', el('b', '神经元'));
    if (!related.children.length) related.append(tempty('还没有连着谁'));
    const frags = el('div', undefined, 'tbl');
    frags.append(...detail.fragments.map(fragmentView));
    body.replaceChildren(
      el('h2', detail.title),
      facts([['类型', detail.mkindName || '事实'], ['储存', `${n.data.chars} 字 · ${n.data.fragments} 条`], ['读取', `${detail.reads} 次`], ['上次想起', detail.lastUsedAgo], ['清晰度', `${Math.round(n.data.clarity * 100)}%`], ['情绪', n.data.tone ? n.data.tone.name : '平静'], ['集群', `${groupSize(selected.id)} 个神经元贴在一起`], ['熟练', detail.skill ? '练熟了，不用想就会' : detail.fragments.some((f) => f.rusty) ? '生疏了，要想一想' : '还要想一想'], ['脑区', detail.regionName || '未分区'], ['活跃度', `${Math.round((detail.vigor ?? 0) * 100)}%`], ...(detail.shell ? [['空壳', detail.was ? `以前装着「${detail.was}」` : '空的']] : []), ...kindFacts(detail)]),
      sec(secLab('LINKS', '连接', String(related.querySelectorAll('.link').length)), related),
      sec(secLab('CONTENT', '内容', String(detail.fragments.length)), frags),
    );
  }
  $('inspector').hidden = false;
  return undefined;
}

// ---------- 对话 ----------
const log = $('log');
let historyBatch = null;
function addLine(node) {
  if (historyBatch) {
    historyBatch.append(node);
    return node;
  }
  // 在看上面的旧消息时，不要把人拽回底部
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 80;
  const typing = log.querySelector('.typing');
  if (typing) log.insertBefore(node, typing);
  else log.append(node);
  if (atBottom) log.scrollTop = log.scrollHeight;
  return node;
}
/** 只认粗体和行内代码。用 DOM 拼，模型的话不会被当成网页代码执行。 */
function richText(text) {
  const box = el('div', undefined, 'msg-text');
  for (const part of text.split(/(\*\*[^*\n]+\*\*|`[^`\n]+`)/)) {
    if (/^\*\*.+\*\*$/.test(part)) box.append(el('strong', part.slice(2, -2)));
    else if (/^`.+`$/.test(part)) box.append(el('code', part.slice(1, -1)));
    else if (part) box.append(part);
  }
  return box;
}
const clockOf = (at) => new Date(at || Date.now()).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit', hour12: false });
let lastDay = '';
let herLabel = '知远中枢';
/** 换了一天，先插一行日期 */
function dayRow(at) {
  const d = new Date(at || Date.now());
  const day = d.toDateString();
  if (day === lastDay) return;
  lastDay = day;
  addLine(el('div', `-- ${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} --`, 'msg day'));
}
/** 一行消息的框：左边谁说的、几点，右边是内容 */
function msgRow(role, at, cls = '') {
  dayRow(at);
  const row = el('div', undefined, `msg ${role}${cls ? ` ${cls}` : ''}`);
  const who = el('div', undefined, 'who');
  const n = el('span', undefined, 'n');
  if (role === 'user') n.append('你');
  else if (role === 'error') n.append('ERR · 出错');
  else n.append(el('span', undefined, 'sq'));
  who.append(n, el('time', clockOf(at)));
  const body = el('div', undefined, 'body');
  row.append(who, body);
  return { row, body };
}
// 它做出来交给你的文件（Word、Excel、PPT、PDF……）：聊天里一张张能下载的卡片
function addMade(list, { at, proactive } = {}) {
  const { row, body } = msgRow('assistant', at, 'msg-made');
  if (proactive) body.append(el('span', '主动交的', 'msg-tag'));
  const box = el('div', undefined, 'made-list');
  for (const f of list) box.append(madeCard(f));
  body.append(box);
  addLine(row);
  return row;
}
// 「工作」交来的文档：一张可复制、可下载的文档卡片
function addDoc(text, { at, quote } = {}) {
  if (!historyBatch) log.querySelector('.work-empty')?.remove();
  const { row, body } = msgRow('assistant', at);
  row.classList.add('msg-doc');
  if (quote && quote.text) body.append(el('div', `${whoSaid(quote.role)}：${quote.text}`, 'msg-quote'));
  body.append(docCard(text));
  offerQuote(row, 'assistant', text.slice(0, 300));
  addLine(row);
  return row;
}
function addMessage(role, text, { at, proactive, leftOnRead, quote, files, via } = {}) {
  if (!historyBatch) log.querySelector('.work-empty')?.remove();
  const { row: bubble, body } = msgRow(role, at);
  if (proactive) body.append(el('span', '主动说的', 'msg-tag'));
  if (quote && quote.text) body.append(el('div', `${whoSaid(quote.role)}：${quote.text}`, 'msg-quote'));
  if (files && files.length) {
    const box = el('div', undefined, 'msg-files');
    for (const f of files) box.append(el('span', f.name, 'msg-file'));
    body.append(box);
  }
  if (role === 'error') { body.append(el('div', String(text), 'msg-text')); logEvent('ERR', String(text), true); }
  else body.append(richText(text));
  if ((role === 'user' || role === 'assistant') && text) offerQuote(bubble, role, text);
  if (leftOnRead) markRead(bubble);
  addLine(bubble);
  return bubble;
}
// ---------- 引用：你可以引用任何一句，它也可以 ----------
let quoting = null; // { role, text }
const whoSaid = (role) => (role === 'user' ? '我' : '它');
function setQuoting(q) {
  quoting = q && q.text ? { role: q.role, text: String(q.text).slice(0, 300) } : null;
  $('quoting').hidden = !quoting;
  $('quoting').querySelector('span').textContent = quoting ? `引用 ${whoSaid(quoting.role)}：${quoting.text}` : '';
}
function offerQuote(bubble, role, text) {
  bubble._quote = { role, text }; // 右键（手机上长按）气泡出菜单，里面有“引用”
}
$('unquote').onclick = () => { setQuoting(null); $('input').focus(); };

// ---------- 撤回：只能撤回你最近那一条；它看到过的，它还记得 ----------
let lastMine = null; // { nodes, message, images, inflight }
function addNotice(text) {
  addLine(el('div', text, 'msg notice'));
}
function offerRecall(item) {
  lastMine = item; // 右键这条时菜单里才有“撤回”
}
async function recallLast() {
  const item = lastMine;
  if (!item) return;
  lastMine = null;
  item.recalled = true;
  try {
    const r = await api('/api/unsend', { message: item.message, images: item.images, files: (item.files || []).map((f) => f.id), quote: item.quote });
    for (const n of item.nodes) n.remove();
    addNotice('你撤回了一条消息');
    $('input').value = r.message || '';
    setQuoting(r.quote);
    fitInput();
    pending.push(...(r.images || []).slice(0, Math.max(0, MAX_PENDING - pending.length)));
    pendingDocs.push(...(r.files || []).slice(0, Math.max(0, MAX_DOCS - pendingDocs.length)));
    renderPending();
    $('input').focus();
  } catch (err) {
    item.recalled = false;
    offerRecall(item);
    addMessage('error', err.message);
  }
}
// ---------- 消息的右键菜单（手机上长按）：引用、复制、撤回 ----------
const msgMenu = el('div', undefined, 'msg-menu');
msgMenu.setAttribute('role', 'menu');
msgMenu.hidden = true;
document.body.append(msgMenu);
function closeMsgMenu() { if (!msgMenu.hidden) { msgMenu.hidden = true; msgMenu.replaceChildren(); } }
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text).catch(() => copyFallback(text));
  copyFallback(text);
}
function copyFallback(text) {
  const t = el('textarea');
  t.value = text;
  t.setAttribute('readonly', '');
  t.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
  document.body.append(t);
  t.select();
  try { document.execCommand('copy'); } catch { /* 复制不了就算了 */ }
  t.remove();
}
function openMsgMenu(node, x, y) {
  const items = [];
  const sel = window.getSelection && window.getSelection();
  const picked = sel && node.contains(sel.anchorNode) ? String(sel).trim() : '';
  if (node._quote) items.push(['引用', () => { setQuoting(node._quote); $('input').focus(); }]);
  const text = picked || (node._quote && node._quote.text) || '';
  if (text) items.push([picked ? '复制选中的' : '复制', () => copyText(text)]);
  if (lastMine && !lastMine.recalled && lastMine.nodes.includes(node)) items.push(['撤回', recallLast]);
  if (!items.length) return false;
  msgMenu.replaceChildren(...items.map(([label, run]) => {
    const b = el('button', label);
    b.type = 'button';
    b.setAttribute('role', 'menuitem');
    b.onclick = () => { closeMsgMenu(); run(); };
    return b;
  }));
  msgMenu.hidden = false;
  const w = msgMenu.offsetWidth, h = msgMenu.offsetHeight;
  msgMenu.style.left = `${Math.max(4, Math.min(x, innerWidth - w - 4))}px`;
  msgMenu.style.top = `${Math.max(4, Math.min(y, innerHeight - h - 4))}px`;
  try { msgMenu.firstChild.focus({ preventScroll: true }); } catch { msgMenu.firstChild.focus(); }
  return true;
}
const msgNodeAt = (target) => (target && target.closest ? target.closest('.msg, .msg-images') : null);
$('log').addEventListener('contextmenu', (e) => {
  const node = msgNodeAt(e.target);
  if (node && openMsgMenu(node, e.clientX, e.clientY)) e.preventDefault();
});
// iOS Safari 长按不发 contextmenu：自己数 500ms；手指一动就不算
let press = null;
$('log').addEventListener('touchstart', (e) => {
  clearTimeout(press && press.timer);
  const node = msgNodeAt(e.target);
  if (!node || e.touches.length > 1) { press = null; return; }
  const t = e.touches[0];
  press = { x: t.clientX, y: t.clientY, timer: setTimeout(() => { if (msgMenu.hidden) openMsgMenu(node, press.x, press.y); }, 500) };
}, { passive: true });
$('log').addEventListener('touchmove', (e) => {
  const t = e.touches[0];
  if (press && t && Math.hypot(t.clientX - press.x, t.clientY - press.y) > 10) clearTimeout(press.timer);
}, { passive: true });
for (const type of ['touchend', 'touchcancel']) $('log').addEventListener(type, () => { if (press) clearTimeout(press.timer); }, { passive: true });
document.addEventListener('pointerdown', (e) => { if (!msgMenu.contains(e.target)) closeMsgMenu(); });
document.addEventListener('keydown', (e) => {
  if (msgMenu.hidden) return;
  if (e.key === 'Escape') { closeMsgMenu(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const all = [...msgMenu.children];
    const i = all.indexOf(document.activeElement);
    all[(i + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length].focus();
    e.preventDefault();
  }
});
$('log').addEventListener('scroll', closeMsgMenu, { passive: true });
addEventListener('resize', closeMsgMenu);
addEventListener('blur', closeMsgMenu);

/** 它看了，没回：在你那句话下面标“已读”。 */
function markRead(bubble) {
  if (bubble && !bubble.querySelector('.msg-read')) (bubble.querySelector('.who') || bubble).append(el('span', 'READ · 已读', 'msg-read'));
}
// ---------- 声音：它自己挑的，这里只负责照着念 ----------
const synth = window.speechSynthesis;
let mySound = null;
// 没设过的话：手机默认关，电脑默认开
const onPhone = matchMedia('(pointer: coarse)').matches || /Android|iPhone|iPad|Mobile/i.test(navigator.userAgent);
let muted = onPhone;
try { const saved = localStorage.getItem('muted'); if (saved) muted = saved === 'on'; } catch { /* 用默认 */ }
// 说话音量：0~1，只记在这台设备上
let voiceVolume = 1;
try { const v = parseFloat(localStorage.getItem('voiceVolume')); if (v >= 0 && v <= 1) voiceVolume = v; } catch { /* 用默认 */ }
let inCall = false; // 通话中：不管“念出它说的话”开没开都念
let hush = false; // 通话里按了“打断”：这次回复剩下的都不念了
let call = null;
let faceHome = null; // 通话时脸搬走了，记着原来的位置
const silent = () => muted && !inCall;
function reportVoices() {
  if (!synth) return;
  const voices = synth.getVoices().map((v) => ({ name: v.name, lang: v.lang, local: v.localService }));
  if (voices.length) api('/api/voice/browser', { voices }).catch(() => {});
}
if (synth) { reportVoices(); synth.addEventListener('voiceschanged', reportVoices); }
function setSound(s) {
  mySound = s || null;
  $('soundName').textContent = mySound ? `${mySound.by === 'user' ? '你给它装的' : '它挑的'}：${mySound.speaker ? `${mySound.speaker} · ` : ''}${mySound.name.replace(/^local:/, '')}` : '它还没给自己挑声音';
}
/** 念出来时不念代码、链接和标记符号。 */
function speakable(text) {
  return String(text)
    .replace(/```[\s\S]*?```/g, '（一段代码）')
    .replace(/https?:\/\/\S+/g, '（链接）')
    .replace(/[*_#>`~|[\]]/g, '')
    .trim();
}
let playing = Promise.resolve();
let herAudio = null;
/** 开着声音却没念出来，告诉服务器，它会察觉到。 */
function unheard(reason) { api('/api/voice/failed', { reason }).catch(() => {}); }
const CLIP_WAIT_MS = 25e3; // 服务器那边念太久就先把字发出来，不干等
let stopClip = null; // 关掉声音时，让正在念的这句马上算念完
/** 准备一句话的声音：服务器念的现在就开始生成（边放上一句边准备下一句）。没法念返回 null。 */
function prepareClip(text, s = mySound) {
  if (silent()) return null;
  const words = speakable(text);
  if (!words) return null;
  if (!s) { unheard('你还没有声音'); return null; }
  if (s.engine === 'local' || s.engine === 'edge') {
    // 服务器念（各浏览器听到的都一样）；服务器念不出来就换浏览器自己念，挑最像的那个声音
    const viaBrowser = (why) => browserVoiceFor(s).then((voice) => {
      if (voice) return { words, voice, s };
      unheard(`${s.name} 念不出来：${why}；这个浏览器里也没有中文声音`);
      return null;
    });
    const ready = Date.now() < serverVoiceDownUntil
      ? viaBrowser('服务器念不了')
      : api('/api/voice/speak', { text: words, sound: s }).catch((err) => {
        serverVoiceDownUntil = Date.now() + 5 * 60e3; // 5 分钟内不再先去试服务器
        return viaBrowser(err.message);
      });
    return { ready };
  }
  const ready = browserVoiceFor(s, true).then((voice) => {
    if (voice) return { words, voice, s };
    unheard(`用户这个浏览器里没有「${s.name}」这个声音`);
    return null;
  });
  return { ready };
}
// ---------- 浏览器自己念（服务器念不了时）：各浏览器的声音不一样，挑最像的 ----------
let serverVoiceDownUntil = 0;
let voicesLoaded = null;
/** Chrome 的声音列表是异步来的：等 voiceschanged，最多等 1.5 秒。 */
function browserVoices() {
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  if (!voicesLoaded) voicesLoaded = new Promise((resolve) => {
    const done = () => { synth.removeEventListener('voiceschanged', done); resolve(synth.getVoices()); };
    synth.addEventListener('voiceschanged', done);
    setTimeout(done, 1500);
  }).finally(() => { voicesLoaded = null; });
  return voicesLoaded;
}
// 认得出是男声的名字（Edge/Windows/苹果/谷歌常见的中文声音）；其余当女声
const MALE_VOICE = /yun|kangkang|wanlung|li-?mu|zhiwei|danny|male|男/i;
/** 给一个声音挑这个浏览器里最像的：同一个名字 > 同口音同性别 > 同性别中文 > 任何中文。exact 时只要同名的。 */
async function browserVoiceFor(s, exact = false) {
  const voices = await browserVoices();
  if (exact) return voices.find((v) => v.name === s.name) || null;
  const short = String(s.name).replace(/^(edge|local):/, '');
  const key = (short.match(/-([A-Za-z]+)Neural$/) || [])[1] || '';
  const lang = (short.match(/^[a-z]{2}-[A-Z]{2}/) || ['zh-CN'])[0].toLowerCase();
  const male = MALE_VOICE.test(short);
  let best = null, bestScore = 0;
  for (const v of voices) {
    const vl = String(v.lang || '').replace('_', '-').toLowerCase();
    if (!vl.startsWith('zh') && !/chinese|中文|普通话|國語|粤|粵/i.test(v.name)) continue;
    let score = 10;
    if (key && new RegExp(key, 'i').test(v.name)) score += 100;
    if (vl === lang) score += 20;
    if (MALE_VOICE.test(v.name) === male) score += 15;
    if (/natural|neural|online|premium|enhanced/i.test(v.name)) score += 5; // 新一代声音更像人
    if (score > bestScore) { best = v; bestScore = score; }
  }
  return best;
}
/** 浏览器一次念太长会被 Chrome 掐断（约 15 秒）：按句子切成小段。 */
function speechChunks(text, max = 120) {
  const parts = String(text).match(/[^。！？!?；;\n]+[。！？!?；;\n]*/g) || [String(text)];
  const out = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.length + p.length <= max) out[out.length - 1] = last + p;
    else for (let i = 0; i < p.length; i += max) out.push(p.slice(i, i + max));
  }
  return out.map((x) => x.trim()).filter(Boolean);
}
/** 用浏览器的声音念完一段（切好的几句依次念），念完才返回。 */
function browserSay(words, voice, s = {}) {
  return new Promise((done) => {
    const chunks = speechChunks(words);
    let i = 0;
    const next = () => {
      if (i >= chunks.length || silent() || hush) { done(); return; }
      const u = new SpeechSynthesisUtterance(chunks[i++]);
      u.voice = voice;
      u.lang = voice.lang;
      u.rate = s.rate ?? 1;
      u.pitch = s.pitch ?? 1;
      u.volume = voiceVolume;
      u.onend = next;
      u.onerror = (e) => { if (e.error !== 'interrupted' && e.error !== 'canceled') unheard(`浏览器念的时候出错：${e.error}`); done(); };
      if (synth.paused) synth.resume(); // Chrome 有时卡在暂停状态
      synth.speak(u);
    };
    next();
  });
}
// iOS Safari 要先在用户点过的那一下里念过一次，之后才让自动念
if (synth) {
  const unlock = () => {
    removeEventListener('pointerdown', unlock, true);
    try { const u = new SpeechSynthesisUtterance(''); u.volume = 0; synth.speak(u); } catch { /* 不支持就算了 */ }
  };
  addEventListener('pointerdown', unlock, true);
}
/** 等这句的声音准备好（最多等一会儿）。 */
function clipReady(clip) {
  if (!clip) return Promise.resolve(null);
  return Promise.race([clip.ready, pause(CLIP_WAIT_MS).then(() => null)]);
}
/** 放一句，放完才返回。 */
async function playClip(clip) {
  const r = await clipReady(clip);
  if (!r || silent() || hush) return;
  hud.setVoice(true);
  await new Promise((done) => {
    stopClip = done;
    if (r.url) {
      const a = new Audio(r.url);
      herAudio = a;
      a.volume = voiceVolume;
      a.onended = done;
      a.onerror = () => { unheard('声音文件放不出来'); done(); };
      a.play().catch((err) => { if (err.name === 'NotAllowedError') unheard('浏览器还不让放声音（用户要先在页面上点一下）'); done(); });
      return;
    }
    browserSay(r.words, r.voice, r.s).then(done);
  });
  hud.setVoice(false);
  stopClip = null;
}
/** 单独念一句（试听用），排在正在念的后面。 */
function speak(text, s = mySound) {
  const clip = prepareClip(text, s);
  playing = playing.then(() => playClip(clip));
}

// ---------- 它想改自己的代码：给你看差异，你同意才改 ----------
function showProposal(p) {
  if (document.getElementById(`prop-${p.id}`)) return;
  const { row: card, body } = msgRow('assistant', undefined, 'proposal');
  card.id = `prop-${p.id}`;
  body.append(el('span', '它想改自己的代码', 'msg-tag'));
  if (p.why) body.append(el('p', p.why, 'proposal-why'));
  for (const e of p.edits) {
    const box = el('details', undefined, 'proposal-edit');
    box.open = p.edits.length <= 2;
    box.append(el('summary', e.file));
    box.append(el('pre', e.find, 'diff-old'), el('pre', e.replace, 'diff-new'));
    body.append(box);
  }
  const row = el('div', undefined, 'proposal-actions');
  const yes = el('button', '同意并测试');
  const no = el('button', '不要', 'qbtn');
  const decide = async (approve) => {
    yes.disabled = no.disabled = true;
    markProposal(p.id, approve ? '正在跑测试…' : '');
    try { finishProposal(await api('/api/proposals/decide', { id: p.id, approve })); } catch (err) {
      markProposal(p.id, err.message);
      yes.disabled = no.disabled = false;
    }
  };
  yes.onclick = () => decide(true);
  no.onclick = () => decide(false);
  row.append(yes, no, el('span', '', 'proposal-status'));
  body.append(row);
  addLine(card);
}
function markProposal(id, text) {
  const s = document.querySelector(`#prop-${id} .proposal-status`);
  if (s) s.textContent = text;
}
function finishProposal(p) {
  const card = document.getElementById(`prop-${p.id}`);
  if (!card) return;
  for (const b of card.querySelectorAll('.proposal-actions button')) b.remove();
  markProposal(p.id, p.status === 'applied' ? `已改上：${p.result}${p.restart ? '（重启后生效）' : '（刷新页面生效）'}` : p.status === 'rejected' ? '没同意' : `没改上：${p.result}`);
}
/** 服务重启后，连上了就刷新页面。 */
function reloadWhenBack(tries = 0) {
  setTimeout(async () => {
    try { await api('/api/config'); location.reload(); } catch { if (tries < 40) reloadWhenBack(tries + 1); }
  }, 1500);
}

/** 一条一条发出来，中间停一下，长的停久一点。 */
const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
let spoken = Promise.resolve();
async function showParts(parts, options = {}) {
  // 出声的时候一句一句来：上一句念完，下一句才发出来；念着这句时先把下一句的声音备好
  let next = prepareClip(parts[0]);
  for (const [i, part] of parts.entries()) {
    const clip = next;
    next = i + 1 < parts.length ? prepareClip(parts[i + 1]) : null;
    if (clip && !hush) {
      setTyping(true);
      await clipReady(clip);
    } else if (i > 0) {
      setTyping(true);
      await pause(Math.min(1800, 500 + part.length * 25));
    }
    if (options.doc) addDoc(part, i === 0 ? options : {});
    else addMessage('assistant', part, i === 0 ? options : {});
    sfx('msg');
    if (call?.on) call.speaking(speakable(part));
    if (clip) {
      if (i + 1 < parts.length) setTyping(true);
      await playClip(clip);
    }
  }
  if ($('stop').hidden) setTyping(false);
}
function setTyping(on) {
  face.setTalking(on);
  hud.setTalking(on);
  const current = log.querySelector('.typing');
  if (!on) { if (current) current.remove(); return; }
  if (current) return;
  const dots = el('div', undefined, 'typing');
  dots.dataset.label = '正在想';
  dots.setAttribute('aria-label', '正在回复');
  dots.append(el('i'), el('i'), el('i'));
  log.append(dots);
  log.scrollTop = log.scrollHeight;
}
function addImages(ids, role = 'assistant') {
  const { row: box, body } = msgRow(role, undefined, 'msg-images');
  for (const id of ids) {
    const img = el('img');
    img.src = `/api/image/${id}`;
    img.alt = `图片 ${id}`;
    img.title = '点开看大图';
    img.tabIndex = 0;
    body.append(img);
  }
  addLine(box);
  return box;
}
// 聊天里的图片：点开看大图
function openViewer(src, alt) {
  $('viewerImg').src = src;
  $('viewerImg').alt = alt || '';
  $('viewer').showModal();
}
log.addEventListener('click', (e) => {
  const img = e.target.closest('.msg-images img');
  if (img) openViewer(img.src, img.alt);
});
log.addEventListener('keydown', (e) => {
  const img = e.target.closest('.msg-images img');
  if (img && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); openViewer(img.src, img.alt); }
});
$('closeViewer').onclick = () => $('viewer').close();
$('viewer').addEventListener('click', (e) => { if (e.target === $('viewer')) $('viewer').close(); });
// 记忆活动收进一条可展开的小字，不打断对话
let traceGroup = null;
function traceBox() {
  const last = [...log.children].filter((c) => !c.classList.contains('typing')).pop();
  if (traceGroup && last === traceGroup.root) return traceGroup;
  const root = el('details', undefined, 'trace-group');
  root.open = true; // 过程默认展开，始终能看到它想了什么、查了什么；想收起可以自己点
  const summary = el('summary');
  const body = el('div', undefined, 'trace-body');
  root.append(summary, body);
  addLine(root);
  traceGroup = { root, summary, body, count: 0 };
  return traceGroup;
}
function addTrace(tag, text, ids = []) {
  const box = traceBox();
  box.count++;
  box.summary.textContent = `${box.count} 步 · ${tag ? `${tag} ` : ''}${text}`;
  const line = el(ids.length ? 'button' : 'div', undefined, 'trace');
  if (ids.length) line.type = 'button';
  if (tag) line.append(el('b', tag));
  line.append(text);
  if (ids.length) line.onclick = () => {
    const n = nodes.get(ids[0]);
    if (!n) return;
    setSelected({ kind: 'source', id: ids[0] });
    if (document.body.classList.contains('view-brain')) flyToNode(n);
  };
  box.body.append(line);
  logEvent(tag || '·', text);
  if (ids.length) markLit(ids);
}

// 激活一层层扩散：先亮直接相关的球，再沿隧道传出去
function showSurface(e) {
  addTrace(e.returning ? '翻到' : e.drift ? '走神' : '浮现', e.items.map((i) => `「${i.title}」`).join(''), e.items.map((i) => i.id));
  for (const item of e.items) {
    setTimeout(() => { const n = nodes.get(item.id); if (n) n.active = Math.max(n.active, item.activation); }, item.hop * 600);
  }
  for (const edge of e.edges) {
    setTimeout(() => {
      const l = links.get(key(edge.from, edge.to));
      if (l) l.active = 1;
      if (!nodes.has(edge.from) || !nodes.has(edge.to)) return;
      const hops = [{ ...edge, width: edge.width ?? Infinity }];
      addPulse(hops, { scale: 0.9, speed: hopSpeed(hops[0]) * 2 });
    }, (edge.hop - 1) * 600);
  }
}

let chatSending = false; // 这个页面自己在等一轮回答（期间别把自己当「别的页面」去同步记录）
let boot = null;
function connect() {
  const events = new EventSource('/api/events');
  // 重新连上时看看服务是不是换过了：换过就刷新，免得还跑着旧页面代码
  events.onopen = async () => {
    try {
      const now = (await api('/api/boot')).boot;
      if (boot && now !== boot) location.reload();
      boot = now;
    } catch { /* 下次再看 */ }
    // 刷新 / 重连后：把服务器上正在回的那一轮接回来（或补上刚答完的记录）
    if (boot) resumePendingTurn();
  };
  events.onmessage = (m) => {
    const e = JSON.parse(m.data);
    if (e.type === 'graph') loadGraph(e.graph);
    if (e.type === 'graph-delta') applyGraphDelta(e);
    if (e.type === 'doing') { renderDoing(e.text); if (e.text) pulseKernel('agent'); }
    if (e.type === 'sound') setSound(e.sound);
    if (e.type === 'sound-try') speak(e.text, e.sound);
    if (e.type === 'proposal') showProposal(e.proposal);
    if (e.type === 'proposal-testing') markProposal(e.id, '正在跑测试…');
    if (e.type === 'proposal-done') finishProposal(e.proposal);
    if (e.type === 'restarting') { addMessage('error', '它的代码改好了，正在重启，几秒后自动刷新'); reloadWhenBack(); }
    if (e.type === 'sleep') {
      setSleeping(e.state === 'start');
      if (e.state === 'start') {
        addTrace('睡眠', '开始整理思绪');
        fx('sleep');
        sfx('sleep');
        showHudBanner('SLEEP', '睡眠巩固启动');
      } else if (e.error) addMessage('error', `睡眠出错：${e.error}`);
      else {
        const s = e.summary;
        addTrace(s.interrupted ? '醒来' : '醒来', `处理 ${s.processed} 个念头：留下 ${s.kept}，忘掉 ${s.forgotten}，还剩 ${s.remaining}${s.retold ? `，重温 ${s.retold} 条记忆` : ''}${s.usedModel ? '' : '（未调用模型，只用规则）'}`);
        showHudBanner('AWAKE', '唤醒完成 · 意识在线');
        face.flash('wake');
        sfx('wake');
      }
    }
    if (e.type === 'return') {
      addTrace('回神', `隔了 ${e.ago}，先翻翻手边的 ${e.desk} 件事，这段时间经历了 ${e.lived} 件事`);
      showHudBanner('SYNC', '回神完成 · 记忆已就位');
    }
    if (e.type === 'image' && e.by !== 'user') {
      addImages([e.id]);
      lastHistory.push({ role: 'assistant', images: [e.id], at: Date.now(), ...(working || currentView === 'work' ? { work: true } : {}) });
    }
    if (e.type === 'made' && e.file) {
      addMade([e.file]);
      lastHistory.push({ role: 'assistant', made: [e.file], at: Date.now(), ...(working || currentView === 'work' ? { work: true } : {}) });
      logEvent('FILE', `交了${e.file.kind}《${e.file.name}》`);
      refreshFiles();
    }
    if (e.type === 'schedule') refreshFiles();
    if (e.type === 'clock') renderClock(e.clock);
    if (e.type === 'gear') {
      pulseKernel('agent');
      const name = LEVEL_NAME[e.level] || '正常';
      const t = log.querySelector('.typing');
      if (t) {
        t.dataset.label = e.work
          ? `工作中 · ${e.auto ? `自动${e.escalated ? '↑' : '·'}` : ''}${name} · 正在找材料、写`
          : `${e.auto ? `自动${e.escalated ? '↑' : '·'}` : ''}${name} · 正在想`;
      }
      if (e.auto && gear === 0) setAutoResolved(e.level, !!e.escalated);
      logEvent('GEAR', `${e.work ? '工作 · ' : ''}${name}${e.auto ? (e.escalated ? '（自动中途升挡）' : '（自动判断）') : ''}${e.model ? ` · ${e.model}` : ''}`);
    }
    if (e.type === 'surface') {
      pulseKernel('memory');
      showSurface(e);
      if (!e.drift && Array.isArray(e.items) && e.items.length) face.flash('recall');
      if (!e.drift && Array.isArray(e.items) && e.items.length >= 3) {
        showHudBanner('RECALL', `联想起 ${e.items.length} 处记忆节点`, { throttle: 15000, duration: 1500 });
      }
    }
    if (e.type === 'spoke') {
      spoken = spoken.then(() => showParts(e.parts, { proactive: true }));
    }
    // 这一轮结束了（别的页面发的，或这个页面刷新前发的那一轮）：不是自己在等，就把记录补齐
    if (e.type === 'chat-done' || e.type === 'chat-error') {
      if (!chatSending) syncChatLog(e.type === 'chat-error' ? e.message : '');
    }
    if (e.type === 'growth') {
      if (e.thought) fates.set(e.thought, { target: e.target });
      if (e.rule === '搬家' && e.from && e.to) queueMove(e.from, e.to);
      if (e.rule === '回放' && e.sequence && e.sequence.length > 1) {
        const hops = [];
        for (let i = 1; i < e.sequence.length; i++) {
          const l = links.get(key(e.sequence[i - 1], e.sequence[i]));
          hops.push({ from: e.sequence[i - 1], to: e.sequence[i], width: l ? l.data.width : 2 });
        }
        addPulse(hops, { scale: 0.9, speed: 0.012 });
      }
      if (!e.quiet && !(asleep && e.rule === '汇入')) addTrace(e.rule, e.message, e.ids);
      for (const id of e.ids) if (nodes.has(id)) nodes.get(id).active = 1;
    }
    if (e.type === 'action') {
      addTrace('', e.text, e.ids);
      for (const id of e.ids) if (nodes.has(id)) nodes.get(id).active = 1;
      if (e.route && e.route.length) {
        const hops = e.route.map((h) => ({ ...h, width: h.width ?? Infinity }));
        addPulse(hops, { scale: 1.3 });
        for (const h of hops) { const l = links.get(key(h.from, h.to)); if (l) l.active = 1; }
      }
    }
  };
}

// ---------- 刷新 / 重连时接回正在回的那一轮 ----------
// 回答落库前，这条提问还不在 /api/history 里：先把它补到页面上并进入等待，答完由 chat-done 推回来
function pendingMessageOf(p) {
  return {
    role: 'user', content: p.message || '', at: p.at,
    ...(p.work ? { work: true } : {}),
    ...(p.images && p.images.length ? { images: p.images } : {}),
    ...(p.files && p.files.length ? { files: p.files } : {}),
    ...(p.quote ? { quote: p.quote } : {}),
  };
}
async function syncChatLog(errorMessage = '') {
  try {
    const list = await api('/api/history');
    if (Array.isArray(list)) renderHistory(list);
    setBusy(false);
    if (errorMessage) addMessage('error', errorMessage);
  } catch { /* 网络抖一下：下次打开页面会重新读记录 */ }
}
async function resumePendingTurn() {
  let info = null;
  try { info = await api('/api/pending'); } catch { return; }
  const busyNow = !!($('send') && $('send').disabled);
  if (info && info.running && info.pending) {
    if (chatSending) return; // 自己正在发的这条，由 sendNow 自己接
    const m = pendingMessageOf(info.pending);
    const seen = lastHistory.some((x) => x && x.role === 'user' && x.at === m.at && x.content === m.content);
    if (!seen) {
      lastHistory.push(m);
      renderHistory(lastHistory);
    }
    if (!busyNow) setBusy(true);
    scrollLogBottom();
    return;
  }
  if (busyNow && !chatSending) {
    // 等待中的那一轮已经结束（刚好错过了推送）：把记录补回来
    await syncChatLog('');
    return;
  }
  // 页面读完记录到这一刻之间刚好答完：再对一次记录
  if (!chatSending) {
    try {
      const list = await api('/api/history');
      if (Array.isArray(list) && JSON.stringify(list) !== JSON.stringify(lastHistory)) renderHistory(list);
    } catch { /* ignore */ }
  }
}

let config = {};
// ---------- 待发送的图片 ----------
const MAX_PENDING = 4;
const MAX_SIDE = 1600;
const pending = [];
const MAX_DOCS = 3;
const pendingDocs = []; // { id, name } 已上传好的；{ name, loading: true } 正在上传
function renderPending() {
  $('pending').hidden = !pending.length && !pendingDocs.length;
  $('pending').replaceChildren(...pending.map((id) => {
    const item = el('button', undefined, 'pending-item');
    item.type = 'button';
    item.title = '移除这张图';
    const img = el('img');
    img.src = `/api/image/${id}`;
    img.alt = `待发送的图片 ${id}`;
    item.append(img);
    item.onclick = () => { pending.splice(pending.indexOf(id), 1); renderPending(); };
    return item;
  }), ...pendingDocs.map((doc) => {
    const item = el('button', undefined, `pending-doc${doc.loading ? ' loading' : ''}`);
    item.type = 'button';
    item.title = doc.loading ? '正在读取…' : '移除这个文件';
    item.append(el('span', `📄 ${doc.name}${doc.loading ? '（读取中）' : ''}`));
    item.onclick = () => { if (doc.loading) return; pendingDocs.splice(pendingDocs.indexOf(doc), 1); renderPending(); };
    return item;
  }));
}
const DOC_RE = /\.(txt|md|markdown|pdf|docx|pptx|csv|tsv|json|xlsx|png|jpe?g|webp|bmp)$/i;
async function addDocFile(file) {
  if (!DOC_RE.test(file.name)) { addMessage('error', `《${file.name}》读不了：只能发 txt、md、pdf、docx、pptx、csv、json、xlsx、png、jpg、webp、bmp`); return; }
  if (pendingDocs.length >= MAX_DOCS) { addMessage('error', `一次最多 ${MAX_DOCS} 个文件`); return; }
  if (file.size > 8 * 1024 * 1024) { addMessage('error', `《${file.name}》太大了，最多 8MB`); return; }
  const doc = { name: file.name, loading: true };
  pendingDocs.push(doc);
  renderPending();
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    const r = await api('/api/file', { name: file.name, data: btoa(bin) });
    Object.assign(doc, { id: r.id, name: r.name, loading: false });
    if (r.cut) addNotice(`《${r.name}》太长，只留了前 ${r.chars} 字`);
  } catch (err) {
    pendingDocs.splice(pendingDocs.indexOf(doc), 1);
    addMessage('error', `《${file.name}》读不了：${err.message}`);
  }
  renderPending();
}
$('attachDoc').onclick = () => $('docFile').click();
$('docFile').onchange = async () => {
  const chosen = [...$('docFile').files];
  $('docFile').value = '';
  for (const file of chosen) await addDocFile(file);
};
/** 统一压成不大的 JPEG 再上传，省流量也省模型费用。 */
async function addImageFile(file) {
  if (!file.type.startsWith('image/')) return;
  if (pending.length >= MAX_PENDING) { addMessage('error', `一次最多 ${MAX_PENDING} 张图片`); return; }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const { id } = await api('/api/image', { data: canvas.toDataURL('image/jpeg', 0.85) });
  pending.push(id);
  renderPending();
}
async function addImageFiles(files) {
  for (const file of files) {
    try {
      await addImageFile(file);
    } catch (err) {
      addMessage('error', `图片读不了：${err.message}`);
    }
  }
}
$('attach').onclick = () => $('file').click();
$('file').onchange = async () => {
  await addImageFiles([...$('file').files]);
  $('file').value = '';
};
$('input').addEventListener('paste', (e) => {
  const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
  if (!files.length) return;
  e.preventDefault();
  addImageFiles(files);
});
$('composer').addEventListener('dragover', (e) => { e.preventDefault(); $('composer').classList.add('dropping'); });
$('composer').addEventListener('dragleave', () => $('composer').classList.remove('dropping'));
$('composer').addEventListener('drop', (e) => {
  e.preventDefault();
  $('composer').classList.remove('dropping');
  const dropped = [...e.dataTransfer.files];
  addImageFiles(dropped.filter((f) => f.type.startsWith('image/')));
  (async () => { for (const f of dropped.filter((x) => !x.type.startsWith('image/'))) await addDocFile(f); })();
});
$('shot').onclick = async () => {
  if (pending.length >= MAX_PENDING) { addMessage('error', `一次最多 ${MAX_PENDING} 张图片`); return; }
  $('shot').disabled = true;
  try {
    const { id } = await api('/api/screenshot', {});
    pending.push(id);
    renderPending();
  } catch (err) {
    addMessage('error', err.message);
  } finally {
    $('shot').disabled = false;
  }
};
function setBusy(busy) {
  $('send').disabled = busy;
  $('stop').hidden = !busy;
  setTyping(busy);
  if (!busy && gear === 0) clearAutoResolved();
}
/** 发一条消息。通话里说的话从 extra.message 来，不带输入框里的附件，出错了抛给通话那边显示。 */
async function sendNow(extra = {}) {
  const inCallMsg = extra.call === true;
  hush = false;
  const message = inCallMsg ? String(extra.message || '').trim() : $('input').value.trim();
  if (!inCallMsg && pendingDocs.some((d) => d.loading)) { addMessage('error', '文件还在读取，等一下再发'); return; }
  const images = inCallMsg ? [] : pending.splice(0);
  const docs = inCallMsg ? [] : pendingDocs.splice(0).map(({ id, name }) => ({ id, name }));
  if (!message && !images.length && !docs.length) return;
  if (!config.ready) {
    pending.push(...images); pendingDocs.push(...docs); openApiTab();
    if (inCallMsg) throw new Error('先填好 API 设置才能通话');
    return;
  }
  if (!inCallMsg) $('input').value = '';
  sfx('send');
  fitInput();
  renderPending();
  const quote = quoting;
  setQuoting(null);
  const shown = images.length ? addImages(images, 'user') : null;
  const mine = message || docs.length ? addMessage('user', message, { at: Date.now(), quote, files: docs }) : null;
  const item = { nodes: [shown, mine].filter(Boolean), message, images, files: docs, quote, inflight: true };
  offerRecall(item);
  setBusy(true);
  historyReqSeq++;
  const sentAt = Date.now();
  const isWorkSend = !inCallMsg && (working || currentView === 'work');
  scrollLogBottom();
  try {
    chatSending = true;
    const { parts, noReply, doc, quote: hers } = await api('/api/chat', { message, images, gear, ...(isWorkSend ? { work: true } : {}), ...(inCallMsg ? { call: true } : {}), ...(docs.length ? { files: docs.map((d) => d.id) } : {}), ...(quote ? { quote } : {}), emp: empKey || 'local' });
    item.inflight = false;
    // 同步推进本地缓存，防止切对话/工作视图时刚发出的消息丢失
    const wt = isWorkSend ? { work: true } : {};
    lastHistory.push({ role: 'user', content: message, at: sentAt, ...wt, ...(images.length ? { images } : {}), ...(docs.length ? { files: docs } : {}), ...(quote ? { quote } : {}), ...(noReply ? { leftOnRead: true } : {}) });
    if (noReply) markRead(mine);
    await showParts(parts, { ...(hers ? { quote: hers } : {}), ...(doc ? { doc: true } : {}) });
    (parts || []).forEach((part, i) => lastHistory.push({ role: 'assistant', content: part, at: Date.now(), ...wt, ...(i === 0 && hers ? { quote: hers } : {}), ...(doc ? { doc: true } : {}) }));
    scrollLogBottom();
  } catch (err) {
    item.inflight = false;
    if (item.recalled) return; // 你撤回了它：原话已经回到输入框
    addMessage('error', err.message);
    if (inCallMsg) throw err;
    if (!quoting) setQuoting(quote);
    $('input').value = $('input').value || message;
    fitInput();
    pending.push(...images);
    pendingDocs.push(...docs);
    renderPending();
  } finally {
    chatSending = false;
    setBusy(false);
  }
}
$('composer').onsubmit = (event) => { event.preventDefault(); sendNow(); };
function fitInput() {
  const input = $('input');
  input.style.height = 'auto';
  input.style.height = `${input.scrollHeight}px`;
}
$('input').addEventListener('input', fitInput);
// 服务器能听写（SenseVoice）就用服务器的；不能时用浏览器自带的识别
const serverHear = () => !!(config && config.hear);
const mic = setupMic({ button: $('mic'), input: $('input'), fit: fitInput, note: (t) => addNotice(t), server: serverHear });
// 通话：说完停一下就发，它念完再接着听
call = setupCall({
  button: $('callBtn'),
  overlay: $('call'),
  server: serverHear,
  send: (words) => sendNow({ call: true, message: words }),
  interrupt: () => {
    hush = true;
    if (synth) synth.cancel();
    if (herAudio) herAudio.pause();
    if (stopClip) stopClip();
  },
  note: (t) => addNotice(t),
  // 通话时把它的脸搬到通话界面正中，灯屏铺满整个屏幕（脸始终整张在正中），挂断再放回去
  onOpen: () => {
    mic?.cancel();
    inCall = true;
    const canvas = $('face');
    faceHome = { parent: canvas.parentNode, next: canvas.nextSibling };
    $('call').querySelector('.call-face').append(canvas);
    face.setPlain(true);
    fitCallFace();
    addEventListener('resize', fitCallFace);
    $('call').focus();
  },
  onClose: () => {
    inCall = false;
    hush = false;
    face.setListening(false);
    face.setPlain(false);
    removeEventListener('resize', fitCallFace);
    face.fit();
    $('face').style.width = $('face').style.height = '';
    if (faceHome) faceHome.parent.insertBefore($('face'), faceHome.next);
    faceHome = null;
  },
  onPhase: (p) => face.setListening(p === 'listening'),
});

// ---------- 思考挡位：滑块 0 自动、1 快速、2 正常、3 深思、4 超频。只管它想多深，不额外费精力 ----------
const GEAR_NAMES = ['自动', '快速', '正常', '深思', '超频'];
const GEAR_WHEN = [
  '多信号智能路由 · 简短秒回、难题深思、冲突超频，复杂中途动态升挡',
  '极速直答 · 跳过前置判断与多余联想，低延迟省消耗',
  '平衡日常 · 完整情绪感知与适度记忆联想',
  '深度拆解 · 扩大记忆召回、启用深度推理并复用做法',
  '全力推演 · 顶级模型 + 全量记忆挖掘 + 对抗式草稿自查反驳',
];
const LEVEL_NAME = { fast: '快速', quick: '正常', deep: '深思', super: '超频' };
let gear = 0;
let autoResolved = null; // 自动模式本轮实时命中的挡位（{ level, escalated }）
let lastAutoLevel = '';
try { gear = Math.max(0, Math.min(4, Math.trunc(Number(localStorage.getItem('gear'))) || 0)); } catch { /* 存不了就用自动 */ }
function setAutoResolved(level, escalated = false) {
  autoResolved = level ? { level, escalated } : null;
  if (level) lastAutoLevel = level;
  renderGear();
}
function clearAutoResolved() {
  if (!autoResolved) return;
  autoResolved = null;
  renderGear();
}
function renderGear() {
  $('gear').value = String(gear);
  $('gear').setAttribute('aria-valuetext', `${GEAR_NAMES[gear]}：${GEAR_WHEN[gear]}`);
  const liveAuto = gear === 0 && autoResolved ? `自动${autoResolved.escalated ? '↑' : '·'}${LEVEL_NAME[autoResolved.level] || ''}` : '';
  $('gearName').textContent = liveAuto || GEAR_NAMES[gear];
  $('gearBtnName').textContent = liveAuto || GEAR_NAMES[gear];
  $('gearWhen').textContent = GEAR_WHEN[gear];
  const was = $('gearWrap').dataset.gear;
  $('gearWrap').dataset.gear = String(gear);
  if (gear === 0 && autoResolved) $('gearWrap').dataset.resolved = autoResolved.level;
  else delete $('gearWrap').dataset.resolved;
  if (was !== undefined && was !== String(gear)) { // 换挡：能量条闪一下、角框弹一下
    const w = $('gearWrap');
    w.classList.remove('shift', 'up', 'down');
    void w.offsetWidth;
    w.classList.add('shift', Number(was) < gear ? 'up' : 'down');
  }
  const autoTip = gear === 0 && lastAutoLevel ? `（上次自动：${LEVEL_NAME[lastAutoLevel]}）` : '';
  $('gearPop').title = `思考挡位 · ${GEAR_NAMES[gear]}${autoTip}：${GEAR_WHEN[gear]}（往右拖，它想得越深）`;
  $('gear').style.setProperty('--k', String(gear / 4));
}
// 手机上：点按钮，滑块从上面弹出来；点别处或按 Esc 收起
function openGearPop(open) {
  $('gearWrap').classList.toggle('open', open);
  $('gearBtn').setAttribute('aria-expanded', String(open));
  if (open) $('gear').focus();
}
$('gearBtn').addEventListener('click', () => openGearPop(!$('gearWrap').classList.contains('open')));
document.addEventListener('pointerdown', (e) => { if ($('gearWrap').classList.contains('open') && !e.target.closest('#gearWrap')) openGearPop(false); });
$('gearPop').addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('gearWrap').classList.contains('open')) { e.preventDefault(); openGearPop(false); $('gearBtn').focus(); } });
// ---------- 工作模式：独立模块 WORKSPACE（在「02 工作」中默认且始终开启，在「01 对话」中关闭） ----------
function setWorking(on) {
  working = !!on;
  $('composer').classList.toggle('working', working);
  if (!/睡觉/.test($('input').placeholder)) $('input').placeholder = working ? WORK_HINT : '和它说点什么…';
}
$('gear').addEventListener('input', () => {
  gear = Number($('gear').value) || 0;
  try { localStorage.setItem('gear', String(gear)); } catch { /* 只是这次有效 */ }
  renderGear();
});
renderGear();
$('input').addEventListener('keydown', (e) => {
  // isComposing：中文输入法选词时按回车不发送
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault();
    $('composer').requestSubmit();
  }
});
$('stop').onclick = () => api('/api/stop', {});
// 头像：点开是设置
const prefsFills = [fillVoicePick]; // 其余几页的在 prefs-panels.js 里推进来
const openPrefs = (page) => {
  $('prefs').showModal();
  prefsFills.forEach((fill) => fill());
  if (typeof page === 'string' && prefTabs.some((t) => t.dataset.page === page)) openPrefPage(page);
  else if (prefTabs.some((t) => t.dataset.page === 'learning' && t.getAttribute('aria-selected') === 'true')) ensureHub().show('learning');
};
$('openPrefs').onclick = openPrefs;
$('tabPrefs').onclick = openPrefs;
// （旧版右栏的折叠分组：控制台版每节都很短，不再折叠）
(() => {
  return;
  let folded = [];
  try { folded = JSON.parse(localStorage.getItem('foldedGroups') || '[]'); } catch { /* 默认都展开 */ }
  for (const h of document.querySelectorAll('#summary h3')) {
    const group = document.createElement('div');
    group.className = 'fold';
    h.before(group);
    const items = [h];
    for (let n = h.nextElementSibling; n && n.tagName !== 'H3'; n = n.nextElementSibling) items.push(n);
    group.append(...items);
    const key = h.id || h.textContent.trim();
    if (folded.includes(key)) group.classList.add('folded');
    h.tabIndex = 0;
    h.setAttribute('role', 'button');
    h.setAttribute('aria-expanded', String(!group.classList.contains('folded')));
    const toggle = () => {
      const now = group.classList.toggle('folded');
      h.setAttribute('aria-expanded', String(!now));
      folded = now ? [...new Set([...folded, key])] : folded.filter((k) => k !== key);
      try { localStorage.setItem('foldedGroups', JSON.stringify(folded)); } catch { /* 记不住就算了 */ }
    };
    h.onclick = toggle;
    h.onkeydown = (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } };
  }
})();
// 对话 / 脑图：中间一栏的两个视图（记在这台浏览器里）；低性能模式只有对话
// 模块都是中间的页面：对话、脑图、本子、图片、设置。本子、图片、设置用的还是 <dialog>，但不弹出来，开着就是那一页
const PAGES = { notebook: $('notebook'), gallery: $('gallery'), files: $('files'), prefs: $('prefs'), feed: $('companyFeed') };
const VIEW_INFO = {
  chat: ['DLG-01', 'DIALOG', () => `/ 对话 · 和${herLabel}`, 'tabChat'],
  work: ['WRK-02', 'WORKSPACE', () => '/ 工作 · 默认工作模式，输出完整文档与文件', 'tabWork'],
  brain: ['BRN-08', 'NEURAL MAP', () => '/ 脑图 · 三维神经网', 'tabBrain'],
  notebook: ['LIB-09', 'LIBRARY', () => '/ 图书馆 · 它自己写的一本本书与篇目', 'openNotebook'],
  gallery: ['GAL-10', 'GALLERY', () => '/ 图片 · 它画的画和截的网页', 'openGallery'],
  files: ['FIL-11', 'FILES', () => '/ 资料 · 它交的文件、资料库、定好的事', 'openFiles'],
  prefs: ['SET-12', 'SETTINGS', () => '/ 设置', 'tabPrefs'],
  hub: ['HUB-13', 'HUB', () => '/ 中枢 · 产品矩阵总览、快捷提问与最近经历', 'tabHub'],
  tools: ['TOOL-14', 'TOOLBOX', () => '/ 智能工具 · 公式助手、文本摘要、表格转换、数据导出', 'tabTools'],
  advisor: ['ADV-15', 'ADVISOR', () => '/ 诊断与建议 · 记忆、用量、学习与状态的体检与建议', 'tabAdvisor'],
  weekly: ['WKL-16', 'WEEKLY REPORT', () => '/ 每周报告 · 最近 7 天使用、用量费用与经历流', 'tabWeekly'],
  memory: ['MEM-17', 'MEMORY', () => '/ 记忆管理 · 搜索、筛选、查看、忘掉、整理睡眠', 'tabMemory'],
  feed: ['ALL-19', 'ALL HANDS', () => '/ 总对话 · 全部员工对知远中枢的提问与回答（员工匿名）', ''],
};
let currentView = 'hub';
let hubCtl = null; // 原智能中枢各模块的控制器（总览 / 工具 / 诊断 / 周报 / 记忆管理 / 自学习，第一次用到时再初始化）
let feedCtl = null; // 总对话页控制器（加载匿名问答台账）
let lastMain = 'hub'; // 从本子、图片、设置返回时回到智能中枢总览（或离开前停留的主视图）
const HUB_VIEWS = new Set(['hub', 'tools', 'advisor', 'weekly', 'memory']); // 原智能中枢的模块：现在各有各的左侧栏入口
function hubModuleOf(v) { return v === 'hub' ? 'overview' : v === 'tools' ? 'toolbox' : v; }
function ensureHub() {
  if (!hubCtl) {
    hubCtl = setupHub({
      api,
      // 对话页保留原样：把话填进输入框发出去，由知远中枢回复
      ask: askHub,
      go: hubGo,
    });
  }
  return hubCtl;
}
// 把一句话发给知远中枢对话（快捷提问 / 全局搜索里「问知远中枢」都用它）
function askHub(q) { setView('chat'); $('input').value = q; $('input').dispatchEvent(new Event('input')); sendNow().catch((err) => addMessage('error', err.message)); }
function hubGo(dest, arg) {
  const d = String(dest || '');
  if (d === 'memory' || d === 'brain:memory' || d === 'starmap' || d === 'brain:starmap') { openMemory(arg); return; }
  if (d === 'brain' || d === 'brain:net') { setView('brain'); return; }
  if (d === 'learning') { openPrefs('learning'); return; }
  if (HUB_VIEWS.has(d)) { setView(d); return; }
  if (Object.hasOwn(VIEW_INFO, d)) setView(d);
}
function openMemory(openId) {
  if (currentView !== 'memory') setView('memory');
  if (openId) ensureHub().openMemory(String(openId));
  else if (currentView === 'memory') ensureHub().show('memory');
}
// 全局搜索命令面板（Ctrl+K / 顶栏「搜索」）：记忆、图书馆、资料、文件、技能、做法、日程一网打尽
setupPalette({ api, go: hubGo, openMemory, ask: askHub });
let lastHistory = [];
let historyReqSeq = 0;
function scrollLogBottom() {
  const log = $('log');
  if (!log) return;
  requestAnimationFrame(() => {
    log.scrollTop = log.scrollHeight;
    setTimeout(() => { log.scrollTop = log.scrollHeight; }, 80);
  });
}
let viewHistoryTask;
function setView(v, { refreshHistory = true } = {}) {
  if (!Object.hasOwn(VIEW_INFO, v) || (v === 'brain' && PERF)) v = 'hub';
  const changed = v !== currentView;
  currentView = v;
  if (v === 'chat' || v === 'work' || v === 'brain' || HUB_VIEWS.has(v)) lastMain = v;
  document.body.classList.toggle('view-brain', v === 'brain');
  document.body.classList.toggle('view-work', v === 'work');
  document.body.classList.toggle('view-hub', v === 'hub');
  document.body.classList.toggle('view-tools', v === 'tools');
  document.body.classList.toggle('view-advisor', v === 'advisor');
  document.body.classList.toggle('view-weekly', v === 'weekly');
  document.body.classList.toggle('view-memory', v === 'memory');
  if (v === 'chat' || v === 'work') setWorking(v === 'work');
  if ($('chatPanelCode') && $('chatPanelTitle')) {
    $('chatPanelCode').textContent = v === 'work' ? 'WRK-02' : 'LOG-02';
    $('chatPanelTitle').replaceChildren(el('span', v === 'work' ? 'WORKSPACE' : 'CONVERSATION', 'en'), v === 'work' ? '/ 工作记录' : '/ 对话记录');
  }
  if ($('tabVitals')) {
    $('tabVitals').replaceChildren(el('span', v === 'brain' ? 'VITALS' : 'KERNEL', 'en'), el('b', v === 'brain' ? '生理' : '内核'));
  }
  document.body.dataset.page = PAGES[v] ? v : '';
  for (const [name, dlg] of Object.entries(PAGES)) {
    if (name === v) { if (!dlg.open) dlg.show(); } else if (dlg.open) dlg.close();
  }
  for (const [name, info] of Object.entries(VIEW_INFO)) { const btn = info[3] && $(info[3]); if (btn) btn.setAttribute('aria-pressed', String(name === v)); }
  const [code, title, sub] = VIEW_INFO[v];
  $('pageCode').textContent = code;
  $('pageTitle').textContent = title;
  $('pageSub').textContent = sub();
  if (changed) {
    sfx('page');
    const head = document.querySelector('.page-h');
    head.classList.remove('swap');
    requestAnimationFrame(() => requestAnimationFrame(() => { if (currentView === v) head.classList.add('swap'); }));
    if (PAGES[v] || HUB_VIEWS.has(v)) { setSummary(false); toggleSessions(false); }
    if (v === 'feed' && feedCtl) feedCtl.loadFeed();
    if (HUB_VIEWS.has(v)) ensureHub().show(hubModuleOf(v));
    clearTimeout(viewHistoryTask);
    if (refreshHistory && (v === 'chat' || v === 'work')) {
      const reqSeq = ++historyReqSeq;
      viewHistoryTask = setTimeout(() => {
        if (currentView !== v || reqSeq !== historyReqSeq) return;
        // 正在生成回复：DOM 里有还没落库的流式内容，千万别重画，否则就"丢"了。
        // 这一轮结束后 chat-done 会把它补进 lastHistory，下次切换再同步。
        if ($('send').disabled) { scrollLogBottom(); return; }
        // 切回对话：保留当前 DOM，直接向服务器取真实历史再画，不先用本地缓存清空重建。
        // 旧写法先 renderHistory(lastHistory) 会清空聊天区；若这一刻正在发送（send.disabled），
        // 下面服务器结果被 return 跳过，缓存又不全，界面就空了——即"切走再点回来内容丢失"。
        api('/api/history').then((list) => {
          if (currentView !== v || reqSeq !== historyReqSeq) return;
          if ($('send').disabled) return; // 请求期间又开始回答了：保住当前流式内容
          if (Array.isArray(list)) {
            renderHistory(list);
            scrollLogBottom();
          }
        }).catch(() => {
          // 网络抖一下：只有界面真被清空时才用缓存兜底，别留白
          if (currentView === v && reqSeq === historyReqSeq && !log.hasChildNodes() && lastHistory.length) renderHistory(lastHistory);
        });
      }, 0);
    } else if (v === 'chat' || v === 'work') {
      scrollLogBottom();
    }
  } else if (v === 'chat' || v === 'work') {
    scrollLogBottom();
  } else if (HUB_VIEWS.has(v)) {
    ensureHub().show(hubModuleOf(v));
  }
  if (v === 'chat' || v === 'work' || v === 'brain' || HUB_VIEWS.has(v)) { try { localStorage.setItem('view', v); } catch { /* 存不了就只管这一次 */ } }
  syncPhoneNav();
}
// 页面里的“返回”（以及原来调 showModal / close 的地方）：打开就是切到那一页，关上就回到对话、工作或脑图
for (const [name, dlg] of Object.entries(PAGES)) {
  dlg.showModal = () => setView(name);
  dlg.addEventListener('close', () => { if (!dlg.open && currentView === name) setView(lastMain); }); // 刚关又被打开时，迟到的 close 事件不能把页面切走
}
addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && PAGES[currentView] && !document.querySelector('dialog[open]:not(.modpage)')) setView(lastMain);
});
$('tabChat').onclick = () => setView('chat');
if ($('tabWork')) $('tabWork').onclick = () => setView('work');
if ($('tabHub')) $('tabHub').onclick = () => setView('hub');
if ($('tabTools')) $('tabTools').onclick = () => setView('tools');
if ($('tabAdvisor')) $('tabAdvisor').onclick = () => setView('advisor');
if ($('tabWeekly')) $('tabWeekly').onclick = () => setView('weekly');
if ($('tabMemory')) $('tabMemory').onclick = () => setView('memory');
// 你在打字时它看着你写
let listenTimer = null;
$('input').addEventListener('input', () => {
  face.setListening(true);
  clearTimeout(listenTimer);
  listenTimer = setTimeout(() => face.setListening(false), 1500);
});
$('tabBrain').onclick = () => setView('brain');
// Alt+1…6：对话、工作、脑图、本子、图片、资料
addEventListener('keydown', (e) => {
  if (!e.altKey || e.ctrlKey || e.metaKey || document.querySelector('dialog[open]:not(.modpage)')) return;
  const go = { 1: () => setView('chat'), 2: () => setView('hub'), 3: () => setView('brain'), 4: () => $('openNotebook').click(), 5: () => $('openGallery').click(), 6: () => $('openFiles').click() }[e.key];
  if (go) { e.preventDefault(); go(); }
});
// 亮 / 暗：默认跟随系统；顶栏和设置里各有一组，选了记在这台浏览器里
function applyTheme(t) {
  if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
  for (const b of document.querySelectorAll('[data-theme-pick]')) b.setAttribute('aria-pressed', String(b.dataset.themePick === t));
}
function pickTheme(t) {
  try { if (t) localStorage.setItem('theme', t); else localStorage.removeItem('theme'); } catch { /* 只管这一次 */ }
  applyTheme(t);
}
for (const b of document.querySelectorAll('[data-theme-pick]')) b.onclick = () => pickTheme(b.dataset.themePick);
applyTheme(document.documentElement.dataset.theme || '');
// 手机底下一排：对话、状态、本子、图片、会话
$('pnBook').onclick = () => $('openNotebook').click();
$('pnGallery').onclick = () => $('openGallery').click();
$('pnFiles').onclick = () => $('openFiles').click();
$('pnChat').onclick = () => { setSummary(false); toggleSessions(false); setView('chat'); };
function syncPhoneNav() {
  const summary = document.body.classList.contains('show-summary');
  const list = document.body.classList.contains('show-list');
  const page = typeof currentView === 'string' ? currentView : 'chat';
  $('openSummary').setAttribute('aria-pressed', String(summary));
  $('pnChat').setAttribute('aria-pressed', String(!summary && !list && page === 'chat'));
  $('pnBook').setAttribute('aria-pressed', String(!summary && !list && page === 'notebook'));
  $('pnGallery').setAttribute('aria-pressed', String(!summary && !list && page === 'gallery'));
  $('pnFiles').setAttribute('aria-pressed', String(!summary && !list && page === 'files'));
}
// 550W 风格认知事件横幅：只在关键认知事件时短暂出现，不打扰日常对话
let hudTimer = null;
let hudLastAt = 0;
function showHudBanner(tag, text, { throttle = 0, duration = 1900 } = {}) {
  const box = $('hudBanner');
  if (!box || !text) return;
  const now = Date.now();
  if (throttle && now - hudLastAt < throttle) return;
  hudLastAt = now;
  $('hudTag').textContent = tag;
  $('hudText').textContent = text;
  box.hidden = false;
  clearTimeout(hudTimer);
  requestAnimationFrame(() => box.classList.add('show'));
  hudTimer = setTimeout(() => {
    box.classList.remove('show');
    hudTimer = setTimeout(() => { box.hidden = true; }, 240);
  }, duration);
}

// 「状态」：它现在的样子。宽屏一直在右边；窄一点从右边抽出来；手机上是单独一屏
const stateTabs = [...document.querySelectorAll('.state-tabs [data-state-tab]')];
function setStateTab(tab) {
  const name = ['vitals', 'mind', 'log'].includes(tab) ? tab : 'vitals';
  $('summary').dataset.tab = name;
  for (const b of stateTabs) b.setAttribute('aria-selected', String(b.dataset.stateTab === name));
  try { localStorage.setItem('stateTab', name); } catch { /* 记不住就算了 */ }
}
for (const b of stateTabs) b.onclick = () => setStateTab(b.dataset.stateTab);
try { setStateTab(localStorage.getItem('stateTab') || 'vitals'); } catch { setStateTab('vitals'); }

function setSummary(open) {
  document.body.classList.toggle('show-summary', open);
  if (open) document.body.classList.remove('show-list');
  $('stateToggle').setAttribute('aria-pressed', String(open));
  syncPhoneNav();
}
$('stateToggle').onclick = () => setSummary(!document.body.classList.contains('show-summary'));
$('openSummary').onclick = () => setSummary(!document.body.classList.contains('show-summary'));
$('closeSummary').onclick = () => setSummary(false);
// 输入框左边的 ＋：图片、文件（电脑上一直显示）
$('more').onclick = () => {
  const open = $('composer').classList.toggle('more-open');
  $('more').setAttribute('aria-expanded', String(open));
};
for (const id of ['attach', 'attachDoc', 'shot']) $(id).addEventListener('click', () => { $('composer').classList.remove('more-open'); $('more').setAttribute('aria-expanded', 'false'); });

// 设置分页：一次只看一页，记住上次停在哪页
const prefTabs = [...document.querySelectorAll('.prefs-nav [role="tab"]')];
function showPrefPage(id, focus) {
  for (const t of prefTabs) {
    const on = t.dataset.page === id;
    t.setAttribute('aria-selected', String(on));
    t.tabIndex = on ? 0 : -1;
    $(`page-${t.dataset.page}`).hidden = !on;
    if (on && focus) t.focus();
  }
  try { localStorage.setItem('prefsPage', id); } catch { /* 不记也行 */ }
}
// 切到 API 页要重新读一次设置填进表单（不然表单是空的，一保存就把原来的设置盖掉）
const openPrefPage = (id, focus) => { showPrefPage(id, focus); if (id === 'api') openApiTab().catch(() => {}); if (id === 'learning') ensureHub().show('learning'); };
for (const t of prefTabs) {
  t.onclick = () => openPrefPage(t.dataset.page);
  t.onkeydown = (e) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
    if (!step) return;
    e.preventDefault();
    const i = (prefTabs.indexOf(t) + step + prefTabs.length) % prefTabs.length;
    openPrefPage(prefTabs[i].dataset.page, true);
  };
}
try { const last = localStorage.getItem('prefsPage'); if (last && prefTabs.some((t) => t.dataset.page === last)) showPrefPage(last); } catch { /* 从第一页开始 */ }
// 本机版：设置里的“更新”页（知远定制版：只看 GitHub 上的新版本并提示，不执行一键覆盖）
import('/assets/2.3.38-e673d22097edcda508db/update-tab.js').then((m) => m.initUpdateTab()).catch(() => {});

// 设置里的几页（prefs-panels.js）
setupPrefsPanels({ api, el, prefsFills });
$('closePrefs').onclick = () => $('prefs').close();
function renderMute() {
  $('mute').textContent = muted ? '关' : '开';
  $('mute').setAttribute('aria-pressed', String(!muted));
  $('mute').setAttribute('aria-checked', String(!muted));
  api('/api/voice/switch', { on: !muted }).catch(() => {});
}
renderMute();
// ---------- 设置里挑声音：试听，满意了再用 ----------
const VOICE_SAMPLE = '你好，是我。今天过得怎么样？我们慢慢聊。';
async function fillVoicePick() {
  const pick = $('voicePick');
  let opts = { local: [], chosen: null };
  try { opts = await api('/api/voice/options'); } catch { /* 只列浏览器的 */ }
  // 只有固定的 5 个女声、5 个男声
  const groups = ['女声', '男声'].map((gender) => {
    const g = document.createElement('optgroup');
    g.label = gender;
    for (const v of (opts.edge || []).filter((x) => x.gender === gender)) g.append(new Option(v.traits, JSON.stringify({ name: v.name, engine: 'edge' })));
    return g;
  }).filter((g) => g.children.length);
  pick.replaceChildren(...groups);
  const c = opts.chosen;
  if (c) {
    const hit = [...pick.options].find((o) => JSON.parse(o.value).name === c.name);
    if (hit) hit.selected = true;
    else {
      // 以前选的声音不在这 10 个里：照旧用着，列在最前面，换成新的就没了
      const old = new Option(`现在用的：${c.speaker || c.name}（以前选的）`, JSON.stringify({ name: c.name, lang: c.lang, sid: c.sid, engine: c.engine }));
      old.selected = true;
      pick.prepend(old);
    }
  }
}
const pickedVoice = () => JSON.parse($('voicePick').value || 'null');
$('voiceTry').onclick = async () => {
  const v = pickedVoice();
  if (!v) return;
  $('voiceNote').textContent = '';
  if (v.engine === 'local' || v.engine === 'edge') {
    $('voiceTry').disabled = true;
    $('voiceNote').textContent = '正在生成…';
    try {
      const r = await api('/api/voice/speak', { text: VOICE_SAMPLE, sound: { ...v, rate: 1 } });
      if (herAudio) herAudio.pause();
      herAudio = new Audio(r.url);
      herAudio.volume = voiceVolume;
      await herAudio.play();
      $('voiceNote').textContent = '';
    } catch (err) {
      // 服务器念不了：用这个浏览器里最像的声音试听，并说清楚
      const voice = await browserVoiceFor(v);
      if (voice) {
        $('voiceNote').textContent = `服务器现在念不了（${err.message}），先用浏览器里的「${voice.name}」念`;
        if (synth.speaking) synth.cancel();
        browserSay(VOICE_SAMPLE, voice);
      } else $('voiceNote').textContent = `${err.message}；这个浏览器里也没有中文声音`;
    }
    $('voiceTry').disabled = false;
    return;
  }
  const voice = await browserVoiceFor(v, true);
  if (!voice) { $('voiceNote').textContent = '这个浏览器里没有这个声音'; return; }
  if (synth.speaking) synth.cancel();
  browserSay(VOICE_SAMPLE, voice);
};
$('voiceUse').onclick = async () => {
  const v = pickedVoice();
  if (!v) return;
  try {
    setSound(await api('/api/voice/choose', { sound: v }));
    $('voiceNote').textContent = '换好了';
  } catch (err) { $('voiceNote').textContent = err.message; }
};
if (synth) synth.addEventListener('voiceschanged', fillVoicePick);

function renderVolume() {
  $('voiceVol').value = String(Math.round(voiceVolume * 100));
  $('voiceVolNum').textContent = `${Math.round(voiceVolume * 100)}%`;
  $('voiceVol').style.setProperty('--k', String(voiceVolume));
}
renderVolume();
$('voiceVol').addEventListener('input', () => {
  voiceVolume = Math.max(0, Math.min(1, Number($('voiceVol').value) / 100));
  renderVolume();
  if (herAudio) herAudio.volume = voiceVolume;
  try { localStorage.setItem('voiceVolume', String(voiceVolume)); } catch { /* 只对这次生效 */ }
});
$('mute').onclick = () => {
  muted = !muted;
  renderMute();
  if (muted && synth) synth.cancel();
  if (muted && herAudio) herAudio.pause();
  if (muted && stopClip) stopClip();
  try { localStorage.setItem('muted', muted ? 'on' : 'off'); } catch { /* 只对这次生效 */ }
};
$('forceSleep').onclick = async () => {
  $('prefs').close();
  if (asleep) return;
  try {
    const r = await api('/api/sleep', {});
    if (!r.sleeping) addMessage('error', '现在睡不了，稍后再试');
  } catch (err) { addMessage('error', err.message); }
};
$('reset').onclick = async () => {
  if (!confirm('清空全部记忆和对话？上一份一致状态会保留在数据库提交指针中。')) return;
  $('prefs').close();
  try {
    await api('/api/reset', {});
    log.replaceChildren();
    closeInspector();
    userMoved = false; userZoomed = false;
  } catch (err) { addMessage('error', err.message); }
};

// 中枢（文件夹）与会话（共享 1 脑）：切换同中枢下的会话或切换「对话/工作」模式直接重绘聊天记录，不刷新页面
function renderHistory(list) {
  lastHistory = Array.isArray(list) ? list : [];
  const batch = document.createDocumentFragment();
  historyBatch = batch;
  lastDay = '';
  const isWorkView = currentView === 'work';
  const isWorkOwn = (m) => !!(m && (m.work || m.doc));
  const isLegacyWorkPrompt = (idx) => {
    const m = lastHistory[idx];
    if (!m || m.role !== 'user' || m.work) return false;
    for (let j = idx + 1; j < lastHistory.length; j++) {
      const next = lastHistory[j];
      if (!next || next.role === 'notice') continue;
      return next.role === 'assistant' && !!next.doc && !next.work;
    }
    return false;
  };
  const filtered = lastHistory.filter((m, idx) => (isWorkView
    ? (isWorkOwn(m) || !!m.made || isLegacyWorkPrompt(idx))
    : !isWorkOwn(m)));
  let recallable = null;
  try {
    for (const m of filtered) {
      if (m.role === 'notice') { addNotice(m.content); recallable = null; continue; }
      if (m.made) { addMade(m.made, { at: m.at, proactive: m.proactive }); continue; }
      const shown = m.images ? addImages(m.images, m.role) : null;
      const bubble = m.doc && m.content ? addDoc(m.content, { at: m.at, quote: m.quote }) : m.content || (m.files && m.files.length) ? addMessage(m.role, m.content || '', { at: m.at, proactive: m.proactive, leftOnRead: m.leftOnRead, quote: m.quote, files: m.files, via: m.via }) : null;
      if (m.role === 'user') recallable = { nodes: [shown, bubble].filter(Boolean), message: m.content || '', images: m.images || [], files: m.files || [], quote: m.quote || null, inflight: false };
    }
  } finally {
    historyBatch = null;
  }
  log.replaceChildren(batch);
  scrollLogBottom();
  offerRecall(recallable);
}
feedCtl = setupSessions({ el, syncPhoneNav, defaultName: () => DEFAULT_NAME, onHistory: renderHistory, onOpenFeed: () => setView('feed') });
const { hubApi, renderSessions, renderSingleHub, toggleSessions } = feedCtl;
if ($('openSessions')) $('openSessions').onclick = () => toggleSessions(!document.body.classList.contains('show-list'));
// 平板和不太宽的窗口：左栏是抽屉。点“菜单”拉出来；选了模块、点了别处就收回去
const drawerSide = () => !document.documentElement.classList.contains('compact') && matchMedia('(max-width: 1024px)').matches;
const syncSideToggle = () => $('sideToggle').setAttribute('aria-pressed', String(document.body.classList.contains('show-list') && drawerSide()));
$('sideToggle').onclick = () => { toggleSessions(!document.body.classList.contains('show-list')); syncSideToggle(); };
$('side').addEventListener('click', (e) => { if (drawerSide() && e.target.closest('.nav')) { toggleSessions(false); syncSideToggle(); } });
addEventListener('pointerdown', (e) => {
  if (!drawerSide() || !document.body.classList.contains('show-list')) return;
  if (e.target.closest('#side, #sideToggle')) return;
  toggleSessions(false);
  syncSideToggle();
}, true);
matchMedia('(max-width: 1024px)').addEventListener('change', () => { if (!drawerSide() && !document.documentElement.classList.contains('compact')) document.body.classList.remove('show-list'); syncSideToggle(); });
if ($('openNewHub')) {
  $('openNewHub').onclick = () => {
    $('openNewHub').hidden = true;
    $('newSession').hidden = false;
    $('newSessionName').focus();
  };
  $('newSessionName').addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { $('newSession').hidden = true; $('openNewHub').hidden = false; }
  });
  $('newSessionName').addEventListener('blur', () => {
    setTimeout(() => {
      if (!$('newSessionName').value.trim() && document.activeElement !== $('newSession').querySelector('button')) {
        $('newSession').hidden = true;
        $('openNewHub').hidden = false;
      }
    }, 120);
  });
}
$('newSession').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await hubApi('/hub/sessions', { name: $('newSessionName').value });
    location.reload();
  } catch (err) { alert(err.message); }
};
addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  if (document.body.classList.contains('show-summary')) setSummary(false);
  else if (document.body.classList.contains('show-list')) toggleSessions(false);
});
hubApi('/hub/sessions').then((r) => renderSessions(r.sessions)).catch(() => { document.body.classList.add('no-hub'); renderSingleHub(); });

// 名字：左上角和标签页上显示的，只是显示
const DEFAULT_NAME = '知远中枢';
function showName(name) {
  const n = String(name || '').trim() || DEFAULT_NAME;
  herLabel = n;
  $('herName').textContent = n;
  $('herNameSide').textContent = n;
  if (currentView === 'chat') $('pageSub').textContent = `/ 对话 · 和${n}`;
  if (!document.querySelector('link[rel="icon"]')) {
    const ic = document.createElement('link');
    ic.rel = 'icon'; ic.type = 'image/png'; ic.href = '/assets/2.3.38-e673d22097edcda508db/favicon.png';
    document.head.append(ic);
  }
  $('nameInput').value = n === DEFAULT_NAME ? '' : n;
}
fetch('/api/ui').then((r) => r.json()).then((u) => showName(u.name)).catch(() => {});
$('performanceMode').textContent = PERF ? '开' : '关';
$('performanceMode').setAttribute('aria-checked', String(PERF));
const PHONE = document.documentElement.dataset.phone === 'on';
$('performanceModeNote').textContent = PHONE
  ? '手机上性能优先，一直开着：不显示 3D 脑图，其余功能都在'
  : PERF
    ? '已打开：不显示 3D 脑图，其余功能都在。只对这台设备生效'
    : '不显示 3D 脑图，聊天和其余功能都在；适合手机和低配置电脑。只对这台设备生效';
$('performanceMode').disabled = PHONE;
// 界面音效：开关记在这台浏览器里
const showSfx = () => { $('sfxSwitch').textContent = sfxOn() ? '开' : '关'; $('sfxSwitch').setAttribute('aria-checked', String(sfxOn())); };
showSfx();
$('sfxSwitch').onclick = () => { setSfx(!sfxOn()); showSfx(); };
$('performanceMode').onclick = () => {
  if (PHONE) return;
  try { localStorage.setItem('performanceMode', PERF ? 'off' : 'on'); } catch { /* 存不了就没法记住 */ }
  location.reload();
};
$('nameSave').onclick = async () => {
  try {
    const u = await api('/api/ui', { name: $('nameInput').value });
    showName(u.name);
    $('nameNote').textContent = '改好了';
  } catch (err) { $('nameNote').textContent = err.message; }
};
$('nameInput').onkeydown = (e) => { if (e.key === 'Enter') $('nameSave').click(); };


// ---------- 启动 ----------
let initialView = 'chat';
try {
  const saved = localStorage.getItem('view');
  // 工作视图恢复：旧存的 view 直接恢复（含 work）
  if (saved) initialView = saved;
} catch { /* 浏览器禁止读取本地设置 */ }
setView(initialView, { refreshHistory: false }); // 会话控件已经就绪，聊天记录由下面的启动流程读取
(async () => {
  [config, graph] = await Promise.all([api('/api/config'), api('/api/graph')]);
  mic?.refresh(); call?.refresh(); // 知道服务器能不能听写了：浏览器没有识别时，“语音”“通话”靠服务器也能出来
  if (config.version) $('hubLine').textContent = `VER // v${config.version}`;
  // 告诉它你这边是哪个时区：它的“今天”“几点”按你这边算
  try { api('/api/zone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone }).catch(() => {}); } catch { /* 浏览器取不到时区就算了 */ }
  loadGraph(graph);
  renderHistory(await api('/api/history'));
  for (const p of await api('/api/proposals')) showProposal(p);
  connect();
  resumePendingTurn(); // 刷新前那一轮还在想：把刚发的提问接回来，等着它的回答
  if (!PERF) loop();
})().catch((err) => addMessage('error', `启动失败：${err.message}`));
