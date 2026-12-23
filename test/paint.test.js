'use strict';

const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const { paint, endpoint } = require('../src/paint');
const skills = require('../src/skills');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');

function fake(handler) {
  const seen = [];
  const server = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; });
    req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null }); handler(req, res, seen); });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, base: `http://127.0.0.1:${server.address().port}` })));
}

test('画图：发到 /images/generations，base64 和网址两种回法都能拿到图', async () => {
  const { server, seen, base } = await fake((req, res) => {
    if (req.url === '/pic.png') { res.setHeader('content-type', 'image/png'); return res.end(PNG); }
    res.setHeader('content-type', 'application/json');
    const n = seen.filter((s) => s.url === '/v1/images/generations').length;
    res.end(JSON.stringify(n === 1 ? { data: [{ b64_json: PNG.toString('base64') }] } : { data: [{ url: `${base}/pic.png` }] }));
  });
  try {
    const cfg = { baseUrl: `${base}/v1`, apiKey: 'k', model: 'img' };
    const a = await paint(cfg, '一只猫');
    assert.strictEqual(a.ext, 'png');
    assert.deepStrictEqual(seen[0].body, { model: 'img', prompt: '一只猫', n: 1, size: '1024x1024' });
    assert.strictEqual(seen[0].auth, 'Bearer k');
    const b = await paint({ ...cfg, size: '512x512' }, '一只狗');
    assert.ok(b.buffer.equals(PNG));
    assert.strictEqual(seen[1].body.size, '512x512');
  } finally { server.close(); }
});

test('画图：没设置、回的不是图、报错时说清楚，不带密钥', async () => {
  await assert.rejects(paint({ baseUrl: '', model: '' }, 'x'), /没有设置画图模型/);
  const { server, base } = await fake((req, res) => {
    res.statusCode = req.headers.authorization ? 401 : 200;
    res.end(JSON.stringify(req.headers.authorization ? { error: 'bad key secret-123' } : { data: [{ b64_json: Buffer.from('hello').toString('base64') }] }));
  });
  try {
    await assert.rejects(paint({ baseUrl: base, model: 'm', apiKey: 'secret-123' }, 'x'), (err) => /401/.test(err.message) && !err.message.includes('secret-123'));
    await assert.rejects(paint({ baseUrl: base, model: 'm' }, 'x'), /不是 png/);
  } finally { server.close(); }
  assert.strictEqual(endpoint({ baseUrl: 'https://a.example/v1/images/generations/' }), 'https://a.example/v1/images/generations');
});

test('画图：设置里填了画图 API 它才有「用 AI 画图」', () => {
  let ready = false;
  skills.setup({ probe: { paint: () => ready } });
  assert.ok(!skills.list().some((s) => s.id === 'paint'));
  assert.strictEqual(skills.allowed('paint'), false);
  ready = true;
  assert.ok(skills.list().some((s) => s.id === 'paint' && s.on));
  assert.strictEqual(skills.allowed('paint'), true);
  skills.setup({});
});
