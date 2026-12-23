// 无聊：注意力挂不上东西时的信号（Eastwood 等 “unengaged mind”；Kurzban 的机会成本说）。
//
// 一、怎么来的：醒着时，看此刻有没有东西“抓住”它：
//    - 正占着舞台的那件拉力多大。同一件占得越久越习惯，抓力越小（习惯化）——同一件事、同一个人说着猜得到的话都算；
//    - 有没有新东西（新奇）、有没有比预料好的事（多巴胺高于基线）、有没有让人一激灵的事（去甲肾上腺素高于基线）。
//    取其中最大的当“被抓住的程度”。低于门槛，无聊按时间一点点长；困、无聊本身、想解闷、利害的缺，不算抓住。
// 二、什么能打断它：一旦被抓住（新东西、意外、真正拉人的事），无聊很快退下去。
// 三、它带来什么（都只是牵引）：
//    - 难受一点、提不起劲（无聊这种情绪本来的样子）；
//    - 想找点新鲜的：一股欲望，和别的欲望一样去争注意力，碰到新东西就满足了；
//    - 注意力松动：正占着舞台的那件惯性变小，更容易被别的拉走；
//    - 时间显得慢。
'use strict';

const { CHEM, chemLevel } = require('./neuro');

const MIN = 60e3;
const HOUR = 60 * MIN;

const BORED = {
  engagedAt: 0.35, // 被抓住到这个程度就不无聊
  perHour: 0.5, // 完全没被抓住时，一小时长这么多（再经过情绪本身的起势）
  habituateHalfMin: 30, // 同一件占着舞台，抓力这么多分钟减半
  reliefHalfMin: 5, // 被抓住之后，无聊这么多分钟退一半
  loosen: 0.6, // 无聊到顶时，正占着那件的惯性少掉这么多
  slowAt: 0.3, // 无聊到这个程度，时间显得慢
  want: '找点新鲜的',
  sameAt: 0.5, // 和上一句这么像，就不算新的刺激
  gapMin: 15, // 两步之间隔得比这还久，是没了知觉
  wantAt: 0.3, // 无聊到这个程度，开始想找点新鲜的
};
const NOT_GRIP = new Set(['body', 'need']); // 困、利害的缺本身不是“被抓住”

function install(Memory, { round, PLASTICITY, tokenize, similarity }) {
  const P = Memory.prototype;

  /** 此刻被抓住的程度（0~1）。 */
  P._engagement = function _engagement(now = this.clock()) {
    const st = this.stage;
    const on = st && st.now;
    let grip = 0;
    if (on && !NOT_GRIP.has(on.kind) && on.key !== 'feel:无聊' && on.key !== `want:${BORED.want}`) {
      grip = (on.pull || 0) * 0.5 ** ((now - (on.freshAt || on.since)) / MIN / BORED.habituateHalfMin);
    }
    const above = (name) => Math.max(0, (chemLevel(this.chem, name, now) - CHEM.base) / CHEM.base);
    const novelty = Math.min(1, this._novelty(now) / PLASTICITY.noveltyMax);
    return round(Math.min(1, Math.max(grip, novelty, above('da'), above('ne'))));
  };

  P._bored = function _bored() {
    return this._e('无聊');
  };

  /** 时间走一步：没被抓住就长，被抓住就退。返回此刻被抓住的程度。 */
  P.boredomStep = function boredomStep({ asleep = false } = {}) {
    const now = this.clock();
    // 心跳半分钟一次；隔得比 BORED.gapMin 还久，是中间没了知觉，那段不算
    const gap = (now - (this.psyche.boredAt || now)) / MIN;
    const hours = gap > BORED.gapMin ? 0 : Math.max(0, gap) / 60;
    this.psyche.boredAt = now;
    if (asleep || !hours) return null;
    const e = this._engagement(now);
    if (e < BORED.engagedAt) {
      this._stir('无聊', BORED.perHour * (1 - e / BORED.engagedAt) * hours);
    } else {
      this.psyche.emotions['无聊'] = round(this._bored() * 0.5 ** (hours * 60 / BORED.reliefHalfMin));
      this.satisfy(BORED.want);
    }
    const b = this._bored();
    if (b >= BORED.wantAt) this.desire(BORED.want, b * hours * 4, 1);
    return e;
  };

  /** 无聊让注意力松动：正占着那件的惯性打折。 */
  P._boredLoosen = function _boredLoosen() {
    return 1 - BORED.loosen * this._bored();
  };

  const stageTick = P.stageTick;
  P.stageTick = function (opts = {}) {
    this.boredomStep(opts);
    return stageTick.call(this, opts);
  };

  /** 对方说了一句和刚才不一样的话：这是新的刺激，习惯化从头算；翻来覆去说差不多的，就接着腻。 */
  const hear = P.hear;
  P.hear = function (message, ...rest) {
    const text = String(message || '').trim();
    const prev = this.psyche.lastHeardText || '';
    const r = hear.call(this, message, ...rest);
    if (text) {
      const fresh = !prev || similarity({ text }, tokenize(prev)) < BORED.sameAt;
      const on = this.stage && this.stage.now;
      if (fresh) this.psyche.heardFreshAt = this.clock();
      // 同样的话就算隔了一阵又被拉回来，也还是那个老刺激
      if (on && on.key === 'heard') on.freshAt = this.psyche.heardFreshAt || this.clock();
      this.psyche.lastHeardText = text.slice(0, 200);
    }
    return r;
  };

  /** 时间显得慢。 */
  const attentionPrompt = P.attentionPrompt;
  P.attentionPrompt = function () {
    const text = attentionPrompt.call(this);
    return this._bored() >= BORED.slowAt ? `${text}\n时间过得很慢。` : text;
  };
}

module.exports = { install, BORED };
