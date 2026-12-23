// 逛网页：在后台开一个全新的无头浏览器（没有用户的登录和 Cookie），能打开网址、滚动、点链接和按钮、在输入框里打字、后退、看一眼。
// 浏览器的所有流量都走 snapshot.js 的守门代理，本机和内网地址一律拦下；不能下载文件，弹出的新窗口和对话框一律关掉。
// 一段时间不用就把浏览器关掉，连同它的临时资料一起删掉。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { startGuard, findBrowser, publicAddress } = require('./snapshot');

const BROWSE = { width: 1280, height: 900, startMs: 15000, loadMs: 15000, settleMs: 800, idleMs: 5 * 60 * 1000, text: 3000, items: 40, typeChars: 500 };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 页面上看得见的部分：标题、这一屏的文字、能点能填的东西（编了号）、滚到哪了。 */
const STATE_JS = `(() => {
  const H = innerHeight, W = innerWidth;
  const vis = (r) => r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < H && r.right > 0 && r.left < W;
  const shown = (el) => { const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  document.querySelectorAll('[data-gm]').forEach((e) => e.removeAttribute('data-gm'));
  const items = [];
  const sel = 'a[href],button,input:not([type=hidden]),textarea,select,summary,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[onclick],[contenteditable=true]';
  for (const el of document.querySelectorAll(sel)) {
    if (items.length >= ${BROWSE.items}) break;
    const r = el.getBoundingClientRect();
    if (!vis(r) || !shown(el)) continue;
    const tag = el.tagName.toLowerCase();
    let kind = tag === 'a' ? '链接' : tag === 'select' ? '下拉框' : (tag === 'textarea' || el.isContentEditable || (tag === 'input' && !['button', 'submit', 'reset', 'image', 'checkbox', 'radio'].includes(el.type))) ? '输入框' : '按钮';
    if (tag === 'input' && ['checkbox', 'radio'].includes(el.type)) kind = el.checked ? '勾选框（已勾）' : '勾选框';
    const img = el.querySelector && el.querySelector('img[alt]');
    const label = (kind === '输入框' ? (el.getAttribute('aria-label') || el.placeholder || el.name || '') : (el.innerText || el.value || el.getAttribute('aria-label') || el.title || (img && img.alt) || ''))
      .replace(/\\s+/g, ' ').trim().slice(0, 60);
    if (!label && kind === '链接') continue;
    const n = items.length + 1;
    el.setAttribute('data-gm', String(n));
    const item = { n, kind, text: label };
    if (kind === '输入框' && el.value) item.value = String(el.value).slice(0, 60);
    if (kind === '下拉框') item.value = (el.selectedOptions[0] || {}).text || '';
    items.push(item);
  }
  const parts = [];
  let len = 0;
  const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t && len < ${BROWSE.text}; t = walker.nextNode()) {
    const s = t.textContent.replace(/\\s+/g, ' ').trim();
    const p = t.parentElement;
    if (!s || !p || /^(SCRIPT|STYLE|NOSCRIPT|TEMPLATE)$/.test(p.tagName)) continue;
    if (!vis(p.getBoundingClientRect()) || !shown(p)) continue;
    parts.push(s);
    len += s.length + 1;
  }
  const doc = document.scrollingElement || document.documentElement;
  return { url: location.href, title: document.title, text: parts.join(' ').slice(0, ${BROWSE.text}), items, top: Math.round(scrollY), height: doc.scrollHeight, view: H };
})()`;

