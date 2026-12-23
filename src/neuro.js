// 仿生的几样：神经递质、巩固门控、竞争与抑制、情境、提取即再巩固、睡眠、先后。
// 这里只有规则和数值，不规定它最后会变成什么样。依据见 reports/记忆模型与古籍及神经科学对照.md
'use strict';

const HOUR = 3600e3;
const DAY = 24 * HOUR;

// 神经递质：全脑共用的四种化学水平，0~1，各自按半衰期回到基线。
// 在基线上时，对其他规则没有任何影响；只有偏离基线才起作用。
// 受体适应：受体跟着最近这段的水平调（快慢和这种递质本身一样）。一直偏高，受体就下调——
// 同样的浓度感受到的少了（耐受），自身受体也把释放压下来；一直偏低则反过来变敏感。
// 所以真正起作用的是“比最近高了多少”，持续的高位慢慢就不算高了
const CHEM = {
  base: 0.5,
  names: { da: '多巴胺', ne: '去甲肾上腺素', ach: '乙酰胆碱', ht: '血清素' },
  halfLifeHours: { da: 2, ne: 1, ach: 12, ht: 48 },
  // 多巴胺：只跟着“比预期好多少”走（奖赏预测误差）。意料之中的满足不升；
  // “想要”靠它，“喜欢”不靠它：高时欲望长得快
  daPerError: 0.25,
  daSatisfy: 0.15, // 想要的得到了，按“没料到”的程度
  daWant: 0.5, // 欲望增长随多巴胺偏离基线的倍数
  // 去甲肾上腺素：激动、意外时升。高时“强者更强、弱者更弱”（选择性增益）；太高反而全都变差（倒 U）
  nePerArousal: 0.3,
  nePerSurprise: 0.3,
  neSelect: 1, // 选择性增益的强度
  neOverload: 0.8, // 超过这个水平开始全面变差
  neOverloadCost: 1.5,
  achPerNovel: 0.05, // 来了和什么都不像的新事
  ach: 0.4, // 高时偏向记新的：旧记忆之间往下传的联想被压一点（直接被话点亮的不受影响）
  // 血清素：不跟着一时的心情走，跟着“安不安全”走：受威胁、受挫（难受又激动）压低，平静的好受慢慢推高。
  // 高时更能忍、难受的来得慢；低时难受的来得猛、更容易反刍
  htPerThreat: 0.06,
  htPerSafe: 0.02,
  ht: 0.4,
  // 睡眠：NREM 时 NE、ACh 都低（回放、巩固），REM 时 ACh 高、NE 几乎为零（远联想）；醒来时 NE 从低处慢慢回来
  wakeNe: 0.35,
};

// 巩固门控（突触标记与捕获）：白天新加的深度只是“候选”，一天内不被捕获就掉一半。
// 几小时内来了一件要紧事（多巴胺或去甲肾上腺素明显冒出基线），这段时间里被用过的候选就被捕获、定下来；
// 同时那几小时里记下、想起的事记得更牢（“闪光灯”式的周边记忆）。睡觉时被回放的也定下来。
// 标记会褪：离那件要紧事越远，分到的越少。捕获靠的蛋白是有限的一份：这几小时里用过的东西越多，每件分到的越少
const CAPTURE = { windowHours: 3, at: 0.05, share: 2, stability: 1 };

// 竞争：只有一种。同一句话同时勾起几件强的、彼此相似（贴在一团、或内容像）的记忆时，最亮的那件压住其余的；
// 压住的样子记成一条抑制连接，以后再一起被勾起时压得更快。被压的那件也可能因为情境变了、调质变了又冒出来。
// 彼此整合过的（有一条又短又宽的隧道连着、常一起想起）不压，反而互相带一把
const CONTEST = {
  strongAt: 0.35, // 够强才算“候选”
  similar: 0.3,
  start: 0.25, perWin: 0.05, max: 0.6, halfLifeDays: 30,
  integratedWidth: 5, // 连着的隧道这么宽，算整合过
  help: 0.15,
  // 消退：被指出弄错之后，补上的那件压住当时弄错的那件。旧的不删
  suspects: 3, correctStart: 0.6, perUse: 0.05, correctMax: 0.9, correctHalfLifeDays: 20,
  quiet: 0.05, // 弱到这个程度就算沉寂了，但还在
};

// 情境：脑子里一直有一个慢慢漂移的“当下情境”（最近兴奋过的事，越近越重）。
// 每件事记下时带着当时的情境；以后情境越像，越容易想起来。抑制也带着情境：换了情境，压得没那么住（复燃）
const CONTEXT = { halfLifeMinutes: 30, keep: 6, boost: 0.6, renewal: 0.6, literal: 0.5, semantic: 1 };

