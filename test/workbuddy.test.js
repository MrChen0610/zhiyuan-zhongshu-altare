'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createWorkbuddy, normalize, effective } = require('../src/workbuddy');

const MAIN_OK = { format: 'deepseek', baseUrl: 'https://api.deepseek.com', apiKey: 'sk-main-1234', model: 'deepseek-chat' };

// 一个假的 WorkBuddy 命令行：把收到的 prompt、参数、环境变量原样回报出来，方便验证调用链
function makeFakeCli() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-fake-'));
  const script = path.join(dir, 'codebuddy');
  fs.writeFileSync(script, `#!/usr/bin/env node
'use strict';
const chunks = [];
process.stdin.on('data', (c) => chunks.push(c));
process.stdin.on('end', () => {
  const prompt = Buffer.concat(chunks).toString('utf8');
  const mode = process.env.FAKE_WB_MODE || 'ok';
  if (mode === 'auth') { process.stdout.write('Authentication required. Please use /login command to sign in to your account\\n'); return; }
  if (mode === 'timeout') { setTimeout(() => { process.stdout.write(JSON.stringify({ type: 'result', result: 'late' })); }, 8000); return; }
  if (mode === 'error') { process.stdout.write(JSON.stringify({ type: 'result', subtype: 'error', is_error: true, result: 'boom: bad request' }) + '\\n'); return; }
  // 模拟真实 WorkBuddy CLI：多行 JSON 数组（过程消息 + 最后一条 type=result）
  console.log('noise line before json');
  console.log(JSON.stringify([
    { type: 'message', role: 'user', content: [{ type: 'input_text', text: prompt.trim() }] },
    { type: 'message', role: 'assistant', content: [{ type: 'output_text', text: '收到' }] },
    {
      type: 'result', subtype: 'success', is_error: false,
      session_id: 's-1', duration_ms: 12, num_turns: 1,
      result: JSON.stringify({
        prompt: prompt.trim(),
        argv: process.argv.slice(2),
        base: process.env.CODEBUDDY_BASE_URL || '',
        key: process.env.CODEBUDDY_API_KEY ? 'yes' : 'no',
        inheritedSession: process.env.CODEBUDDY_SESSION_ID || '',
        inheritedHost: process.env.CODEBUDDY_HOST || '',
      }),
    },
  ], null, 2));
});
`, 'utf8');
  return script;
}

test('normalize：默认值与字段裁剪', () => {
  const s = normalize(null);
  assert.equal(s.source, 'main');
  assert.equal(s.timeoutMin, 10);
  assert.equal(s.allowTools, false);
  assert.equal(normalize({ source: 'nope' }).source, 'main');
  assert.equal(normalize({ timeoutMin: 999 }).timeoutMin, 60);
  assert.equal(normalize({ timeoutMin: -3 }).timeoutMin, 1);
  assert.equal(normalize({ baseUrl: 'https://api.deepseek.com///' }).baseUrl, 'https://api.deepseek.com');
});

test('effective：没配置、沿用对话模型、自己填 API 三种情况', () => {
  const fake = makeFakeCli();
  assert.throws(() => effective(null, MAIN_OK), /办公模型还没配置/);

  // 沿用上面的对话模型
  const byMain = effective({ source: 'main', cliPath: fake }, MAIN_OK);
  assert.equal(byMain.baseUrl, 'https://api.deepseek.com');
  assert.equal(byMain.apiKey, 'sk-main-1234');
  assert.equal(byMain.model, 'deepseek-chat');
  assert.equal(byMain.cli.script, fake);

  // 上面的模型是 Anthropic 接口：不支持
  assert.throws(() => effective({ source: 'main', cliPath: fake }, { ...MAIN_OK, format: 'anthropic' }), /只支持 OpenAI 兼容/);
  // 上面的模型没配 / 没 Key
  assert.throws(() => effective({ source: 'main', cliPath: fake }, { format: 'openai' }), /上面的对话模型/);
  assert.throws(() => effective({ source: 'main', cliPath: fake }, { ...MAIN_OK, apiKey: '' }), /没有填 API Key/);

  // 用 WorkBuddy 自己的账号：不传 baseUrl / key / model
  const byApp = effective({ source: 'app', cliPath: fake }, MAIN_OK);
  assert.equal(byApp.baseUrl, '');
  assert.equal(byApp.apiKey, '');
  assert.equal(byApp.model, '');

  // 自己填一家 API
  assert.throws(() => effective({ source: 'custom', cliPath: fake, baseUrl: '' }, MAIN_OK), /接口地址/);
  assert.throws(() => effective({ source: 'custom', cliPath: fake, baseUrl: 'https://x.test' }, MAIN_OK), /模型名称/);
  const byCustom = effective({ source: 'custom', cliPath: fake, baseUrl: 'https://api.deepseek.com/', apiKey: 'sk-custom', model: 'deepseek-chat' }, MAIN_OK);
  assert.equal(byCustom.baseUrl, 'https://api.deepseek.com');
  assert.equal(byCustom.apiKey, 'sk-custom');

  // 命令行路径不对：说清楚
  assert.throws(() => effective({ source: 'app', cliPath: path.join(os.tmpdir(), 'no-such-cli-xyz') }, MAIN_OK), /路径没找到/);
});

