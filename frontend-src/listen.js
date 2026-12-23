// 服务器听写：页面录音，自己按音量判断“一句话说完了”，把这一句（16kHz 单声道 16 位 PCM）交给服务器转成字。
// 服务器用 SenseVoice 在本机跑（中文、粤语、英文、日文、韩文，带标点），声音不交给浏览器厂商。
// 页面这边只粗判有没有人在说话；只有噪声的那几段服务器的 VAD 会认出来，回空字，这边就当没听到。
export const RATE = 16000;
const FRAME_MS = 20;

/**
 * 断句：一帧一帧喂音量（RMS），告诉你一句话什么时候开始、什么时候说完。
 * 底噪随环境慢慢跟着走；比底噪响三倍多、连着 60 毫秒算开口；之后安静 endMs 算说完；一句最长 maxMs。
 */
export class Endpointer {
  constructor({ endMs = 800, maxMs = 25000, startMs = 60, minLevel = 0.01 } = {}) {
    Object.assign(this, { endMs, maxMs, startMs, minLevel });
    this.floor = 0;
    this.talking = false;
    this.loud = 0;
    this.quiet = 0;
    this.length = 0;
  }
  get threshold() { return Math.max(this.minLevel, this.floor * 3.2); }
  /** 返回 'start'、'end' 或 null */
  feed(rms, ms = FRAME_MS) {
    if (!this.talking) {
      this.floor = this.floor ? (rms < this.floor ? rms : this.floor * 0.98 + rms * 0.02) : Math.max(rms, 0.002);
      if (rms > this.threshold) {
        this.loud += ms;
        if (this.loud >= this.startMs) { this.talking = true; this.quiet = 0; this.length = this.loud; return 'start'; }
      } else this.loud = 0;
      return null;
    }
    this.length += ms;
    this.quiet = rms < this.threshold * 0.7 ? this.quiet + ms : 0;
    if (this.quiet >= this.endMs || this.length >= this.maxMs) { this.talking = false; this.loud = 0; return 'end'; }
    return null;
  }
}

/** 浮点采样 → 16 位 PCM 的 base64 */
export function pcmBase64(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) view.setInt16(i * 2, Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), true);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * 任意采样率 → 16kHz（线性插值；人声够用）。麦克风的样本是一小块一小块来的（128 个一块），
 * 要接着上一块算：记着上一块最后一个样本和下一个输出点落在哪，块和块之间不丢样本、不跳。
 */
export class Resampler {
  constructor(from) { this.ratio = from / RATE; this.t = 0; this.last = 0; }
  push(input) {
    const n = input.length;
    if (!n) return new Float32Array(0);
    if (this.ratio === 1) return Float32Array.from(input);
    const out = [];
    // t 是下一个输出点在这一块里的位置；-1 到 0 之间用上一块最后一个样本和这一块第一个插
    while (this.t <= n - 1) {
      const j = Math.floor(this.t), f = this.t - j;
      const a = j < 0 ? this.last : input[j];
      const b = f ? input[j + 1] : a;
      out.push(a * (1 - f) + b * f);
      this.t += this.ratio;
    }
    this.t -= n;
    this.last = input[n - 1];
    return Float32Array.from(out);
  }
}
/** 一整段一次降到 16kHz */
export const resample = (input, from) => new Resampler(from).push(input);

// 采音：一个 AudioWorklet 把麦克风的样本一块块送回来
const WORKLET = `registerProcessor('gm-tap', class extends AudioWorkletProcessor {
  process(inputs) { const ch = inputs[0] && inputs[0][0]; if (ch) this.port.postMessage(ch.slice(0)); return true; }
});`;

// ---------- 麦克风：整页共用一个，有人用就开着，都不用了才关 ----------
// 每说一句都重新拿麦克风的话，手机上麦克风图标一闪一闪，iOS 不在点按里开的 AudioContext 还会一直挂起。
// 通话开着时 holdMic() 一直拿着；每个听写只是在上面接一根线。
let mic = null; // { refs, ready, subs, close, resume }
async function openMic(state) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  if (!state.refs) { for (const t of stream.getTracks()) t.stop(); throw Object.assign(new Error('已经不用了'), { name: 'AbortError' }); }
  const ctx = new AudioContext();
  const src = ctx.createMediaStreamSource(stream);
  const rs = new Resampler(ctx.sampleRate);
  const feed = (samples) => { const out = rs.push(samples); for (const fn of state.subs) fn(out); };
  let node;
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    node = new AudioWorkletNode(ctx, 'gm-tap');
    node.port.onmessage = (e) => feed(e.data);
  } catch {
    // 老浏览器没有 AudioWorklet：退回 ScriptProcessor
    node = ctx.createScriptProcessor(4096, 1, 1);
    node.onaudioprocess = (e) => feed(e.inputBuffer.getChannelData(0));
  } finally { URL.revokeObjectURL(url); }
  src.connect(node);
  const sink = ctx.createGain(); sink.gain.value = 0; // 接到输出才会跑，但不放出声音
  node.connect(sink).connect(ctx.destination);
  if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
  state.close = () => {
    try { src.disconnect(); node.disconnect(); } catch { /* 已经断了 */ }
    if (node.port) node.port.onmessage = null;
    ctx.close().catch(() => {});
    for (const t of stream.getTracks()) t.stop();
  };
  state.resume = () => { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); };
}
/** 拿住麦克风（整页共用的那个）；返回放开它的函数。拿不到时抛出浏览器的错误（NotAllowedError、NotFoundError…）。 */
export async function holdMic() {
  if (!mic) {
    const fresh = { refs: 0, subs: new Set(), close: null, resume: null };
    fresh.ready = openMic(fresh);
    fresh.ready.catch(() => { if (mic === fresh) mic = null; });
    mic = fresh;
  }
  const state = mic;
  state.refs++;
  let held = true;
  const release = () => {
    if (!held) return;
    held = false;
    state.refs--;
    if (state.refs) return;
    if (mic === state) mic = null;
    state.ready.then(() => state.close && state.close(), () => {});
  };
  try { await state.ready; } catch (err) { release(); throw err; }
  if (state.resume) state.resume();
  return release;
}
/** 接收共用麦克风的 16kHz 样本；返回断开的函数。要先 holdMic()。 */
function tapMic(fn) {
  const state = mic;
  if (!state) return () => {};
  state.subs.add(fn);
  return () => state.subs.delete(fn);
}

