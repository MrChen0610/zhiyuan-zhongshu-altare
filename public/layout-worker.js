// 布局在后台线程里算：画面不用等它，神经元再多也不卡。
// 规则和原来在主线程里的一模一样：两两互推、挤到时再推一把（贴合的除外）、隧道拉着、各回各的脑区、贴合是硬约束。
// 神经元多了以后，远处的一整团当成一个点来推（Barnes-Hut），近处的照旧一个个算。
'use strict';

const SPREAD = 1.5;
const BH_MIN = 1500; // 少于这么多个就两两都算：这时近似反而更慢
const LEAF = 8;
const THETA = 0.8;

let n = 0;
let ids = [];
let px; let py; let pz; let vx; let vy; let vz; let r;
let ax; let ay; let az; let hasAnchor;
let links = new Float64Array(0); // 每条 6 个数：a 的序号、b 的序号、长度、跨区、开始长的时刻、长通的时刻
let contacts = new Int32Array(0);
let touching = new Set();
let version = 0;

// 拥挤度：每个神经元周围有多少邻居（附近 = 最近邻距离中位数的 reach 倍）。和原来主线程里的算法一样，只是挪到这里
const CROWD = { reach: 3, normal: 6, floor: 0.3, every: 30 };
let crowdStep = 0;
let crowdStale = true;
function crowd() {
  const out = new Float32Array(n).fill(1);
  if (n < 2) return out;
  const nearest = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let best = Infinity;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const dx = px[j] - px[i]; const dy = py[j] - py[i]; const dz = pz[j] - pz[i];
      const d = dx * dx + dy * dy + dz * dz;
      if (d < best) best = d;
    }
    nearest[i] = Math.sqrt(best);
  }
  nearest.sort();
  const r2 = (nearest[n >> 1] * CROWD.reach) ** 2;
  for (let i = 0; i < n; i++) {
    let count = 0;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const dx = px[j] - px[i]; const dy = py[j] - py[i]; const dz = pz[j] - pz[i];
      if (dx * dx + dy * dy + dz * dz < r2) count++;
    }
    out[i] = Math.max(CROWD.floor, Math.min(1, Math.sqrt(CROWD.normal / Math.max(CROWD.normal, count))));
  }
  return out;
}

const pairNum = (i, j) => (i < j ? i * n + j : j * n + i);

function structure(m) {
  // 速度按 id 接上：结构变了，正在动的球不该突然停下
  const oldVel = new Map();
  for (let i = 0; i < n; i++) oldVel.set(ids[i], [vx[i], vy[i], vz[i]]);
  ids = m.ids; n = ids.length; version = m.version;
  px = new Float64Array(n); py = new Float64Array(n); pz = new Float64Array(n);
  vx = new Float64Array(n); vy = new Float64Array(n); vz = new Float64Array(n);
  r = new Float64Array(n);
  ax = new Float64Array(n); ay = new Float64Array(n); az = new Float64Array(n);
  hasAnchor = m.hasAnchor;
  for (let i = 0; i < n; i++) {
    px[i] = m.pos[i * 3]; py[i] = m.pos[i * 3 + 1]; pz[i] = m.pos[i * 3 + 2];
    ax[i] = m.anchors[i * 3]; ay[i] = m.anchors[i * 3 + 1]; az[i] = m.anchors[i * 3 + 2];
    const v = oldVel.get(ids[i]);
    if (v) { vx[i] = v[0]; vy[i] = v[1]; vz[i] = v[2]; }
  }
  links = m.links;
  crowdStale = true;
  contacts = m.contacts;
  touching = new Set();
  for (let k = 0; k < contacts.length; k += 2) touching.add(pairNum(contacts[k], contacts[k + 1]));
}

function seed() {
  let x = Math.random() - 0.5; let y = Math.random() - 0.5; let z = Math.random() - 0.5;
  const d = Math.hypot(x, y, z) || 1;
  return [x / d, y / d, z / d];
}

