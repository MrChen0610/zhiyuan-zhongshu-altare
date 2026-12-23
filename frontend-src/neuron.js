// 神经元的外观：胞体（数据源）、向外冒的树突、弯曲的轴突（隧道）。
// 含义不变：胞体越大存得越多，轴突越长越不重要、越粗读得越快。
// 树突的数量跟着内容增加，记忆模糊时会缩回去。
import * as THREE from 'three';

export const shared = {
  uTime: { value: 0 },
  uDepth: { value: new THREE.Vector2(10, 60) },
  uAccent: { value: new THREE.Color(0xff7a45) },
};

function hashOf(text) {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
  return h >>> 0;
}
function randomFrom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const FADE_BY_DEPTH = `
  float depthFade(float z) { return mix(1.0, 0.45, clamp((z - uDepth.x) / max(uDepth.y - uDepth.x, 0.001), 0.0, 1.0)); }`;

// 同一层膜：胞体、树突、近看的外皮都用它，颜色、透明度都一样。边上亮、正对着的地方透（像半透明的膜）
const MEMBRANE = `
  vec3 membrane(vec3 N, vec3 V, vec3 tone, float toneAmount, float lit, float picked) {
    float facing = abs(dot(N, V));
    float rim = pow(1.0 - facing, 2.4);
    vec3 base = mix(vec3(0.82, 0.88, 1.0), tone, toneAmount);
    vec3 c = base * (0.1 + 0.1 * pow(facing, 5.0) + 0.6 * rim);
    return mix(c, uAccent * (0.25 + 0.75 * rim), max(lit * 0.9, picked * smoothstep(0.2, 0.8, rim)));
  }`;

// ---------- 胞体 ----------
const somaGeometry = new THREE.SphereGeometry(1, 64, 48);
export function makeSoma(id) {
  return new THREE.Mesh(somaGeometry, new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uPhase: { value: (hashOf(id) % 1000) / 100 },
      uActive: { value: 0 },
      uSelected: { value: 0 },
      uDim: { value: 1 },
      uClarity: { value: 1 },
      uTone: { value: new THREE.Color(0xffffff) },
      uToneAmount: { value: 0 },
      uRoots: { value: Array.from({ length: 7 }, () => new THREE.Vector3(0, 1, 0)) },
      uRootN: { value: 0 },
    },
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    vertexShader: `
      uniform float uTime; uniform float uPhase; uniform vec3 uRoots[7]; uniform float uRootN;
      varying vec3 vN; varying vec3 vV; varying float vZ; varying float vRoot;
      // 胞体的形状由树突决定：每根主树突的根部往外拉出一瓣，瓣和瓣之间往里凹；没有树突的方向不鼓。
      // 一根树突都还没有时是个小圆团。
      float shapeOf(vec3 d) {
        float cone = 0.0; float mass = 0.0;
        for (int i = 0; i < 7; i++) {
          if (float(i) >= uRootN) break;
          float c = dot(d, uRoots[i]);
          float a = acos(clamp(c, -1.0, 1.0));
          // 每根树突的根是一个直直收窄的锥，锥尖直接变成树突；锥和锥之间自然凹下去
          cone = max(cone, 0.0 * a);
          mass -= 0.1 * pow(max(-c, 0.0), 2.0); // 背对树突的那面收进去一点
        }
        float core = uRootN > 0.5 ? 0.55 : 1.0;
        return core + mass + cone;
      }
      float wobble(vec3 d) {
        return 1.0 + 0.04 * sin(d.x * 5.0 + uPhase + uTime * 0.5) * sin(d.y * 4.0 + uPhase * 2.0) * sin(d.z * 6.0 - uTime * 0.35);
      }
      vec3 surface(vec3 d) { return d * 0.5 * shapeOf(d) * wobble(d); } // 0.5：胞体小（SOMA_SIZE）
      void main() {
        vec3 d = normalize(position);
        vec3 p = surface(d);
        // 法线按变形后的表面算，凹进去的地方才有明暗
        vec3 t1 = normalize(cross(d, abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 t2 = cross(d, t1);
        float e = 0.02;
        vec3 n = normalize(cross(surface(normalize(d + t1 * e)) - p, surface(normalize(d + t2 * e)) - p));
        if (dot(n, d) < 0.0) n = -n;
        vRoot = clamp((shapeOf(d) - 0.62) / 0.4, 0.0, 1.0);
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * n); vV = normalize(-mv.xyz); vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uActive; uniform float uSelected; uniform float uClarity; uniform float uToneAmount; uniform float uDim;
      uniform vec3 uTone; uniform vec3 uAccent; uniform vec2 uDepth;
      uniform float uTime; uniform float uPhase;
      varying vec3 vN; varying vec3 vV; varying float vZ; varying float vRoot;
      ${FADE_BY_DEPTH}
      ${MEMBRANE}
      void main() {
        vec3 N = normalize(vN); vec3 V = normalize(vV);
        if (dot(N, V) < 0.0) discard; // 只画朝着你的那层膜
        vec3 c = membrane(N, V, uTone, uToneAmount, uActive, uSelected);
        // 膜里面一颗细胞核在发光，微微地跳
        c += vec3(0.8, 0.9, 1.0) * pow(abs(dot(N, V)), 14.0) * (0.85 + 0.15 * sin(uTime * 2.3 + uPhase)) * 0.3;
        gl_FragColor = vec4(c * mix(0.12, 1.0, uClarity) * depthFade(vZ) * uDim, 1.0);
      }`,
  }));
}