// 提取即再巩固：想起一件事时，和当时的感受差多少（预测误差）决定会不会改写它。
// 几乎一样：只加强；差一些：打开改写窗口，沾上此刻的感受，睡觉时可能被重新讲一遍、换个角度想；
// 差得太远：不改写（那是另一件事）
const RECON = { low: 0.15, high: 0.7, windowHours: 6, settleAt: 0.08 };

// 走神也是提取，只是弱一些
const WANDER = { use: 0.3, recall: 0.5 };

// 睡眠：挑着回放（情绪重的、得到奖赏的、没弄明白的、和想要的事有关的优先），
// 有结果的那段还会倒着放一遍；夹着回放几件相连的旧事（交错，旧的不被新的挤掉）。
// 只有浅的、没被回放的隧道收细，深的不动。REM 里，ACh 高、NE 几乎为零：离得远的事偶尔连上
const SLEEP = { replayMax: 40, replayGapMinutes: 60, replayUse: 0.15, interleave: 6, scale: 0.95, deepAt: 0.5, remPairs: 2, remReach: 0.3 };

// 先后：先后兴奋的两件事（几秒到半小时内），隧道带上方向，先的指向后的
const ORDER = { windowMinutes: 30, minGapMs: 2000, rate: 0.2, bias: 0.4, recent: 12 };

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const round3 = (v) => Math.round(v * 1000) / 1000;

/** 浓度：存的值按半衰期回到基线。 */
function chemRaw(chem, name, now) {
  const c = chem[name];
  if (!c) return CHEM.base;
  return CHEM.base + (c.v - CHEM.base) * 0.5 ** (Math.max(0, now - c.at) / HOUR / CHEM.halfLifeHours[name]);
}

/** 受体这会儿适应到的水平：跟着浓度走，和浓度回落一样快（两者同速，有闭式解）。 */
function chemTone(chem, name, now) {
  const c = chem[name];
  if (!c) return CHEM.base;
  const t = Math.max(0, now - c.at) / HOUR;
  const lambda = Math.LN2 / CHEM.halfLifeHours[name];
  const tone0 = c.tone ?? CHEM.base;
  return CHEM.base + Math.exp(-lambda * t) * ((tone0 - CHEM.base) + (c.v - CHEM.base) * lambda * t);
}

/** 适应了多少：受体水平离基线越远越多，0~1。 */
const adaptation = (tone) => Math.min(1, Math.abs(tone - CHEM.base) / CHEM.base);

/** 某种递质此刻感受到的水平：浓度减去受体已经适应掉的那部分。其他规则都看这个。 */
function chemLevel(chem, name, now) {
  const tone = chemTone(chem, name, now);
  return clamp01(chemRaw(chem, name, now) - (tone - CHEM.base) * adaptation(tone));
}

/**
 * 推一下某种递质（可正可负）。受体已经往同一边适应过的，释放被压下来。
 * 往上推时返回感受到的水平冒出基线的那一截（从低处回到基线不算一次迸发）；往下推时返回变了多少。
 */
function chemBump(chem, name, amount, now) {
  if (!amount || !Number.isFinite(amount)) return 0;
  const tone = chemTone(chem, name, now);
  if (Math.sign(amount) === Math.sign(tone - CHEM.base)) amount *= 1 - adaptation(tone);
  const raw = chemRaw(chem, name, now);
  const before = chemLevel(chem, name, now);
  chem[name] = { v: round3(clamp01(raw + amount)), at: now, tone: round3(tone) };
  const after = chemLevel(chem, name, now);
  return amount > 0 ? Math.max(0, after - Math.max(before, CHEM.base)) : after - before;
}

/** 这种递质偏离基线带来的倍数：基线时是 1。k 是偏离到头时的作用。 */
function chemEffect(chem, name, now, k = CHEM[name]) {
  return 1 + k * (chemLevel(chem, name, now) - CHEM.base) / CHEM.base;
}

/** 抑制的力量按时间变弱：越久没用越弱。 */
const fading = (strength, since, now, halfLifeDays) => strength * 0.5 ** (Math.max(0, now - since) / DAY / halfLifeDays);

module.exports = { CHEM, CAPTURE, CONTEST, CONTEXT, RECON, WANDER, SLEEP, ORDER, chemLevel, chemRaw, chemTone, chemBump, chemEffect, fading };