function createBrowser({ browser = findBrowser(), lookup } = {}) {
  let live = null; // { proc, ws, guard, dir, sessionId, targetId, pending, next }
  let idle = null;
  let queue = Promise.resolve();

  function close() {
    clearTimeout(idle);
    if (!live) return;
    const { proc, ws, guard, dir } = live;
    live = null;
    try { ws.close(); } catch { /* 已经断了 */ }
    try { proc.kill(); } catch { /* 已经退了 */ }
    try { guard.close(); } catch { /* 已经关了 */ }
    const rm = (left) => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { if (left > 0) setTimeout(() => rm(left - 1), 1000).unref(); } };
    setTimeout(() => rm(5), 500).unref();
  }
  process.on('exit', close);

  function send(method, params = {}, withSession = true) {
    const c = live;
    if (!c) return Promise.reject(new Error('浏览器已经关了'));
    const id = c.next++;
    const msg = { id, method, params, ...(withSession && c.sessionId ? { sessionId: c.sessionId } : {}) };
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { c.pending.delete(id); reject(new Error('浏览器没有响应')); }, BROWSE.loadMs);
      c.pending.set(id, { resolve: (v) => { clearTimeout(timer); resolve(v); }, reject: (e) => { clearTimeout(timer); reject(e); } });
      c.ws.send(JSON.stringify(msg));
    });
  }

  async function start() {
    if (!browser) throw new Error('这台电脑上没找到 Edge 或 Chrome，没法逛网页');
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'growing-memory-browse-'));
    const profile = path.join(dir, 'profile');
    const guard = await startGuard(lookup);
    const proc = spawn(browser, [
      ...(process.env.BROWSER_NO_SANDBOX === '1' ? ['--no-sandbox'] : []), // 容器里没有沙箱可用；隔离靠容器本身
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run', '--no-default-browser-check',
      '--disable-extensions', '--disable-sync', '--disable-background-networking', '--disable-quic',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      `--user-data-dir=${profile}`,
      `--proxy-server=http://127.0.0.1:${guard.address().port}`, '--proxy-bypass-list=<-loopback>',
      `--window-size=${BROWSE.width},${BROWSE.height}`, '--remote-debugging-port=0', 'about:blank',
    ], { windowsHide: true, stdio: 'ignore' });
    const portFile = path.join(profile, 'DevToolsActivePort');
    const until = Date.now() + BROWSE.startMs;
    while (!fs.existsSync(portFile) || fs.readFileSync(portFile, 'utf8').split('\n').length < 2) {
      if (Date.now() > until || proc.exitCode !== null) {
        try { proc.kill(); } catch { /* 没起来 */ }
        guard.close();
        throw new Error('浏览器没能打开');
      }
      await sleep(100);
    }
    const [port, wsPath] = fs.readFileSync(portFile, 'utf8').split('\n').map((s) => s.trim());
    const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = () => reject(new Error('连不上浏览器')); });
    live = { proc, ws, guard, dir, pending: new Map(), next: 1, sessionId: null, targetId: null };
    const c = live;
    ws.onmessage = (ev) => {
      let m;
      try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && c.pending.has(m.id)) {
        const p = c.pending.get(m.id);
        c.pending.delete(m.id);
        if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
        return;
      }
      // 网页弹出来的确认框、提示框一律取消；开出来的新窗口一律关掉
      if (m.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: false }).catch(() => {});
      if (m.method === 'Target.targetCreated' && m.params.targetInfo.type === 'page' && c.targetId && m.params.targetInfo.targetId !== c.targetId) {
        send('Target.closeTarget', { targetId: m.params.targetInfo.targetId }, false).catch(() => {});
      }
    };
    ws.onclose = () => { for (const p of c.pending.values()) p.reject(new Error('浏览器断开了')); if (live === c) close(); };
    proc.on('exit', () => { if (live === c) close(); });
    await send('Browser.setDownloadBehavior', { behavior: 'deny' }, false);
    const { targetInfos } = await send('Target.getTargets', {}, false);
    const page = targetInfos.find((t) => t.type === 'page');
    c.targetId = page ? page.targetId : (await send('Target.createTarget', { url: 'about:blank' }, false)).targetId;
    c.sessionId = (await send('Target.attachToTarget', { targetId: c.targetId, flatten: true }, false)).sessionId;
    await send('Target.setDiscoverTargets', { discover: true }, false);
    await send('Page.enable');
    await send('Page.addScriptToEvaluateOnNewDocument', { source: 'window.open = function (u) { if (u) location.href = u; return null; };' });
  }

  async function evaluate(expression) {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description?.split('\n')[0] || '页面脚本出错');
    return r.result.value;
  }

  async function settle() {
    await sleep(300);
    const until = Date.now() + BROWSE.loadMs;
    while (Date.now() < until) {
      try { if (await evaluate('document.readyState') === 'complete') break; } catch { /* 正在跳转 */ }
      await sleep(250);
    }
    await sleep(BROWSE.settleMs);
  }

  async function state() {
    const s = await evaluate(STATE_JS);
    const proto = s.url.split(':')[0];
    if (proto === 'chrome-error') return { url: s.url, error: '打不开这个网页：可能是本机或内网地址被拦下了，或者网站没响应' };
    if (!['http', 'https', 'about'].includes(proto)) {
      await send('Page.navigate', { url: 'about:blank' });
      throw new Error('只能逛 http 或 https 网页');
    }
    const screens = Math.max(1, Math.ceil(s.height / s.view));
    const at = Math.min(screens, Math.floor((s.top + s.view / 2) / s.view) + 1);
    const bottom = s.top + s.view >= s.height - 2;
    return {
      url: s.url,
      title: s.title,
      position: `第 ${bottom ? screens : at} 屏，共 ${screens} 屏${bottom ? '（到底了）' : ''}`,
      text: s.text,
      items: s.items.map((i) => `[${i.n}] ${i.kind} ${i.text}${i.value ? `（现在是：${i.value}）` : ''}`),
    };
  }

  async function checkUrl(url) {
    let u;
    try { u = new URL(String(url || '').trim()); } catch { throw new Error('网址不对，要写完整的 http 或 https 网址'); }
    if (!['http:', 'https:'].includes(u.protocol)) throw new Error('只能打开 http 或 https 网址');
    await publicAddress(u.hostname, lookup);
    return u;
  }

  const checkN = (n) => {
    const k = Number(n);
    if (!Number.isInteger(k) || k < 1) throw new Error('要写清楚第几个（items 里的编号）');
    return k;
  };

  async function locate(n) {
    const box = await evaluate(`(() => {
      const el = document.querySelector('[data-gm="${n}"]');
      if (!el) return null;
      el.scrollIntoView({ block: 'center', inline: 'center' });
      for (let a = el; a; a = a.parentElement) { a.removeAttribute && (a.removeAttribute('target'), a.removeAttribute('formtarget')); }
      const r = el.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2, tag: el.tagName.toLowerCase() };
    })()`);
    if (!box) throw new Error(`这一屏上没有第 ${n} 个，页面可能变了，先看一眼最新的 items`);
    return box;
  }

  const actions = {
    async open({ url }) {
      const u = await checkUrl(url);
      const r = await send('Page.navigate', { url: u.href });
      if (r.errorText) return { url: u.href, error: `打不开：${r.errorText}` };
      await settle();
    },
    async scroll({ direction = 'down' }) {
      if (direction === 'top' || direction === 'bottom') {
        await evaluate(`scrollTo(0, ${direction === 'top' ? 0 : '(document.scrollingElement || document.documentElement).scrollHeight'})`);
      } else {
        const dy = Math.round(BROWSE.height * 0.8) * (direction === 'up' ? -1 : 1);
        await send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: BROWSE.width / 2, y: BROWSE.height / 2, deltaX: 0, deltaY: dy });
      }
      await sleep(BROWSE.settleMs);
    },
    async click({ n }) {
      const { x, y } = await locate(checkN(n));
      await sleep(150);
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
      await settle();
    },
    async type({ n, text = '', enter = false }) {
      const k = checkN(n);
      const value = String(text).slice(0, BROWSE.typeChars);
      const { tag } = await locate(k);
      if (tag === 'select') {
        const ok = await evaluate(`(() => {
          const el = document.querySelector('[data-gm="${k}"]');
          const want = ${JSON.stringify(value)};
          const o = [...el.options].find((x) => x.text.trim() === want) || [...el.options].find((x) => x.text.includes(want));
          if (!o) return false;
          el.value = o.value;
          el.dispatchEvent(new Event('input', { bubbles: true }));
          el.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        })()`);
        if (!ok) throw new Error(`下拉框里没有「${value}」这一项`);
      } else {
        await evaluate(`(() => {
          const el = document.querySelector('[data-gm="${k}"]');
          el.focus();
          if ('value' in el) { el.value = ''; el.dispatchEvent(new Event('input', { bubbles: true })); }
          else if (el.isContentEditable) el.textContent = '';
        })()`);
        if (value) await send('Input.insertText', { text: value });
      }
      if (enter) {
        const key = { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13 };
        await send('Input.dispatchKeyEvent', { type: 'keyDown', text: '\r', ...key });
        await send('Input.dispatchKeyEvent', { type: 'keyUp', ...key });
      }
      await settle();
    },
    async back() {
      await evaluate('history.back()');
      await settle();
    },
  };

  /** 做一个动作，返回做完之后这一屏的样子。look 额外带一张截图（PNG）。 */
  function act(action, args = {}) {
    const run = async () => {
      if (action === 'close') { close(); return { closed: true }; }
      if (!actions[action] && action !== 'look' && action !== 'view') throw new Error('action 只能是 open、scroll、click、type、back、view、look、close');
      if (!live) {
        if (action !== 'open') throw new Error('还没打开网页，先 open 一个网址');
        await checkUrl(args.url); // 地址不行就不用开浏览器了
        await start();
      }
      clearTimeout(idle);
      idle = setTimeout(close, BROWSE.idleMs);
      idle.unref();
      const failed = actions[action] ? await actions[action](args) : null;
      if (failed && failed.error) return failed;
      const now = await state();
      if (action === 'look') {
        const shot = await send('Page.captureScreenshot', { format: 'png' });
        now.png = Buffer.from(shot.data, 'base64');
      }
      return now;
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  /** 打开一个网址，等页面脚本跑完，拿回整页 HTML。搜索结果页要靠脚本才出来时用（不截图、不点东西） */
  function render(url) {
    const run = async () => {
      if (!live) {
        await checkUrl(url);
        await start();
      }
      clearTimeout(idle);
      idle = setTimeout(close, BROWSE.idleMs);
      idle.unref();
      const failed = await actions.open({ url });
      if (failed && failed.error) throw new Error(failed.error);
      return { url: await evaluate('location.href'), html: String(await evaluate('document.documentElement.outerHTML') || '') };
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  /** 把一页 HTML 印成 PDF（交文件用）。页面是直接塞进去的，不打开任何网址 */
  function pdf(html) {
    const run = async () => {
      if (!live) await start();
      clearTimeout(idle);
      idle = setTimeout(close, BROWSE.idleMs);
      idle.unref();
      await send('Page.navigate', { url: 'about:blank' });
      await settle();
      const { frameTree } = await send('Page.getFrameTree');
      await send('Page.setDocumentContent', { frameId: frameTree.frame.id, html: String(html) });
      await evaluate('document.fonts ? document.fonts.ready.then(() => true) : true');
      // 页脚印页码（“3 / 12”），页眉留空
      const r = await send('Page.printToPDF', {
        printBackground: true, preferCSSPageSize: true, displayHeaderFooter: true,
        headerTemplate: '<span></span>',
        footerTemplate: '<div style="width:100%;text-align:center;font-size:8px;color:#9ca3af;font-family:sans-serif"><span class="pageNumber"></span> / <span class="totalPages"></span></div>',
      });
      await send('Page.navigate', { url: 'about:blank' });
      return Buffer.from(r.data, 'base64');
    };
    const p = queue.then(run, run);
    queue = p.catch(() => {});
    return p;
  }

  return { act, render, pdf, close, isOpen: () => !!live };
}

module.exports = { createBrowser, BROWSE };