// ---------- 光晕 ----------
function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.18, 'rgba(255,255,255,.45)');
  g.addColorStop(0.5, 'rgba(255,255,255,.08)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}
const glow = glowTexture();
export function makeGlow(color, opacity = 1) {
  return new THREE.SpriteMaterial({ map: glow, color, opacity, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false });
}

// ---------- 树突：星形的神经元 ----------
// 胞体朝几个方向鼓出锥形的根，主树突从根尖接着往外长，越长越细、一路分叉；后来多出的枝从主树突上岔出去，
// 不再直接从胞体冒。平时偶尔有一点电火花顺着枝往外跑，被激活时一串串亮脉冲往外冲。
const REACH = 3.4; // 树突最远伸到几倍半径，用来把长度换算成 0 到 1
const RING = 5;
export const MAX_ROOTS = 7; // 主树突最多几根（胞体上鼓出几个根）
export const SOMA_SIZE = 0.5; // 胞体只占这么大：树突才是主体
export const SKIN_MIN = 0.03; // 近看时，比这粗的树突段和胞体融成一张皮；更细的照旧是管子
export const SKIN_SOMA = SOMA_SIZE * 0.55; // 外皮里胞体那一团的半径
const ROOT_BULGE = 0.9; // 根尖离胞体表面多远（倍胞体半径）
const ROOT_SHARP = 22.0; // 根有多尖

/** 第 i 根主树突的方向只取决于 id 和 i：尽量和前面几根岔开，长成星形。 */
const rootCache = new Map();
export function rootDirs(id) {
  let dirs = rootCache.get(id);
  if (dirs) return dirs;
  dirs = [];
  const seed = hashOf(id);
  for (let i = 0; i < MAX_ROOTS; i++) {
    const rand = randomFrom(seed + i * 104729);
    let best = null; let bestGap = -Infinity;
    for (let k = 0; k < 24; k++) {
      const d = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize();
      const gap = dirs.length ? -Math.max(...dirs.map((x) => x.dot(d))) : 0;
      if (gap > bestGap) { bestGap = gap; best = d; }
    }
    dirs.push(best);
  }
  rootCache.set(id, dirs);
  return dirs;
}

/** neck：主树突从胞体里长出来时根部的粗细，头几步很快收到 startRadius，和胞体的瓣连成一体。 */
function growBranch(out, start, startDir, startT, startRadius, length, depth, branch, rand, spine, neck = 0) {
  const step = 0.1;
  const steps = Math.max(2, Math.round(length / step));
  const p = start.clone();
  const d = startDir.clone();
  const side = new THREE.Vector3();
  const other = new THREE.Vector3();
  const jitter = new THREE.Vector3();
  const outward = new THREE.Vector3();
  let t = startT;
  let trunk = startRadius;
  let radius = Math.max(startRadius, neck);
  let previous = -1;
  const chain = out.chains++;
  let last = null; // 上一个截面：近看时粗的那几段要交给外皮去融
  const taper = Math.pow(0.008 / startRadius, 1 / steps); // 一路变细，到梢上只剩一丝
  for (let i = 0; i <= steps; i++) {
    if (spine) spine.push({ p: p.clone(), d: d.clone(), t, radius });
    if (last && last.r >= SKIN_MIN) out.segs.push(last.x, last.y, last.z, last.r, last.t, p.x, p.y, p.z, radius, t, chain);
    last = { x: p.x, y: p.y, z: p.z, r: radius, t };
    side.set(d.y, d.z, -d.x).cross(d).normalize();
    other.crossVectors(d, side);
    const first = out.positions.length / 3;
    for (let k = 0; k < RING; k++) {
      const a = (k / RING) * Math.PI * 2;
      const cos = Math.cos(a) * radius;
      const sin = Math.sin(a) * radius;
      out.positions.push(p.x + side.x * cos + other.x * sin, p.y + side.y * cos + other.y * sin, p.z + side.z * cos + other.z * sin);
      out.centers.push(p.x, p.y, p.z);
      out.along.push(t);
      out.branches.push(branch);
      out.widths.push(radius);
    }
    if (previous >= 0) {
      for (let k = 0; k < RING; k++) {
        const n = (k + 1) % RING;
        out.indices.push(previous + k, previous + n, first + k, previous + n, first + n, first + k);
      }
    }
    previous = first;
    if (i === steps) break;
    // 分叉：一分为二式地岔开，子枝细一截、朝旁边去
    if (depth < 3 && i > 2 && i < steps - 3 && rand() < 0.09 + 0.04 * depth) {
      jitter.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(0.8);
      const dir = d.clone().add(jitter).normalize();
      growBranch(out, p, dir, t, radius * 0.7, (length - i * step) * (0.45 + rand() * 0.4), depth + 1, branch, rand);
      trunk *= 0.85; radius *= 0.85; // 分出去一枝，主干也细一点
    }
    // 弯，但总体朝外
    jitter.set(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(neck && i < 7 ? 0 : 0.28); // 还在胞体里的那段是直的
    d.add(jitter).addScaledVector(outward.copy(p).normalize(), 0.07).normalize();
    p.addScaledVector(d, step);
    t += step / REACH;
    trunk *= taper;
    radius = neck > trunk ? trunk + (neck - startRadius) * 0.5 ** ((i + 1) / 2.8) : trunk;
  }
}

/**
 * 前几根是从胞体的根上长出来的主树突；再多的枝从某根主树突半路上岔出去。
 * 第 i 根的形状只取决于 id 和 i，所以内容增加时旧枝不变，只多长出新枝。
 */
function dendriteData(id, count) {
  const out = { positions: [], centers: [], along: [], branches: [], widths: [], indices: [], segs: [], chains: 0 };
  const seed = hashOf(id);
  const roots = rootDirs(id);
  const spines = [];
  const primary = Math.min(count, MAX_ROOTS);
  for (let i = 0; i < primary; i++) {
    const rand = randomFrom(seed + i * 7919);
    const dir = roots[i];
    const spine = [];
    // 从根尖接上：胞体表面 1 + 鼓出来的那截
    // 从胞体的瓣里面长出来：起点在瓣的半截，根部和瓣一样粗
    growBranch(out, dir.clone().multiplyScalar(SOMA_SIZE * 0.4), dir, 0, 0.07 + rand() * 0.02, 2.1 + rand() * 1.4, 0, i, rand, spine, 0.3);
    spines.push(spine);
  }
  for (let i = primary; i < count; i++) {
    const rand = randomFrom(seed + i * 7919);
    const spine = spines[Math.floor(rand() * spines.length)];
    const at = spine[Math.min(spine.length - 2, 2 + Math.floor(rand() * (spine.length * 0.55)))];
    const jitter = new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize().multiplyScalar(0.9);
    const dir = at.d.clone().add(jitter).normalize();
    growBranch(out, at.p, dir, at.t, at.radius * 0.75, Math.min((1 - at.t) * REACH, 0.6 + rand() * 0.9), 1, i, rand);
  }
  return {
    positions: new Float32Array(out.positions), centers: new Float32Array(out.centers), along: new Float32Array(out.along),
    branches: new Float32Array(out.branches), widths: new Float32Array(out.widths), indices: new Uint32Array(out.indices),
    segs: new Float32Array(out.segs),
  };
}
function dendriteGeometry(id, count) {
  const d = dendriteData(id, count);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(d.positions, 3));
  geometry.setAttribute('aCenter', new THREE.BufferAttribute(d.centers, 3));
  geometry.setAttribute('aT', new THREE.BufferAttribute(d.along, 1));
  geometry.setAttribute('aBranch', new THREE.BufferAttribute(d.branches, 1));
  geometry.setAttribute('aWidth', new THREE.BufferAttribute(d.widths, 1));
  geometry.setIndex(new THREE.BufferAttribute(d.indices, 1));
  geometry.userData.segs = d.segs;
  return geometry;
}

export function makeDendrites(id, count, sway) {
  const mesh = new THREE.Mesh(dendriteGeometry(id, count), new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uBranches: { value: 0 },
      uActive: { value: 0 },
      uDim: { value: 1 },
      uClarity: { value: 1 },
      uSway: { value: sway ? 1 : 0 },
      uThick: { value: 1 },
      uTone: { value: new THREE.Color(0xffffff) },
      uToneAmount: { value: 0 },
      uSolid: { value: 0 },
      uSkinMin: { value: 1e9 },
    },
    vertexShader: `
      attribute float aT; attribute float aBranch; attribute vec3 aCenter; attribute float aWidth;
      uniform float uTime; uniform float uBranches; uniform float uClarity; uniform float uSway; uniform float uThick; uniform float uSolid;
      varying float vT; varying float vShown; varying float vZ; varying float vBranch; varying float vWidth; varying vec3 vN; varying vec3 vV; varying vec3 vLocal;
      void main() {
        vT = aT; vBranch = aBranch; vWidth = aWidth; vLocal = position;
        // 一根根往外长；记忆变模糊时缩回去
        vShown = clamp(uBranches - aBranch, 0.0, 1.0) * mix(0.3, 1.0, uClarity);
        // 梢上轻轻摆，像在水里
        vec3 drift = vec3(sin(uTime * 0.7 + aBranch), cos(uTime * 0.6 + aBranch * 1.7), sin(uTime * 0.5 + aBranch * 2.3));
        // 离得远时加粗，否则细枝不足一个像素就看不见了
        vec3 p = aCenter + (position - aCenter) * uThick + drift * aT * aT * 0.35 * uSway * (1.0 - uSolid); // 有外皮时不摆，不然细枝会和外皮错开
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        vZ = -mv.z;
        vN = normalize(normalMatrix * normalize(position - aCenter)); vV = normalize(-mv.xyz); // 管子表面的朝向，和胞体一样打光
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime; uniform float uActive; uniform float uClarity; uniform float uToneAmount; uniform float uThick; uniform float uDim; uniform float uSolid; uniform float uSkinMin;
      uniform vec3 uTone; uniform vec3 uAccent; uniform vec2 uDepth;
      varying float vT; varying float vShown; varying float vZ; varying float vBranch; varying float vWidth; varying vec3 vN; varying vec3 vV; varying vec3 vLocal;
      ${FADE_BY_DEPTH}
      ${MEMBRANE}
      float hash(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
      void main() {
        if (vT > vShown) discard;
        vec3 N = normalize(vN); vec3 V = normalize(vV);
        if (dot(N, V) < 0.0) discard; // 只画朝着你的那层膜，和胞体一样
        // 和胞体重叠的那截不画（那里是胞体的膜）；近看有外皮时，外皮包住的粗段也不画
        if (length(vLocal) < ${SKIN_SOMA.toFixed(3)} * 1.02) discard;
        // 外皮包住的粗段不画：外皮那段在这个粗细处以圆头收口，管子正好从圆头里接出来
        if (uSolid > 0.5 && vWidth >= uSkinMin) discard;
        vec3 c = membrane(N, V, uTone, uToneAmount, uActive, 0.0);
        c *= inversesqrt(uThick); // 离得远时枝加粗了，就淡一点，免得糊成一片
        // 平时：偶尔一枝上闪过一点电火花，顺着往外跑
        float ph = hash(vBranch + 1.0);
        float on = step(0.72, hash(floor(uTime * 0.4 + ph * 7.0) + vBranch * 3.1));
        float run = fract(uTime * 0.4 + ph * 7.0);
        float spark = on * exp(-pow((vT - run * vShown) * 22.0, 2.0));
        // 被激活：一串串亮脉冲从胞体往外冲
        float pulse = pow(max(0.0, sin(vT * 26.0 - uTime * 9.0 + ph * 6.28)), 6.0) * smoothstep(0.08, 0.16, vT);
        float flicker = 0.75 + 0.25 * sin(uTime * 37.0 + vBranch * 5.0);
        c += vec3(0.75, 0.9, 1.0) * spark * 0.7 * (1.0 - 0.5 * vT) + uAccent * uActive * 1.2 * pulse * flicker;
        gl_FragColor = vec4(c * mix(0.12, 1.0, uClarity) * depthFade(vZ) * uDim, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  mesh.userData.built = count;
  return mesh;
}

export function growDendrites(mesh, id, count) {
  if (mesh.userData.built === count) return;
  if (mesh.batch) { mesh.batch.regrow(mesh, id, count); return; } // 合批里的：换掉它那一段
  mesh.geometry.dispose();
  mesh.geometry = dendriteGeometry(id, count);
  mesh.userData.built = count;
}

// ---------- 近看时的外皮：胞体和粗树突融成的一整张表面，和胞体同一套材质 ----------
export function makeSkin(soma, data) {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(data.positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(data.normals, 3));
  geometry.setAttribute('aT', new THREE.BufferAttribute(data.along, 1));
  geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
  const u = soma.material.uniforms; // 和胞体共用同一组参数：颜色、激活、明暗都跟着走
  return new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms: { ...shared, uPhase: u.uPhase, uActive: u.uActive, uSelected: u.uSelected, uDim: u.uDim, uClarity: u.uClarity, uTone: u.uTone, uToneAmount: u.uToneAmount },
    vertexShader: `
      attribute float aT;
      varying vec3 vN; varying vec3 vV; varying float vZ; varying float vT; varying float vSoma;
      void main() {
        vT = aT; vSoma = aT <= 0.0 ? 1.0 : 0.0;
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uActive; uniform float uSelected; uniform float uClarity; uniform float uToneAmount; uniform float uDim; uniform float uTime; uniform float uPhase;
      uniform vec3 uTone; uniform vec3 uAccent; uniform vec2 uDepth;
      varying vec3 vN; varying vec3 vV; varying float vZ; varying float vT; varying float vSoma;
      ${FADE_BY_DEPTH}
      ${MEMBRANE}
      void main() {
        vec3 N = normalize(vN); vec3 V = normalize(vV);
        if (dot(N, V) < 0.0) discard;
        vec3 c = membrane(N, V, uTone, uToneAmount, uActive, uSelected);
        c += vec3(0.8, 0.9, 1.0) * pow(abs(dot(N, V)), 14.0) * (0.85 + 0.15 * sin(uTime * 2.3 + uPhase)) * 0.3 * vSoma;
        float pulse = pow(max(0.0, sin(vT * 26.0 - uTime * 9.0)), 6.0) * smoothstep(0.08, 0.16, vT);
        c += uAccent * uActive * 1.2 * pulse;
        gl_FragColor = vec4(c * mix(0.12, 1.0, uClarity) * depthFade(vZ) * uDim, 1.0);
      }`,
    side: THREE.DoubleSide,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  }));
}

/** 近看有外皮时：外皮包住的粗段树突不画，只留外皮外面的细梢。 */
export function setSolid(dendrites, solid, skinMin = 1e9) {
  dendrites.material.uniforms.uSolid.value = solid ? 1 : 0;
  dendrites.material.uniforms.uSkinMin.value = skinMin;
}

/** 胞体上鼓出的根：跟着主树突的根数走。 */
export function shapeSoma(mesh, id, count) {
  const u = mesh.material.uniforms;
  const n = Math.min(count, MAX_ROOTS);
  if (u.uRootN.value === n && mesh.userData.rootsOf === id) return;
  const dirs = rootDirs(id);
  for (let i = 0; i < MAX_ROOTS; i++) u.uRoots.value[i].copy(dirs[i]);
  u.uRootN.value = n;
  mesh.userData.rootsOf = id;
}

// ---------- 轴突：顶点着色器按两端位置实时弯出曲线 ----------
/** 沿隧道取点：两头的锥形和中间的小团需要更密的点才圆滑。 */
function axonStations(segments, knot = 60, cone = 30) {
  const xs = [];
  for (let i = 0; i <= segments; i++) xs.push(i / segments);
  for (let i = 0; i <= knot; i++) xs.push(0.44 + (0.12 * i) / knot); // 中间的小团
  for (let i = 0; i <= cone; i++) xs.push((0.25 * i) / cone, 1 - (0.25 * i) / cone); // 两头的锥形
  return [...new Set(xs.map((x) => Math.round(x * 1e5) / 1e5))].sort((a, b) => a - b);
}

function axonGeometry(segments, sides, knot, cone) {
  const positions = [];
  const indices = [];
  const stations = axonStations(segments, knot, cone);
  segments = stations.length - 1;
  for (const x of stations) {
    for (let k = 0; k < sides; k++) positions.push(x, (k / sides) * Math.PI * 2, 0);
  }
  for (let i = 0; i < segments; i++) {
    for (let k = 0; k < sides; k++) {
      const n = (k + 1) % sides;
      const a = i * sides + k;
      const b = i * sides + n;
      const c = (i + 1) * sides + k;
      const d = (i + 1) * sides + n;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  return geometry;
}
const axonShape = axonGeometry(64, 10);

export function axonShapeFor(key) {
  const rand = randomFrom(hashOf(key));
  return {
    seed: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).normalize(),
    bow: new THREE.Vector2(0.04 + rand() * 0.06, 0.02 + rand() * 0.03),
  };
}

/** 和着色器里的 curve() 是同一条曲线，光点和点选都用它。 */
const axis = new THREE.Vector3();
const dirA = new THREE.Vector3();
const dirB = new THREE.Vector3();
export function axonPoint(out, a, b, shape, t) {
  axis.subVectors(b, a);
  const length = Math.max(axis.length(), 0.001);
  dirA.copy(axis).divideScalar(length).cross(shape.seed).normalize();
  dirB.copy(axis).divideScalar(length).cross(dirA);
  return out.copy(a).addScaledVector(axis, t)
    .addScaledVector(dirA, Math.sin(Math.PI * t) * shape.bow.x * length)
    .addScaledVector(dirB, Math.sin(2 * Math.PI * t) * shape.bow.y * length);
}

export function makeAxon(shape) {
  const mesh = new THREE.Mesh(axonShape, new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uA: { value: new THREE.Vector3() },
      uB: { value: new THREE.Vector3() },
      uSeed: { value: shape.seed },
      uBow: { value: shape.bow },
      uRadius: { value: 0.05 },
      uGrow: { value: 0 },
      uFrom: { value: 0 },
      uRa: { value: 1 },
      uRb: { value: 1 },
      uLength: { value: 5 },
      uActive: { value: 0 },
      uBright: { value: 1 },
      uDim: { value: 1 },
    },
    vertexShader: `
      uniform vec3 uA; uniform vec3 uB; uniform vec3 uSeed; uniform vec2 uBow; uniform float uRadius; uniform float uGrow; uniform float uFrom; uniform float uRa; uniform float uRb; uniform float uLength;
      varying float vT; varying float vFacing; varying float vZ; varying float vKnot;
      const float PI = 3.14159265;
      vec3 curve(float t) {
        vec3 axis = uB - uA;
        float len = max(length(axis), 0.001);
        vec3 d = axis / len;
        vec3 s = normalize(cross(d, uSeed));
        vec3 s2 = cross(d, s);
        return uA + axis * t + s * sin(PI * t) * uBow.x * len + s2 * sin(2.0 * PI * t) * uBow.y * len;
      }
      void main() {
        // uFrom = 1 时从 B 那头往 A 长
        float t = uFrom > 0.5 ? 1.0 - uGrow + position.x * uGrow : position.x * uGrow;
        vec3 c = curve(t);
        vec3 tangent = normalize(curve(t + 0.01) - curve(t - 0.01));
        vec3 n = normalize(cross(tangent, uSeed));
        vec3 b = cross(tangent, n);
        vec3 normal3 = cos(position.y) * n + sin(position.y) * b;
        float len = max(length(uB - uA), 0.001);
        // 两头像轴丘一样是锥形：贴着胞体最粗，往外一段距离内笔直地收细
        // 锥形按隧道本身算：越宽根部越粗，越长锥形拉得越长
        float base = uRadius * 3.2;
        float coneLen = len * (0.08 + 0.012 * uLength);
        float fromA = t * len - uRa * 0.85;
        float fromB = (1.0 - t) * len - uRb * 0.85;
        float coneA = mix(min(base, 0.6 * uRa), uRadius * 0.6, clamp(fromA / coneLen, 0.0, 1.0));
        float coneB = mix(min(base, 0.6 * uRb), uRadius * 0.6, clamp(fromB / coneLen, 0.0, 1.0));
        float body = max(coneA, coneB);
        // 两头在中间相接的地方鼓起一个小团；长通了才有。越宽越大，越短（越重要）越大
        float knotR = max(0.05, uRadius * 2.4 * (1.0 + (10.0 - uLength) / 9.0)) * step(0.999, uGrow);
        float along = (t - 0.5) * len;
        float knot = sqrt(max(0.0, knotR * knotR - along * along));
        float radius = max(body, knot);
        vec3 world = c + normal3 * radius;
        vec3 nrm = knot > body ? normalize(world - curve(0.5)) : normal3;
        vKnot = knot > body ? 1.0 : 0.0;
        vec4 mv = viewMatrix * vec4(world, 1.0);
        vec3 view = normalize(-mv.xyz);
        vFacing = abs(dot(normalize((viewMatrix * vec4(nrm, 0.0)).xyz), view));
        vT = position.x;
        vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uActive; uniform float uTime; uniform vec3 uAccent; uniform vec2 uDepth; uniform float uBright; uniform float uDim;
      varying float vT; varying float vFacing; varying float vZ; varying float vKnot;
      ${FADE_BY_DEPTH}
      void main() {
        float body = 0.03 + 0.12 * vFacing * vFacing + 0.05 * vKnot * vFacing; // 0.03（侧面）到 0.2（正对的中间小团）
        float wave = smoothstep(0.6, 1.0, sin(vT * 18.0 - uTime * 9.0));
        vec3 c = vec3(0.75, 0.84, 1.0) * body * uBright + uAccent * uActive * (0.5 + 1.4 * wave);
        gl_FragColor = vec4(c * depthFade(vZ) * uDim, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  }));
  mesh.frustumCulled = false;
  return mesh;
}

// ---------- 轴突合批：几千条隧道一次画完 ----------
// 每条隧道原来是一个网格、一次绘制。现在全部放进两个实例化网格：离得近的用细致的形状，离得远（屏幕上很短）的用粗一点的形状。
// 每条隧道仍然拿到一个和以前一样的 material.uniforms，外面照旧改值；每帧 sync() 把看得见的打包进实例属性。
const AXON_NEAR = axonShape;
const AXON_FAR = axonGeometry(16, 6, 8, 6);
const AXON_FAR_PX = 140; // 屏幕上短于这么多像素的隧道用粗形状

function axonBatchMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: `
      attribute vec4 iA; attribute vec4 iB; attribute vec4 iSeed; attribute vec4 iBow; attribute vec4 iMisc;
      vec3 uA; vec3 uB; vec3 uSeed; vec2 uBow; float uRadius; float uGrow; float uFrom; float uRa; float uRb; float uLength;
      varying float vT; varying float vFacing; varying float vZ; varying float vKnot;
      varying float vActive; varying float vBright; varying float vDim;
      const float PI = 3.14159265;
      vec3 curve(float t) {
        vec3 axis = uB - uA;
        float len = max(length(axis), 0.001);
        vec3 d = axis / len;
        vec3 s = normalize(cross(d, uSeed));
        vec3 s2 = cross(d, s);
        return uA + axis * t + s * sin(PI * t) * uBow.x * len + s2 * sin(2.0 * PI * t) * uBow.y * len;
      }
      void main() {
        uA = iA.xyz; uRadius = iA.w; uB = iB.xyz; uGrow = iB.w; uSeed = iSeed.xyz; uFrom = iSeed.w;
        uBow = iBow.xy; uRa = iBow.z; uRb = iBow.w; uLength = iMisc.x;
        vActive = iMisc.y; vBright = iMisc.z; vDim = iMisc.w;
        float t = uFrom > 0.5 ? 1.0 - uGrow + position.x * uGrow : position.x * uGrow;
        vec3 c = curve(t);
        vec3 tangent = normalize(curve(t + 0.01) - curve(t - 0.01));
        vec3 n = normalize(cross(tangent, uSeed));
        vec3 b = cross(tangent, n);
        vec3 normal3 = cos(position.y) * n + sin(position.y) * b;
        float len = max(length(uB - uA), 0.001);
        float base = uRadius * 3.2;
        float coneLen = len * (0.08 + 0.012 * uLength);
        float fromA = t * len - uRa * 0.85;
        float fromB = (1.0 - t) * len - uRb * 0.85;
        float coneA = mix(min(base, 0.6 * uRa), uRadius * 0.6, clamp(fromA / coneLen, 0.0, 1.0));
        float coneB = mix(min(base, 0.6 * uRb), uRadius * 0.6, clamp(fromB / coneLen, 0.0, 1.0));
        float body = max(coneA, coneB);
        float knotR = max(0.05, uRadius * 2.4 * (1.0 + (10.0 - uLength) / 9.0)) * step(0.999, uGrow);
        float along = (t - 0.5) * len;
        float knot = sqrt(max(0.0, knotR * knotR - along * along));
        float radius = max(body, knot);
        vec3 world = c + normal3 * radius;
        vec3 nrm = knot > body ? normalize(world - curve(0.5)) : normal3;
        vKnot = knot > body ? 1.0 : 0.0;
        vec4 mv = viewMatrix * vec4(world, 1.0);
        vec3 view = normalize(-mv.xyz);
        vFacing = abs(dot(normalize((viewMatrix * vec4(nrm, 0.0)).xyz), view));
        vT = position.x;
        vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uAccent; uniform vec2 uDepth;
      varying float vT; varying float vFacing; varying float vZ; varying float vKnot;
      varying float vActive; varying float vBright; varying float vDim;
      ${FADE_BY_DEPTH}
      void main() {
        float body = 0.03 + 0.12 * vFacing * vFacing + 0.05 * vKnot * vFacing;
        float wave = smoothstep(0.6, 1.0, sin(vT * 18.0 - uTime * 9.0));
        vec3 c = vec3(0.75, 0.84, 1.0) * body * vBright + uAccent * vActive * (0.5 + 1.4 * wave);
        gl_FragColor = vec4(c * depthFade(vZ) * vDim, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

const ATTRS = ['iA', 'iB', 'iSeed', 'iBow', 'iMisc'];
function batchMesh(base, material) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.getAttribute('position'));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; // 每条隧道自己在 CPU 上判断在不在画面里
  mesh.userData.cap = 0;
  return mesh;
}
function ensureCap(mesh, need) {
  if (mesh.userData.cap >= need && mesh.userData.cap > 0) return; // 一个都没有时也先建好，sync 要读
  const cap = Math.max(256, Math.ceil(need * 1.5));
  for (const name of ATTRS) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute(name, attr);
  }
  mesh.userData.cap = cap;
}

export function makeAxonBatch() {
  const material = axonBatchMaterial();
  const near = batchMesh(AXON_NEAR, material);
  const far = batchMesh(AXON_FAR, material);
  const all = new Set();
  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const mid = new THREE.Vector3();
  const sphere = new THREE.Sphere();
  return {
    meshes: [near, far],
    /** 新的一条隧道：返回的东西和以前的网格一样有 material.uniforms，可以照旧改。 */
    add(shape) {
      const handle = {
        shape,
        visible: true,
        material: {
          uniforms: {
            uA: { value: new THREE.Vector3() }, uB: { value: new THREE.Vector3() },
            uSeed: { value: shape.seed }, uBow: { value: shape.bow },
            uRadius: { value: 0.05 }, uGrow: { value: 0 }, uFrom: { value: 0 },
            uRa: { value: 1 }, uRb: { value: 1 }, uLength: { value: 5 },
            uActive: { value: 0 }, uBright: { value: 1 }, uDim: { value: 1 },
          },
          dispose() {},
        },
      };
      all.add(handle);
      return handle;
    },
    remove(handle) { all.delete(handle); },
    get size() { return all.size; },
    /** 每帧画之前调用：只装进看得见的，近的细致、远的粗略。返回这一帧各画了多少条。 */
    sync(camera, viewHeight) {
      projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projView);
      const focal = viewHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      ensureCap(near, all.size);
      ensureCap(far, all.size);
      const bufs = (m) => ATTRS.map((n) => m.geometry.getAttribute(n).array);
      const nb = bufs(near); const fb = bufs(far);
      let ni = 0; let fi = 0;
      for (const h of all) {
        const u = h.material.uniforms;
        if (!h.visible || u.uDim.value < 0.004 || u.uGrow.value <= 0) continue;
        const a = u.uA.value; const b = u.uB.value;
        const len = a.distanceTo(b);
        mid.addVectors(a, b).multiplyScalar(0.5);
        sphere.set(mid, len * 0.6 + 1);
        if (!frustum.intersectsSphere(sphere)) continue;
        const dist = Math.max(camera.position.distanceTo(mid), 0.001);
        const detailed = u.uActive.value > 0.05 || (len * focal) / dist > AXON_FAR_PX;
        const [iA, iB, iSeed, iBow, iMisc] = detailed ? nb : fb;
        const o = (detailed ? ni++ : fi++) * 4;
        iA[o] = a.x; iA[o + 1] = a.y; iA[o + 2] = a.z; iA[o + 3] = u.uRadius.value;
        iB[o] = b.x; iB[o + 1] = b.y; iB[o + 2] = b.z; iB[o + 3] = u.uGrow.value;
        const s = u.uSeed.value; const w = u.uBow.value;
        iSeed[o] = s.x; iSeed[o + 1] = s.y; iSeed[o + 2] = s.z; iSeed[o + 3] = u.uFrom.value;
        iBow[o] = w.x; iBow[o + 1] = w.y; iBow[o + 2] = u.uRa.value; iBow[o + 3] = u.uRb.value;
        iMisc[o] = u.uLength.value; iMisc[o + 1] = u.uActive.value; iMisc[o + 2] = u.uBright.value; iMisc[o + 3] = u.uDim.value;
      }
      for (const [m, count] of [[near, ni], [far, fi]]) {
        m.geometry.instanceCount = count;
        m.visible = count > 0;
        for (const name of ATTRS) {
          const attr = m.geometry.getAttribute(name);
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, count * 4);
          attr.needsUpdate = true;
        }
      }
      return { near: ni, far: fi };
    },
  };
}

// ---------- 胞体合批：所有胞体一起画，远的用粗一点的球 ----------
// 每个胞体照旧有一个看不见的网格（点选、位置、大小都用它），外观参数也照旧放在 material.uniforms 里，
// 每帧把看得见的装进批里。
const SOMA_NEAR = somaGeometry;
const SOMA_FAR = new THREE.SphereGeometry(1, 20, 14);
const SOMA_FAR_PX = 14; // 屏幕上半径小于这么多像素的胞体用粗球
const SOMA_ATTRS = [['iPos', 4], ['iState', 4], ['iTone', 4], ['iMisc', 2], ['iR0', 3], ['iR1', 3], ['iR2', 3], ['iR3', 3], ['iR4', 3], ['iR5', 3], ['iR6', 3]];

function somaBatchMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: `
      uniform float uTime;
      attribute vec4 iPos; attribute vec4 iState; attribute vec4 iTone; attribute vec2 iMisc;
      attribute vec3 iR0; attribute vec3 iR1; attribute vec3 iR2; attribute vec3 iR3; attribute vec3 iR4; attribute vec3 iR5; attribute vec3 iR6;
      varying vec3 vN; varying vec3 vV; varying float vZ;
      varying vec4 vState; varying vec4 vTone; varying float vPhase;
      vec3 roots[7]; float rootN; float phase;
      float shapeOf(vec3 d) {
        float mass = 0.0;
        for (int i = 0; i < 7; i++) {
          if (float(i) >= rootN) break;
          float c = dot(d, roots[i]);
          mass -= 0.1 * pow(max(-c, 0.0), 2.0);
        }
        float core = rootN > 0.5 ? 0.55 : 1.0;
        return core + mass;
      }
      float wobble(vec3 d) {
        return 1.0 + 0.04 * sin(d.x * 5.0 + phase + uTime * 0.5) * sin(d.y * 4.0 + phase * 2.0) * sin(d.z * 6.0 - uTime * 0.35);
      }
      vec3 surface(vec3 d) { return d * 0.5 * shapeOf(d) * wobble(d); }
      void main() {
        roots[0] = iR0; roots[1] = iR1; roots[2] = iR2; roots[3] = iR3; roots[4] = iR4; roots[5] = iR5; roots[6] = iR6;
        phase = iMisc.x; rootN = iMisc.y;
        vState = iState; vTone = iTone; vPhase = phase;
        vec3 d = normalize(position);
        vec3 p = surface(d);
        vec3 t1 = normalize(cross(d, abs(d.y) < 0.9 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        vec3 t2 = cross(d, t1);
        float e = 0.02;
        vec3 n = normalize(cross(surface(normalize(d + t1 * e)) - p, surface(normalize(d + t2 * e)) - p));
        if (dot(n, d) < 0.0) n = -n;
        vec4 mv = viewMatrix * vec4(iPos.xyz + p * iPos.w, 1.0);
        vN = normalize(mat3(viewMatrix) * n); vV = normalize(-mv.xyz); vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform vec3 uAccent; uniform vec2 uDepth; uniform float uTime;
      varying vec3 vN; varying vec3 vV; varying float vZ;
      varying vec4 vState; varying vec4 vTone; varying float vPhase;
      ${FADE_BY_DEPTH}
      ${MEMBRANE}
      void main() {
        vec3 N = normalize(vN); vec3 V = normalize(vV);
        if (dot(N, V) < 0.0) discard;
        vec3 c = membrane(N, V, vTone.rgb, vTone.a, vState.x, vState.y);
        c += vec3(0.8, 0.9, 1.0) * pow(abs(dot(N, V)), 14.0) * (0.85 + 0.15 * sin(uTime * 2.3 + vPhase)) * 0.3;
        gl_FragColor = vec4(c * mix(0.12, 1.0, vState.w) * depthFade(vZ) * vState.z, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
}

function instanced(base, material, attrs) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.index = base.index;
  geometry.setAttribute('position', base.getAttribute('position'));
  if (base.getAttribute('uv')) geometry.setAttribute('uv', base.getAttribute('uv'));
  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false;
  mesh.userData.cap = 0;
  mesh.userData.attrs = attrs;
  return mesh;
}
function ensureRoom(mesh, need) {
  if (mesh.userData.cap >= need && mesh.userData.cap > 0) return; // 一个都没有时也先建好，sync 要读
  const cap = Math.max(256, Math.ceil(need * 1.5));
  for (const [name, size] of mesh.userData.attrs) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(cap * size), size);
    attr.setUsage(THREE.DynamicDrawUsage);
    mesh.geometry.setAttribute(name, attr);
  }
  mesh.userData.cap = cap;
}
function finish(mesh, count) {
  mesh.geometry.instanceCount = count;
  mesh.visible = count > 0;
  for (const [name, size] of mesh.userData.attrs) {
    const attr = mesh.geometry.getAttribute(name);
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * size);
    attr.needsUpdate = true;
  }
}

const somaPick = new THREE.SphereGeometry(1, 16, 12); // 点选只要个大概的球
export function makeSomaBatch() {
  const material = somaBatchMaterial();
  const near = instanced(SOMA_NEAR, material, SOMA_ATTRS);
  const far = instanced(SOMA_FAR, material, SOMA_ATTRS);
  const all = new Set();
  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  return {
    meshes: [near, far],
    /** 新胞体：返回一个看不见的网格，用法和 makeSoma 的一样（position、scale、material.uniforms）。 */
    add(id) {
      const handle = new THREE.Mesh(somaPick, {
        side: THREE.FrontSide,
        visible: true,
        uniforms: {
          uPhase: { value: (hashOf(id) % 1000) / 100 },
          uActive: { value: 0 }, uSelected: { value: 0 }, uDim: { value: 1 }, uClarity: { value: 1 },
          uTone: { value: new THREE.Color(0xffffff) }, uToneAmount: { value: 0 },
          uRoots: { value: Array.from({ length: 7 }, () => new THREE.Vector3(0, 1, 0)) },
          uRootN: { value: 0 },
        },
        dispose() {},
      });
      handle.visible = false; // 自己不画，批里画；点选照样点得到
      all.add(handle);
      return handle;
    },
    remove(handle) { all.delete(handle); },
    sync(camera, viewHeight) {
      projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projView);
      const focal = viewHeight / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
      ensureRoom(near, all.size);
      ensureRoom(far, all.size);
      const bufs = (m) => SOMA_ATTRS.map(([n]) => m.geometry.getAttribute(n).array);
      const nb = bufs(near); const fb = bufs(far);
      let ni = 0; let fi = 0;
      for (const h of all) {
        const u = h.material.uniforms;
        if (!h.material.visible || u.uDim.value < 0.004) continue;
        const p = h.position; const s = h.scale.x;
        sphere.set(p, s * 0.6);
        if (!frustum.intersectsSphere(sphere)) continue;
        const dist = Math.max(camera.position.distanceTo(p), 0.001);
        const detailed = u.uSelected.value > 0 || (s * 0.5 * focal) / dist > SOMA_FAR_PX;
        const [iPos, iState, iTone, iMisc, ...roots] = detailed ? nb : fb;
        const i = detailed ? ni++ : fi++;
        let o = i * 4;
        iPos[o] = p.x; iPos[o + 1] = p.y; iPos[o + 2] = p.z; iPos[o + 3] = s;
        iState[o] = u.uActive.value; iState[o + 1] = u.uSelected.value; iState[o + 2] = u.uDim.value; iState[o + 3] = u.uClarity.value;
        const t = u.uTone.value;
        iTone[o] = t.r; iTone[o + 1] = t.g; iTone[o + 2] = t.b; iTone[o + 3] = u.uToneAmount.value;
        iMisc[i * 2] = u.uPhase.value; iMisc[i * 2 + 1] = u.uRootN.value;
        o = i * 3;
        for (let r = 0; r < 7; r++) {
          const v = u.uRoots.value[r];
          roots[r][o] = v.x; roots[r][o + 1] = v.y; roots[r][o + 2] = v.z;
        }
      }
      finish(near, ni);
      finish(far, fi);
      return { near: ni, far: fi };
    },
  };
}

// ---------- 光晕合批：一张贴图，所有光晕一次画完 ----------
const HALO_ATTRS = [['iPos', 4], ['iColor', 4]];
export function makeHaloBatch() {
  const material = new THREE.ShaderMaterial({
    uniforms: { map: { value: glow } },
    vertexShader: `
      attribute vec4 iPos; attribute vec4 iColor;
      varying vec2 vUv; varying vec4 vColor;
      void main() {
        vUv = uv; vColor = iColor;
        vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
        mv.xy += position.xy * iPos.w; // 像精灵一样总是正对着镜头
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform sampler2D map;
      varying vec2 vUv; varying vec4 vColor;
      void main() {
        gl_FragColor = vec4(vColor.rgb, vColor.a) * texture2D(map, vUv);
        #include <colorspace_fragment>
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const mesh = instanced(new THREE.PlaneGeometry(1, 1), material, HALO_ATTRS);
  const all = new Set();
  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const sphere = new THREE.Sphere();
  return {
    mesh,
    /** 新光晕：有 position、scale、material.color / opacity，用法和精灵一样。 */
    add(color = 0xb9ccff, opacity = 0.2) {
      const handle = {
        position: new THREE.Vector3(),
        scale: new THREE.Vector3(1, 1, 1),
        material: { color: new THREE.Color(color), opacity, dispose() {} },
      };
      all.add(handle);
      return handle;
    },
    remove(handle) { all.delete(handle); },
    sync(camera) {
      projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projView);
      ensureRoom(mesh, all.size);
      const iPos = mesh.geometry.getAttribute('iPos').array;
      const iColor = mesh.geometry.getAttribute('iColor').array;
      let i = 0;
      for (const h of all) {
        const m = h.material;
        if (m.opacity < 0.004) continue;
        sphere.set(h.position, h.scale.x * 0.71);
        if (!frustum.intersectsSphere(sphere)) continue;
        const o = i++ * 4;
        iPos[o] = h.position.x; iPos[o + 1] = h.position.y; iPos[o + 2] = h.position.z; iPos[o + 3] = h.scale.x;
        iColor[o] = m.color.r; iColor[o + 1] = m.color.g; iColor[o + 2] = m.color.b; iColor[o + 3] = m.opacity;
      }
      finish(mesh, i);
      return i;
    },
  };
}

// ---------- 树突合批：每 128 个神经元的树突合成一块画 ----------
// 每个神经元照旧有自己的形状（局部坐标），合并时只多带一个“我是第几个”；位置、大小、亮暗这些每帧变的，
// 放在一张数据贴图里，着色器按编号去取。外观和单独画时一样。
const DENDRITE_CHUNK = 128;
const DATA_W = 1024; // 数据贴图一行多少格；每个神经元占 4 格
const DENDRITE_REACH = 4.5; // 树突最远伸到几倍缩放（算可见范围用）

function dendriteBatchMaterial(data) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uData: { value: data } },
    vertexShader: `
      attribute float aT; attribute float aBranch; attribute vec3 aCenter; attribute float aWidth; attribute float aSlot;
      uniform float uTime; uniform sampler2D uData;
      varying float vT; varying float vShown; varying float vZ; varying float vBranch; varying float vWidth; varying vec3 vN; varying vec3 vV; varying vec3 vLocal;
      varying float vActive; varying float vClarity; varying float vDim; varying vec4 vTone; varying float vThick; varying float vSolid; varying float vSkinMin;
      vec4 slotData(int k) {
        int i = int(aSlot) * 4 + k;
        return texelFetch(uData, ivec2(i % ${DATA_W}, i / ${DATA_W}), 0);
      }
      void main() {
        vec4 place = slotData(0); // 位置、缩放
        vec4 state = slotData(1); // 长出几枝、激活、明暗、清晰
        vTone = slotData(2);
        vec4 look = slotData(3); // 摆不摆、加粗、外皮、外皮从多粗开始
        float uBranches = state.x; float uClarity = state.w; float uSway = look.x; float uThick = look.y; float uSolid = look.z;
        vActive = state.y; vDim = state.z; vClarity = uClarity; vThick = uThick; vSolid = uSolid; vSkinMin = look.w;
        vT = aT; vBranch = aBranch; vWidth = aWidth; vLocal = position;
        vShown = clamp(uBranches - aBranch, 0.0, 1.0) * mix(0.3, 1.0, uClarity);
        if (vDim < 0.004) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; } // 整个暗下去的神经元不画
        vec3 drift = vec3(sin(uTime * 0.7 + aBranch), cos(uTime * 0.6 + aBranch * 1.7), sin(uTime * 0.5 + aBranch * 2.3));
        vec3 p = aCenter + (position - aCenter) * uThick + drift * aT * aT * 0.35 * uSway * (1.0 - uSolid);
        vec4 mv = viewMatrix * vec4(place.xyz + p * place.w, 1.0);
        vZ = -mv.z;
        vN = normalize(mat3(viewMatrix) * normalize(position - aCenter)); vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: `
      uniform float uTime; uniform vec3 uAccent; uniform vec2 uDepth;
      varying float vT; varying float vShown; varying float vZ; varying float vBranch; varying float vWidth; varying vec3 vN; varying vec3 vV; varying vec3 vLocal;
      varying float vActive; varying float vClarity; varying float vDim; varying vec4 vTone; varying float vThick; varying float vSolid; varying float vSkinMin;
      ${FADE_BY_DEPTH}
      ${MEMBRANE}
      float hash(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
      void main() {
        if (vT > vShown) discard;
        vec3 N = normalize(vN); vec3 V = normalize(vV);
        if (dot(N, V) < 0.0) discard;
        if (length(vLocal) < ${SKIN_SOMA.toFixed(3)} * 1.02) discard;
        if (vSolid > 0.5 && vWidth >= vSkinMin) discard;
        vec3 c = membrane(N, V, vTone.rgb, vTone.a, vActive, 0.0);
        c *= inversesqrt(vThick);
        float ph = hash(vBranch + 1.0);
        float on = step(0.72, hash(floor(uTime * 0.4 + ph * 7.0) + vBranch * 3.1));
        float run = fract(uTime * 0.4 + ph * 7.0);
        float spark = on * exp(-pow((vT - run * vShown) * 22.0, 2.0));
        float pulse = pow(max(0.0, sin(vT * 26.0 - uTime * 9.0 + ph * 6.28)), 6.0) * smoothstep(0.08, 0.16, vT);
        float flicker = 0.75 + 0.25 * sin(uTime * 37.0 + vBranch * 5.0);
        c += vec3(0.75, 0.9, 1.0) * spark * 0.7 * (1.0 - 0.5 * vT) + uAccent * vActive * 1.2 * pulse * flicker;
        gl_FragColor = vec4(c * mix(0.12, 1.0, vClarity) * depthFade(vZ) * vDim, 1.0);
      }`,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}

export function makeDendriteBatch(scene) {
  let rows = 16;
  let data = new THREE.DataTexture(new Float32Array(DATA_W * rows * 4), DATA_W, rows, THREE.RGBAFormat, THREE.FloatType);
  data.needsUpdate = true;
  const material = dendriteBatchMaterial(data);
  const chunks = []; // { members: Set<handle>, mesh, dirty }
  const freeSlots = [];
  let nextSlot = 0;
  const frustum = new THREE.Frustum();
  const projView = new THREE.Matrix4();
  const sphere = new THREE.Sphere();

  function ensureRows(slotCount) {
    const need = Math.ceil((slotCount * 4) / DATA_W);
    if (need <= rows) return;
    rows = Math.max(need, rows * 2);
    data.dispose();
    data = new THREE.DataTexture(new Float32Array(DATA_W * rows * 4), DATA_W, rows, THREE.RGBAFormat, THREE.FloatType);
    data.needsUpdate = true;
    material.uniforms.uData.value = data;
  }
  function rebuild(chunk) {
    chunk.dirty = false;
    let nv = 0; let ni = 0;
    for (const h of chunk.members) { nv += h.shape.positions.length / 3; ni += h.shape.indices.length; }
    const pos = new Float32Array(nv * 3); const cen = new Float32Array(nv * 3);
    const along = new Float32Array(nv); const br = new Float32Array(nv); const wid = new Float32Array(nv); const slot = new Float32Array(nv);
    const idx = new Uint32Array(ni);
    let v = 0; let i = 0;
    for (const h of chunk.members) {
      const d = h.shape; const count = d.positions.length / 3;
      pos.set(d.positions, v * 3); cen.set(d.centers, v * 3);
      along.set(d.along, v); br.set(d.branches, v); wid.set(d.widths, v); slot.fill(h.slot, v, v + count);
      for (let k = 0; k < d.indices.length; k++) idx[i + k] = d.indices[k] + v;
      v += count; i += d.indices.length;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aCenter', new THREE.BufferAttribute(cen, 3));
    g.setAttribute('aT', new THREE.BufferAttribute(along, 1));
    g.setAttribute('aBranch', new THREE.BufferAttribute(br, 1));
    g.setAttribute('aWidth', new THREE.BufferAttribute(wid, 1));
    g.setAttribute('aSlot', new THREE.BufferAttribute(slot, 1));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    if (chunk.mesh) { chunk.mesh.geometry.dispose(); chunk.mesh.geometry = g; } else {
      chunk.mesh = new THREE.Mesh(g, material);
      chunk.mesh.frustumCulled = false; // 整块在 CPU 上判断
      scene.add(chunk.mesh);
    }
  }

  return {
    /** 新树突：返回的东西和 makeDendrites 的一样有 material.uniforms、position、scale、userData.built、geometry.userData.segs。 */
    add(id, count, sway) {
      const shape = dendriteData(id, count);
      const slot = freeSlots.length ? freeSlots.pop() : nextSlot++;
      ensureRows(nextSlot);
      const handle = {
        batch: null, slot, shape,
        position: new THREE.Vector3(), scale: new THREE.Vector3(1, 1, 1),
        userData: { built: count },
        geometry: { userData: { segs: shape.segs }, dispose() {} },
        material: {
          uniforms: {
            uBranches: { value: 0 }, uActive: { value: 0 }, uDim: { value: 1 }, uClarity: { value: 1 },
            uSway: { value: sway ? 1 : 0 }, uThick: { value: 1 },
            uTone: { value: new THREE.Color(0xffffff) }, uToneAmount: { value: 0 },
            uSolid: { value: 0 }, uSkinMin: { value: 1e9 },
          },
          dispose() {},
        },
      };
      handle.batch = this;
      let chunk = chunks.find((c) => c.members.size < DENDRITE_CHUNK);
      if (!chunk) chunks.push(chunk = { members: new Set(), mesh: null, dirty: true });
      chunk.members.add(handle);
      chunk.dirty = true;
      handle.chunk = chunk;
      return handle;
    },
    remove(handle) {
      const chunk = handle.chunk;
      if (!chunk) return;
      chunk.members.delete(handle);
      chunk.dirty = true;
      freeSlots.push(handle.slot);
      handle.chunk = null;
    },
    regrow(handle, id, count) {
      handle.shape = dendriteData(id, count);
      handle.geometry.userData.segs = handle.shape.segs;
      handle.userData.built = count;
      if (handle.chunk) handle.chunk.dirty = true;
    },
    /** 每帧画之前：把每个神经元这一帧的样子写进数据贴图；整块不在画面里的就不画。 */
    sync(camera) {
      for (const c of chunks) if (c.dirty) rebuild(c);
      projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projView);
      const a = data.image.data;
      for (const c of chunks) {
        if (!c.mesh) continue;
        if (!c.members.size) { c.mesh.visible = false; continue; }
        // 这一块的大致范围：成员的中心 + 最远那个的距离
        let cx = 0; let cy = 0; let cz = 0;
        for (const h of c.members) { cx += h.position.x; cy += h.position.y; cz += h.position.z; }
        cx /= c.members.size; cy /= c.members.size; cz /= c.members.size;
        let reach = 0;
        for (const h of c.members) {
          reach = Math.max(reach, Math.hypot(h.position.x - cx, h.position.y - cy, h.position.z - cz) + h.scale.x * DENDRITE_REACH * Math.max(1, h.material.uniforms.uThick.value));
        }
        sphere.center.set(cx, cy, cz); sphere.radius = reach;
        c.mesh.visible = frustum.intersectsSphere(sphere);
        if (!c.mesh.visible) continue;
        for (const h of c.members) {
          const u = h.material.uniforms; const o = h.slot * 16; const t = u.uTone.value;
          a[o] = h.position.x; a[o + 1] = h.position.y; a[o + 2] = h.position.z; a[o + 3] = h.scale.x;
          a[o + 4] = u.uBranches.value; a[o + 5] = u.uActive.value; a[o + 6] = u.uDim.value; a[o + 7] = u.uClarity.value;
          a[o + 8] = t.r; a[o + 9] = t.g; a[o + 10] = t.b; a[o + 11] = u.uToneAmount.value;
          a[o + 12] = u.uSway.value; a[o + 13] = u.uThick.value; a[o + 14] = u.uSolid.value; a[o + 15] = u.uSkinMin.value;
        }
      }
      data.needsUpdate = true;
    },
  };
}