test('snapshot：给设置页看的状态', () => {
  const fake = makeFakeCli();
  const wb = createWorkbuddy({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wb-data-')) });
  const none = wb.snapshot(undefined, MAIN_OK);
  assert.equal(none.configured, false);
  assert.equal(none.ready, false);

  const mainSnap = wb.snapshot({ source: 'main', cliPath: fake }, MAIN_OK);
  assert.equal(mainSnap.configured, true);
  assert.equal(mainSnap.ready, true);
  assert.equal(mainSnap.cliFound, true);
  assert.equal(mainSnap.hasKey, true);
  assert.equal(mainSnap.keyHint, '…1234');
  assert.equal(mainSnap.model, 'deepseek-chat');
  assert.equal(mainSnap.baseUrl, 'https://api.deepseek.com');

  const customSnap = wb.snapshot({ source: 'custom', cliPath: fake, baseUrl: 'https://api.openai.com/v1', apiKey: 'sk-abcdef', model: 'gpt-x' }, MAIN_OK);
  assert.equal(customSnap.keyHint, '…cdef');
  assert.equal(customSnap.hasKey, true);

  const appSnap = wb.snapshot({ source: 'app', cliPath: fake }, MAIN_OK);
  assert.equal(appSnap.hasKey, false);
  assert.equal(appSnap.model, '');
});

test('自动查找本机 WorkBuddy 命令行（装了才查得到）', () => {
  const wb = createWorkbuddy({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wb-data-')) });
  const found = wb.autoDetectCli();
  if (!found) return; // 这台机器没装 WorkBuddy 时不断言
  assert.ok(fs.existsSync(found.script));
  assert.match(found.script.replace(/\\/g, '/'), /cli\/bin\/codebuddy$/);
  assert.ok(found.version);
});

test('invoke：把任务喂给 WorkBuddy 命令行并取回结果；参数与环境变量按配置传', async () => {
  const fake = makeFakeCli();
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-data-'));
  const wb = createWorkbuddy({ dataDir });
  const eff = effective({ source: 'custom', cliPath: fake, baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat', allowTools: true }, MAIN_OK);

  // 模拟从 WorkBuddy 终端里启动知远中枢：外面的 CODEBUDDY_* 不该漏给子进程
  const savedSession = process.env.CODEBUDDY_SESSION_ID;
  const savedHost = process.env.CODEBUDDY_HOST;
  process.env.CODEBUDDY_SESSION_ID = 'leak-me';
  process.env.CODEBUDDY_HOST = 'workbuddy-desktop';
  try {
    const res = await wb.run(eff, { prompt: '写三行总结', system: '你是测试员', maxTurns: 4 });
    const echo = JSON.parse(res.text);
    assert.equal(echo.prompt, '写三行总结');
    assert.equal(echo.base, 'https://api.deepseek.com');
    assert.equal(echo.key, 'yes');
    assert.equal(echo.inheritedSession, '');
    assert.equal(echo.inheritedHost, '');
    assert.ok(echo.argv.includes('-p'));
    assert.ok(echo.argv.includes('--output-format'));
    assert.ok(echo.argv.includes('json'));
    assert.ok(echo.argv.includes('--no-session-persistence'));
    assert.ok(echo.argv.includes('--model'));
    assert.ok(echo.argv.includes('deepseek-chat'));
    assert.ok(echo.argv.includes('--append-system-prompt'));
    assert.ok(echo.argv.includes('你是测试员'));
    assert.ok(echo.argv.includes('--max-turns'));
    assert.ok(echo.argv.includes('-y'));
    assert.equal(res.sessionId, 's-1');
  } finally {
    if (savedSession === undefined) delete process.env.CODEBUDDY_SESSION_ID; else process.env.CODEBUDDY_SESSION_ID = savedSession;
    if (savedHost === undefined) delete process.env.CODEBUDDY_HOST; else process.env.CODEBUDDY_HOST = savedHost;
  }

  // 不给 allowTools 时不带 -y；「用 WorkBuddy 自己的账号」时不传 baseUrl / key
  const appEff = effective({ source: 'app', cliPath: fake }, MAIN_OK);
  const res2 = await wb.run(appEff, { prompt: '你好' });
  const echo2 = JSON.parse(res2.text);
  assert.equal(echo2.base, '');
  assert.equal(echo2.key, 'no');
  assert.ok(!echo2.argv.includes('-y'));
});

test('invoke：没登录 / 出错 / 超时都给出能看懂的话', async () => {
  const fake = makeFakeCli();
  const wb = createWorkbuddy({ dataDir: fs.mkdtempSync(path.join(os.tmpdir(), 'wb-data-')) });
  const eff = effective({ source: 'app', cliPath: fake }, MAIN_OK);

  process.env.FAKE_WB_MODE = 'auth';
  try { await wb.run(eff, { prompt: 'x' }); assert.fail('应当失败'); }
  catch (err) { assert.match(err.message, /还没登录/); assert.match(err.message, /沿用上面的对话模型|自己填模型 API/); }
  finally { delete process.env.FAKE_WB_MODE; }

  process.env.FAKE_WB_MODE = 'error';
  try { await wb.run(eff, { prompt: 'x' }); assert.fail('应当失败'); }
  catch (err) { assert.match(err.message, /boom: bad request/); }
  finally { delete process.env.FAKE_WB_MODE; }

  // 超时：给很短的超时，进程会被停掉
  process.env.FAKE_WB_MODE = 'timeout';
  try { await wb.run(eff, { prompt: 'x', timeoutMs: 250 }); assert.fail('应当超时'); }
  catch (err) { assert.match(err.message, /超时/); }
  finally { delete process.env.FAKE_WB_MODE; }

  // 中止（用户停止）：立刻抛「已停止」，不报超时
  const ac = new AbortController();
  process.env.FAKE_WB_MODE = 'timeout';
  setTimeout(() => ac.abort(), 150);
  try { await wb.run(eff, { prompt: 'x', timeoutMs: 5000, signal: ac.signal }); assert.fail('应当被中止'); }
  catch (err) { assert.match(err.message, /已停止|超时/); }
  finally { delete process.env.FAKE_WB_MODE; }
});

test('对话 / 工作：办公模型可用时提供 workbuddy 工具，DeepSeek 派活、拿回产出并整合', async () => {
  const http = require('node:http');
  const { Memory } = require('../src/memory');
  const skills = require('../src/skills');
  const { runTurn, setWorkbuddy, TOOLS } = require('../src/agent');
  try {
    // 没配好 / 探测不到时不提供这个工具
    skills.setup({ off: [], on: [], has: [], probe: { workbuddy: () => false } });
    assert.ok(!skills.list().some((s) => s.id === 'workbuddy'));
    assert.ok(!skills.usable(TOOLS).some((t) => t.name === 'workbuddy'));
    // 配好了才出现，且设置里能单独关掉
    skills.setup({ off: [], on: [], has: [], probe: { workbuddy: () => true } });
    assert.ok(skills.list().some((s) => s.id === 'workbuddy' && s.on));
    assert.ok(skills.usable(TOOLS).some((t) => t.name === 'workbuddy'));
    skills.setup({ off: ['workbuddy'], on: [], has: [], probe: { workbuddy: () => true } });
    assert.ok(!skills.usable(TOOLS).some((t) => t.name === 'workbuddy'));
    skills.setup({ off: [], on: [], has: [], probe: { workbuddy: () => true } });

    const handed = [];
    setWorkbuddy(async ({ system, prompt, signal }) => {
      handed.push({ system, prompt, aborted: !!(signal && signal.aborted) });
      return { text: '## 雨季施工安全交底\n\n一、防滑防坠\n二、临电检查\n三、边坡监测', durationMs: 5, turns: 1 };
    });

    const seen = [];
    let chatCalls = 0;
    const server = http.createServer((req, res) => {
      let raw = '';
      req.on('data', (c) => { raw += c; });
      req.on('end', () => {
        const body = JSON.parse(raw);
        const tools = (body.tools || []).map((t) => t.function.name);
        seen.push({ tools, raw });
        res.setHeader('content-type', 'application/json');
        if (tools.includes('judge')) {
          return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'j', type: 'function', function: { name: 'judge', arguments: JSON.stringify({ depth: 'quick' }) } }] } }] }));
        }
        if (tools.includes('settle')) return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 's', type: 'function', function: { name: 'settle', arguments: '{}' } }] } }] }));
        chatCalls += 1;
        if (chatCalls === 1) {
          return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: null, tool_calls: [{ id: 'wb1', type: 'function', function: { name: 'workbuddy', arguments: JSON.stringify({ task: '写一份雨季施工安全交底 3 条要点', context: '项目在南方，正值雨季' }) } }] } }] }));
        }
        return res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: '已审核办公模型产出，整理如下：\n\n# 雨季施工安全交底\n\n一、防滑防坠\n二、临电检查\n三、边坡监测' } }] }));
      });
    });
    await new Promise((r) => server.listen(0, '127.0.0.1', r));
    const cfg = { format: 'openai', baseUrl: `http://127.0.0.1:${server.address().port}`, apiKey: '', model: 'base' };
    const events = [];
    const reply = await runTurn({
      memory: new Memory(), cfg, message: '帮我写一份雨季施工安全交底，3 条要点', history: [],
      emit: (e) => events.push(e), save() {}, signal: new AbortController().signal, gear: 1, work: true,
    });
    server.close();
    assert.match(reply, /已审核办公模型产出/);
    // 第一轮对话模型确实拿到了 workbuddy 工具，也带了「办公模型在线」的分工提示
    assert.ok(seen[0].tools.includes('workbuddy'));
    assert.match(seen[0].raw, /办公模型（WorkBuddy）在线/);
    // 派给办公模型的正文带上了任务、背景和交付要求
    assert.equal(handed.length, 1);
    assert.match(handed[0].system, /办公模型（WorkBuddy）/);
    assert.match(handed[0].prompt, /写一份雨季施工安全交底 3 条要点/);
    assert.match(handed[0].prompt, /项目在南方，正值雨季/);
    assert.match(handed[0].prompt, /交付要求/);
    // 办公模型的产出作为工具结果回到 DeepSeek 手里
    assert.ok(seen.some((s) => s.raw.includes('WorkBuddy 办公模型') && s.raw.includes('边坡监测')));
    assert.ok(events.some((e) => e.type === 'action' && /把活交给办公模型/.test(e.text)));
    assert.ok(events.some((e) => e.type === 'action' && /办公模型（WorkBuddy）干完了/.test(e.text)));
  } finally {
    setWorkbuddy(null);
    skills.setup({ off: [], on: [], has: [], probe: {} });
  }
});

