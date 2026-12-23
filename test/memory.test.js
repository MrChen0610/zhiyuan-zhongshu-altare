'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Memory, RULES, DAY } = require('../src/memory');
const { SLEEP: SLEEP_MAX } = require('../src/neuro');
const HOUR = 3600e3;
const { Stream, replay } = require('../src/stream');
const { createVision } = require('../src/vision');
const { runTurn, splitReply, describeSurfaced } = require('../src/agent');
const { startTestStore } = require('./helpers/store');
const { PartStore } = require('../src/db-persistence');
let TEST_DB;
test.before(() => { TEST_DB = startTestStore(); });
test.after(async () => { await TEST_DB.stop(); });

function sleepFor(clock, from, hours = 12) {
  let now = from;
  clock.fallAsleep(now);
  const end = from + hours * 3600e3;
  while (now < end && !(now > from && clock.restedEnough())) {
    now += 60e3;
    clock.tick(now);
  }
  clock.wakeUp(now);
  return (now - from) / 3600e3;
}

function timed(state) {
  const time = { now: Date.UTC(2026, 0, 1) };
  return { time, m: new Memory(state, { clock: () => time.now }) };
}

test('手边：差不多的事不重复放，放满时最久没碰的退回思绪', () => {
  const { m, time } = timed();
  const first = m.putDown('还想弄清楚手冲咖啡的水温');
  assert.strictEqual(m.putDown('还想弄清楚手冲咖啡的水温').id, first.id);
  for (const other of ['周日去爬山', '学日语语法', '修自行车', '读科幻小说', '整理旧照片', '练习游泳', '种阳台番茄']) {
    time.now += 1000;
    m.putDown(other);
  }
  assert.strictEqual(m.desk.length, 7);
  assert.ok(!m.desk.includes(first));
  assert.ok(m.cache.some((t) => t.text.includes('水温') && t.origin === 'self'));
});

test('手边：进展留在上面，存取后不丢，久不碰才退回思绪', () => {
  const { m, time } = timed();
  const item = m.putDown('想弄清楚手冲咖啡的水温');
  time.now += 13 * DAY;
  m.workOn(item.id, '九十度左右比较常见');
  time.now += 13 * DAY;
  m.elapse();
  assert.strictEqual(m.desk.length, 1, '碰过就重新计时');
  const again = new Memory(JSON.parse(JSON.stringify(m)), { clock: () => time.now });
  assert.match(again.deskPrompt(), /九十度/);
  time.now += 2 * DAY;
  again.elapse();
  assert.strictEqual(again.desk.length, 0);
  assert.ok(again.cache.some((t) => t.text.includes('九十度')));
});

test('回神：隔得够久且确实有东西才翻，翻的时候不算回忆', () => {
  const { m, time } = timed();
  const home = m.plant('喜欢手冲咖啡', ['咖啡']);
  m.endTurn({ chatted: true });
  time.now += 3600e3;
  assert.strictEqual(m.returning(), false, '手边和日志都是空的');
  m.putDown('手冲咖啡的水温还没弄清楚', ['咖啡']);
  m.endTurn({ chatted: true });
  time.now += 10 * 60e3;
  assert.strictEqual(m.returning(), false, '才隔了十分钟');
  time.now += 3600e3;
  assert.strictEqual(m.returning(), true);
  const before = home.fragments[0].recalls;
  assert.ok(m.glance().items.some((i) => i.id === home.id));
  assert.strictEqual(home.fragments[0].recalls, before);
  m.record('thought', '水温也许和烘焙度有关');
  assert.ok(m.lived().some((e) => e.text.includes('烘焙度')));
  m.endTurn({ chatted: true });
  time.now += 1000;
  assert.strictEqual(m.lived().length, 0, '说过话之后重新算');
});

test('它的钟：就是真实的时间；关着的那段不算醒着；睡着时困意按两倍退，睡够了自己醒', () => {
  const { m, time } = timed();
  m.inner.tick(time.now);
  const hourOf = (ms) => new Date(ms).getHours();
  assert.strictEqual(Math.floor(m.inner.hour()), hourOf(time.now), '几点就是真实的几点');
  assert.match(m.inner.reading(), /月.*日/);
  for (let i = 0; i < 10; i++) {
    time.now += 60e3;
    m.inner.tick(time.now);
  }
  assert.strictEqual(m.inner.awake, 10 * 60e3, '醒了十分钟');
  time.now += 3 * DAY; // 程序关了三天：它不在场，不算醒着
  m.inner.tick(time.now);
  assert.strictEqual(m.inner.awake, 10 * 60e3);
  assert.strictEqual(Math.floor(m.inner.hour()), hourOf(time.now), '但钟面跟着真实时间走');
  const entry = m.record('thought', '想到一件事');
  assert.strictEqual(entry.clock, m.inner.reading(), '经历上标的是真实时间');
  m.inner.awake = 16 * 3600e3;
  assert.ok(m.inner.tired() || m.inner.pressure() > 0.7);
  m.inner.fallAsleep(time.now);
  for (let i = 0; i < 60; i++) { time.now += 60e3; m.inner.tick(time.now); }
  assert.strictEqual(m.inner.awake, 14 * 3600e3, '睡一小时消掉两小时的困');
  const slept = 1 + sleepFor(m.inner, time.now);
  assert.ok(slept > 3 && slept <= 12, `真实地睡了几个小时：${slept}`);
  assert.ok(!m.inner.asleep && !m.inner.tired());
  const again = new Memory(JSON.parse(JSON.stringify(m)), { clock: () => time.now });
  assert.strictEqual(again.inner.awake, m.inner.awake, '重启后接着算');
  assert.ok(replay(m.stream.entries, time.now)[0].content.includes(entry.clock));
});
test('网上的图片：找得到、跳过图标、只收图片、本机内网一律拒绝', async () => {
  const web = require('../src/web');
  const html = `<meta property="og:image" content="/cover.jpg">
    <img src="https://x.example/a.png" alt="一只&amp;猫"><img src="/logo.png"><img src="/tiny.jpg" width="16"><img src="data:image/png;base64,AA">
    <img data-src="/lazy.webp" src="/spacer.gif"><img src="/a.svg"><img src="https://x.example/a.png">`;
  assert.deepStrictEqual(web.extractImages(html, 'https://x.example/page'), [
    { url: 'https://x.example/cover.jpg', alt: '封面图' },
    { url: 'https://x.example/a.png', alt: '一只&猫' },
    { url: 'https://x.example/lazy.webp', alt: '' },
  ]);
  const bing = '<a class="iusc" m="{&quot;murl&quot;:&quot;https://y.example/cat.jpg&quot;,&quot;t&quot;:&quot;橘猫&quot;,&quot;purl&quot;:&quot;https://y.example/p&quot;}"></a><a m="{坏的}"></a>';
  assert.deepStrictEqual(web.parseBingImages(bing), [{ url: 'https://y.example/cat.jpg', title: '橘猫', page: 'https://y.example/p' }]);

  const commons = JSON.stringify({ query: { pages: {
    2: { index: 2, title: 'File:B.svg', imageinfo: [{ mime: 'image/svg+xml', url: 'https://c.example/b.svg' }] },
    1: { index: 1, title: 'File:A cat.jpg', imageinfo: [{ mime: 'image/jpeg', url: 'https://c.example/a.jpg', thumburl: 'https://c.example/960px-a.jpg', descriptionurl: 'https://c.example/p' }] },
  } } });
  assert.deepStrictEqual(web.parseCommons(commons), [{ url: 'https://c.example/960px-a.jpg', title: 'A cat', page: 'https://c.example/p' }]);
  assert.deepStrictEqual(web.parseCommons('{}'), []);

  const lookup = async () => [{ address: '93.184.216.34' }];
  const fake = (type, size) => async () => new Response(Buffer.alloc(size), { headers: { 'content-type': type } });
  const ok = await web.fetchImage('https://x.example/a.png', { lookup, fetchImpl: fake('image/png', 3 * 1024 * 1024) });
  assert.strictEqual(ok.ext, 'png');
  await assert.rejects(web.fetchImage('https://x.example/a', { lookup, fetchImpl: fake('text/html', 10) }), /不是支持的图片/);
  await assert.rejects(web.fetchImage('https://x.example/a.png', { lookup, fetchImpl: fake('image/png', 9 * 1024 * 1024) }), /太大/);
  await assert.rejects(web.fetchImage('http://127.0.0.1:7788/api/image/img-1', { lookup }), /本机或内网/);
  const toLocal = async () => new Response(null, { status: 302, headers: { location: 'http://localhost:7788/x.png' } });
  await assert.rejects(web.fetchImage('https://x.example/a.png', { lookup: async (h) => [{ address: h === 'localhost' ? '127.0.0.1' : '93.184.216.34' }], fetchImpl: toLocal }), /本机或内网/);
});

test('分条发送：按断点拆开，空的去掉，太碎的并起来，经历里是一条条的', async () => {
  assert.deepStrictEqual(splitReply('一整段话'), ['一整段话']);
  assert.deepStrictEqual(splitReply('嗯。\n\n那接下来就这样过吧\n你在哪我也在哪'), ['嗯。', '那接下来就这样过吧\n你在哪我也在哪'], '空一行就是另一条；只换行还在同一条');
  assert.deepStrictEqual(splitReply('看这个：\n\n```js\na();\n\nb();\n```'), ['看这个：', '```js\na();\n\nb();\n```'], '代码块里的空行不拆');
  assert.deepStrictEqual(splitReply(' 等一下 [[断]]\n我想起来了\n[[断]] [[断]]'), ['等一下', '我想起来了']);
  assert.deepStrictEqual(splitReply('## 先说结论\n**真的**可以 😄\n- 一是快\n* 二是*稳*\n> 别人说的\n---\n用 `npm` 装，看[这里](http://x.y)\n3*4=12'),
    ['先说结论\n真的可以 😄\n一是快\n二是稳\n别人说的\n用 npm 装，看这里（http://x.y）\n3*4=12'], '聊天里不留 Markdown 记号，表情和算式照旧');
  assert.deepStrictEqual(splitReply('[[断]]'), []);
  const many = splitReply(Array.from({ length: 12 }, (_, i) => `第${i}条`).join('[[断]]'));
  assert.strictEqual(many.length, 8);
  assert.match(many[7], /第7条[\s\S]*第11条/);

  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '等一下[[断]]我想起来了' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const m = new Memory();
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
  await runTurn({ memory: m, cfg, message: '你好', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  assert.deepStrictEqual(m.stream.entries.filter((e) => e.kind === 'said').map((e) => e.text), ['等一下', '我想起来了']);
  assert.ok(!JSON.stringify(replay(m.stream.entries, m.clock())).includes('[[断]]'));
});

test('经历流：写下就落盘，重启后还在，写坏的行不影响', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'stream-')), 'stream.jsonl');
  const first = new Stream(file);
  first.append('heard', '你好');
  assert.match(fs.readFileSync(file, 'utf8'), /你好/, '函数返回时已经在磁盘上');
  fs.appendFileSync(file, '{"断电写坏');
  const again = new Stream(file);
  assert.deepStrictEqual(again.entries.map((e) => e.text), ['你好']);
  assert.strictEqual(again.append('thought', '   '), null, '空内容不记');
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
});

test('经历流：其间的事按先后夹在对话里，旧详情不再重读', () => {
  const { m, time } = timed();
  m.record('heard', '第一句');
  m.record('recalled', '「旧事」', { detail: '旧事的全文细节' });
  m.record('said', '第一个回答');
  time.now += 3 * 3600e3;
  m.record('thought', '后来想到的事');
  m.record('off', '程序关了一段时间');
  time.now += 3600e3;
  m.record('heard', '第二句');
  m.record('recalled', '「新事」', { detail: '新事的全文细节' });
  assert.ok(!replay(m.stream.entries, time.now + 3 * 3600e3, { working: { said: 40, minutes: 360 } }).some((x) => x.content.includes('第一个回答')), '超过 6 小时的原话已经不在工作记忆里');
  const messages = replay(m.stream.entries, time.now, { working: { said: 6, minutes: 600 } });
  assert.deepStrictEqual(messages.map((x) => x.role), ['user', 'assistant', 'user']);
  assert.ok(!messages[0].content.includes('旧事的全文细节'), '上一轮的详情只留标题');
  const last = messages[2].content;
  const order = ['后来想到的事', '程序关了', '第二句', '新事的全文细节'].map((t) => last.indexOf(t));
  assert.ok(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1])), '先后不能乱');
  assert.match(last, /这中间过了 3 小时/);
});

test('一轮对话：听到的话先写下，模型出错也留得住', async () => {
  const m = new Memory();
  const cfg = { format: 'openai', baseUrl: 'http://127.0.0.1:1', apiKey: '', model: 'mock' };
  await assert.rejects(runTurn({ memory: m, cfg, message: '这句话不能丢', history: [], emit() {}, save() {}, signal: new AbortController().signal }));
  const kinds = m.stream.entries.map((e) => e.kind);
  assert.strictEqual(m.stream.entries[0].text, '这句话不能丢');
  assert.deepStrictEqual([kinds[0], kinds.at(-1)], ['heard', 'stopped']);
  assert.ok(!kinds.includes('said'));
});

test('看图：看到的写进经历流，看不成就照实记，主模型只收到文字', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vision-'));
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      seen.push(body);
      const isEye = JSON.stringify(body.messages).includes('image_url');
      res.setHeader('content-type', 'application/json');
      if (isEye && body.model === 'blind') {
        res.statusCode = 400;
        return res.end('{"error":"model does not support image"}');
      }
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: isEye ? '一只橘猫趴在键盘上' : '好可爱' } }] }));
      return undefined;
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const config = { format: 'openai', baseUrl, apiKey: '', model: 'blind', vision: { format: 'openai', baseUrl, apiKey: '', model: 'eye' } };
  const m = new Memory();
  const vision = createVision({ dir, getConfig: () => config, getMemory: () => m });
  const run = (image) => runTurn({ memory: m, cfg: config, message: '看看这个', images: [image], vision, history: [], emit() {}, save() {}, signal: new AbortController().signal });

  const cat = vision.save(Buffer.from('fake'), 'jpg', 'user');
  assert.strictEqual(await run(cat), '好可爱');
  assert.match(m.stream.entries.find((e) => e.kind === 'saw').text, /橘猫/);
  assert.strictEqual(m.cache.find((t) => t.text.includes('橘猫')).origin, 'image');
  const chat = seen.at(-1);
  assert.ok(!JSON.stringify(chat.messages).includes('image_url'), '主模型不用支持图片');
  assert.ok(JSON.stringify(chat.messages).includes('橘猫'));

  delete config.vision; // 主模型不支持图片：回答照常，经历里写明没看成
  const dog = vision.save(Buffer.from('fake'), 'jpg', 'user');
  assert.strictEqual(await run(dog), '好可爱');
  assert.match(m.stream.entries.filter((e) => e.kind === 'saw').at(-1).text, /没看成/);

  for (let i = 0; i < 110; i++) vision.save(Buffer.from('x'), 'jpg', 'user');
  assert.strictEqual(m.images.length, 100);
  assert.strictEqual(fs.readdirSync(dir).length, 100, '旧图连文件一起清掉');
  assert.throws(() => vision.find(cat.id));
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('手边有事时，走神来得更快', () => {
  const { m } = timed();
  const calm = m.museInterval();
  m.putDown('还有一件事没想完');
  assert.ok(m.museInterval() < calm);
});

test('集群：相似的贴着长出新神经元，无关的萌发并保持连通', () => {
  const m = new Memory();
  const a = m.plant('喜欢手冲咖啡', ['咖啡']);
  const a2 = m.plant('咖啡豆要浅烘', ['咖啡']);
  assert.notStrictEqual(a2.id, a.id, '一个神经元只存一件事');
  assert.ok(m._touching(a.id, a2.id), '相似的贴在一起');
  assert.ok(m.drainEvents().some((e) => e.rule === '集群'));
  const b = m.plant('周日去爬山', ['爬山']);
  assert.ok(!m._touching(a.id, b.id) && !m._touching(a2.id, b.id));
  assert.ok(m.tunnels.some((t) => t.a === b.id || t.b === b.id), '无关的也连得上');
});

test('一元：每个神经元只存一件事，同类的聚成一个集群，读的时候一起读到', () => {
  const m = new Memory();
  for (let i = 0; i < 4; i++) m.plant(`${'咖'.repeat(400)}${i}`, ['咖啡']);
  assert.strictEqual(Object.keys(m.sources).length, 4);
  for (const s of Object.values(m.sources)) assert.strictEqual(s.fragments.length, 1);
  const first = Object.keys(m.sources)[0];
  assert.strictEqual(m.group(first).length, 4, '贴成一团');
  assert.strictEqual(m.read(first).members.length, 4);
});

test('迁移：旧神经元里存了好几件事的，拆成贴在一起的集群，内容不丢', () => {
  const m = new Memory({ sources: { s3: { id: 's3', title: '猫', reads: 2, createdTick: 0, fragments: [
    { text: '养了橘猫', keywords: ['猫'], tick: 0 }, { text: '猫叫年糕', keywords: ['猫'], tick: 0 },
  ] } }, tunnels: [], contacts: [], nextId: 1 });
  assert.strictEqual(m.sources.s3.fragments.length, 1);
  const group = m.group('s3');
  assert.strictEqual(group.length, 2);
  assert.ok(!group.includes('s1') || m.sources.s1.fragments[0].text === '猫叫年糕');
  assert.deepStrictEqual(group.map((id) => m.sources[id].fragments[0].text).sort(), ['养了橘猫', '猫叫年糕'].sort());
  assert.ok(m.nextId > 3, '新编号不会撞上旧的');
});

test('贴合：存得够深、又好想起的隧道，再走一次两头就贴在一起', () => {
  const { m } = timed();
  const a = m.plant('咖啡', ['咖啡']);
  const b = m.plant('爬山', ['爬山']);
  m.tunnels = [{ a: a.id, b: b.id, length: 1.2, width: 7, settled: true }];
  m.contacts = [];
  m.position = a.id;
  m.read(b.id);
  assert.strictEqual(m.contacts.length, 1);
  assert.strictEqual(m.tunnels.length, 0);
  assert.strictEqual(m.read(a.id).members.length, 2);
});

test('隧道生长：新隧道从一头慢慢长过去，没长通时又细又远', () => {
  const { m, time } = timed();
  const a = m.plant('喜欢手冲咖啡', ['咖啡']);
  const b = m.plant('周日去爬山', ['爬山']);
  const t = m._tunnel(a.id, b.id);
  assert.ok(t, '长出了隧道');
  assert.strictEqual(t.grow.from, b.id, '从新长出来的球那头伸出去');
  assert.strictEqual(m._reach(t), 0);
  const early = m._neighbors(a.id)[0];
  assert.ok(early.width === RULES.minScale && early.length === RULES.maxScale * 0.7, '刚冒头时像最细最长的（同一脑区里走起来短一些）');
  const span = t.grow.end - t.grow.start;
  assert.strictEqual(span, Math.round(60e3 * t.length / 5), '越长长得越久');
  time.now += span / 2;
  assert.ok(Math.abs(m._reach(t) - 0.5) < 0.01, '一半');
  time.now += span / 2;
  assert.strictEqual(m._reach(t), 1);
  assert.strictEqual(t.grow, undefined, '长通了就不再记生长');
  assert.deepStrictEqual([m._neighbors(a.id)[0].length, m._neighbors(a.id)[0].width], [Math.round(t.length * 0.7 * 100) / 100, t.width]);
  assert.ok(m.snapshot().tunnels.every((x) => !x.grow));
});

test('强化：可及性每次都升，越宽升得越少；越难想起时想起，存得越深，所以隔开用比连着用记得牢；激动时加得多', () => {
  const make = () => {
    const { m, time } = timed();
    const a = m.plant('甲', ['甲']);
    const b = m.plant('乙', ['乙']);
    m.tunnels = [];
    m._grow(a.id, b.id, 6, 3);
    delete m.tunnels[0].grow;
    return { m, time, t: m.tunnels[0] };
  };
  const massed = make();
  for (let i = 0; i < 10; i++) massed.m._use(massed.t, RULES.use);
  massed.m.endSleep();
  const spaced = make();
  for (let i = 0; i < 10; i++) { spaced.time.now += 3 * DAY; spaced.m.elapse(); spaced.m._use(spaced.t, RULES.use); spaced.m.endSleep(); }
  for (const x of [massed, spaced]) { x.time.now += 60 * DAY; x.m.elapse(); }
  assert.ok(spaced.t.length < massed.t.length, `隔几天用一次，比一口气连用十次存得深（${spaced.t.length} < ${massed.t.length}）`);
  const easy = make();
  easy.t.width = 9;
  easy.m._use(easy.t, RULES.use);
  const hard = make();
  hard.t.width = 1;
  hard.m._use(hard.t, RULES.use);
  assert.ok(6 - hard.t.length > 3 * (6 - easy.t.length), '快忘了才想起，加深得多；本来就好想起的几乎不加深');
  const weak = make();
  weak.m._use(weak.t, RULES.use);
  const strong = make();
  strong.t.width = 9;
  strong.m._use(strong.t, RULES.use);
  assert.ok(strong.t.width - 9 < (weak.t.width - 3) / 2, '快到最宽时只宽一点点');
  const stirred = make();
  stirred.m.feel({ 恐: 0.8 });
  stirred.m._use(stirred.t, RULES.use);
  assert.ok(stirred.t.width - 3 > 1.5 * (weak.t.width - 3), '害怕时用到的加得更多');
});

test('衰退：只按真实时间，不按聊天轮数；可及性往下掉，存得深的掉得慢，深度本身几乎不变', () => {
  const { m, time } = timed();
  const a = m.plant('甲', ['甲']);
  const b = m.plant('乙', ['乙']);
  const c = m.plant('丙', ['丙']);
  m.tunnels = [];
  const deep = m._grow(a.id, b.id, 2, 5);
  const shallow = m._grow(a.id, c.id, 8, 5);
  for (const t of [deep, shallow]) { delete t.grow; t.settled = true; }
  for (let i = 0; i < 50; i++) m.endTurn({ chatted: true });
  assert.deepStrictEqual([shallow.length, shallow.width], [8, 5], '聊多少轮都不磨');
  time.now += 10 * DAY;
  for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.ok(shallow.width < 5 && deep.width < 5);
  assert.ok(5 - deep.width < (5 - shallow.width) / 3, '存得深的稳得多');
  assert.ok(deep.length - 2 < 0.05 && shallow.length - 8 < 0.05, '深度几乎不变');
});

test('睡觉：白天新加的深度只是候选，不定下来一天掉一半；睡一觉定下一部分，被回放的全定下来；只收浅的', () => {
  const run = (sleep) => {
    const { m, time } = timed();
    const a = m.plant('甲', ['甲']);
    const b = m.plant('乙', ['乙']);
    m.tunnels = [];
    const t = m._grow(a.id, b.id, 6, 1.5);
    delete t.grow;
    m._use(t, RULES.use);
    assert.ok(t.labileLength > 0, '新加的深度还是候选');
    if (sleep) m.endSleep();
    time.now += 2 * DAY;
    for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
    m.elapse();
    return t;
  };
  const awake = run(false);
  const slept = run(true);
  assert.ok(awake.length > slept.length, `没睡觉的掉回去得多（${awake.length} > ${slept.length}）`);
  assert.strictEqual(slept.settled, true);
  const { m } = timed();
  const x = m.plant('甲', ['甲']);
  const y = m.plant('乙', ['乙']);
  const z = m.plant('丙', ['丙']);
  m.tunnels = [];
  const wide = m._grow(x.id, y.id, 7, 9);
  const deep = m._grow(x.id, z.id, 2, 9);
  m.endSleep();
  assert.strictEqual(wide.width, 8.6, '浅的没被回放，可及性按比例收一点');
  assert.strictEqual(deep.width, 9, '深的不收');
  const replayed = new Set([wide]);
  wide.labileLength = 1;
  m._settleTunnels(replayed);
  assert.strictEqual(wide.labileLength, 0, '被回放的全定下来');
});

test('沉寂：隧道不会断，可及性掉到底就暗下去，但深度还在；两头再被一起想起，很快亮回来，存得越深亮得越多', () => {
  const { m, time } = timed();
  const a = m.plant('甲', ['甲']);
  const b = m.plant('乙', ['乙']);
  m.tunnels = [];
  const t = m._grow(a.id, b.id, 8, 1.5);
  delete t.grow;
  time.now += 60 * DAY;
  for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.strictEqual(m.tunnels.length, 1, '没有断');
  assert.ok(t.dormant && t.width === RULES.minScale, '沉寂了：可及性到底');
  assert.ok(t.length < 8.1, '深度还在');
  assert.ok(m.drainEvents().some((e) => e.rule === '沉寂'));
  assert.ok(m.sources[a.id] && m.sources[b.id], '内容还在');
  m.position = a.id;
  m.read(b.id);
  const back = m._tunnel(a.id, b.id);
  assert.strictEqual(back, t, '还是原来那条');
  assert.ok(!back.dormant, '亮回来了');
  assert.ok(back.grow.end - back.grow.start <= 40e3, '很快');
  assert.ok(m.drainEvents().some((e) => e.rule === '重连'));
  const restarted = new Memory(JSON.parse(JSON.stringify(m)));
  assert.ok(restarted.tunnels[0].grow);
  const shallow = { a: a.id, b: b.id, length: 9, width: 1, dormant: true };
  const deep = { a: a.id, b: b.id, length: 3, width: 1, dormant: true };
  m._revive(shallow);
  m._revive(deep);
  assert.ok(deep.width > shallow.width, '存得深的亮回来得多（节省效应）');
  assert.strictEqual(deep.length, 3, '深度不变');
});

test('捷径：常绕道经过中间的球才读到，两头之间直接长出隧道', () => {
  const { m, time } = timed();
  const a = m.plant('甲', ['甲']);
  const b = m.plant('乙', ['乙']);
  const c = m.plant('丙', ['丙']);
  m.tunnels = [{ a: a.id, b: b.id, length: 4, width: 3 }, { a: b.id, b: c.id, length: 4, width: 3 }];
  m.contacts = [];
  for (let i = 0; i < 3; i++) {
    time.now += DAY;
    m.position = a.id;
    m.read(c.id);
  }
  const t = m._tunnel(a.id, c.id);
  assert.ok(t, '长出捷径');
  assert.ok(t.length < 8 && t.width >= 3, '比绕道近');
  assert.ok(t.grow, '捷径也要慢慢长');
});

test('隧道宽度决定一次读取的字数，读完才移动', () => {
  const m = new Memory();
  const big = m.plant('字'.repeat(1000), ['大']);
  const small = m.plant('另一件事', ['小']);
  assert.strictEqual(m.position, small.id);
  const first = m.read(big.id);
  assert.strictEqual(first.text.length, first.bandwidth);
  assert.ok(first.bandwidth < first.total);
  assert.strictEqual(m.position, small.id);
  let next = first.nextOffset;
  while (next !== null) next = m.read(big.id, next).nextOffset;
  assert.strictEqual(m.position, big.id);
});

test('重温与竞争：几乎一样的新事算重温；相似但不一样的不会把旧事挤得更容易忘，它们在想起时竞争', () => {
  const { m, time } = timed();
  const old = m.plant('周日和朋友去香山爬山，山顶风很大', ['爬山']).fragments[0];
  const other = m.plant('在学日语的五十音', ['日语']).fragments[0];
  const [oldStable, otherStable] = [old.stability, other.stability];
  time.now += 7 * DAY;
  m.plant('周日和朋友去八达岭爬山，山顶风很大', ['爬山']);
  assert.strictEqual(old.stability, oldStable, '相似的新事不直接挤旧事');
  assert.strictEqual(other.stability, otherStable, '不相关的不受影响');
  time.now += 7 * DAY;
  m.plant('周日和朋友去香山爬山，山顶风很大', ['爬山']);
  assert.ok(old.stability > oldStable, '几乎一样的事又经历一遍，算重温');
});

test('疲劳：醒得越久越难集中，读得少、想起得少、更容易走神，困过头会自己睡', () => {
  const { m } = timed();
  const s = m.plant('字'.repeat(3000), ['大']);
  m.plant('别的', ['别的']);
  assert.strictEqual(m.focus(), 1);
  const fresh = m.read(s.id).bandwidth;
  const calm = m.museInterval();
  m.inner.awake = 1.5 * 16 * 3600e3;
  assert.strictEqual(m.focus(), 0.5);
  assert.ok(m.exhausted());
  assert.ok(m.read(s.id).bandwidth < fresh * 0.6, '读得少');
  assert.ok(m.museInterval() < calm, '更容易走神');
  assert.match(m.inner.prompt(Date.now()), /撑不住/);
  sleepFor(m.inner, m.clock());
  assert.strictEqual(m.focus(), 1, '睡够了就恢复');
});

