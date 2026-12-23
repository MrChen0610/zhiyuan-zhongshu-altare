// 脑区按功能分工：分区不再只是标签，每块有自己的规则。
//
// 快系统和慢系统（海马 / 皮层，互补学习系统）：
//   - 所有新经历先进海马：一次就记住，但再怎么想起也牢不过 CLS.hippoMaxDays（存不久）。
//   - 睡眠回放过、或隔开好几天被想起过，加起来够 CLS.consolidateDays，睡觉时就在皮层长出一份（看到的去视觉区，
//     自己想的去前额叶，别的去颞叶），海马那份慢慢沉默。皮层那份没有上限，越用越牢。
//   - 加工出来的东西（练熟的、对自己的认识、心得、看法、总结出的常识）本来就在加工它的地方。
// 扣带回（察觉冲突）：想起的事互相对不上、预料落空、做了却没成、以为知道却想不起来、对方的反应出乎意料，
//   都发出一个“不对劲”，去争舞台。不存内容。
// 前额叶（掌控）：把注意力拉住、把情绪压住都靠它，累了最先不灵：压情绪的力气跟着注意力走。
// 视觉区：画面的细节比别的褪得快，大意照常（在 memory.js 的褪色里）。
'use strict';

const { CLS, REGION, REGIONS, regionFor, productRegion, cortexFor } = require('./regions');
const { AGENCY } = require('./self');

