// 语音输入：按一下“语音”开始听，说的话一边说一边变成字填进输入框；再按一下、或停顿一会儿就停。
// 服务器装了听写（SenseVoice）就交给服务器，说完一句填一句（listen.js）；没有时用浏览器自带的语音识别
// （Chrome / Edge / Safari 有，Firefox 没有；Chrome、Edge 会把声音交给浏览器厂商的服务器转成字）。两样都没有时这个按钮不出现。
import { createListener, hearUp } from './listen.js';

const SERVER_IDLE_MS = 2500; // 服务器听写：说完一句后这么久没再开口就停
const SERVER_FIRST_MS = 8000; // 一直没开口就停

export function setupMic({ button, input, fit = () => {}, note = () => {}, server = () => false }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!button) return null;
  const canServer = () => server() && hearUp() && !!(navigator.mediaDevices && window.AudioContext);
  // 按钮在不在只看服务器装没装听写；暂时停了的那几分钟按钮照样在，按下去再说
  const refresh = () => { button.hidden = !(SR || (server() && !!(navigator.mediaDevices && window.AudioContext))); };
  refresh();
  let rec = null;
  let base = ''; // 开始说之前输入框里已有的字
  let finalText = '';
  const label = button.querySelector('b');

  function show(listening) {
    button.classList.toggle('on', listening);
    button.setAttribute('aria-pressed', listening ? 'true' : 'false');
    if (label) label.textContent = listening ? '在听…' : '语音';
    document.getElementById('inputBox')?.classList.toggle('listening', listening);
  }
  function stop() { if (rec) try { rec.stop(); } catch { /* 已经停了 */ } }
  function cancel() {
    if (!rec) return;
    const r = rec;
    rec = null;
    r.onend = r.onresult = r.onerror = null;
    try { r.abort(); } catch { /* 已经停了 */ }
    show(false);
  }
  function startServer() {
    base = input.value;
    finalText = '';
    let idle = null;
    const later = (ms) => { clearTimeout(idle); idle = setTimeout(stop, ms); };
    const l = createListener({
      endMs: 900,
      onStart: () => clearTimeout(idle),
      onEnd: () => clearTimeout(idle),
      onText: (text) => {
        if (rec !== l) return;
        if (text) { finalText += text; input.value = base + finalText; fit(); }
        if (rec === l && !l.talking) later(SERVER_IDLE_MS);
      },
      onError: (code, msg) => {
        if (code === 'down') { note(SR ? '服务器听写暂时停了，再按一下“语音”用浏览器自带的识别' : `听写停了：${msg || '服务器没回'}`); stop(); return; }
        note(code === 'network' ? `听写出错：${msg || '服务器没回'}` : code === 'audio-capture' ? '找不到麦克风' : '没有麦克风权限：在浏览器地址栏左边允许这个网站用麦克风');
        if (code === 'network' && !l.talking) later(SERVER_IDLE_MS);
      },
      onIdle: () => {
        clearTimeout(idle);
        if (rec !== l) return;
        rec = null;
        show(false);
        input.focus();
      },
    });
    rec = l;
    show(true);
    later(SERVER_FIRST_MS);
    l.start().then((ok) => {
      if (ok) return;
      clearTimeout(idle);
      if (rec !== l) return;
      rec = null;
      show(false);
    });
  }
  function start() {
    if (canServer()) { startServer(); return; }
    if (!SR) { note('服务器听写暂时停了，过几分钟再试'); return; }
    rec = new SR();
    rec.lang = document.documentElement.lang || 'zh-CN';
    rec.interimResults = true;
    rec.continuous = true;
    base = input.value && !/\s$/.test(input.value) ? `${input.value}` : input.value;
    finalText = '';
    rec.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) finalText += r[0].transcript;
        else interim += r[0].transcript;
      }
      input.value = base + finalText + interim;
      fit();
    };
    rec.onerror = (e) => {
      const why = {
        'not-allowed': '没有麦克风权限：在浏览器地址栏左边允许这个网站用麦克风',
        'service-not-allowed': '这个浏览器不让用语音识别',
        'audio-capture': '找不到麦克风',
        network: '语音识别连不上（浏览器的识别服务要联网）',
      }[e.error];
      if (why) note(why);
    };
    rec.onend = () => { rec = null; show(false); input.focus(); };
    try { rec.start(); show(true); } catch { rec = null; show(false); }
  }
  button.addEventListener('click', () => (rec ? stop() : start()));
  // 发出去的时候放弃还没回来的听写，避免把旧句子填回已经清空的输入框。
  input.form?.addEventListener('submit', cancel);
  return { refresh, cancel };
}