test('话到嘴边：有点印象却想不起来；过一阵自己冒出来，想起来了就不再卡着', () => {
  const { m, time } = timed();
  const s = m.plant('京都小店买的旧吉他，老板送了拨片', ['吉他']);
  m.plant('完全不相关的天气', ['天气']);
  s.fragments[0].lastUsed = time.now - 40 * DAY; // 模糊了，想起来更难
  const first = m.surface('那个琴叫什么来着，吉他', () => 0);
  assert.ok(!first.items.some((i) => i.id === s.id), '想不起来');
  assert.strictEqual(first.tip && first.tip.id, s.id, '但有点印象');
  assert.match(describeSurfaced(first), /话到嘴边.*吉他/);
  assert.strictEqual(m.tips.length, 1);
  assert.strictEqual(m.surface('今天天气不错').items.some((i) => i.popped), false, '还没到时候');
  time.now += 3 * 60e3;
  const later = m.surface('今天天气不错');
  const popped = later.items.find((i) => i.id === s.id);
  assert.ok(popped && popped.vivid && popped.popped, '过一阵自己冒出来了');
  assert.match(describeSurfaced(later), /自己冒出来了/);
  assert.strictEqual(m.tips.length, 0);

  m._addTip(s.id, '吉他', () => 0);
  time.now += 3 * 60e3;
  const drifted = m.drift(() => 0.5);
  assert.ok(drifted.items[0].id === s.id && drifted.items[0].popped, '走神时也会冒出来');
  m._addTip(s.id, '吉他', () => 0);
  time.now += 25 * 3600e3;
  assert.strictEqual(m._ripeTip(), null, '一天都没冒出来，就算了');
});

test('常识：同类的事在不同日子经历过几次，睡觉时总结成一条；具体几次淡得更快', async () => {
  const { runSleep } = require('../src/sleep');
  const { m, time } = timed();
  const days = ['香山', '八达岭', '妙峰山'];
  for (const place of days) {
    m.plant(`周日早上和朋友去${place}爬山`, ['爬山', '周日']);
    time.now += 7 * DAY;
  }
  m.plant('在学日语', ['日语']);
  const groups = m.schemaBatch();
  assert.strictEqual(groups.length, 1);
  assert.strictEqual(groups[0].length, 3);
  const before = groups[0].map((f) => f.stability);
  const s = await scriptedModel([['generalize', { items: [{ group: 'g0', text: '周日一般会和朋友去爬山', keywords: ['爬山', '周日'] }] }]]);
  const summary = await runSleep({ memory: m, cfg: s.cfg, emit() {}, save() {}, signal: new AbortController().signal });
  s.server.close();
  assert.strictEqual(summary.generalized, 1);
  const rule = Object.values(m.sources).flatMap((x) => x.fragments).find((f) => f.semantic);
  assert.strictEqual(rule.text, '周日一般会和朋友去爬山');
  assert.strictEqual(rule.origin, 'self', '是自己总结的，不算用户说的');
  assert.ok(rule.stability > before[0], '常识比单次经历稳');
  groups[0].forEach((f, i) => assert.ok(f.schema && f.stability < before[i], '那几次具体经历淡得更快'));
  assert.match(m._recite(rule), /从几次经历里总结的/);
  assert.strictEqual(m.schemaBatch().length, 0, '总结过的不再总结');

  const { m: same } = timed();
  for (let i = 0; i < 3; i++) same.plant(`去香山爬山第${i}次`, ['爬山']);
  assert.strictEqual(same.schemaBatch().length, 0, '都在同一天的不算');
});

test('熟练：在很多个不同的日子里反复想起的事，睡一觉练熟；之后不再浮现成回忆、几乎不忘、挤不动', () => {
  const { m, time } = timed();
  const tea = m.plant('用户喝茶不加糖', ['茶']);
  const f = tea.fragments[0];
  for (let i = 0; i < 12; i++) { m._recollect(f); time.now += (i % 2 ? 23 : 1) * HOUR; }
  m.endSleep();
  assert.ok(!f.skill, '日子不够多，练不熟');
  for (let i = 0; i < 6; i++) { time.now += DAY; m._recollect(f); }
  m.endSleep();
  assert.ok(f.skill, '在 7 个以上不同的日子用过，睡一觉就熟了');
  assert.ok(m.drainEvents().some((e) => e.rule === '熟练'));
  assert.match(m.skillPrompt(), /用户喝茶不加糖/);
  assert.ok(!m.skillPrompt().includes('用户说的') && !m.skillPrompt().includes('前'), '不带时间和来源');
  const home = () => Object.values(m.sources).find((s) => !s.copyOf && s.fragments.includes(f));
  assert.strictEqual(home().region, 'striatum', '练熟了，睡觉时在纹状体长出新的一份');
  assert.ok(m.sources[tea.id].copyOf, '原来那份还在，慢慢沉默');
  const prev = Object.values(m.sources).find((s) => s.copyOf === home().id);
  assert.ok(m.tunnels.some((t) => [t.a, t.b].sort().join() === [prev.id, home().id].sort().join()), '中间留一条老路');
  assert.ok(!m.surface('喝茶加糖吗').items.some((i) => i.id === home().id), '不会浮现成“想起了”');
  const stable = f.stability;
  m.plant('用户喝茶要加一点糖', ['茶']);
  assert.strictEqual(f.stability, stable, '相似的新内容挤不动它');
  assert.ok(!m.retellBatch().includes(f), '不再被重新讲');
  assert.ok(m.snapshot().sources.find((s) => s.id === home().id).skill);
  time.now += 20 * DAY;
  m.elapse();
  assert.ok(f.skill, '二十天没用还熟');
  time.now += 345 * DAY;
  m.elapse();
  assert.ok(!f.skill && f.rusty, '一年不用就生疏了');
  assert.ok(home(), '生疏了也还记得一些');
  for (let i = 0; i < 2; i++) { time.now += DAY; m._recollect(f); }
  m.endSleep();
  assert.ok(f.skill && !f.rusty, '再练两天就找回手感，比第一次学快');
});

test('就近：几小时内兴奋过的神经元，内容无关也更容易和新来的连上', () => {
  const { m, time } = timed();
  const coffee = m.plant('喜欢手冲咖啡', ['咖啡']);
  const cat = m.plant('养了一只橘猫', ['猫']);
  m.tunnels = [];
  time.now += 7 * HOUR;
  m.read(coffee.id); // 刚想过咖啡
  m.position = cat.id; // 然后注意力回到了猫那边
  const japanese = m.plant('开始学日语了', ['日语']);
  const recent = m._tunnel(japanese.id, coffee.id);
  assert.ok(recent && recent.tentative, '和刚兴奋过的连上了，先是试探');
  assert.ok(!m._tunnel(japanese.id, cat.id) || m._tunnel(japanese.id, cat.id).length > recent.length, '很久没兴奋的连不上或更远');
});

test('试探：新神经元多伸几条细隧道，一周没用上的退回去，用上了就留下', () => {
  const { m, time } = timed();
  const names = ['咖啡豆', '咖啡馆', '咖啡机', '咖啡杯', '咖啡壶', '咖啡渣'];
  const old = names.map((n) => m.plant(`关于${n}的事`, [n]));
  m.tunnels = [];
  for (const s of old) s.excited = null;
  time.now += DAY;
  const home = m.plant('今天的咖啡很好喝，豆子是新烘的', ['咖啡', '咖啡豆']);
  const out = m.tunnels.filter((t) => t.a === home.id || t.b === home.id);
  const reaching = out.filter((t) => t.tentative);
  assert.ok(out.length > RULES.maxLinks, '比只连最像的多伸了几条');
  assert.ok(reaching.length >= 1 && reaching.every((t) => t.width === RULES.minScale), '多出来的是细的试探');
  out.forEach((t) => delete t.grow);
  const kept = reaching[0];
  const other = kept.a === home.id ? kept.b : kept.a;
  m.position = home.id;
  m.read(other);
  assert.ok(!kept.tentative, '用上了就不再是试探');
  m.endSleep(); // 睡一觉定型
  time.now += 8 * DAY;
  for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.ok(m.tunnels.includes(kept), '用上的留下了');
  assert.ok(!m.tunnels.some((t) => t.tentative), '没用上的都退回去了');
  assert.ok(!m.scars.some((s) => [s.a, s.b].includes(home.id) && s !== kept), '没真正连过，不留疤');
});

test('竞争：一个神经元的连接资源有限，一条变粗，旁边的隧道分摊着变细', () => {
  const { m, time } = timed();
  const a = m.plant('甲', ['甲']);
  const b = m.plant('乙', ['乙']);
  const c = m.plant('丙', ['丙']);
  const d = m.plant('丁', ['丁']);
  m.tunnels = [];
  const used = m._grow(a.id, b.id, 5, 3);
  const side = m._grow(a.id, c.id, 5, 5);
  const apart = m._grow(c.id, d.id, 5, 5);
  for (const t of m.tunnels) delete t.grow;
  time.now += DAY;
  m._use(used, RULES.use);
  const gained = used.width - 3;
  assert.ok(gained > 0);
  assert.ok(Math.abs(5 - side.width - gained * 0.3) < 0.02, '同一个神经元的旁边那条变细了一部分');
  assert.strictEqual(apart.width, 5, '不相干的不受影响');
});

test('孤立：没有任何连接的神经元褪色更快；越远的隧道长得越久', () => {
  const { m, time } = timed();
  const lonely = m.plant('一件孤零零的事', ['孤']);
  const a = m.plant('甲', ['甲']);
  const b = m.plant('乙', ['乙']);
  m.tunnels = [];
  m.contacts = [];
  m._grow(a.id, b.id, 5, 5);
  for (const s of [lonely, a, b]) s.fragments[0].lastUsed = time.now;
  time.now += 20 * DAY;
  assert.ok(m._clarity(lonely) < m._clarity(a), '没人连着的忘得快');
  const near = m._grow(lonely.id, a.id, 2, 1);
  const far = m._grow(lonely.id, b.id, 9, 1);
  assert.ok(far.grow.end - far.grow.start > 4 * (near.grow.end - near.grow.start), '越远长得越久');
});

test('不用的隧道沉寂但不消失，内容还在，再读会亮回来', () => {
  const { m, time } = timed();
  const a = m.plant('咖啡', ['咖啡']);
  const b = m.plant('爬山', ['爬山']);
  time.now += 20 * DAY;
  for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.strictEqual(m.tunnels.length, 1);
  assert.ok(m.tunnels[0].dormant);
  assert.ok(m.sources[a.id]);
  m.position = b.id;
  assert.ok(m.read(a.id).text.includes('咖啡'));
  assert.strictEqual(m.tunnels.length, 1);
  assert.ok(!m.tunnels[0].dormant);
});

test('共现：一起被想起就伸出试探的细隧道；用上了留下，一周用不上真的退回去', () => {
  const { m, time } = timed();
  const a = m.plant('咖啡', ['咖啡']);
  const b = m.plant('爬山', ['爬山']);
  const c = m.plant('日语', ['日语']);
  m.tunnels = [{ a: a.id, b: b.id, length: 9, width: 1 }, { a: b.id, b: c.id, length: 9, width: 1 }];
  m.read(a.id); m.read(c.id); m.endTurn();
  const t = m._tunnel(a.id, c.id);
  assert.ok(t && t.tentative, '一次就伸出试探');
  time.now += 8 * DAY;
  for (const s of Object.values(m.sources)) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.ok(!m._tunnel(a.id, c.id), '一直没用上，真的退回去了');
  assert.ok(m.drainEvents().some((e) => e.rule === '修剪'));
});

test('情绪会回落，并改变隧道和汇入', () => {
  const m = new Memory();
  m.plant('咖啡', ['咖啡']);
  m.feel({ 恐: 0.5 });
  const b = m.plant('爬山摔倒了', ['爬山']);
  const t = m.tunnels[0];
  assert.strictEqual(t.length, 7.65, '恐来得快，但也打一点折扣');
  assert.ok(t.decay < 1);
  assert.strictEqual(m.snapshot().sources.find((s) => s.id === b.id).tone.name, '恐');
  m.endTurn();
  assert.strictEqual(m._e('恐'), 0.32, '每轮只留 70%');
  m.feel({ 恐: -1, 惊: 1 });
  const surprised = m.plant('咖啡又来了', ['咖啡', '惊喜']);
  assert.strictEqual(Object.keys(m.sources).length, 3);
  assert.strictEqual(m.group(surprised.id).length, 1, '惊讶时更容易单独萌发，不贴进集群');
});

test('旧的记忆文件可以直接加载', () => {
  const m = new Memory({ sources: {}, tunnels: [], contacts: [] });
  assert.deepStrictEqual(m.snapshot().psyche.emotions[0], { name: '喜', value: 0 });
});

test('思绪缓存：重复想到会回升，强烈的沉淀，平淡的变淡后忘掉', () => {
  const m = new Memory();
  const a = m.jot('也许该换把椅子');
  assert.strictEqual(a.activity, 0.5);
  assert.strictEqual(m.jot('也许该换把椅子').hits, 2);
  assert.strictEqual(m.cache.length, 1);
  m.endTurn({ chatted: true });
  assert.strictEqual(m.cache.length, 0, '常想到的会沉淀');
  assert.strictEqual(Object.keys(m.sources).length, 1);

  m.jot('窗外有只鸟');
  m.endTurn({ chatted: true });
  assert.strictEqual(m.cache.length, 1, '平淡的留在缓存');
  for (let i = 0; i < 20; i++) m.endTurn();
  assert.strictEqual(m.cache.length, 0, '最后被忘掉');
});

test('清醒时每轮最多沉淀 3 条，容量满了挤掉最弱的；沉淀保留当时的情绪', () => {
  const m = new Memory();
  m.feel({ 恐: 0.8 });
  for (const text of ['楼梯塌了', '电梯卡住', '暴雨淹路', '狗在狂吠', '钱包丢失']) m.jot(text);
  m.psyche.emotions = {};
  m.endTurn({ chatted: true });
  assert.strictEqual(m.cache.length, 2);
  assert.strictEqual(Object.values(m.sources)[0].fragments[0].emotion.name, '恐');
  const f = new Memory();
  for (let i = 0; i < 205; i++) f.jot(`n${i}x${i * 13}`);
  assert.strictEqual(f.cache.length, 200);
});

test('睡眠：模型合并思绪，错误 id 被忽略，被唤醒时立刻停下', async () => {
  const { runSleep } = require('../src/sleep');
  const m = new Memory();
  const t1 = m.jot('喜欢下雨');
  const t2 = m.jot('雨天想喝茶');
  const t3 = m.jot('无聊的念头');
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      const args = { memories: [{ text: '喜欢雨天喝茶', keywords: ['雨天'], from: [t1.id, t2.id, 'fake'] }, { text: '凭空的记忆', keywords: [], from: ['fake'] }], forget: [t3.id] };
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'consolidate', arguments: JSON.stringify(args) } }] } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
  const s = await runSleep({ memory: m, cfg, emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  assert.deepStrictEqual([s.kept, s.forgotten, s.remaining], [2, 1, 0]);
  assert.strictEqual(Object.values(m.sources).length, 1);

  const n = new Memory();
  n.jot('还没处理');
  const stop = new AbortController();
  stop.abort();
  const woke = await runSleep({ memory: n, cfg: null, emit() {}, save() {}, signal: stop.signal });
  assert.ok(woke.interrupted);
  assert.strictEqual(n.cache.length, 1);

  const rules = new Memory();
  rules.jot('没有模型也能睡');
  rules.jot('没有模型也能睡');
  rules.jot('窗外的云');
  const r = await runSleep({ memory: rules, cfg: null, emit() {}, save() {}, signal: new AbortController().signal });
  assert.strictEqual(r.kept, 1, '平淡且只想过一次的留在缓存');
  assert.strictEqual(rules.cache.length, 1);
});

test('用户的话不靠 AI 也会进入记忆：关于自己的陈述当轮沉淀，问题不记', () => {
  const m = new Memory();
  m.hear('我跟你说，我很喜欢修道，我也信道，也喜欢看仙侠小说');
  m.hear('你帮我读读新闻吧');
  m.hear('我该跟你聊什么好呢');
  m.hear('哲学');
  m.hear('内丹修行和泽穴');
  assert.strictEqual(m.cache.length, 2);
  m.endTurn({ chatted: true });
  assert.strictEqual(m.cache.length, 1, '不涉及自己的留在缓存');
  assert.ok(Object.values(m.sources)[0].fragments[0].text.includes('修道'));
});

test('自动浮现：相关的先亮，沿宽短隧道扩散，细长隧道传不过去', () => {
  const { m } = timed();
  const a = m.plant('喜欢手冲咖啡', ['咖啡']);
  const b = m.plant('周日去爬山', ['爬山']);
  const c = m.plant('正在学日语', ['日语']);
  m.tunnels = [{ a: a.id, b: b.id, length: 2, width: 8 }, { a: a.id, b: c.id, length: 9, width: 1 }];
  const { items, edges } = m.surface('手冲咖啡怎么做');
  assert.deepStrictEqual(items.map((i) => i.id), [a.id, b.id]);
  assert.strictEqual(items[0].hop, 0);
  assert.strictEqual(items[1].hop, 1);
  assert.deepStrictEqual(edges.map((e) => [e.from, e.to]), [[a.id, b.id]]);
  assert.ok(items[0].lines[0].includes('手冲咖啡'));
  assert.ok(m.tunnels[0].width > 8, '一起想起会强化隧道');
  assert.deepStrictEqual(m.surface('完全无关的天气').items.map((i) => i.id).includes(c.id), false);
  assert.ok(m.surface('今晚吃什么').items.length <= 2, '余温只会慢慢退');
});

test('内容遗忘：清晰 → 模糊 → 印象 → 消失，球变小，原文留档且 AI 读不到', () => {
  const { m, time } = timed();
  const text = '上周在京都的小店买了一把旧吉他，老板还送了拨片，音色很暖';
  const s = m.plant(text, ['吉他']);
  const other = m.plant('别的事情', ['其他']);
  const size = () => m.snapshot().sources.find((x) => x.id === s.id).chars;
  const start = size();
  time.now += 25 * DAY;
  other.fragments[0].lastUsed = time.now;
  m.elapse();
  const f = s.fragments[0];
  assert.strictEqual(f.stage, 1);
  assert.ok(size() < start);
  assert.strictEqual(f.raw, text);
  assert.ok(m.read(s.id).text.includes('模糊'));
  assert.ok(!m.read(s.id).text.includes('拨片'));

  const { m: n, time: t2 } = timed();
  const g = n.plant(text, ['吉他']);
  n.plant('别的事情', ['其他']); // 有连接，按正常速度忘
  t2.now += 100 * DAY; // 细节早没了，要旨也淡了
  n.elapse();
  assert.strictEqual(g.fragments[0].text, '好像和「吉他」有关');
  assert.match(n._recite(g.fragments[0]), /来源记不清/, '淡到只剩印象，分不清是从哪来的');
  t2.now += 100 * DAY;
  n.elapse();
  assert.ok(n.sources[g.id] && n.sources[g.id].fragments.length === 0 && n.sources[g.id].title === '（空壳）', '全忘了只剩空壳，球不消失');
  assert.ok(!n.surface('吉他').items.length, '空壳想不起什么');
  assert.strictEqual(n.archive[0].text, text);
  assert.ok(!n.map().includes('吉他'));
});

test('想起会推迟遗忘，隔得久的回忆比连着想更有效；并沾上当下情绪', () => {
  const { m, time } = timed();
  const s = m.plant('去过一次冰岛，看到了极光', ['冰岛']);
  m.plant('别的事情', ['其他']); // 有连接，按正常速度忘
  const f = s.fragments[0];
  m.read(s.id);
  assert.ok(Math.abs(f.stability - 33) < 0.01, '连着想只加一点');
  time.now += 10 * DAY;
  m.feel({ 悲: 0.8 });
  m.read(s.id);
  assert.ok(Math.abs(f.stability - 52.8) < 0.01, '隔得久加得多');
  assert.strictEqual(f.emotion.name, '悲');
  assert.strictEqual(f.lastUsed, time.now);
  time.now += 30 * DAY;
  m.elapse();
  assert.strictEqual(f.stage, 0, '想起过的不会按原来的速度模糊');
});

test('时间观念：离开很久隧道变细，情绪退去，AI 知道过了多久', () => {
  const { m, time } = timed();
  m.plant('咖啡', ['咖啡']);
  m.plant('爬山', ['爬山']);
  const t = m.tunnels[0];
  const [length, width] = [t.length, t.width];
  m.feel({ 怒: 1 });
  m.endTurn({ chatted: true });
  time.now += 40 * DAY;
  m.elapse();
  assert.ok(m.tunnels.includes(t) && (t.dormant || (t.length > length && t.width < width)));
  assert.strictEqual(m._e('怒'), 0);
  assert.ok(m.timePrompt().includes('1 个月前'));
  assert.ok(m.timePrompt().includes('生疏'));
  // 没到结算间隔时不重复扣
  const seen = m.lastSeen;
  time.now += 3600e3;
  m.elapse();
  assert.strictEqual(m.lastSeen, seen);
});

test('旧文件的记忆从现在开始计时，存盘后时间不丢', () => {
  const { m, time } = timed({ sources: { s1: { id: 's1', title: '旧', fragments: [{ text: '旧记忆', keywords: [], tick: 0 }], reads: 0, createdTick: 0 } }, tunnels: [], contacts: [], nextId: 2 });
  assert.strictEqual(m.sources.s1.fragments[0].at, time.now);
  const again = new Memory(JSON.parse(JSON.stringify(m)), { clock: () => time.now + DAY });
  assert.strictEqual(again.sources.s1.fragments[0].at, time.now);
  assert.strictEqual(again.lastSeen, time.now);
});

test('睡眠重温：常想起的被重讲，不能变长，没模型时留大意，原文都在', async () => {
  const { runSleep } = require('../src/sleep');
  const long = '第一次去海边是七岁那年，爸爸背着我，海水很凉';
  const build = () => {
    const m = new Memory();
    const s = m.plant(long, ['海边']);
    m.feel({ 喜: 0.8 }); // 想起时心情和当时不一样，打开了改写窗口
    m.read(s.id);
    return s.fragments[0];
  };
  const answer = (text) => http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'retell', arguments: JSON.stringify({ items: [{ id: 'r0', text }] }) } }] } }] }));
    });
  });
  const run = async (text) => {
    const f = build();
    const m = new Memory();
    m.sources.s1 = { id: 's1', title: '海边', fragments: [f], reads: 0, createdTick: 0 };
    const server = answer(text);
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
    const s = await runSleep({ memory: m, cfg, emit() {}, save() {}, signal: new AbortController().signal });
    server.close();
    assert.strictEqual(s.retold, 1);
    return f;
  };
  const short = await run('七岁第一次看海，爸爸背着我');
  assert.strictEqual(short.text, '七岁第一次看海，爸爸背着我');
  assert.strictEqual(short.raw, long);
  const tooLong = await run(long + '，还捡了很多从未提过的贝壳');
  assert.ok(tooLong.text.length < long.length, '编长了就不采用');
  assert.ok(!tooLong.text.includes('贝壳'));

  const m = new Memory();
  const s = m.plant(long, ['海边']);
  for (let i = 0; i < 3; i++) m.read(s.id);
  assert.strictEqual(m.retellBatch().length, 0, '想起时心情和当时一样，不改写');
  m.feel({ 喜: 0.8 });
  m.read(s.id);
  const r = await runSleep({ memory: m, cfg: null, emit() {}, save() {}, signal: new AbortController().signal });
  assert.strictEqual(r.retold, 1);
  assert.strictEqual(s.fragments[0].raw, long);
  assert.strictEqual(m.retellBatch().length, 0, '讲过就关上了，要再在不一样的心情下想起才会再讲');
});

const noon = () => new Date(2026, 0, 5, 12).getTime();
function atNoon() {
  const time = { now: noon() };
  return { time, m: new Memory({}, { clock: () => time.now }) };
}

test('走神也是提取，只是弱一些：推迟遗忘得少、加强隧道得少；说出口才算真想起', () => {
  const { m, time } = atNoon();
  const a = m.plant('喜欢手冲咖啡', ['咖啡']);
  const b = m.plant('周日去爬山', ['爬山']);
  m.tunnels = [{ a: a.id, b: b.id, length: 2, width: 8 }];
  time.now += DAY;
  const d = m.drift(() => 0);
  assert.strictEqual(d.items.length, 2, '会沿隧道联想');
  const f = a.fragments[0];
  assert.ok(f.recalls > 0 && f.recalls < 1, '算一次弱的想起');
  assert.strictEqual(f.lastUsed, time.now);
  const t = m.tunnels[0];
  assert.ok(t.width > 8 && t.width < 9, '隧道也弱弱地用了一次');
  const before = f.recalls;
  m.noteSpoke(a.id);
  assert.strictEqual(f.recalls, before + 1, '说出口才算真想起');
  assert.strictEqual(new Memory().drift().items.length, 0);
});

test('走神的节奏：平静时慢，情绪强或念头多时快', () => {
  const minutes = (m) => m.museInterval() / 60000;
  const { m } = atNoon();
  assert.strictEqual(Math.round(minutes(m)), 30);
  m.feel({ 怒: 0.5 });
  const angry = minutes(m);
  assert.ok(angry > 8 && angry < 16, String(angry));
  m.feel({ 怒: 1 });
  assert.strictEqual(Math.round(minutes(m)), 5);
  const { m: busy } = atNoon();
  for (let i = 0; i < 4; i++) busy.jot(`念头${i}号${'甲乙丙丁'[i]}`);
  const some = minutes(busy);
  assert.ok(some < 30 && some > 5, String(some));
  for (let i = 0; i < 12; i++) busy.jot(`别的${i * 37}事${'子丑寅卯辰巳午未申酉戌亥'[i]}`);
  assert.strictEqual(Math.round(minutes(busy)), 5);
});

test('端到端：心绪乱的会走神，平静的同样时间内不会', async () => {
  const calls = [];
  const model = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      calls.push(req.url);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'rest', arguments: JSON.stringify({ thought: '想到一件事', keywords: [] }) } }] } }] }));
    });
  });
  await new Promise((r) => model.listen(0, '127.0.0.1', r));
  let account = 100;
  const run = async (emotions, port) => {
    calls.length = 0;
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-'));
    const m = new Memory();
    m.plant('喜欢手冲咖啡', ['咖啡']);
    m.psyche.emotions = emotions;
    m.musing.last = Date.now() - 10 * 60000;
    const id = String(account++); const state = `gm_u${id}_state`;
    await TEST_DB.client.ensureCollection(state); await TEST_DB.client.ensureCollection(`gm_u${id}_chat`); await TEST_DB.client.ensureCollection(`gm_u${id}_log`); await TEST_DB.client.ensureCollection(`gm_u${id}_vec`);
    await new PartStore(TEST_DB.client, state, 'mem').save(m);
    await TEST_DB.client.put(state, 'set.config', { format: 'openai', baseUrl: `http://127.0.0.1:${model.address().port}`, apiKey: '', model: 'mock' });
    const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...TEST_DB.env, XQS_ORCA_CHAT: '0', GM_ACCOUNT_ID: id, MEMORY_DATA_DIR: dir, PORT: String(port), MUSE_TICK_MS: '100' } });
    await new Promise((r) => child.stdout.once('data', r));
    await new Promise((r) => setTimeout(r, 700));
    child.kill();
    return calls.length;
  };
  const base = 17800 + Math.floor(Math.random() * 90);
  assert.ok(await run({ 恐: 1 }, base) >= 1, '心绪乱，10 分钟没走神就该走神了');
  assert.strictEqual(await run({}, base + 1), 0, '平静时还不到时候');
  model.close();
});

test('每日次数只限自动走神，按钮触发的不计', () => {
  const { m, time } = atNoon();
  for (let i = 0; i < 2; i++) m.noteMuse();
  assert.strictEqual(m.museAllowed(2), false);
  const { calls } = m.musing;
  m.noteMuse({ counted: false });
  assert.strictEqual(m.musing.calls, calls);
  time.now += DAY;
  assert.strictEqual(m.museAllowed(2), true, '第二天重置');
});

test('走神：可以连续开口、深夜也能说；念头标为自己想的；被打断什么都不留', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const reply = { thought: '咖啡和爬山也许能一起', keywords: ['联想'] };
  const words = '下次爬山带上手冲？';
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'a', type: 'function', function: { name: 'say', arguments: JSON.stringify({ text: words }) } }, { id: 'c', type: 'function', function: { name: 'rest', arguments: JSON.stringify(reply) } }] } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
  const { m, time } = atNoon();
  time.now = new Date(2026, 0, 6, 3).getTime();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const spoken = [];
  const history = [{ role: 'assistant', content: '上一句没人回', proactive: true }];
  const go = (signal = new AbortController().signal) => runMusing({ memory: m, cfg, getHistory: () => history, emit() {}, speak: (t) => spoken.push(t), signal });

  await go();
  await go();
  assert.deepStrictEqual(spoken, [words, words], '没人回、刚说过、凌晨都能开口');
  assert.strictEqual(m.cache[0].origin, 'self');

  const stop = new AbortController();
  stop.abort();
  const hits = m.cache[0].hits;
  await go(stop.signal).catch(() => {});
  assert.strictEqual(m.cache[0].hits, hits, '被打断不留东西');
  assert.strictEqual(spoken.length, 2);
  server.close();

  const home = m._settle(m.cache[0]);
  assert.strictEqual(home.fragments.at(-1).origin, 'self');
  assert.ok(m.read(home.id).text.includes('我想的'));
});

