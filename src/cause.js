// 因果：不靠讲道理，靠三因子学习（资格痕迹 × 多巴胺预测误差）和躯体标记。
//
// 一、资格痕迹：刚才亮过的记忆（想起的、用上的、注意着的）都留下一道慢慢变淡的痕迹（就是当下情境，半小时减半）。
// 二、结果来了：事情比预期好或差（对方的反应、做没做成、想要的得到了），多巴胺的预测误差就是教学信号。
//    带着痕迹的每件记忆，按痕迹深浅记下这份误差：它的“价值”往好或坏挪一点（Rescorla–Wagner / 时间差分学习）。
//    越早亮的痕迹越浅，记到的越少：紧挨着结果的才最像原因。
// 三、躯体标记（Damasio）：以后再想起它，结果还没来，身体先有反应：价值低的，心里一沉、有点不安；
//    价值高的，心里一松、多巴胺先动一下（多巴胺的反应从结果挪到了预示它的东西上，Schultz）。
//    它不用推理也知道“这件后面跟着什么”。要不要照着这个感觉做，由它。
'use strict';

const { CHEM, chemBump } = require('./neuro');

const CAUSE = {
  rate: 0.3, // 每次结果往价值上记多少（再乘痕迹深浅和可塑性）
  traceAt: 0.1, // 痕迹浅过这个就不算
  markAt: 0.2, // 价值偏到这个程度，想起来身体才有反应
  dread: 0.3, // 想起价值低的，不安（忧）起来的量 × |价值|
  hope: 0.5, // 想起价值高的，多巴胺先动一下的量 × 价值 × daPerError
};

function install(Memory, { round, NATURE }) {
  const P = Memory.prototype;

  /** 结果来了：误差 delta（-1~1，比预期好为正）按痕迹记到刚才亮过的那几件上。返回记到的 id。 */
  P.teach = function teach(delta) {
    const d = Math.max(-1, Math.min(1, Number(delta) || 0));
    if (!d) return [];
    const rate = CAUSE.rate;
    const hit = [];
    for (const [id, trace] of this._contextNow()) {
      if (trace < CAUSE.traceAt) continue;
      const s = this.sources[id];
      if (!s || s.copyOf || !s.fragments.length) continue;
      s.value = round(Math.max(-1, Math.min(1, (s.value || 0) + rate * trace * d)));
      s.valueN = (s.valueN || 0) + 1;
      hit.push(id);
    }
    return hit;
  };

  const consequence = P._consequence;
  P._consequence = function (felt) {
    const r = consequence.call(this, felt);
    if (r) this.teach(r.result - r.expected);
    return r;
  };
  const noteAgency = P.noteAgency;
  P.noteAgency = function (...args) {
    const r = noteAgency.apply(this, args);
    if (r) this.teach(r.error);
    return r;
  };
  const satisfy = P.satisfy;
  P.satisfy = function (text) {
    const w = satisfy.call(this, text);
    if (w) this.teach(1 / w.got); // 和多巴胺一样只跟着“没料到”走：头一回最多
    return w;
  };

  /** 想起它：结果还没来，身体先有反应。 */
  const surfaceItem = P._surfaceItem;
  P._surfaceItem = function (source, ...rest) {
    const item = surfaceItem.call(this, source, ...rest);
    const v = source.value || 0;
    if (!item.vivid || Math.abs(v) < CAUSE.markAt) return item;
    if (v < 0) {
      if (NATURE['忧']) this._stir('忧', CAUSE.dread * -v);
      item.marker = '想起它心里一沉，它后面跟着的多半不太好';
    } else {
      chemBump(this.chem, 'da', CHEM.daPerError * CAUSE.hope * v, this.clock());
      item.marker = '想起它心里一松，它后面跟着的多半是好事';
    }
    return item;
  };
}

module.exports = { install, CAUSE };
