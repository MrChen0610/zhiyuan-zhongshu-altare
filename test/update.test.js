'use strict';
// 本机版在线更新：读 GitHub 源码包（tar）、比版本号
const test = require('node:test');
const assert = require('node:assert/strict');
const { untar, newer } = require('../local/update');

// 拼一个最小的 tar：每条一个 512 字节的头 + 内容补齐到 512 的倍数
function header(name, size, type, prefix = '') {
  const h = Buffer.alloc(512);
  h.write(name, 0, 100, 'utf8');
  h.write('0000644\0', 100); h.write('0000000\0', 108); h.write('0000000\0', 116);
  h.write(`${size.toString(8).padStart(11, '0')}\0`, 124);
  h.write('00000000000\0', 136);
  h.write('        ', 148);
  h.write(type, 156);
  h.write('ustar\0', 257); h.write('00', 263);
  if (prefix) h.write(prefix, 345, 155, 'utf8');
  let sum = 0; for (const b of h) sum += b;
  h.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148);
  return h;
}
function entry(name, data = '', type = '0', prefix = '') {
  const body = Buffer.from(data);
  const pad = Buffer.alloc((512 - (body.length % 512)) % 512);
  return Buffer.concat([header(name, body.length, type, prefix), body, pad]);
}
const end = Buffer.alloc(1024);

test('untar：去掉最外层文件夹，认 pax 长路径和 ustar 前缀，跳过目录和链接', () => {
  const longPath = `xuqiongshu-2.3.16/${'deep/'.repeat(30)}file.txt`;
  // pax 记录的格式是“总长度 path=…\n”，总长度把自己的位数也算进去
  const record = (() => { const rest = ` path=${longPath}\n`; let n = rest.length + 2; while (String(n).length + rest.length !== n) n++; return `${n}${rest}`; })();
  const tar = Buffer.concat([
    entry('pax_global_header', '52 comment=abc\n', 'g'),
    entry('xuqiongshu-2.3.16/', '', '5'),
    entry('xuqiongshu-2.3.16/package.json', '{"version":"2.3.16"}'),
    entry('PaxHeader', record, 'x'),
    entry('ignored-short-name', 'deep'),
    entry('start.js', 'x', '0', 'xuqiongshu-2.3.16/sub'),
    entry('xuqiongshu-2.3.16/link', '', '2'),
    end,
  ]);
  const files = untar(tar);
  assert.deepEqual(files.map((f) => f.path), ['package.json', `${'deep/'.repeat(30)}file.txt`, 'sub/start.js']);
  assert.equal(files[0].data.toString(), '{"version":"2.3.16"}');
  assert.equal(files[1].data.toString(), 'deep');
});

test('untar：包里有 .. 的路径就整个拒绝', () => {
  const tar = Buffer.concat([entry('xuqiongshu-2.3.16/../evil.js', 'x'), end]);
  assert.throws(() => untar(tar), /不安全/);
});

test('newer：按数字比版本号', () => {
  assert.equal(newer('2.3.16', '2.3.9'), true);
  assert.equal(newer('v2.4.0', '2.3.99'), true);
  assert.equal(newer('2.3.16', '2.3.16'), false);
  assert.equal(newer('2.3.15', '2.3.16'), false);
});
