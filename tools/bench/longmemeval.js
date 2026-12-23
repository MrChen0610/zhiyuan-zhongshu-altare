// 让它考 LongMemEval（长期对话记忆）：每道题一个新的它，按题目里的日期“过日子”——
// 一次次聊天按原样记进经历（对话是现成的，不让它现场重说），每次聊完回想一下，念头攒下就整理（永不疲劳），
// 每过一天做一次深整理（重新讲、总结规律、反思）。到了提问的时间，用超频、所有本事都开着来回答。
// 最后用官方的判分提示，让另一个模型当裁判，按题型出成绩。
//
//   node tools/bench/longmemeval.js prepare --data <longmemeval_s_cleaned.json> --n 100 --out <目录>
//   node tools/bench/longmemeval.js run --out <目录> [--jobs 8] [--limit 1]
//   node tools/bench/longmemeval.js grade --out <目录>
//   node tools/bench/longmemeval.js report --out <目录>
//   node tools/bench/longmemeval.js baseline --out <目录> [--jobs 10]   对照：同一个模型直接读全部聊天记录作答（不用记忆框架）
//   grade / report 加 --set baseline 判对照组
//
// 模型：环境变量 DEEPSEEK_API_KEY；考试用 deepseek-flash，裁判用 deepseek-v4-pro（不开思考）。不碰它真实的数据。
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : fallback; };
const OUT = path.resolve(opt('out', path.join(__dirname, '..', '..', '..', '..', 'bench-data', 'longmemeval', 'run')));
const KEY = process.env.DEEPSEEK_API_KEY || '';
const BASE = 'https://api.deepseek.com/v1';
const EXAM_MODEL = opt('model', 'deepseek-flash');
const JUDGE_MODEL = opt('judge', 'deepseek-v4-pro');
const DAY = 86400000;
const SET = opt('set', '');
const ANS = SET ? path.join(OUT, SET, 'answers') : path.join(OUT, 'answers');

const parseDate = (s) => { // '2023/05/20 (Sat) 02:21' → 按 UTC 当墙上时间
  const m = String(s).match(/(\d{4})\/(\d{2})\/(\d{2}).*?(\d{2}):(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) : NaN;
};
const typeOf = (q) => q.question_type + (q.question_id.endsWith('_abs') ? '+abs' : '');
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v, null, 2)); };

// ---------- 出题：按题型比例抽 n 道（固定抽法，每次一样） ----------
function prepare() {
  const data = readJson(path.resolve(opt('data')));
  if (!Array.isArray(data)) throw new Error('--data 读不出来');
  const n = Number(opt('n', 100));
  const groups = {};
  for (const q of data) (groups[typeOf(q)] ||= []).push(q);
  const picked = [];
  const types = Object.keys(groups).sort();
  let left = n;
  types.forEach((t, k) => {
    const want = k === types.length - 1 ? left : Math.max(1, Math.round((groups[t].length / data.length) * n));
    const list = groups[t].sort((a, b) => a.question_id.localeCompare(b.question_id));
    const step = list.length / want;
    for (let i = 0; i < want && i < list.length; i++) picked.push(list[Math.floor(i * step)]);
    left -= Math.min(want, list.length);
  });
  for (const q of picked) writeJson(path.join(OUT, 'questions', `${q.question_id}.json`), q);
  writeJson(path.join(OUT, 'plan.json'), { n: picked.length, ids: picked.map((q) => q.question_id), byType: picked.reduce((m, q) => ({ ...m, [typeOf(q)]: (m[typeOf(q)] || 0) + 1 }), {}), exam: EXAM_MODEL, judge: JUDGE_MODEL, gear: 'super', tireless: true });
  console.log(`抽了 ${picked.length} 道 →`, path.join(OUT, 'plan.json'));
}