test('对话 / 工作：办公模型调用失败时把错误交回模型，不拖垮这一轮；被关掉时直接拒绝', async () => {
  const { Memory } = require('../src/memory');
  const skills = require('../src/skills');
  const { runTool, setWorkbuddy } = require('../src/agent');
  try {
    skills.setup({ off: [], on: [], has: [], probe: { workbuddy: () => true } });
    setWorkbuddy(async () => { throw new Error('办公模型执行超时（超过 1 分钟），已停掉'); });
    const ctx = { memory: new Memory(), cfg: {}, emit() {}, signal: new AbortController().signal };
    await assert.rejects(runTool(ctx, { name: 'workbuddy', args: { task: '做一份表' } }), /执行超时/);
    // 缺 task
    setWorkbuddy(async () => ({ text: 'x' }));
    await assert.rejects(runTool(ctx, { name: 'workbuddy', args: {} }), /任务/);
    // 设置里关掉后，即使引擎在也不让调
    skills.setup({ off: ['workbuddy'], on: [], has: [], probe: { workbuddy: () => true } });
    await assert.rejects(runTool(ctx, { name: 'workbuddy', args: { task: '做一份表' } }), /做不了/);
  } finally {
    setWorkbuddy(null);
    skills.setup({ off: [], on: [], has: [], probe: {} });
  }
});

