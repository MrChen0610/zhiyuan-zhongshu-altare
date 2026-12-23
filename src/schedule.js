// 定时：它答应用户“明早八点提醒你”“每天帮你看看新闻”，就定一件事，到点了服务器叫它起来去做，做完主动告诉用户。
// 时间都按用户那边的钟（zone.js），不按服务器的。
'use strict';

const zone = require('./zone');

const MAX_ITEMS = 30;
const MIN = 60000;
const HOUR = 60 * MIN;
const DAY = 86400000;
const REPEATS = { none: '一次', daily: '每天', weekdays: '工作日每天', weekly: '每周', monthly: '每月' };
const WEEKDAY = '日一二三四五六';

/** 用户那边的“某年某月某日 几点几分”是哪一刻（毫秒） */
function fromWall(y, mo, d, h, mi) {
  const target = Date.UTC(y, mo - 1, d, h, mi);
  let guess = target;
  for (let k = 0; k < 3; k++) {
    const p = zone.parts(guess);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    guess += target - shown;
  }
  return guess;
}

// 中文数字（时间里的“三点”“十一点”“二十五分”）
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
function cnNumber(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return NaN;
  if (/^\d+$/.test(s)) return Number(s);
  const ten = s.indexOf('十');
  if (ten >= 0) {
    const before = s.slice(0, ten);
    const after = s.slice(ten + 1);
    const tens = before ? CN_DIGIT[before] : 1;
    const ones = after ? CN_DIGIT[after] : 0;
    if (tens == null || ones == null) return NaN;
    return tens * 10 + ones;
  }
  return s.length === 1 && CN_DIGIT[s] != null ? CN_DIGIT[s] : NaN;
}

// 时段：同一个“8点”，早上、下午、晚上说的是不同时刻
function periodOf(text) {
  if (/凌晨|深夜|半夜/.test(text)) return 'early';
  if (/清晨|早晨|早上|上午|早/.test(text)) return 'am';
  if (/中午|午间|晌午/.test(text)) return 'noon';
  if (/下午|午后/.test(text)) return 'pm';
  if (/傍晚/.test(text)) return 'evening';
  if (/晚上|夜晚|夜间|夜里|晚/.test(text)) return 'night';
  return '';
}
const REL_DAY = { 今天: 0, 今晚: 0, 今夜: 0, 今早: 0, 今晨: 0, 明天: 1, 明晚: 1, 明夜: 1, 明早: 1, 明晨: 1, 后天: 2, 大后天: 3 };
const REL_PERIOD = { 今晚: 'night', 今夜: 'night', 明晚: 'night', 明夜: 'night', 今早: 'am', 今晨: 'am', 明早: 'am', 明晨: 'am' };
const WEEKDAY_NUM = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

/**
 * 读懂“什么时候”：2026-12-01 08:30、12-01 8:30、明天 8:00、后天 20:00、08:30（今天还没到就今天，过了就明天），
 * 也认“今晚八点”“明天下午三点”“下周三 9:00”“周六上午十点”“25分钟后”；带 minutes 就按分钟数。
 * 返回毫秒。
 */