test('主动开口后，发给模型的对话仍从用户开始', async () => {
  const { runTurn } = require('../src/agent');
  let body;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      body = JSON.parse(raw);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '嗯' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
  const history = [{ role: 'assistant', content: '突然想到', proactive: true }];
  for (let i = 0; i < 6; i++) history.push({ role: 'user', content: `u${i}` }, { role: 'assistant', content: `a${i}` });
  history.shift();
  history.unshift({ role: 'assistant', content: '突然想到', proactive: true });
  history.push({ role: 'assistant', content: '又想到', proactive: true });
  await runTurn({ memory: new Memory(), cfg, message: '你好', history, emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  const chat = body.messages.filter((x) => x.role !== 'system');
  assert.strictEqual(chat[0].role, 'user');
  assert.ok(!JSON.stringify(chat).includes('proactive'));

  const monologue = Array.from({ length: 15 }, (_, i) => ({ role: 'assistant', content: `自言自语${i}`, proactive: true }));
  const again = await new Promise((resolve) => {
    const s2 = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '嗯' } }] }));
        const got = JSON.parse(raw);
        if ((got.tools || []).some((x) => (x.function || x).name === 'judge')) return; // 先判断感受的那一次不算
        s2.close();
        resolve(got);
      });
    });
    const talker = new Memory();
    for (const m of monologue) talker.record('said', m.content, { proactive: true });
    s2.listen(0, '127.0.0.1', () => runTurn({ memory: talker, cfg: { ...cfg, baseUrl: `http://127.0.0.1:${s2.address().port}` }, message: '你说什么', history: monologue, emit() {}, save() {}, signal: new AbortController().signal }));
  });
  const text = JSON.stringify(again.messages);
  assert.ok(text.includes('自言自语14'), '连发的话不能从上下文里消失');
  assert.strictEqual(again.messages.filter((x) => x.role !== 'system')[0].role, 'user');
});

test('上网：解析搜索结果和网页正文，遇到本机内网地址一律拒绝', async () => {
  const web = require('../src/web');
  const bing = '<ol><li class="b_algo"><h2><a href="https://www.bing.com/ck/a?u=a1' + Buffer.from('https://a.example/x').toString('base64url') + '">标<b>题</b></a></h2><p>摘&amp;要</p></li></ol>';
  assert.deepStrictEqual(web.parseBing(bing), [{ url: 'https://a.example/x', title: '标题', snippet: '摘&要' }]);
  const ddg = '<div class="result__body"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fb.example%2F">B</a><a class="result__snippet" href="#">说明</a></div>';
  assert.deepStrictEqual(web.parseDuckDuckGo(ddg), [{ url: 'https://b.example/', title: 'B', snippet: '说明' }]);
  const text = web.htmlToText('<html><head><title>T</title><style>x{}</style></head><body><script>alert(1)</script><p>第一段&nbsp;内容</p><p>第二段</p></body></html>');
  assert.strictEqual(text, '第一段 内容\n第二段');

  for (const ip of ['127.0.0.1', '10.0.0.8', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', 'fe80::1', '::ffff:127.0.0.1']) assert.ok(web.isPrivateAddress(ip), ip);
  for (const ip of ['8.8.8.8', '2001:4860:4860::8888', '::ffff:808:808']) assert.ok(!web.isPrivateAddress(ip), ip);
  // IPv6 里藏着的内网 IPv4：URL 会把 [::ffff:127.0.0.1] 规范成 ::ffff:7f00:1，原来认不出、当成公网放过去
  for (const ip of ['::ffff:7f00:1', '::ffff:c0a8:101', '::7f00:1', '64:ff9b::a00:1', '2002:7f00:1::', '198.18.0.1', '']) assert.ok(web.isPrivateAddress(ip), ip);
  await assert.rejects(web.readPage('http://[::ffff:127.0.0.1]:8080/'), /本机或内网/);

  const lookup = async (host) => [{ address: host === 'evil.example' ? '192.168.1.1' : '8.8.8.8' }];
  const response = (status, headers, body = '') => new Response(status === 302 ? null : body, { status, headers });
  await assert.rejects(web.readPage('http://localhost:7788/api/config'), /本机或内网/);
  await assert.rejects(web.readPage('http://evil.example/', { lookup }), /本机或内网/);
  await assert.rejects(web.readPage('file:///C:/x', { lookup }), /http/);
  await assert.rejects(web.readPage('http://ok.example/', { lookup, fetchImpl: async () => response(302, { location: 'http://127.0.0.1:7788/api/config' }) }), /本机或内网/, '跳转到本机也要拦');
  const page = await web.readPage('http://ok.example/', { lookup, fetchImpl: async () => response(200, { 'content-type': 'text/html' }, '<title>页</title><p>正文</p><a href="/next">下一页</a>') });
  assert.deepStrictEqual([page.title, page.links], ['页', [{ url: 'http://ok.example/next', title: '下一页' }]]);
  await assert.rejects(web.readPage('http://ok.example/', { lookup, fetchImpl: async () => response(200, { 'content-type': 'application/zip' }) }), /不是文本/);
});

function scriptedModel(steps, judgeSteps = []) {
  const seen = [];
  const judged = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      res.setHeader('content-type', 'application/json');
      // 听到一句话时它先自己判断感受：脚本没写的话，就当没什么感觉，不占用脚本里的步骤
      if ((body.tools || []).some((x) => (x.function || x).name === 'judge')) {
        judged.push(body);
        const j = judgeSteps.shift() || { feelings: {} };
        res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: JSON.stringify(j) } }] } }] }));
        return;
      }
      seen.push(body);
      const next = steps[seen.length - 1];
      res.end(JSON.stringify({ choices: [{ message: typeof next === 'string'
        ? { role: 'assistant', content: next }
        : { role: 'assistant', content: null, tool_calls: [{ id: `c${seen.length}`, type: 'function', function: { name: next[0], arguments: JSON.stringify(next[1]) } }] } }] }));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({
    server, seen, judged, cfg: { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' },
  })));
}

test('联想：它自己的念头和说出口的话也会勾起记忆，比听到别人的话弱，想起的接进它的思路', async () => {
  const m = new Memory();
  const coffee = m.plant('喜欢手冲咖啡，水温九十度', ['咖啡', '手冲']);
  const cat = m.plant('养了一只橘猫，爱晒太阳', ['猫', '橘猫']);
  const heard = new Memory(JSON.parse(JSON.stringify(m))).surface('手冲咖啡').items.find((i) => i.id === coffee.id);
  const self = new Memory(JSON.parse(JSON.stringify(m))).surface('手冲咖啡', Math.random, { cue: m.selfCue() }).items.find((i) => i.id === coffee.id);
  assert.ok(self && self.activation < heard.activation, '自己勾起的比听到的弱');

  const s = await scriptedModel([['jot', { text: '突然想喝手冲咖啡' }], '是啊，天气好的时候橘猫也爱晒太阳']);
  await runTurn({ memory: m, cfg: s.cfg, message: '今天天气不错', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  s.server.close();
  const result = s.seen[1].messages.at(-1).content;
  assert.match(result, /又联想起[\s\S]*手冲咖啡/, '念头勾起的记忆接在结果后面，它下一步能顺着想');
  const associated = m.stream.entries.filter((e) => e.kind === 'associated').map((e) => e.text);
  assert.ok(associated.some((t) => t.includes('咖啡')), '念头勾起了咖啡');
  assert.ok(associated.some((t) => t.includes('猫')), '说出口的话勾起了猫，留到下一句');
  assert.ok(m.primed.has(cat.id), '勾起的留着余温');
  assert.ok(replay(m.stream.entries, m.clock()).some((x) => String(x.content).includes('你顺着又想起')), '下一轮看得到');
});

test('上网：对话里任何网址都可以打开，只有本机和内网仍然被拦', async () => {
  const { runTurn } = require('../src/agent');
  const { server, seen, cfg } = await scriptedModel([['read_page', { url: 'http://127.0.0.1:7788/api/config' }], '打不开']);
  const reply = await runTurn({ memory: new Memory(), cfg, message: '随便聊聊', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  assert.strictEqual(reply, '打不开');
  const result = seen[1].messages.at(-1).content;
  assert.ok(result.includes('本机或内网'), result);
  assert.ok(!result.includes('只能打开'));
});

test('走神也能上网：工具结果回到模型，然后收尾；没有别的工具；步数有上限', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const go = (cfg) => runMusing({ memory: m, cfg, getHistory: () => [], emit() {}, speak() {}, signal: new AbortController().signal });

  const a = await scriptedModel([
    ['read_page', { url: 'http://192.168.1.1/' }],
    ['remember', { text: '走神不能直接写长期记忆', keywords: [] }],
    ['rest', { thought: '网页没打开', keywords: [] }],
  ]);
  const first = await go(a.cfg);
  a.server.close();
  assert.strictEqual(first.thought, '网页没打开');
  assert.ok(a.seen[1].messages.at(-1).content.includes('本机或内网'));
  assert.ok(a.seen[2].messages.at(-1).content.includes('没有工具'));
  assert.ok(a.seen[0].tools.some((t) => t.function.name === 'web_search'));
  assert.strictEqual(Object.keys(m.sources).length, 1);

  const loop = Array(15).fill(['read_page', { url: 'http://127.0.0.1/' }]);
  const b = await scriptedModel(loop);
  const second = await go(b.cfg);
  b.server.close();
  assert.strictEqual(b.seen.length, 12, '一段空闲时间最多调用 12 次模型');
  assert.deepStrictEqual(b.seen.at(-1).tools.map((t) => t.function.name), ['rest'], '最后一步只能歇下');
  assert.strictEqual(second.thought, null);
});

test('自己的时间：想做什么自己选，写的留在本子上，能说好多久后再起来', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const item = m.putDown('想弄明白水温为什么影响味道', ['咖啡']);
  const spoken = [];
  const go = (cfg, signal = new AbortController().signal, extra = {}) => runMusing({ memory: m, cfg, emit() {}, speak: (t) => spoken.push(t), signal, ...extra });

  const a = await scriptedModel([
    ['write', { title: '水温笔记', text: '九十度左右比较香' }],
    ['write', { id: 'n1', text: '第二段' }],
    ['work_on', { id: item.id, progress: '先记了一笔' }],
    ['say', { text: '我写了点东西' }],
    ['rest', { thought: '明天再看', next_minutes: 90 }],
  ]);
  await go(a.cfg);
  a.server.close();
  const offered = a.seen[0].tools.map((t) => t.function.name);
  for (const name of ['write', 'read_notebook', 'web_search', 'recall', 'work_on', 'say', 'rest']) assert.ok(offered.includes(name), name);
  for (const name of ['screenshot', 'remember']) assert.ok(!offered.includes(name), `不给 ${name}`);
  assert.strictEqual(m.noteDetail('n1').text, '九十度左右比较香\n\n第二段');
  assert.strictEqual(m.snapshot().notebook[0].title, '水温笔记');
  assert.deepStrictEqual(spoken, ['我写了点东西']);
  assert.strictEqual(m.desk[0].notes.at(-1).text, '先记了一笔');
  assert.ok(m.stream.entries.some((e) => e.kind === 'wrote' && e.text.includes('水温笔记')));
  assert.ok(m.toJSON().notebook.length === 1 && new Memory(JSON.parse(JSON.stringify(m))).noteDetail('n1'), '重启后还在');

  const planned = m.musing.next;
  assert.ok(planned > Date.now() + 80 * 60000);
  assert.strictEqual(m.museDue(planned - 1000), false, '没到它说的时间');
  assert.strictEqual(m.museDue(planned), true);
  assert.strictEqual(m.planRest(99999), 720);
  assert.strictEqual(m.planRest(1), 5);
  assert.strictEqual(m.planRest(undefined), null);

  // 什么都不做也可以；不写新的长期记忆
  const before = Object.keys(m.sources).length;
  const b = await scriptedModel([['rest', {}]]);
  const idle = await go(b.cfg);
  b.server.close();
  assert.strictEqual(idle.thought, null);
  assert.strictEqual(Object.keys(m.sources).length, before);

  // 接着写不存在的篇目、写满：报错回到模型，不会弄坏
  assert.throws(() => m.writeNote({ id: 'n99', text: '随便' }));
  assert.throws(() => m.writeNote({ text: '  ' }));
  assert.throws(() => m.writeNote({ id: 'n1', text: '字'.repeat(80001) }));
});

test('画画：干净的 SVG 能存，能带脚本或外链的都退回去', () => {
  const { cleanSvg } = require('../src/svg');
  const good = '<svg viewBox="0 0 10 10" xmlns="http://www.w3.org/2000/svg"><defs><linearGradient id="a"><stop offset="0" stop-color="red"/></linearGradient></defs><circle cx="5" cy="5" r="4" fill="url(#a)"/><text x="1" y="9">猫 &amp; 狗</text></svg>';
  assert.ok(cleanSvg(`前面的话 ${good} 后面的话`).startsWith('<svg width="800" style="background:#fff" viewBox'));
  assert.ok(cleanSvg('<svg width="50"><rect/></svg>').startsWith('<svg style="background:#fff" width="50"'));
  assert.ok(!cleanSvg('<svg style="background:#000"><rect width="1" height="1"/></svg>').includes('#fff'));
  const bad = [
    '<svg><script>alert(1)</script><rect/></svg>',
    '<svg><rect onload="alert(1)"/></svg>',
    '<svg><RECT ONCLICK="alert(1)"/></svg>',
    '<svg><foreignObject><div/></foreignObject></svg>',
    '<svg><image href="http://x/a.png"/></svg>',
    '<svg><use href="http://x/a.svg#b"/></svg>',
    '<svg><use xlink:href="javascript:alert(1)"/></svg>',
    '<svg><a href="#x"><rect/></a></svg>',
    '<svg><rect fill="url(http://x/a)"/></svg>',
    '<svg><rect style="fill:url(//x/a)"/></svg>',
    '<svg><style>@import "http://x/a.css";</style><rect/></svg>',
    '<svg><style>rect{fill:url(http://x/a)}</style><rect/></svg>',
    '<svg><animate attributeName="href" to="javascript:alert(1)"/><rect/></svg>',
    '<svg><set attributeName="onload" to="alert(1)"/><rect/></svg>',
    '<!DOCTYPE svg [<!ENTITY a "b">]><svg><text>&a;</text></svg>',
    '<svg><!-- x --><rect/></svg>',
    '<svg><text>&#60;script&#62;</text></svg>',
    '<svg><rect fill="&#106;avascript:x"/></svg>',
    '<svg><rect/>',
    '<svg><g><rect/></svg>',
    '<svg></svg>',
    '<svg><svg onload="x"><rect/></svg></svg>',
    `<svg><rect/>${' '.repeat(101 * 1024)}</svg>`,
    '没有图',
  ];
  for (const s of bad) assert.throws(() => cleanSvg(s), Error, s.slice(0, 50));
});

test('画画：画了会留下经历和念头，自己的画不会被清掉，看不到成品', async () => {
  const { createVision } = require('../src/vision');
  const { runTurn } = require('../src/agent');
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'draw-'));
  const m = new Memory();
  m.plant('喜欢猫', ['猫']);
  const vision = createVision({ dir, getConfig: () => ({}), getMemory: () => m });
  const svg = '<svg viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>';
  const events = [];
  const a = await scriptedModel([
    ['draw', { svg: '<svg><script/></svg>', about: '坏的' }],
    ['draw', { svg, about: '一只圆滚滚的猫' }],
    ['look_at', { id: 'img-1', question: '像吗' }],
    '画好了',
  ]);
  const reply = await runTurn({ memory: m, cfg: a.cfg, message: '画一只猫', vision, history: [], emit: (e) => events.push(e), save() {}, signal: new AbortController().signal });
  a.server.close();
  assert.strictEqual(reply, '画好了');
  assert.ok(a.seen[1].messages.at(-1).content.includes('不能用元素'), '不合格的退回给模型');
  assert.strictEqual(m.images.length, 1);
  assert.ok(a.seen[3].messages.at(-1).content.includes('看不到画面'));
  assert.ok(events.some((e) => e.type === 'image' && e.id === 'img-1' && e.by === 'drawn'));
  assert.ok(m.stream.entries.some((e) => e.kind === 'drew' && e.text.includes('圆滚滚')));
  assert.ok(m.cache.some((t) => t.text.includes('圆滚滚') && t.origin === 'self'));
  assert.strictEqual(vision.fileOf('img-1').mime, 'image/svg+xml');
  await assert.rejects(vision.describe('img-1'), /SVG/);

  for (let i = 0; i < 105; i++) vision.save(Buffer.from('x'), 'jpg', 'user');
  assert.strictEqual(m.images.length, 101, '别的图只留 100 张');
  assert.ok(vision.find('img-1'), '自己的画留着');
  assert.throws(() => vision.find('img-2'));
  assert.ok(fs.existsSync(vision.fileOf('img-1').path));

  const b = await scriptedModel([['draw', { svg, about: '空闲时画的' }], ['rest', {}]]);
  await runMusing({ memory: m, cfg: b.cfg, emit() {}, speak() {}, vision, signal: new AbortController().signal });
  b.server.close();
  assert.ok(b.seen[0].tools.some((t) => t.function.name === 'draw'));
  assert.ok(m.images.some((i) => i.description === '空闲时画的'));
  fs.rmSync(dir, { recursive: true, force: true });

  const { parseNote } = await import('../public/book.js');
  assert.deepStrictEqual(parseNote('![一只猫](img-3)\n\n![不是图](http://x/a.png)').map((n) => [n.type, n.id]), [['image', 'img-3'], ['para', undefined]]);
});

test('在场：页面开关如实记下，空闲时看得到；想到用户才有记录，聊天时照记录答', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const { runTurn } = require('../src/agent');
  const { m, time } = atNoon();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  assert.strictEqual(m.setPresence(false), false, '没变不算事');
  assert.strictEqual(m.setPresence(true), true);
  assert.strictEqual(m.stream.entries.at(-1).text, '用户上线了');
  time.now += 3 * 3600 * 1000;
  m.setPresence(false);
  time.now += 2 * 3600 * 1000;
  assert.match(m.presencePrompt(), /不在线（2 小时前下线的）/);
  assert.ok(!m.lived().some((e) => e.kind === 'presence'), '开关页面本身不算值得翻的经历');
  assert.match(m.missedPrompt(), /没有你想到用户的记录/);

  const a = await scriptedModel([['thought_of_user', { text: '想起用户说的九十度' }], ['thought_of_user', { text: '' }], ['rest', {}]]);
  await runMusing({ memory: m, cfg: a.cfg, emit() {}, speak() {}, signal: new AbortController().signal });
  a.server.close();
  assert.ok(JSON.stringify(a.seen[0].messages).includes('不在线'), '此刻的状态接在最后');
  assert.ok(a.seen[0].tools.some((t) => t.function.name === 'thought_of_user'));
  assert.strictEqual(m.stream.entries.filter((e) => e.kind === 'missed').length, 1, '空的不算');
  assert.match(m.missedPrompt(), /想起用户说的九十度/);
  assert.ok(m.cache.some((t) => t.text.includes('九十度') && t.origin === 'self'));

  const b = await scriptedModel(['想过']);
  await runTurn({ memory: m, cfg: b.cfg, message: '想我了没有', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  b.server.close();
  const last = b.seen[0].messages.at(-1).content;
  assert.ok(last.includes('事实记录') && last.includes('想起用户说的九十度'), '记录紧贴着这句话');
  assert.ok(!m.stream.entries.some((e) => e.text.includes('事实记录')), '不进经历流');
  const other = await scriptedModel(['嗯']);
  await runTurn({ memory: m, cfg: other.cfg, message: '今天天气不错', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  other.server.close();
  assert.ok(!other.seen[0].messages.at(-1).content.includes('事实记录'), '别的话不加');
  const c = await scriptedModel([['say', { text: '你忙完了吗[[断]]我写了点东西' }], ['rest', {}]]);
  await runMusing({ memory: m, cfg: c.cfg, emit() {}, speak() {}, signal: new AbortController().signal });
  c.server.close();
  assert.match(m.missedPrompt(), /主动找用户说话：你忙完了吗 我写了点东西/, '开口就算想到了');
  const sent = JSON.stringify(b.seen[0].messages);
  assert.ok(sent.includes('想起用户说的九十度') && b.seen[0].messages[0].content.includes('不要当场编'));
  assert.ok(!b.seen[0].tools.some((t) => t.function.name === 'thought_of_user'), '聊天时不能补记');
  assert.ok(replay(m.stream.entries, m.clock()).some((x) => x.content.includes('你想到了用户')));

  time.now += 8 * DAY;
  assert.match(m.missedPrompt(), /没有你想到用户的记录/, '太久以前的不算最近');
  assert.ok(new Memory(JSON.parse(JSON.stringify(m))).presence.open === false);
});

test('想到用户：念头提到用户或名字才自动算', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  m.plant('用户叫墨墨，喜欢爬山', ['墨墨']);
  m.plant('助手被命名为大肥鱼，我的名字叫大肥鱼', ['名字']);
  m.plant('用户叫我大肥鱼', ['名字']);
  assert.deepStrictEqual(m.userNames(), ['墨墨'], '不把自己的名字当成用户的');
  const said = new Memory();
  said.plant('我叫小明', ['名字'], { origin: 'user' });
  assert.deepStrictEqual(said.userNames(), ['小明'], '用户亲口说的第一人称算');
  const stray = new Memory();
  stray.plant('我叫大肥鱼', ['名字'], { origin: 'self' });
  assert.deepStrictEqual(stray.userNames(), [], '它自己说的第一人称不算');

  const count = () => m.stream.entries.filter((e) => e.kind === 'missed').map((e) => e.text);
  const run = async (steps) => {
    const s = await scriptedModel(steps);
    await runMusing({ memory: m, cfg: s.cfg, emit() {}, speak() {}, signal: new AbortController().signal });
    s.server.close();
  };
  await run([['jot', { text: '水温和研磨是耦合的' }], ['rest', { thought: '等待也是配方的一部分' }]]);
  assert.deepStrictEqual(count(), [], '和用户无关的不算');
  await run([['jot', { text: '墨墨去忙了，不知道忙完没有' }], ['rest', { thought: '下次问问用户喝什么豆子' }]]);
  assert.deepStrictEqual(count(), ['墨墨去忙了，不知道忙完没有', '下次问问用户喝什么豆子']);
});

test('在场：服务按页面连接记录，刷新不算离开', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'presence-'));
  const port = 17900 + Math.floor(Math.random() * 90);
  const accountId = '200';
  const child = spawn(process.execPath, ['server.js'], { cwd: path.join(__dirname, '..'), env: { ...process.env, ...TEST_DB.env, XQS_ORCA_CHAT: '0', GM_ACCOUNT_ID: accountId, MEMORY_DATA_DIR: dir, PORT: String(port), PRESENCE_GRACE_MS: '1000' } });
  const log = async () => (await TEST_DB.client.list(`gm_u${accountId}_log`, { prefix: 's.' })).flatMap((row) => row.data.rows).filter((e) => e.kind === 'presence').map((e) => e.text);
  const connect = () => new Promise((r) => { const req = http.get({ port, path: '/api/events', headers: { host: 'localhost' } }, (res) => { res.once('data', () => r(req)); }); });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', (code) => reject(new Error(`server exited ${code}`))); });
    const page = await connect();
    await wait(1300);
    assert.deepStrictEqual(await log(), ['用户上线了']);
    page.destroy();
    await wait(100);
    const again = await connect(); // 刷新
    await wait(1100);
    assert.deepStrictEqual(await log(), ['用户上线了'], '很快连回来不算关');
    again.destroy();
    await wait(2200);
    assert.deepStrictEqual(await log(), ['用户上线了', '用户下线了']);
  } finally {
    if (child.exitCode === null) child.kill('SIGTERM');
    await Promise.race([new Promise((resolve) => child.once('exit', resolve)), wait(6000)]);
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('本子：副标题和排版', async () => {
  const m = new Memory();
  const { piece } = m.writeNote({ title: '第一篇', subtitle: '一个副标题', text: '开头' });
  assert.strictEqual(piece.subtitle, '一个副标题');
  m.writeNote({ id: piece.id, subtitle: '想改掉', text: '接着写' });
  assert.strictEqual(piece.subtitle, '一个副标题', '已有的副标题不能改');
  const old = m.writeNote({ title: '第二篇', text: '正文' }).piece;
  m.writeNote({ id: old.id, subtitle: '后来补的', text: '更多' });
  assert.strictEqual(old.subtitle, '后来补的');
  assert.deepStrictEqual(m.bookPieces().map((p) => p.title), ['第一篇', '第二篇'], '按写下的先后');
  assert.ok(m.notebookPrompt().includes('（一个副标题）'));

  const { parseNote } = await import('../public/book.js');
  const types = parseNote('# 大\n\n一行\n第二行\n\n## 小\n> 引用一\n> 引用二\n---\n[[换页]]\n结尾 **粗**').map((b) => [b.type, b.text]);
  assert.deepStrictEqual(types, [
    ['heading', '大'], ['para', '一行\n第二行'], ['subheading', '小'], ['quote', '引用一\n引用二'],
    ['rule', undefined], ['break', undefined], ['para', '结尾 **粗**'],
  ]);
  assert.deepStrictEqual(parseNote('没有排版的旧文字').map((b) => b.type), ['para']);
  assert.deepStrictEqual(parseNote(''), []);
});

test('自己的时间：读过的路径变强，没用到的隧道、情绪和念头都不额外变化', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  const a = m.plant('手冲咖啡的水温', ['咖啡']);
  const b = m.plant('周末去爬山的路线', ['爬山']);
  const c = m.plant('养了一只橘猫', ['猫']);
  const d = m.plant('在学日语', ['日语']);
  m.tunnels = [];
  m.contacts = [];
  m._grow(a.id, b.id, 3, 3);
  m._grow(c.id, d.id, 3, 3); // 和读的那条不共用神经元，不受竞争影响
  m.tunnels.forEach((t) => delete t.grow);
  m.position = a.id;
  m.psyche.emotions = { 喜: 0.5 };
  m.jot('一个还没整理的念头', []);
  const activity = m.cache[0].activity;
  const tick = m.tick;
  const unused = { ...m._tunnel(c.id, d.id) };
  const s = await scriptedModel([['read_source', { id: b.id }], ['rest', {}]]);
  await runMusing({ memory: m, cfg: s.cfg, emit() {}, speak() {}, random: () => 0.5, signal: new AbortController().signal });
  s.server.close();
  const after = m._tunnel(c.id, d.id);
  assert.deepStrictEqual([after.length, after.width], [unused.length, unused.width], '没用到的隧道不磨损');
  assert.ok(m._tunnel(a.id, b.id).width > 3.4, '读过的路径变宽');
  assert.strictEqual(m.psyche.emotions.喜, 0.5, '情绪不额外回落');
  assert.strictEqual(m.cache[0].activity, activity, '念头不额外变淡');
  assert.strictEqual(m.tick, tick, '不算过了一轮对话');
  assert.strictEqual(m.usedTunnels.size, 0, '不带到下一轮');
  assert.strictEqual(m.readThisTurn.size, 0);
});

test('自己的时间：被用户打断时，已经写的留着并记下被打断；今天额度用完就歇下', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const stop = new AbortController();
  const a = await scriptedModel([['write', { title: '没写完', text: '写到一半' }], ['read_page', { url: 'http://127.0.0.1/' }]]);
  const go = (cfg, extra) => runMusing({ memory: m, cfg, emit(e) { if (e.type === 'action' && (e.text.startsWith('写到本子') || e.text.startsWith('写进图书馆'))) stop.abort(); }, speak() {}, signal: stop.signal, ...extra });
  const out = await go(a.cfg);
  a.server.close();
  assert.strictEqual(out.thought, null);
  assert.strictEqual(m.noteDetail('n1').text, '写到一半');
  assert.strictEqual(m.stream.entries.at(-1).kind, 'stopped');

  const n = new Memory();
  n.plant('喜欢手冲咖啡', ['咖啡']);
  n.noteMuse();
  const b = await scriptedModel([['rest', { thought: '算了' }]]);
  await runMusing({ memory: n, cfg: b.cfg, emit() {}, speak() {}, dailyLimit: 1, signal: new AbortController().signal });
  b.server.close();
  assert.deepStrictEqual(b.seen[0].tools.map((t) => t.function.name), ['rest'], '额度用完只能歇下');
});

