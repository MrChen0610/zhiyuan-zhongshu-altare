// 本地服务：只监听本机。用法：node server.js [--open]
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { exec } = require('child_process');
const { readJson, sendStatic } = require('./src/http-io');
const { liveAssetUrls } = require('./src/asset-urls');
const { createHub } = require('./src/hub');
const { createZhiyuanLink } = require('./src/zhiyuan-link');
const { createQuota } = require('./src/quota');
const { createWorkbuddy } = require('./src/workbuddy');
const { Memory, RULES: MEMORY_RULES } = require('./src/memory');
const { structuredJSON } = require('./src/export');
const { compile: compileStarmap } = require('./src/starmap');
const { buildProfile, searchMemory } = require('./src/memory-profile');
const { searchAll } = require('./src/global-search');
const { runTurn, runErrand, splitReply, setSelfcode, setEmbedder, setFiles, setMade, setSchedule, setTianqiong, setWorkbuddy, TOOLS } = require('./src/agent');
const { createMade } = require('./src/made');
const viewer = require('./src/viewer');
const { createSchedule } = require('./src/schedule');
const { createTianqiong } = require('./src/tianqiong');
const { createFiles } = require('./src/files');
const { createSelfcode, nodeTests } = require('./src/selfcode');
const { createEmbedder, MEANING } = require('./src/embed');
const { createWorld } = require('./src/inworld');
const { complete, listModels, onUsage, setWorld, setBeforeCall } = require('./src/llm');
const { hasToolMarkup, stripToolMarkup, cleanChatMarkup } = require('./src/tool-markup');
const { normalizeCap, capError } = require('./src/daily-cap');
const { runSleep, runTidy, TIDY_MIN } = require('./src/sleep');
const { SLEEP } = require('./src/clock');
const sound = require('./src/sound');
const extra = require('./src/extra');
const { createVoicepack } = require('./src/voicepack');
const { runMusing, runWindDown } = require('./src/musing');
const { Stream, agoText } = require('./src/stream');
const { createVision } = require('./src/vision');
const { accountFetch, assertPublicModelUrl } = require('./src/model-url');
const { openStore } = require('./src/local-store');
const { BatchLog, PartStore } = require('./src/db-persistence');

