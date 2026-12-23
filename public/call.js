// 通话：像打电话一样和它说话。你说完停一下就发出去，它把回复念完再接着听。
// 听写：服务器装了听写（SenseVoice）就交给服务器，一句一句认（listen.js）；没有时用浏览器自带的语音识别
// （Chrome、Edge 会把声音交给浏览器厂商的服务器转成字）。
// 它说话时不听，免得把自己的声音当成你说的；想插话就按“打断”。
import { createListener, holdMic, hearUp } from './listen.js';

const QUIET_MS = 1300; // 停顿这么久算说完了（浏览器识别）
const SERVER_QUIET_MS = 600; // 服务器听写：一句认出来以后再等这么久没开口，就发出去
const LABEL = { listening: '在听', thinking: '在想', speaking: '在说', paused: '麦克风已关' };

export function setupCall({ button, overlay, send, interrupt, note = () => {}, onOpen = () => {}, onClose = () => {}, onPhase = () => {}, server = () => false }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!button || !overlay) return null;
  const canServer = () => server() && hearUp() && !!(navigator.mediaDevices && window.AudioContext);
  // 按钮在不在只看服务器装没装听写；暂时停了的那几分钟按钮照样在，按下去再说
  const refresh = () => { button.hidden = !(SR || (server() && !!(navigator.mediaDevices && window.AudioContext))); };
  refresh();
  const q = (s) => overlay.querySelector(s);
  const stateEl = q('.call-state');
  const timeEl = q('.call-time');
  const micBtn = q('.call-mic');
  const cutBtn = q('.call-cut');
  let on = false;
  let phase = 'idle';
  let rec = null;
  let carry = ''; // 识别会自己断开重连：之前已经听到的字
  let heard = ''; // 当前听到的整句（通话模式不显示字幕，仅内部暂存待发送）
  let quiet = null;
  let micOff = false;
  let started = 0;
  let tick = null;
  let callId = 0;
  let micRequest = null;
  let micHeld = null; // 通话期间一直拿着麦克风（放开的函数）：每句重新拿的话手机上麦克风图标会闪

  function set(p) {
    phase = p;
    overlay.dataset.phase = p;
    stateEl.textContent = LABEL[p] || '';
    cutBtn.hidden = p !== 'speaking';
    onPhase(p);
  }
  function stopRec() {
    clearTimeout(quiet);
    if (!rec) return;
    const r = rec;
    rec = null;
    r.onend = null;
    r.onresult = null;
    r.onerror = null;
    try { r.abort(); } catch { /* 已经停了 */ }
  }
  function releaseMic() {
    micRequest = null;
    if (micHeld) { micHeld(); micHeld = null; }
  }
  function listen(fresh = true) {
    if (!on) return;
    if (micOff) { stopRec(); set('paused'); return; }
    set('listening');
    if (fresh) { carry = ''; heard = ''; }
    if (rec) return;
    if (canServer()) { listenServer(); return; }
    releaseMic();
    if (!SR) { note('服务器听写暂时停了，过几分钟再试'); hangUp(); return; }
    const r = new SR();
    rec = r;
    r.lang = document.documentElement.lang || 'zh-CN';
    r.interimResults = true;
    r.continuous = true;
    r.onresult = (e) => {
      if (phase !== 'listening') return;
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      heard = carry + text;
      clearTimeout(quiet);
      quiet = setTimeout(finish, QUIET_MS);
    };
    r.onerror = (e) => {
      const why = {
        'not-allowed': '没有麦克风权限：在浏览器地址栏左边允许这个网站用麦克风',
        'service-not-allowed': '这个浏览器不让用语音识别',
        'audio-capture': '找不到麦克风',
        network: '语音识别连不上（浏览器的识别服务要联网）',
      }[e.error];
      if (why) { note(why); hangUp(); }
    };
    // 浏览器过一会儿没声音就自己停：还在听就接着开
    r.onend = () => {
      if (rec !== r) return;
      rec = null;
      carry = heard;
      const current = callId;
      if (on && phase === 'listening') setTimeout(() => {
        if (callId === current && phase === 'listening') listen(false);
      }, 150);
    };
    try { r.start(); } catch { rec = null; }
  }
  // 服务器听写：每认出一句接在后面；认出来以后 SERVER_QUIET_MS 内没再开口就发出去
  function listenServer() {
    if (!micHeld && !micRequest) {
      const request = holdMic();
      micRequest = request;
      request.then((release) => {
        if (micRequest === request) { micRequest = null; micHeld = release; }
        else release();
      }, () => { if (micRequest === request) micRequest = null; });
    }
    const l = createListener({
      endMs: 700,
      gate: () => on && phase === 'listening',
      onStart: () => { clearTimeout(quiet); },
      onEnd: () => clearTimeout(quiet),
      onText: (text) => {
        if (rec !== l || phase !== 'listening') return;
        if (text) carry += text;
        heard = carry;
        clearTimeout(quiet);
        if (carry && !l.talking) quiet = setTimeout(finish, SERVER_QUIET_MS);
      },
      onError: (code, msg) => {
        if (rec !== l) return;
        if (code === 'network') { note(`听写出错：${msg || '服务器没回'}`); return; }
        if (code === 'down') {
          // 服务器听写停了：有浏览器自带的识别就换过去接着听，没有就挂断
          stopRec();
          if (SR) { note('服务器听写暂时停了，先用浏览器自带的识别'); if (phase === 'listening') listen(false); }
          else { note(`听写停了：${msg || '服务器没回'}`); hangUp(); }
          return;
        }
        note(code === 'audio-capture' ? '找不到麦克风' : '没有麦克风权限：在浏览器地址栏左边允许这个网站用麦克风');
        hangUp();
      },
    });
    rec = l;
    l.start().then((ok) => { if (!ok && rec === l) rec = null; });
  }
  async function finish() {
    const words = heard.trim();
    if (!on || phase !== 'listening' || !words) return;
    const current = callId;
    stopRec();
    set('thinking');
    try {
      await send(words);
    } catch (err) {
      if (current === callId) note(err.message);
    }
    if (current === callId && on && (phase === 'thinking' || phase === 'speaking')) listen();
  }
  function clock() {
    const s = Math.floor((Date.now() - started) / 1000);
    timeEl.textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  }
  function open() {
    if (on) return;
    on = true;
    callId++;
    micOff = false;
    micBtn.setAttribute('aria-pressed', 'true');
    overlay.hidden = false;
    started = Date.now();
    clock();
    tick = setInterval(clock, 1000);
    onOpen();
    listen();
  }
  function hangUp() {
    if (!on) return;
    on = false;
    callId++;
    stopRec();
    releaseMic();
    interrupt();
    clearInterval(tick);
    overlay.hidden = true;
    set('idle');
    onClose();
  }
  button.addEventListener('click', open);
  q('.call-end').addEventListener('click', hangUp);
  cutBtn.addEventListener('click', () => { interrupt(); listen(); });
  micBtn.addEventListener('click', () => {
    micOff = !micOff;
    micBtn.setAttribute('aria-pressed', String(!micOff));
    if (micOff) {
      stopRec();
      releaseMic();
      if (phase === 'listening') set('paused');
    } else if (phase === 'paused') listen();
  });
  overlay.addEventListener('keydown', (e) => { if (e.key === 'Escape') hangUp(); });

  return {
    refresh,
    get on() { return on; },
    /** 它开始念一句：这时候不听（通话模式不显示字幕）。 */
    speaking() {
      if (!on) return;
      if (phase !== 'paused') set('speaking');
    },
    hangUp,
  };
}
