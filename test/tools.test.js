'use strict';
// 新工具：跑代码（沙盒）、交文件（Word/Excel/PPT/CSV）、定时、资料库，以及到点了它去做定好的事
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { runCode } = require('../src/sandbox');
const ooxml = require('../src/ooxml');
const { createMade } = require('../src/made');
const { extract } = require('../src/files');
const zone = require('../src/zone');
const { createSchedule, parseWhen, nextTime } = require('../src/schedule');
const { createLibrary } = require('../src/library');
const { Memory } = require('../src/memory');
const agent = require('../src/agent');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gm-tools-'));

test('跑代码：算数、读 CSV、存文件、return 的值带回来', async () => {
  const r = await runCode('const rows = csv(files.a); const sum = rows.slice(1).reduce((n, r) => n + r[1], 0); print("合计", sum); save("合计.csv", [["合计", sum]]); return sum * 2;', { inputs: { a: '名字,数\n甲,1.5\n乙,2' } });
  assert.equal(r.output.trim(), '合计 3.5');
  assert.equal(r.result, '7');
  assert.deepEqual(r.files, [{ name: '合计.csv', text: '合计,3.5' }]);
});

test('跑代码：沙盒里没有网、没有 require、钻不出去；死循环会被停掉；报错带行号', async () => {
  const r = await runCode('return [typeof fetch, typeof require, typeof process, typeof setTimeout].join(",")');
  assert.equal(r.result, 'undefined,undefined,undefined,undefined');
  await assert.rejects(runCode('return print.constructor("return process")().env'), /eval|new Function/);
  await assert.rejects(runCode('while (true) {}', { timeoutMs: 1500 }), /停掉/);
  await assert.rejects(runCode('const a = 1;\nnull.x;'), (e) => e.line === 2);
});

test('Word：Markdown 变成 docx，取回文字对得上（标题、列表、表格、链接）', async () => {
  const md = '# 调研\n\n第一段**粗体**和[链接](https://example.com)。\n\n## 一、历史\n\n- 甲\n- 乙\n\n1. 第一\n2. 第二\n\n| 店 | 价 |\n|---|---|\n| 马子禄 | 18 |';
  const buf = ooxml.docx(md, { title: '调研' });
  const back = await extract(buf, 'x.docx');
  for (const want of ['调研', '第一段粗体和链接。', '一、历史', '甲', '第二', '马子禄', '18']) assert.ok(back.text.includes(want), want);
});

