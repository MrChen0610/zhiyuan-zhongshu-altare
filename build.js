'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { createAssetUrls, MANIFEST } = require('./src/asset-urls');

const source = path.join(__dirname, 'frontend-src');
const publicDir = path.join(__dirname, 'public');
const version = require('./package.json').version;

function collect(dir, urlPrefix = '') {
  const files = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    const url = `${urlPrefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...collect(file, url));
    else if (entry.isFile()) files.push([url, file]);
  }
  return files;
}

const publicFiles = collect(source);
const files = new Map(publicFiles);
const inputs = new Map([
  ['build.js', __filename], ['src/asset-urls.js', require.resolve('./src/asset-urls')],
  ['local/paused.html', path.join(__dirname, 'local', 'paused.html')],
]);
const gateway = path.join(__dirname, 'gateway');
if (fs.existsSync(gateway)) {
  for (const [url, file] of collect(path.join(gateway, 'public'), '/welcome')) files.set(url, file);
  for (const name of ['account.js', 'computer.js']) files.set(`/auth/${name}`, path.join(gateway, name));
  for (const name of ['login.html', 'paused.html']) inputs.set(`gateway/${name}`, path.join(gateway, name));
}

const hash = createHash('sha256');
for (const [name, file] of [...files, ...inputs].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
  const content = fs.readFileSync(file);
  hash.update(JSON.stringify([name, content.length])).update(content);
}
const manifest = { id: `${version}-${hash.digest('hex').slice(0, 20)}`, paths: [...files.keys()].sort() };
const assets = createAssetUrls(manifest);
for (const [url, file] of publicFiles) {
  const target = path.join(publicDir, url.slice(1));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (/\.(html|js|css)$/.test(url)) fs.writeFileSync(target, assets.rewrite(fs.readFileSync(file, 'utf8')));
  else fs.copyFileSync(file, target);
}
fs.writeFileSync(path.join(publicDir, MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Static frontend built to public/ (${manifest.id})`);
