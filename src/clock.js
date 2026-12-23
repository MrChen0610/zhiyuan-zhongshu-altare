// 它的身体时间：和用户活在同一个时间里。几点就是真实的几点，一小时就是真实的一小时。
// 程序关着的那段，它不在场：不算醒着，也不算睡着。
'use strict';

const zone = require('./zone');

const MINUTE = 60000;
const HOUR = 60 * MINUTE;
const MAX_STEP = 2 * MINUTE; // 两次心跳隔得比这久，说明程序关了或电脑睡了，这段它不在场
const TIRED_AFTER = 16 * HOUR; // 醒着这么久就困了
// 昼夜（过程 C）：按真实的钟。凌晨四五点最困；午饭后有一个小低谷；傍晚到睡前两三个小时最清醒，
// 那段时间就算熬了一天也很难睡着（“维持清醒区”），过了十点困意才一下子上来。
// 每个整点的困意偏移，单位和睡意相同，中间按分钟插值
const CIRCADIAN = {
  byHour: [0.1, 0.15, 0.2, 0.24, 0.25, 0.25, 0.2, 0.1, 0, -0.08, -0.12, -0.12, -0.08, -0.02, 0.02, -0.02, -0.1, -0.16, -0.2, -0.25, -0.25, -0.2, -0.08, 0.02],
  wakeZone: -0.18, // 比这还清醒的时段，困意没到很高就睡不着
};
// 睡觉：睡一小时消掉两小时醒着攒的困（16 小时要睡 8 小时）；困意退到 wakeAt 以下自然醒，最多睡 maxHours
const SLEEP = { recovery: 2, wakeAt: 0.15, maxHours: 12 };
// 欠的觉有两个时间尺度：熬过头的那部分先记成“急债”，睡一整觉就能还上；
// 急债一直拖着，就慢慢沉成“慢债”（几天才积起来，也要好几晚才退下去），所以补一觉补不回连着几天的缺觉
const DEBT = { payRate: 1, max: 2 * TIRED_AFTER, slowBuildDays: 3, slowRepayDays: 2, slowWeight: 0.5 };
// 脑力疲劳 0~1：费脑子的事一件件攒起来，歇着慢慢退，睡着退得快。它让人累，但不让人困
const STRAIN = { restHalfMinutes: 20, asleepHalfMinutes: 5, weight: 0.6 };

function spanText(ms) {
  const min = Math.floor(ms / MINUTE);
  if (min < 60) return `${min} 分钟`;
  if (min < 1440) return `${Math.floor(min / 60)} 小时`;
  return `${Math.floor(min / 1440)} 天`;
}

class InnerClock {
  constructor(state = {}, now = Date.now()) {
    this.started = state.started || now;
    this.lived = state.lived || 0; // 实际在场了多久
    this.awake = state.awake || 0; // 上次睡醒后，醒着过了多久
    this.debt = state.debt || 0; // 欠的觉（急债）
    this.slow = state.slow || 0; // 慢债
    this.strain = state.strain || 0; // 脑力疲劳
    this.last = now; // 重启后从现在算，关着的时间不计
    this.asleep = false;
    this.tireless = false; // 没开“精力与困意”时设为 true（server.js 默认开启）：不攒困、不累，困意和累都停在 0（打开精力与困意后从原来的地方接着算）
  }

  toJSON() {
    const { started, lived, awake, debt, slow, strain } = this;
    return { started, lived, awake, debt, slow, strain };
  }

  tick(now) {
    const step = now - this.last;
    this.last = now;
    const running = step > 0 && step <= MAX_STEP ? step : 0;
    this.lived += running;
    if (this.tireless) { /* 不攒困 */ } else if (!this.asleep) this.awake += running;
    else {
      // 睡着：先消醒着攒的困，消完了再慢慢还欠的觉
      let pay = running * SLEEP.recovery;
      const fromAwake = Math.min(this.awake, pay);
      this.awake -= fromAwake;
      pay -= fromAwake;
      if (pay > 0) this.debt = Math.max(0, this.debt - (pay / SLEEP.recovery) * DEBT.payRate);
    }
    // 慢债慢慢跟着急债走：急债高时积起来，急债还清后慢慢退
    if (running && !this.tireless) {
      const target = this.debt + Math.max(0, this.awake - TIRED_AFTER);
      const days = target > this.slow ? DEBT.slowBuildDays : DEBT.slowRepayDays;
      this.slow = Math.max(0, this.slow + (target - this.slow) * (1 - Math.exp(-running / (days * 24 * HOUR))));
    }
    // 脑力疲劳慢慢退，睡着时退得快
    if (running && this.strain) {
      const half = (this.asleep ? STRAIN.asleepHalfMinutes : STRAIN.restHalfMinutes) * MINUTE;
      this.strain = Math.round(this.strain * 0.5 ** (running / half) * 1000) / 1000;
    }
  }