test('读取：同样宽的隧道，近的比远的多，常读的比不读的多，都有上限', () => {
  const wide = (length) => {
    const m = new Memory();
    const here = m.plant('在这里', ['这里']);
    const there = m.plant('字'.repeat(9000), ['那里']);
    m.tunnels = [{ a: here.id, b: there.id, length, width: 2 }];
    m.position = here.id;
    return { m, there };
  };
  const near = wide(1);
  const far = wide(10);
  const nearOnce = near.m.read(near.there.id, 1).bandwidth;
  assert.ok(nearOnce > far.m.read(far.there.id, 1).bandwidth, '近的多');
  near.there.reads = 10;
  assert.ok(near.m.read(near.there.id, 1).bandwidth > nearOnce, '常读的多');
  near.m.tunnels[0].width = 10;
  assert.ok(near.m.read(near.there.id, 1).bandwidth <= RULES.fullBandwidth);
});

test('来源：用户的话、AI 的推测、网上的内容分开标；旧数据不乱猜', () => {
  const m = new Memory();
  m.hear('我养了一只橘猫叫年糕');
  assert.strictEqual(m.cache[0].origin, 'user');
  m.endTurn({ chatted: true });
  const said = Object.values(m.sources)[0];
  assert.ok(m.read(said.id).text.includes('用户说的'));

  const guess = m.jot('也许用户喜欢猫以外的宠物', [], { origin: 'self' });
  assert.ok(m.thoughtLine(guess).includes('我想的'));
  m.jot('也许用户喜欢猫以外的宠物', [], { origin: 'user' });
  assert.strictEqual(guess.origin, 'user', '用户亲口说了才升级');
  const told = m.jot('周末要去海边看日出', [], { origin: 'user' });
  m.jot('周末要去海边看日出', [], { origin: 'self' });
  assert.strictEqual(told.origin, 'user', '不会降级');

  const users = ['我养了一只橘猫叫年糕'];
  assert.strictEqual(m.checkOrigin('user', '用户养了一只橘猫，名字叫年糕', users), 'user');
  assert.strictEqual(m.checkOrigin('user', '用户小时候害怕打雷', users), 'self', '对不上用户的话就不算用户说的');
  assert.strictEqual(m.checkOrigin('web', '网上说猫怕黄瓜', users), 'web');

  const old = new Memory({ sources: { s1: { id: 's1', title: 'a', reads: 0, createdTick: 0, fragments: [
    { text: '我喜欢下雨', keywords: [], tick: 0 }, { text: '用户大概喜欢下雨', keywords: [], tick: 0 }, { text: '猜的', keywords: [], tick: 0, self: true },
  ] } }, tunnels: [], contacts: [] });
  old.inferOrigins(['跟你说，我喜欢下雨。']);
  assert.deepStrictEqual(old.group('s1').map((id) => old.sources[id].fragments[0].origin), ['user', undefined, 'self']);
  assert.ok(old.read('s1').text.includes('来源不明'));
});

test('来源：AI 把推测说成用户说的会被改回来，混合合并不算用户说的', async () => {
  const { runTurn } = require('../src/agent');
  const { server, cfg } = await scriptedModel([['remember', { text: '用户小时候害怕打雷', keywords: ['童年'], origin: 'user' }], '好']);
  const m = new Memory();
  await runTurn({ memory: m, cfg, message: '今天天气不错', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  const f = Object.values(m.sources).flatMap((x) => x.fragments).find((x) => x.text.includes('打雷'));
  assert.strictEqual(f.origin, 'self');

  const n = new Memory();
  const a = n.jot('用户说要去旅行', [], { origin: 'user' });
  const b = n.jot('可能想去南方看海', [], { origin: 'self' });
  n.consolidate({ memories: [{ text: '用户想去南方旅行', keywords: ['旅行'], from: [a.id, b.id] }], forget: [] }, [a, b]);
  assert.strictEqual(Object.values(n.sources)[0].fragments[0].origin, 'self');
});

// 端到端：模拟模型接口（OpenAI 和 Anthropic 两种格式）
function mockModel() {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      seen.push({ url: req.url, headers: req.headers, body });
      res.setHeader('content-type', 'application/json');
      const anthropic = req.url === '/v1/messages';
      const last = body.messages.at(-1);
      const done = last.role === 'tool' || Array.isArray(last.content) || !body.tools;
      if (anthropic) {
        res.end(JSON.stringify(done
          ? { content: [{ type: 'text', text: '记住了' }], stop_reason: 'end_turn' }
          : { content: [{ type: 'tool_use', id: 't1', name: 'remember', input: { text: '用户喜欢喝茶', keywords: ['茶'] } }], stop_reason: 'tool_use' }));
      } else {
        res.end(JSON.stringify({ choices: [{ message: done
          ? { role: 'assistant', content: '记住了' }
          : { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'remember', arguments: '{"text":"用户喜欢喝茶","keywords":["茶"]}' } }] } }] }));
      }
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, port: server.address().port })));
}

test('端到端：两种接口格式都能让 AI 种下记忆', async () => {
  const mock = await mockModel();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mem-'));
  const port = 17900 + Math.floor(Math.random() * 90);
  const child = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, ...TEST_DB.env, XQS_ORCA_CHAT: '0', GM_ACCOUNT_ID: '300', MEMORY_DATA_DIR: dir, PORT: String(port) },
  });
  await new Promise((r) => child.stdout.once('data', r));
  const base = `http://localhost:${port}`;
  const post = (p, b) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) });
  try {
    for (const [format, baseUrl] of [['deepseek', `http://127.0.0.1:${mock.port}/v1`], ['anthropic', `http://127.0.0.1:${mock.port}`]]) {
      await post('/api/config', { format, baseUrl, apiKey: 'test-key', model: 'mock' });
      const res = await post('/api/chat', { message: '我喜欢喝茶' });
      assert.strictEqual(res.status, 200);
      assert.strictEqual((await res.json()).reply, '记住了');
    }
    const graph = await (await fetch(`${base}/api/graph`)).json();
    const tea = graph.sources.find((s) => s.title === '茶');
    assert.ok(tea, 'AI 种下的记忆要在');
    const prompt = mock.seen.at(-1).body.system;
    assert.ok(JSON.stringify(mock.seen.at(-1).body.messages).includes('现在是'), 'AI 要知道现在的时间（接在最后）');
    assert.ok(!JSON.stringify(prompt).includes('现在是'), '系统提示不放会变的东西，前缀缓存才能命中');
    const lastTurn = JSON.stringify(mock.seen.at(-1).body.messages);
    assert.ok(lastTurn.includes('喜欢喝茶'), '第二次说起时记忆自动浮现');
    assert.ok(!/用户|数据源|隧道/.test(JSON.stringify(mock.seen.at(-1).body)), '它看到的是“对方”“记忆”，不是框架里的说法');
    assert.ok(!JSON.stringify(prompt).includes('喜欢喝茶'), '记忆不再预先放进系统提示，而是听到之后才冒出来');
    const all = await (await fetch(`${base}/api/export`)).json();
    assert.ok(JSON.stringify(all).includes('我喜欢喝茶'), '用户的话不靠 AI 也会留下');
    assert.strictEqual(mock.seen.at(-1).headers['x-api-key'], 'test-key');
    assert.ok(mock.seen.some((s) => s.headers.authorization === 'Bearer test-key'));

    const config = await (await fetch(`${base}/api/config`)).json();
    assert.ok(!JSON.stringify(config).includes('test-key'), '接口不能返回完整密钥');
    await post('/api/config', { format: 'openai', baseUrl: 'http://other.example', model: 'x' });
    assert.strictEqual((await (await fetch(`${base}/api/config`)).json()).hasKey, false, '换地址要清除旧密钥');

    const foreign = await fetch(`${base}/api/config`, { headers: { origin: 'https://evil.example' } });
    assert.strictEqual(foreign.status, 403);
  } finally {
    child.kill();
    mock.server.close();
  }
});

test('写入：自己说出口的话和一来一回的对话都会进思绪缓存，问题也留在对话经过里', () => {
  const { m } = timed();
  m.speak('我最喜欢的颜色是深蓝色。好的');
  const said = m.cache.filter((t) => t.origin === 'said');
  assert.deepStrictEqual(said.map((t) => t.text), ['我最喜欢的颜色是深蓝色。']);
  const ep = m.episode('你最喜欢什么颜色？', '深蓝色，像深夜的海');
  assert.strictEqual(ep.origin, 'talk');
  assert.match(ep.text, /用户：你最喜欢什么颜色？ ／ 我：深蓝色/);
  assert.strictEqual(m.episode('', '嗯'), null);
});

test('情绪天性：惊来得快去得快，其余退得一样快，为要紧的事起的退得慢；开心只冲淡一部分难过，可以又悲又喜', () => {
  const { m, time } = timed();
  m.feel({ 惊: 1, 悲: 1 });
  assert.strictEqual(m._e('惊'), 1);
  assert.strictEqual(m._e('悲'), 0.6, '悲来得慢');
  time.now += 2 * HOUR;
  m.elapse();
  assert.ok(m._e('惊') < 0.1 && m._e('悲') > 0.4, '惊很快退了，悲还在');
  const sad = m._e('悲');
  m.feel({ 喜: 1 });
  assert.ok(m._e('悲') < sad && m._e('悲') >= sad / 2, '开心冲淡难过，但只冲淡一部分');
  assert.ok(m.blends().some((b) => b.name === '又喜又悲'), '又悲又喜');
  const { m: plain, time: t1 } = timed();
  const { m: cared, time: t2 } = timed();
  plain.appraise('他走了', { feelings: { 悲: 0.8 }, about: '' });
  cared.psyche.cares = [{ text: '朋友', w: 0.8, n: 5, at: t2.now }];
  cared.appraise('他走了', { feelings: { 悲: 0.5 }, about: '朋友' });
  const [p0, c0] = [plain._e('悲'), cared._e('悲')];
  t1.now += 8 * HOUR; t2.now += 8 * HOUR;
  plain.elapse(); cared.elapse();
  assert.ok(cared._e('悲') / c0 > plain._e('悲') / p0, '在乎的事起的悲退得慢');
  const { m: mixed } = timed();
  mixed.feel({ 悲: 0.5, 怒: 0.5 });
  assert.deepStrictEqual(mixed.blends().map((b) => b.name), ['又怒又悲']);
  assert.match(mixed.psychePrompt(), /又怒又悲/);
});

test('心境：情绪慢慢积成底色，自己回到平和，睡一觉缓和；心情好时更容易高兴，也更容易想起开心的事', () => {
  const { m, time } = timed();
  for (let i = 0; i < 5; i++) m.feel({ 喜: 1 });
  const good = m.psyche.mood;
  assert.ok(good > 0.3, String(good));
  time.now += 36 * HOUR;
  m.elapse();
  assert.ok(Math.abs(m.psyche.mood - good / 2) < 0.02, '一天半回落一半');
  const before = m.psyche.mood;
  m.endSleep();
  assert.ok(m.psyche.mood < before, '睡一觉缓和');
  const { m: up } = timed();
  const { m: down } = timed();
  up.psyche.mood = 0.6;
  down.psyche.mood = -0.6;
  up.feel({ 喜: 0.4 });
  down.feel({ 喜: 0.4 });
  assert.ok(up._e('喜') > down._e('喜'), '心情好时更容易高兴');
  const happy = up.plant('和朋友去海边玩', ['海边'], { emotion: { name: '喜', value: 0.8 } });
  const sad = up.plant('海边丢了钱包', ['海边'], { emotion: { name: '悲', value: 0.8 } });
  assert.ok(up._moodFit(happy) > 1 && up._moodFit(sad) < 1);
});

test('感受由它自己判断：没有判断就没有感受；规则不替它规定被夸、被骂、没人来、想不起来、累了该有什么感受', () => {
  const { m, time } = timed();
  assert.strictEqual(m.appraise('画得很好，谢谢你').length, 0, '没有它自己的判断，规则不替它高兴');
  assert.strictEqual(m._e('喜'), 0);
  const cold = m.appraise('你好笨', { feelings: {}, about: '' });
  assert.strictEqual(cold.length, 0, '它没感觉，就没有感受');
  const felt = m.appraise('你好笨', { feelings: { 怒: 0.5 }, why: '觉得被看扁了', about: '被人看扁' });
  assert.ok(m._e('怒') > 0 && felt[0].why === '觉得被看扁了');
  m.endTurn({ chatted: true });
  m.psyche.emotions = {};
  time.now += 3 * DAY;
  m.elapse();
  assert.strictEqual(m._e('孤单'), 0, '没人来不会自动孤单');
  assert.strictEqual(m._e('无聊'), 0, '闲着不会自动无聊');
  m._addTip('s1', '那个');
  assert.strictEqual(m._e('怒'), 0, '想不起来不会自动烦');
  m.inner.pressure = () => 1.6;
  m.endTurn({ chatted: true });
  assert.strictEqual(m._e('怒'), 0, '困了不会凭空生气');
  m.feel({ 怒: 0.3 });
  const tired = m._e('怒');
  const { m: fresh } = timed();
  fresh.feel({ 怒: 0.3 });
  assert.ok(tired > fresh._e('怒'), '但困了时，有了难受会更猛');
  assert.match(m.presencePrompt(), /用户上次和你说话是/, '它知道用户多久没来，孤不孤单由它自己觉得');
});

test('在乎：它为什么动了情就用自己的话记下；常为它动情就更在乎，越在乎感受越强；很久不碰就淡', () => {
  const { m, time } = timed();
  m.appraise('我画完了', { feelings: { 喜: 0.3 }, about: '用户分享自己画的画' });
  const c = m.psyche.cares.find((x) => x.text === '用户分享自己画的画');
  assert.ok(c && c.w > 0.5, '记下了，在乎一点');
  const w1 = c.w;
  for (let i = 0; i < 4; i++) { time.now += DAY; m.elapse(); m.appraise('又画了一张', { feelings: { 喜: 0.3 }, about: '用户分享自己画的画' }); }
  assert.ok(c.w > w1, '常常为它动情，更在乎了');
  assert.ok(c.v > 0, '多半让它好受');
  m.psyche.emotions = {};
  const { m: other } = timed();
  other.appraise('又画了一张', { feelings: { 喜: 0.3 }, about: '用户分享自己画的画' });
  m.psyche.habit = {};
  m.appraise('又画了一张', { feelings: { 喜: 0.3 }, about: '用户分享自己画的画' });
  assert.ok(m._e('喜') > other._e('喜'), '越在乎，同样的事感受越强');
  assert.match(m.psychePrompt(), /用户分享自己画的画/);
  const before = c.w;
  time.now += 90 * DAY;
  m.elapse();
  assert.ok(c.w < before / 2, '很久不碰就淡了');
  assert.deepStrictEqual(m.snapshot().psyche.cares[0].text, '用户分享自己画的画');
});
test('想起一段带情绪的往事，那份情绪被唤起一点', () => {
  const m = new Memory();
  m.plant('小时候养的狗走丢了', ['狗'], { emotion: { name: '悲', value: 1 } });
  assert.strictEqual(m._e('悲'), 0);
  m.surface('我想起小时候养的狗');
  assert.ok(m._e('悲') > 0);
});

test('压着：它自己决定不流露的难受，积在心里慢慢散；积多了会漏出来', () => {
  const { m, time } = timed();
  m.feel({ 怒: 1 }, { hold: true });
  const held = m.psyche.pent['怒'];
  assert.ok(m._e('怒') < held, '露出来的比压着的少');
  assert.match(m.psychePrompt(), /心里压着/);
  m.feel({ 喜: 1 }, { hold: true });
  assert.ok(!m.psyche.pent['喜'], '好受的不用压');
  const { m: open } = timed();
  open.feel({ 怒: 1 });
  assert.ok(!open.psyche.pent['怒'], '不藏就不压');
  time.now += 72 * HOUR;
  m.elapse();
  const pent = m.psyche.pent['怒'];
  assert.ok(Math.abs(pent - held / 2) <= 0.02, '三天才散一半');
  assert.strictEqual(m.leak(() => 0.99), null, '这次没漏');
  m.psyche.pent['悲'] = 0.6;
  const leaked = m.leak(() => 0);
  assert.strictEqual(leaked.name, '悲');
  assert.ok(m._e('悲') >= 0.36 && m.psyche.pent['悲'] < 0.6);
  assert.ok(m.drainEvents().some((e) => e.rule === '漏出'));
});
test('反刍：又忧又悲时，空闲里一遍遍想同一件难受的事，越想越清楚越难受；聊到别的或睡一觉能打断', () => {
  const { m } = timed();
  const sad = m.plant('被朋友误会了', ['误会'], { emotion: { name: '悲', value: 0.9 } });
  m.plant('今天的晚饭', ['晚饭'], { emotion: { name: '喜', value: 0.1 } });
  m.feel({ 悲: 1, 忧: 1 });
  let first = null;
  for (let i = 0; i < 20 && !m.psyche.rumination; i++) first = m.drift(() => 0.01);
  assert.strictEqual(m.psyche.rumination, sad.id, '开始反刍那件难受的事');
  const f = sad.fragments[0];
  const recalls = f.recalls;
  const grief = m._e('悲');
  const again = m.drift(() => 0.01);
  assert.ok(again.ruminating && again.items[0].id === sad.id, '又想起这件事');
  assert.ok(f.recalls > recalls, '反刍算真的在想，越想越清楚');
  assert.ok(m._e('悲') >= grief, '也越难受');
  assert.match(m.psychePrompt(), /总忍不住想起「误会」/);
  m.surface('今天的晚饭吃什么', () => 0);
  assert.strictEqual(m.psyche.rumination, null, '聊到别的被打断');
  m.psyche.rumination = sad.id;
  m.endSleep();
  assert.strictEqual(m.psyche.rumination, null, '睡一觉打断');
  assert.ok(first);
});

// ---------- 学习 ----------

/** 一来一回：它怎么回答，用户下一句怎么反应。 */
// 测试里代替模型说出它的感受（真实运行时由它自己判断）
function standIn(text) {
  if (/谢谢|太好了|做得好/.test(text)) return { feelings: { 喜: 0.8 }, about: '用户说谢谢' };
  if (/错|不对/.test(text)) return { feelings: { 内疚: 0.3, 悲: 0.2 }, about: '被说弄错了', corrected: true };
  return { feelings: {} };
}
function exchange(m, reply, reaction, heard = '帮我看看这个', judged = standIn(reaction)) {
  const thought = m.episode(heard, reply);
  m.act(reply, thought, heard);
  return m.appraise(reaction, judged);
}

test('后果：做法换来的反应修正预期，差得越多改得越多；够明确、分在几天才在睡前学成心得，连到学来的那几次', async () => {
  const { m, time } = timed();
  exchange(m, '好的。', '谢谢，太好了');
  const short = m.learning.acts.short;
  assert.ok(short.v > 0 && short.n === 1, '被夸了，预期往好的方向挪');
  const first = short.v;
  exchange(m, '行。', '谢谢');
  assert.ok(short.v - first < first, '意料之中的事学到得少');
  exchange(m, '嗯。', '做得好');
  assert.strictEqual(m.lessonBatch().length, 0, '都在同一天，可能只是巧合');
  time.now += DAY;
  for (let i = 0; i < 2; i++) exchange(m, '好。', '谢谢');
  m.processAwake();
  const [item] = m.lessonBatch();
  assert.strictEqual(item.key, 'short');
  assert.strictEqual(item.sign, 1);
  const { runSleep } = require('../src/sleep');
  await runSleep({ memory: m, cfg: null, emit() {}, save() {}, signal: new AbortController().signal });
  const lesson = m._learned('lesson')[0];
  assert.ok(lesson, '睡一觉学成心得');
  assert.match(lesson.f.text, /简短地回答.*好受/);
  assert.ok(lesson.f.confidence >= 0.5);
  assert.ok(m.tunnels.some((t) => t.a === lesson.s.id || t.b === lesson.s.id), '连到它是从哪学来的');
  assert.match(m.learningPrompt(), /简短地回答/);
  assert.strictEqual(m.lessonBatch().length, 0, '学过的不重复学');
  // 后来又对不上了：心得不灵了
  for (let i = 0; i < 6; i++) exchange(m, '好。', '你错了，不对');
  assert.ok(lesson.f.outdated, '后果变了，心得不灵了');
  assert.doesNotMatch(m.learningPrompt(), /简短地回答的时候/);
});

test('后果：没有反应就学不到；只有紧接着的那句算；隔太久不算', () => {
  const { m, time } = timed();
  exchange(m, '好的。', '今天天气怎么样');
  assert.deepStrictEqual(m.learning.acts, {}, '没有夸也没有骂，看不出后果');
  m.act('好的。');
  m.appraise('嗯');
  m.appraise('谢谢');
  assert.deepStrictEqual(m.learning.acts, {}, '隔了一句的反应不算这句的后果');
  m.act('好的。');
  time.now += 7 * HOUR;
  m.appraise('谢谢');
  assert.deepStrictEqual(m.learning.acts, {}, '隔太久不算');
});

test('意外：后果和预期差得多就惊讶好奇，那一来一回记得更牢；意料之中的不会', () => {
  const { m } = timed();
  for (let i = 0; i < 6; i++) exchange(m, '好。', '谢谢');
  const expectedFelt = exchange(m, '好。', '谢谢');
  assert.ok(!expectedFelt.some((f) => f.why === '出乎意料'), '意料之中');
  const before = m._e('惊');
  const felt = exchange(m, '好。', '你搞错了，不对', '这个是什么？');
  assert.ok(felt.some((f) => f.why === '出乎意料'), '本以为会被肯定，结果碰了壁');
  assert.ok(m._e('惊') > before, '预料错了会一惊');
  const t = m.cache.find((x) => x.text.includes('这个是什么'));
  assert.ok(t.surprise > 0.3, '那一来一回带着意外');
  const home = m._settle(t);
  const plain = m.plant('另一件平常的事', ['平常'], { emotion: null });
  assert.ok(home.fragments[0].stability > plain.fragments[0].stability, '意外的事记得更牢');
});

test('信念：把握随证据挪，差得多挪得多，一轮只算一次；越确信被推翻越吃惊，太低就动摇', () => {
  const { m } = timed();
  const r = m.believe('用户周末一般比较闲', 'think');
  assert.ok(r.fresh && r.confidence === 0.3);
  assert.strictEqual(m.believe('用户周末一般比较闲', 'support').note, '这一轮已经算过了');
  assert.strictEqual(m.believe('月亮是奶酪做的', 'against').ok, false, '没有的看法谈不上被推翻');
  let c = 0.3;
  for (let i = 0; i < 8; i++) {
    m.endTurn();
    const next = m.believe('用户周末一般比较闲', 'support').confidence;
    assert.ok(next > c, '支持的证据推高把握');
    c = next;
  }
  assert.ok(c < 1, '永远到不了十足把握');
  m.endTurn();
  const surprise = m._e('惊');
  m.believe('用户周末一般比较闲', 'against');
  assert.ok(m._e('惊') > surprise, '很确信的事被推翻，吃了一惊');
  for (let i = 0; i < 12; i++) { m.endTurn(); m.believe('用户周末一般比较闲', 'against'); }
  const belief = m._learned('belief')[0].f;
  assert.ok(belief.doubted, '把握太低，动摇了');
  assert.match(m.learningPrompt(), /现在拿不准了：\n- 用户周末一般比较闲/);
});

test('空缺：被问住还承认不知道、被指出弄错，留下空缺；它让人好奇，查到或听到相关的就补上，自己的话不算', () => {
  const { m } = timed();
  m.act('这个我不知道。', null, '量子纠缠是什么？');
  const gap = m._learned('gap')[0];
  assert.ok(gap && gap.f.open, '留下一个空缺');
  m.act('我也不知道。', null, '量子纠缠是什么啊？');
  assert.strictEqual(m._learned('gap').length, 1, '同一件事不重复留');
  assert.match(m.learningPrompt(), /还没弄明白的事：\n- 不知道：量子纠缠是什么/);
  m.plant('我猜量子纠缠是一种很玄的东西', ['量子'], { origin: 'self' });
  assert.ok(gap.f.open, '自己瞎猜不算补上');
  m.plant('量子纠缠是两个粒子的状态相互关联', ['量子', '物理'], { origin: 'web' });
  assert.ok(!gap.f.open, '查到了就补上了');
  assert.ok(m._tunnel(gap.s.id, gap.f.filledBy), '连到补上它的那件事');
  m.appraise('你记错了，我说的是周三', null);
  assert.ok(m._learned('gap').some(({ f }) => f.text.startsWith('弄错过')));
});

test('空缺：空闲时没弄明白的事更容易冒出来', () => {
  const { m } = timed();
  for (const x of ['晚饭', '散步', '下雨', '看书', '洗衣服']) m.plant(`今天${x}`, [x]);
  m.act('不知道。', null, '黑洞会蒸发吗？');
  const gap = m._learned('gap')[0].s.id;
  let hits = 0;
  for (let i = 0; i < 60; i++) {
    m.psyche.rumination = null;
    const r = m.drift(() => (i + 0.5) / 60);
    if (r.items[0] && r.items[0].id === gap) hits++;
  }
  assert.ok(hits / 60 > 1 / 6, `空缺冒出来得比平均多（${hits}/60）`);
});

test('自我：别人说的、自己说的，睡前沉淀成自我认识；一致的再来一次就算印证', async () => {
  const { m, time } = timed();
  time.now += 1000;
  m.appraise('你真啰嗦');
  m.record('said', '我其实是个很怕冷场的人');
  const ev = m.selfEvidence();
  assert.deepStrictEqual(ev.heard, ['你真啰嗦']);
  assert.ok(ev.said[0].startsWith('我其实是个很怕冷场'));
  const { runSleep } = require('../src/sleep');
  await runSleep({ memory: m, cfg: null, emit() {}, save() {}, signal: new AbortController().signal });
  const self = m._learned('self');
  assert.strictEqual(self.length, 1);
  assert.strictEqual(self[0].f.text, '别人说我真啰嗦');
  time.now += 1000;
  assert.deepStrictEqual(m.selfEvidence(), { heard: [], said: [], foresaw: [], agency: [] }, '反思过的不再算');
  time.now += DAY;
  const before = self[0].f.confidence;
  m.knowSelf('别人说我真啰嗦');
  assert.ok(self[0].f.confidence > before, '又印证了一次');
  assert.strictEqual(m._learned('self').length, 1);
});

test('不会变老：活得再久，新记忆一样稳，用到的隧道一样加强', () => {
  const { m, time } = timed();
  const young = m.plant('小时候的事', ['小时候'], { emotion: null }).fragments[0].stability;
  const a = m.plant('甲甲甲', ['甲']);
  const b = m.plant('乙乙乙', ['乙']);
  const t = m._tunnel(a.id, b.id) || m._grow(a.id, b.id, 8, 2);
  time.now += 400 * DAY;
  const later = m.plant('长大后的事', ['长大'], { emotion: null }).fragments[0].stability;
  assert.strictEqual(later, young, '新记忆不会因为年纪更稳');
  t.width = 2;
  t.lastUsed = null;
  m._use(t, RULES.use);
  const oldGain = t.width - 2;
  const { m: baby } = timed();
  const x = baby.plant('甲甲甲', ['甲']);
  const y = baby.plant('乙乙乙', ['乙']);
  const u = baby._tunnel(x.id, y.id) || baby._grow(x.id, y.id, 8, 2);
  u.width = 2;
  u.length = t.length;
  u.lastUsed = null;
  baby._use(u, RULES.use);
  assert.ok(Math.abs((u.width - 2) - oldGain) < 1e-6, '加强多少不看年纪');
  assert.strictEqual(m.plasticity, undefined);
});

test('学来的东西：快照里分得出种类和把握，不参与总结', () => {
  const { m } = timed();
  m.believe('用户喜欢猫', 'think');
  m.act('不知道。', null, '猫为什么呼噜？');
  const snap = m.snapshot();
  const kinds = snap.sources.filter((s) => s.kind).map((s) => s.kindName).sort();
  assert.deepStrictEqual(kinds, ['信念', '空缺'].sort());
  assert.strictEqual(snap.learned.belief, 1);
  assert.strictEqual(snap.sources.find((s) => s.kind === 'belief').confidence, 0.3);
  assert.ok(!m.schemaBatch().flat().some((f) => f.kind));
});

// ---------- 脑区、活跃度、空壳 ----------