async function boot() {

const DATA = process.env.MEMORY_DATA_DIR || path.join(__dirname, 'data');
const ACCOUNT_ID = String(process.env.GM_ACCOUNT_ID || 'local');
if (!/^(?:\d+|local)(?:a\d+)?$/.test(ACCOUNT_ID)) throw new Error('GM_ACCOUNT_ID 无效，拒绝启动');
// 可以有几个它（编号 local、locala2……）：记忆各自分开，模型设置默认大家共用
const OWNER_ID = ACCOUNT_ID.replace(/a\d+$/, '');
const CONFIG_COLLECTION = `gm_u${OWNER_ID}_state`;
const DB = openStore(process.env.GM_STORE || path.join(DATA, 'store.sqlite'));
const COLLECTIONS = { state: `gm_u${ACCOUNT_ID}_state`, chat: `gm_u${ACCOUNT_ID}_chat`, log: `gm_u${ACCOUNT_ID}_log`, vec: `gm_u${ACCOUNT_ID}_vec` };
for (const name of Object.values(COLLECTIONS)) await DB.ensureCollection(name);
const memoryStore = new PartStore(DB, COLLECTIONS.state, 'mem');
const historyStore = new PartStore(DB, COLLECTIONS.chat, 'chat');
const batchLog = new BatchLog(DB, COLLECTIONS.log);
const loadedMemory = await memoryStore.load();
const loadedHistory = await historyStore.load();
// 存档缺块、退回了更早的版本：大声记一笔（详情在持久化那边的报错里）
for (const [name, r] of [['记忆', loadedMemory], ['聊天记录', loadedHistory]]) if (r.degraded) console.error(`[启动] !!! ${name}没能按最新的存档读出来，用的是 ${r.used}（第 ${r.gen} 代）${r.lost ? `，丢了 ${r.lost.join('、')}` : ''}`);
const archivedDocs = await DB.list(COLLECTIONS.chat, { prefix: 'a.' });
let archivedHistory = archivedDocs.flatMap((row) => Array.isArray(row.data?.rows) ? row.data.rows : []);
let archiveSeq = archivedDocs.reduce((max, row) => Math.max(max, Number(row.id.slice(2)) || 0), 0);
const usageRows = await batchLog.load('usage');
const callsDay = { day: '', count: 0 }; // 今日调用次数缓存：避免每次模型调用都扫一遍全部用量记录
let streamRows = await batchLog.load('stream');
const settingDocs = await DB.list(COLLECTIONS.state, { prefix: 'set.' });
// 数据库的一篇文档只能是对象（服务器上的库把数组存成 {}）：数组（定好的事、改代码的提议）包一层 { $array } 存，读回来拆开
const wrapDoc = (value) => (Array.isArray(value) ? { $array: value } : value);
const unwrapDoc = (data) => (data && typeof data === 'object' && Array.isArray(data.$array) && Object.keys(data).length === 1 ? data.$array : data);
const settingsCache = new Map(settingDocs.map((row) => [row.id.slice(4), unwrapDoc(row.data)]));
const streamResetAt = Number(settingsCache.get('stream-reset')?.at) || 0;
const archiveResetAt = Number(settingsCache.get('archive-reset')?.at) || 0;
streamRows = streamRows.filter((row) => Number(row.at) > streamResetAt);
archivedHistory = archivedHistory.filter((row) => Number(row.at) > archiveResetAt);
// 老版本把 DSML 工具标记当正文存进过聊天记录：启动时清掉，当前会话和后续加载的会话都生效
archivedHistory = cleanChatMarkup(archivedHistory).rows;
await DB.ensureCollection(CONFIG_COLLECTION);
// 本机版的多会话：共用的那份 API 设置存在最早那个它那里，大家读同一份（单独用一套的存在自己这里）
const SHARED_LOCAL = !!process.env.MEMORY_SHARED_CONFIG;
if (SHARED_LOCAL && OWNER_ID !== ACCOUNT_ID) {
  const shared = await DB.get(CONFIG_COLLECTION, 'set.config');
  if (shared) settingsCache.set('config', shared.data); else settingsCache.delete('config');
}
const PUBLIC = path.join(__dirname, 'public');
const ASSETS = liveAssetUrls(PUBLIC);
// 多会话（start.js 启动的）：API 设置默认用所有会话共用的那一份；这个会话也可以单独用一份（config.own.json）
const SHARED_CONFIG = process.env.MEMORY_SHARED_CONFIG || null;
const HUB_TOKEN = process.env.HUB_TOKEN || '';
const FILES = {
  memory: 'memory', config: 'config', ownConfig: 'ownConfig', modelConfig: 'model-config', history: 'history',
  archive: 'history-archive', stream: 'stream', usage: 'usage', embeddings: 'embeddings', skills: 'skills',
  prompt: 'prompt', body: 'body', ui: 'ui', methods: 'methods', proposals: 'selfcode-proposals', streamReset: 'stream-reset', archiveReset: 'archive-reset',
  zone: 'zone', channels: 'channels', schedule: 'schedule', tianqiong: 'tianqiong', workbuddy: 'workbuddy', dailyCap: 'daily-cap',
};
fs.mkdirSync(DATA, { recursive: true });
onUsage((row) => {
  usageRows.push(row);
  // 当天缓存还在就用增量，别让 callsToday 每次都全表扫
  try { if (callsDay.day && callsDay.day === zone.dayOf(Number(row.at) || Date.now())) callsDay.count++; } catch { /* 时区还没准备好时下次再算 */ }
  batchLog.append('usage', row).catch((error) => console.warn(`[用量] 保存失败：${error.message}`));
});
const voicepack = createVoicepack({ root: process.env.MEMORY_VOICES_ROOT || DATA, /* 多会话里，装好的本地声音大家共用 */ engine: process.platform === 'win32' ? path.join(__dirname, 'tools', 'sherpa-onnx', 'tts-utf8.exe') : path.join(__dirname, 'tools', 'sherpa-onnx', 'bin', 'sherpa-onnx-offline-tts') });
sound.setPack(voicepack);
voicepack.loadEdge(); // 先把 Edge 的声音列好，它挑的时候才认得
const selfcode = createSelfcode({ root: __dirname, data: DATA, runTests: nodeTests(__dirname), initialProposals: load(FILES.proposals, []), saveProposals: (value) => store(FILES.proposals, value) });
setSelfcode(selfcode);
// 用户所在的时区：浏览器打开时告诉过的，按那边的钟算几点、今天昨天；没告诉过用服务器的
const { createRelay } = require('./src/relay');
const { createPush } = require('./src/push');
const zone = require('./src/zone');
zone.setZone(load(FILES.zone, {}).name);
// 对方发来的文件：文字存在数据库里
const files = await createFiles({ db: DB, collection: COLLECTIONS.state, pdfRoot: path.join(__dirname, 'tools', 'files'), rawDir: path.join(DATA, 'library') });
require('./src/web').setPdfRoot(path.join(__dirname, 'tools', 'files')); // 网上的 PDF 也用这套读
setFiles(files);
const MAX_FILES = 3;
// 它做出来交给对方的文件（Word、Excel、PPT、PDF……）：存在数据目录里；PDF 要用浏览器印
const made = createMade({ dir: path.join(DATA, 'made'), pdf: require('./src/snapshot').findBrowser() ? (() => { let b = null; return (html) => (b || (b = require('./src/browser').createBrowser())).pdf(html); })() : null });
setMade(made);
// 定好的事：到点了叫它起来做
const scheduler = createSchedule({ items: load(FILES.schedule, []), saved: (items) => store(FILES.schedule, items) });
setSchedule(scheduler);
// 天穹世界（world.xuqiongshu.com）原生「走一步」接入：每个它各自存自己的密钥（按环境加密）
const savedTq = load(FILES.tianqiong, {});
const openTqKey = (value) => (typeof value === 'string' ? value : '');
const sealTqKey = (value) => String(value || '');
const tianqiong = createTianqiong({
  state: { ...savedTq, key: openTqKey(savedTq.key) },
  save: (next) => store(FILES.tianqiong, { ...next, key: sealTqKey(next.key) }),
  assertUrl: (url) => assertPublicModelUrl(url, { allowPrivate: false }),
  fetchImpl: accountFetch,
});
setTianqiong(tianqiong);
// 它对外能做的事，对方可以在设置里开关
const skills = require('./src/skills');
const serverHas = []; // 这台服务器有的条件
skills.setup({ off: (load(FILES.skills, {}).off) || [], on: (load(FILES.skills, {}).on) || [], has: serverHas, probe: { paint: () => paintReady(), tianqiong: () => tianqiong.isReady(), workbuddy: () => workbuddyReady() } });
extra.set(load(FILES.prompt, {}).text);
// 它自己总结的做法：存在数据库里
const methods = require('./src/methods');
methods.setup({ list: load(FILES.methods, {}).items || [], save: (items) => store(FILES.methods, { items }) });
// 按意思找记忆：本地小模型。启动后在后台给记忆算向量，之后每隔两分钟补上新变的；模型不在就当没有
// 向量按 id 分进 256 个桶（按 id 的 sha1 前两位），一个桶一个文档（vb.00 ~ vb.ff），每条是 int8；以前一条一个文档（v.<id>，float32）的读进来后换成桶再删掉
const vectorBucketOf = (id) => `vb.${crypto.createHash('sha1').update(String(id)).digest('hex').slice(0, 2)}`;
const vectorBuckets = new Map(); // 文档 id → { id: 行 }
const vectors = {};
for (const doc of await DB.list(COLLECTIONS.vec, { prefix: 'vb.' })) {
  const rows = doc.data && doc.data.rows && typeof doc.data.rows === 'object' ? doc.data.rows : {};
  vectorBuckets.set(doc.id, rows);
  Object.assign(vectors, rows);
}
const legacyVectorDocs = await DB.list(COLLECTIONS.vec, { prefix: 'v.' });
const vectorDirty = new Set();
let vectorFlush = null;
function markVector(id, row) {
  const b = vectorBucketOf(id);
  if (!vectorBuckets.has(b)) vectorBuckets.set(b, {});
  if (row) vectorBuckets.get(b)[id] = row;
  else delete vectorBuckets.get(b)[id];
  vectorDirty.add(b);
}
async function flushVectors() {
  while (vectorDirty.size) {
    const b = vectorDirty.values().next().value;
    vectorDirty.delete(b);
    const rows = vectorBuckets.get(b) || {};
    if (Object.keys(rows).length) await DB.put(COLLECTIONS.vec, b, { rows });
    else await DB.del(COLLECTIONS.vec, b).catch(() => {});
  }
}
const saveVectorsSoon = () => {
  if (!vectorFlush) vectorFlush = new Promise((resolve) => setTimeout(resolve, 300)).then(flushVectors).catch((err) => console.error(`[向量] 保存失败：${err.message}`)).finally(() => { vectorFlush = null; if (vectorDirty.size) saveVectorsSoon(); });
  return vectorFlush;
};
if (legacyVectorDocs.length) {
  const { fromRow, toRow } = require('./src/embed');
  for (const doc of legacyVectorDocs) {
    const id = doc.data && doc.data.id;
    if (!id || vectors[id]) continue;
    const v = fromRow(doc.data);
    if (!v) continue;
    vectors[id] = toRow(v.h, v);
    markVector(id, vectors[id]);
  }
  await flushVectors();
  for (const doc of legacyVectorDocs) await DB.del(COLLECTIONS.vec, doc.id).catch(() => {});
  console.log(`[向量] 旧格式 ${legacyVectorDocs.length} 条已换成 int8 分桶存`);
}
const embedder = createEmbedder({
  root: path.join(__dirname, 'tools', 'embed'), vectors,
  saveVector: async (id, row) => { markVector(id, row); saveVectorsSoon(); },
  deleteVector: async (id) => { markVector(id, null); saveVectorsSoon(); },
});
setEmbedder(embedder);
// 发给模型前，把“用户/数据源/隧道/程序关了”换成它的说法（对方的名字认出来了就用名字）
setWorld(createWorld(() => memory.userNames()[0] || null));
let restarting = false;
const BOOT = Date.now().toString(36);
let unheard = { reason: '', at: 0 };
/** 改了服务端代码：存好记忆，关掉自己，换一个新进程接着跑。 */
function restartSelf() {
  if (restarting) return;
  restarting = true;
  stopMuse().catch(() => {}).finally(async () => {
    await Promise.allSettled([memoryStore.save(memory), activeHistoryStore().save(history), batchLog.flush()]);
    broadcast({ type: 'restarting' });
    for (const c of clients) c.end();
    server.close(() => {
      const log = fs.openSync(path.join(DATA, 'server.log'), 'a');
      const child = require('child_process').spawn(process.execPath, [path.join(__dirname, 'server.js')], { cwd: __dirname, detached: true, stdio: ['ignore', log, log], windowsHide: true });
      child.unref();
      process.exit(0);
    });
    server.closeAllConnections();
  });
}

function load(file, fallback) {
  return settingsCache.has(file) ? structuredClone(settingsCache.get(file)) : fallback;
}
function store(file, value) {
  if (file === FILES.memory) return memoryStore.save(value).catch((error) => console.error(`[记忆] 保存失败：${error.message}`));
  if (file === FILES.history) return activeHistoryStore().save(value).catch((error) => console.error(`[聊天] 保存失败：${error.message}`));
  const plain = value && typeof value.toJSON === 'function' ? value.toJSON() : structuredClone(value);
  settingsCache.set(file, plain);
  return DB.put(SHARED_LOCAL && file === FILES.config ? CONFIG_COLLECTION : COLLECTIONS.state, `set.${file}`, wrapDoc(plain)).catch((error) => console.error(`[设置] ${file} 保存失败：${error.message}`));
}
const savedMemory = loadedMemory.found ? loadedMemory.value : {};
const EMPTY_CONFIG = { format: 'openai', baseUrl: '', apiKey: '', model: '' };
const ownConfig = () => !!SHARED_CONFIG && settingsCache.has(FILES.ownConfig);
/** 现在读写的是哪份 API 设置。 */
const configFile = () => (SHARED_CONFIG && ownConfig() ? FILES.ownConfig : FILES.config);
let config = load(configFile(), EMPTY_CONFIG);
// 本机版：别的会话改了共用的 API 设置，用共用设置的这边几秒内跟着换
if (SHARED_LOCAL) setInterval(async () => {
  const doc = await DB.get(CONFIG_COLLECTION, 'set.config').catch(() => undefined);
  if (doc === undefined) return;
  const next = doc ? doc.data : null;
  if (JSON.stringify(next) === JSON.stringify(settingsCache.get(FILES.config) ?? null)) return;
  if (next) settingsCache.set(FILES.config, next); else settingsCache.delete(FILES.config);
  if (!ownConfig()) config = load(configFile(), EMPTY_CONFIG);
}, 5000).unref();
// 共用的那份被别的会话改了：用共用设置的会话跟着换
// ---------- 中枢内多会话（共用同一颗大脑，聊天记录按会话分开） ----------
const MAIN_THREAD = 'main';
const threadStores = new Map([[MAIN_THREAD, historyStore]]);
const loadedMainRows = loadedHistory.found && Array.isArray(loadedHistory.value) ? loadedHistory.value : [];
const cleanedMainRows = cleanChatMarkup(loadedMainRows);
if (cleanedMainRows.changed) historyStore.save(cleanedMainRows.rows).catch((error) => console.warn(`[聊天] 清理工具标记后保存失败：${error.message}`));
const threadHistories = new Map([[MAIN_THREAD, cleanedMainRows.rows]]);
function threadStoreOf(id) {
  if (!threadStores.has(id)) threadStores.set(id, new PartStore(DB, COLLECTIONS.chat, `thread.${id}`));
  return threadStores.get(id);
}
const savedThreadsDoc = await DB.get(COLLECTIONS.state, 'threads').catch(() => null);
let threadMeta = savedThreadsDoc && savedThreadsDoc.data && Array.isArray(savedThreadsDoc.data.list) && savedThreadsDoc.data.list.length
  ? savedThreadsDoc.data
  : { next: 2, active: MAIN_THREAD, list: [{ id: MAIN_THREAD, name: '总对话', createdAt: savedMemory.lastChat || Date.now() }] };
if (!threadMeta.list.some((t) => t.id === MAIN_THREAD)) threadMeta.list.unshift({ id: MAIN_THREAD, name: '总对话', createdAt: savedMemory.lastChat || Date.now() });
if (!threadMeta.list.some((t) => t.id === threadMeta.active)) threadMeta.active = MAIN_THREAD;
// 主会话更名为「总对话」（旧数据里仍叫「主会话」的一次性迁移）
const mainMeta = threadMeta.list.find((t) => t.id === MAIN_THREAD);
if (mainMeta && mainMeta.name === '主会话') { mainMeta.name = '总对话'; await saveThreadMeta(); }
const activeHistoryStore = () => threadStoreOf(threadMeta.active);
async function loadThreadHistory(id) {
  if (threadHistories.has(id)) return threadHistories.get(id);
  const loaded = await threadStoreOf(id).load();
  const rows = loaded.found && Array.isArray(loaded.value) ? loaded.value : [];
  const cleaned = cleanChatMarkup(rows);
  if (cleaned.changed) threadStoreOf(id).save(cleaned.rows).catch((error) => console.warn(`[聊天] 清理工具标记后保存失败：${error.message}`));
  threadHistories.set(id, cleaned.rows);
  return cleaned.rows;
}
function saveThreadMeta() {
  return DB.put(COLLECTIONS.state, 'threads', threadMeta).catch((error) => console.warn(`[会话列表] 保存失败：${error.message}`));
}
function listThreads() {
  return {
    active: threadMeta.active,
    threads: threadMeta.list.map((t) => ({
      id: t.id,
      name: t.name || (t.id === MAIN_THREAD ? '总对话' : '新会话'),
      createdAt: t.createdAt,
      active: t.id === threadMeta.active,
      main: t.id === MAIN_THREAD,
    })),
  };
}
async function switchThread(id) {
  const target = threadMeta.list.find((t) => t.id === String(id || ''));
  if (!target) throw Object.assign(new Error('没有这个会话'), { status: 404 });
  if (target.id !== threadMeta.active) {
    if (running) throw Object.assign(new Error('它正在回话，等这句说完再切会话'), { status: 409 });
    threadHistories.set(threadMeta.active, history);
    await activeHistoryStore().save(history).catch(() => {});
    threadMeta.active = target.id;
    history = await loadThreadHistory(target.id);
    await saveThreadMeta();
  }
  return { ...listThreads(), history };
}
let history = await loadThreadHistory(threadMeta.active);
const stream = new Stream({ entries: streamRows, onAppend: (entry) => batchLog.append('stream', entry).catch((error) => console.warn(`[经历流] 保存失败：${error.message}`)) });
// 第一次启用经历流：把已有的聊天记录和离开日志并进来
if (!stream.entries.length) {
  const at = savedMemory.lastChat || Date.now();
  for (const m of history.slice(-30)) {
    if (m.content) stream.seed({ at, kind: m.role === 'user' ? 'heard' : 'said', text: m.content });
  }
  const KINDS = { 想到: 'thought', 放到手边: 'put', 做完了: 'cleared' };
  for (const a of savedMemory.away || []) stream.seed({ at: a.at, kind: KINDS[a.kind] || 'thought', text: `${a.kind}：${a.text}` });
}
let memory = new Memory(savedMemory, { stream });
// 老版本误把 DSML 标记写进过神经元/念头/经历流：清掉标记，纯标记的神经元移除（只影响被污染的条目）
{
  const cleanedMemory = memory.sanitizeToolMarkup();
  if (cleanedMemory) await store(FILES.memory, memory);
}
// 精力与困意是设置里可选的一套系统，默认不开（满血、不睡觉）。它是设置，不是记忆：换了记忆（导入、清空）也照样带着。
// 旧版存的 tireless 不再看：以前没开永不疲劳的，现在也默认满血，想要再自己打开
const applyBody = () => { memory.inner.tireless = load(FILES.body, {}).fatigue !== true; };
applyBody();
// 装了本机看图模型时，图片交给 start.js 开的看图服务（本机 CPU 小模型）；没装就用 API 设置里的模型
const { hearClient, pcmFromBase64 } = require('./src/hear');
const hear = process.env.HEAR_SOCKET ? hearClient(process.env.HEAR_SOCKET) : null;
const HEAR_INFLIGHT = 2;
let hearing = 0; // 交给听写服务还没回来的句数
const vision = createVision({ dir: path.join(DATA, 'images'), getConfig: () => config, getMemory: () => memory, sight: process.env.VISION_SOCKET ? require('./src/see-local').sightClient(process.env.VISION_SOCKET) : null });
let running = null;
// 正在生成的这一轮：回答落库前，刷新 / 重连的页面靠它恢复「刚发的提问 + 正在想」
let pendingTurn = null;
let sleeping = null;
let errand = null; // 到点了在做定好的事
// 睡觉只看困不困：困了（或困过头了）就去睡，不看多久没人说话；太激动、或正在傍晚最清醒那段时，困了也睡不着（困过头了照样睡）
const sleepDue = () => memory.exhausted() || (memory.inner.tired() && !memory.sleepBlocked());
let musing = null;
// 不必等你安静多久：到了它该起来的时候、手上没在跟你说话，它就去做自己的事；你一开口它就停下
const MUSE_TICK_MS = Number(process.env.MUSE_TICK_MS) || 60 * 1000; // 多久看一次是不是到时候了
// 每日模型调用上限（含对话与自己的时间）：0 = 不限制；默认 300，可用环境变量 MUSE_DAILY 改默认值。
// 周报「AI 剩余额度」卡片里可以自定义，存在本机设置里；达到上限后模型调用统一拦下并给出提示。
const DAILY_CAP_DEFAULT = normalizeCap(process.env.MUSE_DAILY, 300);
let dailyCap = normalizeCap(load(FILES.dailyCap, DAILY_CAP_DEFAULT), DAILY_CAP_DEFAULT);
/** 今天（按用户时区）已经调用模型多少次：与周报卡片同一个口径。 */
function callsToday(now = Date.now()) {
  const today = zone.dayOf(now);
  if (callsDay.day !== today) {
    let n = 0;
    for (const r of usageRows) if (r && zone.dayOf(Number(r.at) || 0) === today) n++;
    callsDay.day = today;
    callsDay.count = n;
  }
  return callsDay.count;
}
setBeforeCall(() => (dailyCap > 0 && callsToday() >= dailyCap ? capError(dailyCap) : ''));
let freeTime = false;
let needsWindDown = false;
const OFF_AFTER_MS = 15 * 60 * 1000; // 超过这么久没有心跳，就算程序关过
const IMAGE_ROUTE = /^\/api\/image\/(img-\d+)$/;
const MAX_IMAGES = 4;
const clients = new Set();
const PRESENCE_GRACE_MS = Number(process.env.PRESENCE_GRACE_MS) || 30000; // 刷新页面不算离开
let leaving = null;
/** 看有没有页面连着。断开后等一会儿还没连回来，才算关了。 */
function checkPresence() {
  clearTimeout(leaving);
  if (clients.size) {
    if (memory.setPresence(true)) store(FILES.memory, memory);
    return;
  }
  leaving = setTimeout(() => {
    if (!clients.size && memory.setPresence(false)) store(FILES.memory, memory);
  }, PRESENCE_GRACE_MS);
  leaving.unref();
}
// 它自己的图：画的画、截的网页
const OWN_IMAGES = new Set(['drawn', 'painted', 'page']);
const HISTORY_KEEP = 500; // 聊天栏留多少条
const talk = () => history;
/** 聊天栏只留最近这些；更早的挪进归档，不丢。 */
function trimHistory() {
  if (history.length <= HISTORY_KEEP) return;
  const over = history.slice(0, history.length - HISTORY_KEEP);
  if (threadMeta.active === MAIN_THREAD) {
    archivedHistory.push(...over);
    const id = `a.${String(++archiveSeq).padStart(16, '0')}`;
    DB.put(COLLECTIONS.chat, id, { rows: over }).catch((error) => console.warn(`[聊天归档] 保存失败：${error.message}`));
  } else {
    const id = `at.${threadMeta.active}.${String(++archiveSeq).padStart(16, '0')}`;
    DB.put(COLLECTIONS.chat, id, { rows: over }).catch((error) => console.warn(`[聊天归档] 保存失败：${error.message}`));
  }
  history = history.slice(-HISTORY_KEEP);
  threadHistories.set(threadMeta.active, history);
}
/** 全部聊天记录：归档的 + 聊天栏里的，按时间排好。 */
function allHistory() {
  return [...archivedHistory, ...history].sort((a, b) => a.at - b.at);
}
/** 它在聊天栏里给你看过的图（画的、截的、网上看的），一直留在聊天栏里：原图不被清掉，同一张不重复出现。 */
function showsInChat(e) {
  if (e.type !== 'image' || e.by === 'user') return false;
  if (history.some((m) => m.images && m.images.includes(e.id))) return false;
  const image = memory.images.find((i) => i.id === e.id);
  if (image) image.kept = true;
  return true;
}
const drawings = () => memory.images.filter((i) => OWN_IMAGES.has(i.by)).map(({ id, at, by, description, url }) => ({ id, at, kind: by, about: by === 'page' ? (url || '') : (description || '') })).reverse();
const view = () => ({ ...memory.snapshot(), sleeping: !!sleeping, free: freeTime, drawings: drawings().length, doing });

// 它此刻在干什么：聊天框里它那边的小提示
const DOING = {
  deep_search: '在深入查资料', library: '在翻资料', run_code: '在算东西', make_file: '在做文件', schedule: '在定时间',
  web_search: '在网上查东西', image_search: '在网上找图', read_page: '在看网页', page_screenshot: '在看网页长什么样', browse: '在逛网页', view_image: '在看图', look_at: '在看图',
  screenshot: '在看屏幕', check_clock: '在看时间', jot: '在记一个念头', put_down: '在记下要做的事', clear_desk: '在收拾手边的事',
  draw: '在画画', workbuddy: '在把活交给办公模型干', write: '在图书馆写东西', read_notebook: '在图书馆翻书架', edit_notebook: '在图书馆修订篇目', feel: '在体会自己的感受', want: '在想自己想要什么', believe: '在想事情', attend: '在把注意力放到一件事上', foresee: '在琢磨自己', settle: '在回神整理思绪',
  go_to_sleep: '准备去睡了', recall: '在回想', remember: '在回想', read_source: '在回想', rest: '在休息',
  say: '在想跟你说什么', thought_of_user: '在想你', work_on: '在做手边的事',
};
// 正在干什么 = 主流程（对话 / 睡觉 / 自由时间 / 定好的事…）优先，没有主流程状态时不显示
let doing = '';
let mainDoing = '';
function refreshDoing() {
  const next = mainDoing;
  if (next === doing) return;
  doing = next;
  if (clients.size) writeEvents(`data: ${JSON.stringify({ type: 'doing', text: next })}\n\n`);
}
function setDoing(text) {
  const next = String(text == null ? '' : text);
  if (next === mainDoing) return;
  mainDoing = next;
  refreshDoing();
}

// 真实内核代码流：供页面右侧栏展示当前运行的真实内核源码行（只读 src/ 下的核心计算段，启动后缓存）
let kernelFeedCache = null;
function getKernelFeed() {
  if (kernelFeedCache) return kernelFeedCache;
  const specs = [
    { key: 'memory', file: 'src/memory.js', match: /recall\s*\(|spread\s*\(/, count: 26 },
    { key: 'neuro', file: 'src/neuro.js', match: /class |function |const |module\.exports/, count: 24 },
    { key: 'emotion', file: 'src/emotion.js', match: /const NATURE|function |class /, count: 24 },
    { key: 'agent', file: 'src/agent.js', match: /async function runTurn|function runTurn/, count: 26 },
    { key: 'clock', file: 'src/clock.js', match: /class InnerClock|function /, count: 24 },
    { key: 'sleep', file: 'src/sleep.js', match: /async function|function /, count: 24 },
  ];
  const out = {};
  for (const sp of specs) {
    try {
      const lines = fs.readFileSync(path.join(__dirname, sp.file), 'utf8').replace(/\r\n/g, '\n').split('\n');
      let start = lines.findIndex((l) => sp.match.test(l));
      if (start < 0) start = 0;
      const slice = lines.slice(start, start + sp.count).map((text, idx) => ({ no: start + idx + 1, text }));
      out[sp.key] = { file: sp.file, lines: slice };
    } catch { /* 文件不存在时跳过 */ }
  }
  kernelFeedCache = out;
  return out;
}
// 主动消息推送（在后面创建）：把「主动说的话」和「回神/翻开/浮现/过程」事件推到外面
let pushBox = null;
function pushEvent(event) {
  if (!pushBox) return;
  try {
    if (event.type === 'spoke' && Array.isArray(event.parts) && event.parts.length) {
      pushBox.notify('speak', '知远中枢 · 主动说话', event.parts.join('\n'));
    } else if (event.type === 'return') {
      pushBox.notify('trace', '知远中枢 · 回神', `隔了 ${event.ago}，先翻翻手边的 ${event.desk} 件事，这段时间经历了 ${event.lived} 件事`);
    } else if (event.type === 'surface' && Array.isArray(event.items) && event.items.length) {
      pushBox.notify('trace', event.returning ? '知远中枢 · 翻到' : '知远中枢 · 浮现', event.items.map((i) => `「${i.title}」`).join(''));
    } else if (event.type === 'action' && event.text) {
      pushBox.notify('trace', '知远中枢 · 过程', String(event.text));
    }
  } catch { /* 推送失败不影响主流程 */ }
}
function broadcast(event) {
  if (event.type === 'doing') {
    const label = String(event.text || '').trim() || (event.tool && DOING[event.tool]) || '';
    if (label || event.text === '') setDoing(label);
    return;
  }
  if (clients.size) writeEvents(`data: ${JSON.stringify(event)}\n\n`);
  pushEvent(event);
}
function writeEvents(line) {
  for (const res of clients) {
    if (res.writableLength > 4 * 1024 * 1024) res.destroy();
    else if (!res.destroyed) res.write(line);
  }
}
setInterval(() => writeEvents(': heartbeat\n\n'), 20000).unref();
// WorkBuddy（可选）：知远中枢主动调用本机 WorkBuddy 自带的命令行干活（配置存在 config.workbuddy 里，和画图 / 看图 API 一样）
const workbuddy = createWorkbuddy({ dataDir: path.join(DATA, 'workbuddy') });
// 办公模型配好了没有（给技能开关和对话 / 工作的 workbuddy 工具用）
function workbuddyReady() {
  try { workbuddy.effective(config.workbuddy, config); return true; } catch { return false; }
}
// 对话 / 工作里 DeepSeek 把整件活交给办公模型（WorkBuddy）去干：工具执行时走这里
setWorkbuddy(async ({ system, prompt, signal, onEvent }) => workbuddy.run(workbuddy.effective(config.workbuddy, config), { system, prompt, signal, onEvent }));

// 智能中枢（HUB）：汇总记忆 / 经历流 / 用量，给「智能中枢」页的 6 个模块与每周报告供数
const hub = createHub({
  memory,
  getHistory: () => history,
  getFeed: () => feed,
  usageRows,
  made, files, stream, skills, methods, selfcode,
  getConfig: () => config,
  getVersion: () => APP_VERSION,
  zone,
  getSchedule: () => scheduler.list(),
});
// 知远接入自检：本机模型 + 工作台 8099 + /api/xqs 反代，带 15s 缓存（每次 /api/hub 不会都去 ping）
const zhiyuanLink = createZhiyuanLink({
  config: () => publicConfig(),
  port: Number(process.env.GM_PORT) || 7788,
});
// AI 剩余额度：供工作台「每周使用分析报告」显示账户余额（DeepSeek 官方余额接口，60 秒缓存）
const quota = createQuota({ getConfig: () => config });
// 整张图可能有好几 MB：存盘可以很勤，但推给页面最多一秒一次（第一次立刻推，之后的合并成一次）。
// 页面打开时拿一次整张图（/api/graph），之后只推变了的神经元和隧道；隧道用短数组，省掉重复的字段名。
// 只是换个传法，图里的东西一样不少（没用几天、每次读取多少字由页面按时间和宽度现算）。
const GRAPH_EVERY_MS = 1000;
let graphSentAt = 0;
let graphTimer = null;
let graphSeq = 0;
let sentSources = new Map(); // 上次推出去的：id → 那时的样子（JSON）
let sentTunnels = new Map(); // a|b → 那时的样子
const tunnelKey = (t) => `${t.a}|${t.b}`;
const packTunnel = (t) => [t.a, t.b, t.length, t.width, t.dir || 0, (t.dormant ? 1 : 0) | (t.settled === false ? 2 : 0), t.uses || 0, t.since || 0, t.grow || 0];
/** 和上次推出去的比一比，把变了的推给开着的页面；同时记下这回的样子。 */
function flushGraph(snapshot) {
  const { sources, tunnels, ...rest } = snapshot;
  const nextSources = new Map();
  const changedSources = [];
  for (const s of sources) {
    const json = JSON.stringify(s);
    nextSources.set(s.id, json);
    if (sentSources.get(s.id) !== json) changedSources.push(s);
  }
  const gone = [...sentSources.keys()].filter((id) => !nextSources.has(id));
  const nextTunnels = new Map();
  const packed = [];
  const changedTunnels = [];
  for (const t of tunnels) {
    const row = packTunnel(t);
    const json = JSON.stringify(row);
    const k = tunnelKey(t);
    packed.push(row);
    nextTunnels.set(k, json);
    if (sentTunnels.get(k) !== json) changedTunnels.push(row);
  }
  const cut = [...sentTunnels.keys()].filter((k) => !nextTunnels.has(k));
  sentSources = nextSources;
  sentTunnels = nextTunnels;
  const prev = graphSeq;
  graphSeq += 1;
  if (clients.size) broadcast({ type: 'graph-delta', seq: graphSeq, prev, now: Date.now(), cpw: MEMORY_RULES.charsPerWidth, base: rest, sources: changedSources, gone, tunnels: changedTunnels, cut });
  return { ...rest, sources, tunnels: packed, packed: 1, seq: graphSeq, now: Date.now(), cpw: MEMORY_RULES.charsPerWidth };
}
/** 整张图（给刚打开的页面）：先把这之前的变化推给别的页面，拿到的序号之后的变化都会再推。 */
const packedGraph = () => flushGraph(view());
function pushGraph() {
  clearTimeout(graphTimer);
  graphTimer = null;
  graphSentAt = Date.now();
  if (clients.size) flushGraph(view()); // 没人看就不算；有人打开页面时会先对一次
}
function commit() {
  store(FILES.memory, memory);
  for (const e of memory.drainEvents()) broadcast({ type: 'growth', ...e });
  const wait = GRAPH_EVERY_MS - (Date.now() - graphSentAt);
  if (wait <= 0) pushGraph();
  else if (!graphTimer) graphTimer = setTimeout(pushGraph, wait);
}

function startSleep() {
  if (memory.inner.tireless || sleeping || running || musing || tidying || errand) return false;
  const controller = new AbortController();
  sleeping = { controller };
  memory.inner.fallAsleep(Date.now());
  broadcast({ type: 'sleep', state: 'start' });
  setDoing('在睡觉 · 整理记忆与巩固隧道');
  const ready = config.baseUrl && config.model;
  sleeping.promise = runSleep({ memory, cfg: ready ? config : null, emit: broadcast, save: commit, signal: controller.signal })
    .then(async (summary) => {
      // 整理完了也接着睡，真实地睡上几个小时，困意退下去自己醒；有人叫就醒
      const woken = summary.interrupted || await sleepOn(controller.signal);
      summary.interrupted = woken;
      if (summary.processed || summary.retold || summary.generalized) memory.record('slept', `整理了 ${summary.processed} 个念头，留下 ${summary.kept}，忘掉 ${summary.forgotten}${summary.generalized ? `，总结出 ${summary.generalized} 条规律` : ''}`);
      if (summary.more) needsTidy = true; // 睡着时没轮完的念头，醒来接着整理
      broadcast({ type: 'sleep', state: 'end', summary });
    })
    .catch((err) => broadcast({ type: 'sleep', state: 'end', error: err.message }))
    .finally(() => {
      sleeping = null;
      setDoing('');
      memory.inner.wakeUp(Date.now());
      commit();
    });
  return true;
}
/** 睡着：每分钟看一次，睡够了（或睡太久）就自然醒。返回 true 表示是被叫醒的。 */
function sleepOn(signal) {
  const until = Date.now() + SLEEP.maxHours * 3600000;
  return new Promise((resolve) => {
    const check = () => {
      memory.inner.tick(Date.now());
      if (signal.aborted) return done(true);
      if (memory.inner.restedEnough() || Date.now() >= until) return done(false);
      return undefined;
    };
    const timer = setInterval(check, 60000);
    const done = (woken) => { clearInterval(timer); signal.removeEventListener('abort', onAbort); resolve(woken); };
    const onAbort = () => done(true);
    signal.addEventListener('abort', onAbort);
    check();
  });
}
async function wake() {
  if (!sleeping) return;
  sleeping.controller.abort();
  await sleeping.promise;
}
function startMuse({ manual = false } = {}) {
  if (musing || sleeping || running || tidying || errand || !config.baseUrl || !config.model) return false;
  if (!Object.keys(memory.sources).length || (!manual && dailyCap > 0 && callsToday() >= dailyCap)) return false;
  const controller = new AbortController();
  musing = { controller };
  const emit = (e) => {
    if (showsInChat(e)) {
      history.push({ role: 'assistant', content: '', images: [e.id], proactive: true, at: Date.now() });
      trimHistory();
      store(FILES.history, history);
    }
    if (e.type === 'made') keepMade(e.file);
    broadcast(e);
  };
  const speak = speakOut;
  freeTime = true;
  setDoing('在自由时间 · 翻看记忆、自己想点事');
  commit();
  let museNote = '';
  musing.promise = runMusing({ memory, cfg: config, emit, speak, counted: !manual, dailyLimit: dailyCap, vision, save: commit, signal: controller.signal })
    .then((r) => { if (r && r.thought) museNote = String(r.thought).replace(/\s+/g, ' ').trim().slice(0, 16); })
    .catch((err) => {
      if (!controller.signal.aborted) broadcast({ type: 'action', text: `自己的时间里模型出错：${err.message}`, ids: [] });
    })
    .finally(() => {
      musing = null;
      freeTime = false;
      needsTidy = true;
      setDoing(sleeping ? '在睡觉 · 整理记忆与巩固隧道' : museNote ? `刚想过「${museNote}」· 歇会儿` : '');
      commit();
    });
  return true;
}
/** 交给你的文件：聊天记录里只留这几样 */
function madeCard(m) {
  return { id: m.id, name: m.name, kind: m.kind, size: m.size };
}
/** 不是聊天时做出来的文件，单独放进聊天记录 */
function keepMade(file) {
  history.push({ role: 'assistant', content: '', made: [madeCard(file)], proactive: true, at: Date.now() });
  trimHistory();
  store(FILES.history, history);
}
/** 它主动说的话（自己的时间里、定好的事做完）：进经历、进聊天记录、推给页面 */
function speakOut(text) {
  const parts = splitReply(text);
  if (!parts.length) return;
  for (const part of parts) {
    memory.record('said', part, { proactive: true });
    history.push({ role: 'assistant', content: part, proactive: true, at: Date.now() });
  }
  trimHistory();
  store(FILES.history, history);
  broadcast({ type: 'spoke', parts });
}
// 到点了：叫醒它（像闹钟）、停下自己的事，去做定好的那件，做完主动告诉你。你正在跟它说话就等这句说完
async function runDueErrands() {
  if (errand || running) return;
  if (!scheduler.nextAt() || scheduler.nextAt() > Date.now()) return;
  let cantThink = !config.baseUrl || !config.model;
  if (cantThink) { // 想不了事：提醒照样按时说一句，要做的事说明没做成
    for (const item of scheduler.takeDue()) speakOut(item.task ? `到了定好的时间要做：${item.what}。现在没法做（没有可用的模型或今天的用量到了），这次没做成` : `提醒你：${item.what}`);
    broadcast({ type: 'schedule' });
    return;
  }
  const controller = new AbortController();
  errand = { controller };
  errand.promise = (async () => {
    await wake();
    await stopTidy();
    await stopMuse();
    for (const item of scheduler.takeDue()) {
      if (controller.signal.aborted) break;
      setDoing(item.task ? '在做定好的事' : '到点了，来提醒你');
      broadcast({ type: 'action', text: `到点了：${item.what.slice(0, 60)}`, ids: [] });
      try {
        const reply = await runErrand({
          memory, cfg: config, item, vision, signal: controller.signal, save: commit,
          emit: (e) => { if (showsInChat(e)) { history.push({ role: 'assistant', content: '', images: [e.id], proactive: true, at: Date.now() }); trimHistory(); store(FILES.history, history); } if (e.type === 'made') keepMade(e.file); broadcast(e); },
        });
        speakOut(reply || (item.task ? '' : `提醒你：${item.what}`));
      } catch (err) {
        if (!controller.signal.aborted) {
          broadcast({ type: 'action', text: `定好的事没做成：${err.message}`, ids: [] });
          if (!item.task) speakOut(`提醒你：${item.what}`); // 模型出错也要把提醒送到
        }
      }
      broadcast({ type: 'schedule' });
    }
  })().finally(() => {
    errand = null;
    setDoing('');
    needsTidy = true;
    commit();
  });
}
setInterval(() => { runDueErrands().catch(() => {}); }, 20000).unref();

async function stopMuse() {
  if (!musing) return;
  musing.controller.abort();
  await musing.promise;
}
function startWindDown() {
  if (musing || sleeping || running || tidying || errand || !config.baseUrl || !config.model) return false;
  needsWindDown = false;
  if (dailyCap > 0 && callsToday() >= dailyCap) return false;
  const controller = new AbortController();
  musing = { controller };
  setDoing('在回想刚才聊的');
  musing.promise = runWindDown({ memory, cfg: config, getHistory: talk, emit: broadcast, signal: controller.signal })
    .catch((err) => {
      if (!controller.signal.aborted) broadcast({ type: 'action', text: `收尾时模型出错：${err.message}`, ids: [] });
    })
    .finally(() => {
      musing = null;
      setDoing('');
      commit();
      needsTidy = true;
      setImmediate(startTidy);
    });
  return true;
}
// ---------- 满血（默认，没开精力与困意）：不睡觉，念头攒下就整理；睡眠里其余的整理每过一天醒着做一次 ----------
let tidying = null;
let needsTidy = false;
let tidyRequested = false; // 对方（或它自己）明确要求整理一遍：回复结束后马上做一次完整整理
let lastTidyAt = 0;
const DEEP_EVERY_MS = 24 * 3600000;
const TIDY_COOLDOWN_MS = 10 * 60 * 1000;
const tidyDeepDue = () => Date.now() - (memory.psyche.sleptAt || 0) >= DEEP_EVERY_MS;
/** 把一次整理的结果说成一句人话：手动/完整整理结束时发进对话，免得整理完就悄没声地停了。 */
function tidyDoneText(r) {
  const bits = [];
  if (r.processed) bits.push(`把 ${r.processed} 个念头理进了记忆（留下 ${r.kept}，忘掉 ${r.forgotten}）`);
  if (r.retold) bits.push(`重温了 ${r.retold} 条旧记忆`);
  if (r.generalized) bits.push(`总结出 ${r.generalized} 条规律`);
  const f = r.reflected && typeof r.reflected === 'object' ? r.reflected : null;
  if (f) {
    const learned = (f.lessons || 0) + (f.self || 0) + (f.user || 0) + (f.world || 0);
    if (learned) bits.push(`反思里记下 ${learned} 条心得和认识`);
    if (f.reframed) bits.push(`换个角度想通了 ${f.reframed} 件事`);
    if (f.methods) bits.push(`沉淀了 ${f.methods} 条做法`);
  }
  if (!bits.length) bits.push('念头缓存是空的，这阵子的记忆都还整齐，没有要改的');
  return `记忆整理完了：${bits.join('；')}。${r.more ? '还有没轮到的念头，过一会儿接着理。' : ''}`;
}
function startTidy({ manual = false } = {}) {
  if (!memory.inner.tireless || tidying || sleeping || running || musing || errand) return false;
  const deep = manual || tidyDeepDue(); // 手动要求整理时直接做一次完整的（不受每天一次的限制）
  if (!deep) {
    if (memory.cache.length < TIDY_MIN) { needsTidy = false; return false; }
    if (memory.cache.length < 40 && Date.now() - lastTidyAt < TIDY_COOLDOWN_MS) return false;
  }
  if (!memory.cache.length && !deep) { needsTidy = false; return false; }
  needsTidy = false;
  lastTidyAt = Date.now();
  const controller = new AbortController();
  tidying = { controller, manual, deep };
  const ready = config.baseUrl && config.model;
  setDoing(manual ? '在整理记忆' : '在整理念头');
  tidying.promise = runTidy({ memory, cfg: ready ? config : null, emit: broadcast, save: commit, signal: controller.signal, deep })
    .then((r) => {
      if (r.processed) memory.record('did', `把攒下的念头整理了：${r.processed} 个，留下 ${r.kept}，忘掉 ${r.forgotten}${r.generalized ? `，总结出 ${r.generalized} 条规律` : ''}`);
      else if (deep && (r.retold || r.generalized || (r.reflected && Object.values(r.reflected).some((n) => n > 0)))) memory.record('did', '把这阵子的记忆完整整理了一遍');
      if (r.interrupted) {
        needsTidy = true; // 被打断了，回头接着整理
        if (manual) speakOut(`记忆整理被打断了：已经整理 ${r.processed || 0} 个念头，剩下的回头接着理。`);
      } else if (r.more) {
        needsTidy = true; // 这一轮没轮完（到了每次的上限）：下一拍接着整理，不半途停下
      } else if (manual || deep) {
        speakOut(tidyDoneText(r)); // 整理完给一句结果，别悄没声地停
      }
    })
    .catch((err) => {
      broadcast({ type: 'action', text: `整理念头时出错：${err.message}`, ids: [] });
      if (manual) speakOut(`记忆整理没做完：${err.message}`);
    })
    .finally(() => {
      tidying = null;
      setDoing('');
      commit();
    });
  return true;
}
async function stopTidy() {
  if (!tidying) return;
  tidying.controller.abort();
  await tidying.promise;
}
async function setTireless(on) {
  if (on === memory.inner.tireless) return;
  memory.inner.tick(Date.now());
  if (on) {
    await wake(); // 睡着的话，叫醒
    memory.inner.strain = 0;
  }
  memory.inner.tireless = on;
  memory.record('changed', on
    ? '对方在设置里关掉了精力与困意：从现在起你不会累、不会困，也不用睡觉；念头一攒下就会被整理进记忆'
    : '对方在设置里打开了精力与困意：从现在起你会累、会困，要睡觉了');
  await store(FILES.body, { fatigue: !on });
  needsTidy = on;
  commit();
}

setInterval(() => {
  const now = Date.now();
  if (needsWindDown) { // 说完一轮，先回看刚才聊的（不等你停多久）
    startWindDown();
    return;
  }
  if (memory.inner.tireless && (needsTidy || tidyDeepDue()) && startTidy()) return;
  if (!sleepDue() && memory.museDue(now)) startMuse(); // 该睡了就不再起来做事
}, MUSE_TICK_MS).unref();
memory.inferOrigins(history.filter((m) => m.role === 'user').map((m) => m.content));
// 关着的时候它什么也没经历，这件事本身要如实留下；遗忘照样按真实时间结算
if (Date.now() - memory.alive >= OFF_AFTER_MS) memory.record('off', `没了知觉一段时间（${agoText(Date.now() - memory.alive)}前断的）。这段时间你什么也没经历，只是时间过去了`);
memory.alive = Date.now();
memory.elapse();
memory.drainEvents();
store(FILES.memory, memory);
checkPresence(); // 上次关程序时页面开着、这次没有连回来，也要算关了
setInterval(() => {
  memory.alive = Date.now();
  if (!running && !sleeping && memory.elapse()) commit();
  else store(FILES.memory, memory);
}, 5 * 60 * 1000).unref();
setInterval(() => {
  if (sleepDue()) startSleep();
}, 60000).unref();

const indexMeaning = () => { if (!running) embedder.index(memory).catch(() => {}); };
setTimeout(indexMeaning, 5000).unref();
setInterval(indexMeaning, 2 * 60 * 1000).unref();
// 钟的心跳：程序开着就一直走
setInterval(() => {
  memory.inner.tick(Date.now());
  // 舞台一直在走：没人说话时也有什么占着“此刻”；睡着时空着。到时候的预料按实际核对
  memory.stageTick({ asleep: !!sleeping });
  if (!sleeping && memory.checkForesee().length) commit();
  broadcast({ type: 'clock', clock: memory.inner.view(Date.now()) });
}, 30000).unref();
const APP_VERSION = require('./package.json').version;
const publicConfig = () => ({
  version: APP_VERSION,
  hear: !!hear, // 服务器能听写（SenseVoice）：页面录音交给它；没有时用浏览器自带的识别
  format: config.format,
  baseUrl: config.baseUrl,
  model: config.model,
  deepModel: config.deepModel || '', // 超级大脑用的模型（可选，同一家服务商）
  hasKey: !!config.apiKey,
  keyHint: config.apiKey ? `…${config.apiKey.slice(-4)}` : '',
  ready: !!(config.baseUrl && config.model),
  multi: !!SHARED_CONFIG, // 在多会话里
  own: ownConfig(), // 这个会话单独用一套 API
  vision: {
    format: (config.vision && config.vision.format) || 'openai',
    baseUrl: (config.vision && config.vision.baseUrl) || '',
    model: (config.vision && config.vision.model) || '',
    hasKey: !!(config.vision && config.vision.apiKey),
    keyHint: config.vision && config.vision.apiKey ? `…${config.vision.apiKey.slice(-4)}` : '',
  },
  // 搜索 API（可选）：填了 Tavily，上网搜索时多一家
  search: { tavily: !showSearch() ? { show: false } : { show: true, hasKey: !!searchKeys.tavily, canEdit: canEditSearch(), siteWide: siteWideSearch(), ...(SEARCH_ENV ? { fromEnv: true } : {}), keyHint: searchKeys.tavily && canEditSearch() ? `…${searchKeys.tavily.slice(-4)}` : '' } },
  // WorkBuddy（可选）：知远中枢主动调用本机 WorkBuddy 干活
  workbuddy: workbuddy.snapshot(config.workbuddy, config),
  // 画图模型（可选）：它用「用 AI 画图」时用
  paint: {
    format: 'openai',
    baseUrl: (config.paint && config.paint.baseUrl) || '',
    model: (config.paint && config.paint.model) || '',
    size: (config.paint && config.paint.size) || '',
    hasKey: !!(config.paint && config.paint.apiKey),
    keyHint: config.paint && config.paint.apiKey ? `…${config.paint.apiKey.slice(-4)}` : '',
  },
});
const paintReady = () => !!(config.paint && config.paint.baseUrl && config.paint.model);
// 搜索 API 的 Key（Tavily）：所有人共用一份
const SEARCH_ENV = String(process.env.TAVILY_API_KEY || '').trim();
const SEARCH_STORE = CONFIG_COLLECTION;
let searchKeys = { tavily: '' };
async function loadSearchKeys() {
  let tavily = SEARCH_ENV;
  if (!tavily) {
    const doc = await DB.get(SEARCH_STORE, 'search-keys').catch(() => null);
    const saved = (doc && doc.data) || {};
    tavily = String(saved.tavily || '');
  }
  searchKeys = { tavily };
  require('./src/web').setSearchKeys(searchKeys);
}
async function saveSearchKeys(next) {
  const tavily = next.tavily;
  if (tavily) await DB.put(SEARCH_STORE, 'search-keys', { tavily, at: Date.now() });
  else await DB.del(SEARCH_STORE, 'search-keys');
  searchKeys = { tavily: next.tavily };
  require('./src/web').setSearchKeys(searchKeys);
}
// 这个页面能不能改搜索 API：没用环境变量时才能改
const canEditSearch = () => !SEARCH_ENV;
const siteWideSearch = () => false;
const showSearch = () => true;
await loadSearchKeys();
setInterval(() => { loadSearchKeys().catch(() => {}); }, 60000).unref(); // 别处改了，这边也跟着换
const PAINT_SIZE = /^\d{3,4}x\d{3,4}$/;

/** 表单里正在填的这套设置（还没存）：没填新密钥时，只有地址没变才沿用已存的密钥。 */
async function candidateConfig(body) {
  const baseUrl = String(body.baseUrl || '').trim();
  const key = String(body.apiKey || '').trim();
  const saved = config;
  const apiKey = key || (saved && baseUrl === saved.baseUrl ? saved.apiKey : '') || '';
  return { format: ['anthropic', 'deepseek', 'responses'].includes(body.format) ? body.format : 'openai', baseUrl, apiKey, model: String(body.model || '').trim().slice(0, 300) };
}

/** 引用的那句：{ role: 'user' | 'assistant', text }，原文最多 300 字。不合格就当没引用。 */
function quoteOf(q) {
  if (!q || typeof q !== 'object' || !['user', 'assistant'].includes(q.role)) return null;
  const text = String(q.text || '').trim().slice(0, 300);
  return text ? { role: q.role, text } : null;
}
function send(res, status, body) {
  if (res.destroyed) return;
  // 已经回过话了（比如流式的接口中途出错）：不能再回一次，否则整个服务会崩
  if (res.headersSent) { if (!res.writableEnded) res.end(); return; }
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', ...(status === 413 ? { connection: 'close' } : {}) });
  res.end(JSON.stringify(body));
}
const BODY_MAX = 12e6;
// 防止其他网站通过浏览器调用本机服务、读写密钥；云端模式由入口 start.js 统一把关
function allowed(req) {
  const reqHost = String(req.headers.host || '');
  const host = reqHost.replace(/:\d+$/, '');
  const origin = req.headers.origin;
  if (process.env.ALTARE === '1' || process.env.GM_PUBLIC === '1') {
    if (!host) return false;
    if (origin) {
      try { if (new URL(origin).host !== reqHost) return false; }
      catch { return false; }
    }
  } else {
    if (!['localhost', '127.0.0.1'].includes(host)) return false;
    if (origin && origin !== `http://${req.headers.host}`) return false;
  }
  // Webhook 允许任意 content-type（curl / 外部系统常用 text/plain 或 form），靠路径里的令牌鉴权
  return req.method === 'GET' || req.method === 'HEAD' || String(req.headers['content-type'] || '').startsWith('application/json');
}


// ---------- 总对话 · 全部员工的匿名问答台账（2026-12-18 加入） ----------
// 多人共用这一颗知远中枢时（工作台内嵌页 / 工作台智能体），前端会带上一个匿名员工键 emp=（由工作台成员 id 单向散列，不含姓名/工号/账号）；
// 直接从知远中枢界面提问时前端带 emp=local，记为「本机访客」。工作台后台任务（自学习等）不带 emp，不记录。
// 这里只保存「匿名代号 + 问 + 答 + 时间」：同一个键始终对应同一个代号（首次出现依次分配 员工A、员工B…），
// 原名与键都不对外返回；台账单独存 data/company-feed.json（备份 data/ 时一并带走）。
const FEED_FILE = path.join(DATA, 'company-feed.json');
const FEED_MAX = 500;
const FEED_Q_MAX = 2000;
const FEED_A_MAX = 8000;
function feedLetters(n) {
  let s = '';
  n = Math.max(0, Math.floor(Number(n) || 0));
  do { s = String.fromCharCode(65 + (n % 26)) + s; n = Math.floor(n / 26) - 1; } while (n >= 0);
  return s;
}
function loadFeed() {
  try {
    const raw = JSON.parse(fs.readFileSync(FEED_FILE, 'utf8'));
    if (raw && typeof raw === 'object' && Array.isArray(raw.items)) {
      return {
        seq: Number(raw.seq) || 0,
        aliases: raw.aliases && typeof raw.aliases === 'object' ? raw.aliases : {},
        items: raw.items.filter((x) => x && typeof x.q === 'string').slice(0, FEED_MAX),
      };
    }
  } catch { /* 还没有台账 */ }
  return { seq: 0, aliases: {}, items: [] };
}
let feed = loadFeed();
// 老账本里的答案若混进过 DSML 标记，读进来时顺手清掉并落盘
{
  let dirty = false;
  for (const it of feed.items) {
    if (!it) continue;
    if (hasToolMarkup(String(it.q || ''))) { it.q = stripToolMarkup(it.q).slice(0, FEED_Q_MAX); dirty = true; }
    if (hasToolMarkup(String(it.a || ''))) { it.a = stripToolMarkup(it.a).slice(0, FEED_A_MAX) || '（没有回答）'; dirty = true; }
  }
  if (dirty) feedSave();
}
// 从一段会话历史里提取「问 → 答」对（同一轮的多个助手片段拼成一条回答；只有图片/文件的提问用占位文字）
function feedPairsOf(list) {
  const pairs = [];
  let cur = null;
  for (const m of list || []) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'user') {
      const q = typeof m.content === 'string' ? m.content.trim() : '';
      cur = { q: q || (Array.isArray(m.images) && m.images.length ? '[图片]' : Array.isArray(m.files) && m.files.length ? '[文件]' : ''), a: [], extra: [], at: Number(m.at) || Date.now() };
      pairs.push(cur);
    } else if (m.role === 'assistant' && cur) {
      if (typeof m.content === 'string' && m.content.trim()) cur.a.push(m.content);
      if (Array.isArray(m.made)) for (const x of m.made) if (x && x.name) cur.extra.push(x.name);
      if (Array.isArray(m.images) && m.images.length) cur.extra.push('图片');
    }
  }
  const out = [];
  for (const p of pairs) {
    let a = p.a.join('\n\n').trim();
    if (!a && p.extra.length) a = `（交付了：${p.extra.join('、')}）`;
    if (!a) a = '（没有回答）';
    const q = p.q.slice(0, FEED_Q_MAX);
    if (!q && a === '（没有回答）') continue;
    out.push({ q, a: a.slice(0, FEED_A_MAX), at: p.at });
  }
  return out;
}
// 把会话历史里还没进台账的问答补进「总对话」（按提问时间 at 去重，不依赖请求是否带 emp）。
// 旧页面没带 emp 时发过的消息、新建/切换会话里的内容、升级前的历史，都靠它同步进来。
function feedSyncHistory(list, opts = {}) {
  const key = opts.key || 'local';
  const src = opts.src || 'chat';
  const seen = new Set(feed.items.map((x) => Number(x.at) || 0));
  const added = [];
  for (const p of feedPairsOf(list)) {
    if (seen.has(p.at)) continue;
    seen.add(p.at);
    added.push({ id: `f${(feed.seq = (feed.seq || 0) + 1)}`, who: feedAliasOf(key), q: p.q, a: p.a, at: p.at, src });
  }
  if (!added.length) return 0;
  feed.items.push(...added);
  feed.items.sort((x, y) => (Number(y.at) || 0) - (Number(x.at) || 0));
  if (feed.items.length > FEED_MAX) feed.items.length = FEED_MAX;
  feedSave();
  return added.length;
}
// 同步这颗大脑下的全部会话（主会话 + 新建的会话）：打开「总对话」、启动服务、每轮问答完成后都会跑一遍
async function feedSyncAll() {
  let added = 0;
  for (const t of threadMeta.list) {
    let list = [];
    try { list = t.id === threadMeta.active ? history : await loadThreadHistory(t.id); } catch { list = []; }
    added += feedSyncHistory(list, { key: 'local', src: 'chat' });
  }
  return added;
}
await feedSyncAll();
function feedSave() {
  try {
    const tmp = `${FEED_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(feed));
    fs.renameSync(tmp, FEED_FILE);
  } catch (err) { console.warn(`[总对话] 保存失败：${err.message}`); }
}
function feedAliasOf(key) {
  const k = String(key || '').slice(0, 80);
  if (k === 'local') return '本机访客';
  if (!k) return '员工访客';
  if (!feed.aliases[k]) {
    if (Object.keys(feed.aliases).length >= 300) return '员工访客';
    feed.aliases[k] = `员工${feedLetters(Object.keys(feed.aliases).length)}`;
  }
  return feed.aliases[k];
}
function feedRecord(input) {
  const q = stripToolMarkup(String((input && input.q) || '').trim()).slice(0, FEED_Q_MAX);
  const a = stripToolMarkup(String((input && input.a) || '').trim()).slice(0, FEED_A_MAX);
  if (!q && !a) return null;
  const item = {
    id: `f${(feed.seq = (feed.seq || 0) + 1)}`,
    who: feedAliasOf(input && input.key),
    q,
    a: a || '（没有回答）',
    at: Number(input && input.at) || Date.now(),
    src: String((input && input.src) || 'chat').slice(0, 20),
  };
  feed.items.unshift(item);
  if (feed.items.length > FEED_MAX) feed.items.length = FEED_MAX;
  feedSave();
  return item;
}

const VIA = Symbol('via'); // 只有服务器自己能带上（JSON 里造不出 Symbol），网页传不进来

const routes = {
  'GET /api/tianqiong': () => tianqiong.view(),
  async 'POST /api/tianqiong'(body) {
    const view = await tianqiong.configure({
      baseUrl: body.baseUrl,
      key: body.key,
      enabled: body.enabled,
      autoPlay: body.autoPlay,
      test: body.test !== false,
    });
    return { ...view, skills: skills.list() };
  },
  async 'POST /api/tianqiong/observe'() {
    await tianqiong.observe();
    return tianqiong.view();
  },
  async 'POST /api/tianqiong/disconnect'() {
    const view = tianqiong.disconnect();
    return { ...view, skills: skills.list() };
  },
  'GET /api/graph': () => packedGraph(),
  // 智能中枢：总览 / 诊断 / 每周报告 / AI 自学习 的一份汇总数据（附 AI 剩余额度 quota、知远接入自检）
  'GET /api/hub': async () => {
    const [quotaInfo, zhiyuan] = await Promise.all([
      quota.get().catch(() => ({})),
      zhiyuanLink.get(),
    ]);
    return { ...hub.report(), quota: { ...quotaInfo, dailyCap, dailyUsed: callsToday() }, zhiyuanLink: zhiyuan, meaning: embedder.status(), tidying: !!tidying };
  },
  // 知远接入自检：本机模型 + 工作台 8099 + /api/xqs 反代（?force=1 跳过缓存）
  'GET /api/zhiyuan/status': async (body, req) => zhiyuanLink.get(!!(req && /[?&]force=1/.test(req.url || ''))),
  // 记忆管理：人工让它忘掉一个神经元（碎片归档，节点与隧道移除）
  'POST /api/memory/forget'(body) {
    const r = memory.forget(String((body && body.id) || ''));
    if (!r) throw Object.assign(new Error('记忆里没有这一条'), { status: 404 });
    commit();
    return { ok: true, ...r };
  },
  // 记忆画像：记忆构成（五类）/人格内核（四实测）/记忆特质/认知流/检索内核状态与自评测
  'GET /api/memory/profile': async (body, req) => memoryProfile(!!(req && /[?&]force=1/.test(req.url || ''))),
  // 思维经验：外部草稿（别的模型/工作台改过的稿）也能喂进来。草稿==终稿不产生经验
  'POST /api/memory/learn-draft'(body) {
    const draft = String((body && body.draft) || '');
    const final = String((body && body.final) || '');
    if (!draft || !final) throw Object.assign(new Error('draft 和 final 都要给'), { status: 400 });
    const r = memory.learnDraft(draft, final, String((body && body.scene) || ''), String((body && body.model) || ''));
    commit();
    return { ok: true, ...r };
  },
  'POST /api/memory/learn-draft/delete'(body) {
    const r = memory.draftForget(String((body && body.id) || ''));
    if (!r) throw Object.assign(new Error('没有这条思维经验'), { status: 404 });
    commit();
    return { ok: true, ...r };
  },
  // 记忆管理搜索：字面 + 隧道扩散 + 语义（检索内核可用时），只读不产生副作用
  'GET /api/memory/search': async (body, req) => {
    const u = new URL(req.url || '/', 'http://localhost');
    const q = String(u.searchParams.get('q') || '').trim().slice(0, 120);
    const limit = Math.max(1, Math.min(50, Number(u.searchParams.get('limit')) || 30));
    if (!q) return { q: '', hits: [], semantic: false, total: 0 };
    return searchMemory(memory, q, { embedder, limit });
  },
  // 全局搜索（Ctrl+K 命令面板）：一次查记忆、图书馆、资料库、交付文件、技能、做法、定好的事
  'GET /api/search': async (body, req) => {
    const u = new URL(req.url || '/', 'http://localhost');
    const q = String(u.searchParams.get('q') || '').trim().slice(0, 80);
    const limit = Math.max(1, Math.min(12, Number(u.searchParams.get('limit')) || 6));
    return searchAll({
      memory, embedder, searchMemory,
      notebook: memory.bookPieces(),
      library: files.list(),
      made: made.list(),
      skills: skills.list(),
      methods: methods.list(),
      schedule: scheduler.list(),
    }, q, { limit });
  },
  'GET /api/notebook': () => ({ pieces: memory.bookPieces() }),
  // 自检用（部署后的 smoke-test 在调，页面上不用）：语义索引状态
  'GET /api/meaning': () => embedder.status(),
  'GET /api/drawings': () => ({ drawings: drawings() }),
  // 资料库：你发给它的所有文件
  'GET /api/library': () => ({ files: files.list().sort((a, b) => b.at - a.at).map(({ id, name, kind, ext, chars, at, cut, hasRaw }) => ({ id, name, kind, ext, chars, at, ...(cut ? { cut: true } : {}), ...(hasRaw ? { hasRaw: true } : {}) })) }),
  async 'POST /api/library/delete'(body) {
    let meta;
    try { meta = await files.remove(String(body.id || '')); } catch (err) { throw Object.assign(err, { status: 404 }); }
    memory.record('changed', `用户从资料库里删掉了文件《${meta.name}》（${meta.id}），你再也读不到它了`);
    commit();
    return { ok: true };
  },
  // 定好的事
  'GET /api/schedule': () => ({ items: scheduler.list() }),
  async 'POST /api/schedule/cancel'(body) {
    let gone;
    try { gone = scheduler.cancel(String(body.id || '')); } catch (err) { throw Object.assign(err, { status: 404 }); }
    memory.record('changed', `用户取消了你定好的事（${gone.when}）：${gone.what.slice(0, 100)}`);
    commit();
    broadcast({ type: 'schedule' });
    return { ok: true };
  },
  // 它交给你的文件
  'GET /api/made': () => ({ files: made.list() }),
  async 'POST /api/sleep'() {
    if (running) throw Object.assign(new Error('AI 正在回复，稍后再睡'), { status: 409 });
    if (memory.inner.tireless) throw Object.assign(new Error('没开精力与困意，它不睡觉'), { status: 409 });
    await stopTidy();
    await stopMuse();
    return { sleeping: startSleep() || !!sleeping };
  },
  // 让它整理一遍记忆：关着精力与困意（默认）就直接做一次完整整理，不用睡；开着的时候就睡一觉整理
  async 'POST /api/tidy'() {
    if (running) throw Object.assign(new Error('AI 正在回复，等这句说完再整理'), { status: 409 });
    if (!memory.inner.tireless) {
      await stopTidy();
      await stopMuse();
      return { sleeping: startSleep() || !!sleeping, tidying: !!tidying };
    }
    if (tidying) return { tidying: true, sleeping: false, already: true };
    await stopMuse();
    if (!startTidy({ manual: true })) throw Object.assign(new Error('它正在忙别的事，稍后再整理'), { status: 409 });
    return { tidying: true, sleeping: false };
  },
  'GET /api/tidy': () => ({ tidying: !!tidying, deep: !!(tidying && tidying.deep), manual: !!(tidying && tidying.manual), sleeping: !!sleeping, cache: memory.cache.length }),
  'GET /api/config': async () => publicConfig(),
  // 每日模型调用上限（周报「AI 剩余额度」里自定义）：0 = 不限制
  'GET /api/config/daily-cap': () => ({ dailyCap, dailyUsed: callsToday() }),
  async 'POST /api/config/daily-cap'(body) {
    const raw = body && body.dailyCap;
    const n = Number(raw);
    if (raw === '' || raw === null || raw === undefined || !Number.isFinite(n) || n < 0) {
      throw Object.assign(new Error('每日调用上限要填 0 或正整数（0 = 不限制）'), { status: 400 });
    }
    dailyCap = normalizeCap(n);
    await store(FILES.dailyCap, { dailyCap });
    return { dailyCap, dailyUsed: callsToday() };
  },
  'GET /api/fatigue': () => ({ fatigue: !memory.inner.tireless }),
  async 'POST /api/fatigue'(body) {
    await setTireless(typeof body.fatigue === 'boolean' ? !body.fatigue : !!body.tireless);
    return { fatigue: !memory.inner.tireless };
  },
  'GET /api/prompt': () => ({ text: extra.get(), max: extra.MAX_CHARS }),
  async 'POST /api/prompt'(body) {
    const text = extra.set(body.text);
    await store(FILES.prompt, { text });
    return { text, max: extra.MAX_CHARS };
  },
  'GET /api/skills': () => ({ skills: skills.list() }),
  'GET /api/methods': () => ({ methods: methods.list() }),
  // 对方也可以替它扔掉一条做法（比如写偏了）；它会知道
  async 'POST /api/methods/drop'(body) {
    const r = methods.drop(String(body.name || ''));
    memory.record('felt', `对方把我总结的做法「${r.dropped}」删掉了`);
    commit();
    return { methods: methods.list() };
  },
  // 多会话：这个会话改用单独的一套 API（从现在用的那套抄一份起步），或者回到共用的
  async 'POST /api/config/own'(body) {
    if (!SHARED_CONFIG) throw Object.assign(new Error('不在多会话里'), { status: 400 });
    if (body.own) {
      if (!ownConfig()) await store(FILES.ownConfig, config);
    } else if (ownConfig()) { settingsCache.delete(FILES.ownConfig); DB.del(COLLECTIONS.state, `set.${FILES.ownConfig}`).catch(() => {}); }
    config = load(configFile(), EMPTY_CONFIG);
    return publicConfig();
  },
  // 会话中心要关掉它（删会话、整个关掉）：先存好再走
  'POST /api/hub/quit'(body, req) {
    if (!HUB_TOKEN || req.headers['x-hub-token'] !== HUB_TOKEN) throw Object.assign(new Error('不行'), { status: 403 });
    setTimeout(() => process.emit('SIGTERM'), 50);
    return { ok: true };
  },
  'GET /api/ui': () => ({ name: '', ...load(FILES.ui, {}) }),
  async 'POST /api/ui'(body) {
    const current = load(FILES.ui, {});
    const ui = {
      ...current,
      ...(body.name !== undefined ? { name: String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 20) } : {}),
      ...(body.performanceMode !== undefined ? { performanceMode: !!body.performanceMode } : {}),
    };
    await store(FILES.ui, ui);
    return ui;
  },
  async 'POST /api/skills'(body) {
    await store(FILES.skills, skills.set(String(body.id || ''), !!body.on));
    return { skills: skills.list() };
  },
  'GET /api/boot': () => ({ boot: BOOT }),
  // 设置里给用户挑声音：固定的 5 个女声、5 个男声（见 voicepack.js）
  'GET /api/voice/options': async () => ({ chosen: memory.sound.chosen, local: [], edge: await voicepack.loadEdge() }),
  async 'POST /api/voice/choose'(body) {
    const s = body.sound || {};
    let voice;
    if (String(s.name || '').startsWith('edge:')) {
      const e = (await voicepack.loadEdge()).find((x) => x.name === s.name);
      if (!e) throw Object.assign(new Error('没有这个声音（Edge 要联网，也要装 edge-tts）'), { status: 400 });
      voice = { engine: 'edge', name: e.name, lang: e.lang, speaker: `${e.short.replace(/^[a-z]{2}-[A-Z]{2}-/, '').replace(/Neural$/, '')} · ${e.gender}`, rate: 1, pitch: 1 };
    } else if (String(s.name || '').startsWith('local:')) {
      const v = voicepack.local().find((x) => x.name === s.name && x.works !== false);
      if (!v) throw Object.assign(new Error('没有这个声音'), { status: 400 });
      const sid = Math.max(0, Math.min(v.speakers.length - 1, Math.floor(+s.sid || 0)));
      const who = v.speakers[sid];
      voice = { engine: 'local', name: v.name, lang: /zh|multi/.test(v.name) ? 'zh' : '多语', sid, speaker: who.label, rate: 1, pitch: 1 };
    } else {
      if (!s.name) throw Object.assign(new Error('没选声音'), { status: 400 });
      voice = { name: String(s.name).slice(0, 120), lang: String(s.lang || '').slice(0, 20), rate: 1, pitch: 1 };
    }
    const chosen = memory.chooseSound({ ...voice, by: 'user' });
    memory.record('changed', `用户给你换了声音：${voice.speaker ? `${voice.speaker}（${voice.name.replace(/^local:/, '')}）` : voice.name}，你说的话从现在起用它念出来`);
    commit();
    broadcast({ type: 'sound', sound: chosen });
    return chosen;
  },
  'GET /api/proposals': () => selfcode.list('pending').concat(selfcode.list('testing')),
  async 'POST /api/proposals/decide'(body) {
    const id = String(body.id || '');
    if (!body.approve) {
      const p = selfcode.reject(id);
      memory.record('did', `改代码的申请用户没同意（${p.edits.map((e) => e.file).join('、')}）`);
      commit();
      broadcast({ type: 'proposal-done', proposal: p });
      return p;
    }
    if (running) throw Object.assign(new Error('它正在说话，等这一轮说完再批'), { status: 409 });
    broadcast({ type: 'proposal-testing', id });
    const p = await selfcode.apply(id);
    const files = p.edits.map((e) => e.file).join('、');
    memory.record('did', p.status === 'applied'
      ? `改代码的申请用户同意了，${p.result}，已经改上（${files}）${p.restart ? '，重启之后生效' : ''}`
      : `改代码的申请用户同意了，但没改上：${p.result}，原样退回了`);
    commit();
    broadcast({ type: 'proposal-done', proposal: p });
    if (p.status === 'applied' && p.restart) setTimeout(restartSelf, 500);
    return p;
  },
  async 'POST /api/voice/speak'(body) {
    const s = body.sound || memory.sound.chosen;
    if (!s || (s.engine !== 'local' && s.engine !== 'edge')) throw Object.assign(new Error('这个声音不用服务器念'), { status: 400 });
    const file = await voicepack.speak(s, String(body.text || ''));
    return { url: `/api/audio/${file}` };
  },
  // 页面上的声音开关：开着就是用户想听它说话，不用再专门告诉它
  async 'POST /api/voice/switch'(body) {
    memory.soundListening = !!body.on;
    return { ok: true };
  },
  // 页面那边该念却没念出来：它会察觉到（同一个原因十分钟内只记一次）
  async 'POST /api/voice/failed'(body) {
    const reason = String(body.reason || '不知道为什么').slice(0, 200);
    const now = Date.now();
    if (unheard.reason !== reason || now - unheard.at > 10 * 60e3) {
      unheard = { reason, at: now };
      memory.record('did', `你刚才说的话没有念出来：${reason}`);
      selfcode.noteError('声音', reason);
      commit();
    }
    return { ok: true };
  },
  async 'POST /api/voice/browser'(body) {
    return { count: sound.setAvailable(body.voices) };
  },
  'GET /api/history': () => history,
  // 是否有正在回的一轮（含刚发出、还没落库的那条提问）
  'GET /api/pending': () => ({ running: !!pendingTurn, pending: pendingTurn }),
  // 总对话（全部员工对 AI 的提问与回答 · 员工匿名）：peek=1 只取计数，列表默认最近 100 条
  // 每次读取前先把各会话历史里漏记的问答同步进来，保证「全部对话内容」都在总对话里
  async 'GET /api/feed'(body, req) {
    try { await feedSyncAll(); } catch (err) { console.warn(`[总对话] 同步失败：${err.message}`); }
    let limit = 100;
    let peek = false;
    try {
      const q = new URL(req.url, 'http://localhost').searchParams;
      peek = q.get('peek') === '1';
      if (q.get('limit') !== null) limit = Number(q.get('limit'));
    } catch { /* 查询串不合法时用默认值 */ }
    limit = Number.isFinite(limit) ? Math.min(FEED_MAX, Math.max(0, Math.floor(limit))) : 100;
    return {
      total: feed.items.length,
      people: Object.keys(feed.aliases).length + (feed.items.some((x) => x.who === '本机访客') ? 1 : 0),
      updatedAt: feed.items[0] ? feed.items[0].at : 0,
      items: peek ? [] : feed.items.slice(0, limit),
    };
  },
  'POST /api/feed'(body) {
    const item = feedRecord({ key: body && body.key, q: body && body.q, a: body && body.a, at: body && body.at, src: (body && body.src) || 'feed' });
    if (!item) throw Object.assign(new Error('提问和回答不能都为空'), { status: 400 });
    return { ok: true, item };
  },
  'GET /api/kernel-feed': () => getKernelFeed(),
  'GET /api/threads': () => listThreads(),
  async 'POST /api/threads'(body) {
    if (running) throw Object.assign(new Error('它正在回话，等这句说完再新建会话'), { status: 409 });
    threadHistories.set(threadMeta.active, history);
    await activeHistoryStore().save(history).catch(() => {});
    const id = `t${threadMeta.next++}`;
    const name = String((body && body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 24) || `会话 ${threadMeta.list.length + 1}`;
    threadMeta.list.push({ id, name, createdAt: Date.now() });
    threadMeta.active = id;
    history = [];
    threadHistories.set(id, history);
    await saveThreadMeta();
    await activeHistoryStore().save(history).catch(() => {});
    return { id, ...listThreads(), history };
  },
  async 'POST /api/threads/switch'(body) {
    return switchThread(body && body.id);
  },
  async 'POST /api/threads/rename'(body) {
    const target = threadMeta.list.find((t) => t.id === String((body && body.id) || ''));
    if (!target) throw Object.assign(new Error('没有这个会话'), { status: 404 });
    const name = String((body && body.name) || '').replace(/\s+/g, ' ').trim().slice(0, 24);
    target.name = name || (target.id === MAIN_THREAD ? '总对话' : '未命名');
    await saveThreadMeta();
    return listThreads();
  },
  async 'POST /api/threads/delete'(body) {
    const id = String((body && body.id) || '');
    if (id === MAIN_THREAD) throw Object.assign(new Error('总对话不能删'), { status: 400 });
    const idx = threadMeta.list.findIndex((t) => t.id === id);
    if (idx < 0) throw Object.assign(new Error('没有这个会话'), { status: 404 });
    if (running && threadMeta.active === id) throw Object.assign(new Error('它正在回话，等这句说完再删'), { status: 409 });
    // 删会话前先把它里面的问答同步进「总对话」，删掉会话也不会丢内容
    try { feedSyncHistory(id === threadMeta.active ? history : await loadThreadHistory(id), { key: 'local' }); } catch (err) { console.warn(`[总对话] 同步失败：${err.message}`); }
    threadMeta.list.splice(idx, 1);
    threadHistories.delete(id);
    threadStores.delete(id);
    let switched = false;
    if (threadMeta.active === id) {
      threadMeta.active = MAIN_THREAD;
      history = await loadThreadHistory(MAIN_THREAD);
      switched = true;
    }
    await saveThreadMeta();
    return { ...listThreads(), ...(switched ? { history } : {}) };
  },
  async 'POST /api/config'(body) {
    // 先拿这套设置试一句，通了才存；不通就什么都不改
    if (body.test === true) {
      const candidate = await candidateConfig(body);
      if (!candidate.baseUrl || !candidate.model) throw Object.assign(new Error('请填写接口地址和模型'), { status: 400 });
      try { await complete({ cfg: candidate, system: '只回复 ok', messages: [{ role: 'user', content: 'ping' }], tools: [] }); }
      catch (err) { throw Object.assign(new Error(`测试没通过，没有保存：${err.message}`), { status: 400 }); }
    }
    const baseUrl = String(body.baseUrl || '').trim();
    const key = String(body.apiKey || '').trim();
    // 换了地址又没填新密钥时清空，避免把旧密钥发给另一家服务
    const apiKey = key || (baseUrl === config.baseUrl ? config.apiKey : '');
    config = { format: ['anthropic', 'deepseek', 'responses'].includes(body.format) ? body.format : 'openai', baseUrl, apiKey, model: String(body.model || '').trim(), deepModel: String(body.deepModel || '').trim().slice(0, 300), vision: config.vision, ...(config.paint ? { paint: config.paint } : {}), ...(config.workbuddy ? { workbuddy: config.workbuddy } : {}) };
    await store(configFile(), config);
    return publicConfig();
  },
  // WorkBuddy（可选）：知远中枢主动调用本机 WorkBuddy 干活。跟画图 / 看图 API 一样：填好 → 真跑一句 → 通了才存
  async 'POST /api/config/workbuddy'(body) {
    const input = body && typeof body === 'object' ? body : {};
    const old = config.workbuddy && typeof config.workbuddy === 'object' ? config.workbuddy : null;
    if (input.clear === true) {
      const { workbuddy: _gone, ...rest } = config; config = rest; await store(configFile(), config);
      return publicConfig();
    }
    const source = ['app', 'main', 'custom'].includes(input.source) ? input.source : 'main';
    const baseUrl = String(input.baseUrl || '').trim().replace(/\/+$/, '').slice(0, 300);
    const key = String(input.apiKey || '').trim().slice(0, 400);
    // 换了地址又没填新 Key 时清空，避免把旧密钥发给另一家服务；同地址留空沿用
    const sameCustom = !!(old && old.source === 'custom' && (old.baseUrl || '') === baseUrl);
    const apiKey = source === 'custom' ? (key || (sameCustom ? old.apiKey || '' : '')) : '';
    const next = workbuddy.normalize({
      source,
      baseUrl: source === 'custom' ? baseUrl : '',
      apiKey,
      model: String(input.model || '').trim().slice(0, 120),
      cliPath: String(input.cliPath || '').trim().slice(0, 400),
      workdir: String(input.workdir || '').trim().slice(0, 400),
      allowTools: input.allowTools === true,
      timeoutMin: input.timeoutMin,
    });
    let eff;
    try { eff = workbuddy.effective(next, config); }
    catch (err) { throw Object.assign(new Error(err.message), { status: 400 }); }
    if (input.test === true) {
      try { await workbuddy.test(eff); }
      catch (err) { throw Object.assign(new Error(`测试没通过，没有保存：${err.message}`), { status: 400 }); }
    }
    config = { ...config, workbuddy: next }; await store(configFile(), config);
    return publicConfig();
  },
  async 'POST /api/config/vision'(body) {
    const baseUrl = String(body.baseUrl || '').trim();
    const key = String(body.apiKey || '').trim();
    const old = config.vision || {};
    const apiKey = key || (baseUrl === old.baseUrl ? old.apiKey : '');
    config = { ...config, vision: { format: ['anthropic', 'responses'].includes(body.format) ? body.format : 'openai', baseUrl, apiKey, model: String(body.model || '').trim() } };
    await store(configFile(), config);
    return publicConfig();
  },
  // 画图 API：地址留空就是不用（它就没有「用 AI 画图」）；test 为 true 时先真画一张小的，通了才存
  async 'POST /api/config/paint'(body) {
    const baseUrl = String(body.baseUrl || '').trim().replace(/\/+$/, '');
    const key = String(body.apiKey || '').trim();
    const model = String(body.model || '').trim().slice(0, 300);
    const size = PAINT_SIZE.test(String(body.size || '')) ? String(body.size) : '';
    const old = config.paint || {};
    if (!baseUrl) {
      const { paint: _gone, ...rest } = config; config = rest; await store(configFile(), config);
      return publicConfig();
    }
    if (!model) throw Object.assign(new Error('请填写画图模型'), { status: 400 });
    const apiKey = body.clearApiKey === true ? '' : key || (baseUrl === old.baseUrl ? old.apiKey : '') || '';
    const next = { format: 'openai', baseUrl, apiKey, model, ...(size ? { size } : {}) };
    if (body.test === true) {
      try { await require('./src/paint').paint(next, '一个红色的圆，白色背景'); }
      catch (err) { throw Object.assign(new Error(`测试没通过，没有保存：${err.message}`), { status: 400 }); }
    }
    config = { ...config, paint: next }; await store(configFile(), config);
    return publicConfig();
  },
  // 搜索 API：Tavily 的 Key。留空并 clear 就是不用；保存前先真搜一次，通了才存
  async 'POST /api/config/search'(body) {
    if (SEARCH_ENV) throw Object.assign(new Error('搜索模型是在服务器环境变量 TAVILY_API_KEY 里设的，要改请改那里'), { status: 403 });
    if (!canEditSearch()) throw Object.assign(new Error('这里不能改搜索模型'), { status: 403 });
    if (body.clear === true) { await saveSearchKeys({ tavily: '' }); return publicConfig(); }
    const key = String(body.tavily || '').trim();
    if (!key) throw Object.assign(new Error('请填写 Tavily 的 API Key'), { status: 400 });
    if (!/^[\x21-\x7e]{8,200}$/.test(key)) throw Object.assign(new Error('API Key 格式不对'), { status: 400 });
    try { await require('./src/web').tavilySearch('天气', { key, max: 1 }); }
    catch (err) { throw Object.assign(new Error(`测试没通过，没有保存：${err.message}`), { status: 400 }); }
    await saveSearchKeys({ tavily: key });
    return publicConfig();
  },
  // 浏览器告诉它用户在哪个时区（Intl 的时区名）。变了才存
  async 'POST /api/zone'(body) {
    const name = String(body.zone || '');
    if (!zone.valid(name)) throw Object.assign(new Error('时区不对'), { status: 400 });
    if (name !== load(FILES.zone, {}).name) {
      zone.setZone(name);
      store(FILES.zone, { name, at: Date.now() });
    }
    return { zone: zone.getZone() };
  },
  // 听写：页面录到的一段话（16kHz 单声道 16 位 PCM，base64）→ 字。
  // 听写服务整台机器共用、一次认一句：一个它同时最多交 HEAR_INFLIGHT 句，多的回 429，免得一个页面把别人都堵住
  async 'POST /api/hear'(body) {
    if (!hear) throw Object.assign(new Error('这台服务器没装听写'), { status: 503 });
    if (hearing >= HEAR_INFLIGHT) throw Object.assign(new Error('听写忙不过来，慢一点说'), { status: 429 });
    hearing++;
    try {
      const { text, lang } = await hear(pcmFromBase64(body.pcm));
      return { text, lang };
    } finally { hearing--; }
  },
  async 'POST /api/image'(body) {
    const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(body.data || ''));
    if (!match) throw Object.assign(new Error('图片格式不对'), { status: 400 });
    const image = vision.save(Buffer.from(match[1], 'base64'), 'jpg', 'user');
    store(FILES.memory, memory);
    return { id: image.id };
  },
  // 上传一个文件（txt/md/pdf/docx）：取出文字存起来，发消息时带上它的 id
  async 'POST /api/file'(body) {
    const name = String(body.name || '').trim();
    const match = /^[A-Za-z0-9+/=]+$/.exec(String(body.data || ''));
    if (!name || !match) throw Object.assign(new Error('文件内容不对'), { status: 400 });
    try {
      const meta = await files.save(Buffer.from(match[0], 'base64'), name);
      // 在「资料」页直接放进资料库的：它知道多了一份资料（没发消息，不算对它说话）
      if (body.library === true) { memory.record('changed', `用户往你的资料库里放了一个文件《${meta.name}》（${meta.id}，${meta.chars} 字），要用时用 library 翻`); commit(); }
      return { id: meta.id, name: meta.name, chars: meta.chars, cut: meta.cut };
    } catch (err) { throw Object.assign(err, { status: err.status || 400 }); }
  },
  async 'POST /api/screenshot'() {
    const image = await vision.screenshot();
    store(FILES.memory, memory);
    return { id: image.id };
  },
  // 获取模型列表：用表单里正在填的那套（没填密钥且地址没变就用已存的密钥）
  async 'POST /api/models'(body) {
    const candidate = body && body.baseUrl ? await candidateConfig(body) : config;
    if (!candidate.baseUrl) throw Object.assign(new Error('请先填写接口地址'), { status: 400 });
    return { models: await listModels(candidate) };
  },
  async 'POST /api/test'() {
    const r = await complete({ cfg: config, system: '只回复 ok', messages: [{ role: 'user', content: 'ping' }], tools: [] });
    return { ok: true, reply: r.text.slice(0, 100) };
  },
  async 'POST /api/chat'(body) {
    const message = String(body.message || '').trim();
    const ids = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES) : [];
    const quote = quoteOf(body.quote);
    const fileIds = Array.isArray(body.files) ? body.files.slice(0, MAX_FILES).map(String) : [];
    if (!message && !ids.length && !fileIds.length) throw Object.assign(new Error('消息不能为空'), { status: 400 });
    let images;
    let sent;
    try {
      images = ids.map((id) => vision.find(String(id)));
      sent = fileIds.map((id) => files.find(id));
    } catch (err) {
      throw Object.assign(err, { status: 400 });
    }
    if ((!config.baseUrl || !config.model)) throw Object.assign(new Error('请先填写 API 设置'), { status: 400 });
    if (running) throw Object.assign(new Error('上一轮还没结束'), { status: 409 });
    running = new AbortController();
    const startedAt = Date.now();
    pendingTurn = {
      message, at: startedAt,
      ...(ids.length ? { images: ids } : {}),
      ...(sent.length ? { files: sent.map((f) => ({ id: f.id, name: f.name })) } : {}),
      ...(quote ? { quote } : {}),
      ...(body.work === true ? { work: true } : {}),
    };
    const drawn = [];
    const madeNow = []; // 这一轮它做出来交给你的文件
    let herQuote = null; // 它回复时引用了哪一句
    let goSleep = false; // 它自己决定去睡：说完这句再睡
    try {
      await wake(); // 来消息就醒
      await stopTidy();
      await stopMuse();
      if (errand) await errand.promise.catch(() => {}); // 它正在做定好的事：做完再听你说
      let reply = '';
        setDoing(body.work === true ? '在工作模式梳理需求、查阅材料' : '在读你的话，思考怎么回你');
        reply = await runTurn({
          memory, cfg: config, message, images, files: sent, vision, history: talk(), signal: running.signal, quote,
          gear: [1, 2, 3, 4].includes(Number(body.gear)) ? Number(body.gear) : 0, // 思考挡位，0 是自动，1 快速，2 正常，3 深思，4 超频
          work: body.work === true, // 工作：交一份完整的文档，不拆成一条条消息
          call: body.call === true && body.work !== true, // 通话：回复会被念出来，说短一点、口语一点
          emit: (e) => {
            if (e.type === 'quote') { herQuote = e.quote; return; }
            if (e.type === 'made') madeNow.push(madeCard(e.file));
            if (!drawn.includes(e.id) && showsInChat(e)) drawn.push(e.id);
            broadcast(e);
          },
          save: commit,
          onSleep: () => { goSleep = true; },
          onTidy: () => { tidyRequested = true; },
        });
      const isWorkReq = body.work === true;
      const work = isWorkReq && !!String(reply || '').trim();
      // 工作交的是一整份文档：原样留着（Markdown 也留着），不拆、不去格式
      const parts = work ? [String(reply).trim()] : splitReply(reply);
      const noReply = !parts.length; // 它选了已读不回
      const workTag = isWorkReq ? { work: true } : {};
      history.push({ role: 'user', content: message, at: startedAt, ...workTag, ...(ids.length ? { images: ids } : {}), ...(sent.length ? { files: sent.map((f) => ({ id: f.id, name: f.name })) } : {}), ...(quote ? { quote } : {}), ...(noReply ? { leftOnRead: true } : {}), ...(body[VIA] ? { via: body[VIA] } : {}) });
      if (drawn.length) history.push({ role: 'assistant', content: '', images: drawn, at: Date.now(), ...workTag });
      if (madeNow.length) history.push({ role: 'assistant', content: '', made: madeNow, at: Date.now(), ...workTag });
      parts.forEach((part, i) => history.push({ role: 'assistant', content: part, at: Date.now(), ...workTag, ...(i === 0 && herQuote ? { quote: herQuote } : {}), ...(work ? { doc: true } : {}) }));
      trimHistory();
      store(FILES.history, history);
      // 这一轮已经进聊天记录：通知所有页面（含中途刷新过的）把问答补上
      pendingTurn = null;
      broadcast({ type: 'chat-done', at: startedAt });
      needsWindDown = true;
      needsTidy = true;
      // 总对话台账：每轮完成的问答都记（工作台员工 emp=<散列> → 员工A/B…；知远中枢界面直接提问或旧页面没带 emp → 本机访客）；
      // q 优先取 ask（工作台智能体真正的问句，不含拼接的上下文），否则取 message
      try {
        feedRecord({ key: body.emp || 'local', q: String(body.ask || message || '').trim() || (ids.length ? '[图片]' : sent.length ? '[文件]' : ''), a: parts.join('\n\n'), at: startedAt, src: body.ask ? 'agent' : 'chat' });
      } catch (err) { console.warn(`[总对话] 记录失败：${err.message}`); }
      // 再把当前会话里漏记的问答按时间补齐（比如页面没带 emp、从别的会话切回来）
      try { feedSyncHistory(history, { key: 'local' }); } catch (err) { console.warn(`[总对话] 同步失败：${err.message}`); }
      return { reply: parts.join('\n\n'), parts, ...(work ? { doc: true } : {}), ...(noReply ? { noReply: true } : {}), ...(herQuote && parts.length ? { quote: herQuote } : {}) };
    } catch (err) {
      pendingTurn = null;
      const aborted = err && (err.name === 'AbortError' || err.aborted === true || err.message === '已停止' || /abort/i.test(String(err.message || '')));
      broadcast({ type: 'chat-error', at: startedAt, ...(aborted ? {} : { message: String((err && err.message) || err || '') }) });
      throw err;
    } finally {
      running = null;
      setDoing('');
      if (goSleep) stopMuse().then(() => startSleep());
      if (tidyRequested) {
        tidyRequested = false;
        if (memory.inner.tireless) setImmediate(() => startTidy({ manual: true }));
        else setImmediate(() => startSleep());
      }
    }
  },
  // 撤回上一条：聊天里换成“你撤回了一条消息”，原话回到输入框给你改。
  // 它看到过的就是看到过：经历里记着“用户撤回了一条消息”和那句话；它还在想的话，这一轮就停下
  async 'POST /api/unsend'(body) {
    let interrupted = false;
    if (running) {
      interrupted = true;
      running.abort();
      await new Promise((resolve) => { const t = setInterval(() => { if (!running) { clearInterval(t); resolve(); } }, 50); });
    }
    let message = '';
    let images = [];
    let sentFiles = [];
    let quote = null;
    if (interrupted) {
      // 正在回的那条还没进聊天记录，原话在页面那边
      message = String(body.message || '').trim();
      images = Array.isArray(body.images) ? body.images.slice(0, MAX_IMAGES).map(String) : [];
      quote = quoteOf(body.quote);
      sentFiles = (Array.isArray(body.files) ? body.files.slice(0, MAX_FILES) : []).flatMap((id) => { try { const f = files.find(String(id)); return [{ id: f.id, name: f.name }]; } catch { return []; } });
    } else {
      const i = history.findLastIndex((m) => m.role === 'user');
      // 只能撤回最近那一条；撤回过之后，更早的就不能再撤了
      if (i < 0 || i < history.findLastIndex((m) => m.role === 'notice')) throw Object.assign(new Error('没有可以撤回的消息'), { status: 400 });
      ({ content: message = '', images = [], files: sentFiles = [], quote = null } = history[i]);
    }
    const at = Date.now();
    if (!interrupted) history.splice(history.findLastIndex((m) => m.role === 'user'), 1);
    history.push({ role: 'notice', content: '你撤回了一条消息', at });
    trimHistory();
    store(FILES.history, history);
    memory.record('unsent', `「${message.slice(0, 200)}」${images.length ? `（带 ${images.length} 张图片）` : ''}${sentFiles.length ? `（带文件${sentFiles.map((f) => `《${f.name}》`).join('')}）` : ''}${interrupted ? '，那时你还没回' : ''}`);
    commit();
    return { message, images, files: sentFiles, quote, interrupted };
  },
  async 'POST /api/stop'() {
    if (running) running.abort();
    return { ok: true };
  },
  // 自检用（测试在调，页面上不用）：不经过 AI，直接把文本种进规则。每行一条。
  async 'POST /api/plant'(body) {
    const parts = String(body.text || '').split(/\n+/).map((s) => s.trim()).filter(Boolean);
    if (!parts.length) throw Object.assign(new Error('内容不能为空'), { status: 400 });
    await wake();
    await stopMuse();
    for (const part of parts) memory.plant(part, body.keywords, { origin: 'user' });
    memory.endTurn();
    commit();
    return { planted: parts.length };
  },
  // 导入聊天记录：并进聊天栏；新的那些对话它当作经历过的记下来（按当时的时间，旧的照样褪色）
  async 'POST /api/history/import'(body) {
    const list = Array.isArray(body.messages) ? body.messages : Array.isArray(body) ? body : null;
    if (!list) throw Object.assign(new Error('不是聊天记录文件'), { status: 400 });
    if (running) throw Object.assign(new Error('它正在回话，等这句说完再导入'), { status: 409 });
    const clean = [];
    for (const m of list) {
      if (!m || !['user', 'assistant', 'notice'].includes(m.role)) continue;
      // 时间可以是毫秒时间戳，也可以是“2026-11-01 20:30”这样的日期时间（按服务器所在时区）
      const at = typeof m.at === 'string' && !/^\d+$/.test(m.at.trim()) ? Date.parse(m.at.trim().replace(' ', 'T')) : Number(m.at);
      const content = stripToolMarkup(String(m.content || '').slice(0, 20000));
      if (!Number.isFinite(at) || at <= 0 || at > Date.now() + 60000) continue;
      const images = Array.isArray(m.images) ? m.images.map(String).filter((id) => { try { vision.find(id); return true; } catch { return false; } }) : [];
      const sentFiles = Array.isArray(m.files) ? m.files.flatMap((f) => { try { const x = files.find(String(f && f.id)); return [{ id: x.id, name: x.name }]; } catch { return []; } }) : [];
      if (!content && !images.length && !sentFiles.length) continue;
      const entry = { role: m.role, content, at, ...(images.length ? { images } : {}), ...(sentFiles.length ? { files: sentFiles } : {}) };
      for (const k of ['proactive', 'leftOnRead', 'doc', 'work']) if (m[k]) entry[k] = true;
      const q = quoteOf(m.quote);
      if (q) entry.quote = q;
      clean.push(entry);
    }
    const seen = new Set(allHistory().map((m) => `${m.role}|${m.at}|${m.content}`)); // 已经有的（包括归档里的）跳过
    const fresh = clean.filter((m) => !seen.has(`${m.role}|${m.at}|${m.content}`)).sort((a, b) => a.at - b.at);
    const skipped = list.length - clean.length;
    if (!fresh.length) return { added: 0, remembered: 0, skipped };
    await wake();
    await stopMuse();
    // 一来一回记成一段经历，和平时聊天时记的一样
    let remembered = 0;
    let asked = [];
    const remember = (said) => {
      const q = asked.join(' ').trim(); const a = said.join(' ').trim();
      if (!q || !a) return;
      const cut = (x, n) => (x.length > n ? `${x.slice(0, n)}…` : x);
      memory.plant(`用户：${cut(q, 150)} ／ 我：${cut(a, 250)}`, [], { origin: 'talk', at: asked.at, past: true, emotion: null });
      remembered++;
    };
    let said = [];
    for (const m of fresh) {
      if (m.role === 'user') {
        if (said.length) { remember(said); asked = []; said = []; }
        if (!asked.length) asked.at = m.at;
        if (m.content) asked.push(m.content);
      } else if (m.role === 'assistant' && asked.length && m.content) said.push(m.content);
    }
    if (said.length) remember(said);
    memory.inferOrigins([...history, ...fresh].filter((m) => m.role === 'user').map((m) => m.content));
    memory.endTurn();
    history = [...history, ...fresh].sort((a, b) => a.at - b.at);
    trimHistory();
    store(FILES.history, history);
    commit();
    indexMeaning();
    return { added: fresh.length, remembered, skipped };
  },
  // 导入记忆备份：整份换掉它现在的记忆；换之前把现在的存一份
  async 'POST /api/import'(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body) || typeof body.sources !== 'object' || !Array.isArray(body.tunnels)) {
      throw Object.assign(new Error('不是记忆备份文件（应该是“导出记忆”下载的那个）'), { status: 400 });
    }
    if (running) throw Object.assign(new Error('它正在回话，等这句说完再导入'), { status: 409 });
    await wake();
    await stopTidy();
    await stopMuse();
    let next;
    try { next = new Memory(body, { stream }); } catch (err) { throw Object.assign(new Error(`备份文件读不了：${err.message}`), { status: 400 }); }
    memory = next;
    applyBody();
    checkPresence();
    commit();
    indexMeaning();
    return { ok: true, sources: Object.keys(memory.sources).length, backup: 'mem.prev' };
  },
  async 'POST /api/reset'() {
    if (running) throw Object.assign(new Error('AI 正在运行'), { status: 409 });
    await wake();
    await stopTidy();
    await stopMuse();
    needsWindDown = false;
    stream.reset();
    await store(FILES.streamReset, { at: Date.now() });
    vision.clear();
    memory = new Memory({}, { stream });
    applyBody();
    checkPresence();
    history = [];
    archivedHistory = [];
    threadMeta = { next: 2, active: MAIN_THREAD, list: [{ id: MAIN_THREAD, name: '总对话', createdAt: Date.now() }] };
    threadHistories.clear();
    threadHistories.set(MAIN_THREAD, history);
    await saveThreadMeta();
    await store(FILES.archiveReset, { at: Date.now() });
    store(FILES.history, history);
    commit();
    return { ok: true };
  },
};

let starmapCache = null; // 记忆星图编译结果：15 秒或记忆结构变化时重建
let profileCache = null; // 记忆画像：20 秒或结构/向量索引变化时重建
function memoryStamp() {
  const es = embedder && typeof embedder.status === 'function' ? embedder.status() : {};
  return [memory.tick, Object.keys(memory.sources || {}).length,
    (memory.cache || []).length, (memory.notebook || []).length, (memory.desk || []).length,
    (memory.tunnels || []).length, (memory.images || []).length,
    es.ready ? 1 : 0, Number(es.vectors) || 0].join('|');
}
async function memoryProfile(force = false) {
  const stamp = memoryStamp();
  if (!force && profileCache && profileCache.stamp === stamp && Date.now() - profileCache.at < 20000) return profileCache.payload;
  const payload = await buildProfile(memory, { embedder, model: MEANING && MEANING.model });
  profileCache = { stamp, payload, at: Date.now() };
  return payload;
}

// 中转站：把知远中枢变成 OpenAI 兼容的模型网关（/v1/* 对外，用子 Key 鉴权；/api/relay/* 管理）
const relay = createRelay({ dataDir: DATA, getMainConfig: () => config });
if (process.env.ALTARE === '1') console.log(`[中转站] 远程管理令牌：${relay.adminToken()}（请求头 x-relay-admin）`);
// 主动消息推送：把「主动说的话」和「回神 / 浮现 / 过程」推向微信、Webhook、手机
pushBox = createPush({ dataDir: DATA, adminAllowed: (req) => relay.adminAllowed(req) });

const server = http.createServer(async (req, res) => {
  res.setHeader('cache-control', 'no-store');
  // 中转站对外接口走自己的 Bearer 鉴权与 CORS，不要求同源（任何客户端都能接）
  if (req.url && (req.url === '/v1' || req.url.startsWith('/v1/') || req.url.startsWith('/v1?'))) return relay.handle(req, res);
  if (!allowed(req)) return send(res, 403, { error: '只接受本机页面的请求' });
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
    if (url.pathname === '/api/events') {
      if (req.method !== 'GET') return send(res, 405, { error: '只支持 GET' });
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store, no-transform', 'x-accel-buffering': 'no' });
      res.write(': connected\n\n');
      clients.add(res);
      checkPresence();
      res.on('close', () => {
        clients.delete(res);
        checkPresence();
      });
      return undefined;
    }
    const audio = url.pathname.match(/^\/api\/audio\/([0-9a-f]{16}\.(?:wav|mp3))$/);
    if (audio && req.method === 'GET') {
      const p = voicepack.audioFile(audio[1]);
      if (!p) return send(res, 404, { error: '没有这段声音' });
      res.writeHead(200, { 'content-type': p.endsWith('.mp3') ? 'audio/mpeg' : 'audio/wav', 'x-content-type-options': 'nosniff' });
      return res.end(fs.readFileSync(p));
    }
    // 在线查看它交的文件：docx / xlsx / pptx 转成 HTML 片段，md / txt / csv / json 返回文字，pdf / svg 给内联地址
    const preview = url.pathname.match(/^\/api\/made\/(out-\d+)\/preview$/);
    if (preview && req.method === 'GET') {
      let found;
      try { found = made.fileOf(preview[1]); } catch { return send(res, 404, { error: '没有这个文件' }); }
      if (!fs.existsSync(found.path)) return send(res, 404, { error: '这个文件已经不在了' });
      try {
        return send(res, 200, viewer.previewMade(found.path, { id: found.meta.id, name: found.name, ext: found.meta.ext, kind: found.meta.kind, size: found.meta.size, at: found.meta.at, about: found.meta.about }));
      } catch (err) {
        return send(res, 422, { error: err.message || '这个文件暂时看不了' });
      }
    }
    const output = url.pathname.match(/^\/api\/made\/(out-\d+)$/);
    if (output && req.method === 'GET') {
      let found;
      try { found = made.fileOf(output[1]); } catch { return send(res, 404, { error: '没有这个文件' }); }
      if (!fs.existsSync(found.path)) return send(res, 404, { error: '这个文件已经不在了' });
      const ascii = found.name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
      // inline=1：PDF / SVG 在页面里直接显示；其它格式仍按下载处理
      const inline = (url.searchParams.get('inline') === '1' || url.searchParams.get('view') === '1') && (found.meta.ext === 'pdf' || found.meta.ext === 'svg');
      res.writeHead(200, {
        'content-type': found.mime, 'x-content-type-options': 'nosniff',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(found.name)}`,
        ...(inline
          ? { 'content-security-policy': found.meta.ext === 'svg' ? "default-src 'none'; style-src 'unsafe-inline'; sandbox" : "default-src 'none'; style-src 'unsafe-inline'" }
          : { 'content-security-policy': "default-src 'none'; sandbox" }),
      });
      return res.end(fs.readFileSync(found.path));
    }
    const picture = url.pathname.match(IMAGE_ROUTE);
    if (picture && req.method === 'GET') {
      try {
        const found = vision.fileOf(picture[1]);
        // 就算有人直接打开这张图，里面也什么都执行不了
        res.writeHead(200, { 'content-type': found.mime, 'x-content-type-options': 'nosniff', 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" });
        return res.end(fs.readFileSync(found.path));
      } catch {
        return send(res, 404, { error: '没有这张图' });
      }
    }
    // 记忆星图：把当前记忆编译成 starmap.json v1 契约；.js 版本供前端脚本标签直读（不受 CORS 影响）
    if (req.method === 'GET' && (url.pathname === '/api/starmap' || url.pathname === '/api/starmap.js')) {
      const force = url.searchParams.get('force') === '1';
      const stamp = [memory.tick, Object.keys(memory.sources || {}).length,
        (memory.cache || []).length, (memory.notebook || []).length, (memory.desk || []).length,
        (memory.tunnels || []).length, (memory.images || []).length].join('|');
      const fresh = starmapCache && starmapCache.stamp === stamp && Date.now() - starmapCache.at < 15000;
      const cached = starmapCache && starmapCache.payload;
      let payload = cached;
      if (force || !fresh || !payload) {
        // 用上一版坐标作温启动种子：同一条记忆（key 不变）重建后留在原位。
        const prevMap = {};
        if (cached && Array.isArray(cached.nodes)) {
          for (const n of cached.nodes) if (n && n.key && Array.isArray(n.p)) prevMap[n.key] = n.p;
        }
        let retrieval = null;
        try { retrieval = (await memoryProfile(false)).retrieval; } catch { retrieval = null; }
        payload = compileStarmap(memory, { prevMap, retrieval });
        starmapCache = { stamp, payload, at: Date.now() };
      }
      if (url.pathname === '/api/starmap.js') {
        res.writeHead(200, { 'content-type': 'text/javascript; charset=utf-8', 'cache-control': 'no-store' });
        return res.end(`window.__STARMAP_DATA__=${JSON.stringify(payload)};`);
      }
      return send(res, 200, payload);
    }
    // 导出：下载完整记忆 JSON
    if (req.method === 'GET' && url.pathname === '/api/export') {
      const stamp = zone.dayOf(Date.now());
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="memory-${stamp}.json"` });
      return res.end(structuredJSON(memory));
    }
    if (req.method === 'GET' && url.pathname === '/api/history/export') {
      const stamp = zone.dayOf(Date.now());
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'content-disposition': `attachment; filename="chat-${stamp}.json"` });
      return res.end(JSON.stringify({ kind: '知远中枢-聊天记录', version: 1, exportedAt: Date.now(), messages: allHistory() }, null, 1));
    }
    // 资料库：在线查看存下来的文字（资料库只存文字，不存原文件）
    const libText = url.pathname.match(/^\/api\/library\/(file-\d+)\/text$/);
    if (libText && req.method === 'GET') {
      try {
        const meta = files.find(libText[1]);
        const text = await files.text(meta.id);
        return send(res, 200, { id: meta.id, name: meta.name, kind: meta.kind, chars: meta.chars, total: meta.total, cut: !!meta.cut, text });
      } catch {
        return send(res, 404, { error: '资料库里没有这个文件' });
      }
    }
    const detail = url.pathname.match(/^\/api\/source\/([\w-]+)$/);
    if (detail && req.method === 'GET') {
      const source = memory.sourceDetail(detail[1]);
      return source ? send(res, 200, source) : send(res, 404, { error: '不存在' });
    }
    if (url.pathname.startsWith('/api/relay/')) return relay.handleAdmin(req, res, url);
    if (url.pathname.startsWith('/api/push/')) return pushBox.handleAdmin(req, res, url);
    const route = routes[`${req.method} ${url.pathname}`];
    if (route) return send(res, 200, await route(req.method === 'POST' ? await readJson(req, BODY_MAX) : {}, req));
    if (url.pathname.startsWith('/api/')) return send(res, 404, { error: '没有这个接口' });

    const asset = ASSETS().resolve(url.pathname === '/' ? '/index.html' : url.pathname);
    if (!asset) return send(res, 404, { error: '这个静态资源版本已失效' });
    await sendStatic(req, res, PUBLIC, asset);
  } catch (err) {
    if (res.destroyed) return;
    if (!err.status || err.status >= 500) selfcode.noteError(url?.pathname || '/', err.message);
    send(res, err.status || 500, { error: err.message });
  }
  return undefined;
});

function listen(port, attemptsLeft) {
  server.once('error', (err) => {
    if (err.code === 'EADDRINUSE' && attemptsLeft > 0) listen(port + 1, attemptsLeft - 1);
    else throw err;
  });
  server.listen(port, '127.0.0.1', () => {
    const address = `http://localhost:${server.address().port}`;
    console.log(`记忆框架已启动：${address}`);
    if (process.argv.includes('--open')) exec(`start "" "${address}"`);
  });
}
if (process.env.MIND_SOCKET) server.listen(process.env.MIND_SOCKET, () => console.log('MIND_SOCKET_READY'));
else listen(Number(process.env.PORT) || 7788, 10);
// 多会话：会话中心没了（被关掉、崩了），它也存好就走，不留在后台没人管
if (HUB_TOKEN) {
  const hub = process.ppid;
  setInterval(() => {
    try { process.kill(hub, 0); } catch { process.emit('SIGTERM'); }
  }, 5000).unref();
}
// 退出前先把记忆存好，并核对库里的 head 是完整的（缺块就再存一遍）；关机时不清理旧块，省时间
const SAVE_ON_EXIT_MS = 90e3;
let exiting = false;
async function exitSaved(code = 0) {
  if (exiting) return;
  exiting = true;
  const hard = setTimeout(() => { console.error('[关机] 90 秒还没存完，强行退出'); process.exit(1); }, SAVE_ON_EXIT_MS);
  hard.unref();
  await stopMuse().catch(() => {});
  memoryStore.closing = true;
  const curHistStore = activeHistoryStore();
  curHistStore.closing = true;
  for (let attempt = 1; ; attempt++) {
    await Promise.allSettled([memoryStore.save(memory), curHistStore.save(history), batchLog.flush()]);
    await Promise.all([memoryStore.idle(30e3), curHistStore.idle(30e3)]);
    const missing = await Promise.all([memoryStore.verify(), curHistStore.verify()]).then((r) => r.flat(), (err) => [err.message]);
    if (!missing.length) break;
    console.error(`[关机] !!! 第 ${attempt} 次存完核对，head 不完整：${missing.map((id) => String(id).slice(0, 14)).join('、')}${attempt < 3 ? '，再存一遍' : '，放弃'}`);
    if (attempt >= 3) break;
  }
  process.exit(code);
}
// 被要求退出时（关掉启动窗口、按 Ctrl+C、关机）先把记忆存好
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.once(sig, () => exitSaved(0)); // SIGHUP：Windows 上直接关掉命令行窗口
}

boot().catch((error) => { console.error(`启动失败：${error.message}`); process.exit(1); });