function parseWhen({ when, minutes }, now = Date.now()) {
  if (minutes !== undefined && minutes !== null && minutes !== '') {
    const m = Number(minutes);
    if (!Number.isFinite(m) || m < 1 || m > 60 * 24 * 366) throw new Error('minutes 要在 1 到一年之间');
    return now + Math.round(m) * MIN;
  }
  const s = String(when || '').trim().replace(/[：]/g, ':').replace(/\s+/g, ' ');
  if (!s) throw new Error('要写什么时候（when，比如 2026-12-01 08:30、明天 8:00、今晚八点、20:30），或者过多少分钟（minutes）');
  // 先看“过多久”：半小时后、25 分钟后、2 小时后、3 天后（when 里直接写也认）
  const dur = s.match(/^(\d+|[零〇一二两三四五六七八九十]{1,3})\s*(分钟|分|小时|钟头|天)\s*(?:后|以后|之后)$/);
  if (dur) {
    const n = cnNumber(dur[1]);
    if (!Number.isFinite(n) || n < 1) throw new Error(`过多久要写正整数：${s}`);
    const unit = dur[2];
    const span = unit === '天' ? DAY : /小时|钟头/.test(unit) ? HOUR : MIN;
    if (n * span > 366 * DAY) throw new Error('最多只能定到一年以后');
    return now + Math.round(n) * span;
  }
  if (/^半\s*(?:个)?\s*小时\s*(?:后|以后|之后)$/.test(s)) return now + 30 * MIN;
  if (/^半\s*小时\s*(?:后|以后|之后)$/.test(s)) return now + 30 * MIN;

  const today = zone.parts(now);
  let y = today.year;
  let mo = today.month;
  let d = today.day;
  let explicitDay = false;
  let weekdayRecurring = false; // 只说“周六”：今天过了这个点就顺到下周六
  let rest = s;

  const full = rest.match(/^(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})日?\s*/);
  const short = !full && rest.match(/^(\d{1,2})[-/.月](\d{1,2})日?\s*/);
  const weekday = !full && !short && rest.match(/^(这|本|下)?\s*个?\s*(?:周末|(?:周|星期|礼拜)\s*([一二三四五六日天]))\s*/);
  const rel = !full && !short && !weekday && rest.match(/^(大后天|今晚|明晚|今夜|明夜|今早|明早|今晨|明晨|今天|明天|后天)\s*/);
  if (full) {
    [y, mo, d] = [Number(full[1]), Number(full[2]), Number(full[3])];
    rest = rest.slice(full[0].length);
    explicitDay = true;
  } else if (short) {
    [mo, d] = [Number(short[1]), Number(short[2])];
    rest = rest.slice(short[0].length);
    explicitDay = true;
  } else if (weekday) {
    const prefix = weekday[1] || '';
    const target = weekday[2] ? WEEKDAY_NUM[weekday[2]] : 6; // 周末默认周六
    const cur = today.weekday; // 0 = 周日
    const curMon = cur === 0 ? 6 : cur - 1; // 周一 = 0 … 周日 = 6
    const targetMon = target === 0 ? 6 : target - 1;
    let offset;
    if (prefix === '下') offset = 7 - curMon + targetMon;
    else if (prefix === '这' || prefix === '本') offset = targetMon - curMon;
    else { offset = (targetMon - curMon + 7) % 7; weekdayRecurring = true; }
    const p = zone.parts(fromWall(y, mo, d, 12, 0) + offset * DAY);
    [y, mo, d] = [p.year, p.month, p.day];
    rest = rest.slice(weekday[0].length);
    explicitDay = true;
  } else if (rel) {
    const add = REL_DAY[rel[1]];
    const p = zone.parts(fromWall(y, mo, d, 12, 0) + add * DAY);
    [y, mo, d] = [p.year, p.month, p.day];
    rest = rest.slice(rel[0].length);
    explicitDay = true;
  }

  const text = s; // 时段从原句里看：今晚八点、明天下午三点、明早七点
  const period = REL_PERIOD[rel && rel[1]] || periodOf(text);
  let h = 9;
  let mi = 0;
  let nextDay = false;
  const NUM = '(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})';
  const t = rest.match(new RegExp(`${NUM}\\s*(?::\\s*(\\d{1,2})|点\\s*(?:(半|一刻|三刻|整)|${NUM}\\s*分?)?)`));
  if (t) {
    const hh = cnNumber(t[1]);
    h = hh;
    if (t[2] != null) mi = Number(t[2]);
    else if (t[3] === '半') mi = 30;
    else if (t[3] === '一刻') mi = 15;
    else if (t[3] === '三刻') mi = 45;
    else if (t[4] != null) mi = cnNumber(t[4]);
  } else if (!explicitDay && !period) {
    throw new Error(`看不懂这个时间：${s}`);
  } else if (!t) {
    // 只说了“明早/下午/今晚”没说几点：按日常习惯给个默认
    h = period === 'early' ? 1 : period === 'noon' ? 12 : period === 'pm' ? 15 : period === 'evening' || period === 'night' ? 20 : 9;
  }
  if (period === 'early' || period === 'am') {
    if (h === 12) h = 0;
  } else if (period === 'noon') {
    if (h >= 1 && h <= 5) h += 12;
  } else if (period === 'pm' || period === 'evening') {
    if (h < 12) h += 12;
  } else if (period === 'night') {
    if (h >= 6 && h < 12) h += 12;
    else if (h === 12) { h = 0; nextDay = true; }
    else if (h >= 1 && h <= 5) nextDay = true; // 晚上一点 = 第二天凌晨一点
  }
  if (!Number.isFinite(h) || !Number.isFinite(mi) || h < 0 || h > 23 || mi < 0 || mi > 59 || mo < 1 || mo > 12 || d < 1 || d > 31) {
    throw new Error(`时间不对：${s}`);
  }
  // 日期本身必须真实存在（2 月 31 日这种不能顺延成 3 月）
  const wall = zone.parts(fromWall(y, mo, d, 12, 0));
  if (wall.year !== y || wall.month !== mo || wall.day !== d) throw new Error(`日期不存在：${s}`);
  if (nextDay) {
    const p = zone.parts(fromWall(y, mo, d, 12, 0) + DAY);
    [y, mo, d] = [p.year, p.month, p.day];
  }
  let at = fromWall(y, mo, d, h, mi);
  if (weekdayRecurring && at <= now) at = fromWall(y, mo, d, h, mi) + 7 * DAY; // 只说“周六”，今天过了这个点就下周六
  else if (!explicitDay && at <= now) at = fromWall(y, mo, d, h, mi) + DAY; // 只说了几点，已经过了就是明天
  if (short && at < now - DAY) at = fromWall(y + 1, mo, d, h, mi); // 只说了月日，已经过了就是明年
  if (at < now - MIN) throw new Error(`这个时间已经过去了：${describe(at)}`);
  if (at > now + 366 * DAY) throw new Error('最多只能定到一年以后');
  return Math.max(at, now + 5000);
}

