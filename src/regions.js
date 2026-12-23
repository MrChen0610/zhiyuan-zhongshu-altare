// 脑区和细胞活跃度：每个神经元长在某个脑区里，各区管各自的事；用得多的亮，不用的慢慢暗下去。
// 这里只有规则，不规定哪件事最后落在哪。
'use strict';

// 皮层下的几块（海马、杏仁核、纹状体）是天生就有的“原型区”，管的是功能：
// 海马把一次次经历索引起来，杏仁核给要紧的事打上情绪标记、让它记得更牢（自己不存内容），纹状体管习惯和熟练。
// 其余的内容区随经历长出来
const REGIONS = {
  hippocampus: { name: '海马', role: '新的经历', innate: true }, // 快系统：所有新经历先到这里，一次就记住，但存不牢，要靠睡眠转给皮层
  temporal: { name: '颞叶', role: '知识' }, // 慢系统：睡眠里反复回放、巩固下来的经历和读来的东西，总结出的常识
  occipital: { name: '腹侧视觉区', role: '看到的' }, // 慢系统：巩固下来的画面（腹侧视觉通路，从枕叶到颞叶下部）。细节褪得快，大意留得久
  amygdala: { name: '杏仁核', role: '情绪标记', innate: true }, // 不存内容：给要紧的事打标记，调着别处记得多牢
  striatum: { name: '纹状体', role: '习惯', innate: true }, // 练熟、不用想就会的（程序性记忆）
  prefrontal: { name: '前额叶', role: '判断' }, // 心得、看法、还没弄明白的事、巩固下来的自己的想法；也管把注意力拉住、把情绪压住，累了最先不灵
  cingulate: { name: '扣带回', role: '冲突与不确定' }, // 不存内容：想起的事对不上、预料落空、以为知道却想不起来时发出“不对劲”
  medial: { name: '内侧前额叶', role: '自我' }, // 对自己的认识
};
// 以前的名字：小脑管熟练是旧说法，序列和习惯主要靠纹状体
const RENAMED = { cerebellum: 'striatum' };

// near：同一个脑区里的隧道，走起来像短了这么多，所以同类的事想起来快。
// 职责变了：不是把记忆搬过去，而是在新区里长出一份新的，旧的那份慢慢沉默（还在，但很难再被想起，褪得快）。
// 够了的那一觉全都搬，不限件数。新旧之间先留一条粗隧道（老路），新的和新区里最像的几个连得很近
const REGION = { near: 0.7, neighbors: 2, bridgeLength: 3, bridgeWidth: 4, copyFade: 3 };

// 活跃度 0~1：用一次亮一点，不用就按半衰期暗下去。越活跃，越容易被一句话点亮
const VIGOR = { halfLifeDays: 7, read: 0.3, pass: 0.05, seed: 0.3 };

// 快系统和慢系统（互补学习系统，McClelland 等 1995）：新经历先进海马；睡眠里回放、隔开想起的天数够了，才在皮层长出一份，
// 海马那份慢慢沉默。海马里的记忆再怎么想起也牢不过 hippoMaxDays；皮层的没有这个限。
const CLS = { consolidateDays: 3, hippoMaxDays: 90 };
// 看到的画面：细节比别的褪得快这么多倍，大意照常
const VISUAL = { detailFaster: 3 };

/**
 * 加工出来的东西（练熟的、对自己的认识、心得、看法、空缺、总结出的常识）本身就是皮层或纹状体加工的结果，直接在那里；
 * 别的都是一次经历。情绪不决定位置：它是打在记忆上的标记。
 */
function productRegion(f) {
  if (!f) return null;
  if (f.skill) return 'striatum';
  if (f.kind === 'self') return 'medial';
  if (f.kind === 'lesson' || f.kind === 'belief') return 'prefrontal';
  if (f.kind === 'gap') return f.open ? 'prefrontal' : 'temporal';
  if (f.semantic) return 'temporal';
  return null;
}

/** 一段经历巩固下来以后，在皮层哪块长出新的一份：看到的去视觉区，自己想的去前额叶，别的去颞叶。 */
function cortexFor(f) {
  if (f.origin === 'image') return 'occipital';
  if (f.origin === 'self') return 'prefrontal';
  return 'temporal';
}

/** 新来的东西落在哪：加工出来的在加工它的地方，经历一律先进海马。 */
function regionFor(f, current = null) {
  if (!f) return current || 'hippocampus';
  return productRegion(f) || 'hippocampus';
}

module.exports = { REGIONS, REGION, RENAMED, VIGOR, CLS, VISUAL, regionFor, productRegion, cortexFor };