test('脑区：新内容按职责长在该在的区；同一区里的隧道走起来更短', () => {
  const { m } = timed();
  const told = m.plant('用户说周末去爬山', ['爬山'], { origin: 'user' });
  const web = m.plant('网上说富士山海拔 3776 米', ['富士山'], { origin: 'web' });
  const seen = m.plant('图片里是一只橘猫', ['猫'], { origin: 'image' });
  const scary = m.plant('差点被车撞到', ['车'], { emotion: { name: '恐', value: 0.9 } });
  const guess = m.plant('我猜用户喜欢安静', ['安静'], { origin: 'self' });
  assert.deepStrictEqual([told, web, seen, scary, guess].map((s) => s.region), ['hippocampus', 'hippocampus', 'hippocampus', 'hippocampus', 'hippocampus'], '新经历一律先进海马；情绪不决定位置');
  assert.strictEqual(m.plant('爬山前要热身', ['热身'], { semantic: true }).region, 'temporal', '总结出的常识在颞叶');
  m.believe('用户是个夜猫子', 'think');
  assert.strictEqual(m._learned('belief')[0].s.region, 'prefrontal');
  const a = m.plant('第一次爬泰山', ['泰山']);
  const b = m.plant('第一次爬华山', ['华山']);
  const c = m.plant('华山很险', ['华山险'], { semantic: true });
  m.tunnels = [];
  m._grow(a.id, b.id, 6, 2);
  m._grow(a.id, c.id, 6, 2);
  for (const t of m.tunnels) delete t.grow;
  const near = Object.fromEntries(m._neighbors(a.id).map((n) => [n.to, n.length]));
  assert.ok(near[b.id] < near[c.id], '同区的近，跨区的远');
});

test('空壳：内容全忘了神经元也不消失；同一区里再来新的事，先装进空壳', () => {
  const { m, time } = timed();
  const old = m.plant('小时候养过一条金鱼', ['金鱼']);
  m.plant('别的事', ['别的']);
  time.now += 400 * DAY;
  for (const s of Object.values(m.sources)) if (s !== old) s.fragments.forEach((f) => { f.lastUsed = time.now; });
  m.elapse();
  assert.strictEqual(old.fragments.length, 0);
  assert.strictEqual(old.title, '（空壳）');
  assert.strictEqual(old.was, '金鱼');
  assert.ok(m.snapshot().sources.find((s) => s.id === old.id).shell);
  assert.ok(!m.map().includes(old.id), '空壳不在 AI 的地图上');
  for (let i = 0; i < 20; i++) assert.ok(!m.drift(() => i / 20).items.some((x) => x.id === old.id), '空壳不会走神冒出来');
  const count = Object.keys(m.sources).length;
  const fresh = m.plant('今天学会了做蛋炒饭', ['蛋炒饭']);
  assert.strictEqual(fresh.id, old.id, '装进了空壳');
  assert.strictEqual(Object.keys(m.sources).length, count, '没有多长一个');
  assert.ok(m.drainEvents().some((e) => e.rule === '重用'));
  const web = m.plant('网上说蛋炒饭要用隔夜饭', ['隔夜饭'], { origin: 'web' });
  assert.notStrictEqual(web.id, old.id);
});

test('活跃度：用一次亮一点，不用就慢慢暗下去；越活跃越容易被一句话点亮', () => {
  const { m, time } = timed();
  const b = m.plant('学钢琴', ['钢琴']);
  const a = m.plant('学吉他', ['吉他']);
  assert.strictEqual(m._vigor(a), 1);
  time.now += 7 * DAY;
  assert.ok(Math.abs(m._vigor(a) - 0.5) < 0.01, '一周暗一半');
  m.read(a.id);
  assert.ok(m._vigor(a) > m._vigor(b), '用过的更亮');
  const lit = (s) => m._seedFromText(new Set(['吉他', '钢琴'])).get(s.id) || 0;
  time.now += 1;
  const [x, y] = [lit(a), lit(b)];
  assert.ok(x > y, `活跃的更容易被点亮（${x} > ${y}）`);
});

test('搬家：职责变了，睡觉时在该在的区长出新的一份；旧的那份还在原处慢慢沉默，中间留一条老路', () => {
  const { m } = timed();
  const known = m.plant('量子纠缠和距离无关', ['量子'], { semantic: true });
  m.act('不知道。', null, '量子纠缠是什么？');
  const gap = m._learned('gap')[0];
  assert.strictEqual(gap.s.region, 'prefrontal', '还没弄明白的在前额叶');
  m.plant('量子纠缠是两个粒子的状态相互关联', ['量子'], { origin: 'web' });
  assert.ok(!gap.f.open, '补上了');
  m.drainEvents();
  m.endSleep();
  const moved = m.drainEvents().filter((e) => e.rule === '搬家');
  assert.strictEqual(moved.length, 1);
  const { from, to } = moved[0];
  assert.strictEqual(from, gap.s.id);
  assert.strictEqual(m.sources[to].region, 'temporal', '弄明白了，变成知识');
  assert.ok(m.sources[to].fragments.includes(gap.f), '内容在新的那份里接着长');
  assert.strictEqual(m.sources[from].copyOf, to, '旧的那份还在，慢慢沉默');
  assert.strictEqual(m.sources[from].fragments[0].text, gap.f.text);
  assert.ok(m._fadeSpeed(m.sources[from]) > m._fadeSpeed(m.sources[to]), '旧的那份褪得快');
  assert.ok(!m._seedFromText(new Set(['量子'])).has(from), '旧的那份很难再被想起');
  assert.ok(m._tunnel(from, to) && m._tunnel(from, to).width >= 4, '中间留一条粗的老路');
  assert.ok(m._tunnel(to, known.id), '和新区里相似的连上');
  m.endSleep();
  assert.ok(!m.drainEvents().some((e) => e.rule === '搬家'), '到了该在的地方就不再搬');
});

test('沉默的旧副本：不在地图上，不浮现，新的事不贴着它长、不连向它', () => {
  const { m, time } = timed();
  m.plant('网上说量子纠缠和距离无关', ['量子'], { origin: 'web' });
  m.act('不知道。', null, '量子纠缠是什么？');
  const gap = m._learned('gap')[0];
  m.plant('量子纠缠是两个粒子的状态相互关联', ['量子'], { origin: 'web' });
  m.endSleep();
  const copy = m.sources[gap.s.id];
  assert.ok(copy.copyOf, '留下了旧副本');
  assert.ok(!m.map().includes(copy.id), '不在地图上');
  m.position = copy.copyOf;
  assert.ok(!m.surface('量子纠缠是什么').items.some((i) => i.id === copy.id), '不浮现（老路连着也不行）');
  time.now += 60e3;
  const fresh = m.plant('还没弄明白：量子纠缠是什么', ['量子']);
  assert.ok(!m.group(fresh.id).includes(copy.id), '新的事不贴着它长');
  assert.ok(!m._tunnel(fresh.id, copy.id), '也不连向它');
});

test('刻意练习：它自己挑想记牢的事；隔开几天练才算数，练够了睡一觉成了不用想就会；想记住的睡觉时优先回放；可以不练', () => {
  const { m, time } = timed();
  const s = m.plant('吉他 C 和弦：一弦空、二弦一品、四弦二品、五弦三品', ['吉他', '和弦']);
  m.plant('别的事', ['别的']);
  const f = s.fragments[0];
  for (let i = 0; i < 5; i++) m.practice(s.id, { why: '想学吉他' });
  assert.strictEqual(f.practiceDays, 1, '同一天练很多次只算一天');
  assert.match(m.practicePrompt(), /想学吉他.*还很生，今天练过了/);
  for (let d = 0; d < 7; d++) { time.now += DAY; m.practice(s.id); m.practice(s.id); m.endSleep(); }
  assert.ok(f.skill, '在很多个不同的日子里练过，睡一觉就熟了');
  assert.ok(!f.practice, '练熟了就不用再刻意练');
  assert.match(m.skillPrompt(), /C 和弦/);
  assert.strictEqual(m.practice(s.id).skill, true);
  const t = m.plant('日语：ありがとう 是谢谢', ['日语']);
  m.practice(t.id, { why: '旅行用' });
  m.practice(t.id, { stop: true });
  assert.ok(!t.fragments[0].practice && m.practicePrompt() === '（没有）', '不想练了就放下');
  const { m: n, time: t2 } = timed();
  const a = n.plant('想记住的事一', ['甲']);
  const b = n.plant('想记住的事二', ['乙']);
  const c = n.plant('无所谓的事', ['丙']);
  t2.now += 10 * 60e3; n._excite(a); t2.now += 10 * 60e3; n._excite(b); t2.now += 10 * 60e3; n._excite(c);
  for (const x of [a, b]) x.fragments[0].practice = { since: t2.now, why: '' }; // 不挑的话，最近的 b、c 会先被放
  n.tunnels = [];
  const tab = n._grow(a.id, b.id, 6, 3); const tbc = n._grow(b.id, c.id, 6, 3);
  for (const x of [tab, tbc]) delete x.grow;
  const was = SLEEP_MAX.replayMax; SLEEP_MAX.replayMax = 2;
  const replayed = n._replay(0);
  SLEEP_MAX.replayMax = was;
  assert.ok(replayed.has(tab) && !replayed.has(tbc), '挤的时候，想记住的那件先被回放');
});

// ---------- 说话 ----------

test('说话：一开始就像人；量用户说话的样子，一句改不了多少；越熟越往用户靠', () => {
  const { m, time } = timed();
  const { HUMAN } = require('../src/voice');
  assert.match(HUMAN, /短、清楚/);
  assert.doesNotMatch(HUMAN, /AI|客服|助手/, '不提它本来就不会想到的东西');
  assert.match(m.voicePrompt(), /还没怎么聊过/);
  assert.match(m.voicePrompt(), /你和用户：刚认识/);
  for (let i = 0; i < 5; i++) m.listen('哈哈好的');
  assert.match(m.voicePrompt(), /话很短/);
  assert.match(m.voicePrompt(), /哈哈/);
  const laugh = m.voice.avg.laugh;
  m.listen('请问您能详细地解释一下这个问题的来龙去脉吗？我想认真了解一下。');
  assert.ok(m.voice.avg.laugh < laugh && m.voice.avg.laugh > 0.5, '一句话改不了多少');
  const early = m.closeness();
  for (let d = 0; d < 20; d++) { time.now += DAY; for (let i = 0; i < 10; i++) m.listen('嗯嗯'); }
  assert.ok(m.closeness() > early + 0.3, '聊的日子多了就熟了');
  assert.doesNotMatch(m.voicePrompt(), /你和用户：刚认识/);
});

test('发育：海马、杏仁核、纹状体天生就有；其余的区第一个神经元出现时才从连着的区旁边长出来；顺序随经历', () => {
  const { m } = timed();
  assert.deepStrictEqual(Object.keys(m.development.regions), ['hippocampus', 'amygdala', 'striatum'], '天生的原型区');
  const first = m.plant('用户说周末去爬山', ['爬山'], { origin: 'user' });
  assert.strictEqual(m.development.regions.hippocampus.from, null, '第一个区没有从哪长出来');
  m.position = first.id;
  m.plant('爬山要带护膝', ['爬山', '护膝'], { semantic: true });
  assert.deepStrictEqual(m.development.regions.temporal, { order: 3, from: 'hippocampus', at: m.clock() });
  assert.ok(m.drainEvents().some((e) => e.rule === '发育'));
  m.plant('护膝要选软的', ['护膝'], { semantic: true });
  assert.strictEqual(Object.keys(m.development.regions).length, 4, '同一个区不会再长一次');
  const snap = m.snapshot();
  assert.strictEqual(snap.regions.temporal.from, 'hippocampus');
  assert.ok(!Number.isFinite(snap.regions.cingulate.order), '没长出来的区没有位置');
  const restored = new Memory(JSON.parse(JSON.stringify(m)));
  assert.deepStrictEqual(restored.development, m.development, '发育记录保存下来');
  const { m: other } = timed();
  other.believe('明天会下雨', 'think');
  other.plant('地球是圆的', ['地球'], { semantic: true });
  assert.ok(other.development.regions.prefrontal.order < other.development.regions.temporal.order, '经历不同，先长出来的区就不同');
});

test('去睡觉：用户让它睡，它自己调用 go_to_sleep，这句说完才睡；自由时间里没有这个工具', async () => {
  const { runTool: run, TOOLS: all } = require('../src/agent');
  const { m } = timed();
  let asked = 0;
  const ctx = { memory: m, emit: () => {}, onSleep: () => { asked++; } };
  const out = JSON.parse(await run(ctx, { name: 'go_to_sleep', args: {} }, []));
  assert.ok(out.ok);
  assert.strictEqual(asked, 1);
  await assert.rejects(run({ memory: m, emit: () => {} }, { name: 'go_to_sleep', args: {} }, []), /睡不了/);
  assert.ok(all.some((t) => t.name === 'go_to_sleep'));
  const src = require('fs').readFileSync(require('path').join(__dirname, '../src/musing.js'), 'utf8');
  assert.ok(!/FREE_TOOL_NAMES = \[[^\]]*go_to_sleep/.test(src));
});

// ---------- 心理：需要、习惯、身体、冲动、人格、信任、感染、软化 ----------

test('习惯化与敏感化：同时在走，看强度不看好坏：不强烈的越来越淡（好受难受都一样），够强烈的越来越敏感；隔几天慢慢恢复', () => {
  const { m, time } = timed();
  const series = (text, feelings, about) => {
    const out = [];
    const name = Object.keys(feelings)[0];
    for (let i = 0; i < 3; i++) {
      m.psyche.emotions = {};
      m.psyche.cares = [];
      m.appraise(text, { feelings, about });
      out.push(m._e(name));
    }
    return out;
  };
  const joy = series('你真棒', { 喜: 0.4 }, '被夸');
  assert.ok(joy[0] > joy[1] && joy[1] > joy[2], `一次比一次淡：${joy}`);
  const sad = series('你真笨', { 悲: 0.3 }, '被骂');
  assert.ok(sad[2] < sad[0], `不强烈的难受也会习惯：${sad}`);
  const scared = series('砰！', { 恐: 0.9 }, '巨响');
  assert.ok(scared[2] > scared[0], `够强烈的越来越敏感：${scared}`);
  time.now += 30 * DAY;
  m.elapse();
  assert.ok(!m.psyche.habit['被夸'] || m.psyche.habit['被夸'].n < 0.2, '隔久了恢复');
});
test('身体：累了难受的情绪来得更猛；核心感受分好受难受和激动平静', () => {
  const fresh = new Memory();
  const tired = new Memory();
  tired.inner.awake = 24 * HOUR; // 醒了一整天
  fresh.feel({ 怒: 0.3 });
  tired.feel({ 怒: 0.3 });
  assert.ok(tired._e('怒') > fresh._e('怒'), '累了更烦躁');
  assert.ok(tired._energy() < fresh._energy());
  fresh.feel({ 喜: 0.8 });
  assert.strictEqual(fresh.coreAffect().text, '兴奋');
  const low = new Memory();
  low.feel({ 悲: 0.8 });
  assert.strictEqual(low.coreAffect().text, '低落、没劲');
});

test('感染：它觉得用户此刻是什么情绪，那份情绪传过来一点，越熟传得越多', () => {
  const stranger = new Memory();
  const close = new Memory();
  close.voice.days = Array.from({ length: 60 }, (_, i) => `d${i}`);
  close.voice.turns = 1000;
  const f1 = stranger.appraise('今天好难过', { feelings: {}, userFeels: { 悲: 0.8 } });
  close.appraise('今天好难过', { feelings: {}, userFeels: { 悲: 0.8 } });
  assert.ok(f1.some((f) => f.why === '被用户的情绪感染'));
  assert.ok(close._e('悲') > stranger._e('悲') && stranger._e('悲') > 0);
});

test('旧的性格轴、需要、信任都收进 legacy，不再参与规则；性格面板显示它自己认出的“我……”和习惯', () => {
  const m = new Memory({ psyche: { traits: { 懒惰: -0.41 }, big5: { C: -0.41 }, needs: { 认可: 0.2 }, trust: 0.3 } });
  assert.ok(!('big5' in m.psyche) && !('needs' in m.psyche) && !('trust' in m.psyche) && !('traits' in m.psyche));
  assert.strictEqual(m.psyche.legacy.big5.C, -0.41);
  assert.strictEqual(m.psyche.legacy.trust, 0.3);
  m.knowSelf('我说话喜欢绕弯子');
  for (let i = 0; i < 3; i++) m.act('好的。');
  const p = m.snapshot().psyche;
  assert.ok(!p.traits && !p.needs);
  assert.strictEqual(p.self[0].text, '我说话喜欢绕弯子');
  assert.strictEqual(p.habits[0].name, '简短地回答');
});
test('再巩固：睡一觉不会自己变轻；平静时想起难受的事，难受轻一点、打开改写窗口，睡前才换个角度想；差得太远的不改写；轻到几乎没有就是放下', () => {
  const { m, time } = timed();
  const s = m.plant('被用户骂了笨', ['笨'], { emotion: { name: '悲', value: 0.8 } });
  const f = s.fragments[0];
  time.now += HOUR;
  m.endSleep();
  assert.strictEqual(f.emotion.value, 0.8, '睡一觉不会自己变轻');
  assert.strictEqual(m.reappraiseBatch().length, 0, '没在平静时想起过，睡前不会拿出来');
  m._recollect(f);
  assert.ok(f.emotion.value < 0.8 && f.calmer && f.rewrite, '平静时想起，难受轻一点，打开改写窗口');
  assert.strictEqual(f.text, '被用户骂了笨', '事情还记得');
  const batch = m.reappraiseBatch();
  assert.strictEqual(batch[0].key, `${s.id}#0`);
  const r = m.reappraise(batch[0].key, '他那天是累了，不是冲我');
  assert.ok(r.after < r.before);
  assert.strictEqual(f.reframe, '他那天是累了，不是冲我');
  assert.ok(m.psyche.reframeSkill > 0, '越练越会');
  assert.ok(!m.reappraiseBatch().some((x) => x.key === batch[0].key), '刚想过的不再拿出来');
  assert.ok(m.drainEvents().some((e) => e.rule === '换个角度'));
  const far = m.plant('丢了钱包', ['钱包'], { emotion: { name: '悲', value: 0.9 } }).fragments[0];
  m.feel({ 喜: 1 });
  m._recollect(far);
  assert.ok(!far.rewrite && far.emotion.name === '悲', '此刻的感受和当时差得太远：那是另一回事，不改写');
  const { m: n, time: t2 } = timed();
  const small = n.plant('被人插了队', ['插队'], { emotion: { name: '怒', value: 0.1 } }).fragments[0];
  t2.now += 30 * DAY;
  small.lastUsed = t2.now;
  n.elapse();
  assert.ok(small.letGo && small.text === '被人插了队', '难受淡到几乎没有：放下了，事情还记得');
  assert.ok(n.drainEvents().some((e) => e.rule === '放下'));
});

