'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { readAssetUrls } = require('../src/asset-urls');

test('asset paths change when the same release is rebuilt with changed content', (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-asset-test-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const fixture = (file, value) => {
    const target = path.join(tmp, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, value);
  };
  for (const file of ['build.js', 'src/asset-urls.js']) fixture(file, fs.readFileSync(path.join(__dirname, '..', file)));
  fixture('package.json', '{"version":"2.3.33"}');
  fixture('local/paused.html', '<link href="/style.css">');
  fixture('frontend-src/index.html', '<script type="module" src="/app.js"></script>');
  fixture('frontend-src/app.js', "load('/worker.js'); fetch('/api/ui');");
  fixture('frontend-src/worker.js', 'self.onmessage = () => {};');
  fixture('frontend-src/style.css', 'body { color: red }');

  const publicDir = path.join(tmp, 'public');
  const build = () => {
    execFileSync(process.execPath, [path.join(tmp, 'build.js')]);
    return readAssetUrls(publicDir);
  };
  const first = build();
  assert.equal(build().prefix, first.prefix);
  fixture('frontend-src/style.css', 'body { color: blue }');
  const second = build();
  assert.notEqual(second.prefix, first.prefix);
  assert.equal(second.resolve(`${first.prefix}/app.js`), null);
  assert.equal(second.resolve(`${second.prefix}/app.js`), '/app.js');
  assert.equal(second.resolve(`${second.prefix}/missing.js`), null);
  assert.equal(second.rewrite('<link href="/style.css">'), `<link href="${second.prefix}/style.css">`);
  const app = fs.readFileSync(path.join(publicDir, 'app.js'), 'utf8');
  assert.equal(app, `load('${second.prefix}/worker.js'); fetch('/api/ui');`);
});
