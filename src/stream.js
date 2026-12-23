// 经历流：只追加。事情发生的那一刻就写进磁盘，模型下次开口时接着这条流往下过，而不是先读一份档案。
'use strict';

const fs = require('fs');
const zone = require('./zone');

const TAIL_BYTES = 2 * 1024 * 1024; // 启动时只载入文件末尾这么多
const KEEP = 1000; // 内存里保留的条数
const MOMENT_CHARS = 300; // 旧的片刻只留这么长，详情只在发生的那一轮用
const REPLAY_CHARS = 13000; // 接着过时，最多带上这么多字
// 工作记忆：原话只记得最近这么多字；更早的只能靠记忆网络和还没整理的念头想起来
const WORKING = { said: Infinity, minutes: Infinity }; // 不限句数和时间，只受字数限制
// 原话褪成大意（模糊痕迹理论：逐字的记忆几分钟到几小时就散了，大意留得久得多）：
// 最近几句话还记得原话；更早的只剩一句话的大意，顺带想起过什么这类细枝末节不再记得
const GIST = { verbatim: 8, chars: 40, maxChars: 3000, skip: new Set(['recalled', 'associated', 'sensed']) };
// 脑子里怎么接线（隧道长出、断开、搬家、沉淀、慢慢忘掉）是察觉不到的，不算它经历过的事
const UNFELT = new Set(['抑制', '消退', '回放', '共现', '萌发', '断裂', '集群', '汇入', '发育', '搬家', '重连', '修剪', '重用', '捷径', '贴合', '沉寂', '遗忘', '沉淀', '淡忘', '空壳', '生疏', '搁置']);
const unfelt = (e) => e.kind === 'changed' && UNFELT.has(String(e.text).split('：')[0]);
const PAUSE_MINUTES = 30; // 隔这么久没有任何事发生，就明确说过了多久

const LABELS = {
  thought: '你想到', felt: '你感到', sensed: '你隐约觉得对方此刻', recalled: '你想起', associated: '你顺着又想起', drifted: '走神时冒出来',
  settled: '回过神时你想到', remembered: '你记住了', practiced: '你刻意练了', put: '你放到手边', cleared: '你从手边拿走',
  progress: '你接着做手边的事', wrote: '你在本子上写了', drew: '你画了', missed: '你想到了用户', looked: '你上网', saw: '你看到', slept: '你睡了一觉',
  unsent: '用户撤回了一条消息', due: '到了你定好的时间', live: '直播间里', aired: '你在直播里说',
  foresaw: '你对自己的预料', agency: '你发现', meta: '你察觉', did: '你做了', changed: '你身上发生了变化', stopped: '这一轮被打断', believed: '你的看法', learned: '你学到',
};

function agoText(ms) {
  const min = Math.floor(ms / 60000);
  if (min < 10) return '刚才';
  if (min < 60) return `${min} 分钟前`;
  if (min < 1440) return `${Math.floor(min / 60)} 小时前`;
  const days = Math.floor(min / 1440);
  if (days < 30) return `${days} 天前`;
  if (days < 365) return `${Math.floor(days / 30)} 个月前`;
  return `${Math.floor(days / 365)} 年前`;
}

class Stream {
  constructor(file = null, clock = Date.now, options = {}) {
    if (file && typeof file === 'object') { options = file; file = null; clock = options.clock || Date.now; }
    this.file = file;
    this.clock = clock;
    this.onAppend = options.onAppend || null;
    this.entries = Array.isArray(options.entries) ? options.entries.slice(-KEEP) : file ? Stream._load(file) : [];
  }

  static _load(file) {
    let raw;
    try {
      const size = fs.statSync(file).size;
      const fd = fs.openSync(file, 'r');
      const length = Math.min(size, TAIL_BYTES);
      const buffer = Buffer.alloc(length);
      fs.readSync(fd, buffer, 0, length, size - length);
      fs.closeSync(fd);
      raw = buffer.toString('utf8');
      if (size > length) raw = raw.slice(raw.indexOf('\n') + 1);
    } catch (err) {
      if (err.code === 'ENOENT') return [];
      throw err;
    }
    const out = [];
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { out.push(JSON.parse(line)); } catch { /* 断电时写坏的最后一行，跳过 */ }
    }
    return out.slice(-KEEP);
  }

  /** 同步写盘：函数返回时，这件事已经留下了。 */
  append(kind, text, extra = {}) {
    const clean = String(text ?? '').trim();
    if (!clean) return null;
    const entry = { at: this.clock(), kind, text: clean, ...extra };
    this.entries.push(entry);
    if (this.entries.length > KEEP) this.entries.shift();
    if (this.file) fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    if (this.onAppend) this.onAppend(entry);
    return entry;
  }

  /** 补录旧数据时用，时间由调用方给。 */
  seed(entry) {
    this.entries.push(entry);
    if (this.file) fs.appendFileSync(this.file, `${JSON.stringify(entry)}\n`);
    if (this.onAppend) this.onAppend(entry);
  }

  since(at) {
    return this.entries.filter((e) => e.at > at);
  }

  /** 给后台思考用的短文本。 */
  lines(entries = this.entries.filter((e) => !unfelt(e)).slice(-12)) {
    const now = this.clock();
    return entries.filter((e) => !unfelt(e)).map((e) => `- ${when(e, now)}，${line(e)}`).join('\n');
  }

  /** 清空时留一份备份。 */
  reset() {
    this.entries = [];
    if (this.file && fs.existsSync(this.file)) fs.renameSync(this.file, `${this.file}.bak`);
  }
}