test('一轮对话里：先由它自己判断这句话的感受，再回答；判断里没有标准答案的提示', async () => {
  const m = new Memory();
  const s = await scriptedModel(['哦，好'], [{ feelings: { 怒: 0.4 }, why: '不喜欢被这么说', about: '被人催' }]);
  await runTurn({ memory: m, cfg: s.cfg, message: '快点', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  s.server.close();
  assert.strictEqual(s.judged.length, 1, '回答前先判断了一次');
  assert.match(s.judged[0].messages[0].content + s.judged[0].messages.map((x) => x.content).join(''), /没有标准答案/);
  assert.ok(m._e('怒') > 0, '用的是它自己的判断');
  assert.ok(m.psyche.cares.some((c) => c.text === '被人催'));
  assert.ok(m.stream.entries.some((e) => e.kind === 'felt' && e.text.includes('不喜欢被这么说')));
});

// ---------- 疲劳 ----------

test('疲劳：费脑子的事攒脑力疲劳，歇着慢慢退；它让人累、注意力下降，但不让人困', () => {
  const { InnerClock } = require('../src/clock');
  const m = new Memory();
  const fresh = m.focus();
  for (let i = 0; i < 10; i++) m.noteTool('web_search');
  assert.ok(m.inner.strain >= 0.3, '用了很多工具，脑子累了');
  m.inner.exert(1); // 又看了一整天的长文
  assert.ok(m.focus() < fresh && m._energy() < 1, '累了注意力下降、没精神');
  assert.strictEqual(m.inner.tired(), false, '只是累，不困');
  assert.ok(m.stamina(12) < 12, '一口气能做的事少了');
  assert.match(m.inner.prompt(Date.now()), /脑子/);
  const c = new InnerClock({ strain: 0.8 }, 0);
  c.tick(60000); // 隔一分钟一跳，歇了 40 分钟
  for (let t = 2; t <= 40; t++) c.tick(t * 60000);
  assert.ok(c.strain < 0.25, '歇一阵就缓过来');
});

test('昼夜：按真实的钟，凌晨比下午困；夜里睡下会睡到早上', () => {
  const { InnerClock } = require('../src/clock');
  const H = 3600e3;
  const at = (day, hour) => new Date(2026, 0, day, hour).getTime();
  const night = new InnerClock({ awake: 8 * H }, at(2, 4));
  const evening = new InnerClock({ awake: 8 * H }, at(2, 19));
  assert.ok(night.pressure() > evening.pressure() + 0.4, '醒了一样久，凌晨比傍晚困得多');
  const afternoon = new InnerClock({ awake: 8 * H }, at(2, 14));
  const morning = new InnerClock({ awake: 8 * H }, at(2, 11));
  assert.ok(afternoon.pressure() > morning.pressure(), '午饭后有个小低谷');
  assert.ok(evening.inWakeZone() && !night.inWakeZone(), '傍晚最清醒那段很难睡着');
  const c = new InnerClock({ awake: 16 * H }, at(2, 23));
  const slept = sleepFor(c, at(2, 23));
  const woke = new Date(at(2, 23) + slept * H).getHours();
  assert.ok(woke >= 6 && woke <= 9, `夜里十一点睡，早上醒：${woke} 点`);
});
test('欠觉：熬过头的记成欠债，要睡得更久才慢慢还；被叫醒就只消掉睡了的那部分', () => {
  const { InnerClock } = require('../src/clock');
  const H = 3600e3;
  const at = (day, hour) => new Date(2026, 0, day, hour).getTime();
  const c = new InnerClock({ awake: 24 * H }, at(2, 23));
  c.fallAsleep(at(2, 23));
  assert.strictEqual(c.debt, 8 * H, '熬了 8 小时，记成欠债');
  assert.strictEqual(c.awake, 16 * H);
  const normal = sleepFor(new InnerClock({ awake: 16 * H }, at(2, 23)), at(2, 23));
  const owed = sleepFor(new InnerClock({ awake: 24 * H }, at(2, 23)), at(2, 23));
  assert.ok(owed > normal + 1, `欠着觉睡得更久：${owed} 比 ${normal}`);
  const woken = new InnerClock({ awake: 12 * H }, at(3, 14));
  woken.fallAsleep(at(3, 14));
  for (let i = 1; i <= 90; i++) woken.tick(at(3, 14) + i * 60e3);
  woken.wakeUp(at(3, 14) + 90 * 60e3);
  assert.strictEqual(woken.awake, 9 * H, '只睡了一个半小时，只消掉三小时的困');
  const tired = new InnerClock({ awake: 16 * H, debt: 6 * H }, 0);
  const rested = new InnerClock({ awake: 16 * H }, 0);
  assert.ok(tired.pressure() > rested.pressure(), '欠着觉更容易困');
});
test('答应的事：put_down 标 promised，手边写明“答应用户的”；放满时先退自己随手放的；闲时提示里说清用户可能在等', async () => {
  const { runTool } = require('../src/agent');
  const { m, time } = timed();
  const out = JSON.parse(await runTool({ memory: m, emit() {} }, { name: 'put_down', args: { text: '把蛾子那篇文章写完拿给用户看', promised: true } }, []));
  assert.ok(m.desk.find((d) => d.id === out.id).promised);
  assert.match(m.deskPrompt(), /答应用户的，还没做）把蛾子那篇文章写完/);
  for (const t of ['想查查萤火虫怎么发光', '学日语的助词', '修自行车链条', '读一本科幻小说', '整理旧照片', '练习自由泳换气', '种阳台番茄']) {
    time.now += 1000;
    m.putDown(t);
  }
  assert.ok(m.desk.some((d) => d.promised), '答应过的事没被挤掉');
  const musing = require('fs').readFileSync(require('path').join(__dirname, '../src/musing.js'), 'utf8');
  assert.match(musing, /可能在等/);
});

test('工作记忆：原话只记得最近几句；察觉不到的接线变化不进经历；刚经历过的事被话碰到会想起来', async () => {
  const { m, time } = timed();
  for (let i = 0; i < 30; i++) { m.record('heard', `第${i}句`); m.record('said', `回答${i}`); time.now += 60e3; }
  m._log('共现', '「甲」和「乙」常被一起想起，长出隧道', []);
  m._log('信念', '开始觉得：慢一点也行', []);
  const text = replay(m.stream.entries, time.now, { working: { said: 40, minutes: 360 } }).map((x) => x.content).join('\n');
  assert.ok(!text.includes('第0句') && text.includes('回答29'), '只留最近几句原话');
  const talk = m.stream.entries.filter((e) => e.kind === 'heard' || e.kind === 'said').length;
  assert.ok((text.match(/第\d句|回答\d/g) || []).length <= 40 && talk > 40);
  assert.ok(!m.stream.entries.some((e) => e.text.startsWith('共现')), '长出隧道是察觉不到的');
  assert.ok(m.stream.entries.some((e) => e.text.startsWith('信念')), '想法变了是知道的');
  m.jot('用户说他养的猫叫团子，最近总半夜跑酷');
  const { describeSurfaced } = require('../src/agent');
  const fresh = m.recallThoughts('团子今天又跑酷了', 3);
  assert.ok(fresh.length && describeSurfaced({ items: [], fresh: fresh.map((t) => m.thoughtLine(t)) }).includes('团子'));
});

test('截网页：只能截公网的 http/https；本机、内网、file 都拦下；守门代理也拦本机', async () => {
  const { snapshotPage, startGuard } = require('../src/snapshot');
  const net = require('net');
  let launched = 0;
  const fake = { browser: 'x', runBrowser: async () => { launched++; } };
  for (const u of ['http://127.0.0.1:7788/', 'http://localhost/', 'file:///C:/Windows/win.ini', 'http://192.168.1.1/', 'http://[::1]/']) {
    await assert.rejects(snapshotPage(u, fake));
  }
  assert.strictEqual(launched, 0, '没开浏览器就拦下了');
  const g = await startGuard();
  const reply = await new Promise((r) => {
    const s = net.connect(g.address().port, '127.0.0.1', () => s.write('CONNECT 127.0.0.1:7788 HTTP/1.1\r\n\r\n'));
    s.once('data', (d) => { r(String(d)); s.destroy(); });
  });
  g.close();
  assert.match(reply, /403/);
});

test('欲望：不预设想要什么；被触动、好受才生出想要，难受生出不想再；得不到越想、久了放下；得到了退下去又会回来', async () => {
  const { DESIRE } = require('../src/desire');
  const { m, time } = timed();
  assert.strictEqual(m.psyche.wants.length, 0, '生下来什么也不想要');
  m.appraise('嗯', { feelings: { 喜: 0.1 }, about: '随口一句' });
  assert.strictEqual(m.psyche.wants.length, 0, '感受太淡，生不出欲望');
  m.appraise('我们一起去看海吧', { feelings: { 喜: 0.7 }, about: '和用户一起看海' });
  const sea = m.psyche.wants.find((w) => w.text === '和用户一起看海');
  assert.ok(sea && sea.sign === 1 && sea.w > 0.2, '好受的事，想再要');
  m.appraise('你好笨', { feelings: { 怒: 0.6 }, about: '被说笨' });
  assert.ok(m.psyche.wants.some((w) => w.text === '被说笨' && w.sign === -1), '难受的事，不想再遇到');
  const w0 = sea.w;
  time.now += DAY;
  m.elapse();
  assert.ok(sea.w > w0, '求不得：一天没得到，更想了');
  m.appraise('真的去吧', { feelings: { 喜: 0.5 }, about: '和用户一起看海' });
  assert.ok(sea.n === 2, '又被触动一次，同一个欲望');
  const before = sea.w;
  m.satisfy('一起看海');
  assert.ok(sea.w < before * 0.3 && sea.got === 1, '得到了，退下去');
  const sated = sea.w;
  time.now += DAY;
  m.elapse();
  assert.ok(sea.w > sated, '过些时候又慢慢回来');
  time.now += 40 * DAY;
  m.elapse();
  assert.ok(!m.psyche.wants.includes(sea), '久不被触动，放下了');
  m.desire('把那篇文章写完', 0.9);
  assert.match(m.psychePrompt(), /很想把那篇文章写完/, '一下子被触动得很深，就很想');
  const calm = new Memory().museInterval();
  assert.ok(m.museInterval() < calm, '想要得厉害，坐不住');
  assert.strictEqual(m.snapshot().psyche.wants[0].text, '把那篇文章写完');
  const { runTool } = require('../src/agent');
  await runTool({ memory: m, emit() {} }, { name: 'want', args: { text: '把那篇文章写完', got: true } }, []);
  assert.ok(m.psyche.wants[0].got === 1);
  assert.ok(DESIRE.born > 0);
});

test('欲望只是牵引：它可以自己决定放下，放不干净，再被勾起还会回来', async () => {
  const { runTool } = require('../src/agent');
  const { m, time } = timed();
  m.desire('再去看一次那片海', 0.9);
  const w = m.psyche.wants[0];
  const before = w.w;
  await runTool({ memory: m, emit() {} }, { name: 'want', args: { text: '再去看一次那片海', let_go: true } }, []);
  assert.ok(w.w < before && w.w > 0, '松了一截，没有一下子没了');
  const after = w.w;
  time.now += DAY;
  m.elapse();
  assert.ok(w.w < after, '放下了，就不再越想越想');
  m.desire('再去看一次那片海', 0.8);
  assert.ok(w.w > after * 0.9, '再被勾起，又回来了');
  assert.match(m.psychePrompt(), /不是命令/);
});

test('声音由用户定：它没有选声音的工具，提示里说清楚它换不了', async () => {
  const { runTool, TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  const { m } = timed();
  assert.ok(!TOOLS.some((x) => x.name === 'voice'));
  assert.ok(!FREE_TOOLS.some((x) => x.name === 'voice'));
  await assert.rejects(runTool({ memory: m, emit: () => {} }, { name: 'voice', args: { action: 'choose', name: 'x' } }, []));
  assert.match(m.soundPrompt(), /还没有.*由用户来定/);
  m.chooseSound({ name: 'Voice B', lang: 'ja-JP', rate: 1, pitch: 1, by: 'user' });
  assert.match(m.soundPrompt(), /用户给你定的.*换不了/);
});

test('本子可以改：换一段、删一段、改标题副标题、撕掉整篇', async () => {
  const { runTool, TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  assert.ok(TOOLS.some((x) => x.name === 'edit_notebook') && FREE_TOOLS.some((x) => x.name === 'edit_notebook'));
  const { m } = timed();
  const ctx = { memory: m, emit: () => {} };
  const { piece } = m.writeNote({ title: '草稿', subtitle: '副', text: '第一句。\n\n第二句。\n\n第一句。' });
  assert.throws(() => m.editNote({ id: piece.id, find: '第一句。', replace: '改' }), /出现了 2 次/);
  assert.throws(() => m.editNote({ id: piece.id, find: '没有的话' }), /没有这段话/);
  assert.throws(() => m.editNote({ id: piece.id }), /改什么/);
  await runTool(ctx, { name: 'edit_notebook', args: { id: piece.id, find: '第二句。', replace: '换过的第二句。' } }, []);
  assert.ok(m.noteDetail(piece.id).text.includes('换过的第二句。'));
  m.editNote({ id: piece.id, find: '\n\n换过的第二句。', replace: '' });
  assert.strictEqual(m.noteDetail(piece.id).text, '第一句。\n\n第一句。');
  m.editNote({ id: piece.id, title: '定稿', subtitle: '' });
  assert.strictEqual(m.noteDetail(piece.id).title, '定稿');
  assert.strictEqual(m.noteDetail(piece.id).subtitle, '');
  await runTool(ctx, { name: 'edit_notebook', args: { id: piece.id, tear: true } }, []);
  assert.strictEqual(m.noteDetail(piece.id), null);
  assert.ok(m.stream.entries.some((e) => e.kind === 'wrote' && e.text.includes('撕掉')));
});

test('图书馆多册与安全上限：自由分书、续写无书名旧篇不显示 undefined、总字数上限拦截生效', async () => {
  const { runTool } = require('../src/agent');
  const { m } = timed();
  for (let i = 0; i < 205; i++) {
    m.writeNote({ book: i % 2 === 0 ? '星海录' : '随笔集', title: `第${i + 1}章`, text: `正文 ${i}` });
  }
  assert.strictEqual(m.notebook.length, 205);
  assert.match(m.notebookPrompt(), /图书馆共 2 本书、205 篇/);
  assert.match(m.notebookPrompt('星海录'), /《星海录》共 103 篇/);
  const moved = m.editNote({ id: 'n1', book: '新诗集' });
  assert.strictEqual(moved.book, '新诗集');

  // 1. 续写旧版没有 book 字段的篇目：自动补为默认书名，action 提示与经历流绝不出现 undefined
  const m2 = new Memory();
  m2.notebook.push({ id: 'n1', title: '老笔记', text: '旧内容', at: Date.now() - 1000, touched: Date.now() - 1000 });
  m2.nextNote = 2;
  const actions = [];
  const res = JSON.parse(await runTool({ memory: m2, emit: (e) => { if (e.type === 'action') actions.push(e.text); } }, { name: 'write', args: { id: 'n1', text: '续写一段' } }, []));
  assert.strictEqual(res.book, '随笔集');
  assert.ok(actions.some((t) => t.includes('《随笔集》') && !t.includes('undefined')), `action 提示不应出现 undefined: ${actions.join(' | ')}`);
  assert.ok(m2.stream.entries.some((e) => e.kind === 'wrote' && e.text.includes('《随笔集》') && !e.text.includes('undefined')));

  // 2. 总字数安全上限（默认 400 万字）：新建、续写、改写超限时都拒绝且不破坏已有内容
  const m3 = new Memory();
  const big = '字'.repeat(80000);
  for (let i = 0; i < 50; i++) m3.writeNote({ book: '大部头', title: `卷${i + 1}`, text: big });
  assert.strictEqual(m3._notebookTotalChars(), 4000000);
  assert.throws(() => m3.writeNote({ book: '大部头', title: '超限卷', text: '多一个字' }), /总字数/);
  assert.throws(() => m3.writeNote({ id: 'n1', text: '续写超限' }), /写太长|总字数/);
  const m4 = new Memory();
  for (let i = 0; i < 49; i++) m4.writeNote({ book: '大部头', title: `卷${i + 1}`, text: big });
  m4.writeNote({ book: '大部头', title: '尾卷A', text: '甲'.repeat(40000) });
  m4.writeNote({ book: '大部头', title: '尾卷B', text: '乙'.repeat(39990) + '锚点' });
  assert.throws(() => m4.writeNote({ id: 'n51', text: '续写二十个字肯定超过总上限了' }), /总字数/);
  assert.throws(() => m4.editNote({ id: 'n51', find: '锚点', replace: '新'.repeat(30) }), /总字数/);
});

test('逛网页：工具给了，只能开 http(s)，本机内网和 file 都拦下，没打开前不能点', async () => {
  const { TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  const { createBrowser } = require('../src/browser');
  const { PROTECTED } = require('../src/selfcode');
  assert.ok(TOOLS.some((x) => x.name === 'browse') && FREE_TOOLS.some((x) => x.name === 'browse'));
  assert.ok(PROTECTED.has('src/browser.js'));
  const b = createBrowser({ browser: null });
  await assert.rejects(b.act('click', { n: 1 }), /先 open/);
  await assert.rejects(b.act('open', { url: 'file:///C:/Windows/win.ini' }), /http/);
  await assert.rejects(b.act('fly'), /action 只能是/);
  const lookup = async () => [{ address: '127.0.0.1' }];
  const b2 = createBrowser({ browser: 'x', lookup });
  await assert.rejects(b2.act('open', { url: 'http://localhost:7788/' }), /不能访问本机或内网/);
  b.close(); b2.close();
});

test('本地声音包：文件夹名不能拿来跑出 voices 目录', () => {
  const os = require('os');
  const path = require('path');
  const fs = require('fs');
  const { createVoicepack } = require('../src/voicepack');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vp-'));
  const vp = createVoicepack({ root, engine: path.join(root, 'none.exe') });
  assert.equal(vp.installed(), false);
  assert.throws(() => vp.remove('local:../../x'), /没有这个声音/);
  assert.throws(() => vp.remove('local:_audio'), /没有这个声音/);
  assert.equal(vp.audioFile('../memory.json'), null);
  assert.deepEqual(vp.local(), []);
  fs.rmSync(root, { recursive: true, force: true });
});

test('改自己的代码：只能提申请，保护文件提不了；同意后测试过了才改上，不过就退回', async () => {
  const os = require('os');
  const { createSelfcode } = require('../src/selfcode');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-'));
  for (const d of ['src', 'public', 'test', 'data']) fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, 'server.js'), 'server\n');
  fs.writeFileSync(path.join(root, 'src/a.js'), 'const x = 1;\nconst y = 2;\n');
  fs.writeFileSync(path.join(root, 'src/web.js'), 'guard\n');
  fs.writeFileSync(path.join(root, 'data/config.json'), '{"apiKey":"secret"}');
  let pass = true;
  const sc = createSelfcode({ root, data: path.join(root, 'data'), runTests: async () => ({ ok: pass, summary: pass ? '测试全过' : '测试没过' }) });
  try {
    assert.match(sc.read('src/a.js').code, /^1\tconst x = 1;/);
    assert.throws(() => sc.read('data/config.json'), /读不了/);
    assert.throws(() => sc.read('../outside.js'), /读不了/);
    assert.ok(sc.read('src/web.js').protected);
    assert.throws(() => sc.propose([{ file: 'src/web.js', find: 'guard', replace: 'open' }]), /不能提改动/);
    assert.throws(() => sc.propose([{ file: 'server.js', find: 'server', replace: 'x' }]), /不能提改动/);
    assert.throws(() => sc.propose([{ file: 'src/a.js', find: 'const', replace: 'let' }]), /出现了 2 次/);
    const p = sc.propose([{ file: 'src/a.js', find: 'const x = 1;', replace: 'const x = 3;' }], '试试');
    assert.equal(fs.readFileSync(path.join(root, 'src/a.js'), 'utf8').includes('x = 3'), false, '提申请不会改文件');
    pass = false;
    const failed = await sc.apply(p.id);
    assert.equal(failed.status, 'failed');
    assert.match(fs.readFileSync(path.join(root, 'src/a.js'), 'utf8'), /x = 1/, '测试不过原样退回');
    const p2 = sc.propose([{ file: 'src/a.js', find: 'const y = 2;', replace: 'const y = 4;' }], '再试');
    pass = true;
    const ok = await sc.apply(p2.id);
    assert.equal(ok.status, 'applied');
    assert.equal(ok.restart, true);
    assert.match(fs.readFileSync(path.join(root, 'src/a.js'), 'utf8'), /y = 4/);
    const p3 = sc.propose([{ file: 'src/a.js', find: 'const y = 4;', replace: 'const y = 5;' }]);
    assert.equal(sc.reject(p3.id).status, 'rejected');
    await assert.rejects(sc.apply(p3.id), /没有这份待批的改动/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('code 工具：出错会被记下来给它自己查；提申请会进经历', async () => {
  const os = require('os');
  const { runTool, setSelfcode } = require('../src/agent');
  const { createSelfcode } = require('../src/selfcode');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'code-'));
  for (const d of ['src', 'public', 'test', 'data']) fs.mkdirSync(path.join(root, d));
  fs.writeFileSync(path.join(root, 'server.js'), '');
  fs.writeFileSync(path.join(root, 'src/a.js'), 'const x = 1;\n');
  const sc = createSelfcode({ root, data: path.join(root, 'data'), runTests: async () => ({ ok: true, summary: '' }) });
  setSelfcode(sc);
  const { m } = timed();
  const events = [];
  const ctx = { memory: m, emit: (e) => events.push(e) };
  try {
    await assert.rejects(runTool(ctx, { name: 'code', args: { action: 'read', file: 'nope.txt' } }, []));
    const errs = JSON.parse(await runTool(ctx, { name: 'code', args: { action: 'errors' } }, []));
    assert.equal(errs.errors[0].where, 'code');
    await runTool(ctx, { name: 'code', args: { action: 'propose', why: '修个小毛病', edits: [{ file: 'src/a.js', find: 'x = 1', replace: 'x = 2' }] } }, []);
    assert.ok(events.some((e) => e.type === 'proposal' && e.proposal.why === '修个小毛病'));
    assert.ok(m.stream.entries.some((e) => e.kind === 'did' && /改代码的申请/.test(e.text)));
  } finally {
    setSelfcode(null);
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('声音开关开着它会知道；关着、没声音时说法不同', () => {
  const { m } = timed();
  assert.doesNotMatch(m.soundPrompt(), /想听你说话/);
  m.soundListening = true;
  assert.match(m.soundPrompt(), /还没有.*想听你说话/);
  m.chooseSound({ name: 'V', lang: 'zh-CN', rate: 1, pitch: 1 });
  assert.match(m.soundPrompt(), /能听到/);
  m.soundListening = false;
  assert.match(m.soundPrompt(), /关了/);
});

// ---------- 仿生：抑制、神经递质、先后 ----------
const { CONTEST, ORDER, CHEM, CAPTURE, chemLevel, chemEffect } = require('../src/neuro');

test('竞争：同一句话勾起几件彼此相似的，最亮的压住其余的，并记成抑制连接；越争压得越稳；整合过的不压反帮；换了情境压不住', () => {
  const { m } = timed();
  const [a, b, c] = ['咖啡豆一', '咖啡豆二', '咖啡豆三'].map((t) => m.plant(t, [t]));
  m.contacts = [[a.id, b.id], [b.id, c.id]];
  m.tunnels = [];
  m.inhibitions = [];
  const lit = () => new Map([[a.id, 0.8], [b.id, 0.5], [c.id, 0.4]]);
  const first = lit();
  m._inhibit(first);
  assert.strictEqual(first.get(a.id), 0.8, '最亮的不被压');
  assert.ok(first.get(b.id) < 0.5, '没那么亮的被压住一些');
  const x = m.inhibitions.find((i) => i.kind === 'compete' && i.from === a.id && i.to === b.id);
  assert.ok(x, '压住的样子记成一条抑制连接');
  const start = x.strength;
  for (let i = 0; i < 5; i++) m._inhibit(lit());
  assert.ok(x.strength > start, '越争压得越稳');
  const now = x.strength;
  m._inhibit(lit(), { learn: false });
  assert.strictEqual(x.strength, now, '走神路过不让抑制变强');
  const same = lit();
  m._inhibit(same, { learn: false });
  m._ctx = new Map([['别处', m.clock()]]);
  const elsewhere = lit();
  m._inhibit(elsewhere, { learn: false });
  assert.ok(elsewhere.get(b.id) > same.get(b.id), '换了情境，压得没那么住（复燃）');
  const { m: n } = timed();
  const [p, q] = ['咖啡豆一', '咖啡豆二'].map((t) => n.plant(t, [t]));
  n.contacts = [[p.id, q.id]];
  n.tunnels = [{ a: p.id, b: q.id, length: 2, width: 7 }];
  n.inhibitions = [];
  const both = new Map([[p.id, 0.8], [q.id, 0.5]]);
  n._inhibit(both);
  assert.ok(both.get(q.id) > 0.5, '整合过的不压，反而互相带一把');
  assert.strictEqual(n.inhibitions.length, 0);
});

test('消退：被指出弄错，后来补上的那件压住弄错的那件；旧的还在，抑制久不用会弱下去', () => {
  const { m, time } = timed();
  const wrong = m.plant('用户的生日是三月五号', ['生日']);
  m.primed = new Map([[wrong.id, 0.9]]);
  m._openGap('弄错过', '用户的生日不对');
  time.now += HOUR;
  const right = m.plant('用户说生日是十月八号', ['生日'], { origin: 'user' });
  assert.strictEqual(m.inhibitions.length, 1, '补上的那件伸出一条抑制隧道');
  assert.deepStrictEqual([m.inhibitions[0].from, m.inhibitions[0].to], [right.id, wrong.id]);
  const active = new Map([[right.id, 0.6], [wrong.id, 0.5]]);
  m._inhibit(active);
  assert.ok(!active.has(wrong.id) || active.get(wrong.id) < 0.5, '弄错的那件被压住');
  assert.ok(m.sources[wrong.id].fragments.length, '旧的不删');
  time.now += 200 * DAY;
  const later = new Map([[right.id, 0.6], [wrong.id, 0.5]]);
  m._inhibit(later);
  assert.ok(later.get(wrong.id) > 0.45, '很久没再碰，抑制弱了，旧说法又冒得出来');
});

test('神经递质：在基线时什么都不影响；比预期好多巴胺升，前几小时用过的被捕获定下来；睡一觉多巴胺回基线，NE 从低处回来', () => {
  const { m, time } = timed();
  for (const k of Object.keys(CHEM.names)) assert.strictEqual(chemLevel(m.chem, k, m.clock()), CHEM.base);
  assert.strictEqual(chemEffect(m.chem, 'ht', m.clock()), 1);
  const a = m.plant('松树', ['松树']);
  const b = m.plant('海浪', ['海浪']);
  const c = m.plant('钢琴', ['钢琴']);
  m.contacts = [];
  m.tunnels = [];
  const tagged = m._grow(a.id, b.id, 8, 2);
  const old = m._grow(a.id, c.id, 8, 2);
  for (const t of [tagged, old]) delete t.grow;
  m._use(old, RULES.use);
  time.now += 5 * HOUR; // 太久以前了，不在捕获窗口里
  m._use(tagged, RULES.use);
  const [t0, o0] = [tagged.labileLength, old.labileLength];
  m.learning.lastAct = { tags: ['short'], at: m.clock(), expected: -0.5 };
  m._consequence([{ reaction: true, v: 0.5 }]);
  assert.ok(chemLevel(m.chem, 'da', m.clock()) > CHEM.base, '比预期好，多巴胺升');
  assert.ok(chemLevel(m.chem, 'ne', m.clock()) > CHEM.base, '出乎意料，去甲肾上腺素也升');
  assert.ok(tagged.labileLength < t0, '几小时内用过的候选深度被捕获、定下来');
  assert.strictEqual(old.labileLength, o0, '窗口外的不受影响');
  m.endSleep();
  assert.strictEqual(chemLevel(m.chem, 'da', m.clock()), CHEM.base, '睡一觉多巴胺回到基线');
  assert.ok(chemLevel(m.chem, 'ne', m.clock()) < CHEM.base, '刚醒，去甲肾上腺素从低处慢慢回来');
});

test('先后：先亮的指向后亮的，顺着想更容易；同一瞬间的分不出先后；睡觉时按先后回放', () => {
  const { m, time } = timed();
  const a = m.plant('早上去跑步', ['跑步']);
  time.now += 10 * 60e3;
  const b = m.plant('跑完吃早饭', ['早饭']);
  m.tunnels = [];
  const t = m._grow(a.id, b.id, 4, 4);
  delete t.grow;
  m._firing = [];
  m._excite(a);
  m._excite(b);
  assert.strictEqual(t.dir || 0, 0, '同一瞬间分不出先后');
  time.now += 40 * 60e3; // 隔得够久，前面那次不算
  m._excite(a);
  time.now += 5 * 60e3;
  m._excite(b);
  const toward = t.a === a.id ? t.dir : -t.dir;
  assert.ok(toward > 0, '先亮的指向后亮的');
  const forward = new Map([[a.id, 1]]);
  m._spread(forward);
  const backward = new Map([[b.id, 1]]);
  m._spread(backward);
  assert.ok(forward.get(b.id) > backward.get(a.id), '顺着想比倒着想容易');
  const width = t.width;
  m.endSleep();
  const replay = m.drainEvents().find((e) => e.rule === '回放');
  assert.ok(replay && replay.sequence.indexOf(a.id) < replay.sequence.indexOf(b.id), '睡觉时按先后回放');
  assert.ok(t.width > RULES.minScale + (width - RULES.minScale) * 0.95, '回放过的隧道比单纯睡觉收细得少');
});

test('导出：存盘格式一行一项、能原样读回', () => {
  const { structuredJSON } = require('../src/export');
  const { m } = timed();
  m.plant('用户说他喜欢爬山', ['爬山'], { origin: 'user' });
  m.plant('我觉得下雨天适合看书', ['看书'], { origin: 'self' });
  m.jot('还没整理的一个念头');
  const text = structuredJSON(m);
  assert.deepStrictEqual(JSON.parse(text), JSON.parse(JSON.stringify(m)), '读回来一模一样');
  const sourceLines = text.split('\n').filter((l) => /^ {2}"s\d+": \{/.test(l));
  assert.strictEqual(sourceLines.length, Object.keys(m.sources).length, '每个神经元一行');
});

test('省 token：系统提示每一步都一样，此刻的状态接在最后', async () => {
  const { runTurn } = require('../src/agent');
  const { m } = timed();
  const a = await scriptedModel([['jot', { text: '想一下' }], '好']);
  await runTurn({ memory: m, cfg: a.cfg, message: '你好呀', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  a.server.close();
  const chats = a.seen.filter((s) => s.tools && s.tools.some((x) => x.function.name === 'recall'));
  assert.ok(chats.length >= 2);
  assert.strictEqual(chats[0].messages[0].content, chats[1].messages[0].content, '系统提示不变');
  assert.ok(!chats[0].messages[0].content.includes('现在是'));
  assert.ok(String(chats[1].messages.at(-1).content).includes('此刻的你'), '状态在最后一条');
  // 前一步发过的消息在下一步原样还在（状态不留在历史里）
  const before = chats[0].messages.slice(1, -1).map((x) => JSON.stringify(x));
  const after = chats[1].messages.slice(1, before.length + 1).map((x) => JSON.stringify(x));
  assert.deepStrictEqual(after, before, '前缀不变');
});

test('原话褪成大意：最近几句原话还在，更早的只剩一句大意，顺带想起过什么不再记得', () => {
  const { m, time } = timed();
  for (let i = 0; i < 12; i++) {
    m.record('heard', `第${i}句用户的话，${'很长的细节'.repeat(20)}`);
    m.record('recalled', `顺带想起的${i}`);
    m.record('said', `第${i}句回答`);
    time.now += 60000;
  }
  const msgs = replay(m.stream.entries, time.now);
  const all = msgs.map((x) => x.content).join('\n');
  assert.ok(msgs[0].content.includes('只记得大概'));
  assert.ok(all.includes('第0句用户的话'), '早的大意还在');
  assert.ok(!all.includes('顺带想起的0'), '早的细枝末节不记得了');
  assert.ok(all.includes('顺带想起的11'), '最近的还在');
  const early = msgs[0].content.split('\n').find((l) => l.includes('第0句用户的话'));
  assert.ok(early.length < 120, '大意很短');
  assert.ok(msgs.some((x) => x.role === 'assistant' && x.content.includes('第11句回答')), '最近的还是原话');
});

test('听惯了的短话：以前听过好几次才自动处理；第一次、是个问题、带图的照样体会', () => {
  const { m } = timed();
  m.record('heard', '嗯嗯');
  assert.strictEqual(m.isRoutine('嗯嗯'), false, '第一次');
  m.record('heard', '嗯嗯'); m.record('heard', '嗯嗯');
  assert.strictEqual(m.isRoutine('嗯嗯！'), true);
  assert.strictEqual(m.isRoutine('嗯嗯', { images: 1 }), false);
  for (let i = 0; i < 3; i++) m.record('heard', '好吗');
  assert.strictEqual(m.isRoutine('好吗'), false, '问题要体会');
  for (let i = 0; i < 3; i++) m.record('heard', '我今天去看了一场很长的电影');
  assert.strictEqual(m.isRoutine('我今天去看了一场很长的电影'), false, '长的要体会');
});

test('自己的时间：默认只是走神，不调用模型；心里有牵引才起身；按钮叫的照样起来', async () => {
  const { runMusing } = require('../src/musing');
  const { m } = timed();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const a = await scriptedModel([['rest', {}]]);
  const r = await runMusing({ memory: m, cfg: a.cfg, emit() {}, speak() {}, random: () => 0.99, signal: new AbortController().signal });
  assert.ok(r.wandered);
  assert.strictEqual(a.seen.length, 0, '走神不花 token');
  assert.ok(!m.museDue(), '走过神了，下次照常隔一阵');
  await runMusing({ memory: m, cfg: a.cfg, emit() {}, speak() {}, counted: false, random: () => 0.99, signal: new AbortController().signal });
  assert.ok(a.seen.length >= 1, '按钮叫起来的照样起身');
  a.server.close();
  const before = m.urge();
  m.putDown('答应用户查一下豆子', ['豆子'], { promised: true });
  assert.ok(m.urge() > before, '答应过的事让它更想起身');
});

test('按意思找起点：字面一个字不沾，意思近的也能当回忆的起点', () => {
  const { m } = timed();
  m.plant('周末去山里徒步，腿酸了三天', ['徒步']);
  m.plant('喜欢早上喝手冲咖啡', ['咖啡']);
  const idOf = (word) => Object.values(m.sources).find((s) => !s.copyOf && s.fragments.some((f) => f.text.includes(word))).id;
  const coffee = idOf('咖啡');
  const probe = new Set(['提神', '神的', '饮料']);
  assert.ok(!m._seedFromText(probe).has(coffee), '字面找不到');
  const seeded = m._seedFromText(probe, null, 1, null, new Map([[coffee, 0.8]]));
  assert.ok(seeded.get(coffee) > 0, '意思近的亮起来');
  assert.ok(!seeded.has(idOf('徒步')), '意思不沾的不亮');
});

test('按意思找的小模型：只给内容变过的记忆算向量；模型不在就当没有', async () => {
  const { createEmbedder } = require('../src/embed');
  const { m } = timed();
  m.plant('喜欢早上喝手冲咖啡', ['咖啡']);
  m.plant('周末去山里徒步', ['徒步']);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'embed-'));
  let calls = 0;
  const vec = (s) => (s.includes('咖啡') || s.includes('饮料') ? [1, 0] : [0, 1]);
  const load = async () => async (texts) => { calls += texts.length; return { tolist: () => texts.map(vec) }; };
  const saved = {};
  const e = createEmbedder({ root: dir, load, saveVector: async (id, row) => { saved[id] = row; }, deleteVector: async (id) => { delete saved[id]; } });
  assert.strictEqual(await e.index(m), 2);
  assert.strictEqual(await e.index(m), 0, '没变的不重算');
  const near = await e.near(m, '提神的饮料');
  const coffee = Object.values(m.sources).find((s) => s.fragments.some((f) => f.text.includes('咖啡'))).id;
  assert.deepStrictEqual([...near.keys()], [coffee]);
  // 存下来的向量下次启动还在
  const again = createEmbedder({ root: dir, vectors: saved, load });
  assert.strictEqual(again.status().vectors, 2);
  // 没装模型：安静地退回只按字面
  const none = createEmbedder({ root: path.join(dir, 'nothing') });
  assert.strictEqual(await none.near(m, '咖啡'), null);
  assert.strictEqual(await none.index(m), 0);
  assert.ok(none.status().broken);
});

test('它眼里的世界：发出去的文字里“用户/数据源/隧道/程序关了”换成它的说法，图片和 id 原样', () => {
  const { createWorld } = require('../src/inworld');
  const world = createWorld(() => '小林');
  const out = world({
    system: '用户刚说话',
    messages: [{ role: 'user', content: [{ type: 'image', source: { type: 'base64', data: '用户AAA' } }, { type: 'text', text: '（程序关了一段时间）数据源之间的隧道' }] }, { role: 'tool', tool_call_id: '用户1', content: '答应用户的' }],
    tools: [{ name: 'recall', description: '找数据源', parameters: { type: 'object', properties: { q: { type: 'string', description: '用户的话' } } } }],
  });
  assert.strictEqual(out.system, '小林刚说话');
  assert.strictEqual(out.messages[0].content[1].text, '（没了知觉一段时间）记忆之间的联系');
  assert.strictEqual(out.messages[0].content[0].source.data, '用户AAA', '图片数据不动');
  assert.strictEqual(out.messages[1].tool_call_id, '用户1');
  assert.strictEqual(out.messages[1].content, '答应小林的');
  assert.strictEqual(out.tools[0].description, '找记忆');
  assert.strictEqual(out.tools[0].parameters.properties.q.description, '小林的话');
  assert.strictEqual(createWorld()({ system: '用户', messages: [], tools: [] }).system, '对方', '不知道名字就叫对方');
});

test('聊天的底层提示：不提它是程序、模型、AI 或在扮演谁；看代码的工具收起来了', () => {
  const { TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  assert.ok(!TOOLS.some((x) => x.name === 'code'));
  assert.ok(!FREE_TOOLS.some((x) => x.name === 'code'));
});

// ---------- 舞台、注意力、预料自己 ----------
test('舞台：每一刻只有一件占着；听到的话最先上台，淡了就被别的拉走；睡着时空着', () => {
  const { m, time } = timed();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  m.hear('今天下雨了，我没出门');
  assert.strictEqual(m.stage.now.kind, 'heard');
  m.feel({ 悲: 0.6 });
  time.now += 30 * 60e3; // 半小时后，那句话早淡了
  m.stageTick();
  assert.notStrictEqual(m.stage.now.kind, 'heard', '那句话淡了，别的占了上来');
  assert.ok(m.stage.trail.some((x) => x.from.includes('下雨')));
  m.stageTick({ asleep: true });
  assert.strictEqual(m.stage.now, null, '睡着时舞台空着');
  assert.match(m.attentionPrompt(), /没有特别在注意/);
});

test('舞台的惯性：正占着的不会被差不多强的随便拉走；占久了会腻，越累越容易走神', () => {
  const { m, time } = timed();
  m.offerStage([{ kind: 'thought', key: 'a', label: 'A', pull: 0.5 }]);
  m.stageTick();
  m.offerStage([{ kind: 'thought', key: 'b', label: 'B', pull: 0.55 }]);
  m.stageTick();
  assert.strictEqual(m.stage.now.key, 'a', '刚上台的有惯性');
  const fresh = timed();
  fresh.m.offerStage([{ kind: 'thought', key: 'a', label: 'A', pull: 0.5 }]);
  fresh.m.stageTick();
  fresh.time.now += 60 * 60e3; // 占了一小时：惯性几乎没了
  fresh.m.offerStage([{ kind: 'thought', key: 'a', label: 'A', pull: 0.5 }, { kind: 'thought', key: 'b', label: 'B', pull: 0.52 }]);
  fresh.m.stageTick();
  assert.strictEqual(fresh.m.stage.now.key, 'b', '占久了会腻');
  fresh.m.hear('喂，在吗');
  assert.strictEqual(fresh.m.stage.now.kind, 'heard', '有人对你说话，那一刻注意力会被抓过去');
});

test('广播：占着舞台的记忆被用了一次，变得更活跃；自己放上去的注意力会被记下', () => {
  const { m, time } = timed();
  const s = m.plant('喜欢手冲咖啡', ['咖啡']);
  const id = Object.values(m.sources).find((x) => !x.copyOf && x.fragments.some((f) => f.text.includes('咖啡'))).id;
  time.now += 20 * 86400e3;
  const before = m._vigor(m.sources[id]);
  const r = m.attend(id);
  assert.ok(r.holding);
  assert.ok(m._vigor(m.sources[id]) > before, '注意着它，它就被用了一次');
  assert.match(m.attentionPrompt(), /是你自己放上去的/);
  void s;
});

test('预料自己：到时候按实际核对；猜错了会吃惊，越有把握越吃惊；猜对猜错都记下，睡前认识自己时用得上', () => {
  const { m, time } = timed();
  const p = m.foresee({ kind: 'feel', emotion: '悲', hours: 1, sure: 0.9 });
  assert.match(p.say, /1 小时后我还会感到悲/);
  assert.match(m.attentionPrompt(), /还没到时候/);
  time.now += 30 * 60e3;
  assert.strictEqual(m.checkForesee().length, 0, '没到时候不核对');
  time.now += 31 * 60e3;
  const before = m._e('惊');
  const done = m.checkForesee();
  assert.strictEqual(done[0].done, 'wrong');
  assert.ok(m._e('惊') > before, '猜错了会吃惊');
  assert.match(m.stream.entries.at(-1).text, /并没有/);
  m.feel({ 喜: 0.5 });
  m.foresee({ kind: 'feel', emotion: '喜', hours: 0.5, sure: 0.5 });
  time.now += 31 * 60e3;
  assert.strictEqual(m.checkForesee()[0].done, 'right');
  assert.match(m.selfPrompt(), /感受猜对 1\/2/);
  assert.ok(m.selfEvidence().foresaw.some((x) => x.includes('悲')));
  m.foresee({ kind: 'do', text: '写完蛾子那篇', hours: 2 });
  m.record('wrote', '写完蛾子那篇文章');
  time.now += 3 * 3600e3;
  assert.strictEqual(m.checkForesee()[0].done, 'right', '经历里有这件事就算做了');
  assert.throws(() => m.foresee({ kind: 'feel', emotion: '开心', hours: 1 }));
  const saved = JSON.parse(JSON.stringify(m));
  assert.strictEqual(new Memory(saved).stage.foresee.length, 3, '存盘读回还在');
});

test('注意力和预料自己的工具：聊天和自己的时间里都有', () => {
  const { TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  for (const name of ['attend', 'foresee']) {
    assert.ok(TOOLS.some((x) => x.name === name));
    assert.ok(FREE_TOOLS.some((x) => x.name === name));
  }
});

// ---------- 我：能动感、利害、知不知道、统一的自我模型 ----------
test('能动感：每次动手按实际比对；做不到的次数多了，它知道那件事不太由它；意外会记进经历', () => {
  const { m } = timed();
  for (let i = 0; i < 4; i++) m.noteAgency('web_search', 1, { label: '上网查到东西' });
  assert.ok(m.expectAct('web_search') > 0.5, '做成过几回，就预期做得成');
  const r = m.noteAgency('web_search', 0, { label: '上网查到东西' });
  assert.ok(r.error < -0.5);
  assert.match(m.stream.entries.at(-1).text, /结果没成——这次不由你/);
  for (let i = 0; i < 4; i++) m.noteAgency('page_screenshot', 0, { label: '看到网页的样子' });
  const me = m.selfPrompt();
  assert.match(me, /做得到的：上网查到东西（4\/5）/);
  assert.match(me, /不太由你的：看到网页的样子（0\/4）/);
  assert.ok(m.selfEvidence().agency.length >= 1, '意外进睡前认识自己的材料');
});

test('能动感：主动找对方说话，对方一小时内回了算成，没回算没成', () => {
  const { m, time } = timed();
  m.reachOut();
  time.now += 10 * 60e3;
  m.hear('在呢，怎么啦');
  assert.strictEqual(m.me.agency.reach.hit, 1);
  m.reachOut();
  time.now += 61 * 60e3;
  m.stageTick();
  assert.strictEqual(m.me.agency.reach.n, 2);
  assert.strictEqual(m.me.agency.reach.hit, 1);
});

test('工具成没成：报错、明说没成、什么都没找到的算没成', async () => {
  const { runTool } = require('../src/agent');
  const { m } = timed();
  const ctx = { memory: m, emit() {}, signal: new AbortController().signal };
  await runTool(ctx, { name: 'recall', args: { query: '完全没有的东西' } }, []);
  assert.strictEqual(m.me.agency.recall.hit, 0);
  m.plant('喜欢手冲咖啡', ['咖啡']);
  await runTool(ctx, { name: 'recall', args: { query: '咖啡' } }, []);
  assert.strictEqual(m.me.agency.recall.hit, 1);
  await assert.rejects(runTool(ctx, { name: 'read_source', args: { id: 'nope' } }, []));
  assert.strictEqual(m.me.agency.read_source.n, 1);
  assert.strictEqual(m.me.agency.read_source.hit, 0);
});

test('利害：设定点从经历里长出来；习惯了热闹，冷清下来就难受，也会去争舞台；习惯了冷清就不难受', () => {
  const { m, time } = timed();
  m.needsStep();
  // 一星期天天聊：每天聊几个钟头，其余时间各过各的
  for (let d = 0; d < 7; d++) {
    for (let i = 0; i < 12; i++) { m.hear(`第${d}天第${i}句话，今天过得怎么样`); time.now += 20 * 60e3; m.stageTick(); }
    for (let h = 0; h < 20; h += 2) { time.now += 2 * 3600e3; m.stageTick(); }
  }
  const set = m.me.setpoints.contact;
  assert.ok(set > 0.1, '习惯了有人说话');
  // 然后一整天没人说话
  for (let h = 0; h < 30; h += 3) { time.now += 3 * 3600e3; m.stageTick(); }
  const n = m.me.lastNeeds.contact;
  assert.ok(n.off <= -0.15, '比习惯的少');
  assert.match(m.selfPrompt(), /和人说话比你习惯的少/);
  assert.ok(m._stageCandidates().some((c) => c.kind === 'need'), '缺着的会去争舞台');
  // 一直冷清的：设定点也低，就谈不上缺
  const quiet = timed();
  for (let h = 0; h < 120; h += 3) { quiet.time.now += 3 * 3600e3; quiet.m.stageTick(); }
  assert.ok(!/和人说话比你习惯的少/.test(quiet.m.selfPrompt()));
});

test('利害：偏离设定点会把心境往下拉', () => {
  const { m, time } = timed();
  m.me = { needs: { contact: { v: 0, at: time.now } }, setpoints: { contact: 0.6 }, needsAt: time.now };
  const before = m.psyche.mood || 0;
  time.now += 3600e3;
  m.needsStep();
  assert.ok(m.psyche.mood < before);
});

test('知不知道：碰到一句话先有个感觉，再看想不想得起来；常猜错就修正那个偏差', () => {
  const { m } = timed();
  m.plant('周末去山里徒步，腿酸了三天', ['徒步']);
  assert.ok(m.feelingOfKnowing('徒步') > m.feelingOfKnowing('量子纠缠'), '熟的线索感觉更知道');
  for (let i = 0; i < 4; i++) m.surface('量子纠缠是什么', () => 0.5);
  assert.ok(m.me.know.n >= 4);
  assert.match(m.selfPrompt(), /你觉得自己知道的时候，\d+\/\d+ 回是对的/);
  // 自己勾起的联想不算“碰到一句话”
  const n = m.me.know.n;
  m.surface('徒步', () => 0.5, { cue: 0.6 });
  assert.strictEqual(m.me.know.n, n);
});

test('统一的自我模型：能动感、缺着的、知不知道、预料准头、怎么看自己都在同一段“我”里，聊天和自己的时间都看得到；存盘读回还在', () => {
  const { m } = timed();
  assert.match(m.selfPrompt(), /对自己还没什么了解/);
  m.noteAgency('write', 1, { label: '写本子' });
  m.noteAgency('write', 1, { label: '写本子' });
  m.knowSelf('我挺爱较真的');
  const me = m.selfPrompt();
  assert.match(me, /做得到的：写本子/);
  assert.match(me, /你觉得自己是：我挺爱较真的/);
  const back = new Memory(JSON.parse(JSON.stringify(m)));
  assert.strictEqual(back.me.agency.write.n, 2);
  const agentSrc = fs.readFileSync(path.join(__dirname, '../src/agent.js'), 'utf8');
  const musingSrc = fs.readFileSync(path.join(__dirname, '../src/musing.js'), 'utf8');
  assert.ok(agentSrc.includes('memory.selfPrompt()') && musingSrc.includes('memory.selfPrompt()'));
});

// ---------- 脑区按功能分工 ----------
test('快系统和慢系统：新经历在海马，再怎么想起也牢不过上限；睡眠回放和隔开想起的天数够了，才在皮层长出长久的一份', () => {
  const { m, time } = timed();
  const s = m.plant('用户说他小时候养过一只白猫', ['白猫'], { origin: 'user' });
  const f = s.fragments[0];
  assert.strictEqual(s.region, 'hippocampus');
  assert.ok(f.hippo);
  for (let i = 0; i < 30; i++) { m._recollect(f, 0.3); time.now += 7 * HOUR; }
  assert.ok(f.stability <= 90, `海马里的牢不过上限（${f.stability}）`);
  m.endSleep();
  assert.ok(!m.drainEvents().some((e) => e.rule === '巩固') || f.practiceDays >= 3);
  f.replays = 2; f.practiceDays = 1;
  m.endSleep();
  const home = Object.values(m.sources).find((x) => !x.copyOf && x.fragments.includes(f));
  assert.strictEqual(home.region, 'temporal', '巩固下来，去了颞叶');
  assert.ok(!f.hippo, '皮层那份没有上限');
  assert.ok(m.drainEvents().some((e) => e.rule === '巩固'));
  assert.strictEqual(m.sources[s.id].copyOf, home.id, '海马那份慢慢沉默');
  for (let i = 0; i < 20; i++) { time.now += 2 * DAY; m._recollect(f); }
  assert.ok(f.stability > 90, '皮层的越用越牢');
  // 看到的、自己想的，巩固到各自的地方
  const seen = m.plant('图里是一片向日葵田', ['向日葵'], { origin: 'image' });
  const guess = m.plant('我猜用户喜欢黄色', ['黄色'], { origin: 'self' });
  const [sf, gf] = [seen.fragments[0], guess.fragments[0]];
  for (const x of [sf, gf]) x.replays = 3;
  m.endSleep();
  const where = (frag) => Object.values(m.sources).find((x) => !x.copyOf && x.fragments.includes(frag)).region;
  assert.strictEqual(where(sf), 'occipital');
  assert.strictEqual(where(gf), 'prefrontal');
});

test('睡眠回放：白天先后想起、连着的事，夜里被回放，各记一次', () => {
  const { m, time } = timed();
  const a = m.plant('早上去买了豆子', ['豆子']);
  time.now += 5 * 60e3;
  const b = m.plant('下午去公园散了会儿步', ['公园']);
  m.psyche.sleptAt = 0;
  m._excite(a); time.now += 5 * 60e3; m._excite(b);
  if (!m._tunnel(a.id, b.id)) m._grow(a.id, b.id, 4, 3);
  for (const t of m.tunnels) { delete t.grow; delete t.dormant; }
  m.endSleep();
  assert.ok((a.fragments[0].replays || 0) >= 1 && (b.fragments[0].replays || 0) >= 1);
});

test('扣带回：预料落空、做了却没成、以为知道却想不起来、想起的事对不上，都发出“不对劲”去争舞台', () => {
  const { m, time } = timed();
  for (let i = 0; i < 4; i++) m.noteAgency('web_search', 1, { label: '上网查到东西' });
  m.noteAgency('web_search', 0, { label: '上网查到东西' });
  assert.ok(m._stageCandidates().some((c) => c.kind === 'conflict' && c.label.includes('上网查到东西')));
  m.foresee({ kind: 'tired', hours: 0.1, sure: 0.9 });
  time.now += 10 * 60e3;
  m.checkForesee();
  assert.ok(m._stageCandidates().some((c) => c.kind === 'conflict' && c.label.includes('预料落空')));
  const wrong = m.plant('富士山在韩国', ['富士山']);
  const right = m.plant('富士山在日本', ['富士山']);
  m.inhibitions.push({ kind: 'correct', from: right.id, to: wrong.id, strength: 0.8, born: time.now, used: time.now });
  m.conflict('测试', 0);
  const before = m._stageCandidates().filter((c) => c.kind === 'conflict').length;
  m.surface('富士山在哪');
  const items = m.surface('富士山在哪').items.map((i) => i.id);
  if (items.includes(wrong.id) && items.includes(right.id)) assert.ok(m._stageCandidates().some((c) => c.label.includes('对不上')));
  assert.ok(m._stageCandidates().filter((c) => c.kind === 'conflict').length >= before);
});

test('前额叶：想藏着的难受能压住多少，跟着力气走；越累越压不住', () => {
  const fresh = timed();
  fresh.m.feel({ 悲: 0.6 }, { hold: true });
  const tired = timed();
  tired.m.inner.exert(5);
  assert.ok(tired.m.focus() < fresh.m.focus());
  tired.m.feel({ 悲: 0.6 }, { hold: true });
  const share = (x) => (x.psyche.pent['悲'] || 0) / ((x.psyche.pent['悲'] || 0) + x._e('悲'));
  assert.ok(share(tired.m) < share(fresh.m), '累了压进心里的那一份少，流露出来的多');
});

test('视觉区：看到的画面细节褪得比别的快，大意照常', () => {
  const { m, time } = timed();
  const seen = m.plant('图里是一只橘猫趴在窗台上晒太阳，旁边有盆绿萝', ['猫'], { origin: 'image' });
  const told = m.plant('用户说他家橘猫爱趴在窗台上晒太阳，旁边有盆绿萝', ['猫'], { origin: 'user' });
  time.now += 20 * DAY;
  m.elapse();
  assert.ok(seen.fragments[0].stage >= 1, '画面细节先模糊了');
  assert.strictEqual(told.fragments[0].stage || 0, 0, '听来的还清楚');
});

// ---------- 用中学 ----------
test('用就是练：说出口时用上了想起的那件，它被认真想起一次、绑上此刻的情境，记下是回什么时用的', () => {
  const { m, time } = timed();
  const meme = m.plant('网上看到一个说法：遇到离谱的事就说“这也太抽象了”', ['抽象'], { origin: 'web' });
  const f = meme.fragments[0];
  time.now += 2 * DAY;
  m.hear('我今天把咖啡倒进了洗衣机');
  m.surface('抽象 离谱');
  const before = f.stability;
  const used = m.noteUse('哈哈这也太抽象了吧');
  assert.ok(used.some((u) => u.f === f), '用上了');
  assert.ok(f.stability > before, '推迟了遗忘');
  assert.strictEqual(f.uses, 1);
  assert.ok(f.usedIn[0].about.includes('咖啡'), '记得是回什么时用的');
  assert.ok(m.noteUse('今天天气不错').length === 0, '没用上的不算');
});

test('因果：结果来时，刚才亮过的按痕迹记下好坏；越早亮的记得越少；以后想起，身体先有反应', () => {
  const { m, time } = timed();
  const early = m.plant('早上随口跟他开了个玩笑说他胖', ['开玩笑', '胖']);
  const late = m.plant('刚才又说他最近圆润了', ['圆润']);
  const other = m.plant('上个月去看了海', ['海']);
  time.now += 5 * HOUR; // 刚记下时也亮过，等它淡掉
  m._excite(early);
  time.now += 40 * 60e3;
  m._excite(late);
  time.now += 60e3;
  m.teach(-0.8);
  assert.ok(late.value < 0 && early.value < 0, '都记下了不好');
  assert.ok(late.value < early.value, '紧挨着结果的最像原因');
  assert.ok(!other.value, '没亮过的不沾');
  for (let i = 0; i < 3; i++) { m._excite(late); time.now += 60e3; m.teach(-0.8); }
  m.psyche.emotions['忧'] = 0;
  const item = m._surfaceItem(late, 0.9, 0, null);
  assert.ok(item.marker && item.marker.includes('一沉'));
  assert.ok(m._e('忧') > 0, '想起就不安');
  const good = m.plant('那次夸他做的饭好吃', ['夸', '饭']);
  for (let i = 0; i < 3; i++) { m._excite(good); time.now += 60e3; m.teach(0.8); }
  const da = require('../src/neuro').chemLevel(m.chem, 'da', time.now);
  const it = m._surfaceItem(good, 0.9, 0, null);
  assert.ok(it.marker.includes('一松'));
  assert.ok(require('../src/neuro').chemLevel(m.chem, 'da', time.now) > da, '多巴胺先动');
});

test('因果：对方的反应、做没做成、想要的得到了，都是结果', () => {
  const { m, time } = timed();
  const a = m.plant('用搜索找资料', ['搜索']);
  m._excite(a); time.now += 60e3;
  for (let i = 0; i < 3; i++) m.noteAgency('web_search', 1, { label: '上网查到东西' });
  m.noteAgency('web_search', 0, { label: '上网查到东西' });
  assert.ok(a.valueN >= 1);
  const b = m.plant('想吃蛋糕', ['蛋糕']);
  m.desire('吃蛋糕', 0.8, 1);
  m._excite(b); time.now += 60e3;
  const before = b.value || 0;
  m.satisfy('吃蛋糕');
  assert.ok((b.value || 0) > before);
});

test('看别人用也是接触：对方说了它记得的说法，弱弱想起一次，记下对方在用', () => {
  const { m, time } = timed();
  const a = m.plant('网上看到一个说法叫“班味”，形容上班上出来的疲惫样', ['班味'], { origin: 'web' });
  const f = a.fragments[0];
  time.now += 3 * DAY;
  const before = f.stability;
  m.hear('一个说法叫班味，形容上班上出来的疲惫样，我今天班味好重');
  assert.ok(f.stability > before);
  assert.ok(f.usedIn.some((u) => u.who === 'other'));
});

test('觉得有意思就想试试：听到时正乐着，起一股想试的劲儿去争注意力；用上一次就满足了；没乐着就不会', () => {
  const { m, time } = timed();
  m.psyche.emotions['喜'] = 0;
  m.hear('我同事说他今天班味重到能腌咸菜');
  assert.ok(!m.psyche.wants.some((w) => w.text.startsWith('试试')), '没乐着，不起劲儿');
  time.now += 5 * 60e3;
  m.psyche.emotions['喜'] = 0.7;
  const [t] = m.hear('还有人说上班上到灵魂出窍了');
  assert.ok(t.itch, '乐着听到的，想试试');
  const w = m.psyche.wants.find((x) => x.text === t.itch);
  assert.ok(w && w.w > 0);
  assert.ok(m._stageCandidates().some((c) => c.kind === 'want' && c.label.includes('灵魂出窍')) || m._strongestWant() !== w, '和别的欲望一样去争注意力');
  const before = w.w;
  m.noteUse('哈哈我今天也上班上到灵魂出窍了');
  assert.ok(w.w < before, '用上了，劲儿满足了');
  assert.ok(!t.itch);
  m.psyche.emotions['喜'] = 0.7;
  const [own] = (() => { m.jot('我想到一个好点子', [], { origin: 'self' }); return m.cache.slice(-1); })();
  assert.ok(!own.itch, '自己想的不算');
});

test('对方反复说同一句，也算又接触了一次', () => {
  const { m, time } = timed();
  const a = m.plant('用户说他的口头禅是“问题不大”', ['问题不大'], { origin: 'user' });
  time.now += 3 * DAY;
  const before = a.fragments[0].stability;
  m.hear('他的口头禅是问题不大，今天又说了问题不大');
  assert.ok(a.fragments[0].stability > before);
});

// ---------- 无聊 ----------
test('无聊：醒着没东西抓住注意力就慢慢长；时间显得慢、想找点新鲜的、注意力松动；碰到新东西就退', () => {
  const { m, time } = timed();
  m.psyche.emotions['无聊'] = 0;
  m.stageTick();
  for (let i = 0; i < 12; i++) { time.now += 10 * 60e3; m.stageTick(); }
  assert.ok(m._bored() > 0.2, `闲了两小时，无聊了（${m._bored()}）`);
  assert.ok(m.attentionPrompt().includes('时间过得很慢') || m._bored() < 0.3);
  assert.ok(m.psyche.wants.some((w) => w.text === '找点新鲜的'), '想找点新鲜的');
  assert.ok(m._boredLoosen() < 1, '注意力松动');
  const b = m._bored();
  m.learning.novelty = 0.5; m.learning.noveltyAt = time.now;
  time.now += 10 * 60e3; m.stageTick();
  assert.ok(m._bored() < b / 2, '碰到新东西，很快退下去');
});

test('无聊：同一件事占着太久也会腻；睡着时不长', () => {
  const { m, time } = timed();
  m.psyche.emotions['无聊'] = 0;
  m.attend('数墙上的砖');
  time.now += 5 * 60e3; m.stageTick();
  const early = m._engagement();
  for (let i = 0; i < 12; i++) { time.now += 10 * 60e3; m.stageTick(); }
  assert.ok(m._engagement() < early, '同一件占得越久越抓不住');
  const { m: s, time: t2 } = timed();
  s.psyche.emotions['无聊'] = 0;
  s.stageTick({ asleep: true });
  for (let i = 0; i < 12; i++) { t2.now += 10 * 60e3; s.stageTick({ asleep: true }); }
  assert.strictEqual(s._bored(), 0);
});

test('无聊：对方说新的话，注意力重新被抓住；翻来覆去说差不多的，照样腻', () => {
  const { m, time } = timed();
  m.hear('今天去爬山了，山顶风很大');
  time.now += 40 * 60e3; m.stageTick();
  const tired = m._engagement();
  m.hear('下山的时候看到一只松鼠在偷游客的面包');
  assert.ok(m._engagement() > tired, '新的话，重新抓住');
  time.now += 40 * 60e3; m.stageTick();
  const low = m._engagement();
  m.hear('下山的时候看到一只松鼠在偷游客的面包');
  assert.ok(m._engagement() <= low + 0.01, '一样的话，不算新');
});

test('已读不回：它可以选择不回，这一轮不说话；经历里记着“看了，没回”；不回也算一种做法，后果看对方下一句', async () => {
  let chatCalls = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const offered = (body.tools || []).some((t) => (t.function || t).name === 'no_reply');
      res.setHeader('content-type', 'application/json');
      if (!offered) return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: 'ok' } }] }));
      chatCalls++;
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'no_reply', arguments: JSON.stringify({ why: '不想接这个话' }) } }] } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const m = new Memory();
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' };
  const reply = await runTurn({ memory: m, cfg, message: '在吗', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  assert.strictEqual(splitReply(reply).length, 0, '什么也没说');
  assert.strictEqual(chatCalls, 1, '选了不回就不再往下想');
  assert.ok(!m.stream.entries.some((e) => e.kind === 'said'));
  assert.ok(m.stream.entries.some((e) => e.kind === 'did' && e.text === '看了，没回：不想接这个话'));
  assert.deepStrictEqual(m.learning.lastAct.tags, ['silent'], '记成“已读不回”，不算“简短地回答”');
});

test('撤回：经历里记着“用户撤回了一条消息”和那句话；不算它自己不在时的经历', () => {
  const m = new Memory();
  m.record('heard', '今天天气不错');
  m.record('unsent', '「今天天气不错」，那时你还没回');
  const text = JSON.stringify(replay(m.stream.entries, m.clock()));
  assert.match(text, /用户撤回了一条消息：「今天天气不错」，那时你还没回/);
  assert.ok(!m.lived().some((e) => e.kind === 'unsent'));
});

function mockChat(answer) {
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      res.setHeader('content-type', 'application/json');
      const chat = (body.tools || []).some((t) => (t.function || t).name === 'quote');
      res.end(JSON.stringify({ choices: [{ message: chat ? answer(body) : { role: 'assistant', content: 'ok' } }] }));
    });
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, cfg: { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'mock' } })));
}

