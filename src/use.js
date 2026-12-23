// 用中学：一条通用的学习规则，不分学的是梗、说法、知识还是做法。
//
// 一、用就是练（提取练习）：它说出口、写下来的话里用上了某件记忆（和那件记忆有一段对得上），那件就算被认真想起了一次：
//    推迟遗忘、记下这一天用过（够多的日子就练熟，变成“自然就会”）。
// 二、在哪用的就跟哪绑在一起（编码特异性）：用的时候的情境（当时脑子里亮着的那几件）并进这件记忆的情境里，
//    以后碰到相似的情境，它更容易自己冒出来。也记下最近几回是回应什么时用的。
// 三、用了之后的后果：用上的那件被点亮过，留着痕迹，结果好坏照因果那条规则（cause.js）记到它头上。
// 四、看别人用也是接触（观察学习）：对方的话里出现了它记得的说法（包括对方自己反复说的），那件被弱弱地想起一次，
//    也记下“对方在什么时候用”。
// 五、觉得有意思就想试试：听到、看到外面来的东西时它正乐着（喜），这件就带上一股“想试试”的劲儿，
//    走的是和别的欲望一样的路：去争注意力、慢慢淡，用上一次就满足了。一会儿只顾得上一件。
'use strict';

const USE = {
  minShared: 3, // 至少有这么多个两字片段对得上，才算用上了（大约一个四五个字的说法）
  cover: 0.3, // 那件记忆里至少这么大比例在话里出现……
  coverOut: 0.5, // ……或者这句话至少这么大比例来自那件记忆
  heardCover: 0.5, // 对方的话里出现它记得的说法：那件记忆至少这么大比例在里面
  heardStrength: 0.5, // 看别人用，算一次弱提取
  contexts: 4, // 记得最近几回是在什么时候用的
  itchAt: 0.3, // 乐到这个程度，才会对刚听到、看到的东西起“想试试”的劲儿
  itchGapSec: 60, // 一会儿只顾得上一件
  itchChars: 24, // 欲望里记着它的前这么多字
};
const OUTSIDE = new Set(['user', 'image', 'web']); // 外面来的东西；自己想的、自己说的不算