// 一对球之间的推力（正：往 j 那边；负：推开），返回系数 f，方向是单位向量 (dx,dy,dz)
const PUSH = 5 * SPREAD * SPREAD;
function pairForce(i, j, d) {
  const min = ((r[i] + r[j]) * 1.7 + 0.6) * SPREAD; // 给树突留出伸展的空间
  let f = -PUSH / (d * d);
  if (d < min && !touching.has(pairNum(i, j))) f -= (min - d) * 0.25;
  return f;
}

function repelExact(alpha) {
  for (let i = 0; i < n; i++) {
    let sx = 0; let sy = 0; let sz = 0;
    for (let j = i + 1; j < n; j++) {
      let dx = px[j] - px[i]; let dy = py[j] - py[i]; let dz = pz[j] - pz[i];
      let d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 0.001) { [dx, dy, dz] = seed(); d = 1; } else { dx /= d; dy /= d; dz /= d; }
      const f = pairForce(i, j, d) * alpha;
      sx += dx * f; sy += dy * f; sz += dz * f;
      vx[j] -= dx * f; vy[j] -= dy * f; vz[j] -= dz * f;
    }
    vx[i] += sx; vy[i] += sy; vz[i] += sz;
  }
}

// ---- Barnes-Hut：八叉树，每格记着球数、重心、最大半径 ----
let cells = []; // { x, y, z, half, count, mx, my, mz, maxR, kids, start, end }
let order = new Int32Array(0);
function build() {
  cells = [];
  order = new Int32Array(n);
  for (let i = 0; i < n; i++) order[i] = i;
  let lo = Infinity; let hi = -Infinity;
  for (let i = 0; i < n; i++) {
    lo = Math.min(lo, px[i], py[i], pz[i]); hi = Math.max(hi, px[i], py[i], pz[i]);
  }
  const mid = (lo + hi) / 2;
  return cell(0, n, mid, mid, mid, Math.max((hi - lo) / 2, 1) * 1.001, 0);
}
function cell(start, end, x, y, z, half, depth) {
  const c = { x, y, z, half, count: end - start, mx: 0, my: 0, mz: 0, maxR: 0, kids: null, start, end };
  for (let k = start; k < end; k++) {
    const i = order[k];
    c.mx += px[i]; c.my += py[i]; c.mz += pz[i]; if (r[i] > c.maxR) c.maxR = r[i];
  }
  c.mx /= c.count; c.my /= c.count; c.mz /= c.count;
  cells.push(c);
  if (c.count <= LEAF || depth > 20) return c;
  // 按八个象限把这一段原地分好
  const buckets = Array.from({ length: 8 }, () => []);
  for (let k = start; k < end; k++) {
    const i = order[k];
    buckets[(px[i] > x ? 1 : 0) | (py[i] > y ? 2 : 0) | (pz[i] > z ? 4 : 0)].push(i);
  }
  c.kids = [];
  let at = start;
  const q = half / 2;
  for (let b = 0; b < 8; b++) {
    if (!buckets[b].length) continue;
    const from = at;
    for (const i of buckets[b]) order[at++] = i;
    c.kids.push(cell(from, at, x + (b & 1 ? q : -q), y + (b & 2 ? q : -q), z + (b & 4 ? q : -q), q, depth + 1));
  }
  return c;
}
function repelTree(i, c, alpha) {
  if (!c.kids) {
    for (let k = c.start; k < c.end; k++) {
      const j = order[k];
      if (j === i) continue;
      let dx = px[j] - px[i]; let dy = py[j] - py[i]; let dz = pz[j] - pz[i];
      let d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 0.001) { [dx, dy, dz] = seed(); d = 1; } else { dx /= d; dy /= d; dz /= d; }
      const f = pairForce(i, j, d) * alpha;
      vx[i] += dx * f; vy[i] += dy * f; vz[i] += dz * f;
    }
    return;
  }
  const dx = c.mx - px[i]; const dy = c.my - py[i]; const dz = c.mz - pz[i];
  const d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  // 离这一格最近的地方比“挤到”的距离还远，格子里就没有会挤到的球，可以当一个点
  const gap = Math.hypot(Math.max(0, Math.abs(px[i] - c.x) - c.half), Math.max(0, Math.abs(py[i] - c.y) - c.half), Math.max(0, Math.abs(pz[i] - c.z) - c.half));
  const near = ((r[i] + c.maxR) * 1.7 + 0.6) * SPREAD;
  if (d > 0.001 && (2 * c.half) / d < THETA && gap > near) {
    const f = (-PUSH * c.count / (d * d)) * alpha / d;
    vx[i] += dx * f; vy[i] += dy * f; vz[i] += dz * f;
    return;
  }
  for (const k of c.kids) repelTree(i, k, alpha);
}

