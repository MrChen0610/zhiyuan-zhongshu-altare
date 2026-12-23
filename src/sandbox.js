// 跑代码：它写一段 JavaScript，在一个用完就退出的沙盒进程里跑，拿回打印出来的东西和存的文件。
// 沙盒：干净的环境变量；Node 权限模型（只能读沙盒自己那一个文件，不能写文件、开子进程、开线程、加载原生模块）；
// 联网在沙盒进程里整个关掉（sandbox-netlock.js：TCP、UDP、DNS、fetch 都报错，碰不到本机数据库和内网；Node 25 起权限模型本身也不让联网），
// Node 内部模块的口子拿掉；Linux 上能用用户命名空间就再套一层没有网卡的网络（服务里开了 RestrictNamespaces 时用不了）；限内存、限时间、限输出。
'use strict';

const path = require('path');
const { spawn, spawnSync } = require('child_process');

const WORKER = path.join(__dirname, 'sandbox-worker.js');
const NETLOCK = path.join(__dirname, 'sandbox-netlock.js');
const LIMITS = { timeoutMs: 15000, heapMb: 192, outBytes: 6 * 1024 * 1024, codeChars: 40000, inputChars: 2000000 };
const PERMISSION_FLAG = process.allowedNodeEnvironmentFlags.has('--permission') ? '--permission'
  : process.allowedNodeEnvironmentFlags.has('--experimental-permission') ? '--experimental-permission' : null;

// 沙盒子进程用的干净环境：不带外面的密钥与会话变量。
// 但知远中枢桌面版的内核跑在 Electron 自带的 Node 里，process.execPath 是 Electron 程序：
// 子进程必须带上 ELECTRON_RUN_AS_NODE=1 才会当 Node 跑，否则会以图形程序启动、
// 报 disk_cache 错误并一直不退出，run_code 就会超时失败。
function childEnv(platform = process.platform, env = process.env, electron = !!(process.versions && process.versions.electron)) {
  const out = platform === 'win32' ? { SystemRoot: env.SystemRoot || 'C:\\Windows' } : {};
  if (electron || env.ELECTRON_RUN_AS_NODE === '1') out.ELECTRON_RUN_AS_NODE = '1';
  return out;
}

// Linux：能不能套一层没有网卡的网络（unshare -rn，不需要 root）。试一次记住
let noNet;
function netless() {
  if (noNet !== undefined) return noNet;
  noNet = false;
  if (process.platform === 'linux') {
    try { noNet = spawnSync('unshare', ['-rn', 'true'], { timeout: 3000 }).status === 0; } catch { noNet = false; }
  }
  return noNet;
}

/** 跑一段代码。inputs：{名字: 文字}，代码里用 files[名字] 拿。返回 {output, result?, files:[{name,text}]}，出错就抛 */
function runCode(code, { inputs = {}, timeoutMs = LIMITS.timeoutMs, signal } = {}) {
  const src = String(code || '');
  if (!src.trim()) return Promise.reject(new Error('代码是空的'));
  if (src.length > LIMITS.codeChars) return Promise.reject(new Error(`代码太长了（最多 ${LIMITS.codeChars} 字）`));
  const inputSize = Object.values(inputs).reduce((n, t) => n + String(t).length, 0);
  if (inputSize > LIMITS.inputChars) return Promise.reject(new Error('交给代码的文件太大了'));
  if (!PERMISSION_FLAG) return Promise.reject(new Error('这台机器的 Node 太旧，没有权限模型，不能安全地跑代码'));
  const node = [`--max-old-space-size=${LIMITS.heapMb}`, '--disallow-code-generation-from-strings', PERMISSION_FLAG, `--allow-fs-read=${WORKER}`, `--allow-fs-read=${NETLOCK}`, WORKER];
  const [cmd, args] = netless() ? ['unshare', ['-rn', process.execPath, ...node]] : [process.execPath, node];
  const env = childEnv();
  const limit = Math.max(1000, Math.min(LIMITS.timeoutMs, Number(timeoutMs) || LIMITS.timeoutMs));
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { env, stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    const out = [];
    let size = 0;
    let err = '';
    let done = false;
    const finish = (fn, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(value);
    };
    const onAbort = () => { child.kill('SIGKILL'); finish(reject, Object.assign(new Error('停下了'), { name: 'AbortError' })); };
    if (signal) { if (signal.aborted) { onAbort(); return; } signal.addEventListener('abort', onAbort); }
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(reject, new Error(`代码跑了 ${Math.round(limit / 1000) + 2} 秒还没完，停掉了（死循环？或者算得太多）`)); }, limit + 2000);
    child.stdout.on('data', (c) => {
      size += c.length;
      if (size > LIMITS.outBytes) { child.kill('SIGKILL'); finish(reject, new Error('代码输出的东西太多了')); return; }
      out.push(c);
    });
    child.stderr.on('data', (c) => { if (err.length < 2000) err += c; });
    child.on('error', (e) => finish(reject, e));
    child.on('close', (code2, sig) => {
      let r = null;
      try { r = JSON.parse(Buffer.concat(out).toString('utf8').trim().split('\n').pop()); } catch { /* 下面按失败处理 */ }
      if (r && r.ok) { delete r.ok; finish(resolve, r); return; }
      if (r && r.error) {
        const msg = /Script execution timed out/.test(r.error) ? `代码跑了 ${Math.round(limit / 1000)} 秒还没完，停掉了（死循环？或者算得太多）`
          : /Code generation from strings/.test(r.error) ? '沙盒里不能用 eval、new Function 这类从字符串生成代码的写法' : r.error;
        finish(reject, Object.assign(new Error(msg), { line: r.line }));
        return;
      }
      if (/heap out of memory|Allocation failed/i.test(err)) { finish(reject, new Error(`代码用的内存太多了（最多 ${LIMITS.heapMb}MB）`)); return; }
      const why = err.trim().split('\n').filter((l) => l.trim() && !l.startsWith('Node.js v')).slice(-3).join(' ').slice(0, 300);
      finish(reject, new Error(`代码没跑完（进程退出 ${code2 ?? sig}）${why ? `：${why}` : ''}`));
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ code: src, inputs, timeoutMs: limit }));
  });
}

module.exports = { runCode, LIMITS, childEnv };