function install(Memory, { tokenize, fragmentTokens, round, CONTEXT }) {
  const P = Memory.prototype;

  /** 这件记忆和这段话对得上多少：共有的片段数、记忆这边被覆盖多少、话这边来自它多少。 */
  function overlap(f, outTokens) {
    const own = fragmentTokens(f);
    if (!own.size || !outTokens.size) return { shared: 0, cover: 0, coverOut: 0 };
    let shared = 0;
    for (const t of own) if (outTokens.has(t)) shared++;
    return { shared, cover: shared / own.size, coverOut: shared / outTokens.size };
  }

  /** 此刻脑子里有的：刚冒出来的、这一轮读过的、当下情境里亮着的、练熟的。 */
  P._inMind = function _inMind() {
    const ids = new Set([...this.primed.keys(), ...this.readThisTurn, ...this._contextNow().keys()]);
    for (const s of Object.values(this.sources)) if (!s.copyOf && this._isSkill(s)) ids.add(s.id);
    return [...ids].map((id) => this.sources[id]).filter((s) => s && !s.copyOf && s.fragments.length);
  };

  /** 这会儿是在回应对方哪句话（一小时内听到的才算）。 */
  P._lastHeard = function _lastHeard() {
    const h = this._heardNow;
    return h && this.clock() - h.at < 3600e3 ? h.text : null;
  };

  /** 把这次的情境并进这件记忆的情境，记下是回应什么时用的。 */
  P._bindUse = function _bindUse(f, who) {
    const ids = this._ctxIds();
    f.ctx = [...new Set([...ids, ...(f.ctx || [])])].slice(0, CONTEXT.keep);
    const about = this._lastHeard();
    f.usedIn = [...(f.usedIn || []), { at: this.clock(), who, about }].slice(-USE.contexts);
  };

  /**
   * 它说出口、写下来的话：用上了哪几件记忆，就各算认真想起一次，并绑上此刻的情境。返回用上的 [{ source, f }]。
   * 只看此刻脑子里有的那些（想不起来的用不上）。
   */
  P.noteUse = function noteUse(text) {
    const out = tokenize(String(text || ''));
    if (!out.size) return [];
    const used = [];
    const fits = (x) => {
      const o = overlap(x, out);
      return o.shared >= USE.minShared && (o.cover >= USE.cover || o.coverOut >= USE.coverOut);
    };
    for (const s of this._inMind()) {
      for (const f of s.fragments) {
        if (!fits(f)) continue;
        this._recollect(f, 1);
        f.uses = (f.uses || 0) + 1;
        this._bindUse(f, 'me');
        this._scratchItch(f);
        used.push({ source: s, f });
      }
    }
    // 刚听来、还没沉淀的东西也能马上用：想试的那股劲儿满足了
    for (const t of this.cache) if (t.itch && fits(t)) this._scratchItch(t);
    for (const s of new Set(used.map((u) => u.source))) this._excite(s);
    return used;
  };

  /** 对方的话里出现了它记得的说法：弱弱地想起一次，记下对方在什么时候用。 */
  P.noteExposure = function noteExposure(text) {
    const out = tokenize(String(text || ''));
    if (!out.size) return [];
    const seen = [];
    for (const s of Object.values(this.sources)) {
      if (s.copyOf) continue;
      for (const f of s.fragments) {
        const o = overlap(f, out);
        if (o.shared < USE.minShared || o.cover < USE.heardCover) continue;
        this._recollect(f, USE.heardStrength);
        this._bindUse(f, 'other');
        seen.push({ source: s, f });
      }
    }
    return seen;
  };

  /** 用上了：想试的那股劲儿满足了。 */
  P._scratchItch = function _scratchItch(x) {
    if (!x.itch) return;
    this.satisfy(x.itch);
    delete x.itch;
  };

  /** 刚听到、看到的外面的东西：它这会儿正乐着，就想找机会试试。 */
  P._maybeItch = function _maybeItch(thought, origin) {
    if (!OUTSIDE.has(origin) || thought.itch || thought.hits > 1) return;
    const delight = this._e('喜');
    if (delight < USE.itchAt) return;
    const now = this.clock();
    if (this._itchAt && now - this._itchAt < USE.itchGapSec * 1000) return;
    const text = `试试「${thought.text.replace(/\s+/g, ' ').slice(0, USE.itchChars)}」`;
    if (!this.desire(text, delight, 1)) return;
    thought.itch = text;
    this._itchAt = now;
  };

  // ---------- 接上 ----------

  const jot = P.jot;
  P.jot = function (text, keywords, options = {}) {
    const t = jot.call(this, text, keywords, options);
    this._maybeItch(t, options.origin);
    return t;
  };
  /** 沉淀时，想试的那股劲儿跟着带进长期记忆。 */
  const plant = P.plant;
  P.plant = function (text, keywords, options = {}) {
    const ids = new Set(options.thoughts || []);
    const itch = ids.size ? (this.cache.find((t) => ids.has(t.id) && t.itch) || {}).itch : null;
    const s = plant.call(this, text, keywords, options);
    if (itch) {
      const f = s.fragments.find((x) => x.text === String(text).trim()) || s.fragments[s.fragments.length - 1];
      if (f) f.itch = itch;
    }
    return s;
  };

  const speak = P.speak;
  P.speak = function (text) {
    const r = speak.call(this, text);
    this.noteUse(text);
    return r;
  };
  const writeNote = P.writeNote;
  P.writeNote = function (args = {}) {
    const r = writeNote.call(this, args);
    this.noteUse(args.text);
    return r;
  };
  const hear = P.hear;
  P.hear = function (message, ...rest) {
    const text = String(message || '').replace(/\s+/g, ' ').trim();
    if (text) this._heardNow = { text: text.slice(0, 40), at: this.clock() };
    this.noteExposure(message);
    return hear.call(this, message, ...rest);
  };
  /** 想起一件用过的事时，顺带知道以前是在什么时候用的、用得怎么样。 */
  const surfaceItem = P._surfaceItem;
  P._surfaceItem = function (source, ...rest) {
    const item = surfaceItem.call(this, source, ...rest);
    if (!item.vivid) return item;
    const f = source.fragments.filter((x) => x.usedIn && x.usedIn.length).sort((a, b) => (b.uses || 0) - (a.uses || 0))[0];
    if (!f) return item;
    const mine = f.usedIn.filter((u) => u.who === 'me');
    const theirs = f.usedIn.filter((u) => u.who === 'other');
    const parts = [];
    if (mine.length) {
      const last = mine[mine.length - 1];
      parts.push(`你用过它 ${f.uses || mine.length} 次${last.about ? `，上次是回「${last.about}」时` : ''}`);
    }
    if (theirs.length) {
      const last = theirs[theirs.length - 1];
      parts.push(`用户也说过类似的${last.about ? `（「${last.about}」）` : ''}`);
    }
    if (parts.length) item.usage = parts.join('；');
    return item;
  };
}

module.exports = { install, USE };