test('Excel：数字是数字、公式、重名的表自动改名；读回来是 CSV', async () => {
  const buf = ooxml.xlsx([{ name: '店铺', rows: [['店名', '价格'], ['马子禄', 18], ['东,方宫', '16'], ['合计', '=SUM(B2:B3)']] }, { name: '店铺', rows: [['x']] }]);
  const back = await extract(buf, 'x.xlsx');
  assert.match(back.text, /# 工作表：店铺\n店名,价格\n马子禄,18\n"东,方宫",16\n合计(,|\n)/);
  assert.match(back.text, /# 工作表：店铺\(2\)/);
  const unzipped = buf.toString('latin1');
  assert.ok(unzipped.includes('xl/worksheets/sheet2.xml'));
});

test('交文件：docx、xlsx、pptx、csv 都存下来，能找到、能下载', async () => {
  const made = createMade({ dir: tmp() });
  const doc = await made.make({ format: 'docx', name: '报告', content: '# 报告\n\n正文' });
  const sheet = await made.make({ format: 'xlsx', name: '表', sheets: [{ name: '一', rows: [['a', 'b'], [1, 2]] }] });
  const deck = await made.make({ format: 'pptx', name: '演示', slides: [{ title: '封面', subtitle: '副标题' }, { title: '第二页', bullets: ['一', { text: '一点一', level: 1 }] }] });
  const csv = await made.make({ format: 'csv', name: '数据', rows: [['名', '值'], ['甲', '1,5']] });
  assert.deepEqual([doc.name, sheet.name, deck.name, csv.name], ['报告.docx', '表.xlsx', '演示.pptx', '数据.csv']);
  assert.equal(fs.readFileSync(made.fileOf(csv.id).path, 'utf8'), '﻿名,值\n甲,"1,5"');
  assert.ok(fs.readFileSync(made.fileOf(deck.id).path).toString('latin1').includes('ppt/slides/slide2.xml'));
  assert.deepEqual(made.list().map((m) => m.id), [csv.id, deck.id, sheet.id, doc.id]);
  // 没有浏览器也交得出 PDF（自己排版）；浏览器排失败时也退回自己排
  const pdfMd = '# 标题\n\n正文 **粗体** 和 English。\n\n| 项 | 金额 |\n|---|---|\n| 甲 | 1,200 |\n\n1. 一\n   - 一点一\n2. 二';
  for (const m of [made, createMade({ dir: tmp(), pdf: async () => { throw new Error('浏览器坏了'); } })]) {
    const p = await m.make({ format: 'pdf', name: 'x', content: pdfMd });
    const buf = fs.readFileSync(m.fileOf(p.id).path);
    assert.equal(p.name, 'x.pdf');
    assert.ok(buf.subarray(0, 8).toString('latin1').startsWith('%PDF-1.4'));
    assert.ok(buf.toString('latin1').trimEnd().endsWith('%%EOF'));
    assert.match(buf.toString('latin1'), /\/Count 1 /);
  }
  await assert.rejects(made.make({ format: 'pptx', name: 'x', slides: [] }), /slides/);
  // 重新打开还在
  assert.equal(createMade({ dir: path.dirname(made.fileOf(doc.id).path) }).find(doc.id).name, '报告.docx');
});

test('定时：读懂各种时间说法，按用户那边的钟', () => {
  zone.setZone('Asia/Shanghai');
  const now = Date.parse('2026-11-29T22:00:00+08:00');
  const at = (w) => new Date(parseWhen({ when: w }, now)).toISOString();
  assert.equal(at('08:30'), '2026-11-30T00:30:00.000Z', '只说几点、今天已经过了，就是明天');
  assert.equal(at('23:30'), '2026-11-29T15:30:00.000Z');
  assert.equal(at('后天 晚上8点'), '2026-12-01T12:00:00.000Z');
  assert.equal(at('2026-12-25 20:00'), '2026-12-25T12:00:00.000Z');
  assert.equal(at('下午3点半'), '2026-11-30T07:30:00.000Z');
  assert.equal(parseWhen({ minutes: 30 }, now), now + 30 * 60000);
  assert.throws(() => parseWhen({ when: '2026-11-01 08:00' }, now), /过去/);
  assert.throws(() => parseWhen({ when: '随便什么时候' }, now), /看不懂/);
  // 工作日：周五之后是下周一
  const fri = { at: Date.parse('2026-12-04T08:00:00+08:00'), repeat: 'weekdays' };
  assert.equal(new Date(nextTime(fri, fri.at)).toISOString(), '2026-12-07T00:00:00.000Z');
  const monthEnd = { at: Date.parse('2027-01-31T09:00:00+08:00'), repeat: 'monthly' };
  assert.equal(new Date(nextTime(monthEnd, monthEnd.at)).toISOString(), '2027-02-28T01:00:00.000Z', '没有 31 号的月份就月底');
  zone.setZone(null);
});

test('定时：到点的交出去一次；重复的推到下一次，一次性的拿掉；存下来', () => {
  zone.setZone('Asia/Shanghai');
  let t = Date.parse('2026-11-29T22:00:00+08:00');
  let saved = null;
  const s = createSchedule({ now: () => t, saved: (v) => { saved = v; } });
  s.add({ what: '提醒喝水', when: '08:00', repeat: 'daily' });
  s.add({ what: '查新闻', minutes: 30, task: true });
  assert.equal(saved.length, 2);
  assert.match(s.prompt(), /s2：今天 22:30 要做：查新闻/);
  t = Date.parse('2026-11-30T08:00:10+08:00');
  const due = s.takeDue();
  assert.deepEqual(due.map((x) => [x.what, x.next]), [['查新闻', null], ['提醒喝水', '明天 08:00']]);
  assert.ok(due[0].late, '晚了十分钟以上');
  assert.deepEqual(s.takeDue(), [], '交过一次就不再交');
  assert.equal(s.size(), 1);
  assert.throws(() => s.cancel('s9'), /没有/);
  s.cancel('s1');
  assert.equal(saved.length, 0);
  // 重启后接着用
  const again = createSchedule({ items: [{ id: 's5', what: 'x', at: t + 60000, repeat: 'none' }], now: () => t });
  assert.equal(again.add({ what: 'y', minutes: 5 }).id, 's6');
  zone.setZone(null);
});

test('资料库：在所有文件里按问题挑段落，带文件和位置', async () => {
  const texts = {
    'file-1': `${'无关的开头。'.repeat(200)}\n兰州牛肉面始于清朝，马保子在 1915 年首创热锅子面。\n${'其他内容。'.repeat(100)}`,
    'file-2': '这是一份讲天气的文件，今天晴。',
  };
  const store = {
    list: () => [{ id: 'file-1', name: '牛肉面.md', kind: 'md', chars: texts['file-1'].length, at: 2 }, { id: 'file-2', name: '天气.txt', kind: 'txt', chars: 10, at: 1 }],
    text: async (id) => texts[id],
  };
  const lib = createLibrary(store);
  const r = await lib.search('马保子 牛肉面');
  assert.equal(r.results[0].id, 'file-1');
  assert.match(r.results[0].text, /马保子/);
  assert.ok(r.results[0].from > 0 && texts['file-1'].slice(r.results[0].from).includes('马保子'));
  assert.ok(!r.results.some((x) => x.id === 'file-2'));
  assert.deepEqual(lib.list().map((f) => f.id), ['file-1', 'file-2']);
});

test('工具：make_file / run_code / schedule 在对话里能用，做的文件会告诉页面', async () => {
  const made = createMade({ dir: tmp() });
  agent.setMade(made);
  const sched = createSchedule();
  agent.setSchedule(sched);
  const memory = new Memory();
  const events = [];
  const ctx = { memory, emit: (e) => events.push(e), signal: new AbortController().signal };
  const out = JSON.parse(await agent.runTool(ctx, { name: 'make_file', args: { format: 'xlsx', name: '账', sheets: [{ name: '账', rows: [['项', '钱'], ['饭', 30]] }] } }, []));
  assert.equal(out.ok, true);
  assert.equal(events.find((e) => e.type === 'made').file.name, '账.xlsx');
  const code = JSON.parse(await agent.runTool(ctx, { name: 'run_code', args: { code: 'save("x.json", {a: 1}); return 6 * 7' } }, []));
  assert.equal(code.result, '42');
  assert.equal(code.saved[0].name, 'x.json');
  const bad = JSON.parse(await agent.runTool(ctx, { name: 'run_code', args: { code: 'nope(' } }, []));
  assert.equal(bad.ok, false);
  const added = JSON.parse(await agent.runTool(ctx, { name: 'schedule', args: { action: 'add', what: '提醒买菜', minutes: 10 } }, []));
  assert.equal(added.id, 's1');
  assert.equal(JSON.parse(await agent.runTool(ctx, { name: 'schedule', args: { action: 'list' } }, [])).items.length, 1);
  assert.ok(memory.stream.entries.some((e) => e.kind === 'did' && e.text.includes('定好了')));
  agent.setMade(null);
  agent.setSchedule(null);
});

test('到点了：它去做定好的事，经历里记的是“到了定好的时间”，交回要说的话', async () => {
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      seen.push(JSON.stringify(body.messages));
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '到点啦，记得去买菜' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'm' };
  const memory = new Memory();
  const reply = await agent.runErrand({ memory, cfg, item: { what: '提醒买菜', task: false, at: Date.now() }, emit() {}, signal: new AbortController().signal });
  server.close();
  assert.equal(reply, '到点啦，记得去买菜');
  assert.ok(memory.stream.entries.some((e) => e.kind === 'due' && e.text.includes('提醒买菜')));
  assert.ok(!memory.stream.entries.some((e) => e.kind === 'heard'), '不当成用户说了话');
  assert.match(seen[0], /到了你定好的时间/);
});

test('定时：对方说“21:50 给我发消息”，它没定就想说“到点了”——提醒一次，它用 schedule 定下来', async () => {
  zone.setZone('Asia/Shanghai');
  const sched = createSchedule();
  agent.setSchedule(sched);
  const seen = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw);
      const tools = (body.tools || []).map((t) => t.function.name);
      res.setHeader('content-type', 'application/json');
      const reply = (message) => res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', ...message } }] }));
      if (tools.includes('judge')) return reply({ content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: JSON.stringify({ depth: 'normal' }) } }] });
      const text = JSON.stringify(body.messages);
      seen.push({ tools, nudged: text.includes('还没用 schedule 定下来'), told: text.includes('定时：对方要你过一会儿') });
      if (body.messages.some((m) => m.role === 'tool')) return reply({ content: '好，定在 21:50，到时候发你' });
      if (text.includes('还没用 schedule 定下来')) return reply({ content: null, tool_calls: [{ id: 's', type: 'function', function: { name: 'schedule', arguments: JSON.stringify({ action: 'add', what: '给对方发一条消息（对方在测试定时）', minutes: 3 }) } }] });
      return reply({ content: '21:50，到点了' });
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'm' };
  const reply = await agent.runTurn({ memory: new Memory(), cfg, message: '这样，我再测试一下，21：50给我发一条信息', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  agent.setSchedule(null);
  zone.setZone(null);
  assert.equal(reply, '好，定在 21:50，到时候发你');
  assert.equal(sched.size(), 1, '真的定下来了');
  assert.ok(seen[0].tools.includes('schedule') && seen[0].told, '一开始就告诉它要用 schedule');
  assert.ok(!seen[0].nudged && seen[1].nudged, '没定就想回话，提醒了一次');
});

