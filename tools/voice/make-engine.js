// Windows：把 sherpa-onnx 官方的念字程序复制一份，在它自带的说明（manifest）里加上“用 UTF-8”。
// 不加的话，系统按本地编码把命令行里的中文传进去，生僻字、表情会变成问号。
// 用法：node tools/voice/make-engine.js <sherpa-onnx-offline-tts.exe> <输出的 tts-utf8.exe>
'use strict';

const fs = require('node:fs');
const path = require('node:path');

function makeEngine(src, dst) {
  const R = require(require.resolve('resedit', { paths: [__dirname] }));
  const exe = R.NtExecutable.from(fs.readFileSync(src));
  const res = R.NtExecutableResource.from(exe);
  const entry = res.entries.find((e) => e.type === 24); // RT_MANIFEST
  if (!entry) throw new Error('念字程序里没有 manifest，版本可能不对');
  let xml = Buffer.from(entry.bin).toString('utf8');
  if (!xml.includes('activeCodePage')) {
    if (!xml.includes('</assembly>')) throw new Error('manifest 格式不认识');
    xml = xml.replace('</assembly>', [
      '  <application xmlns="urn:schemas-microsoft-com:asm.v3">',
      '    <windowsSettings>',
      '      <activeCodePage xmlns="http://schemas.microsoft.com/SMI/2019/WindowsSettings">UTF-8</activeCodePage>',
      '    </windowsSettings>',
      '  </application>',
      '</assembly>',
    ].join('\n'));
  }
  entry.bin = new TextEncoder().encode(xml).buffer;
  res.outputResource(exe);
  fs.writeFileSync(dst, Buffer.from(exe.generate()));
}

if (require.main === module) {
  const [src, dst] = process.argv.slice(2);
  if (!src || !dst) { console.error('用法：node make-engine.js <sherpa-onnx-offline-tts.exe> <tts-utf8.exe>'); process.exit(1); }
  makeEngine(path.resolve(src), path.resolve(dst));
  console.log('ok');
}

module.exports = { makeEngine };
