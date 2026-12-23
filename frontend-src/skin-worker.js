// 近看时的神经元外皮：把胞体和树突粗的那几段当成一个“场”，平滑地融成一体（smooth union），
// 再用 surface nets 抽出一张连续的表面。在后台线程里算，算好了交给主线程。
//
// 输入：{ id, soma, segs: Float32Array [x1,y1,z1,r1,t1, x2,y2,z2,r2,t2, chain] × n, step }
// 输出：{ id, positions, normals, along, indices }
'use strict';

const FILLET = 0.09; // 树突和胞体、分叉处融合的圆角大小（倍胞体半径）
const SEG = 11;

function smin(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

function build({ id, soma, segs, step }) {
  const n = segs.length / SEG;
  // 每段的包围球，用来跳过离得远的段
  const bound = new Float32Array(n * 4);
  let minX = -soma, minY = -soma, minZ = -soma, maxX = soma, maxY = soma, maxZ = soma;
  for (let s = 0; s < n; s++) {
    const o = s * SEG;
    const cx = (segs[o] + segs[o + 5]) / 2, cy = (segs[o + 1] + segs[o + 6]) / 2, cz = (segs[o + 2] + segs[o + 7]) / 2;
    const half = Math.hypot(segs[o + 5] - segs[o], segs[o + 6] - segs[o + 1], segs[o + 7] - segs[o + 2]) / 2;
    const r = Math.max(segs[o + 3], segs[o + 8]);
    bound.set([cx, cy, cz, half + r], s * 4);
    minX = Math.min(minX, cx - half - r); maxX = Math.max(maxX, cx + half + r);
    minY = Math.min(minY, cy - half - r); maxY = Math.max(maxY, cy + half + r);
    minZ = Math.min(minZ, cz - half - r); maxZ = Math.max(maxZ, cz + half + r);
  }
  const pad = FILLET + step * 2;
  minX -= pad; minY -= pad; minZ -= pad; maxX += pad; maxY += pad; maxZ += pad;
  const nx = Math.ceil((maxX - minX) / step) + 1;
  const ny = Math.ceil((maxY - minY) / step) + 1;
  const nz = Math.ceil((maxZ - minZ) / step) + 1;

  // 距离场：胞体是一团，每条枝（chain）内部直接取最近的那段，枝和枝、枝和胞体之间平滑融合。
  // 顺便记下离哪条枝最近、在枝上的位置（t），给电脉冲用。
  // 空间分桶：每个采样点只看附近桶里的那几段
  const B = 0.2;
  const bx0 = minX, by0 = minY, bz0 = minZ;
  const bnx = Math.ceil((maxX - minX) / B) + 1, bny = Math.ceil((maxY - minY) / B) + 1, bnz = Math.ceil((maxZ - minZ) / B) + 1;
  const buckets = Array.from({ length: bnx * bny * bnz }, () => []);
  const reachMax = FILLET + step + B * 0.87;
  for (let s = 0; s < n; s++) {
    const b = s * 4; const R = bound[b + 3] + reachMax;
    const i0 = Math.max(0, Math.floor((bound[b] - R - bx0) / B)), i1 = Math.min(bnx - 1, Math.floor((bound[b] + R - bx0) / B));
    const j0 = Math.max(0, Math.floor((bound[b + 1] - R - by0) / B)), j1 = Math.min(bny - 1, Math.floor((bound[b + 1] + R - by0) / B));
    const k0 = Math.max(0, Math.floor((bound[b + 2] - R - bz0) / B)), k1 = Math.min(bnz - 1, Math.floor((bound[b + 2] + R - bz0) / B));
    for (let k = k0; k <= k1; k++) for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) buckets[i + bnx * (j + bny * k)].push(s);
  }
  const chainD = new Float32Array(Math.max(1, ...Array.from({ length: n }, (_, s) => segs[s * SEG + 10] + 1)));
  const touched = [];
  let nearT = 0;
  function field(x, y, z) {
    for (const c of touched) chainD[c] = Infinity;
    touched.length = 0;
    let bestSeg = Infinity; let bestT = 0;
    const bi = Math.min(bnx - 1, Math.max(0, Math.floor((x - bx0) / B)));
    const bj = Math.min(bny - 1, Math.max(0, Math.floor((y - by0) / B)));
    const bk = Math.min(bnz - 1, Math.max(0, Math.floor((z - bz0) / B)));
    for (const s of buckets[bi + bnx * (bj + bny * bk)]) {
      const b = s * 4;
      const qx = x - bound[b], qy = y - bound[b + 1], qz = z - bound[b + 2], qr = bound[b + 3] + FILLET + step;
      if (qx * qx + qy * qy + qz * qz > qr * qr) continue;
      const o = s * SEG;
      const ax = segs[o], ay = segs[o + 1], az = segs[o + 2];
      const bx = segs[o + 5] - ax, by = segs[o + 6] - ay, bz = segs[o + 7] - az;
      const px = x - ax, py = y - ay, pz = z - az;
      const len2 = bx * bx + by * by + bz * bz || 1e-9;
      const h = Math.max(0, Math.min(1, (px * bx + py * by + pz * bz) / len2));
      const r = segs[o + 3] + (segs[o + 8] - segs[o + 3]) * h;
      const dx = px - bx * h, dy = py - by * h, dz = pz - bz * h;
      const d = Math.sqrt(dx * dx + dy * dy + dz * dz) - r;
      const c = segs[o + 10];
      if (chainD[c] === Infinity) touched.push(c);
      if (d < chainD[c]) chainD[c] = d;
      if (d < bestSeg) { bestSeg = d; bestT = segs[o + 4] + (segs[o + 9] - segs[o + 4]) * h; }
    }
    const ds = Math.sqrt(x * x + y * y + z * z) - soma;
    let d = ds;
    for (const c of touched) d = smin(d, chainD[c], FILLET);
    nearT = bestSeg < ds ? bestT : 0;
    return d;
  }

  chainD.fill(Infinity);
  const values = new Float32Array(nx * ny * nz);
  const at = (i, j, k) => i + nx * (j + ny * k);
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    values[at(i, j, k)] = field(minX + i * step, minY + j * step, minZ + k * step);
  }

  // surface nets：每个跨过表面的格子放一个顶点（各条被穿过的边的交点的平均），相邻格子连成四边形
  const cellIndex = new Int32Array((nx - 1) * (ny - 1) * (nz - 1)).fill(-1);
  const cell = (i, j, k) => i + (nx - 1) * (j + (ny - 1) * k);
  const positions = []; const normals = []; const along = []; const indices = [];
  const corners = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
  const edges = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
  const v = new Float32Array(8);
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    let inside = 0;
    for (let c = 0; c < 8; c++) {
      v[c] = values[at(i + corners[c][0], j + corners[c][1], k + corners[c][2])];
      if (v[c] < 0) inside++;
    }
    if (!inside || inside === 8) continue;
    let sx = 0, sy = 0, sz = 0, m = 0;
    for (const [a, b] of edges) {
      if ((v[a] < 0) === (v[b] < 0)) continue;
      const t = v[a] / (v[a] - v[b]);
      sx += corners[a][0] + (corners[b][0] - corners[a][0]) * t;
      sy += corners[a][1] + (corners[b][1] - corners[a][1]) * t;
      sz += corners[a][2] + (corners[b][2] - corners[a][2]) * t;
      m++;
    }
    const x = minX + (i + sx / m) * step, y = minY + (j + sy / m) * step, z = minZ + (k + sz / m) * step;
    // 法线：距离场的梯度，表面因此是光滑的
    const e = step * 0.5;
    const gx = field(x + e, y, z) - field(x - e, y, z);
    const gy = field(x, y + e, z) - field(x, y - e, z);
    const gz = field(x, y, z + e) - field(x, y, z - e);
    const gl = Math.hypot(gx, gy, gz) || 1;
    field(x, y, z);
    cellIndex[cell(i, j, k)] = positions.length / 3;
    positions.push(x, y, z);
    normals.push(gx / gl, gy / gl, gz / gl);
    along.push(nearT);
  }
  // 每条被表面穿过的格点边，四周的四个格子连成一个四边形
  const quad = (a, b, c, d, flip) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) indices.push(a, c, b, a, d, c); else indices.push(a, b, c, a, c, d);
  };
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = values[at(i, j, k)]; const b = values[at(i + 1, j, k)];
    if ((a < 0) === (b < 0)) continue;
    quad(cellIndex[cell(i, j - 1, k - 1)], cellIndex[cell(i, j, k - 1)], cellIndex[cell(i, j, k)], cellIndex[cell(i, j - 1, k)], a < 0);
  }
  for (let k = 1; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = values[at(i, j, k)]; const b = values[at(i, j + 1, k)];
    if ((a < 0) === (b < 0)) continue;
    quad(cellIndex[cell(i - 1, j, k - 1)], cellIndex[cell(i - 1, j, k)], cellIndex[cell(i, j, k)], cellIndex[cell(i, j, k - 1)], a < 0);
  }
  for (let k = 0; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
    const a = values[at(i, j, k)]; const b = values[at(i, j, k + 1)];
    if ((a < 0) === (b < 0)) continue;
    quad(cellIndex[cell(i - 1, j - 1, k)], cellIndex[cell(i, j - 1, k)], cellIndex[cell(i, j, k)], cellIndex[cell(i - 1, j, k)], a < 0);
  }
  return {
    id,
    positions: new Float32Array(positions),
    normals: new Float32Array(normals),
    along: new Float32Array(along),
    indices: positions.length / 3 > 65535 ? new Uint32Array(indices) : new Uint16Array(indices),
  };
}

self.onmessage = (e) => {
  const out = build(e.data);
  self.postMessage(out, [out.positions.buffer, out.normals.buffer, out.along.buffer, out.indices.buffer]);
};