test('定时：不是要定时的话，不会多提醒', async () => {
  agent.setSchedule(createSchedule());
  let chats = 0;
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const tools = (JSON.parse(raw).tools || []).map((t) => t.function.name);
      res.setHeader('content-type', 'application/json');
      if (tools.includes('judge')) return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: '{"depth":"normal"}' } }] } }] }));
      chats++;
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '是啊，刚才没叫你' } }] }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'm' };
  await agent.runTurn({ memory: new Memory(), cfg, message: '你也没叫我啊', history: [], emit() {}, save() {}, signal: new AbortController().signal });
  server.close();
  agent.setSchedule(null);
  assert.equal(chats, 1);
});

test('Excel 读进来：远处一个空的带格式格子（XFD 列）不会让每行补出上万个逗号', async () => {
  const wb = '<workbook xmlns:r="r"><sheets><sheet name="表" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const rels = '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>';
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c><c r="B1"><v>2</v></c><c r="XFD1" s="3"/></row><row r="2"><c r="A2"><v>1</v></c><c r="XFC2" t="inlineStr"><is><t>远</t></is></c></row></sheetData></worksheet>';
  const buf = ooxml.zip([['xl/workbook.xml', wb], ['xl/_rels/workbook.xml.rels', rels], ['xl/worksheets/sheet1.xml', sheet]]);
  const back = await extract(buf, 'x.xlsx');
  assert.equal(back.text, '# 工作表：表\na,2\n1');
});

