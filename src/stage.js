// 舞台、注意力、预料自己。三条规则，只定怎么运作，不定它该注意什么、该怎么看自己。
//
// 一、舞台（全局工作空间，Baars / Dehaene）：每一刻只有一件事占着“此刻”。
//    候选：刚听到的话、冒出来的记忆、最强的感受、身体（困）、没整理的念头、最想要的、答应的事、总忍不住想的那件。
//    各自的拉力都是系统里本来就有的量（0~1），不另造分数。正占着的那件有一点惯性，占得越久惯性越小（会腻）；
//    越清醒惯性越足，累了容易走神；激动时（去甲肾上腺素高）注意力变窄，更难被拉走。
//    占着舞台的那件会“广播”出去：它连着的记忆被用了一次（变活跃、记进当下情境和先后），
//    此刻的情绪染上它，专注着想事也耗神。睡着时舞台是空的。
// 二、注意图式（Graziano）：它能看到一份关于自己注意力的简单记录：此刻在注意什么、多久了、刚才从哪件被什么拉走。
//    它也能自己把注意力放到一件事上（attend），那是从里往外的拉力，越累越拉不住。
// 三、预料自己（预测加工 / 高阶理论）：它可以对自己下一个判断（foresee）：过几小时会不会困、某种感受还在不在、
//    还想不想要某样东西、会不会去做某件事。到时候按它实际的状态核对，对了错了都如实进经历；
//    错了是意外，越有把握越吃惊。核对的结果也进睡前认识自己的材料里。
'use strict';

const { CHEM } = require('./neuro');

const MIN = 60e3;
const HOUR = 60 * MIN;
/** 一段时长说成话：12 分钟、3 小时、2 天。 */
const dur = (ms) => (ms < HOUR ? `${Math.max(1, Math.round(ms / MIN))} 分钟` : ms < 48 * HOUR ? `${Math.round(ms / HOUR * 10) / 10} 小时` : `${Math.round(ms / 24 / HOUR)} 天`);

const STAGE = {
  stimulusHalfMin: 3, // 刚听到的话、刚冒出来的记忆，拉力几分钟就淡下去
  hold: 0.5, // 正占着舞台的那件多出来的惯性（刚上台时）
  dwellHalfMin: 10, // 占得越久惯性越小：这么多分钟减半
  willHalfMin: 20, // 自己把注意力放上去的那股劲，这么多分钟减半
  will: 0.6, // 自己放注意力的拉力
  trail: 6, // 记得最近几次转移
  effortPerHour: 0.03, // 专注着想事，一小时耗的神（和回一大段话差不多）
  broadcastEveryMin: 5, // 同一件占着舞台，隔这么久再广播一次
};

const FORESEE = {
  kinds: { tired: '会困', feel: '还会有这种感受', want: '还会想要', do: '会去做' },
  maxOpen: 8,
  feelAt: 0.2, // 情绪到这个量才算“有”（和“此刻的你”里显示的门槛一样）
  wantAt: 0.15, // 想要到这个量才算“还想要”（和心里想要的显示门槛一样）
  sameAt: 0.25, // 做没做：经历里有一件和它这么像的事就算做了
  surprise: 0.5, // 猜错时吃惊的量 × 把握
  keep: 40,
};