function step(alpha, frozen, now) {
  if (alpha > 0.015 && !frozen) {
    if (n < BH_MIN) repelExact(alpha);
    else { const root = build(); for (let i = 0; i < n; i++) repelTree(i, root, alpha); }
    for (let k = 0; k < links.length; k += 6) {
      const a = links[k]; const b = links[k + 1];
      let dx = px[b] - px[a]; let dy = py[b] - py[a]; let dz = pz[b] - pz[a];
      const d = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), 0.001);
      // 还没长通的隧道只轻轻拉着；跨脑区的隧道只轻轻拉着
      const start = links[k + 4]; const end = links[k + 5];
      const reach = end > start ? Math.min(1, Math.max(0, (now - start) / (end - start))) : 1;
      const f = (d - ((r[a] + r[b]) * 1.7 + links[k + 2] * 1.3) * SPREAD) * 0.08 * alpha * Math.max(0.2, reach) * links[k + 3] / d;
      vx[a] += dx * f; vy[a] += dy * f; vz[a] += dz * f;
      vx[b] -= dx * f; vy[b] -= dy * f; vz[b] -= dz * f;
    }
    for (let i = 0; i < n; i++) {
      if (!hasAnchor[i]) continue;
      vx[i] += (ax[i] - px[i]) * 0.06 * alpha; vy[i] += (ay[i] - py[i]) * 0.06 * alpha; vz[i] += (az[i] - pz[i]) * 0.06 * alpha;
    }
    for (let i = 0; i < n; i++) {
      vx[i] *= 0.82; vy[i] *= 0.82; vz[i] *= 0.82;
      const s = Math.hypot(vx[i], vy[i], vz[i]);
      if (s > 1.2) { vx[i] *= 1.2 / s; vy[i] *= 1.2 / s; vz[i] *= 1.2 / s; }
      px[i] += vx[i]; py[i] += vy[i]; pz[i] += vz[i];
    }
  }
  // 贴合是硬约束，略微嵌入
  for (let k = 0; k < contacts.length; k += 2) {
    const a = contacts[k]; const b = contacts[k + 1];
    const dx = px[b] - px[a]; const dy = py[b] - py[a]; const dz = pz[b] - pz[a];
    const d = Math.max(Math.sqrt(dx * dx + dy * dy + dz * dz), 0.001);
    const fix = (d - (r[a] + r[b]) * 0.94) * 0.3 / d;
    px[a] += dx * fix; py[a] += dy * fix; pz[a] += dz * fix;
    px[b] -= dx * fix; py[b] -= dy * fix; pz[b] -= dz * fix;
  }
}

self.onmessage = (e) => {
  const m = e.data;
  if (m.type === 'structure') { structure(m); return; }
  if (m.type === 'step') {
    if (m.version === version && m.r.length === n) {
      r = m.r;
      step(m.alpha, m.frozen, m.now);
    }
    const moved = m.alpha > 0.015 && !m.frozen;
    if (moved) crowdStale = true;
    // 跟原来一样大约每 30 帧量一次；球没动就不用再量
    const dense = crowdStep++ % CROWD.every === 0 && crowdStale && m.version === version ? crowd() : null;
    if (dense) crowdStale = false;
    const pos = new Float64Array(n * 3);
    for (let i = 0; i < n; i++) { pos[i * 3] = px[i]; pos[i * 3 + 1] = py[i]; pos[i * 3 + 2] = pz[i]; }
    const send = [pos.buffer];
    if (dense) send.push(dense.buffer);
    self.postMessage({ version, pos, moved, crowd: dense }, send);
  }
};
