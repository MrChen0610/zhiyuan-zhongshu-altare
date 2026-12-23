'use strict';
// 在线更新：发布清单的签名要对得上内置公钥，下载的包 sha256 要和清单一致；不过就一个文件都不换。
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { apply, check, untar, verifyManifest, downloadUrl, proxyFor, KEEP, REPO, MANIFEST, SIGNATURE, NOTIFY_ONLY, NOTIFY_ONLY_MESSAGE } = require('../local/update');
const { sign } = require('../tools/sign-release');

/** 最简单的 tar：每个文件一个 512 字节头（名字、八进制大小、类型 0）加内容 */
function tar(files) {
  const blocks = [];
  for (const [name, text] of Object.entries(files)) {
    const body = Buffer.from(text);
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(body.length.toString(8).padStart(11, '0'), 124);
    h.write('0', 156);
    blocks.push(h, body, Buffer.alloc((512 - (body.length % 512)) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return zlib.gzipSync(Buffer.concat(blocks));
}

function setup(version = '9.9.9') {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-upd-'));
  const root = path.join(dir, 'app');
  const data = path.join(root, 'data');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version: '1.0.0' }));
  fs.writeFileSync(path.join(root, 'server.js'), 'old');
  fs.writeFileSync(path.join(root, 'start.js'), 'old');
  const gz = tar({ [`xuqiongshu-v${version}/package.json`]: JSON.stringify({ version }), [`xuqiongshu-v${version}/server.js`]: 'new server', [`xuqiongshu-v${version}/start.js`]: 'new start' });
  const file = path.join(dir, `xuqiongshu-v${version}.tar.gz`);
  fs.writeFileSync(file, gz);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const keyFile = path.join(dir, 'key.pem');
  fs.writeFileSync(keyFile, privateKey.export({ type: 'pkcs8', format: 'pem' }));
  const out = path.join(dir, 'out');
  sign({ file, tag: `v${version}`, key: keyFile, out });
  const assets = {
    [`xuqiongshu-v${version}.tar.gz`]: gz,
    'update-manifest.json': fs.readFileSync(path.join(out, 'update-manifest.json')),
    'update-manifest.json.sig': fs.readFileSync(path.join(out, 'update-manifest.json.sig')),
  };
  const base = `https://github.com/${REPO}/releases/download/v${version}/`;
  const fetcher = (over = {}) => async (url, opts = {}) => {
    const all = { ...assets, ...over };
    if (opts.json) return { assets: Object.keys(all).filter((k) => all[k] !== null).map((name) => ({ name, browser_download_url: base + name })) };
    const name = decodeURIComponent(url.slice(base.length));
    if (!all[name]) throw new Error(`没有 ${name}`);
    return Buffer.from(all[name]);
  };
  const untouched = () => fs.readFileSync(path.join(root, 'server.js'), 'utf8') === 'old';
  return { dir, root, data, tag: `v${version}`, publicKey: publicKey.export({ type: 'spki', format: 'pem' }), fetcher, assets, untouched };
}

test('知远定制版：apply() 默认拒绝一键覆盖程序文件（只提示新版本）', async () => {
  assert.equal(NOTIFY_ONLY, true);
  const t = setup();
  await assert.rejects(
    apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher(), publicKey: t.publicKey }),
    (err) => err && err.code === 'NOTIFY_ONLY' && err.message === NOTIFY_ONLY_MESSAGE,
  );
  assert.ok(t.untouched());
  assert.equal(fs.existsSync(path.join(t.data, 'update')), false);
});

test('签名和 sha256 都对：换文件', async () => {
  const t = setup();
  const r = await apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher(), publicKey: t.publicKey, allowCustomOverwrite: true });
  assert.equal(r.to, '9.9.9');
  assert.equal(fs.readFileSync(path.join(t.root, 'server.js'), 'utf8'), 'new server');
});

test('包被改过（sha256 对不上）：拒绝，一个文件都不换', async () => {
  const t = setup();
  const evil = tar({ 'xuqiongshu-v9.9.9/package.json': JSON.stringify({ version: '9.9.9' }), 'xuqiongshu-v9.9.9/server.js': 'evil', 'xuqiongshu-v9.9.9/start.js': 'evil' });
  await assert.rejects(apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher({ 'xuqiongshu-v9.9.9.tar.gz': evil }), publicKey: t.publicKey, allowCustomOverwrite: true }), /sha256 对不上/);
  assert.ok(t.untouched());
});

