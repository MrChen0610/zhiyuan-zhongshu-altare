// 给本机版的发布包签名：生成 update-manifest.json 和 update-manifest.json.sig，和源码包一起传到 GitHub Release 的附件里。
// 用法：node tools/sign-release.js <xuqiongshu-vX.Y.Z.tar.gz> --tag vX.Y.Z --key <私钥.pem> [--out 目录]
//   源码包要求最外面一层是一个文件夹（git archive --prefix=xuqiongshu-vX.Y.Z/ 那样），在线更新会去掉这一层。
//   私钥只放在发版的人自己电脑上（不要放进任何仓库）；公钥写在 local/update.js 里。
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const REPO = 'mooxy3/xuqiongshu';

function sign({ file, tag, key, out = path.dirname(file), repo = REPO }) {
  if (!/^v\d+(\.\d+)*$/.test(String(tag || ''))) throw new Error('--tag 要像 v2.3.27');
  const name = path.basename(file);
  if (!/^[\w.-]+\.tar\.gz$/.test(name)) throw new Error('源码包的文件名只能有字母、数字、点、横线，并以 .tar.gz 结尾');
  const data = fs.readFileSync(file);
  const manifest = Buffer.from(`${JSON.stringify({ schema: 1, repo, tag, version: tag.slice(1), file: name, size: data.length, sha256: crypto.createHash('sha256').update(data).digest('hex'), signedAt: new Date().toISOString() }, null, 1)}\n`);
  const privateKey = crypto.createPrivateKey(fs.readFileSync(key));
  const signature = crypto.sign(null, manifest, privateKey).toString('base64');
  // 签完马上用公钥验一遍
  if (!crypto.verify(null, manifest, crypto.createPublicKey(privateKey), Buffer.from(signature, 'base64'))) throw new Error('签名自检没通过');
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, 'update-manifest.json'), manifest);
  fs.writeFileSync(path.join(out, 'update-manifest.json.sig'), `${signature}\n`);
  return { manifest: JSON.parse(manifest), publicKey: crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }) };
}

if (require.main === module) {
  const args = process.argv.slice(2);
  const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const file = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')));
  if (!file || !opt('--tag') || !opt('--key')) {
    console.error('用法：node tools/sign-release.js <源码包.tar.gz> --tag vX.Y.Z --key <私钥.pem> [--out 目录]');
    process.exit(2);
  }
  const r = sign({ file, tag: opt('--tag'), key: opt('--key'), out: opt('--out') || path.dirname(file) });
  console.log(`已签名：${r.manifest.file}  sha256 ${r.manifest.sha256}`);
  console.log('把这三个文件传到 Release 附件：源码包、update-manifest.json、update-manifest.json.sig');
  const embedded = require('../local/update').UPDATE_PUBLIC_KEY;
  if (embedded.trim() !== String(r.publicKey).trim()) console.warn('注意：这把私钥和 local/update.js 里的公钥不是一对，装好的版本会拒绝这个更新');
}

module.exports = { sign };
