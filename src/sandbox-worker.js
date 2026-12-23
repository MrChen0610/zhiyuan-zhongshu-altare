// 跑代码的沙盒进程：从 stdin 收 {code, inputs}，在一个干净的 vm 里跑，结果写到 stdout（一行 JSON）后退出。
// 外面已经用 Node 权限模型关掉了读写文件、开子进程、开线程、加载原生模块；这里再把联网和摸到 Node 内部的口子拿掉。
'use strict';

const vm = require('vm');
// 先把联网整个关掉（TCP、UDP、DNS、fetch），代码碰不到本机数据库和内网
require('./sandbox-netlock').lockNetwork();

const write = process.stdout.write.bind(process.stdout);
const LIMITS = { out: 20000, files: 6, fileChars: 2000000 };

// 拿掉摸内部模块的口子（就算代码从 vm 里钻出来，也只剩一个什么都碰不到的 process）
try { delete globalThis.navigator; } catch { /* 删不掉就算了 */ }
for (const k of ['getBuiltinModule', 'binding', '_linkedBinding', 'dlopen', 'mainModule', 'kill', 'chdir', 'send', 'debugPort', '_debugProcess', 'openStdin', 'setuid', 'setgid']) {
  try { Object.defineProperty(process, k, { value: undefined, configurable: false, writable: false }); } catch { /* 有的是只读的 */ }
}
try { require.cache = Object.create(null); } catch { /* 无所谓 */ }

/** 读 CSV（双引号转义、逗号或制表符分隔） */
function csv(text, sep) {
  const s = String(text ?? '');
  const d = sep || (s.split('\n', 1)[0].includes('\t') && !s.split('\n', 1)[0].includes(',') ? '\t' : ',');
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') quoted = false; else cell += c;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === d) { row.push(cell); cell = ''; } else if (c === '\n' || c === '\r') {
      if (c === '\r' && s[i + 1] === '\n') i++;
      row.push(cell); rows.push(row); row = []; cell = '';
    } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.map((v) => (/^-?\d+(\.\d+)?$/.test(v.trim()) ? Number(v) : v)));
}
const toCsv = (rows) => rows.map((r) => (Array.isArray(r) ? r : [r]).map((v) => {
  const t = v == null ? '' : String(v);
  return /[",\n\r]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t;
}).join(',')).join('\n');
/** 读进来的表格文件：每张表一段（“# 工作表：名字”开头），拆成 {表名: 行} */
function tables(text) {
  const out = {};
  const parts = String(text ?? '').split(/^# 工作表：(.*)$/m);
  if (parts.length === 1) return { 表1: csv(parts[0].trim()) };
  for (let i = 1; i < parts.length; i += 2) out[parts[i].trim()] = csv(parts[i + 1].trim());
  return out;
}

function show(v) {
  if (typeof v === 'string') return v;
  try { return JSON.stringify(v, (k, x) => (typeof x === 'bigint' ? String(x) : x), 2) ?? String(v); } catch { return String(v); }
}

async function main(job) {
  let out = '';
  const log = (...a) => { if (out.length < LIMITS.out * 2) out += `${a.map(show).join(' ')}\n`; };
  const saved = [];
  let savedChars = 0;
  const save = (name, content) => {
    const n = String(name || '').replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').trim().slice(0, 80);
    if (!/\.(csv|json|txt|md|svg|html)$/i.test(n)) throw new Error('save 的文件名要以 .csv .json .txt .md .svg .html 结尾');
    if (saved.length >= LIMITS.files) throw new Error(`一次最多存 ${LIMITS.files} 个文件`);
    const text = Array.isArray(content) && /\.csv$/i.test(n) ? toCsv(content) : typeof content === 'string' ? content : show(content);
    savedChars += text.length;
    if (savedChars > LIMITS.fileChars) throw new Error('存的文件太大了');
    saved.push({ name: n, text });
    return n;
  };
  const sandbox = {
    console: { log, info: log, warn: log, error: log, table: (x) => log(x) },
    print: log, files: Object.freeze({ ...(job.inputs || {}) }), csv, toCsv, tables, save,
  };
  const context = vm.createContext(sandbox, { codeGeneration: { strings: false, wasm: false } });
  const script = new vm.Script(`(async () => {\n${job.code}\n})()`, { filename: 'code.js', lineOffset: -1 });
  const value = await script.runInContext(context, { timeout: job.timeoutMs || 10000, breakOnSigint: true });
  return { output: out.slice(0, LIMITS.out), ...(out.length > LIMITS.out ? { outputCut: true } : {}), ...(value !== undefined ? { result: show(value).slice(0, LIMITS.out) } : {}), files: saved };
}

const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  let job;
  try { job = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { write(`${JSON.stringify({ ok: false, error: '收到的任务不对' })}\n`); return; }
  main(job)
    .then((r) => write(`${JSON.stringify({ ok: true, ...r })}\n`, () => process.exit(0)))
    .catch((e) => {
      const msg = e && e.message ? String(e.message) : String(e);
      const line = e && e.stack ? (String(e.stack).match(/code\.js:(\d+)/) || [])[1] : null;
      write(`${JSON.stringify({ ok: false, error: `${e && e.name ? `${e.name}: ` : ''}${msg}`.slice(0, 1000), ...(line ? { line: Number(line) } : {}) })}\n`, () => process.exit(0));
    });
});