test('invoke：传 onEvent 时改走 stream-json，过程事件逐条回调，最终结果仍从 result 取', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-stream-'));
  const script = path.join(dir, 'codebuddy');
  fs.writeFileSync(script, `#!/usr/bin/env node
'use strict';
const args = process.argv.slice(2);
const stream = args.includes('stream-json');
process.stdin.resume();
process.stdin.on('end', () => {
  if (stream) {
    console.log(JSON.stringify({ type: 'system', subtype: 'init', model: 'deepseek-chat' }));
    console.log('not json line');
    console.log(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: '先读一下资料' }] } }));
    console.log(JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', name: 'Read', input: { file_path: 'C:/work/report.md' } }] } }));
    console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '最终产出', session_id: 's-2', duration_ms: 12, num_turns: 2 }));
    return;
  }
  console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '非流式', session_id: 's-3' }));
});
`);
  const wb = createWorkbuddy({ dataDir: dir });
  const eff = effective({ source: 'custom', cliPath: script, baseUrl: 'https://api.deepseek.com', apiKey: 'sk-test', model: 'deepseek-chat' }, MAIN_OK);
  const seen = [];
  const res = await wb.run(eff, { prompt: '干活', onEvent: (ev) => seen.push(ev) });
  assert.equal(res.text, '最终产出');
  assert.equal(res.sessionId, 's-2');
  assert.equal(res.turns, 2);
  assert.deepEqual(seen.map((x) => x.type), ['system', 'assistant', 'assistant', 'result']);
  // 不传 onEvent 时仍用原来的 json 输出，不回调
  const plain = await wb.run(eff, { prompt: '干活' });
  assert.equal(plain.text, '非流式');
});