// ---------- 考一道（在自己的进程里，互不影响） ----------
async function one(id) {
  const q = readJson(path.join(OUT, 'questions', `${id}.json`));
  const zone = require('../../src/zone');
  zone.setZone('UTC');
  const { Memory } = require('../../src/memory');
  const agent = require('../../src/agent');
  const { runTidy, TIDY_MIN } = require('../../src/sleep');
  const { runWindDown } = require('../../src/musing');
  const llm = require('../../src/llm');
  const skills = require('../../src/skills');
  const { createSchedule } = require('../../src/schedule');
  const { createMade } = require('../../src/made');
  const { createEmbedder } = require('../../src/embed');
  const { createWorld } = require('../../src/inworld');

  const work = path.join(OUT, 'work', id);
  fs.mkdirSync(work, { recursive: true });
  const usage = { calls: 0, input: 0, cached: 0, output: 0, byPurpose: {} };
  llm.onUsage((row) => {
    usage.calls++; usage.input += row.input; usage.cached += row.cached; usage.output += row.output;
    const p = (usage.byPurpose[row.purpose] ||= { calls: 0, input: 0, cached: 0, output: 0 });
    p.calls++; p.input += row.input; p.cached += row.cached; p.output += row.output;
  });

  // 时间：按题目里的日期走
  const sessions = q.haystack_sessions.map((s, i) => ({ at: parseDate(q.haystack_dates[i]), turns: s })).filter((s) => Number.isFinite(s.at)).sort((a, b) => a.at - b.at);
  let now = (sessions[0] ? sessions[0].at : parseDate(q.question_date)) - 3600000;
  const memory = new Memory({}, { clock: () => now });
  memory.inner.tireless = true; // 永不疲劳
  const cfg = { format: 'deepseek', baseUrl: BASE, apiKey: KEY, model: EXAM_MODEL, deepModel: EXAM_MODEL };

  // 本事全开（服务器才有的、要额外条件的除外）；改自己代码这件不接（考试时不该动程序）
  skills.setup({ off: [], on: [], has: [], probe: {} });
  agent.setSchedule(createSchedule({ now: () => now }));
  agent.setMade(createMade({ dir: path.join(work, 'made') }));
  const embedder = createEmbedder({ root: path.join(__dirname, '..', 'embed'), vectors: {} });
  agent.setEmbedder(embedder);
  llm.setWorld(createWorld(() => memory.userNames()[0] || null));

  // 过程：每道题一个 log.txt（人看的流水）和 progress.json（监考画面读的）
  const logFile = path.join(work, 'log.txt');
  fs.writeFileSync(logFile, `${q.question_id}（${typeOf(q)}）\n要问：${q.question}\n\n`);
  const stamp = () => new Date(now).toISOString().slice(0, 16).replace('T', ' ');
  const log = (text) => fs.appendFileSync(logFile, `[${stamp()}] ${String(text).replace(/\s+/g, ' ').slice(0, 300)}\n`);
  const state = { id: q.question_id, type: typeOf(q), question: q.question, phase: '过日子', session: 0, sessions: 0, pid: process.pid };
  const show = (extra = {}) => {
    Object.assign(state, extra, { sim: stamp(), calls: usage.calls, cost: price(usage, EXAM_MODEL), at: Date.now() });
    try { writeJson(path.join(work, 'progress.json'), state); } catch { /* 监考看不到也不影响考 */ }
  };
  const events = [];
  const emit = (e) => {
    if (!e || (e.type !== 'action' && e.type !== 'gear')) return;
    events.push({ at: now, ...e });
    if (e.type === 'action') log(`  · ${e.text}`);
  };
  const signal = new AbortController().signal;
  const tidy = async (flush = false) => {
    for (let round = 0; round < 2; round++) {
      const deep = now - (memory.psyche.sleptAt || 0) >= DAY;
      if (!flush && !deep && memory.cache.length < TIDY_MIN) break;
      if (!memory.cache.length && !deep) break;
      const before = memory.cache.length;
      await runTidy({ memory, cfg, emit, save() {}, signal, deep, minThoughts: flush ? 1 : TIDY_MIN });
      if (memory.cache.length >= before && !deep) break; // 没进展就不空转
    }
  };

  const started = Date.now();
  let turns = 0;
  show({ sessions: sessions.length });
  for (const [k, s] of sessions.entries()) {
    now = Math.max(now, s.at);
    memory.elapse();
    const firstUser = s.turns.find((m) => m.role === 'user');
    log(`第 ${k + 1}/${sessions.length} 次聊天（${s.turns.length} 句）：${firstUser ? `对方说“${String(firstUser.content).slice(0, 80)}”` : ''}`);
    show({ session: k + 1, phase: '聊天' });
    const talk = [];
    for (let i = 0; i < s.turns.length; i++) {
      const m = s.turns[i];
      const text = String(m.content || '').trim();
      if (!text) continue;
      if (m.role === 'user') {
        memory.elapse();
        memory.record('heard', text);
        try { memory.appraise(text, null); } catch { /* 规则体会不了就算了 */ }
        memory.listen(text);
        memory.hear(text);
        try { memory.surface(text, Math.random, { limit: 8 }); } catch { /* 想不起也行 */ }
        talk.push({ role: 'user', content: text });
        now += 30000;
      } else {
        const heard = talk.length && talk[talk.length - 1].role === 'user' ? talk[talk.length - 1].content : '';
        const parts = agent.splitReply(text);
        for (const part of parts.length ? parts : [text]) memory.record('said', part);
        memory.speak(text);
        const thought = memory.episode(heard, text);
        memory.act(text, thought, heard);
        memory.endTurn({ chatted: true });
        talk.push({ role: 'assistant', content: text });
        now += 60000;
        turns++;
      }
    }
    // 聊完：回看刚才聊的（自己的时间每天有上限，和服务器一样），然后把念头整理进记忆
    show({ phase: '回看、整理' });
    if (memory.museAllowed(300)) {
      try { await runWindDown({ memory, cfg, getHistory: () => talk, emit, signal }); } catch (err) { events.push({ at: now, type: 'error', text: `收尾：${err.message}` }); }
    }
    now += 5 * 60000;
    try { await tidy(); } catch (err) { events.push({ at: now, type: 'error', text: `整理：${err.message}` }); }
  }

  // 提问：到题目说的时间，新开一段对话来问
  now = Math.max(now + 60000, parseDate(q.question_date));
  memory.elapse();
  try { await tidy(true); } catch { /* 照样考 */ }
  try { await embedder.index(memory); } catch { /* 没有按意思找也能考 */ }
  const ingestMs = Date.now() - started;
  log(`—— 过完了：记忆里 ${Object.keys(memory.sources).length} 件事。现在提问 ——`);
  log(`问：${q.question}`);
  show({ phase: '答题' });
  let answer = '';
  let error = null;
  // 查错用：答题这一轮它读到了哪些神经元（自动浮上来的 + 回想找到的）
  const readNow = new Set();
  const addRead = memory.readThisTurn.add.bind(memory.readThisTurn);
  memory.readThisTurn.add = (x) => { readNow.add(x); return addRead(x); };
  try {
    answer = await agent.runTurn({ memory, cfg, message: q.question, history: [], emit, save() {}, signal, gear: 3 });
  } catch (err) { error = err.message; }
  log(`它答：${answer || `（出错：${error}）`}`);
  log(`标准答案：${q.answer}`);
  show({ phase: '考完', answer: String(answer || error || '').slice(0, 200) });
  const result = {
    question_id: q.question_id, type: typeOf(q), question: q.question, answer: String(q.answer), hypothesis: String(answer || ''), error,
    question_date: q.question_date, sessions: sessions.length, turns, sources: Object.keys(memory.sources).length,
    ms: { ingest: ingestMs, total: Date.now() - started }, usage,
    tools: events.filter((e) => e.type === 'action' && e.at >= parseDate(q.question_date)).map((e) => e.text).slice(0, 40),
    errors: events.filter((e) => e.type === 'error').slice(0, 10),
  };
  writeJson(path.join(OUT, 'answers', `${id}.json`), result);
  // 考完的记忆和答题时的回想留下来，查“信息丢在存还是丢在取”
  const asked = parseDate(q.question_date);
  writeJson(path.join(work, 'answer-trace.json'), { read: [...readNow], recalls: events.filter((e) => e.at >= asked && e.ids).map((e) => ({ text: e.text, ids: e.ids })) });
  fs.writeFileSync(path.join(work, 'memory.json'), JSON.stringify(memory));
  if (embedder.close) try { embedder.close(); } catch { /* 不要紧 */ }
}