function install(Memory, { EMOTIONS, HOLD, round, SURPRISE }) {
  const P = Memory.prototype;

  // ---------- 快系统和慢系统 ----------

  /** 住在海马里的内容打个记号：它们的稳定度长不过上限。 */
  P._markHippo = function _markHippo() {
    for (const s of Object.values(this.sources)) {
      for (const f of s.fragments) {
        if (s.region === 'hippocampus' && !s.copyOf) f.hippo = true;
        else delete f.hippo;
      }
    }
  };

  const vessel = P._vessel;
  P._vessel = function (fragments, region, ...rest) {
    const home = vessel.call(this, fragments, region, ...rest);
    for (const f of home.fragments) {
      if (home.region === 'hippocampus') f.hippo = true;
      else delete f.hippo;
    }
    return home;
  };
  const newSource = P._newSource;
  P._newSource = function (fragments) {
    const s = newSource.call(this, fragments);
    for (const f of s.fragments) {
      if (s.region === 'hippocampus') f.hippo = true;
      else delete f.hippo;
    }
    return s;
  };

  /** 想起一次照常推迟遗忘，但海马里的长不过上限（原来就高过上限的不往下砍，只是不再长）。 */
  const recollect = P._recollect;
  P._recollect = function (f, k = 1) {
    const before = f.stability;
    recollect.call(this, f, k);
    if (f.hippo && f.stability > CLS.hippoMaxDays) f.stability = round(Math.max(CLS.hippoMaxDays, Math.min(before, f.stability)));
  };

  /** 睡眠回放：被回放到的事，这一夜记一次。 */
  const replay = P._replay;
  P._replay = function (since) {
    const replayed = replay.call(this, since);
    const ids = new Set();
    for (const t of replayed) { ids.add(t.a); ids.add(t.b); }
    for (const id of ids) {
      const s = this.sources[id];
      if (!s || s.copyOf) continue;
      for (const f of s.fragments) f.replays = (f.replays || 0) + 1;
    }
    return replayed;
  };

  /** 这件经历巩固得怎么样：睡眠里被回放的夜数 + 隔开想起的天数。 */
  P._consolidation = function _consolidation(s) {
    return Math.max(0, ...s.fragments.map((f) => (f.replays || 0) + (f.practiceDays || 0)));
  };

  /**
   * 睡觉时：加工出来的东西去加工它的地方；海马里巩固够了的经历在皮层长出一份。够了的这一觉都搬，
   * 巩固得多的先搬。皮层里的经历不会再搬回海马。
   */
  P._relocate = function _relocate(limit = Infinity) {
    const queue = [];
    for (const s of Object.values(this.sources)) {
      const f = s.fragments[0];
      if (!f || s.copyOf) continue;
      if (!s.region) { s.region = regionFor(f); continue; }
      const product = productRegion(f);
      let want = s.region;
      let rank = 0;
      if (product) { want = product; rank = Infinity; } else if (s.region === 'hippocampus') {
        const c = this._consolidation(s);
        if (c >= CLS.consolidateDays) { want = cortexFor(f); rank = c; }
      }
      if (want !== s.region) queue.push({ s, want, rank });
    }
    const moved = [];
    for (const { s, want } of queue.sort((a, b) => b.rank - a.rank).slice(0, limit)) {
      const fromHippo = s.region === 'hippocampus';
      const home = this._move(s, want);
      if (fromHippo) this._log('巩固', `「${home.title}」巩固了下来，在${REGIONS[want].name}有了长久的一份`, [home.id], { quiet: true });
      moved.push({ from: s.id, to: home.id });
    }
    return moved;
  };

  // ---------- 扣带回：不对劲 ----------

  /** 发出一个“不对劲”：去争舞台，越不对劲越拉人。 */
  P.conflict = function conflict(label, amount) {
    const pull = Math.max(0, Math.min(1, Number(amount) || 0));
    if (!pull) return;
    this.offerStage([{ kind: 'conflict', key: `conflict:${String(label).slice(0, 30)}`, label: `不对劲：${label}`, pull, ids: [] }]);
  };

  const noteAgency = P.noteAgency;
  P.noteAgency = function (name, ok, opts) {
    const r = noteAgency.call(this, name, ok, opts);
    if (Math.abs(r.error) >= AGENCY.surpriseAt) this.conflict(`「${this.me.agency[name].label}」和预想的不一样`, Math.abs(r.error));
    return r;
  };
  const noteKnowing = P._noteKnowing;
  P._noteKnowing = function (text, fok, items) {
    noteKnowing.call(this, text, fok, items);
    const last = this.me.know.last;
    if (fok >= 0.5 && !last.got) this.conflict(`觉得知道「${last.text}」，却想不起来`, fok);
  };
  const checkForesee = P.checkForesee;
  P.checkForesee = function () {
    const done = checkForesee.call(this);
    for (const p of done) if (p.done === 'wrong') this.conflict(`预料落空：${p.say}`, p.sure);
    return done;
  };
  const consequence = P._consequence;
  P._consequence = function (felt) {
    const r = consequence.call(this, felt);
    if (r && r.surprise >= SURPRISE.at) this.conflict('对方的反应和预想的不一样', r.surprise);
    return r;
  };
  /** 想起来的几件里，有被纠正过的和纠正它的同时亮着：它们对不上。 */
  const surface = P.surface;
  P.surface = function (...args) {
    const r = surface.apply(this, args);
    const ids = new Set(r.items.map((i) => i.id));
    const conflicts = [];
    for (const x of this.inhibitions) {
      if (x.kind !== 'correct' || !ids.has(x.from) || !ids.has(x.to)) continue;
      const a = this.sources[x.from];
      const b = this.sources[x.to];
      if (a && b) {
        const label = `「${a.title}」和「${b.title}」对不上`;
        this.conflict(label, Math.min(1, x.strength || 0.5));
        conflicts.push({ from: x.from, to: x.to, label });
      }
    }
    if (conflicts.length) r.conflicts = conflicts;
    return r;
  };

  // ---------- 前额叶：累了最先不灵 ----------

  /** 报告感受。想藏着的难受能压住多少，跟着前额叶的力气（注意力）走：越累越压不住。 */
  P.feel = function feel(changes = {}, { hold = false } = {}) {
    const grip = hold ? HOLD * this.focus() : 0;
    for (const name of EMOTIONS) {
      const delta = Number(changes && changes[name]);
      if (!Number.isFinite(delta) || !delta) continue;
      if (delta > 0) this._stir(name, delta, grip);
      else this.psyche.emotions[name] = round(Math.max(0, this._e(name) + Math.max(-1, delta)));
    }
    return this.psyche.emotions;
  };
}

module.exports = { install };