function install(Memory, { tokenize, similarity, agoText, chemEffect, EMOTIONS }) {
  const P = Memory.prototype;

  P._stageState = function _stageState() {
    if (!this.stage) this.stage = { now: null, offers: [], trail: [], will: null, foresee: [], calib: {} };
    return this.stage;
  };

  /** 有东西递上来争舞台：kind、key（同一件只留一份）、label、pull（0~1）、ids（连着的记忆）。 */
  P.offerStage = function offerStage(items) {
    const st = this._stageState();
    const now = this.clock();
    for (const x of items || []) {
      if (!x || !x.key || !(x.pull > 0)) continue;
      st.offers = st.offers.filter((o) => o.key !== x.key);
      st.offers.push({ kind: x.kind, key: x.key, label: String(x.label || '').slice(0, 60), pull: Math.min(1, x.pull), ids: x.ids || [], at: now });
    }
    st.offers = st.offers.filter((o) => (now - o.at) / MIN < STAGE.stimulusHalfMin * 8).slice(-20);
  };

  /** 此刻所有候选和它们的拉力。都是系统里本来就有的量。 */
  P._stageCandidates = function _stageCandidates() {
    const st = this._stageState();
    const now = this.clock();
    const out = [];
    for (const o of st.offers) out.push({ ...o, pull: o.pull * 0.5 ** ((now - o.at) / MIN / STAGE.stimulusHalfMin) });
    const top = this._strongest();
    if (top) out.push({ kind: 'feeling', key: `feel:${top.name}`, label: `心里的${top.name}`, pull: top.value, ids: [] });
    out.push({ kind: 'body', key: 'body:tired', label: '困', pull: 1 - this._energy(), ids: [] });
    const thought = [...this.cache].sort((a, b) => (b.activity || 0) - (a.activity || 0))[0];
    if (thought) out.push({ kind: 'thought', key: `thought:${thought.id}`, label: thought.text, pull: thought.activity || 0, ids: [] });
    const want = this._strongestWant();
    if (want) out.push({ kind: 'want', key: `want:${want.text}`, label: `想${want.text}`, pull: want.w, ids: [] });
    const rum = this.psyche.rumination && this.sources[this.psyche.rumination];
    if (rum) {
      const pent = Math.max(0, ...Object.values(this.psyche.pent || {}));
      out.push({ kind: 'memory', key: `mem:${rum.id}`, label: rum.title, pull: Math.max(pent, Math.abs(this.psyche.mood || 0)), ids: [rum.id] });
    }
    const promised = this.desk.filter((d) => d.promised);
    if (promised.length) {
      const d = promised[0];
      // 答应的事：放得越久越惦记（一天到头）
      out.push({ kind: 'desk', key: `desk:${d.id}`, label: d.text, pull: Math.min(1, (now - d.at) / (24 * HOUR)), ids: d.near || [] });
    }
    // 自己放上去的注意力：从里往外的拉力，越累越拉不住
    if (st.will) {
      const w = STAGE.will * this.focus() * 0.5 ** ((now - st.will.at) / MIN / STAGE.willHalfMin);
      const c = out.find((x) => x.key === st.will.key);
      if (c) c.pull = Math.min(1, c.pull + w);
      else out.push({ ...st.will, pull: w, willed: true });
    }
    return out.filter((c) => c.pull > 0.01);
  };

  /**
   * 舞台走一步：候选里拉力最大的占住“此刻”。正占着的有惯性：越清醒、越激动越足，占得越久越小。
   * 换了就记一笔“从哪件被什么拉走”；占着的那件广播出去。睡着时舞台空着。返回此刻在台上的。
   */
  P.stageTick = function stageTick({ asleep = false } = {}) {
    const st = this._stageState();
    const now = this.clock();
    if (asleep) {
      if (st.now) this._stageMove(null, 'sleep');
      return null;
    }
    const cands = this._stageCandidates();
    if (!cands.length) return st.now;
    const cur = st.now;
    const narrow = Math.max(1, chemEffect(this.chem, 'ne', now, CHEM.neSelect)); // 激动时注意力窄（去甲肾上腺素的选择性增益），惯性更足
    const loosen = this._boredLoosen ? this._boredLoosen() : 1; // 无聊时注意力松动
    const hold = cur ? 1 + STAGE.hold * this.focus() * narrow * loosen * 0.5 **((now - cur.since) / MIN / STAGE.dwellHalfMin) : 1;
    let best = null;
    for (const c of cands) {
      // 外面突然来的（有人对你说话）在出现那一刻会抓走注意力，不受正占着那件的惯性挡（外源性捕获）
      const onset = c.kind === 'heard' && c.at && now - c.at < MIN && (!cur || cur.key !== c.key);
      const score = onset ? Infinity : c.pull * (cur && c.key === cur.key ? hold : 1);
      if (!best || score > best.score) best = { ...c, score };
    }
    if (!cur || best.key !== cur.key) {
      const mine = cur && cands.find((c) => c.key === cur.key);
      const why = !cur ? 'start' : best.willed || (st.will && st.will.key === best.key) ? 'chose' : mine ? 'pulled' : 'faded';
      this._stageMove(best, why);
    } else {
      cur.pull = best.pull;
      if (best.ids && best.ids.length) cur.ids = best.ids;
    }
    this._broadcast(st.now, now);
    return st.now;
  };

  P._stageMove = function _stageMove(next, why) {
    const st = this._stageState();
    const now = this.clock();
    const prev = st.now;
    if (prev) {
      // 专注着想事也耗神；困本身不算
      if (prev.kind !== 'body') this.inner.exert(STAGE.effortPerHour * Math.min(4, (now - prev.since) / HOUR));
      st.trail.push({ from: prev.label, kind: prev.kind, to: next ? next.label : null, why, at: now, stayedMin: Math.round((now - prev.since) / MIN) });
      st.trail = st.trail.slice(-STAGE.trail);
    }
    st.now = next ? { kind: next.kind, key: next.key, label: String(next.label || '').slice(0, 60), ids: next.ids || [], pull: next.pull, since: now, broadcastAt: 0 } : null;
    if (st.will && (!next || st.will.key !== next.key) && why !== 'chose') {
      // 自己放上去的那件被别的拉走了，那股劲也就散了
      if (prev && st.will.key === prev.key) st.will = null;
    }
  };

  /** 占着舞台的那件广播出去：连着的记忆被用了一次，此刻的情绪染上它。 */
  P._broadcast = function _broadcast(on, now) {
    if (!on || now - on.broadcastAt < STAGE.broadcastEveryMin * MIN) return;
    on.broadcastAt = now;
    for (const id of on.ids || []) {
      const s = this.sources[id];
      if (!s || !s.fragments.length) continue;
      this._excite(s);
      this._imprint(s);
    }
  };

  /** 它自己把注意力放到一件事上。text 可以是记忆的 id，也可以是一句话。 */
  P.attend = function attend(text) {
    const st = this._stageState();
    const clean = String(text || '').trim();
    if (!clean) { st.will = null; return { ok: true, note: '不刻意注意什么了' }; }
    const s = this.sources[clean];
    st.will = s
      ? { kind: 'memory', key: `mem:${s.id}`, label: s.title, ids: [s.id], at: this.clock() }
      : { kind: 'thought', key: `will:${clean.slice(0, 40)}`, label: clean.slice(0, 60), ids: this._nearIds(clean).slice(0, 3), at: this.clock() };
    const on = this.stageTick();
    return { ok: true, on: on ? on.label : null, holding: on && on.key === st.will.key };
  };

  /** 冒出来的记忆、听到的话自动递上来争舞台，递完走一步。 */
  const surface = P.surface;
  P.surface = function (...args) {
    const r = surface.apply(this, args);
    this.offerStage(r.items.map((i) => ({ kind: 'memory', key: `mem:${i.id}`, label: i.title, pull: i.activation, ids: [i.id] })));
    this.stageTick();
    return r;
  };
  const drift = P.drift;
  P.drift = function (...args) {
    const r = drift.apply(this, args);
    this.offerStage((r.items || []).map((i) => ({ kind: 'memory', key: `mem:${i.id}`, label: i.title, pull: i.activation, ids: [i.id] })));
    this.stageTick();
    return r;
  };
  const hear = P.hear;
  P.hear = function (message, ...rest) {
    const r = hear.call(this, message, ...rest);
    // 有人对你说话：这是外面来的最强的拉力
    if (String(message || '').trim()) this.offerStage([{ kind: 'heard', key: 'heard', label: `用户说：${String(message).trim()}`, pull: 1, ids: [] }]);
    this.stageTick();
    return r;
  };

  /** 它看得到的注意力：此刻在注意什么、多久了、刚才从哪件被什么拉走。 */
  P.attentionPrompt = function attentionPrompt() {
    const st = this._stageState();
    const now = this.clock();
    const f = this.focus();
    const sharp = f >= 0.9 ? '注意力清楚' : f >= 0.7 ? '注意力有点散' : '注意力很散，容易走神';
    const lines = [!st.now ? `你的注意力：${sharp}，此刻没有特别在注意什么。` : `你的注意力：${sharp}。此刻注意着「${st.now.label}」（${dur(now - st.now.since)}了${st.will && st.will.key === st.now.key ? '，是你自己放上去的' : ''}）。`];
    const WHY = { pulled: '被拉走', faded: '自己淡了', chose: '你自己挪开', sleep: '睡着了', start: '' };
    const recent = st.trail.slice(-3).reverse().filter((t) => t.from);
    if (recent.length) lines.push(`刚才：${recent.map((t) => `「${t.from}」${t.stayedMin ? `待了${t.stayedMin}分钟，` : ''}${WHY[t.why] || ''}`).join('；')}。`);
    const open = (st.foresee || []).filter((p) => !p.done);
    if (open.length) lines.push(`你对自己的预料（还没到时候）：${open.map((p) => `${p.id} ${p.say}（${dur(Math.max(0, p.due - now))}后见分晓）`).join('；')}。`);
    return lines.join('\n');
  };

  // ---------- 预料自己 ----------

  /** 它对自己下一个判断。kind：tired / feel / want / do；hours 后核对；sure 是把握（0~1）。 */
  P.foresee = function foresee({ kind, text = '', emotion = null, hours = 1, sure = 0.5, yes = true } = {}) {
    const st = this._stageState();
    if (!FORESEE.kinds[kind]) throw new Error(`预料的种类只能是：${Object.keys(FORESEE.kinds).join('、')}`);
    if (kind === 'feel' && !EMOTIONS.includes(emotion)) throw new Error(`感受要是这几种之一：${EMOTIONS.join('、')}`);
    if ((kind === 'want' || kind === 'do') && !String(text).trim()) throw new Error('要写清楚是什么事');
    const h = Math.max(0.1, Math.min(72, Number(hours) || 1));
    const now = this.clock();
    const t = String(text).trim().slice(0, 40);
    const what = kind === 'tired' ? (yes ? '会困' : '不会困') : kind === 'feel' ? (yes ? `还会感到${emotion}` : `不会再感到${emotion}`)
      : kind === 'want' ? (yes ? `还会想要${t}` : `不会再想要${t}`) : (yes ? `会去做${t}` : `不会去做${t}`);
    const say = `${dur(h * HOUR)}后我${what}`;
    st.foresee = st.foresee || [];
    st.nextForesee = (st.nextForesee || 0) + 1;
    const p = { id: `f${st.nextForesee}`, kind, text: String(text).slice(0, 80), emotion, yes: !!yes, sure: Math.max(0, Math.min(1, Number(sure) || 0.5)), at: now, due: now + h * HOUR, say };
    st.foresee.push(p);
    const open = st.foresee.filter((x) => !x.done);
    if (open.length > FORESEE.maxOpen) open[0].done = 'dropped';
    st.foresee = st.foresee.slice(-FORESEE.keep);
    return p;
  };

  /** 到时候的预料按实际状态核对。返回这一次核对过的。 */
  P.checkForesee = function checkForesee() {
    const st = this._stageState();
    const now = this.clock();
    const out = [];
    for (const p of st.foresee || []) {
      if (p.done || now < p.due) continue;
      let happened;
      if (p.kind === 'tired') happened = this.inner.tired();
      else if (p.kind === 'feel') happened = this._e(p.emotion) >= FORESEE.feelAt;
      else if (p.kind === 'want') {
        const tokens = tokenize(p.text);
        happened = this.psyche.wants.some((w) => w.sign > 0 && w.w >= FORESEE.wantAt && similarity({ text: w.text }, tokens) >= FORESEE.sameAt);
      } else {
        const tokens = tokenize(p.text);
        happened = this.stream.since(p.at - 1).some((e) => e.kind !== 'heard' && e.kind !== 'said' && e.kind !== 'recalled' && similarity({ text: e.text }, tokens) >= FORESEE.sameAt);
      }
      const right = happened === p.yes;
      p.done = right ? 'right' : 'wrong';
      p.checkedAt = now;
      const c = (st.calib[p.kind] = st.calib[p.kind] || { n: 0, hit: 0 });
      c.n++;
      if (right) c.hit++;
      if (!right && p.sure > 0) this._stir('惊', FORESEE.surprise * p.sure);
      this.record('foresaw', `你之前预料「${p.say}」，到时候${right ? '果然如此' : `并没有：实际上${happened ? '是' : '不是'}这样`}`);
      out.push(p);
    }
    return out;
  };

  /** 睡前认识自己的材料：预料自己时猜错的那几回。 */
  P.foreseeEvidence = function foreseeEvidence(since = 0) {
    return (this._stageState().foresee || []).filter((p) => p.done === 'wrong' && p.checkedAt > since).map((p) => `以为「${p.say}」，结果不是`).slice(-6);
  };
}

module.exports = { install, STAGE, FORESEE };
