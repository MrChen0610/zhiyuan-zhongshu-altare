// 用户所在的时区：它和用户活在同一个时间里，“几点”“今天”“昨天”都按用户那边的钟算，不按服务器的。
// 一个进程就是一个它，时区是进程级的：浏览器打开时告诉服务器（Intl 的时区名，比如 Asia/Shanghai、America/New_York），
// 存进它的设置；没告诉过时用服务器的时区。
'use strict';

const DAY = 86400000;
let zone = null; // null = 服务器本地时区
const formatters = new Map();

function valid(name) {
  if (typeof name !== 'string' || !name || name.length > 64) return false;
  try { new Intl.DateTimeFormat('en-US', { timeZone: name }); return true; } catch { return false; }
}

function setZone(name) {
  zone = valid(name) ? name : null;
  formatters.clear();
  return zone;
}

const getZone = () => zone || Intl.DateTimeFormat().resolvedOptions().timeZone;

function formatter() {
  const key = zone || '';
  if (!formatters.has(key)) {
    formatters.set(key, new Intl.DateTimeFormat('en-US', {
      ...(zone ? { timeZone: zone } : {}), hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short',
    }));
  }
  return formatters.get(key);
}

const WEEK = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
/** 用户那边的年月日、时分、星期几（0 = 周日）。 */
function parts(ms) {
  const out = {};
  for (const p of formatter().formatToParts(new Date(ms))) out[p.type] = p.value;
  return { year: Number(out.year), month: Number(out.month), day: Number(out.day), hour: Number(out.hour) % 24, minute: Number(out.minute), weekday: WEEK[out.weekday] };
}

const pad = (n) => String(n).padStart(2, '0');
/** 用户那边的日子，比如 2026-11-18。 */
function dayOf(ms) {
  const p = parts(ms);
  return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
}
/** 两天之间差几天（按用户那边的日历，不按 24 小时）。 */
function daysBetween(earlier, later) {
  const a = dayOf(earlier).split('-').map(Number);
  const b = dayOf(later).split('-').map(Number);
  return Math.round((Date.UTC(b[0], b[1] - 1, b[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / DAY);
}
const WEEKDAY = '日一二三四五六';
/** “11月18日周三” */
function dateText(ms) {
  const p = parts(ms);
  return `${p.month}月${p.day}日周${WEEKDAY[p.weekday]}`;
}
/** “21:40” */
function hm(ms) {
  const p = parts(ms);
  return `${pad(p.hour)}:${pad(p.minute)}`;
}
/** 钟面读数：“11月18日周三 21:40” */
const reading = (ms) => `${dateText(ms)} ${hm(ms)}`;
/** 完整的：“2026年11月18日周三 21:40” */
const fullText = (ms) => `${parts(ms).year}年${reading(ms)}`;

/** 这件事是哪天的，按用户那边的日历说：今天 / 昨天 / 前天 / 几月几日。今天的返回空串。 */
function dayLabel(at, now) {
  const d = daysBetween(at, now);
  if (d <= 0) return '';
  if (d === 1) return `昨天 ${hm(at)}`;
  if (d === 2) return `前天 ${hm(at)}`;
  const p = parts(at);
  return parts(now).year === p.year ? `${dateText(at)} ${hm(at)}` : `${p.year}年${dateText(at)}`;
}

module.exports = { setZone, getZone, valid, parts, dayOf, daysBetween, dateText, hm, reading, fullText, dayLabel };