test('一步里的几个读文件一起读，结果按发出的顺序；做事的工具还是一个一个来', async () => {
  let now = 0;
  let most = 0;
  agent.setFiles({
    read: async (id) => {
      now++; most = Math.max(most, now);
      await new Promise((r) => setTimeout(r, 30));
      now--;
      if (id === 'bad') throw new Error('没有这个文件');
      return { id, name: id, from: 0, to: 1, total: 1, text: id };
    },
  });
  const ctx = { memory: new Memory({}), emit: () => {}, signal: new AbortController().signal };
  const calls = ['a', 'b', 'bad', 'c'].map((id, k) => ({ id: `t${k}`, name: 'read_file', args: { id } }));
  calls.splice(2, 0, { id: 'x', name: 'check_clock', args: {} });
  const out = await agent.runCalls(ctx, calls, []);
  assert.deepEqual(out.map((r) => r.id), ['t0', 't1', 'x', 't2', 't3']);
  assert.equal(most, 2); // a、b 一起；看表隔开；bad、c 一起
  assert.ok(out[3].isError && /没有这个文件/.test(out[3].content));
  assert.match(out[4].content, /"text":"c"/);
  agent.setFiles(null);
});

test('PDF 用的 HTML：嵌套列表不占上一层的编号；数字列靠右', () => {
  const html = ooxml.html('# 题\n\n1. 一\n   - 甲\n   - 乙\n2. 二\n\n| 项 | 金额 |\n|---|---|\n| 房租 | 3,000 |\n| 水电 | 260.5 |');
  assert.match(html, /<ol><li>一<ul><li>甲<\/li><li>乙<\/li><\/ul><\/li><li>二<\/li><\/ol>/);
  assert.match(html, /<td style="text-align:right">3,000<\/td>/);
  assert.match(html, /<h1 class="title">题<\/h1>/);
  assert.deepEqual(ooxml.blocks('| a | b | c |\n|:--:|--:|---|\n| x | 1 | 2 |')[0].align, ['center', 'right', 'right']);
});

test('Word/PDF：只有 http、https 的链接会变成链接', () => {
  const html = ooxml.html('[好](https://example.com) [坏](javascript:alert(1)) [信](mailto:a@b.c)');
  assert.match(html, /href="https:\/\/example.com"/);
  assert.ok(!/href="javascript/.test(html));
  assert.match(html, /坏/);
});
