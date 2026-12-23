// 学习和成长：从后果里学、看法随证据改、意外学得最深、知道自己不知道、认识自己。
// 这里只有规则，不规定它最后会学成什么样。
'use strict';

// 学来的东西也是神经元，各是一种
const KINDS = { lesson: '心得', belief: '信念', gap: '空缺', self: '自我' };

// 新奇感：一下子来了很多和什么都不像的新东西，会短暂升高，慢慢回落。它不会变老
const PLASTICITY = {
  noveltyPerSprout: 0.05, noveltyHalfLifeHours: 12, noveltyMax: 0.5,
};

// 它这一句是怎么做的：从说话的样子和这一轮用过的工具看出来。规则很粗，会看错
const ACTS = [
  { tag: 'short', name: '简短地回答', test: (t) => t.length > 0 && t.length < 80 },
  { tag: 'medium', name: '不长不短地回答', test: (t) => t.length >= 80 && t.length <= 400 },
  { tag: 'long', name: '长篇详细地回答', test: (t) => t.length > 400 },
  { tag: 'ask', name: '反问用户', test: (t) => /[？?]/.test(t.slice(-40)) },
  { tag: 'list', name: '分条列点', test: (t) => /^\s*(\d+[.、)]|[-•*])\s/m.test(t) },
  { tag: 'code', name: '贴代码', test: (t) => t.includes('```') },
  { tag: 'sorry', name: '道歉', test: (t) => /抱歉|对不起|不好意思/.test(t) },
  { tag: 'joke', name: '开玩笑、语气轻松', test: (t) => /哈哈|嘿嘿|嘻嘻|😄|😂/.test(t) },
  { tag: 'empathy', name: '先共情安慰', test: (t) => /抱抱|摸摸|辛苦了|别难过|理解你|换我也|确实委屈|太不容易|心疼/.test(t) },
  { tag: 'advise', name: '给建议、讲道理', test: (t) => /建议|你可以|不如|其实应该|试试看|第一步|关键在于|按理说/.test(t) },
  { tag: 'tease', name: '打趣、接梗', test: (t) => /笑死|离谱|懂了懂了|好家伙|绷不住|真有你的|不愧是你/.test(t) },
  { tag: 'feelings', name: '说出自己的感受', test: (t) => /我(?:有点|好|很|挺|也)?(?:开心|高兴|难过|生气|害怕|想你|委屈|孤单|感动|不安)/.test(t) },
  { tag: 'unsure', name: '承认自己记不清、不确定', test: (t) => /记不清|不太确定|不确定|不记得|想不起来|不知道/.test(t) },
  { tag: 'recall', name: '先去翻记忆', tools: ['recall', 'read_source'] },
  { tag: 'web', name: '上网查', tools: ['web_search', 'deep_search', 'read_page', 'image_search', 'view_image'] },
  { tag: 'draw', name: '画画', tools: ['draw', 'paint'] },
  { tag: 'silent', name: '已读不回', tools: ['no_reply'] },
];

// 用户下一句的反应算作这次做法的后果：+1 最好，-1 最糟。没有这些反应就什么也学不到
// 后果：用户的反应让它实际好受（+）还是难受（-），乘 scale。好坏不是规定的
const OUTCOMES = { scale: 2 };
// 用户说它弄错了：这是一件事实（留下一个“还不知道”），不规定它该为此有什么感受
const CORRECTED = /你(又)?(忘了|记错|说错|搞错|弄错|错了|骗我)|不对|不是这样/;

// 心得：每种做法有一个“预期后果”，每次实际后果按差值修正它（差得越多改得越多）。
// 预期够明确、试过够多次、分在好几天，睡觉时才长成一条心得；预期又回到模糊，心得就不灵了
const LESSON = { rate: 0.3, at: 0.5, uses: 3, days: 2, fadeAt: 0.25, windowHours: 6, evidence: 6, perSleep: 3, listed: 12 };

// 意外：实际后果和预期差得越多（0~1），越惊讶、越好奇，这件事记得越牢
const SURPRISE = { at: 0.3, 惊: 0.3, 思: 0.2, stability: 1, activity: 0.5 };

// 信念：一个判断加一个把握度。符合的证据把把握往 1 推，相反的往 0 推，推多少看差多少；
// 越确信的事被推翻越吃惊。把握低到 doubtAt 就动摇了，高回 trustAt 才重新信
const BELIEF = { start: 0.3, rate: 0.25, doubtAt: 0.15, trustAt: 0.3, shake: 0.4, sameAt: 0.5, listed: 12 };

// 空缺：被问住了、承认不知道、被指出弄错了，留下一个“还不知道”的神经元。
// 它让人好奇，空闲时更容易想到它；之后新记下的事和它足够像，就算补上了。两周没补上就不再惦记
const GAP = { curious: 0.1, fillAt: 0.3, keepDays: 14, listed: 6, driftPull: 2 };

// 自我：被别人说成什么样、自己说过自己什么样，睡觉时沉淀成“我是……”。和已有的像就算又印证了一次
const SELF = { start: 0.4, rate: 0.2, perSleep: 2, sameAt: 0.5, heard: 20, listed: 8 };
const SELF_HEARD = /你(?:真|很|太|好|挺|是个|就是个|一点都不|一点也不|不够|总是|老是|怎么这么)([^，。！？,.!?\s]{1,10})/g;
const SELF_SAID = /我(?:是个|就是|其实是|一直|总是|喜欢|不喜欢|讨厌|害怕|觉得自己|好像有点)[^，。！？,.!?\n]{1,20}/g;

module.exports = { CORRECTED, KINDS, PLASTICITY, ACTS, OUTCOMES, LESSON, SURPRISE, BELIEF, GAP, SELF, SELF_HEARD, SELF_SAID };
