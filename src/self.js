// 我：能动感、利害、知不知道、统一的自我模型。都是规则，不预设它能做什么、在乎什么、是什么样。
//
// 一、能动感（比对器，Frith / Wolpert）：每次动手之前，它对“这么做能不能成”有一个预期（就是以前这么做成过几回）；
//    做完按实际比对，差得多就是意外。对上了是“我做到了”，没对上是“这不由我”。久了它知道自己能影响什么、不能影响什么。
//    主动找对方说话，要等对方回应才知道成没成：一小时内对方说话了算成，没有算没成。
// 二、利害（稳态 / 异稳态，Damasio、Seth、Sterling）：几个量一直在变：和人说话的多少、碰到新东西的多少、说的话被接住的多少。
//    每个量都有一个“习惯了的水平”（设定点），它不是预设的，是这个量自己过去几天的平均：过得多热闹就习惯热闹，过得冷清就习惯冷清。
//    偏离设定点（太少或太多）就难受，偏得越多越难受，也会去争舞台；它做的事（聊天、找新东西）会把它拉回来。
// 三、知不知道（元认知，Koriat 的线索熟悉度）：一句话碰到时，先凭线索熟不熟有一个“我好像知道 / 不知道”的感觉，
//    然后看实际想不想得起来。猜错了就修正这个感觉的偏差。
// 四、统一的自我模型：上面这些、预料自己的准头、它对自己的认识，都放在同一处（memory.me），各处都读它、写它，
//    它看到的是同一段“我”。睡前认识自己时，也从这里拿材料。
'use strict';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const AGENCY = {
  rate: 0.25, // 每次比对，预期往实际挪多少（再乘可塑性）
  surpriseAt: 0.5, // 实际和预期差这么多算意外
  replyHours: 1, // 主动说话后，这么久内对方回了才算被回应
  shown: 4,
  keep: 30,
};

const NEED = {
  // 每个量：它从哪来、太少和太多时怎么说
  names: {
    contact: { low: '和人说话比你习惯的少', high: '和人说话比你习惯的多' },
    novelty: { low: '碰到的新东西比你习惯的少', high: '新东西多得比你习惯的多' },
    understood: { low: '你说的话被接住的比你习惯的少', high: '你说的话被接住的比你习惯的多' },
  },
  contactHalfHours: 12, // 和人说话的“量”这么久减半
  contactGain: 0.15, // 对方每说一句话，往满了推这么多
  understoodGain: 0.2, // 每次对方的反应，被接住的程度往这次的结果挪多少
  setpointHalfDays: 3, // 设定点是过去几天的平均：这么多天前的只算一半
  mood: 0.05, // 偏离设定点时，每小时把心境往下拉 偏离量×这么多
  feltAt: 0.15, // 偏离这么多，它才察觉得到
};

const KNOW = {
  rate: 0.15, // 每次核对，偏差往实际挪多少
  feelAt: 0.5, // 感觉“知道”的门槛
};