/** 重复的事，下一次是什么时候（按用户那边的日历往后推，时分不变） */
function nextTime(item, after = Date.now()) {
  const p = zone.parts(item.at);
  let at = item.at;
  for (let k = 1; at <= after && k < 800; k++) {
    if (item.repeat === 'daily' || item.repeat === 'weekdays') {
      const q = zone.parts(fromWall(p.year, p.month, p.day, 12, 0) + k * DAY);
      at = fromWall(q.year, q.month, q.day, p.hour, p.minute);
      if (item.repeat === 'weekdays' && (q.weekday === 0 || q.weekday === 6)) at = 0;
    } else if (item.repeat === 'weekly') {
      const q = zone.parts(fromWall(p.year, p.month, p.day, 12, 0) + k * 7 * DAY);
      at = fromWall(q.year, q.month, q.day, p.hour, p.minute);
    } else if (item.repeat === 'monthly') {
      const m0 = p.month - 1 + k;
      const y = p.year + Math.floor(m0 / 12);
      const mo = (m0 % 12) + 1;
      const last = new Date(Date.UTC(y, mo, 0)).getUTCDate();
      at = fromWall(y, mo, Math.min(p.day, last), p.hour, p.minute);
    } else return null;
  }
  return at > after ? at : null;
}

function describe(at, now = Date.now()) {
  const days = zone.daysBetween(now, at);
  const day = { '-1': '昨天', 0: '今天', 1: '明天', 2: '后天' }[days] || zone.dateText(at);
  return `${day} ${zone.hm(at)}`;
}
const repeatText = (item) => (item.repeat && item.repeat !== 'none' ? `${REPEATS[item.repeat]}${item.repeat === 'weekly' ? `（周${WEEKDAY[zone.parts(item.at).weekday]}）` : ''} ${zone.hm(item.at)}` : '');

/** 定好的事。saved：变了就存（server 接上） */
function createSchedule({ items = [], saved = () => {}, now = () => Date.now() } = {}) {
  const list = Array.isArray(items) ? items.filter((x) => x && x.id && Number.isFinite(x.at)) : [];
  let next = Math.max(0, ...list.map((x) => Number(String(x.id).slice(1)) || 0)) + 1;
  const persist = () => saved(list.map((x) => ({ ...x })));
  const view = (x) => ({ id: x.id, what: x.what, task: !!x.task, when: describe(x.at, now()), at: x.at, ...(repeatText(x) ? { repeat: repeatText(x) } : {}), ...(x.runs ? { done: x.runs } : {}) });

  function add({ what, when, minutes, repeat = 'none', task = false }) {
    const text = String(what || '').trim().slice(0, 500);
    if (!text) throw new Error('要写清楚到时候做什么（what）');
    const r = REPEATS[repeat] ? repeat : 'none';
    if (list.length >= MAX_ITEMS) throw new Error(`定好的事已经有 ${MAX_ITEMS} 件了，先取消几件`);
    if (r !== 'none' && list.filter((x) => x.repeat && x.repeat !== 'none').length >= 10) throw new Error('重复的事最多 10 件');
    const at = parseWhen({ when, minutes }, now());
    const item = { id: `s${next++}`, what: text, at, repeat: r, task: !!task, created: now(), runs: 0 };
    list.push(item);
    list.sort((a, b) => a.at - b.at);
    persist();
    return view(item);
  }
  function cancel(id) {
    const i = list.findIndex((x) => x.id === String(id));
    if (i < 0) throw new Error(`没有定好的事 ${id}`);
    const [gone] = list.splice(i, 1);
    persist();
    return view(gone);
  }
  /** 到点的事（每件只交出去一次：重复的推到下一次，一次性的拿掉） */
  function takeDue() {
    const t = now();
    const due = list.filter((x) => x.at <= t).map((x) => {
      const fired = { ...x, firedAt: t, late: t - x.at > 10 * MIN };
      x.runs = (x.runs || 0) + 1;
      const n = nextTime(x, t);
      if (n) x.at = n; else list.splice(list.indexOf(x), 1);
      return { ...fired, next: n ? describe(n, t) : null };
    });
    if (due.length) { list.sort((a, b) => a.at - b.at); persist(); }
    return due;
  }
  /** 推迟一会儿（它正忙） */
  function delay(id, ms) {
    const x = list.find((y) => y.id === id);
    if (x) { x.at = now() + ms; persist(); }
  }
  /** 写进“此刻的你”：接下来定好的几件事 */
  function prompt(limit = 5) {
    return list.slice(0, limit).map((x) => `- ${x.id}：${describe(x.at, now())}${repeatText(x) ? `（${repeatText(x)}）` : ''} ${x.task ? '要做' : '提醒'}：${x.what}`).join('\n') + (list.length > limit ? `\n- ……还有 ${list.length - limit} 件` : '');
  }
  return { add, cancel, takeDue, delay, prompt, list: () => list.map(view), size: () => list.length, nextAt: () => (list[0] ? list[0].at : null) };
}

module.exports = { createSchedule, parseWhen, nextTime, fromWall, describe, REPEATS };