test('清单被改过、签名是别的钥匙签的、没有签名：都拒绝', async () => {
  const t = setup();
  const m = JSON.parse(t.assets['update-manifest.json']);
  const forged = Buffer.from(JSON.stringify({ ...m, sha256: 'a'.repeat(64) }));
  await assert.rejects(apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher({ 'update-manifest.json': forged }), publicKey: t.publicKey, allowCustomOverwrite: true }), /签名对不上/);
  const other = setup();
  await assert.rejects(apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher(), publicKey: other.publicKey, allowCustomOverwrite: true }), /签名对不上/);
  await assert.rejects(apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher({ 'update-manifest.json.sig': null }), publicKey: t.publicKey, allowCustomOverwrite: true }), /没有发布签名/);
  // 用内置的正式公钥：测试钥匙签的包不认
  await assert.rejects(apply(t.root, t.data, t.tag, () => {}, { fetch: t.fetcher(), allowCustomOverwrite: true }), /签名对不上/);
  assert.ok(t.untouched());
});

test('拿别的版本的清单（签名是真的）来冒充这一版：拒绝', () => {
  const t = setup('9.9.8');
  assert.throws(() => verifyManifest(t.assets['update-manifest.json'], t.assets['update-manifest.json.sig'].toString(), { tag: 'v9.9.9', publicKey: t.publicKey }), /不是这一版/);
  assert.ok(verifyManifest(t.assets['update-manifest.json'], t.assets['update-manifest.json.sig'].toString(), { tag: 'v9.9.8', publicKey: t.publicKey }));
});

test('check() 区分有无发布签名附件，并正确识别最新版本', async () => {
  const t = setup('2.0.0');
  const unsigned = await check(t.root, {
    force: true,
    fetch: async () => [{ tag_name: 'v2.0.0', draft: false, name: 'v2.0.0', assets: [] }],
  });
  assert.equal(unsigned.available, true);
  assert.equal(unsigned.signed, false);

  const signed = await check(t.root, {
    force: true,
    fetch: async () => [{
      tag_name: 'v2.0.0',
      draft: false,
      name: 'v2.0.0',
      assets: [{ name: MANIFEST }, { name: SIGNATURE }, { name: 'xuqiongshu-v2.0.0.tar.gz' }],
    }],
  });
  assert.equal(signed.available, true);
  assert.equal(signed.signed, true);
});

test('downloadUrl() 校验官方仓库附件路径并支持 GITHUB_MIRROR；proxyFor() 尊重 NO_PROXY', () => {
  const valid = `https://github.com/${REPO}/releases/download/v2.3.36/update-manifest.json`;
  assert.equal(downloadUrl(valid, ''), valid);
  assert.equal(downloadUrl(valid, 'https://mirror.example/'), `https://mirror.example/${valid}`);
  assert.throws(() => downloadUrl('https://evil.example/foo.tar.gz', 'https://mirror.example/'), /附件地址不对/);
  assert.throws(() => downloadUrl('https://github.com/other/repo/releases/download/v1.0.0/a.tar.gz', ''), /附件地址不对/);

  const target = new URL('https://api.github.com/repos/mooxy3/xuqiongshu/releases');
  assert.equal(proxyFor(target, { HTTPS_PROXY: 'http://127.0.0.1:7890' })?.href, 'http://127.0.0.1:7890/');
  assert.equal(proxyFor(target, { HTTPS_PROXY: 'http://127.0.0.1:7890', NO_PROXY: 'github.com' }), null);
});

test('KEEP 保护所有用户数据、依赖和本地模型目录；untar() 支持 ./ 前缀与 GNU LongLink', () => {
  for (const keepPath of [
    'data/store.sqlite',
    '.git/HEAD',
    'node_modules/pkg/index.js',
    'tools/embed/node_modules/x/a.js',
    'tools/embed/models/m.onnx',
    'tools/vision/models/v.onnx',
    'tools/hear/models/sensevoice.onnx',
    'tools/hear/node_modules/x/a.js',
    'tools/voice/models/kokoro.onnx',
    'tools/files/node_modules/x/a.js',
    'tools/sherpa-onnx/lib.dll',
    '.env',
  ]) {
    assert.ok(KEEP.some((re) => re.test(keepPath)), `应保留 ${keepPath}`);
  }
  assert.equal(KEEP.some((re) => re.test('server.js')), false);
  assert.equal(KEEP.some((re) => re.test('public/brain.js')), false);

  const blocks = [];
  const addEntry = (name, type, bodyBuf) => {
    const h = Buffer.alloc(512);
    h.write(name, 0);
    h.write(bodyBuf.length.toString(8).padStart(11, '0'), 124);
    h.write(type, 156);
    blocks.push(h, bodyBuf, Buffer.alloc((512 - (bodyBuf.length % 512)) % 512));
  };
  const longName = `./xuqiongshu-v9.9.9/paper/${'长文件名测试'.repeat(6)}.txt`;
  addEntry('././@LongLink', 'L', Buffer.from(`${longName}\0`));
  addEntry('truncated', '0', Buffer.from('hello'));
  blocks.push(Buffer.alloc(1024));
  const extracted = untar(Buffer.concat(blocks));
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].path, `paper/${'长文件名测试'.repeat(6)}.txt`);
  assert.equal(extracted[0].data.toString('utf8'), 'hello');
});