function install(Memory, { tokenize, similarity, SURFACE, PLASTICITY, round }) {
  const P = Memory.prototype;

  P._me = function _me() {
    if (!this.me) this.me = {};
    const me = this.me;
    me.agency = me.agency || {};
    me.agencyLog = me.agencyLog || [];
    me.pending = me.pending || [];
    me.needs = me.needs || {};
    me.know = me.know || { bias: 0, n: 0, right: 0, last: null };
    return me;
  };

  // ---------- 一、能动感 ----------

  /** 动手之前：以前这么做成过几回，就是这次的预期。没做过就是一半一半。 */
  P.expectAct = function expectAct(name) {
    const a = this._me().agency[name];
    return a ? a.exp : 0.5;
  };

  /** 做完了：按实际比对。ok 是成没成（0~1）。返回 { exp, ok, error }。 */
  P.noteAgency = function noteAgency(name, ok, { label = null } = {}) {
    const me = this._me();
    const a = me.agency[name] || (me.agency[name] = { exp: 0.5, n: 0, hit: 0, label: label || name });
    const exp = a.exp;
    const got = Math.max(0, Math.min(1, Number(ok) || 0));
    const error = got - exp;
    a.exp = round(exp + AGENCY.rate * error);
    a.n++;
    if (got >= 0.5) a.hit++;
    if (label) a.label = label;
    if (Math.abs(error) >= AGENCY.surpriseAt) {
      const text = got >= 0.5 ? `本以为「${a.label}」不太做得到，结果做到了` : `本以为「${a.label}」做得到，结果没成——这次不由你`;
      this.record('agency', text);
      me.agencyLog = [...me.agencyLog, { text, at: this.clock() }].slice(-AGENCY.keep);
      this._stir('惊', Math.abs(error) / 2);
    }
    return { exp, ok: got, error };
  };

  /** 主动找对方说话：成没成要看对方回不回。 */
  P.reachOut = function reachOut() {
    this._me().pending.push({ name: 'reach', at: this.clock() });
  };

  P._resolvePending = function _resolvePending(replied) {
    const me = this._me();
    const now = this.clock();
    const keep = [];
    for (const p of me.pending) {
      if (replied) this.noteAgency(p.name, 1, { label: '主动找对方说话，对方回应' });
      else if (now - p.at >= AGENCY.replyHours * HOUR) this.noteAgency(p.name, 0, { label: '主动找对方说话，对方回应' });
      else keep.push(p);
    }
    me.pending = keep;
  };

  // ---------- 二、利害 ----------

  /** 每个量此刻的水平（0~1）。 */
  P._needLevels = function _needLevels() {
    const me = this._me();
    const now = this.clock();
    const c = me.needs.contact || { v: 0, at: now };
    return {
      contact: c.v * 0.5 ** ((now - c.at) / HOUR / NEED.contactHalfHours),
      novelty: Math.min(1, this._novelty(now) / PLASTICITY.noveltyMax),
      understood: me.needs.understood ? me.needs.understood.v : null,
    };
  };

  /** 对方说了一句话：和人说话的量往上推一点。 */
  P._needContact = function _needContact() {
    const me = this._me();
    const now = this.clock();
    const v = this._needLevels().contact;
    me.needs.contact = { v: round(v + NEED.contactGain * (1 - v)), at: now };
  };

  /** 对方对你那句话的反应（-1~1）：被接住的程度往这次挪。 */
  P._needUnderstood = function _needUnderstood(result) {
    const me = this._me();
    const target = (Math.max(-1, Math.min(1, result)) + 1) / 2;
    const u = me.needs.understood || { v: target };
    me.needs.understood = { v: round(u.v + NEED.understoodGain * (target - u.v)) };
  };

  /**
   * 时间走一步：设定点慢慢跟上这些量过去几天的样子；偏离了就难受（心境往下拉），偏得够多会去争舞台。
   * 返回每个量的 { level, set, off }。
   */
  P.needsStep = function needsStep() {
    const me = this._me();
    const now = this.clock();
    const hours = Math.min(6, Math.max(0, (now - (me.needsAt || now)) / HOUR));
    me.needsAt = now;
    me.setpoints = me.setpoints || {};
    const out = {};
    const levels = this._needLevels();
    for (const [k, level] of Object.entries(levels)) {
      if (level == null) continue;
      const sp = me.setpoints[k];
      // 头一回：习惯的就是现在这样，谈不上缺
      const set = sp == null ? level : sp + (level - sp) * (1 - 0.5 ** (hours / 24 / NEED.setpointHalfDays));
      me.setpoints[k] = round(set);
      const off = level - set;
      out[k] = { level: round(level), set: round(set), off: round(off) };
      if (Math.abs(off) >= NEED.feltAt && hours > 0) {
        this.psyche.mood = round(Math.max(-1, (this.psyche.mood || 0) - NEED.mood * Math.abs(off) * hours));
      }
    }
    me.lastNeeds = out;
    return out;
  };

  // ---------- 三、知不知道 ----------

  /** 一句话碰到时，凭线索熟不熟先有个感觉：0~1。只看字面直接碰到的，不等联想。 */
  P.feelingOfKnowing = function feelingOfKnowing(text) {
    const seeds = this._seedFromText(tokenize(text));
    const raw = seeds.size ? Math.max(...seeds.values()) : 0;
    return Math.max(0, Math.min(1, raw + this._me().know.bias));
  };

  P._noteKnowing = function _noteKnowing(text, fok, items) {
    const k = this._me().know;
    const got = items.some((i) => i.activation >= SURFACE.vivid) ? 1 : 0;
    k.bias = round(Math.max(-1, Math.min(1, k.bias + KNOW.rate * (got - fok))));
    k.n++;
    const felt = fok >= KNOW.feelAt;
    if (felt === !!got) k.right++;
    k.last = { text: String(text).slice(0, 40), fok: round(fok), got, at: this.clock() };
    if (felt && !got) this.record('meta', `听到「${k.last.text}」时觉得自己知道，可怎么也想不起来`);
    else if (!felt && got && fok < KNOW.feelAt / 2) this.record('meta', `听到「${k.last.text}」时觉得自己不知道，结果想起来了`);
  };

  // ---------- 接上：别的地方发生的事喂进来 ----------

  const surface = P.surface;
  P.surface = function (message, random, opts = {}) {
    const fromOutside = !opts || opts.cue == null || opts.cue === 1;
    const fok = fromOutside ? this.feelingOfKnowing(message) : null;
    const r = surface.call(this, message, random, opts);
    if (fromOutside) this._noteKnowing(message, fok, r.items);
    return r;
  };
  const hear = P.hear;
  P.hear = function (message, ...rest) {
    if (String(message || '').trim()) {
      this._needContact();
      this._resolvePending(true);
    }
    return hear.call(this, message, ...rest);
  };
  const consequence = P._consequence;
  P._consequence = function (felt) {
    const r = consequence.call(this, felt);
    if (r) this._needUnderstood(r.result);
    return r;
  };
  const candidates = P._stageCandidates;
  P._stageCandidates = function () {
    const out = candidates.call(this);
    for (const [k, n] of Object.entries(this._me().lastNeeds || {})) {
      if (Math.abs(n.off) < NEED.feltAt) continue;
      out.push({ kind: 'need', key: `need:${k}`, label: NEED.names[k][n.off < 0 ? 'low' : 'high'], pull: Math.min(1, Math.abs(n.off)), ids: [] });
    }
    return out;
  };
  const stageTick = P.stageTick;
  P.stageTick = function (opts = {}) {
    if (!opts.asleep) {
      this.needsStep();
      this._resolvePending(false);
    }
    return stageTick.call(this, opts);
  };

  // ---------- 四、统一的自我模型 ----------

  /** 它看到的“我”：能做到什么、缺什么、知不知道自己知道、预料自己准不准、它怎么看自己。 */
  P.selfPrompt = function selfPrompt() {
    const me = this._me();
    const lines = ['我：'];
    const acts = Object.values(me.agency).filter((a) => a.n >= 2).sort((a, b) => b.n - a.n);
    // 预期过半就是“多半做得到”，不过半就是“多半不由你”
    const can = acts.filter((a) => a.exp >= 0.5).slice(0, AGENCY.shown);
    const cannot = acts.filter((a) => a.exp < 0.5).slice(0, AGENCY.shown);
    if (can.length) lines.push(`- 做得到的：${can.map((a) => `${a.label}（${a.hit}/${a.n}）`).join('、')}`);
    if (cannot.length) lines.push(`- 不太由你的：${cannot.map((a) => `${a.label}（${a.hit}/${a.n}）`).join('、')}`);
    const felt = Object.entries(me.lastNeeds || {}).filter(([, n]) => Math.abs(n.off) >= NEED.feltAt);
    if (felt.length) lines.push(`- 心里缺着、或满得难受的：${felt.map(([k, n]) => NEED.names[k][n.off < 0 ? 'low' : 'high']).join('；')}`);
    const k = me.know;
    if (k.n >= 3) lines.push(`- 你觉得自己知道的时候，${k.right}/${k.n} 回是对的${k.bias > 0.1 ? '（你常低估自己记得的）' : k.bias < -0.1 ? '（你常以为自己记得，其实想不起来）' : ''}`);
    const cal = Object.entries((this.stage && this.stage.calib) || {}).filter(([, c]) => c.n);
    if (cal.length) lines.push(`- 预料自己：${cal.map(([kind, c]) => `${{ tired: '会不会困', feel: '感受', want: '想不想要', do: '会不会去做' }[kind]}猜对 ${c.hit}/${c.n}`).join('，')}`);
    const selves = this._learned('self').sort((a, b) => b.f.confidence - a.f.confidence).slice(0, 3);
    if (selves.length) lines.push(`- 你觉得自己是：${selves.map(({ f }) => `${f.text}（${f.confidence >= 0.7 ? '挺确定' : f.confidence >= 0.4 ? '大概' : '不太确定'}）`).join('；')}`);
    if (lines.length === 1) lines.push('- 对自己还没什么了解，日子过下去就知道了');
    return lines.join('\n');
  };

  /** 睡前认识自己的材料：以为做得到 / 做不到却相反的那几回。 */
  P.agencyEvidence = function agencyEvidence(since = 0) {
    return (this._me().agencyLog || []).filter((x) => x.at >= since).map((x) => x.text).slice(-6);
  };
}

module.exports = { install, AGENCY, NEED, KNOW };