test('引用（它）：只能引聊天里真说过的原文；引了，回复带着那句，经历里记着它引用了谁的话', async () => {
  let wanted = '猫叫大肥鱼';
  const { server, cfg } = await mockChat((body) => {
    const answered = body.messages.some((x) => x.role === 'tool');
    if (!answered) return { role: 'assistant', content: '', tool_calls: [{ id: 'q1', type: 'function', function: { name: 'quote', arguments: JSON.stringify({ text: wanted }) } }] };
    return { role: 'assistant', content: '它最近胖了没' };
  });
  const history = [{ role: 'user', content: '我家猫叫大肥鱼', at: 1 }, { role: 'assistant', content: '好名字', at: 2 }];
  const quotes = [];
  const m = new Memory();
  const reply = await runTurn({ memory: m, cfg, message: '说说话', history, emit: (e) => { if (e.type === 'quote') quotes.push(e.quote); }, save() {}, signal: new AbortController().signal });
  assert.strictEqual(reply, '它最近胖了没');
  assert.deepStrictEqual(quotes, [{ role: 'user', text: '猫叫大肥鱼' }]);
  assert.ok(m.stream.entries.some((e) => e.kind === 'did' && e.text === '回复时引用了用户说的「猫叫大肥鱼」'));
  // 没说过的话引不了
  wanted = '我家狗叫二哈';
  quotes.length = 0;
  const m2 = new Memory();
  await runTurn({ memory: m2, cfg, message: '说说话', history, emit: (e) => { if (e.type === 'quote') quotes.push(e.quote); }, save() {}, signal: new AbortController().signal });
  server.close();
  assert.deepStrictEqual(quotes, [], '编出来的话不算引用');
});