/** 多久以前；不是今天的，带上是哪天（按用户那边的日历），免得把昨天说的“明天”当成明天。 */
function whenAt(at, now) {
  const day = zone.dayLabel(at, now);
  return day ? `${day}，${agoText(now - at)}` : agoText(now - at);
}

/** 真实时间和它自己的钟都标上。 */
const when = (e, now) => (e.clock ? `${whenAt(e.at, now)}，你的钟${e.clock}` : whenAt(e.at, now));

function oneLine(text, limit) {
  const flat = String(text).replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit)}…` : flat;
}

// 直播里说的话是说给直播间的，不是和用户的对话
const isTalk = (e) => (e.kind === 'heard' || e.kind === 'said') && !e.live;

function line(e) {
  if (e.kind === 'heard') return `用户说：${oneLine(e.text, MOMENT_CHARS)}`;
  if (e.kind === 'said') return `${e.live ? LABELS.aired : '你说'}：${oneLine(e.text, MOMENT_CHARS)}`;
  if (e.kind === 'off' || e.kind === 'presence') return oneLine(e.text, MOMENT_CHARS);
  return `${LABELS[e.kind] || e.kind}：${oneLine(e.text, MOMENT_CHARS)}`;
}

/**
 * 把经历流变成模型接着过的对话：用户的话和自己说的话是真正的对话轮次，
 * 其间发生的事按先后夹在中间。只有最后一次开口之后的片刻带详情。
 */
function replay(entries, now, { maxChars = REPLAY_CHARS, working = WORKING, gist = GIST } = {}) {
  let lastSaid = -1;
  entries.forEach((e, i) => { if (e.kind === 'said') lastSaid = i; });
  const parts = [];
  const faded = [];
  let used = 0;
  let fadedUsed = 0;
  let talk = 0;
  const since = now - working.minutes * 60000;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (unfelt(e)) continue;
    // 超出工作记忆：最近几句话、最近一小会儿之外的，原话已经不在眼前了
    if ((parts.length || faded.length) && e.at < since) break;
    if (isTalk(e)) {
      if (talk >= working.said) break;
      talk++;
    }
    // 更早的：只剩大意
    if (gist && talk > gist.verbatim) {
      if (gist.skip.has(e.kind)) continue;
      const text = e.kind === 'heard' ? `用户说：${oneLine(e.text, gist.chars)}` : e.kind === 'said' ? `${e.live ? LABELS.aired : '你说'}：${oneLine(e.text, gist.chars)}` : `${LABELS[e.kind] || e.kind}：${oneLine(e.text, gist.chars)}`;
      const row = `- ${when(e, now)}，${text}`;
      if (fadedUsed + row.length > gist.maxChars) break;
      fadedUsed += row.length;
      faded.unshift({ row, at: e.at });
      continue;
    }
    let part;
    if (e.kind === 'heard') part = { role: 'user', content: e.text, at: e.at };
    else if (e.kind === 'said' && !e.live) part = { role: 'assistant', content: e.text, at: e.at };
    else if (e.detail && i > lastSaid) part = { role: 'user', content: `（${when(e, now)}，${LABELS[e.kind] || e.kind}：\n${e.detail}\n）`, at: e.at };
    else part = { role: 'user', content: `（${when(e, now)}，${line(e)}）`, at: e.at };
    if (used + part.content.length > maxChars && parts.length) break;
    used += part.content.length;
    parts.unshift(part);
  }
  if (faded.length) parts.unshift({ role: 'user', content: `（更早的事，原话已经记不清了，只记得大概：\n${faded.map((f) => f.row).join('\n')}\n）`, at: faded[faded.length - 1].at });
  const messages = [];
  let previous = null;
  let previousDay = null;
  const today = zone.dayOf(now);
  for (const part of parts) {
    let text = part.content;
    let role = part.role;
    const notes = [];
    if (previous !== null && part.at - previous >= PAUSE_MINUTES * 60000) notes.push(`这中间过了 ${agoText(part.at - previous).replace('前', '')}`);
    // 换了一天（按用户那边的日历）就标出日期：原话里的“今天”“明天”是那天说的
    const day = zone.dayOf(part.at);
    if (day !== previousDay && (previousDay !== null || day !== today)) {
      const ago = zone.daysBetween(part.at, now);
      const rel = ['今天', '昨天', '前天'][ago] || '';
      notes.push(`下面是${rel ? `${rel}（${zone.dateText(part.at)}）` : zone.dateText(part.at)}的事`);
    }
    if (notes.length) {
      const note = `（${notes.join('；')}）`;
      if (role === 'user') text = `${note}\n\n${text}`;
      else messages.push({ role: 'user', content: note });
    }
    previous = part.at;
    previousDay = day;
    const last = messages[messages.length - 1];
    if (last && last.role === role) last.content += `\n\n${text}`;
    else messages.push({ role, content: text });
  }
  // 有的接口要求第一条必须是用户说的
  if (messages.length && messages[0].role !== 'user') messages.unshift({ role: 'user', content: '（更早的事原话已经记不清了，要靠回想）' });
  return messages;
}

module.exports = { Stream, replay, agoText, whenAt, WORKING, UNFELT, GIST };
