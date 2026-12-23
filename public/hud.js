// 小读数：右栏表情下面的声音条，顶栏的三个小区块（折线、方块、桑基）。
// 都只跟着页面上已经有的真实状态动：它在念（声音在放）、它在打字回你、它在想事（正在做的事）、刚亮起的神经元、睡着。
// 不往服务器写，也不影响它。
export function createHud({ wave, line, grid, flow }) {
  const reduce = matchMedia('(prefers-reduced-motion: reduce)');
  const st = { voice: false, talking: false, thinking: false, asleep: false };
  let colors = null, colorsAt = 0;
  function readColors() {
    const cs = getComputedStyle(document.documentElement);
    const v = (n, d) => cs.getPropertyValue(n).trim() || d;
    colors = { t1: v('--text', '#f4f4f4'), t2: v('--text-2', '#bdbdbd'), t3: v('--text-3', '#868686'), row: v('--row', '#262626'), line: v('--line', '#323232'), red: v('--red-hi', '#ff5543'), amber: v('--amber', '#f29a1a'), pass: v('--pass', '#46c66e'), chip: v('--chip', '#161616') };
  }
  // 画布跟着显示尺寸走，清晰
  function fit(c) {
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(c.clientWidth * dpr), h = Math.round(c.clientHeight * dpr);
    if (w && h && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    return { g: c.getContext('2d'), w: c.width, h: c.height, dpr };
  }
  const visible = (c) => c && c.isConnected && c.offsetParent !== null && c.clientWidth > 0;

  // ---------- 声音条：念的时候按说话的起伏跳，打字回你时轻轻跳，平时一条细线 ----------
  const BARS = 40;
  const amp = new Float32Array(BARS);
  let level = 0; // 整体音量，往目标慢慢靠
  let syll = 0, nextSyll = 0; // 一个个“音节”的起伏
  function drawWave(now, dt) {
    const target = st.asleep ? 0 : st.voice ? 1 : st.talking ? 0.4 : 0;
    level += (target - level) * Math.min(1, dt * 6);
    if (now > nextSyll) { syll = 0.35 + Math.random() * 0.65; nextSyll = now + 90 + Math.random() * 160; }
    const { g, w, h, dpr } = fit(wave);
    g.clearRect(0, 0, w, h);
    const gap = 2 * dpr, bw = (w - gap * (BARS - 1)) / BARS, mid = h / 2;
    const col = st.voice ? colors.red : colors.t1;
    for (let i = 0; i < BARS; i++) {
      const x = i / (BARS - 1);
      // 中间高两边低，几个频率叠出说话的样子；参照 FUI 双色精细频谱：强峰走警戒红，其余走冷白
      const env = Math.sin(Math.PI * x) ** 0.6;
      const osc = 0.5 + 0.5 * Math.sin(now / 70 + i * 0.9) * Math.sin(now / 130 + i * 0.37);
      const t = reduce.matches ? 0.5 * env * level : level * env * (0.25 + 0.75 * osc) * syll;
      amp[i] += (t - amp[i]) * Math.min(1, dt * 18);
      const bh = Math.max(dpr, amp[i] * (h - 2 * dpr));
      const peak = level > 0.05 && (amp[i] > 0.52 || (st.voice && i % 5 === 2));
      g.globalAlpha = level > 0.05 ? 0.4 + 0.6 * Math.min(1, amp[i] * 2) : 0.42;
      g.fillStyle = level > 0.05 ? (peak ? colors.red : col) : colors.t3;
      g.fillRect(i * (bw + gap), mid - bh / 2, bw, bh);
    }
    g.globalAlpha = 1;
  }

  // ---------- 折线：最近一分钟它有多忙，想事的时候往上走 ----------
  const N = 60;
  const hist = new Float32Array(N);
  let act = 0, lastSample = 0, burst = 0;
  function drawLine(now, dt) {
    const target = st.asleep ? 0.04 : (st.thinking ? 0.72 : st.talking || st.voice ? 0.38 : 0.1) + burst;
    act += (target - act) * Math.min(1, dt * 3);
    burst *= Math.exp(-dt * 2.5);
    if (now - lastSample > 1000) { // 一秒一个点
      lastSample = now;
      hist.copyWithin(0, 1);
      hist[N - 1] = Math.min(1, act + (Math.random() - 0.5) * 0.06 * (st.thinking ? 2 : 1));
    }
    const { g, w, h, dpr } = fit(line);
    g.clearRect(0, 0, w, h);
    // 底下的格线
    g.fillStyle = colors.row;
    for (let i = 1; i < 3; i++) g.fillRect(0, Math.round(h * i / 3), w, dpr);
    const col = st.thinking ? colors.amber : colors.t2;
    const pts = [];
    for (let i = 0; i < N; i++) {
      const v = i === N - 1 ? Math.min(1, act) : hist[i];
      pts.push([i / (N - 1) * w, h - dpr - v * (h - 3 * dpr)]);
    }
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.lineTo(w, h); g.lineTo(0, h); g.closePath();
    g.globalAlpha = 0.16; g.fillStyle = col; g.fill();
    g.globalAlpha = 1;
    g.beginPath();
    pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
    g.strokeStyle = col; g.lineWidth = 1.2 * dpr; g.stroke();
    const [lx, ly] = pts[N - 1];
    g.fillStyle = col; g.fillRect(lx - 2 * dpr, ly - 1.5 * dpr, 3 * dpr, 3 * dpr);
  }

  // ---------- 小方块：想事时一格格亮起来，有神经元亮起时跟着闪几格 ----------
  const ROWS = 4, MAXC = 64; // 列数按画布宽高算，方块保持方的
  let COLS = 16;
  const cell = new Float32Array(MAXC * ROWS);
  let pending = 0;
  function drawGrid(now, dt) {
    const rate = st.asleep ? 0.3 : st.thinking ? 22 : st.talking || st.voice ? 6 : 1.2; // 每秒亮几格
    const want = rate * dt;
    const n = Math.floor(want) + (Math.random() < want % 1 ? 1 : 0) + pending;
    pending = 0;
    for (let k = 0; k < n; k++) { const i = Math.floor(Math.random() * COLS * ROWS); cell[i] = Math.max(cell[i], st.thinking ? 1 : 0.6); }
    const decay = Math.exp(-dt * (st.thinking ? 2.2 : 1.4));
    const { g, w, h, dpr } = fit(grid);
    g.clearRect(0, 0, w, h);
    COLS = Math.max(8, Math.min(MAXC, Math.round(w / h * ROWS)));
    const gap = 2 * dpr, cw = (w - gap * (COLS - 1)) / COLS, ch = (h - gap * (ROWS - 1)) / ROWS;
    for (let r = 0; r < ROWS; r++) for (let c = 0; c < COLS; c++) {
      const i = r * COLS + c;
      cell[i] *= decay;
      const v = cell[i];
      g.globalAlpha = 1;
      g.fillStyle = colors.row;
      g.fillRect(c * (cw + gap), r * (ch + gap), cw, ch);
      if (v > 0.03) {
        g.globalAlpha = Math.min(1, v);
        g.fillStyle = (st.thinking ? v > 0.35 : v > 0.55) ? colors.amber : v > 0.32 ? colors.t1 : colors.t2;
        g.fillRect(c * (cw + gap), r * (ch + gap), cw, ch);
      }
    }
    g.globalAlpha = 1;
  }

  // ---------- 桑基：听、看、记 → 想 → 说、存；想事时带子变宽、亮起来、有光点顺着流 ----------
  const L = [0.42, 0.22, 0.36], R = [0.6, 0.4]; // 左右两边各段的份量（只是画法，不是数据）
  let heat = 0, phase = 0;
  function drawFlow(now, dt) {
    const target = st.asleep ? 0 : st.thinking ? 1 : st.talking || st.voice ? 0.45 : 0.08;
    heat += (target - heat) * Math.min(1, dt * 3);
    if (!reduce.matches) phase = (phase + dt * (0.25 + heat * 0.9)) % 1;
    const { g, w, h, dpr } = fit(flow);
    g.clearRect(0, 0, w, h);
    const nodeW = 3 * dpr, gap = 2 * dpr;
    // 两边的节点一段段排开，中间“想”收成一根短柱子：带子先汇进去再分出来
    const column = (parts, x, span) => {
      const sum = parts.reduce((p, q) => p + q, 0);
      const free = span - gap * (parts.length - 1);
      let y = (h - span) / 2;
      return parts.map((p) => { const n = { x, y, h: p / sum * free }; y += n.h + gap; return n; });
    };
    const left = column(L, 0, h * 0.94), right = column(R, w - nodeW, h * 0.94);
    const midH = h * (0.42 + heat * 0.12), midX = w / 2 - nodeW / 2;
    const mid = { x: midX, y: (h - midH) / 2, h: midH };
    const ease = (t) => t * t * (3 - 2 * t);
    const ribbon = (x0, a0, a1, x1, b0, b1, alpha, col) => {
      const cx = (x0 + x1) / 2;
      g.beginPath();
      g.moveTo(x0, a0); g.bezierCurveTo(cx, a0, cx, b0, x1, b0);
      g.lineTo(x1, b1); g.bezierCurveTo(cx, b1, cx, a1, x0, a1);
      g.closePath();
      g.globalAlpha = alpha; g.fillStyle = col; g.fill();
      g.globalAlpha = 1; g.strokeStyle = colors.chip; g.lineWidth = dpr; g.stroke(); // 带子之间留一道缝
    };
    const col = heat > 0.5 ? colors.amber : colors.t2;
    const alpha = 0.14 + heat * 0.32;
    // 左 → 中：每条带子在中柱上占的份量和左边一样
    const lsum = L.reduce((p, q) => p + q, 0), rsum = R.reduce((p, q) => p + q, 0);
    const inL = []; let y = mid.y;
    left.forEach((n, i) => { const hh = L[i] / lsum * mid.h; inL.push([y, y + hh]); ribbon(nodeW, n.y, n.y + n.h, midX, y, y + hh, alpha, col); y += hh; });
    const outR = []; y = mid.y;
    right.forEach((n, j) => { const hh = R[j] / rsum * mid.h; outR.push([y, y + hh]); ribbon(midX + nodeW, y, y + hh, w - nodeW, n.y, n.y + n.h, alpha, col); y += hh; });
    // 顺着流的光点：想事时多、快、亮
    if (heat > 0.12) {
      const dots = Math.round(2 + heat * 10);
      g.fillStyle = heat > 0.5 ? colors.amber : colors.t1;
      for (let k = 0; k < dots; k++) {
        const t = (phase + k / dots) % 1;
        const i = k % 3, j = (k >> 1) % 2;
        const yl = left[i].y + left[i].h / 2, ym1 = (inL[i][0] + inL[i][1]) / 2;
        const ym2 = (outR[j][0] + outR[j][1]) / 2, yr = right[j].y + right[j].h / 2;
        const py = t < 0.5 ? yl + (ym1 - yl) * ease(t * 2) : ym2 + (yr - ym2) * ease(t * 2 - 1);
        g.globalAlpha = (0.35 + heat * 0.65) * Math.sin(t * Math.PI) ** 0.5;
        g.fillRect(t * w - dpr, py - dpr, 2 * dpr, 2 * dpr);
      }
    }
    // 节点
    g.globalAlpha = 1;
    g.fillStyle = heat > 0.5 ? colors.amber : colors.t3;
    [...left, mid, ...right].forEach((n) => g.fillRect(n.x, n.y, nodeW, n.h));
  }

  let last = 0;
  function tick(now) {
    requestAnimationFrame(tick);
    if (document.hidden || now - last < 33) return; // 30 帧
    const dt = Math.min(0.2, (now - last) / 1000 || 0.033);
    last = now;
    if (!colors || now - colorsAt > 1500) { readColors(); colorsAt = now; }
    if (visible(wave)) drawWave(now, dt);
    if (visible(line)) drawLine(now, dt);
    if (visible(grid)) drawGrid(now, dt);
    if (visible(flow)) drawFlow(now, dt);
  }
  requestAnimationFrame(tick);

  return {
    setVoice(v) { st.voice = !!v; },
    setTalking(v) { st.talking = !!v; },
    setThinking(v) { st.thinking = !!v; },
    setAsleep(v) { st.asleep = !!v; },
    /** 有 n 个神经元刚亮起：方块跟着闪几格，折线跳一下 */
    pulse(n) { pending += Math.min(12, n); burst = Math.min(0.25, burst + n * 0.02); },
  };
}
