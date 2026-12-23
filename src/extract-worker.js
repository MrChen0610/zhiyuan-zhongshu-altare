// 读上传文件的“沙盒”进程：从 stdin 收文件，取出文字，把结果写到 stdout，然后退出。
// 由 files.js 用干净的环境变量启动（没有数据库密钥、没有加密钥匙），开了 Node 的权限模型：
// 只能读自己的代码和读 PDF 的组件，不能写文件、不能开子进程、不能加载原生模块。
// 就算有人用特制的文件攻破了 PDF / docx 解析，也拿不到任何记忆数据。
'use strict';

// stdout 只留给结果：pdf.js 会用 console.log 打警告，全改到 stderr
const toErr = (...a) => process.stderr.write(a.map(String).join(' ') + '\n');
console.log = console.info = console.warn = console.debug = toErr;

const { extract } = require('./files');

const [name, pdfRoot] = process.argv.slice(2);
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', async () => {
  let out;
  try { out = { ok: true, ...(await extract(Buffer.concat(chunks), name, { pdfRoot })) }; }
  catch (error) { out = { ok: false, error: String(error && error.message || error).slice(0, 500) }; }
  process.stdout.write(JSON.stringify(out), () => process.exit(0));
});