// ---------- 服务器听写停了（比如听写服务挂了正在重启）：先别再交，过一会儿再试 ----------
const DOWN_MS = 5 * 60e3;
let downUntil = 0;
/** 服务器听写现在能不能用（回过 503 之后五分钟里当它不能用，页面退回浏览器自带的识别） */
export const hearUp = (now = Date.now()) => now >= downUntil;
export const markHearDown = (now = Date.now()) => { downUntil = now + DOWN_MS; };

/**
 * 听你说话。每说完一句交给服务器，回来就 onText(text)（只有噪声、没听出字时 text 是空的）；onStart 在你开口时、onEnd 在一句说完交出去时调用。
 * gate()：说完的这一句要不要交（比如它正在说话，录到的多半是它自己的声音，就不交）。
 * 出错 onError(code)：'not-allowed' 没权限、'audio-capture' 没麦克风、'network' 服务器听写出错、
 * 'down' 服务器听写停了（回了 503；之后五分钟 hearUp() 是 false）。
 * stop()：正在说的那一句也交出去，然后停；abort()：直接停，不交。
 */
export function createListener({ endMs = 800, maxMs = 25000, gate = () => true, onStart = () => {}, onEnd = () => {}, onText = () => {}, onError = () => {}, onIdle = () => {} } = {}) {
  let release = null, untap = null;
  let stopped = false;
  let aborted = false;
  let pending = 0; // 交出去还没回来的句子
  const controller = new AbortController();
  const ep = new Endpointer({ endMs, maxMs });
  const PRE = Math.round(RATE * 0.4); // 开口前留 0.4 秒（断句判得晚一点也不丢字）
  let pre = new Float32Array(0);
  let speech = [];
  let frame = new Float32Array(0);
  const frameLen = Math.round(RATE * FRAME_MS / 1000);

  async function send(chunks) {
    const total = chunks.reduce((n, c) => n + c.length, 0);
    if (total < RATE * 0.25) return;
    const all = new Float32Array(total);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    pending++;
    try {
      const res = await fetch('/api/hear', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pcm: pcmBase64(all) }), signal: controller.signal });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (res.status === 503) markHearDown();
        throw Object.assign(new Error(data.error || `听写出错 ${res.status}`), { status: res.status });
      }
      if (!aborted) onText(String(data.text || '').trim());
    } catch (err) {
      if (!aborted) onError(err.status === 503 ? 'down' : 'network', err.message);
    } finally {
      pending--;
      if (stopped && !pending) onIdle();
    }
  }
  function flush() {
    if (!speech.length) return;
    const chunks = speech;
    speech = [];
    if (!gate()) return;
    onEnd();
    send(chunks);
  }
  function take(samples) {
    if (stopped) return;
    let buf = new Float32Array(frame.length + samples.length);
    buf.set(frame); buf.set(samples, frame.length);
    let i = 0;
    for (; i + frameLen <= buf.length; i += frameLen) {
      const f = buf.subarray(i, i + frameLen);
      let sum = 0;
      for (let k = 0; k < f.length; k++) sum += f[k] * f[k];
      const ev = ep.feed(Math.sqrt(sum / f.length));
      if (ep.talking || ev === 'end') speech.push(Float32Array.from(f));
      else {
        const next = new Float32Array(Math.min(PRE, pre.length + f.length));
        const keep = next.length - f.length;
        next.set(pre.subarray(pre.length - keep)); next.set(f, keep);
        pre = next;
      }
      if (ev === 'start') { speech.unshift(pre); pre = new Float32Array(0); onStart(); }
      if (ev === 'end') flush();
    }
    frame = buf.slice(i);
  }

  async function start() {
    let r;
    try {
      r = await holdMic();
    } catch (err) {
      if (!stopped) onError(err && err.name === 'NotFoundError' ? 'audio-capture' : 'not-allowed', err && err.message);
      return false;
    }
    if (stopped) { r(); return false; }
    release = r;
    untap = tapMic(take);
    return true;
  }
  function letGo() {
    if (untap) untap();
    if (release) release();
    untap = release = null;
  }
  return {
    start,
    /** 正在说的那一句也交出去，然后停 */
    stop() { if (stopped) return; if (ep.talking) flush(); stopped = true; letGo(); if (!pending) onIdle(); },
    /** 直接停，不交 */
    abort() {
      if (aborted) return;
      aborted = true;
      controller.abort();
      if (stopped) return;
      stopped = true;
      speech = [];
      letGo();
      if (!pending) onIdle();
    },
    get talking() { return ep.talking; },
  };
}