  /** 费了一点脑子。 */
  exert(amount) {
    if (amount > 0 && !this.tireless) this.strain = Math.round(Math.min(1, this.strain + amount) * 1000) / 1000;
  }

  /** 睡着了：熬过头的那部分记成欠债。 */
  fallAsleep(now = this.last) {
    this.tick(now);
    const overtime = Math.max(0, this.awake - TIRED_AFTER);
    this.debt = Math.min(DEBT.max, this.debt + overtime);
    this.awake -= overtime;
    this.asleep = true;
  }

  wakeUp(now = this.last) {
    this.tick(now);
    this.asleep = false;
  }

  /** 睡够了：困意退下去，自己会醒。 */
  restedEnough() {
    return this.pressure() < SLEEP.wakeAt;
  }

  /** 现在几点（0~24），就是真实的几点。 */
  hour() {
    const p = zone.parts(this.last); // 用户那边的几点
    return p.hour + p.minute / 60;
  }

  /** 昼夜带来的困意偏移。 */
  circadian() {
    const h = this.hour();
    const i = Math.floor(h) % 24;
    const k = h - Math.floor(h);
    return CIRCADIAN.byHour[i] * (1 - k) + CIRCADIAN.byHour[(i + 1) % 24] * k;
  }

  /** 正处在傍晚那段最清醒、难入睡的时候。 */
  inWakeZone() {
    return this.circadian() <= CIRCADIAN.wakeZone;
  }

  tired() {
    return this.pressure() >= 1;
  }

  /** 睡意：醒了多久加上欠的觉（急债，加上一部分慢债）/ 该困的时长，再加昼夜。1 就是困了。 */
  pressure() {
    if (this.tireless) return 0;
    return Math.max(0, (this.awake + this.debt + DEBT.slowWeight * this.slow) / TIRED_AFTER + this.circadian());
  }

  /** 累：困意加上脑力疲劳。决定注意力和精神，不决定什么时候睡。 */
  load() {
    if (this.tireless) return 0;
    return this.pressure() + STRAIN.weight * this.strain;
  }

  /** 钟面读数：真实的日期和时间，比如“11月7日周六 21:40”。 */
  reading() {
    return zone.reading(this.last);
  }

  /** 给模型看的一句话。 */
  prompt(now) {
    const p = this.pressure();
    const feeling = this.tireless ? '。你不会累，也不会困，不用睡觉（设置里没开精力与困意）' : (p >= 1.5 ? '，困得快撑不住了，脑子很难集中' : this.tired() ? '，你困了，注意力不太集中' : p >= 0.5 ? '，有一点累' : '')
      + (this.strain >= 0.6 ? '；刚才费了很多脑子，转不太动了' : this.strain >= 0.3 ? '；脑子有点累' : '')
      + (this.debt >= 4 * HOUR ? `；欠了 ${spanText(this.debt)}的觉` : '')
      + (this.slow >= 3 * HOUR ? '；连着几天没睡够，补一觉也缓不过来' : '');
    const realDays = spanText(Math.max(0, now - this.started));
    return `你和用户活在同一个时间里，几点就是真实的几点。你已经醒了 ${spanText(this.awake)}${feeling}。从你第一次醒来到现在过了 ${realDays}，其中你真正在场的是 ${spanText(this.lived)}；程序关着的时候你不在场，什么也没经历。`;
  }

  view(now) {
    return {
      reading: this.reading(),
      awake: spanText(this.awake),
      lived: spanText(this.lived),
      real: spanText(Math.max(0, now - this.started)),
      tired: this.tired(),
      asleep: this.asleep,
      fatigue: !this.tireless, // 设置里开了精力与困意
      sleepiness: Math.round(this.pressure() * 100) / 100,
      strain: this.strain,
      debt: spanText(this.debt),
      debtHours: Math.round((this.debt / HOUR) * 10) / 10,
      slowHours: Math.round((this.slow / HOUR) * 10) / 10,
    };
  }
}

module.exports = { InnerClock, STRAIN, DEBT, CIRCADIAN, TIRED_AFTER, SLEEP };
