// 界面音效：用 Web Audio 现合成的几声短音，不下载任何声音文件。很轻，可以在设置里关掉（记在这台浏览器里）。
// 只在真发生了事情时响：换页、你发出消息、它的一条消息到了、出错、它睡着 / 醒来、点开一个神经元。
let ctx = null;
const VOLUME = 2.5; // 总音量：每声的音量都乘它
let on = true;
try { on = localStorage.getItem('sfx') !== 'off'; } catch { /* 读不了就默认开 */ }

// 浏览器要求先有一次点击 / 按键才能出声
function ensure() {
  if (ctx) return ctx;
  try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { ctx = null; }
  return ctx;
}
addEventListener('pointerdown', () => { const c = ensure(); if (c && c.state === 'suspended') c.resume().catch(() => {}); }, { capture: true });
addEventListener('keydown', () => { const c = ensure(); if (c && c.state === 'suspended') c.resume().catch(() => {}); }, { capture: true });

/** 一个短音：频率从 f0 滑到 f1，type 是波形，dur 秒，gain 是音量（0~1，都很小） */
function tone(c, at, { f0, f1 = f0, type = 'sine', dur = 0.08, gain = 0.05 }) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(f0, at);
  if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(f1, at + dur);
  g.gain.setValueAtTime(0.0001, at);
  g.gain.exponentialRampToValueAtTime(Math.min(0.3, gain * VOLUME), at + 0.008);
  g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
  o.connect(g).connect(c.destination);
  o.start(at);
  o.stop(at + dur + 0.02);
}

const SOUNDS = {
  // 换页：一声很短的咔嗒
  page: [{ f0: 1800, f1: 1200, type: 'square', dur: 0.03, gain: 0.018 }],
  // 你发出消息：往上的两下
  send: [{ f0: 660, dur: 0.05, gain: 0.04 }, { f0: 990, dur: 0.07, gain: 0.04, delay: 0.055 }],
  // 它的一条消息到了：柔和的两声
  msg: [{ f0: 880, dur: 0.12, gain: 0.035, type: 'triangle' }, { f0: 1318, dur: 0.16, gain: 0.03, type: 'triangle', delay: 0.07 }],
  // 出错：低的两下
  error: [{ f0: 180, f1: 150, type: 'sawtooth', dur: 0.09, gain: 0.03 }, { f0: 180, f1: 140, type: 'sawtooth', dur: 0.12, gain: 0.03, delay: 0.12 }],
  // 醒来：往上的三个音；睡着：往下的三个音
  wake: [{ f0: 523, dur: 0.12, gain: 0.03 }, { f0: 659, dur: 0.12, gain: 0.03, delay: 0.1 }, { f0: 784, dur: 0.2, gain: 0.03, delay: 0.2 }],
  sleep: [{ f0: 784, dur: 0.14, gain: 0.025 }, { f0: 659, dur: 0.14, gain: 0.025, delay: 0.13 }, { f0: 523, dur: 0.3, gain: 0.025, delay: 0.26 }],
  // 点开一个神经元：轻轻一下
  pick: [{ f0: 1400, f1: 1700, dur: 0.05, gain: 0.025, type: 'triangle' }],
};

let lastAt = 0;
export function sfx(name) {
  if (!on || document.hidden) return;
  const list = SOUNDS[name];
  const c = ctx;
  if (!list || !c || c.state !== 'running') return; // 还没点过页面就不响
  const now = c.currentTime;
  if (name === 'msg' && now - lastAt < 0.25) return; // 几条一起到时只响一次
  if (name === 'msg') lastAt = now;
  for (const s of list) tone(c, now + (s.delay || 0), s);
}
export const sfxOn = () => on;
export function setSfx(v) {
  on = !!v;
  try { localStorage.setItem('sfx', on ? 'on' : 'off'); } catch { /* 只管这一次 */ }
  if (on) { ensure(); sfx('page'); }
}