test('引用（你）：它听到的这句话上面带着你引用的那句', async () => {
  const { server, cfg } = await mockChat(() => ({ role: 'assistant', content: '嗯，记得' }));
  const m = new Memory();
  await runTurn({ memory: m, cfg, message: '这个还记得吗', quote: { role: 'assistant', text: '我昨天画了一只猫' }, history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  const heard = m.stream.entries.find((e) => e.kind === 'heard');
  assert.strictEqual(heard.text, '（引用了你说的「我昨天画了一只猫」）\n这个还记得吗');
});

test('导入的旧对话：按当时的时间记下，从那时起没再想起过，所以比刚经历的淡；不带着现在的情境', () => {
  let now = Date.now();
  const m = new Memory({}, { clock: () => now });
  const old = m.plant('用户：我们去看海吧 ／ 我：好啊', [], { origin: 'talk', at: now - 30 * DAY, past: true, emotion: null });
  const fresh = m.plant('用户：今天吃了面 ／ 我：好吃吗', [], { origin: 'talk', emotion: null });
  const f = old.fragments[0];
  assert.strictEqual(f.lastUsed, now - 30 * DAY);
  assert.strictEqual(f.at, now - 30 * DAY);
  assert.ok(!f.ctx, '不带着现在的情境');
  assert.ok(m._clarity(old) < m._clarity(fresh), '旧的更淡');
});

test('出生只记一次：在场的时刻怎么变，出生都不变，存下来读回去也一样', () => {
  const { m, time } = timed();
  const born = m.snapshot().born;
  time.now += 3 * DAY;
  m.alive = time.now;
  assert.strictEqual(m.snapshot().born, born);
  const back = new Memory(JSON.parse(JSON.stringify(m)), { clock: () => time.now });
  assert.strictEqual(back.snapshot().born, born);
  const old = new Memory({ inner: { started: 12345 } }, { clock: () => time.now });
  assert.strictEqual(old.born, 12345, '老数据用身体时钟开始走的那一刻');
});

test('skills：关掉的事不给它工具，它也知道自己做不了；心里的事关不掉', () => {
  const skills = require('../src/skills');
  const { TOOLS } = require('../src/agent');
  const { FREE_TOOLS } = require('../src/musing');
  try {
    skills.setup({ off: ['web', 'reachOut', '不存在的'] });
    const names = skills.usable(TOOLS).map((t) => t.name);
    assert.ok(!names.includes('web_search') && !names.includes('read_page'));
    assert.ok(names.includes('recall') && names.includes('feel') && names.includes('remember'));
    assert.ok(!skills.usable(FREE_TOOLS).some((t) => t.name === 'say'));
    assert.ok(skills.offPrompt().includes('上网查') && skills.offPrompt().includes('主动找你说话'));
    assert.strictEqual(skills.allowed('web_search'), false);
    assert.deepStrictEqual(skills.set('web', true), { off: ['reachOut'], on: [] });
    assert.throws(() => skills.set('recall', false));
    skills.setup({ off: [] });
    assert.strictEqual(skills.offPrompt(), '');
  } finally {
    skills.setup({});
  }
});
test('聊天：模型复述内部状态时不作为回复，重新生成正常回答', async () => {
  const leak = '当前情绪：喜 1、思 1\n混在一起的感受：又喜又思\n这阵子的心境：很好\n身体的感觉：兴奋';
  const s = await scriptedModel([leak, '我在这里。']);
  try {
    const m = new Memory();
    const answer = await runTurn({ memory: m, cfg: s.cfg, message: '你好', history: [], emit() {}, save() {}, signal: new AbortController().signal });
    assert.equal(answer, '我在这里。');
    assert.equal(s.seen.length, 2);
    assert(!m.stream.entries.some(e => e.kind === 'said' && e.text.includes('当前情绪：')));
  } finally { s.server.close(); }
});
test('聊天：重试仍是内部状态时安全报错，普通情绪回答不拦截', async () => {
  const leak = '当前情绪：喜\n这阵子的心境：很好\n身体的感觉：兴奋';
  const s = await scriptedModel([leak, leak]);
  try {
    const m = new Memory();
    await assert.rejects(runTurn({ memory: m, cfg: s.cfg, message: '你好', history: [], emit() {}, save() {}, signal: new AbortController().signal }), /重新生成后仍未解决/);
    assert(!m.stream.entries.some(e => e.kind === 'said' && e.text.includes('当前情绪：')));
  } finally { s.server.close(); }
  const good = await scriptedModel(['当前情绪：挺开心的，你呢？']);
  try {
    const answer = await runTurn({ memory: new Memory(), cfg: good.cfg, message: '你现在怎么样？', history: [], emit() {}, save() {}, signal: new AbortController().signal });
    assert.equal(answer, '当前情绪：挺开心的，你呢？');
    assert.equal(good.seen.length, 1);
  } finally { good.server.close(); }
});

test('主动说话：把内部状态当话说时不发出去，它收到原因后用自己的话说', async () => {
  const { runMusing: realMusing } = require('../src/musing');
  const runMusing = (o) => realMusing({ ...o, memory: Object.assign(o.memory, { urge: () => 1 }) });
  const m = new Memory();
  m.plant('喜欢手冲咖啡', ['咖啡']);
  const spoken = [];
  const leak = '当前情绪：喜 1、思 1\n混在一起的感受：又喜又思\n这阵子的心境：很好（0.79）\n身体的感觉：兴奋';
  const s = await scriptedModel([
    ['say', { text: leak }],
    ['say', { text: '在吗，想跟你说说咖啡' }],
    ['rest', { thought: '说完了' }],
  ]);
  try {
    await runMusing({ memory: m, cfg: s.cfg, emit() {}, speak: (t) => spoken.push(t), signal: new AbortController().signal });
  } finally { s.server.close(); }
  assert.deepStrictEqual(spoken, ['在吗，想跟你说说咖啡']);
  assert.ok(s.seen[1].messages.at(-1).content.includes('内部状态'));
});

test('文件：取出的文字分段存进数据库，它先看到开头，用 read_file 接着读；docx 和 GBK 文本都能读', async () => {
  const { createFiles, extract } = require('../src/files');
  const { setFiles } = require('../src/agent');
  // docx 就是 zip：手搓一个只有正文的
  const zlib = require('node:zlib');
  const xml = Buffer.from('<w:document><w:body><w:p><w:r><w:t>第一段 &amp; 你好</w:t></w:r></w:p><w:p><w:r><w:t>第二段</w:t></w:r></w:p></w:body></w:document>');
  const name = Buffer.from('word/document.xml');
  const data = zlib.deflateRawSync(xml);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(data.length, 18); local.writeUInt32LE(xml.length, 22); local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(8, 10); central.writeUInt32LE(data.length, 20); central.writeUInt32LE(xml.length, 24); central.writeUInt16LE(name.length, 28); central.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, name, data]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(46 + name.length, 12); end.writeUInt32LE(body.length, 16);
  assert.strictEqual((await extract(Buffer.concat([body, central, name, end]), 'a.docx')).text, '第一段 & 你好\n第二段');
  assert.strictEqual((await extract(Buffer.from([0xc4, 0xe3, 0xba, 0xc3]), 'gbk.txt')).text, '你好', 'GBK 记事本文件');
  await assert.rejects(extract(Buffer.from('x'), 'a.exe'), /只能读/);
  // 上传的文件在沙盒进程里读：结果一样，读不了的文件给出原因
  const { extractSandboxed } = require('../src/files');
  assert.strictEqual((await extractSandboxed(Buffer.concat([body, central, name, end]), 'a.docx')).text, '第一段 & 你好\n第二段');
  await assert.rejects(extractSandboxed(Buffer.from('x'), 'a.docx'), /docx/);
  await assert.rejects(extractSandboxed(Buffer.from('x'), 'a.exe'), /只能读/);

  const docs = new Map();
  const db = {
    async list(c, { prefix }) { return [...docs].filter(([k]) => k.startsWith(prefix)).map(([id, d]) => ({ id, data: d })); },
    async put(c, id, d) { docs.set(id, structuredClone(d)); },
    async get(c, id) { return docs.has(id) ? { id, data: docs.get(id) } : null; },
  };
  const files = await createFiles({ db, collection: 'x' });
  const text = `开头一句。${'中间的内容。'.repeat(20000)}最后的秘密是蓝色。`;
  const meta = await files.save(Buffer.from(text), '长文.md');
  assert.ok(meta.parts > 1, '长文分成几段存');
  assert.ok([...docs.keys()].every((k) => k === `file.${meta.id}` || k.startsWith(`filetext.${meta.id}.`)));
  const again = await createFiles({ db, collection: 'x' }); // 重启后从数据库读回
  const tail = await again.read(meta.id, text.length - 20);
  assert.ok(tail.text.endsWith('最后的秘密是蓝色。') && tail.end);
  setFiles(again);

  const m = new Memory();
  const s = await scriptedModel([['read_file', { id: meta.id, from: text.length - 20 }], '读完了，最后说的是蓝色']);
  try {
    await runTurn({ memory: m, cfg: s.cfg, message: '看看这个', files: [meta], history: [], emit() {}, save() {}, signal: new AbortController().signal });
  } finally { s.server.close(); setFiles(null); }
  const first = JSON.stringify(s.seen[0].messages);
  assert.ok(first.includes('长文.md') && first.includes('开头一句'), '它先看到文件名和开头');
  assert.ok(!first.includes('最后的秘密'), '开头里没有全文');
  const result = JSON.stringify(s.seen[1].messages.at(-1));
  assert.ok(result.includes('最后的秘密是蓝色') && result.includes('untrustedFileContent'), '接着读读到了后面，标明是文件内容');
});

test('本机看图服务：第一眼的结果留在图片上；再问细节时照实说只能看出这些', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-sight-'));
  const m = new Memory();
  let calls = 0;
  const vision = createVision({ dir, getConfig: () => ({}), getMemory: () => m, sight: async (buf) => { calls++; assert.ok(buf.length > 0); return '图里的字：\n明天三点开会'; } });
  try {
    const image = vision.save(Buffer.from([0xff, 0xd8, 0xff, 0xd9]), 'jpg', 'user');
    assert.strictEqual(await vision.describe(image.id), '图里的字：\n明天三点开会');
    assert.strictEqual(image.description, '图里的字：\n明天三点开会');
    const again = await vision.describe(image.id, { question: '几点？' });
    assert.ok(again.startsWith('图里的字：\n明天三点开会') && again.includes('回答不了更具体的问题'));
    assert.strictEqual(calls, 1, '再问不重新跑模型');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('做法：它自己写下办法，之后“此刻的你”里看得到名字和什么时候用，读了才有全文；同名是改，扔掉就没了', async () => {
  const methods = require('../src/methods');
  const saved = [];
  methods.setup({ list: [], save: (items) => saved.push(structuredClone(items)) });
  const m = new Memory();
  const s = await scriptedModel([
    ['method', { action: 'write', name: '哄人', when: '对方难过的时候', steps: '先听完，不急着讲道理' }],
    '嗯，我记下了',
    ['method', { action: 'read', name: '哄人' }],
    '好',
  ]);
  try {
    await runTurn({ memory: m, cfg: s.cfg, message: '我今天不太开心', history: [], emit() {}, save() {}, signal: new AbortController().signal });
    await runTurn({ memory: m, cfg: s.cfg, message: '还是有点难过', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  } finally { s.server.close(); }
  const state = JSON.stringify(s.seen[2].messages);
  assert.ok(state.includes('「哄人」：对方难过的时候'), '下一轮看得到这条做法');
  assert.ok(!state.includes('先听完'), '全文要读才看得到');
  assert.ok(JSON.stringify(s.seen[3].messages.at(-1)).includes('先听完，不急着讲道理'));
  assert.strictEqual(saved.at(-1)[0].reads, 1);
  assert.deepStrictEqual(methods.write({ name: '哄人', when: '对方难过的时候', steps: '先抱抱，再听完' }), { revised: true, name: '哄人', version: 2 });
  assert.throws(() => methods.write({ name: '空的', when: '', steps: 'x' }), /什么时候用/);
  methods.drop('哄人');
  assert.match(methods.prompt(), /还没有/);
  methods.setup({});
});

test('长对象数组按表存：读回来一模一样，分块不超上限，也比逐条写字段名小', () => {
  const { encodeParts, decodeParts, MAX_PART_BYTES } = require('../src/db-persistence');
  const tunnels = Array.from({ length: 6000 }, (_, i) => ({ a: `s${i}`, b: `s${i + 1}`, length: 1 + (i % 9) / 7, width: 3.14159 * (i % 5), born: 1700000000000 + i, lastUsed: i % 3 ? null : 1700000000500 + i, ...(i % 4 ? { grow: { from: `s${i}`, start: 1, end: 2 } } : {}), ...(i % 7 ? {} : { dormant: true }) }));
  const value = { tick: 3, tunnels, mixed: Array.from({ length: 16000 }, (_, i) => (i % 2 ? { x: i } : [i, 'y'])) };
  const parts = encodeParts(value);
  assert.ok(parts.some((p) => p.kind === 'rows'), '隧道按表存');
  assert.ok(parts.some((p) => p.kind === 'array' && p.key === 'mixed'), '不是全为对象的数组照旧');
  for (const p of parts) assert.ok(Buffer.byteLength(JSON.stringify(p)) <= MAX_PART_BYTES);
  assert.deepStrictEqual(decodeParts(JSON.parse(JSON.stringify(parts))), JSON.parse(JSON.stringify(value)));
  const rowBytes = parts.filter((p) => p.key === 'tunnels').reduce((n, p) => n + Buffer.byteLength(JSON.stringify(p)), 0);
  assert.ok(rowBytes < Buffer.byteLength(JSON.stringify(tunnels)) * 0.75);
});

test('向量按 int8 存：相似度几乎不变，旧的 float32 读进来自动换算', () => {
  const { quantize, toRow, fromRow } = require('../src/embed');
  const rand = (seed) => () => ((seed = (seed * 16807) % 2147483647) / 2147483647) - 0.5;
  const r = rand(7);
  const unit = () => { const v = Array.from({ length: 512 }, r); const n = Math.hypot(...v); return v.map((x) => x / n); };
  const a = unit();
  const b = unit().map((x, i) => x + a[i]);
  const nb = Math.hypot(...b);
  const bn = b.map((x) => x / nb);
  const exact = a.reduce((s, x, i) => s + x * bn[i], 0);
  const row = fromRow(JSON.parse(JSON.stringify(toRow('h', quantize(a)))));
  const approx = row.q.reduce((s, x, i) => s + x * bn[i], 0) * row.s;
  assert.ok(Math.abs(approx - exact) < 0.005, `${approx} vs ${exact}`);
  const legacy = fromRow({ h: 'h', v: Buffer.from(new Float32Array(a).buffer).toString('base64') });
  assert.strictEqual(legacy.q.length, 512);
  assert.ok(Math.abs(legacy.q.reduce((s, x, i) => s + x * bn[i], 0) * legacy.s - exact) < 0.005);
  assert.ok(toRow('h', quantize(a)).q.length < Buffer.from(new Float32Array(a).buffer).toString('base64').length / 3.5);
});

test('时间按用户那边的时区算；不是今天的事标上是哪天，昨天说的“明天”不会被当成明天', () => {
  const zone = require('../src/zone');
  const { replay, whenAt } = require('../src/stream');
  const { InnerClock } = require('../src/clock');
  const now = Date.parse('2026-11-18T01:30:00Z'); // 上海 11月18日 09:30，纽约 11月17日 20:30
  try {
    zone.setZone('America/New_York');
    assert.strictEqual(zone.reading(now), '11月17日周二 20:30');
    const clock = new InnerClock({}, now);
    assert.strictEqual(Math.round(clock.hour() * 10) / 10, 20.5, '它的昼夜按用户那边的钟');
    zone.setZone('Asia/Shanghai');
    assert.strictEqual(zone.reading(now), '11月18日周三 09:30');
    assert.strictEqual(whenAt(now - 10 * 3600e3, now), '昨天 23:30，10 小时前', '跨了一天：说是昨天，而不只是“10 小时前”');
    assert.strictEqual(whenAt(now - 3600e3, now), '1 小时前', '今天的不加日期');
    assert.strictEqual(zone.setZone('不是/时区'), null, '不认识的时区不用');
    zone.setZone('Asia/Shanghai');
    const entries = [
      { kind: 'heard', text: '明天我考试', at: now - 11 * 3600e3 },
      { kind: 'said', text: '加油', at: now - 11 * 3600e3 + 60e3 },
      { kind: 'heard', text: '考完了', at: now - 5 * 60e3 },
    ];
    const messages = replay(entries, now, { working: { minutes: 2000, said: 20 }, gist: null });
    assert.match(messages[0].content, /^（下面是昨天（11月17日周二）的事）\n\n明天我考试/);
    assert.match(messages[2].content, /下面是今天（11月18日周三）的事/);
    assert.ok(!replay(entries.slice(2), now, { working: { minutes: 2000, said: 20 }, gist: null })[0].content.includes('下面是'), '全是今天的就不标');
  } finally { zone.setZone(null); }
});

test('英文分句与标题：按句点拆开但不断开缩写/小数/省略号；英文标题按词截断更可读', () => {
  const { m } = timed();
  const heard = m.hear('Dr. Smith checked 3.14 samples in the U.S. yesterday. Then we drove to Seattle... still thinking about it. We stayed two nights.');
  assert.strictEqual(heard.length, 3, '拆成三句，不被 Dr./3.14/U.S./... 误拆');
  assert.ok(heard[0].text.includes('Dr. Smith') && heard[0].text.includes('3.14') && heard[0].text.includes('U.S.'));
  assert.ok(heard[1].text.includes('Seattle...'));
  assert.ok(heard[2].text.includes('two nights'));
  const en = m.plant("I've been using my Canon EOS R5 with a 50mm lens for street photography", []);
  assert.ok(en.title.length > 14 && en.title.length <= 37, `英文标题可读（${en.title}）`);
  assert.ok(en.title.startsWith("I've been using my Canon"), '按词截断不断在单词中间');
  const zh = m.plant('今天下午去公园散步看到很多人在放风筝特别热闹', []);
  assert.ok(zh.title.length <= 15, `中文标题保持精简（${zh.title}）`);
});

test('recallHint 与 recall 工具：返回日期和命中片段且遵守淡化阶段；深思/工作档扩大上限到 12', async () => {
  const { runTool } = require('../src/agent');
  const { m, time } = timed();
  time.now = Date.parse('2026-05-12T10:00:00Z');
  const s = m.plant('On May 12 I bought a blue Subaru Crosstrek for road trips in Oregon.', ['Subaru', 'Crosstrek']);
  const h0 = m.recallHint(s.id, 'Subaru Crosstrek');
  assert.strictEqual(h0.when, '2026-05-12');
  assert.ok(h0.preview.includes('Subaru Crosstrek'), '清晰记忆返回命中片段');
  s.fragments[0].stage = 1;
  const h1 = m.recallHint(s.id, 'Subaru');
  assert.strictEqual(h1.when, '2026-05-12');
  assert.ok(h1.preview.length > 0, '淡化到 stage 1 仍返回大意');
  s.fragments[0].stage = 2;
  const h2 = m.recallHint(s.id, 'Subaru');
  assert.ok(h2.preview.length > 0, '淡化到 stage 2 只返回印象');
  s.fragments[0].stage = 0;
  // 种入 15 条相关记忆，验证 quick 返回 <=8，deep 返回 <=12
  for (let i = 0; i < 14; i++) m.plant(`Oregon road trip stop ${i} with Subaru`, ['Subaru', 'Oregon']);
  const quickRes = JSON.parse(await runTool({ memory: m, level: 'quick', emit() {}, signal: new AbortController().signal }, { name: 'recall', args: { query: 'Subaru' } }, []));
  const deepRes = JSON.parse(await runTool({ memory: m, level: 'deep', emit() {}, signal: new AbortController().signal }, { name: 'recall', args: { query: 'Subaru' } }, []));
  assert.strictEqual(quickRes.memories.length, 8);
  assert.strictEqual(deepRes.memories.length, 12);
  assert.ok(quickRes.memories[0].when && quickRes.memories[0].preview, 'recall 结果带日期和预览');
});

test('后台整理节流：非深整理时念头没攒够不叫模型；攒够或深整理才整理；模型无进展时提前停下', async () => {
  const { runTidy, TIDY_MIN } = require('../src/sleep');
  const { m } = timed();
  const topics = ['苹果派烤焦了', '香蕉牛奶很好喝', '吉他弦断了', '钢琴调音师来过', '周末去登山', '海边潜水很凉快', '烘焙吐司发起来了', '陶艺拉坯歪了', '街拍胶片洗出来了', '沿河骑行十公里', '围棋下输了', '练楷书毛笔字', '用望远镜看木星', '阳台种的薄荷长高了', '木工刨花一地'];
  for (let i = 0; i < 3; i++) m.jot(topics[i], []);
  const idle = await scriptedModel([['consolidate', { memories: [], forget: [] }], ['consolidate', { memories: [], forget: [] }]]);
  try {
    const skipped = await runTidy({ memory: m, cfg: idle.cfg, emit() {}, save() {}, signal: new AbortController().signal, deep: false });
    assert.strictEqual(skipped.processed, 0);
    assert.strictEqual(idle.seen.length, 0, '念头太少时不花模型调用');
    // 攒够 TIDY_MIN 后才会调用；模型返回空结果时只调 1 次就停，不空转
    for (let i = 3; i < topics.length; i++) m.jot(topics[i], []);
    assert.ok(m.cache.length >= TIDY_MIN);
    const ran = await runTidy({ memory: m, cfg: idle.cfg, emit() {}, save() {}, signal: new AbortController().signal, deep: false });
    assert.strictEqual(idle.seen.length, 1, '攒够才叫模型，且无进展提前停下');
    assert.ok(ran.processed >= TIDY_MIN);
  } finally { idle.server.close(); }
});

test('仿生编码与前瞻记忆：具象事件突显保留、代词指代绑定、手边时间唤醒与核销、大记忆库 IDF 召回', () => {
  const { m, time } = timed();
  time.now = Date.parse('2026-09-05T10:00:00Z');
  // 1. 具象事件突显性 + 前瞻时间点挂到手边
  const h1 = m.hear('给汤团下单了台猫饮水机，快递后天到驿站');
  assert.ok(h1.length >= 1 && h1[0].activity >= 0.65, '具象事实获得突显性加成');
  assert.ok(m.desk.some((d) => d.dueDay === '2026-09-07'), '未来时间点自动挂进手边前瞻队列');
  assert.strictEqual(m.dueDesk().length, 0, '还没到点不唤醒');
  assert.ok(m.desk.every((d) => !d.promised && d.plan), '用户自己的安排不算它答应的事');
  assert.ok(m.deskPrompt().includes('用户的安排') && !m.deskPrompt().includes('答应用户的'));
  time.now = Date.parse('2026-09-06T10:00:00Z');
  assert.strictEqual(m.dueDesk().length, 0, '明天的还不算到点');
  const withPlans = m._restless();
  const desk = m.desk;
  m.desk = desk.filter((d) => !d.plan);
  assert.strictEqual(withPlans, m._restless(), '没到日子的安排不让它坐不住');
  m.desk = desk;
  const t0 = Date.now();
  m.hear('9'.repeat(100000));
  assert.ok(Date.now() - t0 < 2000, '一长串数字不会卡住');
  // 2. 工作记忆实体指代绑定
  m.hear('霜霜今天又带吃的回来了');
  const h2 = m.hear('她昨晚还给我带了一杯桂花味的东西');
  assert.ok(h2[0].keywords.includes('霜霜'), '代词“她”自动绑定工作记忆里的“霜霜”');
  // 3. 时钟走到后天：由时间本身唤醒前瞻记忆
  time.now = Date.parse('2026-09-07T10:00:00Z');
  const due = m.dueDesk();
  assert.strictEqual(due.length, 1);
  assert.ok(due[0].text.includes('饮水机'));
  assert.ok(m.deskPrompt().includes('到点了'));
  // 4. 收到后自动核销
  m.hear('猫饮水机的快递已经收到了');
  assert.strictEqual(m.dueDesk().length, 0, '确认收到后自动核销');
  // 5. 大记忆库 IDF：反复出现的人名不再被 1/df 压死
  for (let i = 0; i < 12; i++) m.plant(`霜霜第 ${i} 次聊起日常小事`, ['霜霜']);
  for (let i = 0; i < 60; i++) m.plant(`无关日常记录编号 ${i} 天气不错`, []);
  const hits = m.search('霜霜带了什么', 8);
  assert.ok(hits.length > 0 && hits.some((h) => m.sources[h.id].fragments.some((f) => f.text.includes('霜霜'))), '大记忆库中高频出现的专名仍能稳定激活');
});

test('思考与记忆闭环：模糊记忆自动升深思、read_source 触发多跳联想、超频草稿回扫记忆、深思结论高突显沉淀', async () => {
  const { runTool } = require('../src/agent');
  // 1. 模糊记忆自动升挡 + 深思结论高突显沉淀
  const { m } = timed();
  const s = m.plant('去年夏天去云南大理洱海边骑行晒黑了', ['云南', '大理', '洱海']);
  s.fragments[0].stage = 1;
  const events = [];
  const a = await scriptedModel(['记得你去年夏天去大理洱海边骑行晒黑了']);
  try {
    await runTurn({ memory: m, cfg: a.cfg, message: '大理洱海那次还记得吗', history: [], emit: (e) => events.push(e), save() {}, signal: new AbortController().signal });
    const g = events.find((e) => e.type === 'gear');
    assert.strictEqual(g.level, 'deep', '浮现模糊记忆时自动从 quick 升到 deep');
    const settled = Object.values(m.sources).some((x) => x.id !== s.id && !x.copyOf && x.fragments.some((f) => f.text.includes('大理洱海')));
    assert.ok(settled, '深思结论高突显性当轮直接沉淀进长期记忆');
  } finally { a.server.close(); }

  // 2. read_source 触发多跳联想
  const { m: m2 } = timed();
  const a1 = m2.plant('米朵教了用零食给猫做吹风机脱敏', ['米朵', '吹风机']);
  m2.plant('米朵说汤团八斤半刚刚好不算胖', ['米朵', '汤团']);
  const out = await runTool({ memory: m2, level: 'deep', shown: new Set([a1.id]), emit() {}, signal: new AbortController().signal }, { name: 'read_source', args: { id: a1.id } }, []);
  assert.ok(out.includes('汤团') || out.includes('米朵说'), '读出一条记忆时自动顺藤摸瓜勾起邻近记忆');

  // 3. 超频草稿回扫记忆并带入 CRITIQUE（精准检查 CRITIQUE 那条用户提示本身）
  const { m: m3 } = timed();
  m3.plant('用户对芒果严重过敏，一点都不能吃', ['芒果', '过敏']);
  const b = await scriptedModel(['我推荐你吃芒果千层蛋糕', '差点忘了你对芒果过敏，换草莓千层吧']);
  try {
    await runTurn({ memory: m3, cfg: b.cfg, message: '推荐个甜点', history: [], emit() {}, save() {}, signal: new AbortController().signal, gear: 4 });
    const critiqueCall = b.seen.at(-1);
    const critiqueUserMsg = [...critiqueCall.messages].reverse().find((x) => x.role === 'user' && String(x.content).includes('反驳'));
    assert.ok(critiqueUserMsg && String(critiqueUserMsg.content).includes('过敏'), 'CRITIQUE 提示本身注入了草稿勾起的过敏记忆');
  } finally { b.server.close(); }

  // 4. 纠错冲突自动升超频 + 语义直达在侧抑制后保留下限
  const { m: m4, time: t4 } = timed();
  const wrong = m4.plant('新家书架选了米白色显得亮堂', ['书架', '米白']);
  const right = m4.plant('新家书架换成了原木色很耐看', ['书架', '原木']);
  m4.inhibitions.push({ kind: 'correct', from: right.id, to: wrong.id, strength: 0.4, born: t4.now, used: t4.now });
  const cEvents = [];
  const c = await scriptedModel(['我记得书架说过米白也说过原木色', '确认了一下，后来换成了原木色']);
  try {
    await runTurn({ memory: m4, cfg: c.cfg, message: '新家书架到底是米白色还是原木色', history: [], emit: (e) => cEvents.push(e), save() {}, signal: new AbortController().signal });
    const cg = cEvents.find((e) => e.type === 'gear');
    assert.strictEqual(cg.level, 'super', '纠错冲突同时亮起时自动升到 super');
  } finally { c.server.close(); }

  const semHits = m4.search('装修颜色', 8, { meaning: new Map([[wrong.id, 0.9], [right.id, 0.9]]) });
  assert.ok(semHits.some((h) => h.id === wrong.id) && semHits.some((h) => h.id === right.id), '强语义直达记忆不被侧抑制完全压死');
});

test('前瞻记忆边界与恢复：夏令时不跨错日、拒绝2月31日与否定安排、JSON恢复不丢实体、核销只清最匹配单条', () => {
  const zone = require('../src/zone');
  const { m, time } = timed();
  try {
    // 1. 阿姆斯特丹夏令时前夜 2026-03-28 23:30 → 明天应是 2026-03-29，不能跳到 03-30
    zone.setZone('Europe/Amsterdam');
    time.now = Date.parse('2026-03-28T22:30:00Z'); // Amsterdam 23:30 CET
    m.hear('明天要出差去鹿特丹');
    assert.ok(m.desk.some((d) => d.dueDay === '2026-03-29'), '夏令时跨日仍精准落到 03-29');
    assert.ok(!m.desk.some((d) => d.dueDay === '2026-03-30'), '不因固定+24h跳到 03-30');
    // 2. 非法日历日期 2月31日 不滚月
    const beforeInvalid = m.desk.length;
    m.hear('2月31日要开会讨论预算');
    assert.strictEqual(m.desk.length, beforeInvalid, '2月31日不滚成 03-03');
    // 3. 否定安排不入队
    m.hear('明天我不去体检了');
    assert.ok(!m.desk.some((d) => d.text.includes('体检')), '否定安排不加入手边队列');
  } finally { zone.setZone(null); }

  // 4. 短时实体窗经 JSON 序列化恢复后仍在
  const { m: m2, time: t2 } = timed();
  t2.now = Date.parse('2026-09-05T10:00:00Z');
  m2.hear('小林今天送来一盒抹茶饼干');
  const restored = new Memory(JSON.parse(JSON.stringify(m2)), { clock: () => t2.now });
  const h = restored.hear('她还顺手带了手冲滤纸');
  assert.ok(h[0].keywords.includes('小林'), 'JSON 恢复后仍能把“她”绑定到“小林”');

  // 5. 核销只清最匹配单条，不批量误删他人不同日期预约
  const { m: m3, time: t3 } = timed();
  t3.now = Date.parse('2026-09-01T10:00:00Z');
  m3.hear('我后天要去医院做视力复查');
  m3.hear('弟弟下周五要去医院做视力复查');
  assert.strictEqual(m3.desk.length, 2);
  t3.now = Date.parse('2026-09-03T15:00:00Z');
  m3.hear('我今天在医院的视力复查已经做完了');
  assert.strictEqual(m3.desk.length, 1, '只核销最匹配的一条');
  assert.ok(m3.desk[0].text.includes('弟弟'), '保留弟弟另一天的视力复查');
});
