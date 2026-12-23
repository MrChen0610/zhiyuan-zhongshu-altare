// 情绪的天性：每种情绪来得多快、留得多久、和谁互相牵制、混在一起成了什么。
// 这里只有规则，不规定它最后会是什么心情。
'use strict';

// 七情，加上和自己、和别人有关的情绪
const BASIC = ['喜', '怒', '忧', '思', '悲', '恐', '惊'];
const SOCIAL = ['羞愧', '内疚', '自豪', '感激', '孤单', '无聊'];
const EMOTIONS = [...BASIC, ...SOCIAL];

// v：好受（+）还是难受（-）。onset：一次变化真正起效多少，来得慢的打折扣。
// keep：每聊完一轮留下多少。half：按真实时间多少小时减半。
// 一种情绪留多久，不给它写死一个时长：大家退得一样快（惊除外，它本来就是一闪），
// 留得久是因为那件事要紧（越在乎退得越慢）、又被一再想起（反刍、想起带情绪的往事会重新唤起）
const NATURE = {
  喜: { v: 1, onset: 0.9 },
  怒: { v: -0.7, onset: 0.9 },
  忧: { v: -0.6, onset: 0.6 },
  思: { v: 0, onset: 0.7 },
  悲: { v: -1, onset: 0.6 },
  恐: { v: -0.8, onset: 0.9 },
  惊: { v: 0, onset: 1, keep: 0.3, half: 0.5 },
  羞愧: { v: -0.6, onset: 0.9 },
  内疚: { v: -0.7, onset: 0.6 },
  自豪: { v: 0.8, onset: 0.8 },
  感激: { v: 0.8, onset: 0.7 },
  孤单: { v: -0.6, onset: 0.5 },
  无聊: { v: -0.3, onset: 0.6 },
};
// 共同的退去速度；要紧的事退得慢：half × (1 + 在乎 × slowByCare)
const FADE_EMOTION = { keep: 0.7, half: 4, slowByCare: 3 };
for (const n of Object.keys(NATURE)) NATURE[n] = { keep: FADE_EMOTION.keep, half: FADE_EMOTION.half, ...NATURE[n] };

// 一种情绪升起时，把另一种冲淡它升起量的这个比例。只冲淡一部分（最多冲掉对方现有的 DAMPEN_MAX_SHARE），所以悲喜可以同时在
const DAMPEN = [
  ['喜', '悲', 0.5], ['喜', '忧', 0.5], ['喜', '孤单', 0.6], ['悲', '喜', 0.4], ['忧', '喜', 0.3],
  ['恐', '思', 0.5], ['恐', '喜', 0.3], ['怒', '恐', 0.3], ['感激', '怒', 0.5],
  ['惊', '无聊', 0.8], ['思', '无聊', 0.5], ['自豪', '羞愧', 0.4], ['羞愧', '自豪', 0.4],
];

const DAMPEN_MAX_SHARE = 0.5;

// 两种感受同时都在 BLEND_AT 以上：就是“又……又……”。混成什么细腻的感受由它自己说，不查表
const BLEND_AT = 0.2;

// 记忆里带的情绪会自己淡：难受的比好受的淡得快（褪色情感偏差），按真实时间
const AFFECT = { posHalfDays: 60, negHalfDays: 25, drop: 0.03 };

// 心境：情绪留下的慢底色，-1 到 1。每次情绪起伏推它一点，自己慢慢回到平和，睡一觉缓和一些
const MOOD = { impulse: 0.15, halfLifeHours: 36, sleepEase: 0.7, congruence: 0.5 };

// 压着的情绪：它决定不流露的难受，积在心里，慢慢才散；多了会漏出来
const PENT = { negative: ['怒', '悲', '忧', '恐', '羞愧', '内疚', '孤单'], maxHold: 0.7, halfLifeHours: 72, leakAt: 0.4, leakChance: 0.3, leakShare: 0.6 };

// 反刍：忧和悲加起来到这个程度，空闲时会一遍遍想同一件难受的事；听到别的话题有一半机会被打断。
// 血清素低时门槛更低。反刍耗神（“怵惕思虑者则伤神”），也慢慢压低血清素
const RUMINATE = { from: 0.3, breakChance: 0.5, strain: 0.04, ht: 0.02 };

// 想起一段带情绪的记忆，那份情绪被重新唤起这个比例
const REEVOKE = 0.1;

module.exports = { BASIC, SOCIAL, EMOTIONS, NATURE, FADE_EMOTION, DAMPEN, DAMPEN_MAX_SHARE, BLEND_AT, AFFECT, MOOD, PENT, RUMINATE, REEVOKE };