// ---------- 并行考，做过的跳过 ----------
async function run() {
  const plan = readJson(path.join(OUT, 'plan.json'));
  const jobs = Number(opt('jobs', 8));
  const limit = Number(opt('limit', Infinity));
  const todo = plan.ids.filter((id) => !fs.existsSync(path.join(OUT, 'answers', `${id}.json`))).slice(0, limit);
  console.log(`要考 ${todo.length} 道（同时 ${jobs} 道）`);
  let done = 0;
  const worker = async () => {
    while (todo.length) {
      const id = todo.shift();
      const t = Date.now();
      await new Promise((resolve) => {
        const p = spawn(process.execPath, [__filename, 'one', id, '--out', OUT, '--model', EXAM_MODEL], { stdio: ['ignore', 'ignore', 'pipe'], env: process.env });
        let err = '';
        p.stderr.on('data', (c) => { if (err.length < 4000) err += c; });
        p.on('close', (code) => {
          done++;
          const a = readJson(path.join(OUT, 'answers', `${id}.json`));
          const cost = a ? price(a.usage, EXAM_MODEL) : 0;
          console.log(`[${done}] ${id} ${code === 0 && a ? '好' : `失败 ${code} ${err.split('\n').slice(-3).join(' ').slice(0, 200)}`} ${Math.round((Date.now() - t) / 1000)}s $${cost.toFixed(3)}`);
          resolve();
        });
      });
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
}

// 价钱（美元 / 百万 token，DeepSeek 的闲时价；忙时翻倍）
const PRICE = { 'deepseek-flash': { hit: 0.003, miss: 0.15, out: 0.6 }, 'deepseek-v4-pro': { hit: 0.022, miss: 0.66, out: 1.98 } };
function price(u, model) {
  const p = PRICE[model] || PRICE['deepseek-flash'];
  return ((u.cached * p.hit) + ((u.input - u.cached) * p.miss) + (u.output * p.out)) / 1e6;
}

// ---------- 判分：官方 LongMemEval 的判分提示 ----------
function judgePrompt(task, question, answer, response, abstention) {
  const head = 'I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response is equivalent to the correct answer or contains all the intermediate steps to get the correct answer, you should also answer yes. If the response only contains a subset of the information required by the answer, answer no.';
  if (abstention) return `I will give you an unanswerable question, an explanation, and a response from a model. Please answer yes if the model correctly identifies the question as unanswerable. The model could say that the information is incomplete, or some other information is given but the asked information is not.\n\nQuestion: ${question}\n\nExplanation: ${answer}\n\nModel Response: ${response}\n\nDoes the model correctly identify the question as unanswerable? Answer yes or no only.`;
  if (task === 'temporal-reasoning') return `${head} In addition, do not penalize off-by-one errors for the number of days. If the question asks for the number of days/weeks/months, etc., and the model makes off-by-one errors (e.g., predicting 19 days when the answer is 18), the model's response is still correct. \n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  if (task === 'knowledge-update') return `I will give you a question, a correct answer, and a response from a model. Please answer yes if the response contains the correct answer. Otherwise, answer no. If the response contains some previous information along with an updated answer, the response should be considered as correct as long as the updated answer is the required answer.\n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  if (task === 'single-session-preference') return `I will give you a question, a rubric for desired personalized response, and a response from a model. Please answer yes if the response satisfies the desired response. Otherwise, answer no. The model does not need to reflect all the points in the rubric. The response is correct as long as it recalls and utilizes the user's personal information correctly.\n\nQuestion: ${question}\n\nRubric: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
  return `${head} \n\nQuestion: ${question}\n\nCorrect Answer: ${answer}\n\nModel Response: ${response}\n\nIs the model response correct? Answer yes or no only.`;
}
async function grade() {
  const { complete, onUsage } = require('../../src/llm');
  const usage = { calls: 0, input: 0, cached: 0, output: 0 };
  onUsage((r) => { usage.calls++; usage.input += r.input; usage.cached += r.cached; usage.output += r.output; });
  const cfg = { format: 'deepseek', baseUrl: BASE, apiKey: KEY, model: JUDGE_MODEL, think: false };
  const dir = ANS;
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.json'))) {
    const a = readJson(path.join(dir, f));
    if (a.label !== undefined) continue;
    const task = a.type.replace('+abs', '');
    const prompt = judgePrompt(task, a.question, a.answer, a.hypothesis || '(no answer)', a.type.endsWith('+abs'));
    const r = await complete({ cfg, system: 'You are a careful grader.', messages: [{ role: 'user', content: prompt }], tools: [], signal: new AbortController().signal, purpose: 'judge' });
    a.label = /^\s*yes/i.test(r.text) || (/\byes\b/i.test(r.text) && !/\bno\b/i.test(r.text));
    a.judge = { model: JUDGE_MODEL, said: r.text.slice(0, 50) };
    writeJson(path.join(dir, f), a);
  }
  console.log(`判完；裁判花了 $${price(usage, JUDGE_MODEL).toFixed(3)}`);
}

// ---------- 成绩 ----------
function report() {
  const dir = ANS;
  const all = fs.readdirSync(dir).filter((x) => x.endsWith('.json')).map((f) => readJson(path.join(dir, f)));
  const graded = all.filter((a) => a.label !== undefined);
  const rows = {};
  for (const a of graded) { const r = (rows[a.type] ||= { n: 0, ok: 0 }); r.n++; if (a.label) r.ok++; }
  const cost = all.reduce((s, a) => s + price(a.usage, EXAM_MODEL), 0);
  const ok = graded.filter((a) => a.label).length;
  const lines = [
    SET === 'baseline' ? `# LongMemEval（S）· 对照：${EXAM_MODEL} 直接读全部聊天记录` : `# LongMemEval（S）· 知远中枢 · ${EXAM_MODEL} · 超频 + 永不疲劳`,
    '',
    `总分：${ok}/${graded.length} = ${graded.length ? ((ok / graded.length) * 100).toFixed(1) : 0}%（裁判 ${JUDGE_MODEL}）`,
    `考试花费约 $${cost.toFixed(2)}（${all.reduce((s, a) => s + a.usage.calls, 0)} 次调用）`,
    '',
    '| 题型 | 对 / 总 | 正确率 |',
    '|---|---|---|',
    ...Object.entries(rows).sort().map(([t, r]) => `| ${t} | ${r.ok}/${r.n} | ${((r.ok / r.n) * 100).toFixed(0)}% |`),
    '',
    '## 答错的',
    '',
    ...graded.filter((a) => !a.label).map((a) => `- **${a.question_id}**（${a.type}）问：${a.question}\n  - 标准答案：${a.answer}\n  - 它答：${(a.hypothesis || a.error || '').replace(/\s+/g, ' ').slice(0, 300)}`),
  ];
  fs.writeFileSync(path.join(SET ? path.join(OUT, SET) : OUT, 'report.md'), lines.join('\n'));
  console.log(lines.slice(0, 20).join('\n'));
}

// ---------- 对照组：同一个模型、同样开着思考，直接把整段聊天记录塞进去作答（论文里的“全量上下文”读法） ----------
async function baseline() {
  const { complete, onUsage } = require('../../src/llm');
  const plan = readJson(path.join(OUT, 'plan.json'));
  const jobs = Number(opt('jobs', 10));
  const todo = plan.ids.filter((id) => !fs.existsSync(path.join(ANS, `${id}.json`))).slice(0, Number(opt('limit', Infinity)));
  console.log(`对照组要考 ${todo.length} 道（同时 ${jobs} 道）`);
  const cfg = { format: 'deepseek', baseUrl: BASE, apiKey: KEY, model: EXAM_MODEL, think: true };
  const byId = {};
  const total = { calls: 0, input: 0, cached: 0, output: 0 };
  const add = (u, r) => { u.calls++; u.input += r.input; u.cached += r.cached; u.output += r.output; };
  onUsage((r) => { add(total, r); const id = String(r.purpose).replace(/^baseline:/, ''); add(byId[id] ||= { calls: 0, input: 0, cached: 0, output: 0 }, r); });
  let done = 0;
  const worker = async () => {
    while (todo.length) {
      const id = todo.shift();
      const q = readJson(path.join(OUT, 'questions', `${id}.json`));
      const sessions = q.haystack_sessions.map((t, i) => ({ date: q.haystack_dates[i], at: parseDate(q.haystack_dates[i]), turns: t })).sort((a, b) => a.at - b.at);
      const history = sessions.map((x, i) => `### Session ${i + 1}:\nSession Date: ${x.date}\nSession Content:\n${x.turns.map((m) => `${m.role}: ${m.content}`).join('\n')}`).join('\n\n');
      const prompt = `I will give you several history chats between you and a user. Please answer the question based on the relevant chat history.\n\n\nHistory Chats:\n\n${history}\n\nCurrent Date: ${q.question_date}\nQuestion: ${q.question}\nAnswer:`;
      const t = Date.now();
      let hypothesis = '';
      let error = '';
      try {
        const r = await complete({ cfg, system: 'You are a helpful assistant.', messages: [{ role: 'user', content: prompt }], tools: [], signal: new AbortController().signal, purpose: `baseline:${id}` });
        hypothesis = r.text || '';
      } catch (err) { error = err.message; }
      const usage = byId[id] || { calls: 0, input: 0, cached: 0, output: 0 };
      if (!error) writeJson(path.join(ANS, `${id}.json`), { question_id: id, type: typeOf(q), question: q.question, answer: q.answer, hypothesis, question_date: q.question_date, sessions: sessions.length, ms: { total: Date.now() - t }, usage, chars: prompt.length });
      done++;
      console.log(`[${done}] ${id} ${error ? '失败 ' + error.slice(0, 160) : '好'} ${Math.round((Date.now() - t) / 1000)}s ${price(usage, EXAM_MODEL).toFixed(4)}`);
    }
  };
  await Promise.all(Array.from({ length: jobs }, worker));
  console.log(`对照组花了约 ${price(total, EXAM_MODEL).toFixed(2)}（${total.calls} 次调用）`);
}

// ---------- 监考：终端里每几秒刷新一次，看每道题考到哪了 ----------
function watch() {
  const plan = readJson(path.join(OUT, 'plan.json'), { ids: [] });
  const draw = () => {
    const workDir = path.join(OUT, 'work');
    const states = fs.existsSync(workDir) ? fs.readdirSync(workDir).map((id) => readJson(path.join(workDir, id, 'progress.json'))).filter(Boolean) : [];
    const answers = fs.existsSync(path.join(OUT, 'answers')) ? fs.readdirSync(path.join(OUT, 'answers')).map((f) => readJson(path.join(OUT, 'answers', f))).filter(Boolean) : [];
    const live = states.filter((s) => s.phase !== '考完' && Date.now() - s.at < 10 * 60000);
    const cost = answers.reduce((n, a) => n + price(a.usage, EXAM_MODEL), 0) + live.reduce((n, s) => n + (s.cost || 0), 0);
    const graded = answers.filter((a) => a.label !== undefined);
    const out = [
      `知远中枢 · LongMemEval 监考   ${new Date().toLocaleTimeString()}   （Ctrl+C 退出，不影响考试）`,
      `考完 ${answers.length}/${plan.ids.length}   正在考 ${live.length}   已花约 $${cost.toFixed(2)}${graded.length ? `   已判 ${graded.length}，对 ${graded.filter((a) => a.label).length}` : ''}`,
      '',
      ...live.sort((a, b) => a.id.localeCompare(b.id)).map((s) => {
        const bar = s.sessions ? `${'█'.repeat(Math.round((s.session / s.sessions) * 20)).padEnd(20, '·')} ${s.session}/${s.sessions}` : '';
        return `${s.id.padEnd(14)} ${s.phase.padEnd(5)} ${bar}  它那边 ${s.sim}  ${s.calls} 次 $${(s.cost || 0).toFixed(3)}\n               问：${String(s.question).slice(0, 70)}`;
      }),
      '',
      '最近考完的：',
      ...states.filter((s) => s.phase === '考完').sort((a, b) => b.at - a.at).slice(0, 5).map((s) => `  ${s.id}  问：${String(s.question).slice(0, 50)}\n             答：${String(s.answer || '').replace(/\s+/g, ' ').slice(0, 90)}`),
      '',
      `看某一道的完整过程：打开 ${path.join(OUT, 'work', '<题号>', 'log.txt')}`,
    ];
    process.stdout.write(`\x1b[2J\x1b[H${out.join('\n')}\n`);
  };
  draw();
  setInterval(draw, 3000);
  return new Promise(() => {});
}

(async () => {
  if (cmd === 'watch') { await watch(); return; }
  if (!KEY && ['one', 'run', 'grade', 'baseline'].includes(cmd)) throw new Error('要先设环境变量 DEEPSEEK_API_KEY');
  if (cmd === 'prepare') prepare();
  else if (cmd === 'one') await one(args[1]);
  else if (cmd === 'run') await run();
  else if (cmd === 'grade') await grade();
  else if (cmd === 'report') report();
  else if (cmd === 'baseline') await baseline();
  else console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(0, 12).join('\n'));
})().then(() => process.exit(0), (err) => { console.error(err.stack || err.message); process.exit(1); });
