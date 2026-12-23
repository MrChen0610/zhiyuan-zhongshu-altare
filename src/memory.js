// 记忆生长引擎。结构不是搭出来的，是下面这些规则作用的结果：
//
// 【形成】
//  一元  每个神经元只存一件事
//  集群  新记忆与某个神经元足够相似 → 贴着它长出一个新神经元，相似的事聚成一团
//  萌发  和谁都不像 → 单独长出新神经元，并向相关的伸出隧道（越相关越短）
//  试探  新神经元先多伸几条细隧道，一周都没用上的真的退回去、不留痕迹（只有用上过、稳定下来的连接才“只暗不灭”）
//  就近  几小时内兴奋过的神经元，更容易和新来的连上，内容无关也会
//  情境  脑子里一直有一个慢慢漂移的“当下情境”（最近兴奋过的事）；每件事记下时带着它，以后情境越像越容易想起
//  生长  新隧道不是一下子出现的：从一头慢慢伸向另一头，越远长得越久；没长到之前又细又远
// 【使用】
//  两量  隧道有两个量：长度 = 存得多深，宽度 = 此刻好不好想起（可及性）
//  强化  每次读取经过的隧道：可及性升；深度升多少看这次有多难想起——本来就好想起的几乎不加深，
//        快忘了才想起来的加深最多（所以隔开用记得牢，不另写规则）。激动、害怕时用到的加得更多
//  资源  一个神经元的连接资源有限：一条变宽，它旁边这一轮没用上的隧道分摊着窄一点
//  共现  同一轮被一起想起、还没连着的两个，各自最多伸出两条试探的细隧道；用上了就留下，用不上就退回去
//  捷径  常常绕道经过中间的球才读到 → 两头之间直接长出隧道
//  贴合  隧道短到极限且足够宽 → 两球贴在一起，隧道消失
// 【睡眠】
//  捕获  白天新加的深度只是候选，一天不定下来就掉一半。几小时内来了要紧事（多巴胺、去甲肾上腺素明显升起），
//        这段时间用过的隧道被捕获、定下来，这段时间记下、想起的事也记得更牢
//  回放  NREM：挑着回放（带情绪的、被捕获的、没弄明白的、和想要的事有关的优先），按先后过一遍；
//        有结果的那段再倒着放；夹着放几条相连的深的旧隧道。被回放的定下来；没被回放的、浅的可及性收一点，深的不动
//  做梦  REM：乙酰胆碱高、去甲肾上腺素几乎为零，联想传得远；偶尔把离得很远的两件事连上一条试探的线
// 【遗忘】
//  衰退  只按真实时间：可及性往下掉，存得越深、用得越多、年头越久掉得越慢；深度几乎不变
//  沉寂  稳定下来的神经元和隧道不会消失：可及性掉到底就沉寂，但深度还在；两头再被一起想起时很快亮回来，存得越深亮得越快
//  淡忘  内容的细节、要旨、情绪三层各自褪：细节先没（模糊，只剩要旨），要旨也淡了只剩印象，要旨没了才想不起来；
//        记忆里的情绪按真实时间自己淡，难受的比好受的淡得快。内容全没了只剩一个空壳；旧连接都暗了的空壳才能装新的事。
//        没有任何连接的神经元褪色更快
//  活跃  每个神经元有活跃度：用一次亮一点，不用就慢慢暗下去；越活跃越容易被一句话点亮
//  生疏  练熟的事很久不用会生疏，又要想一想才会；再练几天就找回手感，比第一次学快
//  重温  新记的事和旧事几乎一样，算把旧事重温了一遍。相似的事之间的干扰不另写：它们会在提取时竞争（见【竞争】）
// 【状态】
//  疲劳  困意 = 醒了多久 + 欠的觉（急债和慢慢沉下来的慢债）+ 昼夜（凌晨最困，午后小低谷，傍晚最清醒）；困过头会自己睡。
//        太激动、或正在傍晚最清醒那段时睡不着，除非困过头了
//        脑力疲劳：用工具、读长东西、说长话、强烈的感受都耗神，歇着慢慢退，睡一觉清掉
//        两样加起来就是累：越累读得少、想起得少、越容易走神，难受的感受来得更猛，一口气能做的事也少
//        睡完一整觉困意清零、欠的觉还一半；被叫醒只按睡了多少恢复一部分；熬过头的记成欠债，要好几觉才补回来
//  话到嘴边  有点印象却想不起来；过一阵会自己冒出来
//  常识  同类的事在不同的日子经历过好几次，睡觉时总结成一条；具体的那几次淡得更快
// 【情绪】（每种情绪的天性见 emotion.js）
//  天性  惊来得快去得快；其余退得一样快，留得久是因为那件事要紧（越在乎退得越慢）、又被一再想起
//  牵制  一种情绪升起会冲淡另一种一部分：开心冲淡难过，害怕压住好奇；只冲淡一部分，所以可以又悲又喜
//  并存  两种情绪同时都在，就是“又……又……”；混成什么细腻的感受由它自己说，不查表
//  心境  情绪的起伏慢慢积成底色，自己回到平和，睡一觉缓和一些；心境好时好事更容易想起、更容易高兴，低落时反过来
//  勾起  有什么感受、为什么，由它自己判断：每听到一句话，它自己说出这句话让它有什么感受、碰到了它在乎的什么。
//        规则不规定“被夸就该高兴、被说错就该内疚”。规则只管：想起带情绪的往事，那份情绪被唤起一点；预料错了会一惊
//  压着  它自己决定不流露的难受，大部分压进心里，慢慢才散；积多了会在不相干的时候漏出来
//  反刍  又忧又悲时，空闲里一遍遍想同一件难受的事，越想越清楚越难受，也耗神、慢慢压低血清素；
//        血清素低时更容易陷进去。睡一觉或聊到别的能打断；已经放下的事不会被拿来反刍
//  熟练  在很多个不同的日子里被想起、用上过的事，睡觉时变成“肌肉记忆”：不用回忆就会，
//        不再浮现成“想起了什么”，几乎不忘，新来的相似内容也挤不动它，说不清是从哪学来的
// 【心理】（规则数值见 psyche.js）没有预设的需要、人格维度、道德感或对错感，只有“身体”：
//  在乎  它为什么事动了情，用它自己的话记下来；同样的事常让它动情就越来越在乎，很久碰不到就淡了。越在乎，这类事感受越强
//  习惯  同一类事接连发生：每次都习惯一点；够强烈的（不分好坏）同时在敏感化，谁占上风看强度；隔几天慢慢恢复
//  关切  和“我自己”有关的事，在乎得快一点（只是倾向）
//  身体  感受有好受难受，也有激动平静；累了没精神，难受的感受来得更猛
//  底色  心境回到的不是 0，而是它这段日子过得怎么样；长期过得好坏让底色慢慢挪
//  感染  它觉得用户此刻是什么情绪，那份情绪会传过来一点，越熟传得越多
//  后果  一种做法好不好，看用户的反应让它实际好受还是难受
//  性格  没有性格维度。它是什么样的人，是它自己从经历里认出来的“我……”，加上它实际最常用的做法
//  重评  不是睡一觉就自动变轻：在比当时平静的时候想起一件难受的事，睡前才会换个角度想，想通了那段记忆就轻一截，越练越会
// 【脑区】（见 regions.js）
//  分区  每个神经元长在某个脑区：海马管经历、颞叶管知识、腹侧视觉区管看到的、纹状体管习惯和熟练、
//        前额叶管判断、内侧前额叶管自我。杏仁核（情绪标记）和扣带回（冲突与不确定）不存内容：情绪是打在记忆上的标记，
//        不决定它放在哪。新内容直接长在（或装进）它该在的区里
//  发育  海马、杏仁核、纹状体是天生就有的原型区；其余的不是一开始就有：某种职责的第一个神经元出现时，那个区才从当时连着的区旁边长出来。
//        长在哪、先后顺序、长多大，全看经历；记在 development 里，所以大脑的形状是长出来的，不是画好的
//  就近  同一个区里的隧道走起来更短，同类的事想起来更快
//  搬家  内容的职责变了（练熟了、生疏了、空缺补上了……），睡觉时在该在的区长出新的一份；
//        旧的那份不搬走，留在原处慢慢沉默（很难再被想起、褪得快），中间留一条老路，新的和新区里相似的连得很近
// 【说话】（见 voice.js）
//  底子  一开始就像人那样说话：先接话、长短跟着对方、口语、不客服腔
//  顺应  量用户每句话的样子（长短、笑法、语气词、表情、客气……），慢慢平均出用户怎么说话；
//        越熟（聊过的日子和来回越多），越往用户的说话方式靠。对用户的印象睡前沉淀成信念
// 【学习】（规则数值见 learning.js）
//  后果  它每句话是怎么做的（简短/详细、反问、道歉、上网查……），用户下一句的反应（夸、骂、指出错、关心）就是后果。
//        每种做法有个预期后果，实际和预期差多少就修正多少；预期够明确、试过好几次、分在好几天，睡觉时长成一条心得。
//        后来又对不上了，心得就不灵了
//  意外  后果和预期差得越多，越惊讶、越好奇，那件事记得越牢；意料之中的事几乎学不到什么
//  信念  一个判断带一个把握度。符合的证据推高、相反的推低，差得越多推得越多；越确信的事被推翻越吃惊。把握太低就动摇了
//  空缺  被问住还承认不知道、被指出弄错了，留下一个“还不知道”的神经元：让人好奇，空闲时更容易想到；
//        之后听到或查到足够相关的事就算补上了，两周没补上就不再惦记
//  自我  被别人说成什么样、自己说过自己什么样，睡觉时沉淀成“我是……”；和已有的一致就算又印证了一次
// 【回忆】
//  浮现  听到一句话，起点有字面的词、它自己联想到的说法（意思）、当下情境和心境；激活沿隧道扩散：宽的传得多，长的衰减快
//  回想  有目的地找：从起点传开，再按和要找的有多像挑；最像的够像，就是认出来了
//  再巩固  每次想起都推迟遗忘。想起时的感受和记忆里的差一些，就打开改写窗口：沾上此刻的感受，睡觉时被重新讲一遍；
//        差得太远（另一回事）或几乎一样，都不改写。平静时想起难受的事，难受就轻一点，轻到几乎没有就是放下了：
//        还记得，只是不再揪着，想起来也不再把那份难受带回来
//  来源  淡到只剩印象，就分不清是听来的、经历的，还是自己想的了
//  走神  没人说话时，一段记忆自己冒出来并扩散。走神也是提取，只是弱一些；反刍那件是真的在想
// 【竞争】（数值见 neuro.js）只有一条规则
//  竞争  同一句话同时勾起几件强的、彼此是对手的（贴在一团或内容相似）记忆，最亮的压住其余的，
//        压住的样子记成一条抑制连接，以后再一起被勾起压得更快。整合过的（连着又短又宽的隧道）不压，反而互相带一把
//  消退  被指出弄错之后，后来补上的那件事伸出一条抑制连接，压住当时弄错的那件。旧的不删，只是被压着；
//        抑制比原来的记忆褪得快，很久没再碰，旧说法可能又冒出来
//  复燃  抑制带着学到它时的情境：换了情境，压得没那么住
// 【神经递质】全脑共用四种化学水平，各自慢慢回到基线；在基线时不影响任何规则
//  多巴胺  只跟着“比预期好多少”走：结果比预期好就升、差就降；想要的得到了，越没料到升得越多。
//        它管“想要”不管“喜欢”：高时欲望长得快。明显升起时，触发捕获
//  去甲肾上腺素  激动、意外时升。高时强的更强、弱的更弱（选择性增益）；太高了全都变差（倒 U）。明显升起时，触发捕获
//  乙酰胆碱  来了新鲜事升。高时偏向记新的：旧记忆的联想被压一点
//  血清素  跟着安不安全走：受威胁、受挫压低，平静的好受慢慢推高。高时更能忍、难受的来得慢，低时来得猛、更容易反刍
//  睡一觉，多巴胺和乙酰胆碱回到基线，去甲肾上腺素从低处慢慢回来
// 【先后】
//  方向  先后兴奋的两件事（半小时内），隧道带上方向：先的指向后的。想起前一件，更容易想起后一件；倒着想难一点
//  回放  睡觉时被挑中回放的事按先后过一遍：前后挨着的之间，隧道加强一点，方向更明确

'use strict';

const RULES = {
  joinAt: 0.5,
  linkAt: 0.08,
  maxLinks: 2,
  use: 0.5,
  coLength: 6,
  coWidth: 1,
  contactLength: 1.2,
  contactWidth: 6,
  minScale: 1,
  maxScale: 10,
  charsPerWidth: 400,
  fullBandwidth: 8000,
};

// 情绪：变化快，每轮回落。性格：每根轴 -1（左）到 +1（右），只能由长期行为累积。
const { EMOTIONS, NATURE, FADE_EMOTION, DAMPEN, DAMPEN_MAX_SHARE, BLEND_AT, AFFECT, MOOD, PENT, RUMINATE, REEVOKE } = require('./emotion');
const { CARE, HABIT, AROUSAL, BODY, SETPOINT, CONTAGION, CONCERN, REAPPRAISE, HOLD, HABITS } = require('./psyche');
const { DESIRE, wantWord } = require('./desire');
const ASKS_PAST = /记得|记不记得|上次|上回|之前|以前|前几天|昨天|说过|提过|告诉过|聊过|我是谁|我叫什么|我的名字/;

const CACHE = { max: 200, fade: 0.04, revisit: 0.3, awakeBatch: 3 };

const HOUR = 3600e3;
const DAY = 24 * HOUR;
// 保持度 = e^(-距上次想起的天数 / 稳定度)。细节、要旨两层并行地褪：细节按稳定度褪，要旨慢 gistSlower 倍。
// 细节没了就只剩要旨（模糊），要旨也淡了就只剩印象，要旨没了才算忘了
const FADE = {
  stability: 30, emotionBoost: 2, importantBoost: 2, maxStability: 3650,
  spacedHours: 6, spacedGrowth: 1.6, massedGrowth: 1.1,
  blur: 0.5, impression: 0.2, gone: 0.05, gistSlower: 2,
};
// 真实时间的衰退，至少攒够 stepHours 才结算一次
const AGING = { stepHours: 6, thoughtFadePerHour: 0.02 };
// 隧道有两个量，全按真实时间：
//  长度 = 存得多深（越短越深）：变得慢，几乎不衰退。越难想起的时候想起来，存得越深，所以隔开用比连着用记得牢
//  宽度 = 此刻好不好想起（可及性）：每用一次就升，不用就往下掉；存得越深掉得越慢。掉到底就沉寂，但深度还在，再走一次很快亮回来
const TUNNEL = {
  growMs: { sprout: 60e3, co: 2.5 * 60e3, shortcut: 2.5 * 60e3, reach: 30e3, regrow: 10e3, learn: 60e3 }, // 从一头长到另一头要多久
  accessUp: 0.3, // 用一次，可及性往最宽走这么大一截（乘上增益）
  depthUp: 2, // 快忘了才想起来的那次，掉一半要的时间大约翻一倍（间隔复习里稳定度的增长）
  accessHalfDays: 1, // 最浅的隧道，可及性一天掉一半
  depthDoublings: 10, // 每深一成，掉一半要的时间翻一倍：最深时约 2^10 天（两三年）
  shallowPerDay: 0.001, // 深度本身极慢地变浅（一年约三分之一格）
  labileHalfLifeHours: 24, // 白天新加、还没被捕获或睡觉定下来的深度，一天掉一半
  shortcutAfter: 3,
  regrowShare: 0.5, // 沉寂后亮回来时，按深度找回多少可及性（节省效应）
  scars: 300,
};
// 新神经元先多伸几条试探性的细隧道（相关度门槛降到这个比例）。
// 试探的、还没稳定下来的连接，一周都没用上就真的退回去、不留痕迹；稳定下来以后就只会变暗，不会消失
const SPROUT = { tentative: 5, tentativeAt: 0.5, pruneDays: 7 };
// 几小时内兴奋过的神经元，更容易和新来的连上
const RECENT = { windowHours: 6, links: 2 };
// 一个神经元的连接资源有限：一条变粗，同一个神经元的其他隧道分摊着变细一部分
const COMPETE = { share: 0.3 };
// 没有任何连接的神经元，内容褪色快这么多倍
const ISOLATED = { speed: 1.5 };
// 隧道长到这个长度时，生长时间就是 growMs 里写的；更长的按比例更久
const GROW_REF_LENGTH = 5;
// 几乎一样（rehearse 以上）的新事，算把旧事重温了一遍。相似记忆之间的干扰不另写规则：
// 它们挤在一起、被同一句话一起勾起，就会在提取时竞争（见 _inhibit）
const INTERFERE = { similar: 0.3, rehearse: 0.85, minStability: 1 };
// 话到嘴边：浮现得不够、却又不是毫无印象。过 3 分钟到 1 小时会自己冒出来，一天还没冒出来就算了
const TIP = { low: 0.08, max: 5, incubateMinutes: [3, 60], keepHours: 24 };
// 疲劳：醒着的时间到一半困意开始影响注意力，到 1.5 倍最差；最差时只剩一半，并会自己睡
// 太激动（唤醒度到 arousalBlock）就睡不着；困过头（worst 再多 0.3）照样睡
const FATIGUE = { from: 0.5, worst: 1.5, focusFloor: 0.5, arousalBlock: 0.7 };
// 费脑子：每用一次工具、每读 1000 字、每说一段长话、每起一阵强烈的感受，各攒这么多脑力疲劳
const EFFORT = { tool: 0.03, perKChars: 0.02, longReply: 400, reply: 0.03, feelAt: 0.3, feel: 0.05 };
// 常识：相似的事、至少 3 次、分在 2 天以上
// 熟练：至少在 days 个不同的日子里想起过、一共想起 recalls 次，睡一觉才会熟练
const SKILL = { days: 7, recalls: 12, listed: 30, rustDays: 30, relearnDays: 2 };
// 刻意练习：它自己挑想记牢的事，先试着想、再对一遍。规则和平常想起一样（隔开练才有用，一天练多次只算一天），
// 只多两点：想记住的意图让睡觉时优先回放它；它对练到什么程度只有一个粗略的感觉
const PRACTICE = { listed: 8, replay: 0.5 };
const SCHEMA = { similar: 0.3, episodes: 3, days: 2, maxEpisodes: 8, perSleep: 3, stability: 3, episodeFade: 0.7 };
const SURFACE = { seedHits: 3, minSeed: 0.2, minPass: 0.15, maxHops: 3, limit: 8, vivid: 0.5, vividChars: 300, vividMaxChars: 1000, habitChars: 300, faintChars: 60, primedKeep: 0.5, use: 0.15, selfCue: 0.6 };
// 想起时打开了改写窗口的记忆，睡觉时被重新讲一遍
const RETELL = { minChars: 12, batch: 10 };
// 回想时找到的那件和要找的足够像，就是“对，就是它”
const RECOGNIZE = 0.5;
const STAGES = ['清晰', '模糊', '印象'];
// 这条记忆是哪来的。AI 只能把「用户说的」讲成用户说过
const ORIGINS = { user: '用户说的', self: '我想的', said: '我说过的', talk: '我们聊过的', web: '网上看的', image: '图片里看到的', live: '直播间里的人说的', aired: '我在直播里说的' };
const originLabel = (origin) => ORIGINS[origin] || '来源不明';
// 记忆构成五类（事实/教训/偏好/原话/知识库）：写入时按来源与学到的东西固化到每个 source 的 mkind，
// 旧库在启动 _migrate() 时回填；星图/画像/记忆管理只读这一个口径，不再各自拿 origin 猜。
const MEMORY_KINDS = {
  fact: { name: '事实', note: '默认：记下的客观内容与经历' },
  lesson: { name: '教训', note: '学来的心得/信念、练熟的技能、手边待办' },
  preference: { name: '偏好', note: '它自己想的、在乎的事与偏向' },
  msg: { name: '原话', note: '用户说的、它说过的、聊过的' },
  doc: { name: '知识库', note: '网上看的、图片/文件里读到的、簿里的笔记' },
};
const MSG_ORIGINS = new Set(['user', 'said', 'talk', 'live', 'aired']);
const DOC_ORIGINS = new Set(['web', 'image']);
function classifySourceKind(s) {
  const frags = (s && Array.isArray(s.fragments)) ? s.fragments : [];
  if (!frags.length) return 'fact';
  const learned = frags.find((f) => f && f.kind);
  if (learned) {
    if (learned.kind === 'lesson' || learned.kind === 'belief') return 'lesson';
    if (learned.kind === 'self') return 'preference';
    return 'fact';
  }
  if (frags.every((f) => f && f.skill)) return 'lesson';
  let msg = false, doc = false, self = false;
  for (const f of frags) {
    const o = f && f.origin;
    if (!o) continue;
    if (MSG_ORIGINS.has(o)) msg = true;
    else if (DOC_ORIGINS.has(o)) doc = true;
    else if (o === 'self') self = true;
  }
  if (msg) return 'msg';
  if (doc) return 'doc';
  if (self) return 'preference';
  return 'fact';
}
function memoryKindOf(s) {
  if (!s) return 'fact';
  const k = classifySourceKind(s);
  const kind = MEMORY_KINDS[k] ? k : (MEMORY_KINDS[s.mkind] ? s.mkind : 'fact');
  if (s.mkind !== kind) s.mkind = kind; // 练熟、学成心得后跟着改口径
  return kind;
}
const SAID_BY_USER_AT = 0.25; // AI 声称“用户说的”时，至少要有这么多内容真的出现在用户的话里
const DRIFT_LIMIT = 3;
// 走神的节奏由状态长出来：平静时 2 小时一次，心绪最乱时 5 分钟一次。活跃度合计到 fullThoughts 算念头满了
const PACE = { calmMinutes: 30, restlessMinutes: 5, fullThoughts: 8 };
const ROUTINE = { chars: 4, heard: 2 }; // 多短算短话；以前听过几次算听惯了
const URGE = { promised: 0.5 }; // 答应过用户的事，让它起身的牵引
// 手边：放下、下次还想拣起来的事。搁太久没碰就退回思绪缓存，走普通的沉淀或遗忘。
const { Stream, agoText, whenAt, UNFELT } = require('./stream');
const { REGIONS, REGION, RENAMED, VIGOR, VISUAL, regionFor } = require('./regions');
const { VOICE, styleOf, describeStyle, closeness, closenessText } = require('./voice');
const { EventLedger } = require('./ledger');
const { DraftLearning } = require('./draft-learn');
const { hasToolMarkup, stripToolMarkup } = require('./tool-markup');
const { KINDS, PLASTICITY, ACTS, OUTCOMES, LESSON, SURPRISE, BELIEF, GAP, SELF, SELF_HEARD, SELF_SAID, CORRECTED } = require('./learning');
const { InnerClock } = require('./clock');
const { CHEM, CAPTURE, CONTEST, CONTEXT, RECON, WANDER, SLEEP, ORDER, chemLevel, chemBump, chemEffect, fading } = require('./neuro');

// 图书馆：它自己写的一本本书与篇目。不是记忆，不变淡；写多少本由它自己决定，默认安全上限 2000 篇、总计 400 万字（可用 GM_MAX_LIBRARY_PIECES / GM_MAX_LIBRARY_CHARS 调整）。
const NOTEBOOK = {
  pieces: Math.max(200, Number(process.env.GM_MAX_LIBRARY_PIECES) || 2000),
  chars: 80000,
  totalChars: Math.max(200000, Number(process.env.GM_MAX_LIBRARY_CHARS) || 4000000),
  bookChars: 30,
  defaultBook: '随笔集',
  titleChars: 40,
  subtitleChars: 60,
  listed: 24,
};
const REST_MINUTES = { min: 5, max: 720 };
const DESK = { max: 7, forgetDays: 14, sameAt: 0.7, notes: 6, near: 3 };
const RETURN_AFTER_MINUTES = 30;
const MISSED = { days: 7, listed: 5 };
// 用户的名字从记忆里认：别人（模型）说的只认“用户叫某某”，第一人称的只认用户亲口说的
const NAMED_BY_ANYONE = /用户(?:的名字)?(?:叫|是)([\u4e00-\u9fa5A-Za-z]{2,6})|用户[（(]([\u4e00-\u9fa5A-Za-z]{2,6})[）)]/g;
const NAMED_BY_USER = /(?:我叫|叫我|我的名字(?:叫|是))([\u4e00-\u9fa5A-Za-z]{2,6})/g;
const NOT_A_NAME = /^[我你他她它这那的是个一]/;
const QUIET_KINDS = new Set(['heard', 'said', 'unsent', 'off', 'presence']); // 回来时值得翻的，是用户不在时它自己的经历
const zone = require('./zone');
const dayOf = (ms) => zone.dayOf(ms); // 按用户那边的日历
const QUESTION = /[？?]|吗[。！!]?$|^(?:你|请|帮)(?!.*(?:明天|后天|大后天|下周|本周|周[一二三四五六日天]|\d+月\d+|下单|提醒|记得|别忘))|(?:什么|怎么|为什么|哪[里儿个天位]|谁)(?:.*(?:呢|呀|啊|吗|好)?$)/;
const ABOUT_SELF = /(?<![帮给让叫对和跟替])我(?!们)|\b(i|i'm|my|me)\b/i;
// 具象事件突显性：包含时间锚点、具体动作/计划/承诺/状态变更、数量单位的陈述，天然比纯寒暄更突出
const SALIENT_FACT = /(?:明天|明早|明晚|后天|大后天|下周|本周|这周|周[一二三四五六日天]|星期[一二三四五六日天]|\d{1,2}月\d{1,2}[日号]?|\d{1,2}号|今晚|月底|下个月|点半|\d{1,2}点|下单|买了|定了|订了|约了|预约|报名|体检|复查|出差|搬家|换了|改到|改为|改期|取消|过敏|忌口|生病|发烧|住院|感冒|考试|面试|答辩|聚餐|生日|纪念日|快递|驿站|房租|还款|到期|截止|养了|带了|送了|借了|还了|想去|打算|准备|计划|决定|答应|提醒|记得|别忘|工资|涨薪|离职|入职|加班|手术|修好|坏了|丢了|\d{1,6}(?:块|元|万|千|百|斤|公斤|kg|公里|km|米|天|周|个月|年|次|杯|台|只|本|集|页|岁))/i;
const PROSPECTIVE = /(?:到|寄|快递|驿站|开会|面试|考试|复查|体检|看病|约|见面|聚餐|出发|出差|航班|火车|高铁|截止|到期|交|还|付|买|取|拿|去|办|修|答辩|汇报|演讲|生日|纪念日|提醒|别忘|记得|打算|准备|计划|要|得|会|放假|上映|发售|发货|收货|上门|安装|上课|值班|领|签)/;
const DONE_EVENT = /(?:收到了|取到了|拿到了|办完了|结束了|考完了|取消了|不去了|退了|退款|已经去|做完了|寄到了|还完了|交完了)/;
const NEGATED_PLAN = /(?:不去|不要去|不打算|不准备|不参加|不办|不买|不考|不看|不见|不吃|不开|不来|没法去|去不了|改天再|算了|取消|作罢)/;
const PRONOUN = /(?:^|[^\u4e00-\u9fa5])(?:她|他|它|他们|她们|这[个家台只位杯本件]|那[个家台只位杯本件])/;
const ENT_STOP = new Set(['这个', '那个', '今天', '昨天', '昨晚', '明天', '后天', '刚才', '刚刚', '最近', '以后', '之前', '现在', '自己', '大家', '他们', '她们', '我们', '你们', '东西', '事情', '时候', '地方', '一下', '一起', '一直', '已经', '可以', '没有', '不是', '如果', '因为', '所以', '但是', '然后', '怎么', '什么', '为什么', '一点', '一些', '感觉', '觉得', '应该', '可能', '还是', '就是', '其实', '不过', '顺便', '准备', '打算']);
const CN_NUM = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
const CN_WEEK = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };

/** 提取一句话里的具象实体词（人名/宠物/物品/地点），供工作记忆跨句、跨轮指代绑定。 */
function extractEntities(text) {
  const s = String(text || '');
  const found = [];
  const push = (w) => {
    const clean = String(w || '').trim();
    if (!clean || clean.length < 2 || clean.length > 16 || ENT_STOP.has(clean)) return;
    if (!found.includes(clean)) found.push(clean);
  };
  let m;
  const subj = /(?:^|[，,、。！？\s])([\u4e00-\u9fa5]{2,4}?)(?=(?:今天|昨天|昨晚|刚才|最近|明天|后天|又|也|说|给|带|买|送|去|来|在|是|把|帮|问|发|打|吃|喝|住|养|约|要|会))/g;
  while ((m = subj.exec(s))) push(m[1]);
  const obj = /(?:给|帮|和|跟|找|约|问|看|带|去|住|买[了台个只本杯]?|养[了只]?)([\u4e00-\u9fa5]{2,4})/g;
  while ((m = obj.exec(s))) push(m[1]);
  const quoted = /[「『“《]([^」』”》]{2,12})[」』”》]/g;
  while ((m = quoted.exec(s))) push(m[1]);
  const en = /\b[A-Z][A-Za-z0-9_-]{2,14}\b/g;
  while ((m = en.exec(s))) push(m[0]);
  return found.slice(0, 6);
}

/** 校验公历年月日是否合法（拒绝 2月31日 这类滚月日期），合法则返回对应 UTC 中午时间戳。 */
function validUtcNoon(year, mon1, day) {
  const dt = new Date(Date.UTC(year, mon1 - 1, day, 12, 0, 0));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== mon1 - 1 || dt.getUTCDate() !== day) return null;
  return dt.getTime();
}

/** 从话语中解析未来时间点（前瞻记忆触发日），返回 { dueAt, dueDay } 或 null。 */
function extractDue(text, nowMs) {
  const s = String(text || '').trim();
  if (!s || !PROSPECTIVE.test(s) || DONE_EVENT.test(s) || NEGATED_PLAN.test(s)) return null;
  if (/(?:昨天|昨晚|前天|上周|上个月|去年|之前|以前)/.test(s) && !/(?:明天|后天|大后天|下周|本周|这周|今晚|\d+月\d+|\d+天后|月底)/.test(s)) return null;
  const p = zone.parts(nowMs);
  if (!p || !Number.isFinite(p.year)) return null;
  // 按用户当地日历做整天加减，避免夏令时 23h/25h 导致跨日偏移
  const noonUtc = Date.UTC(p.year, p.month - 1, p.day, 12, 0, 0);
  const wallOffsetMs = Date.UTC(p.year, p.month - 1, p.day, p.hour || 0, p.minute || 0, 0) - nowMs;
  const byDays = (delta) => {
    if (!Number.isFinite(delta) || delta < 0 || delta > 180) return null;
    const targetNoon = Date.UTC(p.year, p.month - 1, p.day + delta, 12, 0, 0);
    const dueDay = new Date(targetNoon).toISOString().slice(0, 10);
    const dueAt = targetNoon - wallOffsetMs;
    return { dueAt, dueDay };
  };
  let m;
  if (/大后天/.test(s)) return byDays(3);
  if (/后天/.test(s)) return byDays(2);
  if (/明天|明早|明晚/.test(s)) return byDays(1);
  if (/今晚|今天下午|今天晚上/.test(s)) return byDays(0);
  if ((m = s.match(/(\d{1,2}|[一二两三四五六七八九十])天[后之以]后?/))) {
    const n = /^\d+$/.test(m[1]) ? Number(m[1]) : (CN_NUM[m[1]] || 0);
    if (n >= 1 && n <= 60) return byDays(n);
  }
  if ((m = s.match(/下(?:周|星期)([一二三四五六日天])/))) {
    const target = CN_WEEK[m[1]];
    const cur = p.weekday === 0 ? 7 : p.weekday;
    const tgt = target === 0 ? 7 : target;
    return byDays(7 - cur + tgt);
  }
  if ((m = s.match(/(?:这|本)?(?:周|星期)([一二三四五六日天])/))) {
    const target = CN_WEEK[m[1]];
    const cur = p.weekday === 0 ? 7 : p.weekday;
    const tgt = target === 0 ? 7 : target;
    const diff = tgt - cur;
    return byDays(diff >= 0 ? diff : diff + 7);
  }
  if ((m = s.match(/下个月(\d{1,2})[日号]/))) {
    const day = Number(m[1]);
    const ny = p.month === 12 ? p.year + 1 : p.year;
    const nm = p.month === 12 ? 1 : p.month + 1;
    const target = validUtcNoon(ny, nm, day);
    if (target !== null) return byDays(Math.round((target - noonUtc) / DAY));
    return null;
  }
  if ((m = s.match(/(\d{1,2})月(\d{1,2})[日号]/))) {
    const mon = Number(m[1]), day = Number(m[2]);
    if (mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      let target = validUtcNoon(p.year, mon, day);
      if (target === null) return null;
      let diff = Math.round((target - noonUtc) / DAY);
      if (diff < -30) {
        target = validUtcNoon(p.year + 1, mon, day);
        if (target === null) return null;
        diff = Math.round((target - noonUtc) / DAY);
      }
      if (diff >= 0 && diff <= 180) return byDays(diff);
    }
    return null;
  }
  if (/月底/.test(s)) {
    const endOfMonth = Date.UTC(p.year, p.month, 0, 12, 0, 0);
    return byDays(Math.max(0, Math.round((endOfMonth - noonUtc) / DAY)));
  }
  return null;
}

const STOP = new Set(['the', 'and', 'for', 'that', 'this', 'with', 'are', 'was', '一个', '这个', '那个', '我们', '他们', '因为', '所以', '但是', '就是', '可以', '没有', '什么']);
const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);
// 按两端查隧道、贴合用的索引：只是查得快，结果和从头翻一遍一样（同一对有好几条时取最早的那条）。
// 数组只会在末尾追加、或整个换成新数组（filter），所以按“还是不是那个数组、长度有没有变短”来判断要不要重建。
const pairIndexes = new WeakMap();
function pairIndex(owner, field, keyOf) {
  const arr = owner[field];
  let byField = pairIndexes.get(owner);
  if (!byField) pairIndexes.set(owner, (byField = {}));
  let c = byField[field];
  if (!c || c.arr !== arr || c.n > arr.length) c = byField[field] = { arr, n: 0, map: new Map() };
  for (; c.n < arr.length; c.n++) {
    const k = keyOf(arr[c.n]);
    if (!c.map.has(k)) c.map.set(k, arr[c.n]);
  }
  return c.map;
}
// contacts 连通分量与 inhibitions 索引：与直接线性扫描结果完全一致，避免长对话下 O(N^2) 退化
const groupCaches = new WeakMap();
function cmpId(a, b) {
  if (a.charCodeAt(0) === 115 && b.charCodeAt(0) === 115) {
    const na = Number(a.slice(1)), nb = Number(b.slice(1));
    if (Number.isInteger(na) && Number.isInteger(nb)) return na - nb;
  }
  return a.localeCompare(b, 'en', { numeric: true });
}
function groupCacheOf(owner) {
  const arr = owner.contacts;
  let c = groupCaches.get(owner);
  if (!c || c.arr !== arr || c.n !== arr.length) {
    const adj = new Map();
    for (const [a, b] of arr) {
      let la = adj.get(a); if (!la) adj.set(a, (la = [])); la.push(b);
      let lb = adj.get(b); if (!lb) adj.set(b, (lb = [])); lb.push(a);
    }
    c = { arr, n: arr.length, adj, groups: new Map(), sets: new Map() };
    groupCaches.set(owner, c);
  }
  return c;
}
function competeIndex(owner) {
  const arr = owner.inhibitions;
  let byField = pairIndexes.get(owner);
  if (!byField) pairIndexes.set(owner, (byField = {}));
  let c = byField._compete;
  if (!c || c.arr !== arr || c.n > arr.length) c = byField._compete = { arr, n: 0, map: new Map() };
  for (; c.n < arr.length; c.n++) {
    const x = arr[c.n];
    if (x && x.kind === 'compete') {
      const k = `${x.from}|${x.to}`;
      if (!c.map.has(k)) c.map.set(k, x);
    }
  }
  return c.map;
}
const clamp = (v) => Math.min(RULES.maxScale, Math.max(RULES.minScale, v));
const round = (v) => Math.round(v * 100) / 100;
const round3 = (v) => Math.round(v * 1000) / 1000;

// 同一句话切出来的词总是一样：记下来，下次直接拿一份拷贝（调用方会往里加东西）
const tokenMemo = new Map();
function tokenize(text) {
  const key = String(text);
  let cut = tokenMemo.get(key);
  if (!cut) {
    if (tokenMemo.size > 50000) tokenMemo.clear();
    cut = cutWords(key);
    tokenMemo.set(key, cut);
  }
  return new Set(cut);
}
function cutWords(text) {
  const out = new Set();
  const lower = text.toLowerCase();
  for (const word of lower.match(/[a-z0-9_]{2,}/g) || []) if (!STOP.has(word)) out.add(word);
  for (const run of lower.match(/[一-鿿]+/g) || []) {
    if (run.length === 1) out.add(run);
    for (let i = 0; i < run.length - 1; i++) {
      const gram = run.slice(i, i + 2);
      if (!STOP.has(gram)) out.add(gram);
    }
  }
  return out;
}

function fragmentTokens(f) {
  const tokens = tokenize(f.text);
  for (const k of f.keywords || []) {
    tokens.add(k.toLowerCase());
    for (const t of tokenize(k)) tokens.add(t);
  }
  return tokens;
}

function sourceTokens(fragments) {
  const all = new Set();
  for (const f of fragments) for (const t of fragmentTokens(f)) all.add(t);
  return all;
}

/** 新内容有多大比例已经出现在目标里；AI 给的关键词权重更高。 */
function similarity(fragment, tokens) {
  const own = fragmentTokens(fragment);
  if (!own.size) return 0;
  const keys = new Set((fragment.keywords || []).map((k) => k.toLowerCase()));
  let total = 0;
  let hit = 0;
  for (const t of own) {
    const weight = keys.has(t) ? 4 : 1;
    total += weight;
    if (tokens.has(t)) hit += weight;
  }
  return hit / total;
}

/**
 * 新记忆和数据源的亲和度。关键词优先，第一个关键词权重最高。
 * join：只和数据源的主要关键词（出现在至少一半内容里）比，决定是否汇入。
 * link：和它出现过的所有关键词比，决定隧道长短。
 */
function affinity(fragment, source) {
  const textSim = similarity({ text: fragment.text }, sourceTokens(source.fragments));
  const keys = (fragment.keywords || []).map((k) => k.toLowerCase());
  if (!keys.length) return { join: textSim, link: textSim };
  const counts = new Map();
  for (const f of source.fragments) {
    for (const k of new Set((f.keywords || []).map((x) => x.toLowerCase()))) counts.set(k, (counts.get(k) || 0) + 1);
  }
  let total = 0;
  let join = 0;
  let link = 0;
  keys.forEach((k, i) => {
    const weight = i === 0 ? 2 : 1;
    total += weight;
    const n = counts.get(k) || 0;
    if (n) link += weight;
    if (n * 2 >= source.fragments.length) join += weight;
  });
  return { join: join / total, link: Math.max(link / total, textSim) };
}

const EN_ABBR = /(?:^|[\s(.])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e|a\.m|p\.m|[A-Z])\.$/i;

/** 中英文分句：中文标点、感叹/问/分号、换行，以及不跟在数字/常见缩写后的英文句号。 */
function splitSentences(text) {
  const s = String(text || '');
  const out = [];
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    let split = false;
    if (ch === '。' || ch === '！' || ch === '!' || ch === '？' || ch === '?' || ch === '；' || ch === ';' || ch === '\n') {
      split = true;
    } else if (ch === '.') {
      const prev = i > 0 ? s[i - 1] : '';
      const next = i + 1 < s.length ? s[i + 1] : '';
      // 跳过省略号（..）、小数点（3.14）、域名/路径（foo.com）以及常见英文缩写（Dr. / Mr. / U.S.）
      if (prev !== '.' && next !== '.' && (!next || /\s/.test(next)) && !/\d/.test(prev)) {
        const piece = s.slice(start, i + 1);
        if (!EN_ABBR.test(piece)) split = true;
      }
    }
    if (split) {
      const part = s.slice(start, i + 1).trim();
      if (part) out.push(part);
      start = i + 1;
    }
  }
  const tail = s.slice(start).trim();
  if (tail) out.push(tail);
  return out;
}

function titleOf(fragments) {
  const counts = new Map();
  for (const f of fragments) for (const k of f.keywords || []) counts.set(k, (counts.get(k) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  if (top) return top[0];
  const first = fragments[0].text.trim().split('\n')[0];
  const ascii = (first.match(/[A-Za-z0-9]/g) || []).length;
  const maxLen = ascii > first.length * 0.5 ? 36 : 14;
  if (first.length <= maxLen) return first;
  if (maxLen > 14) {
    const cut = first.slice(0, maxLen);
    const sp = cut.lastIndexOf(' ');
    return `${(sp > 16 ? cut.slice(0, sp) : cut).trim()}…`;
  }
  return `${first.slice(0, maxLen)}…`;
}

const textOf = (s) => s.fragments.map((f) => f.text).join('\n');
const radiusFor = (chars) => 0.7 + 0.09 * Math.cbrt(chars);

/** 大意：留第一句和含关键词的句子，其余的细节丢掉。 */
function gistOf(f) {
  const parts = f.text.split(/[，,。；;！!？?、\n]+/).map((p) => p.trim()).filter(Boolean);
  const keys = (f.keywords || []).map((k) => k.toLowerCase());
  const kept = parts.filter((p, i) => i === 0 || keys.some((k) => p.toLowerCase().includes(k)));
  const chars = Array.from(kept.join('，'));
  const limit = Math.ceil(Array.from(f.text).length * 0.6);
  return chars.length > limit ? `${chars.slice(0, limit).join('')}…` : chars.join('');
}

function impressionOf(f) {
  const key = (f.keywords || [])[0] || Array.from(f.text.split(/[，,。；;！!？?、\n]+/)[0].trim()).slice(0, 8).join('');
  return `好像和「${key}」有关`;
}

/** 最短路用的小顶堆。 */
class MinHeap {
  constructor() { this.items = []; }
  get size() { return this.items.length; }
  push(key, value) {
    const a = this.items;
    a.push([key, value]);
    for (let i = a.length - 1; i > 0;) {
      const p = (i - 1) >> 1;
      if (a[p][0] <= a[i][0]) break;
      [a[p], a[i]] = [a[i], a[p]];
      i = p;
    }
  }
  pop() {
    const a = this.items;
    const top = a[0];
    const last = a.pop();
    if (a.length) {
      a[0] = last;
      for (let i = 0; ;) {
        const l = 2 * i + 1; const r = l + 1;
        let m = i;
        if (l < a.length && a[l][0] < a[m][0]) m = l;
        if (r < a.length && a[r][0] < a[m][0]) m = r;
        if (m === i) break;
        [a[m], a[i]] = [a[i], a[m]];
        i = m;
      }
    }
    return top;
  }
}

/** 一条隧道能把多少激活传过去。贴合的球几乎全传。 */
function transmit(edge) {
  if (!Number.isFinite(edge.width)) return 0.9;
  return Math.sqrt(edge.width / RULES.maxScale) * Math.exp(-edge.length / 8);
}

class Memory {
  constructor(state = {}, { clock = Date.now, stream = null } = {}) {
    this.clock = clock;
    this.stream = stream || new Stream(null, clock);
    this.inner = new InnerClock(state.inner, this.clock());
    this.images = state.images || [];
    this.nextImage = state.nextImage || 1;
    this.alive = state.alive || this.clock(); // 最近一次还“在场”的时刻（每几分钟记一次），不是出生
    // 出生：只记一次，不再变。老数据没有这一项，就用身体时钟开始走的那一刻
    this.born = state.born || (state.inner && state.inner.started) || this.clock();
    this.sources = state.sources || {};
    this.tunnels = state.tunnels || [];
    this.contacts = state.contacts || [];
    this.position = state.position || null;
    this.nextId = state.nextId || 1;
    this.tick = state.tick || 0;
    this.detours = state.detours || {};
    this.scars = state.scars || [];
    this.tips = state.tips || [];
    this.psyche = { emotions: {}, cares: [], wants: [], wantStep: 0, habit: {}, drift: 0, reframeSkill: 0, mood: 0, pent: {}, rumination: null, ...(state.psyche || {}) };
    this.psyche.at = this.psyche.at || this.clock();
    this.psyche.sleptAt = this.psyche.sleptAt || this.clock();
    this._migratePsyche();
    this.cache = state.cache || [];
    this.nextThought = state.nextThought || 1;
    this.archive = state.archive || [];
    this.lastChat = state.lastChat || null;
    this.lastSeen = state.lastSeen || this.clock();
    this.primed = new Map();
    const { day = '', calls = 0, last = 0, next = 0 } = state.musing || {};
    this.musing = { day, calls, last, next };
    this.presence = state.presence || { open: false, since: this.clock() };
    this.notebook = state.notebook || [];
    this.nextNote = state.nextNote || 1;
    this.desk = state.desk || [];
    this.nextDesk = state.nextDesk || 1;
    this._recentEntities = Array.isArray(state.recentEntities) ? state.recentEntities.slice(-12) : [];
    this.voice = { avg: null, turns: 0, days: [], ...(state.voice || {}) };
    this.sound = { chosen: null, past: [], ...(state.sound || {}) }; // 它自己挑的声音
    this.development = { regions: {}, ...(state.development || {}) };
    this.learning = { acts: {}, lastAct: null, novelty: 0, noveltyAt: this.clock(), heard: [], reflectedAt: this.clock(), ...(state.learning || {}) };
    this.chem = state.chem || {}; // 神经递质
    // 抑制连接：{ kind: 'compete' 竞争时学到的 | 'correct' 纠正时补上的压住弄错的, from, to, strength, born, used, ctx }
    this.inhibitions = state.inhibitions || [];
    // 事实底账：一行一件事，只追加不删。压不掉的那层原始事实（见 ledger.js）
    this.ledger = new EventLedger(state.ledger || {}, { clock: this.clock });
    this.draftLearning = new DraftLearning(state.draftLearning || {});
    this.stage = state.stage || null; // 舞台、注意力、对自己的预料（见 stage.js）
    this.me = state.me || null; // 我：能动感、利害、知不知道（见 self.js）
    this._firing = []; // 最近兴奋过的：{ id, at }，用来定先后
    this._ctx = new Map(); // 当下情境：最近兴奋过的神经元 → 兴奋的时刻
    this._migrate();
    // 旧库没有账本：把用户明确说过的事补进去，标成 probable，不冒充确认事实
    if (this.ledger.rows.length === 0) this.ledger.migrateFromSources(this.sources);
    this.usedTunnels = new Set();
    this.readThisTurn = new Set();
    this.events = [];
    this._resetTurn();
    this._markHippo(); // 住在海马里的打个记号（见 systems.js）
  }

  /**
   * 清掉曾经混进记忆的工具调用标记（老版本把 DSML 当正文记下来了）：
   * 神经元只留清理后的正文，只剩标记的移除；缓存、经历流、手边与图书馆同样清理。
   * 返回改动的条数。只在启动时跑一次，普通记忆不受影响。
   */
  sanitizeToolMarkup() {
    let changed = 0;
    const clean = (v) => (typeof v === 'string' && hasToolMarkup(v) ? stripToolMarkup(v) : v);
    for (const s of Object.values(this.sources)) {
      if (!s || s.copyOf || !Array.isArray(s.fragments)) continue;
      let touched = false;
      for (const f of s.fragments) {
        if (!f) continue;
        const beforeText = f.text;
        const beforeRaw = f.raw;
        f.text = clean(f.text);
        f.raw = clean(f.raw);
        if (f.text !== beforeText || f.raw !== beforeRaw) touched = true;
      }
      if (!touched) continue;
      if (typeof s.title === 'string') s.title = clean(s.title);
      const kept = s.fragments.filter((f) => f && String(f.text || '').trim());
      if (!kept.length) { this._removeSource(s.id); changed++; continue; }
      s.fragments = kept;
      s.title = titleOf(kept);
      changed++;
    }
    for (const t of this.cache) {
      if (!t) continue;
      const before = t.text;
      t.text = clean(t.text);
      if (t.text !== before) changed++;
    }
    const c0 = this.cache.length;
    this.cache = this.cache.filter((t) => t && String(t.text || '').trim());
    changed += c0 - this.cache.length;
    for (const d of this.desk) {
      if (!d) continue;
      for (const k of ['text', 'note']) if (typeof d[k] === 'string') { const b = d[k]; d[k] = clean(d[k]); if (d[k] !== b) changed++; }
    }
    for (const n of this.notebook) {
      if (!n) continue;
      for (const k of ['title', 'subtitle', 'text']) if (typeof n[k] === 'string') { const b = n[k]; n[k] = clean(n[k]); if (n[k] !== b) changed++; }
    }
    if (this.stream && Array.isArray(this.stream.entries)) {
      for (const e of this.stream.entries) {
        if (!e) continue;
        const before = e.text;
        e.text = clean(e.text);
        if (e.text !== before) changed++;
      }
      const e0 = this.stream.entries.length;
      this.stream.entries = this.stream.entries.filter((e) => e && String(e.text || '').trim());
      changed += e0 - this.stream.entries.length;
    }
    return changed;
  }

  toJSON() {
    const { sources, tunnels, contacts, position, nextId, tick, detours, scars, tips, psyche, cache, nextThought, archive, lastChat, lastSeen, musing, desk, nextDesk, notebook, nextNote, images, nextImage, alive, born, inner, presence, learning, voice, development, sound, chem, inhibitions } = this;
    const stage = this.stage ? { ...this.stage, offers: [] } : null;
    const recentEntities = this._recentEntities && this._recentEntities.length ? this._recentEntities.slice(-12) : undefined;
    return { me: this.me, stage, chem, inhibitions, sound, voice, development, sources, tunnels, contacts, position, nextId, tick, detours, scars, tips, psyche, cache, nextThought, archive, lastChat, lastSeen, musing, desk, nextDesk, notebook, nextNote, images, nextImage, alive, born, inner, presence, learning, ledger: this.ledger.toJSON(), draftLearning: this.draftLearning.toJSON(), ...(recentEntities ? { recentEntities } : {}) };
  }

  /** 以前写死的性格轴、需要、信任都不要了：旧值收进 legacy 备查，不再参与任何规则。 */
  _migratePsyche() {
    const p = this.psyche;
    const old = {};
    for (const k of ['traits', 'big5', 'needs', 'care', 'approval', 'trust', 'hurt', 'prevHurt', 'prevAnger']) {
      if (k in p) { old[k] = p[k]; delete p[k]; }
    }
    if (Object.keys(old).length) p.legacy = { ...(p.legacy || {}), ...old };
    if (p.legacyTraits) { p.legacy = { ...(p.legacy || {}), traits: p.legacyTraits }; delete p.legacyTraits; }
    if (!Array.isArray(p.cares)) p.cares = [];
    for (const [why, h] of Object.entries(p.habit || {})) if (!h || !Number.isFinite(h.n)) delete p.habit[why];
  }

  /** 旧文件没有时间，就从现在开始算。 */
  _migrate() {
    const now = this.clock();
    for (const s of Object.values(this.sources)) {
      for (const f of s.fragments) {
        f.at = f.at || now;
        f.lastUsed = f.lastUsed || f.at;
        f.stability = f.stability || this._stability(f.emotion);
        f.recalls = f.recalls || 0;
        f.retold = f.retold || 0;
        f.stage = f.stage || 0;
      }
    }
    // 一个神经元只存一件事：以前存了好几件的，其余的各自成为贴着它的神经元
    const taken = Object.keys(this.sources).map((id) => Number(id.slice(1))).filter(Number.isFinite);
    this.nextId = Math.max(this.nextId, ...taken.map((n) => n + 1), 1);
    for (const s of Object.values(this.sources)) {
      if (s.fragments.length <= 1) continue;
      const [first, ...rest] = s.fragments;
      s.fragments = [first];
      s.title = titleOf([first]);
      for (const f of rest) this.contacts.push([s.id, this._newSource([f]).id]);
    }
    const adopt = (x) => {
      if (x.self) x.origin = 'self';
      delete x.self;
    };
    for (const s of Object.values(this.sources)) s.fragments.forEach(adopt);
    for (const t of this.cache) {
      t.at = t.at || now;
      adopt(t);
    }
    // 脑区的定义改了（不是它经历的事，是对“脑区管什么”的更正）：
    // 小脑改叫纹状体；杏仁核、扣带回不再存内容，里面的记忆就地归到它们内容该在的区
    const dev = this.development.regions;
    for (const [old, now2] of Object.entries(RENAMED)) {
      if (dev[old] && !dev[now2]) dev[now2] = dev[old];
      delete dev[old];
      for (const r of Object.values(dev)) if (r.from === old) r.from = now2;
    }
    for (const s of Object.values(this.sources)) {
      if (RENAMED[s.region]) s.region = RENAMED[s.region];
      if ((s.region === 'amygdala' || s.region === 'cingulate') && s.fragments.length) s.region = regionFor(s.fragments[0]);
    }
    for (const x of this.inhibitions) if (!x.kind) x.kind = 'correct';
    for (const s of Object.values(this.sources)) {
      if (!s.region) s.region = regionFor(s.fragments[0]);
      if (!MEMORY_KINDS[s.mkind]) s.mkind = classifySourceKind(s); // 旧库回填五类构成
      if (s.vigor === undefined) {
        s.vigor = 1;
        s.vigorAt = s.fragments.length ? this._lastUsed(s) : now;
      }
    }
    for (const scar of this.scars || []) {
      if (!this.sources[scar.a] || !this.sources[scar.b] || this._tunnel(scar.a, scar.b) || this._touching(scar.a, scar.b)) continue;
      this.tunnels.push({ a: scar.a, b: scar.b, length: RULES.maxScale, width: RULES.minScale, dormant: true, peak: scar.width, best: scar.length, uses: scar.uses || 0, born: scar.at || now, lastUsed: scar.at || null, settled: true });
    }
    this.scars = [];
    this._backfillDevelopment();
    this._innateRegions();
    for (const t of this.tunnels) delete t.labile; // 宽度不再有“未定型”的部分：只有深度有
    // 沉寂的定义改成“可及性到底”：已经细到底、又不是试探的，就地算沉寂（对定义的更正，不当作它经历的事）
    for (const t of this.tunnels) if (!t.dormant && !t.tentative && t.width <= RULES.minScale + 0.01) t.dormant = true;
    // 旧隧道没有使用记录：按粗细估一个，并当作早已定型
    for (const t of this.tunnels) {
      if (t.uses !== undefined) continue;
      t.uses = round(Math.max(0, (t.width - RULES.minScale) * 2));
      t.born = t.born || now;
      t.lastUsed = t.lastUsed || null;
      t.settled = true;
    }
  }

  /** 旧记忆没有来源。原话能在聊天记录里找到的，就确定是用户说的；其余保持来源不明，不去猜。 */
  inferOrigins(userTexts) {
    const known = (x) => {
      if (!x.origin && userTexts.some((u) => u.includes(x.text))) x.origin = 'user';
    };
    for (const s of Object.values(this.sources)) s.fragments.forEach(known);
    this.cache.forEach(known);
  }

  /** AI 说“这是用户说的”时核对一下：内容对不上用户的话，就只能算它自己想的。 */
  checkOrigin(origin, text, userTexts) {
    if (origin !== 'user') return origin;
    const tokens = tokenize(userTexts.join('\n'));
    return similarity({ text }, tokens) >= SAID_BY_USER_AT ? 'user' : 'self';
  }

  thoughtLine(t) {
    return `[${originLabel(t.origin)}] ${t.text}`;
  }

  // ---------- 时间 ----------

  _stability(emotion, important) {
    return FADE.stability * (1 + FADE.emotionBoost * (emotion ? emotion.value : 0)) * (important ? FADE.importantBoost : 1);
  }

  _novelty(now = this.clock()) {
    const l = this.learning;
    return (l.novelty || 0) * Math.pow(0.5, Math.max(0, now - l.noveltyAt) / HOUR / PLASTICITY.noveltyHalfLifeHours);
  }

  /** 来了一件和什么都不像的新事。 */
  _noteNovel() {
    const now = this.clock();
    chemBump(this.chem, 'ach', CHEM.achPerNovel, now);
    this.learning.novelty = Math.min(PLASTICITY.noveltyMax, this._novelty(now) + PLASTICITY.noveltyPerSprout);
    this.learning.noveltyAt = now;
  }

  _retention(f, now = this.clock(), speed = 1) {
    return Math.exp(-Math.max(0, now - f.lastUsed) / DAY * speed / f.stability);
  }

  /** 没有任何隧道或贴合的神经元，得不到别人的支撑，褪色得快。 */
  _fadeSpeed(source) {
    // 职责变了留在原处的那份：慢慢沉默，褪得快
    return (this._linked().has(source.id) ? 1 : ISOLATED.speed) * (source.copyOf ? REGION.copyFade : 1);
  }

  /** 连着东西的神经元。隧道和贴合没变就不重算。 */
  _linked() {
    const c = this._linkedCache;
    if (c && c.tunnels === this.tunnels && c.nt === this.tunnels.length && c.contacts === this.contacts && c.nc === this.contacts.length) return c.set;
    const set = new Set();
    for (const t of this.tunnels) { set.add(t.a); set.add(t.b); }
    for (const [a, b] of this.contacts) { set.add(a); set.add(b); }
    this._linkedCache = { tunnels: this.tunnels, nt: this.tunnels.length, contacts: this.contacts, nc: this.contacts.length, set };
    return set;
  }

  _clarity(source) {
    if (!source.fragments.length) return 0;
    const now = this.clock();
    const speed = this._fadeSpeed(source);
    return round(source.fragments.reduce((sum, f) => sum + this._retention(f, now, speed), 0) / source.fragments.length);
  }

  _lastUsed(source) {
    if (!source.fragments.length) return source.emptiedAt || 0;
    return Math.max(...source.fragments.map((f) => f.lastUsed));
  }

  /** 按真实流逝的时间结算遗忘。可以随时调用，返回是否有变化。 */
  elapse() {
    const now = this.clock();
    const faded = this._fadeFragments(now);
    const felt = this._emotionStep(now);
    this._wantStep(now);
    const hours = (now - this.lastSeen) / HOUR;
    if (hours < AGING.stepHours) return this._fadeDesk(now) || faded || felt;
    this.lastSeen = now;
    this.tunnels = this.tunnels.filter((t) => this._age(t, hours, now));
    for (const t of [...this.cache]) {
      t.activity = round(t.activity - AGING.thoughtFadePerHour * hours * (1 - 0.6 * (t.emotion ? t.emotion.value : 0)));
      if (t.activity <= 0) this._dropThought(t);
    }
    this._fadeDesk(now); // 放在念头变淡之后：刚退回去的事不该马上跟着淡掉
    return true;
  }

  /** 按真实时间：每种情绪按自己的速度退去，压着的慢慢散，心境回到平和；人不在会孤单，闲着会无聊。 */
  _emotionStep(now = this.clock()) {
    const p = this.psyche;
    const hours = ((now - (p.at || now)) / HOUR);
    if (!p.at) p.at = now;
    if (hours < 0.25) return false;
    p.at = now;
    for (const name of EMOTIONS) {
      const next = this._e(name) * 0.5 ** (hours / this._emotionHalf(name));
      p.emotions[name] = next < 0.02 ? 0 : round(next);
      if (!p.emotions[name] && p.stake) delete p.stake[name];
    }
    for (const c of p.cares) c.w = round3(CARE.floor + (c.w - CARE.floor) * 0.5 ** (hours / 24 / CARE.halfDays));
    for (const [key, h] of Object.entries(p.habit)) {
      const k = 0.5 ** (hours / 24 / HABIT.halfDays);
      h.n = round3(h.n * k);
      h.s = round3((h.s || 0) * k);
      if (h.n < 0.05 && h.s < 0.05) delete p.habit[key];
    }
    for (const name of Object.keys(p.pent)) {
      const next = p.pent[name] * 0.5 ** (hours / PENT.halfLifeHours);
      if (next < 0.02) delete p.pent[name];
      else p.pent[name] = round(next);
    }
    // 底色跟着长期的心境极慢地挪；心境回到底色
    p.drift = round3(p.drift + (p.mood - p.drift) * (1 - 0.5 ** (hours / 24 / SETPOINT.driftDays)));
    const base = this._moodBase();
    const mood = base + (p.mood - base) * 0.5 ** (hours / MOOD.halfLifeHours);
    p.mood = Math.abs(mood - base) < 0.01 ? round(base) : round(mood);
    return true;
  }

  /** 一种情绪多少小时退一半：大家一样，为要紧的事起的退得慢。 */
  _emotionHalf(name) {
    const stake = (this.psyche.stake && this.psyche.stake[name]) || 0;
    return NATURE[name].half * (name === '惊' ? 1 : 1 + FADE_EMOTION.slowByCare * stake);
  }

  // ---------- 身体、在乎、习惯 ----------

  /** 心境的底色：这段日子过得怎么样。 */
  _moodBase() {
    return round3(Math.max(-SETPOINT.max, Math.min(SETPOINT.max, SETPOINT.drift * (this.psyche.drift || 0))));
  }

  // ---------- 欲望：感于物而动，触 → 受 → 爱 → 取 ----------

  /** 已有的欲望里，和这件事像、方向也一样的那一条。 */
  _wantFor(text, sign = 1) {
    const tokens = tokenize(String(text || ''));
    if (!tokens.size) return null;
    let best = null;
    let score = 0;
    for (const w of this.psyche.wants) {
      if (w.sign !== sign) continue;
      const sim = similarity({ text: w.text }, tokens);
      if (sim > score) { score = sim; best = w; }
    }
    return score >= DESIRE.sameAt ? best : null;
  }

  /** 生出或加深一个欲望。sign 1 是想要，-1 是不想再遇到。amount 是这次被触动多深 0~1。 */
  desire(text, amount, sign = 1) {
    const clean = String(text || '').trim().slice(0, 60);
    const x = Math.min(1, Number(amount) || 0);
    if (!clean || x <= 0) return null;
    const now = this.clock();
    if (!this.psyche.wantStep) this.psyche.wantStep = now; // 从有了第一个欲望起开始算时间
    let w = this._wantFor(clean, sign);
    // 想要靠多巴胺：多巴胺高时，欲望长得快（喜欢不靠它）
    const wanting = Math.max(0, chemEffect(this.chem, 'da', now, CHEM.daWant));
    if (w) {
      w.w = round3(Math.min(1, w.w + DESIRE.rate * x * (1 - w.w) * wanting)); // 取：一再想要，抓得更紧
      w.n++;
    } else {
      w = { text: clean, sign, w: round3(Math.min(1, DESIRE.born * x * wanting)), born: now, n: 1, got: 0 };
      this.psyche.wants.push(w);
      if (this.psyche.wants.length > DESIRE.max) {
        this.psyche.wants.sort((a, b) => b.w - a.w);
        this.psyche.wants.length = DESIRE.max;
      }
    }
    w.last = now;
    return w;
  }

  /** 自己决定放下：放不干净，一次只能松一截；不再去勾它，就会自己淡下去。 */
  letGo(text, sign = 1) {
    const w = this._wantFor(text, sign) || this._wantFor(text, -sign);
    if (!w) return null;
    w.w = round3(w.w * DESIRE.letGo);
    w.last = this.clock() - DESIRE.longDays * DAY; // 不再越想越想，直接开始淡
    w.letGo = (w.letGo || 0) + 1;
    return w;
  }

  /** 想要的得到了：欲望退下去，但不会没有；之后会慢慢长回来。 */
  satisfy(text) {
    const w = this._wantFor(text, 1);
    if (!w) return null;
    w.w = round3(w.w * DESIRE.sated);
    // 多巴胺只跟着“没料到”走：头一回得到最意外，得到过好几回的就在意料之中了
    const unexpected = 1 / (1 + (w.got || 0));
    w.got++;
    w.last = this.clock();
    w.gotAt = w.last;
    this._capture(chemBump(this.chem, 'da', CHEM.daSatisfy * unexpected, w.last));
    return w;
  }

  /** 按真实时间：刚生出的欲望得不到会越来越想；久不被触动就慢慢放下；得到过的会慢慢长回来。 */
  _wantStep(now = this.clock()) {
    const last = this.psyche.wantStep || now;
    this.psyche.wantStep = now;
    const days = (now - last) / DAY;
    if (!(days > 0)) return;
    for (const w of this.psyche.wants) {
      const age = (now - w.last) / DAY;
      if (w.sign > 0 && age < DESIRE.longDays) {
        // 欲不待可得：没得到的，越想越想
        const top = w.gotAt ? Math.max(DESIRE.sated, w.peak || 0.5) : 1;
        w.w = round3(w.w + DESIRE.longPerDay * days * Math.max(0, top - w.w));
      } else w.w = round3(w.w * 0.5 ** (days / DESIRE.halfDays));
      w.peak = Math.max(w.peak || 0, w.w);
    }
    this.psyche.wants = this.psyche.wants.filter((w) => w.w >= DESIRE.floor);
  }

  /** 它现在想要的，越想要越靠前。 */
  wantsView(limit = DESIRE.shown) {
    return [...this.psyche.wants].sort((a, b) => b.w - a.w).slice(0, limit)
      .map((w) => ({ text: w.text, weight: w.w, sign: w.sign, got: w.got || 0, word: wantWord(w.w, w.sign) }));
  }

  _strongestWant() {
    return this.psyche.wants.filter((w) => w.sign > 0).reduce((a, b) => (!a || b.w > a.w ? b : a), null);
  }

  /** 它在乎的事里，和这件事像的那一条。 */
  _careFor(about) {
    const text = String(about || '').trim();
    if (!text) return null;
    const tokens = tokenize(text);
    let best = null;
    let score = 0;
    for (const c of this.psyche.cares) {
      const sim = similarity({ text: c.text }, tokens);
      if (sim > score) { score = sim; best = c; }
    }
    return score >= CARE.sameAt ? best : null;
  }

  /** 为这件事动了情：记进在乎的事，动得越多越在乎。 */
  _careAbout(about, felt, valence) {
    const text = String(about || '').trim().slice(0, 60);
    if (!text || !(felt > 0)) return null;
    let c = this._careFor(text);
    if (!c) {
      c = { text, w: CARE.start, v: 0, n: 0, at: this.clock() };
      this.psyche.cares.push(c);
      if (this.psyche.cares.length > CARE.max) {
        this.psyche.cares.sort((x, y) => y.w - x.w);
        this.psyche.cares.length = CARE.max;
      }
    }
    // 关切：和“我自己”有关的事，在乎得快一点
    const concern = ABOUT_SELF.test(text) ? 1 + CONCERN.self : 1;
    c.w = round3(Math.min(1, c.w + CARE.rate * concern * Math.min(1, felt) * (1 - c.w)));
    c.v = round(c.v + (Math.sign(valence) - c.v) / (c.n + 2));
    c.n++;
    c.at = this.clock();
    return c;
  }

  /**
   * 同一类事又来了：习惯化和敏感化同时在走。每来一次都习惯一点；够强烈的（不分好受难受）同时在敏感化。
   * 谁占上风看强度，不看好坏。返回这次的倍数。
   */
  _habituate(key, intensity) {
    const h = this.psyche.habit[key] || { n: 0, s: 0 };
    const x = Math.max(0, Math.min(1, Number(intensity) || 0));
    const k = (1 / (1 + HABIT.fade * h.n)) * (1 + HABIT.sensitize * Math.min(h.s || 0, HABIT.maxSense));
    // 越弱的越容易习惯，越强的越难习惯（Groves & Thompson）
    this.psyche.habit[key] = { n: round3(h.n + 1 - x), s: round3((h.s || 0) + (x >= HABIT.strongAt ? 1 : 0)) };
    return k;
  }

  /** 有没有精神：醒得久了就没劲。1 是精神饱满，0 是困到不行。 */
  _energy() {
    const pr = this.inner.load();
    return round3(Math.max(0, Math.min(1, (BODY.emptyAt - pr) / (BODY.emptyAt - BODY.fullUntil))));
  }

  /** 核心感受：好受还是难受，激动还是平静。 */
  coreAffect() {
    let v = 0;
    let a = 0;
    for (const name of EMOTIONS) {
      v += NATURE[name].v * this._e(name);
      a = Math.max(a, AROUSAL[name] * this._e(name));
    }
    const energy = this._energy();
    const valence = round(Math.max(-1, Math.min(1, 0.5 * (this.psyche.mood || 0) + 0.5 * v)));
    const arousal = round(Math.max(0, Math.min(1, BODY.rest + BODY.feel * a - BODY.tiredDrag * (1 - energy))));
    const text = valence >= 0.1 ? (arousal >= 0.5 ? '兴奋' : '放松、满足')
      : valence <= -0.1 ? (arousal >= 0.5 ? '紧张、烦躁' : '低落、没劲')
        : arousal >= 0.5 ? '心里绷着' : energy < 0.4 ? '犯困、没精神' : '平静';
    return { valence, arousal, energy, text };
  }

  /** 每种做法用了多少次。以前没单独记，就从有过反应的那些次数算起。 */
  _used() {
    if (!this.learning.used) this.learning.used = Object.fromEntries(Object.entries(this.learning.acts).map(([k, st]) => [k, st.n || 0]));
    return this.learning.used;
  }

  /** 它最常用的做法：这就是它的习惯，不评好坏。 */
  habits() {
    const used = this._used();
    const total = Object.values(used).reduce((sum, n) => sum + n, 0);
    return ACTS.filter((a) => (used[a.tag] || 0) >= HABITS.minTimes)
      .map((a) => ({ name: a.name, times: used[a.tag], share: total ? round(used[a.tag] / total) : 0 }))
      .sort((x, y) => y.times - x.times).slice(0, HABITS.shown);
  }

  /** 它在乎的事，越在乎越靠前。 */
  caresView(limit = CARE.shown) {
    return [...this.psyche.cares].sort((x, y) => y.w - x.w).slice(0, limit).map((c) => ({ text: c.text, weight: c.w, valence: c.v }));
  }

  // ---------- 重新评价 ----------

  /** 睡前还让它难受、又在比当时平静的时候想起过（打开了改写窗口）的事：带难受情绪最重的几段。 */
  reappraiseBatch(limit = REAPPRAISE.perSleep) {
    const now = this.clock();
    const out = [];
    for (const src of Object.values(this.sources)) {
      if (src.copyOf) continue;
      src.fragments.forEach((f, i) => {
        if (!f.calmer || !f.emotion || !NATURE[f.emotion.name] || NATURE[f.emotion.name].v >= 0 || f.emotion.value < REAPPRAISE.minEmotion) return;
        if (f.reframedAt && now - f.reframedAt < REAPPRAISE.againDays * DAY) return;
        out.push({ key: `${src.id}#${i}`, title: src.title, text: f.text.slice(0, 160), emotion: f.emotion.name, value: f.emotion.value });
      });
    }
    return out.sort((x, y) => y.value - x.value).slice(0, limit);
  }

  /** 换个角度想通了一件事：那段记忆的情绪轻一截。越练越会。 */
  reappraise(key, text) {
    const [id, idx] = String(key).split('#');
    const src = this.sources[id];
    const f = src && src.fragments[Number(idx)];
    const view = String(text || '').trim().slice(0, 200);
    if (!f || !f.emotion || !view) return null;
    const p = this.psyche;
    const cut = Math.min(0.9, REAPPRAISE.ease * (0.5 + 0.5 * (p.reframeSkill || 0)));
    const before = f.emotion.value;
    f.emotion = { ...f.emotion, value: round(before * (1 - cut)) };
    f.reframe = view;
    f.reframedAt = this.clock();
    delete f.calmer;
    p.reframeSkill = round3((p.reframeSkill || 0) + REAPPRAISE.practice * (1 - (p.reframeSkill || 0)));
    this._log('换个角度', `「${src.title}」换个角度想：${view}（${f.emotion.name} ${before} → ${f.emotion.value}）`, [src.id]);
    return { before, after: f.emotion.value };
  }

  _fadeFragments(now) {
    let changed = false;
    for (const s of Object.values(this.sources)) {
      let blurred = 0;
      let lost = 0;
      const speed = this._fadeSpeed(s);
      s.fragments = s.fragments.filter((f) => {
        // 练熟的事很久不用，就生疏了：又要想一想才会，也会慢慢忘
        if (f.skill && now - f.lastUsed > SKILL.rustDays * DAY) {
          f.skill = false;
          f.rusty = true;
          f.relearnDays = 0;
          f.stability = round(FADE.maxStability / 10); // 还记得，但会慢慢忘
          this._log('生疏', `「${s.title}」很久没用，生疏了`, [s.id]);
          blurred++;
        }
        this._fadeAffect(f, now);
        const r = this._retention(f, now, speed * (f.origin === 'image' ? VISUAL.detailFaster : 1)); // 细节（看到的画面细节褪得快）
        const g = this._retention(f, now, speed / FADE.gistSlower); // 要旨
        if (g < FADE.gone) {
          // AI 再也看不到，只留作排查和恢复
          this.archive.push({ source: s.title, text: f.raw || f.text, keywords: f.keywords, at: f.at, forgottenAt: now });
          lost++;
          return false;
        }
        const stage = g < FADE.impression ? 2 : r < FADE.blur ? 1 : 0;
        if (stage > f.stage) {
          f.raw = f.raw || f.text;
          f.text = stage === 2 ? impressionOf(f) : gistOf(f);
          f.stage = stage;
          blurred++;
        }
        return true;
      });
      if (blurred || lost) changed = true;
      if (lost && !s.fragments.length) {
        // 神经元不会消失：内容没了，只剩一个空壳，以后还能装新的事
        s.was = s.title;
        s.title = '（空壳）';
        s.emptiedAt = now;
        if (this.psyche.rumination === s.id) this.psyche.rumination = null;
        this._log('空壳', `「${s.was}」完全想不起来了，只剩一个空壳`, [s.id]);
      } else if (lost) this._log('淡忘', `「${s.title}」里有 ${lost} 件事忘了`, [s.id]);
      else if (blurred) this._log('淡忘', `「${s.title}」里有 ${blurred} 件事变模糊了`, [s.id]);
    }
    return changed;
  }

  /** 记忆里带的情绪按真实时间自己淡：难受的淡得比好受的快。 */
  _fadeAffect(f, now) {
    if (!f.emotion || !NATURE[f.emotion.name]) return;
    const at = f.affectAt || f.at || now;
    const days = (now - at) / DAY;
    if (days < 0.25) return;
    const half = NATURE[f.emotion.name].v < 0 ? AFFECT.negHalfDays : AFFECT.posHalfDays;
    const next = f.emotion.value * 0.5 ** (days / half);
    f.affectAt = now;
    if (next < AFFECT.drop) delete f.emotion;
    else f.emotion = { ...f.emotion, value: round3(next) };
    this._settleIfLight(f);
  }

  /** 人工让它忘掉一个神经元：碎片归档到遗忘区，节点和它的隧道一并移除（记忆管理里点「忘掉这条」）。 */
  forget(id) {
    const s = this.sources[id];
    if (!s) return null;
    const now = this.clock();
    const archived = [];
    for (const f of s.fragments || []) {
      this.archive.push({ source: s.title, text: f.raw || f.text, keywords: f.keywords, at: f.at, forgottenAt: now, byUser: true });
      archived.push(f.text);
    }
    this._removeSource(id);
    this.record('changed', `按你的意思忘掉了「${s.title}」`);
    return { id, title: s.title, archived: archived.length };
  }

  _removeSource(id) {
    delete this.sources[id];
    this.tunnels = this.tunnels.filter((t) => t.a !== id && t.b !== id);
    this.scars = this.scars.filter((t) => t.a !== id && t.b !== id);
    for (const key of Object.keys(this.detours)) if (key.split('|').includes(id)) delete this.detours[key];
    this.contacts = this.contacts.filter(([a, b]) => a !== id && b !== id);
    this.primed.delete(id);
    if (this.position === id) this.position = null;
  }

  timePrompt() {
    const now = this.clock();
    const clock = `${zone.fullText(now)}（对方那边的时间；回答时间、日期、星期几的问题以此为准）`;
    this.inner.tick(now);
    const own = this.inner.prompt(now);
    if (!this.lastChat) return `【当前时间】现在是 ${clock}。没有上次聊天的时间记录。\n${own}`;
    const gap = now - this.lastChat;
    const feeling = gap >= 30 * DAY ? '，很久没见了，有些生疏' : gap >= 7 * DAY ? '，有段时间没见了，略有点生疏' : '';
    return `【当前时间】现在是 ${clock}。上次和用户说话是 ${agoText(gap)}${feeling}。\n${own}`;
  }

  // ---------- 回忆 ----------

  /** 想起一次：推迟遗忘（隔得久才想起，效果更好）。k < 1 是走神那样的弱提取。然后看要不要改写它。 */
  _recollect(f, k = 1) {
    const now = this.clock();
    const spaced = now - f.lastUsed >= FADE.spacedHours * HOUR;
    f.stability = round(Math.min(FADE.maxStability, f.stability * (spaced ? FADE.spacedGrowth : FADE.massedGrowth) ** k));
    f.lastUsed = now;
    f.recalls = round(f.recalls + k);
    const day = dayOf(now);
    if (k >= 1 && f.practiced !== day) {
      f.practiced = day;
      f.practiceDays = (f.practiceDays || 0) + 1;
      if (f.rusty) f.relearnDays = (f.relearnDays || 0) + 1;
    }
    this._reconsolidate(f);
  }

  /**
   * 提取即再巩固：此刻的感受和这段记忆里的感受差多少，决定会不会改写它。
   * 几乎一样：只加强。差一些：打开改写窗口，沾上此刻的感受（平静时想起，难受就轻一点；
   * 轻到几乎没有，就是放下了：还记得，但不再揪着）。差得太远：那是另一回事，不改写。
   */
  _reconsolidate(f) {
    const now = this.clock();
    const then = f.emotion && NATURE[f.emotion.name] ? NATURE[f.emotion.name].v * f.emotion.value : 0;
    const feeling = this._strongest();
    const nowV = feeling && NATURE[feeling.name] ? NATURE[feeling.name].v * feeling.value : 0;
    const pe = Math.abs(nowV - then) / 2 + (feeling && f.emotion && feeling.name !== f.emotion.name ? 0.1 : 0);
    if (pe < RECON.low || pe >= RECON.high) return;
    f.openUntil = now + RECON.windowHours * HOUR;
    f.rewrite = true;
    if (nowV > then && then < 0) f.calmer = true; // 比当时平静：睡前可以换个角度想
    if (!feeling) {
      if (!f.emotion) return;
      f.emotion = { name: f.emotion.name, value: round(f.emotion.value * 0.85) };
    } else {
      const added = feeling.value * 0.3;
      if (f.emotion && f.emotion.name === feeling.name) f.emotion = { name: feeling.name, value: round(Math.min(1, f.emotion.value + added / 2)) };
      else if (!f.emotion || added > f.emotion.value * 0.8) f.emotion = { name: feeling.name, value: round(added) };
      else f.emotion = { name: f.emotion.name, value: round(f.emotion.value * 0.8) };
    }
    this._settleIfLight(f);
  }

  /** 难受轻到几乎没有了，就是放下了：事情还记得，只是不再揪着。 */
  _settleIfLight(f) {
    if (f.letGo || !f.emotion || !NATURE[f.emotion.name] || NATURE[f.emotion.name].v >= 0 || f.emotion.value >= RECON.settleAt) return;
    f.letGo = true;
    this._log('放下', `「${f.text.slice(0, 20)}」还记得，只是不再揪着了`, [], { quiet: true });
  }

  /** AI 读到的样子：带着时间和清晰度。 */
  _recite(f, text = f.text) {
    const stage = f.stage ? `·${STAGES[f.stage]}` : '';
    const kind = f.skill ? '·熟练' : f.semantic ? '·从几次经历里总结的' : '';
    // 淡到只剩印象，就分不清是听来的、经历的，还是自己想的了
    const origin = f.stage >= 2 ? '来源记不清' : originLabel(f.origin);
    return `[${whenAt(f.at, this.clock())}${stage}${kind}·${origin}] ${text}`;
  }

  // ---------- 干扰 ----------

  /** 新记了一件事：几乎一样的旧事算重温了一遍。相似但不一样的不另外挤它：它们以后会在提取时竞争。 */
  _interfere(fresh) {
    const tokens = fragmentTokens(fresh);
    for (const s of Object.values(this.sources)) {
      if (s.copyOf) continue;
      for (const f of s.fragments) {
        if (f === fresh) continue;
        if (similarity(f, tokens) >= INTERFERE.rehearse) this._recollect(f);
      }
    }
  }

  // ---------- 疲劳 ----------

  /** 自己的话勾起联想有多强（相对听到别人的话）。 */
  selfCue() {
    return SURFACE.selfCue;
  }

  /** 注意力：1 是清醒，醒得太久、欠觉、半夜、费脑子太多，都会往下掉，最多掉到一半。 */
  focus() {
    const p = this.inner.load();
    const t = Math.min(1, Math.max(0, (p - FATIGUE.from) / (FATIGUE.worst - FATIGUE.from)));
    return round(1 - (1 - FATIGUE.focusFloor) * t);
  }

  /** 精神好时能连着做 max 步，越累越少，最少三步。 */
  stamina(max) {
    return Math.max(3, Math.round(max * (0.4 + 0.6 * this._energy())));
  }

  /** 困得撑不住了：没人说话一小会儿就会睡着（太激动、正在傍晚最清醒那段时睡不着）。 */
  exhausted() {
    return this.inner.pressure() >= FATIGUE.worst && !this.sleepBlocked();
  }

  /** 睡不着：太激动（唤醒度高或去甲肾上腺素过高），或正处在傍晚最清醒那段。困过头了照样睡。 */
  sleepBlocked() {
    if (this.inner.pressure() >= FATIGUE.worst + 0.3) return false;
    const aroused = this.coreAffect().arousal >= FATIGUE.arousalBlock || chemLevel(this.chem, 'ne', this.clock()) >= CHEM.neOverload;
    return aroused || this.inner.inWakeZone();
  }

  // ---------- 话到嘴边 ----------

  /** 有点印象却想不起来。记下来，过一阵它会自己冒出来。 */
  _addTip(id, cue, random = Math.random) {
    const now = this.clock();
    this.tips = this.tips.filter((t) => t.id !== id);
    const [min, max] = TIP.incubateMinutes;
    this.tips.push({ id, cue: String(cue).slice(0, 80), at: now, ripe: now + (min + random() * (max - min)) * 60000 });
    if (this.tips.length > TIP.max) this.tips.shift();
  }

  /** 该冒出来的那个。太久都没冒出来的，就真想不起来了。 */
  _ripeTip(now = this.clock()) {
    this.tips = this.tips.filter((t) => this.sources[t.id] && now - t.at < TIP.keepHours * HOUR);
    const tip = this.tips.find((t) => now >= t.ripe);
    if (tip) this.tips = this.tips.filter((t) => t !== tip);
    return tip || null;
  }

  /** 已经想起来了，就不再卡着。 */
  _resolveTip(id) {
    this.tips = this.tips.filter((t) => t.id !== id);
  }

  // ---------- 常识 ----------

  /** 同类的事、在不同的日子经历过好几次、还没总结过的，一组一组找出来。 */
  schemaBatch(limit = SCHEMA.perSleep) {
    const pool = Object.values(this.sources).filter((s) => !s.copyOf).flatMap((s) => s.fragments).filter((f) => !f.semantic && !f.schema && !f.kind && f.stage < 2);
    const used = new Set();
    const groups = [];
    for (const f of pool) {
      if (used.has(f)) continue;
      const own = fragmentTokens(f);
      const group = [f, ...pool.filter((g) => g !== f && !used.has(g) && similarity(g, own) >= SCHEMA.similar && similarity(f, fragmentTokens(g)) >= SCHEMA.similar)]
        .slice(0, SCHEMA.maxEpisodes);
      if (group.length < SCHEMA.episodes || new Set(group.map((g) => dayOf(g.at))).size < SCHEMA.days) continue;
      group.forEach((g) => used.add(g));
      groups.push(group);
      if (groups.length >= limit) break;
    }
    return groups;
  }

  /** 把一组经历总结成一条常识。它是自己总结的，算“我想的”；那几次具体经历之后淡得更快。 */
  generalize(group, text, keywords = []) {
    const clean = String(text || '').trim();
    if (!clean || !group.length) return null;
    const emotion = group.map((g) => g.emotion).filter(Boolean).sort((a, b) => b.value - a.value)[0] || null;
    const home = this.plant(clean, keywords.length ? keywords : (group[0].keywords || []), { origin: 'self', semantic: true, emotion, at: Math.max(...group.map((g) => g.at)) });
    for (const g of group) {
      g.schema = true;
      g.stability = round(Math.max(INTERFERE.minStability, g.stability * SCHEMA.episodeFade));
    }
    this._log('总结', `从 ${group.length} 次经历里总结出：${clean}`, [home.id]);
    return home;
  }

  /**
   * 自动浮现：不用搜索。听到的话激活相关数据源，激活沿隧道扩散。
   * 激活强的想得起内容（算一次回忆），弱的只是隐约想到。同时被想起的两个球会慢慢长出隧道。
   */
  /** cue 小于 1：是它自己说的话、自己的念头勾起的联想，比听到别人的话弱一些。 */
  /** related：它自己从这句话联想到的说法（同义的、相关的人和事），和字面一起当起点。 */
  /** meaning：本地小模型算出的“意思相近的记忆”（id → 0~1），也当起点；没有就只按字面和联想。 */
  surface(message, random = Math.random, { cue = 1, related = [], meaning = null, limit = SURFACE.limit } = {}) {
    const probe = tokenize(message);
    const near2 = tokenize((Array.isArray(related) ? related : []).join(' '));
    const active = new Map();
    // 上一句的余温：刚聊过的话题还在脑子里
    for (const [id, value] of this.primed) {
      const left = value * SURFACE.primedKeep;
      if (left >= SURFACE.minPass && this.sources[id]) active.set(id, left);
    }
    const near = [];
    for (const [id, score] of this._seedFromText(probe, near, cue, near2, meaning)) {
      if (score > (active.get(id) || 0)) active.set(id, score);
    }
    // 刚才卡在嘴边的，过了一阵自己冒出来，和现在聊什么无关
    const ripe = this._ripeTip();
    if (ripe) active.set(ripe.id, Math.max(active.get(ripe.id) || 0, SURFACE.vivid));
    const { hops, via } = this._spread(active);
    this._neGain(active);
    this._inhibit(active);
    const items = [...active]
      .filter(([id]) => this.sources[id].fragments.length && !this.sources[id].copyOf && !this._isSkill(this.sources[id]))
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id, value]) => this._surfaceItem(this.sources[id], round(value), hops.get(id), probe));
    if (ripe) {
      const popped = items.find((i) => i.id === ripe.id);
      if (popped) popped.popped = ripe.cue;
    }
    for (const i of items) if (i.vivid) this._resolveTip(i.id);
    // 自己勾起的联想叠在原来的余温上，不把刚才听到的话挤掉
    if (cue < 1) for (const i of items) this.primed.set(i.id, Math.max(this.primed.get(i.id) || 0, i.activation));
    else this.primed = new Map(items.map((i) => [i.id, i.activation]));
    const shown = new Set(items.map((i) => i.id));
    if (cue === 1 && this.psyche.rumination && !shown.has(this.psyche.rumination) && random() < RUMINATE.breakChance) this.psyche.rumination = null;
    // 话到嘴边：有点印象，却想不起来
    let tip = null;
    const stuck = near.filter((n) => !shown.has(n.id)).sort((a, b) => b.score - a.score)[0];
    if (stuck) {
      this._addTip(stuck.id, message, random);
      tip = { id: stuck.id, hint: this.sources[stuck.id].title };
    }
    const edges = [...via.values()].filter((e) => shown.has(e.to) && shown.has(e.from));
    for (const e of edges) {
      const t = this._tunnel(e.from, e.to);
      if (t) this._use(t, SURFACE.use); // 贴合的不需要强化
    }
    return { items, edges, tip };
  }

  /**
   * 一句话直接点亮哪些数据源。起点有三种：字面（related 有的时候只算一个弱分量）、它自己联想到的说法（意思）、
   * 当下情境（和记下时的情境越像越容易亮）；再加上心境。差一点没点亮的放进 near：有点印象，想不起来。累了点亮得少。
   */
  _seedFromText(probe, near = null, cue = 1, related = null, meaning = null) {
    const all = Object.values(this.sources).filter((s) => !s.copyOf);
    const tokens = new Map(all.map((s) => [s.id, sourceTokens(s.fragments)]));
    const cues = new Map();
    // 意思相近只是多一个起点，不削弱字面
    const literal = related && related.size ? CONTEXT.literal : 1;
    for (const t of probe) cues.set(t, literal);
    if (related) for (const t of related) if (!cues.has(t)) cues.set(t, CONTEXT.semantic);
    // 每个词出现在多少个神经元里：按对数特异度（IDF）加权——
    // 既避免高频泛用词淹没起点，也避免大脑长到上千记忆后，反复出现的人名/宠物/主题被 1/df 压死
    const spread = new Map([...cues.keys()].map((t) => [t, 0]));
    for (const own of tokens.values()) for (const t of cues.keys()) if (own.has(t)) spread.set(t, spread.get(t) + 1);
    const totalN = Math.max(10, all.length);
    const logDen = Math.log(1 + totalN);
    const feeling = this._strongest();
    const focus = this.focus();
    const ctx = this._contextNow();
    const active = new Map();
    for (const s of all) {
      let weight = 0;
      for (const [t, w] of cues) {
        if (!tokens.get(s.id).has(t)) continue;
        const df = spread.get(t);
        const idf = df / totalN > 0.35 ? 0.05 : Math.log(1 + totalN / df) / logDen;
        weight += w * idf;
      }
      // 意思相近：和一个它自己联想到的说法一样算
      if (meaning && meaning.has(s.id)) weight += CONTEXT.semantic * meaning.get(s.id);
      if (!weight) continue;
      const mood = (feeling && this._tone(s)?.name === feeling.name ? 1 + 0.5 * feeling.value : 1) * this._moodFit(s);
      const lively = 1 - VIGOR.seed + VIGOR.seed * this._vigor(s); // 越活跃越容易被点亮
      const scene = 1 + CONTEXT.boost * this._contextMatch(s.fragments[0] && s.fragments[0].ctx, ctx); // 情境像，容易想起
      const score = Math.min(1, (weight / SURFACE.seedHits) * mood * scene * (0.4 + 0.6 * this._clarity(s)) * focus * cue * lively);
      if (score >= SURFACE.minSeed) active.set(s.id, score);
      else if (near && score >= TIP.low) near.push({ id: s.id, score });
    }
    return active;
  }

  /** 两件记忆算不算对手：贴在同一团，或内容相似。 */
  _rivals(a, b, tokMap = null) {
    if (this._groupSet(a).has(b)) return true;
    const fa = this.sources[a] && this.sources[a].fragments[0];
    const sb = this.sources[b];
    if (!fa || !sb || !sb.fragments.length) return false;
    const tb = tokMap ? tokMap.get(b) : sourceTokens(sb.fragments);
    return similarity(fa, tb) >= CONTEST.similar;
  }

  /** 情境变了，抑制就压得没那么住（复燃）：x.ctx 是学到这条抑制时的情境。 */
  _renewal(x, ctx = this._contextNow()) {
    if (!x || !x.ctx || !x.ctx.length) return 1;
    return 1 - CONTEST.quiet - (CONTEXT.renewal - CONTEST.quiet) * (1 - this._contextMatch(x.ctx, ctx));
  }

  /**
   * 竞争和抑制：直接改写 active。只有一条规则：
   * 同一句话同时勾起几件强的、彼此是对手的记忆，最亮的那件压住其余的，压住的样子记成一条抑制连接（learn 时）；
   * 以后它们再一起被勾起，这条连接直接起作用。彼此整合过的（连着又短又宽的隧道）不压，反而互相带一把。
   * 纠正留下的抑制（补上的压住弄错的）也在这里起作用。抑制都会被情境变化削弱。返回这次被压住的。
   */
  _inhibit(active, { learn = true } = {}) {
    const now = this.clock();
    const ctx = this._contextNow(now);
    const before = new Map(active);
    const strong = [...before]
      .filter(([id, v]) => v >= CONTEST.strongAt && this.sources[id] && this.sources[id].fragments.length)
      .sort((a, b) => b[1] - a[1]);
    const tokMap = new Map(strong.map(([id]) => [id, sourceTokens(this.sources[id].fragments)]));
    const compMap = learn ? competeIndex(this) : null;
    const lost = new Set();
    for (const [win, top] of strong) {
      if (lost.has(win)) continue;
      for (const [lose, v] of strong) {
        if (lose === win || v > top || lost.has(lose) || !this._rivals(win, lose, tokMap)) continue;
        const t = this._tunnel(win, lose);
        if (t && !t.dormant && t.width >= CONTEST.integratedWidth) {
          active.set(lose, Math.min(1, (active.get(lose) || v) + CONTEST.help * top));
          continue;
        }
        lost.add(lose);
        if (!learn) continue;
        const ck = `${win}|${lose}`;
        const x = compMap.get(ck);
        if (!x) {
          const entry = { kind: 'compete', from: win, to: lose, strength: CONTEST.start, born: now, used: now, ctx: this._ctxIds(ctx) };
          this.inhibitions.push(entry);
          compMap.set(ck, entry);
        } else {
          const k = fading(x.strength, x.used, now, CONTEST.halfLifeDays);
          x.strength = round(Math.min(CONTEST.max, k + CONTEST.perWin * (1 - k / CONTEST.max)));
          x.used = now;
        }
      }
    }
    const fired = [];
    for (const x of this.inhibitions) {
      if (!before.has(x.from) || !active.has(x.to)) continue;
      const correct = x.kind !== 'compete';
      if (!correct) {
        const t = this._tunnel(x.from, x.to);
        if (t && !t.dormant && t.width >= CONTEST.integratedWidth) continue;
      }
      const k = fading(x.strength, x.used, now, correct ? CONTEST.correctHalfLifeDays : CONTEST.halfLifeDays) * this._renewal(x, ctx);
      if (k < CONTEST.quiet) continue;
      const left = active.get(x.to) - k * before.get(x.from);
      if (left < SURFACE.minPass) active.delete(x.to); else active.set(x.to, left);
      fired.push(x.to);
      if (!learn || !correct) continue;
      x.strength = round(Math.min(CONTEST.correctMax, k + CONTEST.perUse * (1 - k / CONTEST.correctMax)));
      x.used = now;
    }
    return fired;
  }

  /** 去甲肾上腺素：高时强的更强、弱的更弱（选择性增益）；太高了全都变差（倒 U）。低于基线时不起作用。 */
  _neGain(active) {
    if (!active.size) return;
    const level = chemLevel(this.chem, 'ne', this.clock());
    const g = Math.max(0, CHEM.neSelect * (level - CHEM.base) / CHEM.base);
    const over = Math.max(0, level - CHEM.neOverload) * CHEM.neOverloadCost;
    if (!g && !over) return;
    const top = Math.max(...active.values());
    for (const [id, v] of active) {
      const next = Math.min(1, v * (1 + 0.3 * g)) * (v / top) ** g * (1 - over);
      if (next < SURFACE.minPass) active.delete(id); else active.set(id, next);
    }
  }

  // ---------- 情境 ----------

  /** 当下情境：最近兴奋过的神经元，越近权重越大。 */
  _contextNow(now = this.clock()) {
    const out = new Map();
    for (const [id, at] of this._ctx) {
      const w = 0.5 ** ((now - at) / 60e3 / CONTEXT.halfLifeMinutes);
      if (w < 0.05) this._ctx.delete(id); else out.set(id, w);
    }
    return out;
  }

  /** 记下时要带走的情境：权重最大的几个。 */
  _ctxIds(ctx = this._contextNow()) {
    return [...ctx].sort((a, b) => b[1] - a[1]).slice(0, CONTEXT.keep).map(([id]) => id);
  }

  /** 记下时的情境和现在像多少：0~1。 */
  _contextMatch(ids, ctx = this._contextNow()) {
    if (!ids || !ids.length || !ctx.size) return 0;
    let sum = 0;
    for (const id of ids) sum += ctx.get(id) || 0;
    return Math.min(1, sum / Math.min(ids.length, 2));
  }

  /** 弄错的那件被纠正了：补上的那件伸出一条抑制隧道压住它。和补上的事说的是同一回事（相似）才算，几乎一样的不算错。 */
  _extinguish(home, fresh, suspects) {
    const tokens = fragmentTokens(fresh);
    for (const id of suspects) {
      const old = this.sources[id];
      if (!old || old === home || !old.fragments.length) continue;
      const sim = similarity(old.fragments[0], tokens);
      if (sim < INTERFERE.similar || sim >= INTERFERE.rehearse) continue;
      if (this.inhibitions.some((x) => x.from === home.id && x.to === id)) continue;
      const now = this.clock();
      this.inhibitions.push({ kind: 'correct', from: home.id, to: id, strength: CONTEST.correctStart, born: now, used: now, ctx: this._ctxIds() });
      this._log('消退', `「${home.title}」压住了以前弄错的「${old.title}」`, [home.id, id]);
    }
  }

  /** 激活沿隧道传出去。直接改写 active，返回每个球隔了几跳、从哪来。dream：REM 里 ACh 高、NE 几乎为零，传得远。 */
  _spread(active, { dream = false } = {}) {
    const hops = new Map();
    const via = new Map();
    for (const id of active.keys()) hops.set(id, 0);
    let frontier = [...active.keys()];
    const adj = this._adjacency();
    const now = this.clock();
    // 乙酰胆碱高，旧记忆之间往下传的联想被压一点（直接被点亮的不受影响）
    const ach = dream ? 1 : Math.min(1, 2 - chemEffect(this.chem, 'ach', now));
    const maxHops = dream ? SURFACE.maxHops + 2 : SURFACE.maxHops;
    for (let hop = 1; hop <= maxHops && frontier.length; hop++) {
      const next = new Set();
      const reach = ach * (dream && hop > 1 ? 1.5 : 1);
      for (const id of frontier) {
        for (const e of this._neighbors(id, adj)) {
          const pass = active.get(id) * transmit(e) * (1 + ORDER.bias * e.dir) * reach;
          if (pass < SURFACE.minPass || pass <= (active.get(e.to) || 0)) continue;
          active.set(e.to, pass);
          hops.set(e.to, hop);
          via.set(e.to, { from: id, to: e.to, hop, width: e.width });
          next.add(e.to);
        }
      }
      frontier = [...next];
    }
    return { hops, via };
  }

  /**
   * 走神：一段记忆自己冒出来。优先顺着没整理的念头想，否则按情绪和清晰度随机挑一个。
   * 不算回忆：要是走神也能推迟遗忘、加粗隧道，就什么都忘不掉了。
   */
  /** weak：这次算多强的提取。走神是弱提取；回神时翻一翻手边不算。 */
  drift(random = Math.random, { about = null, weak = WANDER.recall } = {}) {
    const all = Object.values(this.sources).filter((s) => s.fragments.length && !s.copyOf);
    if (!all.length) return { items: [], edges: [] };
    // 刚才卡在嘴边的，走神时最容易自己冒出来
    const ripe = about ? null : this._ripeTip();
    const want = !about && !ripe ? this._strongestWant() : null;
    const pulled = want && random() < want.w * DESIRE.drift ? { text: want.text } : null;
    const thought = about ? { text: about } : pulled || (!ripe && this.cache.length && random() < 0.3 ? this.sleepBatch(1)[0] : null);
    const probe = thought ? tokenize(thought.text) : new Set();
    let active = ripe ? new Map([[ripe.id, 1]]) : thought ? this._seedFromText(probe) : new Map();
    const heavy = this._e('忧') + this._e('悲');
    // 血清素低，门槛更低，更容易陷进去
    const from = RUMINATE.from * Math.max(0.3, chemEffect(this.chem, 'ht', this.clock(), 1));
    if (heavy < from || (this.psyche.rumination && !(this.sources[this.psyche.rumination] || {}).fragments?.length)) this.psyche.rumination = null;
    let ruminating = null;
    if (!active.size) {
      const rum = this.psyche.rumination;
      if (rum && random() < Math.min(0.9, heavy)) {
        // 又想起那件事：这次是真的在想，越想越清楚，也越难受
        ruminating = rum;
        active = new Map([[rum, 1]]);
        // 反刍耗神，也慢慢压低血清素
        this.inner.exert(RUMINATE.strain);
        chemBump(this.chem, 'ht', -RUMINATE.ht, this.clock());
      } else {
        const feeling = this._strongest();
        const weigh = (s) => {
          const tone = this._tone(s);
          const mood = feeling && tone && tone.name === feeling.name ? 1 + 2 * feeling.value : 1;
          const curious = s.fragments.some((f) => f.kind === 'gap' && f.open) ? GAP.driftPull * (1 + this._e('思')) : 1;
          return (0.2 + (tone ? tone.strength : 0)) * (0.3 + this._clarity(s)) * mood * this._moodFit(s) * curious;
        };
        let pick = random() * all.reduce((sum, s) => sum + weigh(s), 0);
        const seed = all.find((s) => (pick -= weigh(s)) <= 0) || all[all.length - 1];
        active = new Map([[seed.id, 1]]);
        const tone = this._tone(seed);
        if (heavy >= from && tone && NATURE[tone.name] && NATURE[tone.name].v < 0 && !seed.fragments.some((f) => f.letGo)) this.psyche.rumination = seed.id;
      }
    }
    const { hops, via } = this._spread(active);
    this._neGain(active);
    this._inhibit(active, { learn: false });
    // 走神也是提取，只是弱一些；反刍那件是真的在想
    const items = [...active]
      .filter(([id]) => this.sources[id].fragments.length && !this.sources[id].copyOf)
      .sort((a, b) => b[1] - a[1])
      .slice(0, DRIFT_LIMIT)
      .map(([id, value]) => this._surfaceItem(this.sources[id], round(value), hops.get(id), probe, id === ruminating ? 1 : weak));
    if (ripe && items[0] && items[0].id === ripe.id) items[0].popped = ripe.cue;
    if (ruminating && items[0] && items[0].id === ruminating) items[0].ruminating = true;
    const shown = new Set(items.map((i) => i.id));
    const edges = [...via.values()].filter((e) => shown.has(e.to) && shown.has(e.from));
    if (weak) for (const e of edges) {
      const t = this._tunnel(e.from, e.to);
      if (t) this._use(t, SURFACE.use * WANDER.use * weak / WANDER.recall);
    }
    return { items, edges, ruminating };
  }

  /** 情绪越强、没整理的念头越多、手边的事越多，下一次走神来得越快。 */
  /** 心绪乱不乱：情绪、手上的念头、想要的，0 到 1。 */
  _restless() {
    const feeling = this._strongest();
    const emotion = feeling ? feeling.value : 0;
    // 用户的安排只是替用户记着日子，没到那天不算它心里挂着的事
    const due = new Set(this.dueDesk().map((d) => d.id));
    const onDesk = this.desk.filter((d) => !d.plan || due.has(d.id)).length;
    const thoughts = Math.min(1, (this.cache.reduce((sum, t) => sum + t.activity, 0) + onDesk) / PACE.fullThoughts);
    const want = this._strongestWant();
    const longing = want ? want.w * DESIRE.pull : 0;
    return 1 - (1 - emotion) * (1 - thoughts) * (1 - longing);
  }

  museInterval() {
    // 累了更容易走神
    return PACE.calmMinutes * (PACE.restlessMinutes / PACE.calmMinutes) ** this._restless() * 60000 * this.focus();
  }

  /** 它说好过多久再起来，就听它的；没说就看心绪。 */
  museDue(now = this.clock()) {
    return this.musing.next ? now >= this.musing.next : now - this.musing.last >= this.museInterval();
  }

  planRest(minutes) {
    const n = Number(minutes);
    if (!Number.isFinite(n) || minutes === null || minutes === undefined) return null;
    const clamped = Math.round(Math.min(REST_MINUTES.max, Math.max(REST_MINUTES.min, n)));
    this.musing.next = this.clock() + clamped * 60000;
    return clamped;
  }

  museAllowed(dailyLimit) {
    if (!(Number(dailyLimit) > 0)) return true; // 0 / 负数 = 不限制
    const today = dayOf(this.clock());
    return this.musing.day !== today || this.musing.calls < dailyLimit;
  }

  /**
   * 听惯了的短话（“嗯嗯”“好”“哈哈”）是自动处理的：很短、不是在问、而且以前已经听过好几次，
   * 就不再单独停下来体会它让自己有什么感受。第一次听到、或者是个问题，照样认真体会。
   */
  isRoutine(message, { images = 0, quote = null } = {}) {
    if (images || quote) return false;
    const raw = String(message || '');
    const norm = (t) => String(t || '').replace(/[\s\p{P}\p{S}]/gu, '');
    const text = norm(raw);
    if (!text || text.length > ROUTINE.chars || /[?？吗呢么]/.test(raw)) return false;
    // 带情绪、委屈、敷衍或疲惫信号的短句不能当无意义口头禅跳过
    if (/算了|没事|好吧|随便|累|烦|难受|委屈|生气|气死|无语|想你|呜|哭|痛|怕|讨厌|滚|呵/.test(text)) return false;
    let seen = 0;
    for (const e of this.stream.entries) if (e.kind === 'heard' && norm(e.text) === text && ++seen > ROUTINE.heard) break;
    // 这一句自己已经记进经历流了，不算以前听过
    return seen - 1 >= ROUTINE.heard;
  }

  /**
   * 自己的时间里，要不要起来做点什么：默认只是走神（不费脑子）。
   * 心绪越乱、念头越多、越想要什么、或者答应过用户什么，越可能起身去做；起身后做不做、做什么还是它自己定。
   */
  urge() {
    const promised = this.desk.some((d) => d.promised) ? URGE.promised : 0;
    return 1 - (1 - this._restless()) * (1 - promised);
  }

  /** 按钮触发的走神不计入每日次数。 */
  noteMuse({ counted = true } = {}) {
    const now = this.clock();
    const today = dayOf(now);
    if (this.musing.day !== today) { this.musing.day = today; this.musing.calls = 0; }
    if (counted) this.musing.calls++;
    this.musing.last = now;
    this.musing.next = 0;
  }

  /** 说出口才算真的想起了那段记忆。 */
  noteSpoke(id) {
    if (this.sources[id]) for (const f of this.sources[id].fragments) this._recollect(f);
  }

  // ---------- 用户在不在 ----------

  /** 页面开了或关了。只有真的变了才算一件事。 */
  setPresence(open) {
    if (this.presence.open === open) return false;
    this.presence = { open, since: this.clock() };
    this.record('presence', open ? '用户上线了' : '用户下线了');
    return true;
  }

  presencePrompt() {
    const ago = agoText(this.clock() - this.presence.since);
    const page = this.presence.open ? `用户在线（${ago}上线的）` : `用户不在线（${ago}下线的）`;
    const last = this.lastChat ? `用户上次和你说话是 ${agoText(this.clock() - this.lastChat)}前。` : '用户还没和你说过话。';
    return `${page}。这只说明在不在线，不代表人就在手机跟前，也不知道用户在做什么。${last}`;
  }

  /** 从记忆里认出用户叫什么。 */
  userNames() {
    const names = new Set();
    const collect = (x) => {
      const patterns = x.origin === 'user' ? [NAMED_BY_ANYONE, NAMED_BY_USER] : [NAMED_BY_ANYONE];
      for (const pattern of patterns) {
        for (const m of String(x.text).matchAll(pattern)) {
          const name = m[1] || m[2];
          if (!NOT_A_NAME.test(name)) names.add(name);
        }
      }
    };
    for (const s of Object.values(this.sources)) s.fragments.forEach(collect);
    this.cache.forEach(collect);
    return [...names];
  }

  /** 这句话里有没有提到用户。 */
  mentionsUser(text) {
    const clean = String(text || '');
    return clean.includes('用户') || this.userNames().some((name) => clean.includes(name));
  }

  /** 空闲时真的想到过用户的时刻。被问起时照这个答，不用当场编。 */
  missedPrompt() {
    const now = this.clock();
    const moments = this.stream.entries.filter((e) => e.kind === 'missed' && now - e.at < MISSED.days * DAY).slice(-MISSED.listed);
    if (!moments.length) return `最近 ${MISSED.days} 天，空闲时没有你想到用户的记录。`;
    return moments.map((e) => `- ${whenAt(e.at, now)}：${e.text}`).join('\n');
  }

  // ---------- 图书馆（可自由新建多本书；篇数与总字数均设安全上限） ----------

  _notebookTotalChars() {
    let total = 0;
    for (const n of this.notebook) total += String(n.text || '').length;
    return total;
  }

  writeNote({ book, title, subtitle, text, id } = {}) {
    const added = String(text || '').trim();
    if (!added) throw new Error('内容不能为空');
    const now = this.clock();
    const sub = String(subtitle || '').trim().slice(0, NOTEBOOK.subtitleChars);
    const bk = String(book || '').trim().slice(0, NOTEBOOK.bookChars);
    if (id) {
      const piece = this.notebook.find((n) => n.id === String(id));
      if (!piece) throw new Error(`图书馆里没有 ${id}`);
      if (piece.text.length + 2 + added.length > NOTEBOOK.chars) throw new Error('这一篇写太长了，新开一章吧');
      if (this._notebookTotalChars() + 2 + added.length > NOTEBOOK.totalChars) throw new Error('图书馆总字数已达上限，请先精简或撤下旧篇目再写');
      piece.text += `\n\n${added}`;
      if (sub && !piece.subtitle) piece.subtitle = sub; // 没有副标题的旧篇可以补一个，已有的不能改
      if (bk) piece.book = bk;
      else if (!piece.book) piece.book = NOTEBOOK.defaultBook;
      piece.touched = now;
      return { piece, added };
    }
    if (added.length > NOTEBOOK.chars) throw new Error('单篇一次写太长了，可以分章来写');
    if (this.notebook.length >= NOTEBOOK.pieces) throw new Error('图书馆书架放满了，可以整理旧篇或接着写已有的篇目');
    if (this._notebookTotalChars() + added.length > NOTEBOOK.totalChars) throw new Error('图书馆总字数已达上限，请先精简或撤下旧篇目再写');
    const name = String(title || '').trim() || added.split('\n')[0];
    const piece = {
      id: `n${this.nextNote++}`,
      book: bk || NOTEBOOK.defaultBook,
      title: name.slice(0, NOTEBOOK.titleChars),
      ...(sub ? { subtitle: sub } : {}),
      text: added,
      at: now,
      touched: now,
    };
    this.notebook.push(piece);
    return { piece, added };
  }

  /** 改图书馆藏书：换掉或删掉一段（find 要刚好出现一次），改书名/标题/副标题，或撤下整篇。 */
  editNote({ id, book, find, replace = '', title, subtitle, tear } = {}) {
    const i = this.notebook.findIndex((n) => n.id === String(id));
    if (i < 0) throw new Error(`图书馆里没有 ${id}`);
    const piece = this.notebook[i];
    if (tear) {
      this.notebook.splice(i, 1);
      return { torn: true, id: piece.id, book: piece.book || NOTEBOOK.defaultBook, title: piece.title };
    }
    const what = [];
    if (find != null && String(find) !== '') {
      const from = String(find);
      const count = piece.text.split(from).length - 1;
      if (!count) throw new Error('那篇里没有这段话，先用 read_notebook 看看原文');
      if (count > 1) throw new Error(`这段话在那篇里出现了 ${count} 次，多带几个字让它只出现一次`);
      const to = String(replace || '');
      const text = piece.text.replace(from, () => to).replace(/\n{3,}/g, '\n\n').trim();
      if (!text) throw new Error('改完就空了；想不要这篇就用 tear 撤下');
      if (text.length > NOTEBOOK.chars) throw new Error('改完太长了');
      if (this._notebookTotalChars() - piece.text.length + text.length > NOTEBOOK.totalChars) throw new Error('改完超出图书馆总字数上限');
      piece.text = text;
      what.push(to ? '换了一段' : '删了一段');
    }
    if (book != null && String(book).trim()) {
      piece.book = String(book).trim().slice(0, NOTEBOOK.bookChars);
      what.push(`归入《${piece.book}》`);
    }
    if (title != null && String(title).trim()) {
      piece.title = String(title).trim().slice(0, NOTEBOOK.titleChars);
      what.push('改了标题');
    }
    if (subtitle != null) {
      const sub = String(subtitle).trim().slice(0, NOTEBOOK.subtitleChars);
      if (sub) piece.subtitle = sub; else delete piece.subtitle;
      what.push(sub ? '改了副标题' : '去掉了副标题');
    }
    if (!what.length) throw new Error('要写清楚改什么：book、find/replace、title、subtitle，或 tear');
    piece.touched = this.clock();
    return { id: piece.id, book: piece.book || NOTEBOOK.defaultBook, title: piece.title, what: what.join('、'), chars: piece.text.length };
  }

  noteDetail(id) {
    const piece = this.notebook.find((n) => n.id === id);
    return piece ? { id: piece.id, book: piece.book || NOTEBOOK.defaultBook, title: piece.title, subtitle: piece.subtitle || '', text: piece.text, ago: agoText(this.clock() - piece.touched) } : null;
  }

  /** 图书馆全部篇目，按写下的先后，保留所属书名。 */
  bookPieces() {
    return [...this.notebook].sort((a, b) => a.at - b.at).map(({ id, book, title, subtitle = '', text, at }) => ({
      id, book: book || NOTEBOOK.defaultBook, title, subtitle, text, at,
    }));
  }

  _notesByRecent() {
    return [...this.notebook].sort((a, b) => b.touched - a.touched);
  }

  notebookPrompt(bookFilter = '') {
    if (!this.notebook.length) return '（图书馆书架还是空的，想开几本书、写什么全由你决定）';
    const now = this.clock();
    const filter = String(bookFilter || '').trim();
    const counts = new Map();
    for (const n of this.notebook) {
      const bk = n.book || NOTEBOOK.defaultBook;
      counts.set(bk, (counts.get(bk) || 0) + 1);
    }
    const list = filter ? this._notesByRecent().filter((n) => (n.book || NOTEBOOK.defaultBook) === filter) : this._notesByRecent();
    if (filter && !list.length) return `（图书馆里还没有《${filter}》这本书；现有书目：${[...counts.keys()].map((b) => `《${b}》`).join('、')}）`;
    const head = filter
      ? `《${filter}》共 ${list.length} 篇：`
      : `图书馆共 ${counts.size} 本书、${this.notebook.length} 篇（书目：${[...counts.entries()].map(([b, c]) => `《${b}》${c}篇`).join(' · ')}）：`;
    const limit = filter ? 50 : NOTEBOOK.listed;
    const shown = list.slice(0, limit).map((n) => `- [${n.book || NOTEBOOK.defaultBook}] ${n.id}《${n.title}》${n.subtitle ? `（${n.subtitle}）` : ''}${n.text.length} 字，${agoText(now - n.touched)}写的`);
    const more = list.length - shown.length;
    return `${head}\n${shown.join('\n')}${more > 0 ? `\n（还有更早的 ${more} 篇，可用 read_notebook 指定 book 查看）` : ''}`;
  }

  // ---------- 手边与离开的日子 ----------

  _nearIds(text) {
    return [...this._seedFromText(tokenize(text))].sort((a, b) => b[1] - a[1]).slice(0, DESK.near).map(([id]) => id);
  }

  /** 把没说完的想法放到手边。差不多的事不重复放；放满时，最久没碰的退回思绪缓存。 */
  /** 放到手边。promised：这是答应过用户的事；dueAt/dueDay：前瞻记忆的到期时间点；plan：用户自己说的安排（不是它答应的）。 */
  putDown(text, keywords = [], { promised = false, dueAt = null, dueDay = null, plan = false } = {}) {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('要放下的内容不能为空');
    const now = this.clock();
    const same = this.desk.find((d) => similarity({ text: clean }, tokenize(d.text)) >= DESK.sameAt);
    if (same) {
      same.touched = now;
      if (promised) same.promised = true;
      if (dueAt) { same.dueAt = dueAt; same.dueDay = dueDay || dayOf(dueAt); }
      return same;
    }
    const item = {
      id: `d${this.nextDesk++}`,
      text: clean,
      keywords: (Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 8),
      at: now,
      touched: now,
      notes: [],
      near: this._nearIds(clean),
      ...(promised ? { promised: true } : {}),
      ...(plan && !promised ? { plan: true } : {}),
      ...(dueAt ? { dueAt, dueDay: dueDay || dayOf(dueAt) } : {}),
    };
    this.desk.push(item);
    // 手边上限：普通念头最多 DESK.max 条；挂着未来时间点的前瞻事项不挤普通名额，单独保留最多 24 条未到期事项
    const regular = this.desk.filter((d) => !d.dueAt);
    if (regular.length > DESK.max) {
      const own = regular.filter((d) => !d.promised);
      this._returnToThoughts((own.length ? own : regular).reduce((a, b) => (b.touched < a.touched ? b : a)));
    }
    const scheduled = this.desk.filter((d) => d.dueAt);
    if (scheduled.length > 24) {
      const past = scheduled.filter((d) => d.dueAt < now);
      const out = past.length
        ? past.reduce((a, b) => (b.dueAt < a.dueAt ? b : a)) // 过了的里面最早的
        : scheduled.reduce((a, b) => (b.dueAt > a.dueAt ? b : a)); // 都没到就退最远的
      this._returnToThoughts(out);
    }
    return item;
  }

  /** 前瞻记忆：时钟走到某件手边事项的那一天（或过了时间点 18 小时内），由时间本身唤醒。 */
  dueDesk(now = this.clock()) {
    const today = dayOf(now);
    return this.desk
      .filter((d) => d.dueAt && (d.dueDay === today || (now >= d.dueAt && now - d.dueAt <= 0.75 * DAY)))
      .sort((a, b) => Math.abs(a.dueAt - now) - Math.abs(b.dueAt - now));
  }

  _deskText(item) {
    const last = item.notes[item.notes.length - 1];
    return last ? `${item.text}\n后来想到：${last.text}` : item.text;
  }

  _returnToThoughts(item) {
    this.desk = this.desk.filter((d) => d !== item);
    this.jot(this._deskText(item), item.keywords, { origin: 'self' });
  }

  /** 空闲时接着做手边的事，把进展记在上面。 */
  workOn(id, note) {
    const item = this.desk.find((d) => d.id === id);
    if (!item) throw new Error(`手边没有 ${id}`);
    const clean = String(note || '').trim();
    if (!clean) throw new Error('进展不能为空');
    const now = this.clock();
    item.notes = [...item.notes, { at: now, text: clean }].slice(-DESK.notes);
    item.touched = now;
    item.near = this._nearIds(this._deskText(item));
    return item;
  }

  /** 做完或不想要了就拿走。想过的东西回到思绪缓存，由规则决定留不留。 */
  clearDesk(id) {
    const item = this.desk.find((d) => d.id === id);
    if (!item) throw new Error(`手边没有 ${id}`);
    this._returnToThoughts(item);
    return item;
  }

  _fadeDesk(now) {
    // 挂着未来时间点的前瞻事项在到期后 2 天内不会被提前搁置
    const stale = this.desk.filter((d) => (d.dueAt ? now - d.dueAt >= 2 * DAY : now - d.touched >= DESK.forgetDays * DAY));
    for (const item of stale) {
      this._returnToThoughts(item);
      this._log('搁置', `手边的一件事搁太久，退回思绪里了：${item.text.slice(0, 30)}`, item.near.filter((id) => this.sources[id]));
    }
    return stale.length > 0;
  }

  /** 最久没碰的那件，走神时优先接着做。 */
  nextDeskItem() {
    return this.desk.length ? this.desk.reduce((a, b) => (b.touched < a.touched ? b : a)) : null;
  }

  deskAbout(item) {
    return this._deskText(item);
  }

  deskPrompt() {
    const now = this.clock();
    if (!this.desk.length) return '（空）';
    const dueIds = new Set(this.dueDesk(now).map((d) => d.id));
    return this.desk.map((d) => {
      const notes = d.notes.map((n) => `\n  ${whenAt(n.at, now)}接着想到：${n.text}`).join('');
      const dueTag = d.dueDay ? (dueIds.has(d.id) ? `，到点了（${d.dueDay}）` : `，定在 ${d.dueDay}`) : '';
      return `- ${d.id}（${whenAt(d.at, now)}，${d.promised ? '答应用户的，还没做' : d.plan ? '用户的安排' : '放下'}${dueTag}）${d.text}${notes}`;
    }).join('\n');
  }

  /** 事情发生的那一刻就写下来。 */
  // ---------- 事实底账（append-only，压不掉的那层） ----------

  /** 记一件确定发生过的事。默认用户说的；拿不准就传 certainty:'probable'。 */
  ledgerRecord(text, { who = '用户', certainty = 'confirmed', source = 'dialogue', tags = [] } = {}) {
    return this.ledger.append({ who, event: text, certainty, source, tags });
  }

  /** 更正账本里的一行：原行留着，另起一行指回去。 */
  ledgerCorrect(id, text, who = '用户') {
    return this.ledger.correct(id, text, who);
  }

  /** 只读账本视图（给画像、接口），不产生副作用。 */
  ledgerView(limit = 40) {
    return this.ledger.view(limit);
  }

  /** 动态门线：这句问话的关键词和账本里的事对不对得上（只读，不改任何状态）。 */
  ledgerGate(message, opts = {}) {
    return this.ledger.gateFor(message, opts);
  }

  /**
   * 最近发生的事的冻结快照：同一时间窗口内复用同一份，提示词尾部不乱动，护住前缀缓存。
   * build 默认从经历流底部抽最近原文。
   */
  frozenSnapshot(force = false) {
    return this.ledger.frozenSnapshot(() => {
      const recent = this.stream.since(0).filter((e) => !QUIET_KINDS.has(e.kind)).slice(-8);
      return this.stream.lines(recent);
    }, { compressionMark: this.archive.length, force });
  }

  // ---------- 思维经验（草稿→终稿不一样才抽一条） ----------

  /** 从一次"草稿→终稿"里学判断。一样就不记，不一样才抽一条、反复印证才当规矩。 */
  learnDraft(draft, final, scene = '', model = '') {
    return this.draftLearning.learn({ draft, final, scene, model, now: this.clock() });
  }

  /** 只读思维经验视图。 */
  draftView(limit = 12) {
    return this.draftLearning.view(limit);
  }

  /** 删掉一条不灵的思维经验。 */
  draftForget(id) {
    return this.draftLearning.drop(id);
  }

  record(kind, text, extra) {
    this.inner.tick(this.clock());
    return this.stream.append(kind, text, { ...extra, clock: this.inner.reading() });
  }

  /** 上次说话之后，它自己经历过的事。 */
  lived() {
    return this.stream.since(this.lastChat || 0).filter((e) => !QUIET_KINDS.has(e.kind));
  }

  /** 隔得够久、手边或这段时间确实有东西，回来时才值得先翻一翻。 */
  returning() {
    if (!this.lastChat || this.clock() - this.lastChat < RETURN_AFTER_MINUTES * 60000) return false;
    return this.desk.length > 0 || this.lived().length > 0;
  }

  /** 翻手边的东西时顺带想起的记忆。和走神一样，不算回忆。 */
  glance() {
    const about = this.desk.map((d) => this._deskText(d)).join('\n');
    if (!about || !this._seedFromText(tokenize(about)).size) return { items: [], edges: [] };
    return this.drift(Math.random, { about, weak: 0 });
  }

  gapText() {
    return this.lastChat ? agoText(this.clock() - this.lastChat) : '';
  }

  /** recollect：这次算多强的提取。1 是认真想起，走神是弱提取，0 不算。 */
  _surfaceItem(source, activation, hop, probe, recollect = 1) {
    const k = recollect === true ? 1 : Number(recollect) || 0;
    const vivid = activation >= SURFACE.vivid;
    const budget = vivid
      ? SURFACE.vividChars + ((activation - SURFACE.vivid) / (1 - SURFACE.vivid)) * (SURFACE.vividMaxChars - SURFACE.vividChars) + Math.min(1, source.reads / 10) * SURFACE.habitChars
      : SURFACE.faintChars;
    const related = (f) => [...sourceTokens([f])].filter((t) => probe.has(t)).length;
    const lines = [];
    let used = 0;
    for (const f of [...source.fragments].sort((a, b) => related(b) - related(a) || b.at - a.at)) {
      if (lines.length && used + f.text.length > budget) break;
      const chars = Array.from(f.text);
      const clipped = chars.length > budget ? `${chars.slice(0, budget).join('')}…` : f.text;
      lines.push(this._recite(f, clipped));
      used += clipped.length;
      if (!vivid) break;
      if (k) {
        // 放下了的事，想起来不再把那份难受带回来
        if (f.emotion && NATURE[f.emotion.name] && !f.letGo) this._stir(f.emotion.name, f.emotion.value * REEVOKE * k);
        this._recollect(f, k);
      }
    }
    if (vivid) this._excite(source); // 走神冒出来的也算兴奋过
    else this._energize(source, VIGOR.pass);
    if (vivid && k >= 1) this.readThisTurn.add(source.id);
    return { id: source.id, title: source.title, activation, hop, vivid, lines };
  }

  /** 想起时打开了改写窗口（当时的感受和记忆里的不一样）、还没被重新讲过的记忆。 */
  retellBatch(limit = RETELL.batch) {
    const out = [];
    for (const s of Object.values(this.sources)) {
      if (s.copyOf) continue;
      for (const f of s.fragments) {
        if (!f.skill && !f.kind && f.stage === 0 && f.text.length >= RETELL.minChars && f.rewrite) out.push(f);
      }
    }
    return out.sort((a, b) => (b.recalls - b.retold) - (a.recalls - a.retold)).slice(0, limit);
  }

  /** 换成重新讲过的版本。只能变短，不能多出东西；原文留在 raw。 */
  retell(f, text) {
    const clean = String(text || '').trim();
    const next = clean && clean.length <= f.text.length ? clean : gistOf(f);
    if (next && next !== f.text) {
      f.raw = f.raw || f.text;
      f.text = next;
    }
    f.retold = f.recalls;
    delete f.rewrite;
  }

  // ---------- 思绪缓存：短期记忆，可以零碎、可以是错的 ----------

  _strongest() {
    const top = EMOTIONS.map((name) => ({ name, value: this._e(name) })).sort((a, b) => b.value - a.value)[0];
    return top.value >= 0.2 ? top : null;
  }

  /** 记下一闪而过的想法。再次想到相似内容时只让它重新活跃。 */
  /** 更新短时工作记忆里的活跃实体窗（最近 45 分钟、最多 12 个），供指代绑定。 */
  _trackEntities(text) {
    const now = this.clock();
    this._recentEntities = (this._recentEntities || []).filter((e) => now - e.at <= 45 * 60e3);
    const fresh = extractEntities(text);
    for (const word of fresh) {
      this._recentEntities = this._recentEntities.filter((e) => e.word !== word);
      this._recentEntities.push({ word, at: now });
    }
    if (this._recentEntities.length > 12) this._recentEntities = this._recentEntities.slice(-12);
    return fresh;
  }

  /**
   * 听到用户的话就自动进缓存，不依赖 AI 记得调用工具。
   * 关于用户自己的陈述活跃度高，下一次结算就会沉淀；带具体时间/动作/数值的具象事实有突显性加成，
   * 整理时会留下；纯寒暄照常淡忘，问题和太短的话不记。
   */
  hear(message) {
    const now = this.clock();
    const msgEnts = this._trackEntities(message);
    const activeEnts = (this._recentEntities || []).slice(-5).map((e) => e.word);
    const sents = splitSentences(message);
    const heard = [];
    for (const raw of sents) {
      const text = raw.trim();
      if (text.length < 4 || QUESTION.test(text)) continue;
      const aboutSelf = ABOUT_SELF.test(text);
      const salient = SALIENT_FACT.test(text);
      // 句中含指代词（她/他/它/那家…）或拆句后缺主语实体时，把工作记忆里的活跃实体绑到线索词上
      const needsBind = PRONOUN.test(text) || (sents.length > 1 && msgEnts.length > 0);
      const kw = needsBind ? activeEnts.filter((w) => !text.includes(w)).slice(0, 4) : [];
      const activity = aboutSelf ? 0.8 : (salient ? 0.66 : undefined);
      heard.push(this.jot(text, kw, { origin: 'user', ...(activity ? { activity } : {}) }));
      // 前瞻记忆：带未来时间点的事件挂到手边；若后续提到已完成/取消，只精确核销最匹配的一条，避免误清多条同类预约
      if (DONE_EVENT.test(text) && this.desk.some((d) => d.dueAt)) {
        let best = null;
        for (const d of this.desk) {
          if (!d.dueAt) continue;
          const sim = similarity({ text, keywords: kw }, sourceTokens([{ text: d.text, keywords: d.keywords }]));
          if (sim < 0.25) continue;
          const dist = Math.abs(d.dueAt - now);
          if (!best || sim > best.sim + 0.05 || (Math.abs(sim - best.sim) <= 0.05 && dist < best.dist)) {
            best = { d, sim, dist };
          }
        }
        if (best) this.clearDesk(best.d.id);
      } else {
        const due = extractDue(text, now);
        if (due) this.putDown(text, [...new Set([...msgEnts, ...kw])].slice(0, 6), { plan: true, dueAt: due.dueAt, dueDay: due.dueDay });
      }
    }
    return heard;
  }

  /** 自己说出口的话也会留下痕迹，和听到的话一样自动进缓存。 */
  speak(text) {
    if (String(text || '').length > EFFORT.longReply) this.inner.exert(EFFORT.reply);
    const said = [];
    for (const raw of splitSentences(text)) {
      const clean = raw.trim();
      if (clean.length < 4) continue;
      said.push(this.jot(clean, [], { origin: 'said' }));
    }
    return said;
  }

  /** 一来一回整段对话记成一件经历，问题也在里面，以后靠它想起“那次聊了什么”。 */
  episode(heard, said, opts = {}) {
    const q = String(heard || '').trim();
    const a = String(said || '').trim();
    if (!q || !a) return null;
    const cut = (x, n) => (x.length > n ? `${x.slice(0, n)}…` : x);
    const kw = (this._recentEntities || []).slice(-6).map((e) => e.word);
    return this.jot(`用户：${cut(q, 150)} ／ 我：${cut(a, 250)}`, kw, { origin: 'talk', ...(opts.activity ? { activity: opts.activity } : {}) });
  }

  jot(text, keywords = [], options = {}) {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('思绪内容不能为空');
    const tokens = tokenize(clean);
    const same = tokens.size && this.cache.find((t) => similarity({ text: clean }, tokenize(t.text)) >= 0.7);
    if (same) {
      same.activity = round(Math.min(1, same.activity + CACHE.revisit));
      same.hits++;
      // 它猜过的事被用户亲口说了，才算用户说的；反过来不会降级
      if (options.origin === 'user') same.origin = 'user';
      return same;
    }
    const emotion = this._strongest();
    const thought = {
      id: `t${this.nextThought++}`,
      text: clean,
      keywords: (Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 8),
      emotion,
      activity: round(Math.max(options.activity || 0, 0.5 + 0.5 * (emotion ? emotion.value : 0))),
      hits: 1,
      tick: this.tick,
      at: this.clock(),
      ...(options.origin ? { origin: options.origin } : {}),
    };
    this.cache.push(thought);
    if (this.cache.length > CACHE.max) {
      const lowest = this.cache.reduce((a, b) => (b.activity < a.activity ? b : a));
      this._dropThought(lowest);
    }
    return thought;
  }

  _dropThought(thought) {
    this.cache = this.cache.filter((t) => t !== thought);
    this._log('遗忘', `忘掉了一个念头`, [], { thought: thought.id, quiet: true });
  }

  _priority(t) {
    return t.activity + (t.emotion ? t.emotion.value : 0) + 0.2 * t.hits;
  }

  /** 把思绪沉淀进长期记忆。 */
  _settle(thought, text = thought.text, keywords = thought.keywords, emotion = thought.emotion) {
    const home = this.plant(text, keywords, { emotion: emotion || null, at: thought.at, origin: thought.origin, thoughts: [thought.id], surprise: thought.surprise || 0 });
    this.cache = this.cache.filter((t) => t !== thought);
    this._log('沉淀', `沉淀到「${home.title}」`, [home.id], { thought: thought.id, target: home.id, quiet: true });
    return home;
  }

  /** 清醒时：只顾得上最强烈、最常想到的几条。 */
  processAwake() {
    this.cache
      .filter((t) => t.activity >= 0.7 || (t.emotion && t.emotion.value >= 0.6) || t.hits >= 2)
      .sort((a, b) => this._priority(b) - this._priority(a))
      .slice(0, CACHE.awakeBatch)
      .forEach((t) => this._settle(t));
  }

  _fadeCache() {
    for (const t of [...this.cache]) {
      t.activity = round(t.activity - CACHE.fade * (1 - 0.6 * (t.emotion ? t.emotion.value : 0)));
      if (t.activity <= 0) this._dropThought(t);
    }
  }

  /** 回想时也会隐约想起还没整理的思绪，想起本身让它重新活跃。 */
  recallThoughts(query, limit = 5, skip = new Set()) {
    const probe = { text: String(query) };
    const hits = this.cache
      .filter((t) => !skip.has(t))
      .map((t) => ({ t, sim: similarity(probe, sourceTokens([t])) }))
      .filter((x) => x.sim >= 0.15)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, limit);
    for (const { t } of hits) {
      t.activity = round(Math.min(1, t.activity + CACHE.revisit));
      t.hits++;
    }
    return hits.map(({ t }) => t);
  }

  /** 睡眠时取一批待处理的思绪，全部都有机会，不只看强烈的。 */
  sleepBatch(size, seen = new Set()) {
    return this.cache
      .filter((t) => !seen.has(t.id))
      .sort((a, b) => this._priority(b) - this._priority(a))
      .slice(0, size);
  }

  /** 应用 AI 在睡眠中的整理结果。合并成的记忆必须来自这批思绪。 */
  consolidate(plan, batch) {
    const ids = new Map(batch.map((t) => [t.id, t]));
    let kept = 0;
    let forgotten = 0;
    for (const m of (plan && plan.memories) || []) {
      const from = (m.from || []).map((id) => ids.get(id)).filter((t) => t && this.cache.includes(t));
      if (!from.length || !String(m.text || '').trim()) continue;
      const emotion = from.map((t) => t.emotion).filter(Boolean).sort((a, b) => b.value - a.value)[0];
      const home = this.plant(m.text, m.keywords, { emotion: emotion || null, at: Math.min(...from.map((t) => t.at)), origin: from.every((t) => t.origin === from[0].origin) ? from[0].origin : (from.some((t) => t.origin === 'self') ? 'self' : undefined), thoughts: from.map((t) => t.id), surprise: Math.max(0, ...from.map((t) => t.surprise || 0)) });
      for (const t of from) {
        this.cache = this.cache.filter((x) => x !== t);
        this._log('沉淀', `沉淀到「${home.title}」`, [home.id], { thought: t.id, target: home.id, quiet: true });
        kept++;
      }
    }
    for (const id of (plan && plan.forget) || []) {
      const t = ids.get(id);
      if (t && this.cache.includes(t)) { this._dropThought(t); forgotten++; }
    }
    return { kept, forgotten };
  }

  /** 没有模型可用时，睡眠只靠规则：门槛比清醒时低。 */
  consolidateByRules(batch) {
    let kept = 0;
    for (const t of batch) {
      if (t.activity >= 0.6 || t.hits >= 2 || (t.emotion && t.emotion.value >= 0.3)) { this._settle(t); kept++; }
    }
    return { kept, forgotten: 0 };
  }

  endSleep() {
    for (const name of EMOTIONS) this.psyche.emotions[name] = round(this._e(name) * 0.3);
    const base = this._moodBase();
    this.psyche.mood = round(base + (this.psyche.mood - base) * MOOD.sleepEase);
    this.psyche.rumination = null;
    this.psyche.at = this.clock();
    this.offline();
    delete this.chem.da;
    delete this.chem.ach;
    this.chem.ne = { v: CHEM.wakeNe, at: this.clock() }; // 刚醒，去甲肾上腺素从低处慢慢回来
    this.endTurn();
  }

  /**
   * 离线整理：回放、定型、远处偶尔连上、改写窗口关上、练熟的变自动、搬家。睡觉时做；
   * 没开精力与困意时不睡，就每过一天在醒着时做一次。情绪、心境、神经递质不在这里动（那是睡眠本身的事）。
   */
  offline() {
    const since = this.psyche.sleptAt || 0;
    // NREM：NE、ACh 都低，挑着回放、定下来；REM：ACh 高、NE 几乎为零，离得远的偶尔连上
    const replayed = this._replay(since);
    this._settleTunnels(replayed);
    this._rem(since);
    // 这一轮整理过去，之前打开的改写窗口都关了
    for (const s of Object.values(this.sources)) for (const f of s.fragments) { delete f.rewrite; delete f.calmer; delete f.openUntil; }
    this.psyche.sleptAt = this.clock();
    this._automate();
    this._relocate();
  }

  /**
   * 回放：挑着放。上次醒来后兴奋过的事里，带情绪的、被捕获过的（要紧事前后的）、没弄明白的、和想要的事有关的优先，
   * 选中的按先后过一遍；有结果的那段再倒着放一遍；夹着放几条和它们相连的、存得深的旧隧道（交错，旧的不被新的挤掉）。
   * 返回这次被回放的隧道。
   */
  _replay(since) {
    const want = this._strongestWant();
    const wantTokens = want ? tokenize(want.text) : null;
    const today = Object.values(this.sources).filter((x) => x.fragments.length && !x.copyOf && x.excited && x.excited >= since);
    const todaySet = new Set(today.map((s) => s.id));
    const captured = (s) => s.fragments.some((f) => f.captured && f.captured >= since);
    const priority = (s) => {
      const tone = this._tone(s);
      return (tone ? tone.strength : 0) + (captured(s) ? 0.5 : 0)
        + (s.fragments.some((f) => f.kind === 'gap' && f.open) ? 0.5 : 0)
        + (wantTokens && similarity(s.fragments[0], wantTokens) > 0 ? 0.5 : 0)
        + (s.fragments.some((f) => f.practice) ? PRACTICE.replay : 0); // 想记住的，睡觉时优先回放
    };
    const seq = today.map((s) => ({ s, p: priority(s) }))
      .sort((a, b) => b.p - a.p || b.s.excited - a.s.excited)
      .slice(0, SLEEP.replayMax)
      .map((x) => x.s)
      .sort((a, b) => a.excited - b.excited);
    const replayed = new Set();
    const path = [];
    const links = [];
    for (let i = 1; i < seq.length; i++) {
      const [a, b] = [seq[i - 1], seq[i]];
      const gap = b.excited - a.excited;
      if (gap < ORDER.minGapMs || gap > SLEEP.replayGapMinutes * 60e3) continue; // 同一瞬间的分不出先后
      const t = this._tunnel(a.id, b.id);
      if (!t || t.dormant) continue;
      this._use(t, SLEEP.replayUse);
      this._point(t, a.id, ORDER.rate);
      replayed.add(t);
      links.push(i);
      if (path[path.length - 1] !== a.id) path.push(a.id);
      path.push(b.id);
    }
    // 倒放：从有结果的那件往回走，把通向它的一路再走一遍
    let end = -1;
    for (let i = seq.length - 1; i >= 0; i--) if (captured(seq[i])) { end = i; break; }
    for (const i of links.filter((i) => i <= end).reverse()) this._use(this._tunnel(seq[i - 1].id, seq[i].id), SLEEP.replayUse / 2);
    // 交错：夹着几条相连的、存得深的旧隧道
    const span = RULES.maxScale - RULES.minScale;
    let mixed = 0;
    for (const s of seq) {
      if (mixed >= SLEEP.interleave) break;
      const old = this.tunnels.find((t) => !t.dormant && !replayed.has(t) && (t.a === s.id || t.b === s.id)
        && !todaySet.has(t.a === s.id ? t.b : t.a) && (RULES.maxScale - t.length) / span >= SLEEP.deepAt);
      if (!old) continue;
      this._use(old, SLEEP.replayUse / 2);
      replayed.add(old);
      mixed++;
    }
    if (path.length >= 2) this._log('回放', `睡梦里把白天的 ${path.length} 件事挑着过了一遍`, path, { quiet: true, sequence: path });
    return replayed;
  }

  /** REM：ACh 高、NE 几乎为零，联想传得远。从今天带情绪最重的几件出发，偶尔和离得很远的一件连上一条试探的细线。 */
  _rem(since) {
    const today = Object.values(this.sources)
      .filter((x) => x.fragments.length && !x.copyOf && x.excited && x.excited >= since)
      .map((s) => ({ s, w: (this._tone(s) || { strength: 0 }).strength }))
      .sort((a, b) => b.w - a.w || b.s.excited - a.s.excited)
      .slice(0, SLEEP.remPairs)
      .map((x) => x.s);
    const out = [];
    for (const s of today) {
      const active = new Map([[s.id, 1]]);
      const { hops } = this._spread(active, { dream: true });
      const far = [...active]
        .filter(([id, v]) => id !== s.id && (hops.get(id) || 0) >= 3 && v >= SLEEP.remReach && this.sources[id] && this.sources[id].fragments.length
          && !this.sources[id].copyOf && !this._tunnel(s.id, id) && !this._touching(s.id, id))
        .sort((a, b) => b[1] - a[1])[0];
      if (!far) continue;
      const t = this._grow(s.id, far[0], 9, 1, 'reach');
      if (!t) continue;
      t.tentative = true;
      t.tagged = this.clock();
      out.push([s.id, far[0]]);
      this._log('梦里连上', `梦里「${s.title}」和「${this.sources[far[0]].title}」连到了一起`, [s.id, far[0]], { quiet: true });
    }
    return out;
  }

  /** 睡一觉：在很多个日子里反复用过的事练熟了。返回新练熟的。 */
  _automate() {
    const learned = [];
    for (const s of Object.values(this.sources)) {
      if (s.copyOf) continue;
      for (const f of s.fragments) {
        if (f.skill || (!f.rusty && f.stage !== 0)) continue; // 生疏过的，记模糊了也能练回来
        // 生疏过的再练几天就找回来；第一次学要练很多天
        const ready = f.rusty ? (f.relearnDays || 0) >= SKILL.relearnDays : (f.practiceDays || 0) >= SKILL.days && f.recalls >= SKILL.recalls;
        if (!ready) continue;
        const again = !!f.rusty;
        f.skill = true;
        delete f.rusty;
        delete f.practice;
        f.stability = FADE.maxStability;
        learned.push(f);
        this._log('熟练', again ? `「${s.title}」又找回手感了` : `「${s.title}」练熟了，以后不用想就会`, [s.id]);
      }
    }
    return learned;
  }

  /**
   * 刻意练习一件事：先试着把它想起来（不是重读，是提取），再对一遍原文。
   * 和平常想起走同一套规则；另外记下“想记牢”的意图。stop 就是不练了。
   */
  practice(id, { why = '', stop = false } = {}) {
    let s = this.sources[id];
    while (s && s.copyOf) s = this.sources[s.copyOf]; // 换了脑区的，练的是新的那份
    if (!s || !s.fragments.length) throw new Error(`没有 ${id} 这段记忆`);
    id = s.id;
    if (stop) {
      for (const f of s.fragments) delete f.practice;
      this._log('不练了', `「${s.title}」不再刻意去练`, [id], { quiet: true });
      return { id, stopped: true };
    }
    if (this._isSkill(s)) return { id, title: s.title, skill: true, feel: '已经不用想就会了' };
    const now = this.clock();
    for (const f of s.fragments) f.practice = { since: (f.practice && f.practice.since) || now, why: String(why || (f.practice && f.practice.why) || '').slice(0, 60) };
    const r = this.read(id); // 提取：沿隧道走过去、想起、对一遍
    this._log('练习', `试着把「${s.title}」想起来，又对了一遍`, [id], { quiet: true });
    return { id, title: s.title, text: r.text, feel: this._practiceFeel(s) };
  }

  /** 练到什么程度：只有一个粗略的感觉（元记忆），不是精确的数。 */
  _practiceFeel(s) {
    const f = s.fragments[0];
    const k = f.rusty ? (f.relearnDays || 0) / SKILL.relearnDays : Math.min((f.practiceDays || 0) / SKILL.days, f.recalls / SKILL.recalls);
    const today = f.practiced === dayOf(this.clock()) ? '，今天练过了' : '';
    return (k < 0.3 ? '还很生' : k < 0.7 ? '熟一些了' : '快熟了') + today;
  }

  /** 正在刻意练的事。 */
  practicePrompt() {
    const list = Object.values(this.sources)
      .filter((s) => !s.copyOf && s.fragments.some((f) => f.practice))
      .sort((a, b) => a.fragments[0].practice.since - b.fragments[0].practice.since)
      .slice(0, PRACTICE.listed);
    return list.length ? list.map((s) => `- ${s.id}「${s.title}」${s.fragments[0].practice.why ? `（${s.fragments[0].practice.why}）` : ''}：${this._practiceFeel(s)}`).join('\n') : '（没有）';
  }

  _isSkill(source) {
    return !!source && source.fragments.length > 0 && source.fragments.every((f) => f.skill);
  }

  /** 练熟的事：不带时间，也不带来源，就是“会”。 */
  skillPrompt() {
    const all = Object.values(this.sources).filter((s) => !s.copyOf).flatMap((s) => s.fragments).filter((f) => f.skill)
      .sort((a, b) => b.recalls - a.recalls)
      .slice(0, SKILL.listed);
    return all.length ? all.map((f) => `- ${f.text}`).join('\n') : '（还没有）';
  }

  /**
   * 睡一觉：白天长的都定型。被回放的，候选深度全定下来；没被回放的只留下一半候选，可及性按比例收一点。
   * 存得深的不收（选择性缩减）。
   */
  _settleTunnels(replayed = new Set()) {
    const span = RULES.maxScale - RULES.minScale;
    for (const t of this.tunnels) {
      t.settled = true;
      if (replayed.has(t)) t.labileLength = 0;
      else {
        t.labileLength = round((t.labileLength || 0) / 2);
        if ((RULES.maxScale - t.length) / span < SLEEP.deepAt) t.width = round(clamp(RULES.minScale + (t.width - RULES.minScale) * SLEEP.scale));
      }
      this._wear(t, 0, 0);
    }
  }

  _resetTurn() {
    this.turn = { acts: 0, chars: 0, behaviors: new Set(), skippedLooking: false, tools: new Set(), believed: new Set() };
  }

  /** 这一轮用了什么工具：看它是怎么做的。 */
  noteTool(name) {
    this.turn.tools.add(String(name));
    this.inner.exert(EFFORT.tool);
  }

  /** 真正动手做了一件事：上网、写东西、放下或拿走手边的事。 */
  noteAct() {
    this.turn.acts++;
  }

  /** 听到的话在问过去的事，而脑子里没有清楚浮现出什么：这时该去翻一翻。 */
  noteAsked(message, surfaced) {
    this.turn.skippedLooking = ASKS_PAST.test(String(message || '')) && !surfaced.items.some((i) => i.vivid);
  }

  _e(name) {
    return this.psyche.emotions[name] || 0;
  }


  /** 它自己报告感受的变化。hold：它决定不流露，难受的大部分压进心里。 */
  feel(changes = {}, { hold = false } = {}) {
    for (const name of EMOTIONS) {
      const delta = Number(changes && changes[name]);
      if (!Number.isFinite(delta) || !delta) continue;
      if (delta > 0) this._stir(name, delta, hold ? HOLD : 0);
      else this.psyche.emotions[name] = round(Math.max(0, this._e(name) + Math.max(-1, delta)));
    }
    return this.psyche.emotions;
  }

  /**
   * 一种感受起来了。来得慢的打折扣；心境好时好受的更容易起来，低落时难受的更容易；累了难受的来得更猛；
   * hold 是它决定不流露的比例，难受的那部分压进心里。它会冲淡相克的感受，也推着心境走一点。返回实际起来了多少。
   */
  _stir(name, amount, hold = 0) {
    const nature = NATURE[name];
    if (!nature || !(amount > 0)) return 0;
    const p = this.psyche;
    const bias = Math.max(0.3, 1 + MOOD.congruence * (p.mood || 0) * Math.sign(nature.v));
    const tired = nature.v < 0 ? 1 + BODY.irritable * (1 - this._energy()) : 1;
    // 血清素高，难受的来得慢一点；低，来得猛一点
    const calm = nature.v < 0 ? Math.max(0.2, 2 - chemEffect(this.chem, 'ht', this.clock())) : 1;
    const gain = Math.min(1, Math.min(1, amount) * nature.onset * bias * tired * calm);
    const now = this.clock();
    const arousal = AROUSAL[name] || 0;
    this._capture(chemBump(this.chem, 'ne', CHEM.nePerArousal * arousal * gain, now));
    // 血清素跟着“安不安全”走：受威胁、受挫压低它；平静的好受慢慢推高
    if (nature.v < 0) chemBump(this.chem, 'ht', -CHEM.htPerThreat * gain * arousal, now);
    else if (nature.v > 0 && arousal < 0.5) chemBump(this.chem, 'ht', CHEM.htPerSafe * gain, now);
    if (gain >= EFFORT.feelAt) this.inner.exert(EFFORT.feel * gain); // 强烈的感受也耗神
    const held = PENT.negative.includes(name) ? gain * Math.min(PENT.maxHold, hold) : 0;
    p.emotions[name] = round(Math.min(1, this._e(name) + gain - held));
    if (held) p.pent[name] = round(Math.min(1, (p.pent[name] || 0) + held));
    for (const [from, to, share] of DAMPEN) {
      // 只冲淡一部分：悲喜可以同时在
      if (from === name && this._e(to)) p.emotions[to] = round(Math.max(0, this._e(to) - Math.min(gain * share, this._e(to) * DAMPEN_MAX_SHARE)));
    }
    // 心境已经偏到这一边了，同样的事再推它推得少（习惯了这种好/这种坏）；往回推的照常
    const room = 1 - Math.max(0, (p.mood || 0) * Math.sign(nature.v));
    p.mood = round(Math.max(-1, Math.min(1, (p.mood || 0) + MOOD.impulse * nature.v * gain * room)));
    return gain;
  }

  /** 心境和这段记忆的情绪合不合：心情好时开心的事更容易想起，低落时难受的更容易。 */
  _moodFit(source) {
    const tone = this._tone(source);
    if (!tone || !NATURE[tone.name] || !this.psyche.mood) return 1;
    return Math.max(0.3, 1 + MOOD.congruence * this.psyche.mood * NATURE[tone.name].v * tone.strength);
  }

  /**
   * 听到一句话。judged 是它自己的判断：{ feelings: {情绪: 0~1}, why, about, userFeels: {情绪: 0~1}, hold }。
   * 规则只管强弱：越在乎这类事越强，接连发生会习惯或更敏感，用户的情绪按熟悉程度传过来一点。
   * 没有判断（没接模型），这句话就不带来感受。返回因为什么、起了哪些感受。
   */
  appraise(message, judged = null) {
    const text = String(message || '');
    const now = this.clock();
    const felt = [];
    const j = judged && typeof judged === 'object' ? judged : null;
    if (j) {
      const feelings = Object.entries(j.feelings || {}).map(([n, x]) => [n, Number(x)]).filter(([n, x]) => NATURE[n] && x > 0);
      const about = String(j.about || j.why || '').trim();
      if (feelings.length) {
        const valence = feelings.reduce((sum, [n, x]) => sum + NATURE[n].v * x, 0);
        const care = this._careFor(about);
        const key = care ? care.text : about.slice(0, 60);
        const k = (care ? 0.5 + care.w : 1) * (key ? this._habituate(key, Math.max(...feelings.map(([, x]) => x))) : 1);
        const hold = j.hold ? HOLD * this.focus() : 0; // 压不压得住看前额叶的力气：越累越压不住
        let v = 0;
        let total = 0;
        for (const [name, x] of feelings) {
          const gain = this._stir(name, x * k, hold);
          v += NATURE[name].v * gain;
          total += gain;
          // 为要紧的事起的情绪，退得慢
          if (care && gain > 0) {
            const stake = this.psyche.stake || (this.psyche.stake = {});
            stake[name] = round(Math.max(stake[name] || 0, care.w));
          }
        }
        this._careAbout(about, total, valence);
        // 受生爱：好受的想再要，难受的想避开；感受太淡就生不出欲望
        if (about && total >= DESIRE.bornFrom) this.desire(about, total, valence >= 0 ? 1 : -1);
        felt.push({ why: String(j.why || about || '').slice(0, 60) || '这句话', names: feelings.map(([n]) => n), v: round(v), reaction: true });
      }
      // 用户此刻的情绪传过来一点，越熟越多
      const k = CONTAGION.rate * (0.3 + 0.7 * this.closeness());
      const caught = Object.entries(j.userFeels || {}).filter(([n, x]) => NATURE[n] && Number(x) > 0 && this._stir(n, Number(x) * k) > 0).map(([n]) => n);
      if (caught.length) felt.push({ why: '被用户的情绪感染', names: caught });
    }
    const outcome = this._consequence(felt);
    if (outcome && outcome.surprise >= SURPRISE.at) felt.push({ why: '出乎意料', names: ['惊'] });
    for (const m of text.matchAll(SELF_HEARD)) this.learning.heard.push({ text: m[0], at: now });
    this.learning.heard = this.learning.heard.slice(-SELF.heard);
    if (CORRECTED.test(text) || (j && j.corrected)) this._openGap('弄错过', text);
    if (j) {
      for (const t of j.wants || []) this.desire(t, 0.6, 1);
      for (const t of j.got || []) this.satisfy(t);
    }
    return felt;
  }

  // ---------- 学习 ----------

  /** 学来的某一种神经元。一个神经元只存一件事，所以就是它的那条内容。 */
  _learned(kind) {
    const out = [];
    for (const s of Object.values(this.sources)) if (!s.copyOf) for (const f of s.fragments) if (f.kind === kind) out.push({ s, f });
    return out;
  }

  /** 某个念头后来沉淀到了哪些神经元。 */
  _fromThought(id) {
    const out = [];
    for (const s of Object.values(this.sources)) if (!s.copyOf) for (const f of s.fragments) if (f.thoughts && f.thoughts.includes(id)) out.push({ s, f });
    return out;
  }

  /** 从学来的神经元伸隧道到它是从哪学来的那几件事。 */
  _attach(home, ids, length = 5, width = 2) {
    for (const id of new Set(ids)) if (id !== home.id && this.sources[id]) this._grow(home.id, id, length, width, 'learn');
  }

  /** 这一轮读过、想起的，就是此刻手上的证据。 */
  _evidenceIds() {
    const primed = [...this.primed].sort((a, b) => b[1] - a[1]).map(([id]) => id);
    return [...new Set([...this.readThisTurn, ...primed])].filter((id) => this.sources[id]).slice(0, 3);
  }

  /** 这些做法以往换来的后果，平均一下就是这次的预期。没试过的不算，全没试过就是 0。 */
  expect(tags) {
    const known = tags.map((t) => this.learning.acts[t]).filter((st) => st && st.n);
    return known.length ? round(known.reduce((sum, st) => sum + st.v, 0) / known.length) : 0;
  }

  /** 它这一句是怎么做的。要等用户下一句的反应才知道后果。被问到不知道的事、它也承认了，就留下一个空缺。 */
  act(text, thought = null, heard = '') {
    const clean = String(text || '');
    const tags = ACTS.filter((a) => (a.test ? a.test(clean) : a.tools.some((n) => this.turn.tools.has(n)))).map((a) => a.tag);
    this.learning.lastAct = { tags, thought: thought ? thought.id : null, at: this.clock(), expected: this.expect(tags) };
    const used = this._used();
    for (const tag of tags) used[tag] = (used[tag] || 0) + 1; // 每种做法用了多少次：这就是它的习惯
    const asked = String(heard || '').trim();
    if (tags.includes('unsure') && asked && QUESTION.test(asked)) this._openGap('不知道', asked);
    return tags;
  }

  /** 用户紧接着的反应就是上一句的后果。按“实际减预期”修正每种做法的预期；差得多就是意外。 */
  _consequence(felt) {
    const act = this.learning.lastAct;
    this.learning.lastAct = null; // 只有紧接着的那句反应算
    if (!act || !act.tags.length || this.clock() - act.at > LESSON.windowHours * HOUR) return null;
    const hits = felt.filter((f) => f.reaction);
    if (!hits.length) return null;
    // 好不好看它实际的感受：用户的反应让它好受多少、难受多少。在乎什么不同，同一句话的后果就不同
    const result = round(Math.max(-1, Math.min(1, OUTCOMES.scale * hits.reduce((sum, f) => sum + (f.v || 0), 0))));
    const surprise = round(Math.abs(result - act.expected) / 2);
    // 比预期好，多巴胺升；比预期差，降
    this._capture(chemBump(this.chem, 'da', CHEM.daPerError * (result - act.expected) / 2, this.clock()));
    if (surprise >= SURPRISE.at) this._capture(chemBump(this.chem, 'ne', CHEM.nePerSurprise * surprise, this.clock()));
    const rate = LESSON.rate;
    const day = dayOf(this.clock());
    for (const tag of act.tags) {
      const st = this.learning.acts[tag] || (this.learning.acts[tag] = { v: 0, n: 0, days: [], evidence: [] });
      st.v = round(st.v + rate * (result - st.v));
      st.n++;
      if (!st.days.includes(day)) st.days = [...st.days, day].slice(-30);
      if (act.thought) st.evidence = [...st.evidence, act.thought].slice(-LESSON.evidence);
      this._reviseLessons(tag, st);
    }
    if (surprise >= SURPRISE.at) {
      this._stir('惊', SURPRISE['惊'] * surprise);
      // 那一来一回记得更牢：还在缓存里的更活跃，已经沉淀了的更稳
      const t = act.thought && this.cache.find((x) => x.id === act.thought);
      if (t) {
        t.activity = round(Math.min(1, t.activity + SURPRISE.activity * surprise));
        t.surprise = Math.max(t.surprise || 0, surprise);
      }
      for (const { f } of act.thought ? this._fromThought(act.thought) : []) f.stability = round(Math.min(FADE.maxStability, f.stability * (1 + SURPRISE.stability * surprise)));
      const word = (v) => (v > 0.3 ? '会让人满意' : v < -0.3 ? '会惹人不快' : '说不准');
      this._log('意外', `本以为${word(act.expected)}，结果${result > 0 ? '被肯定了' : '碰了壁'}`, []);
    }
    return { result, expected: act.expected, surprise, tags: act.tags };
  }

  /** 已有的心得跟着预期走；预期回到模糊了，心得就不灵了。 */
  _reviseLessons(tag, st) {
    for (const { s, f } of this._learned('lesson')) {
      if (f.tag !== tag || f.outdated) continue;
      f.confidence = round(Math.max(0, st.v * f.sign));
      if (f.confidence < LESSON.fadeAt) {
        f.outdated = true;
        this._log('不灵了', `「${f.text}」好像不再是这样了`, [s.id]);
      }
    }
  }

  /** 预期够明确、试过够多次、分在好几天、还没学成心得的做法。 */
  lessonBatch(limit = LESSON.perSleep) {
    const out = [];
    for (const a of ACTS) {
      const st = this.learning.acts[a.tag];
      if (!st || st.n < LESSON.uses || st.days.length < LESSON.days || Math.abs(st.v) < LESSON.at) continue;
      const sign = Math.sign(st.v);
      if (this._learned('lesson').some(({ f }) => f.tag === a.tag && f.sign === sign && !f.outdated)) continue;
      const settled = st.evidence.flatMap((id) => this._fromThought(id));
      const waiting = st.evidence.map((id) => this.cache.find((t) => t.id === id)).filter(Boolean);
      out.push({
        key: a.tag, name: a.name, sign, value: st.v, times: st.n,
        sources: [...new Set(settled.map((x) => x.s.id))],
        examples: [...settled.map((x) => x.f.text), ...waiting.map((t) => t.text)].slice(-4),
      });
    }
    return out.sort((x, y) => Math.abs(y.value) - Math.abs(x.value)).slice(0, limit);
  }

  /** 学成一条心得，连到它是从哪几次学来的。没有模型时用一句平白的话。 */
  learnLesson(item, text) {
    const clean = String(text || '').trim() || `${item.name}的时候，用户的反应多半让我${item.sign > 0 ? '好受' : '不好受'}`;
    const home = this.plant(clean, ['心得', item.name], { origin: 'self', semantic: true, emotion: null, learned: { kind: 'lesson', tag: item.key, sign: item.sign, confidence: round(Math.abs(item.value)) } });
    this._attach(home, item.sources);
    this._log('心得', `从 ${item.times} 次经历里学到：${clean}`, [home.id]);
    return home;
  }

  /**
   * 一个看法。stance：think 这么觉得（没有就形成，有就算一次支持）、support 又看到支持它的、against 看到和它相反的。
   * 把握往目标挪，差得多挪得多；每个信念一轮只算一次，所以没法一下子改到某个值。
   */
  believe(text, stance = 'think') {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('信念内容不能为空');
    const tokens = tokenize(clean);
    const found = this._learned('belief').map((x) => ({ ...x, sim: similarity(x.f, tokens) }))
      .filter((x) => x.sim >= BELIEF.sameAt).sort((a, b) => b.sim - a.sim)[0];
    const evidence = this._evidenceIds();
    if (!found) {
      if (stance === 'against') return { ok: false, note: '还没有这个看法，谈不上被推翻' };
      const home = this.plant(clean, ['看法'], { origin: 'self', emotion: null, learned: { kind: 'belief', confidence: BELIEF.start } });
      this._attach(home, evidence);
      this.turn.believed.add(home.id);
      this._log('信念', `开始觉得：${clean}`, [home.id]);
      return { id: home.id, confidence: BELIEF.start, fresh: true };
    }
    const { s, f } = found;
    if (this.turn.believed.has(s.id)) return { id: s.id, confidence: f.confidence, note: '这一轮已经算过了' };
    this.turn.believed.add(s.id);
    const before = f.confidence;
    const target = stance === 'against' ? 0 : 1;
    f.confidence = round(Math.min(1, Math.max(0, before + BELIEF.rate * (target - before))));
    if (target === 0 && before >= 0.5) this._stir('惊', BELIEF.shake * before); // 越确信，被推翻越吃惊
    if (!f.doubted && f.confidence < BELIEF.doubtAt) {
      f.doubted = true;
      this._log('动摇', `不再那么确定「${f.text}」了`, [s.id]);
    } else if (f.doubted && f.confidence >= BELIEF.trustAt) {
      delete f.doubted;
      this._log('信念', `又相信「${f.text}」了`, [s.id]);
    }
    this._recollect(f);
    this._attach(s, evidence);
    return { id: s.id, confidence: f.confidence, doubted: !!f.doubted };
  }

  /** 留下一个“还不知道”。已经有差不多的空缺，就是又被它勾了一次。 */
  _openGap(why, about) {
    const q = String(about || '').trim().slice(0, 80);
    if (!q) return null;
    const tokens = tokenize(q);
    const same = this._learned('gap').find(({ f }) => f.open && similarity({ text: f.about }, tokens) >= BELIEF.sameAt);
    if (same) {
      this._recollect(same.f);
      return same.s;
    }
    const near = this.position;
    // 弄错的多半是刚才想着、说着的那几件
    const suspects = why === '弄错过' ? [...new Set([near, ...[...this.primed].sort((a, b) => b[1] - a[1]).map(([id]) => id)])].filter((id) => id && this.sources[id] && this.sources[id].fragments.length).slice(0, CONTEST.suspects) : [];
    const home = this.plant(`${why}：${q}`, ['不知道'], { origin: 'self', emotion: null, learned: { kind: 'gap', open: true, about: q, ...(suspects.length ? { suspects } : {}) } });
    if (near) this._attach(home, [near]);
    this._log('空缺', `${why}：${q}`, [home.id]);
    return home;
  }

  /** 听到、查到、看到足够相关的事，空缺就补上了。自己的猜测和聊天记录不算。 */
  _fillGaps(home, fresh) {
    if (fresh.kind || !['user', 'web', 'image'].includes(fresh.origin)) return;
    const tokens = fragmentTokens(fresh);
    for (const { s, f } of this._learned('gap')) {
      if (!f.open || s === home || this.clock() - f.at > GAP.keepDays * DAY) continue;
      if (similarity({ text: f.about }, tokens) < GAP.fillAt) continue;
      f.open = false;
      f.filledBy = home.id;
      this._attach(s, [home.id], 3, 3);
      this._extinguish(home, fresh, f.suspects || []);
      this._log('补上', `「${f.about}」这件事现在知道了`, [s.id, home.id]);
    }
  }

  /** 听用户怎么说话：每句只往平均值挪一点；刚开始几句按真平均算。 */
  listen(message) {
    const text = String(message || '').trim();
    if (!text) return null;
    const v = this.voice;
    const st = styleOf(text);
    const rate = Math.max(VOICE.rate, 1 / (v.turns + 1));
    if (!v.avg) v.avg = {};
    for (const [k, x] of Object.entries(st)) v.avg[k] = Math.round(((v.avg[k] ?? x) + rate * (x - (v.avg[k] ?? x))) * 1000) / 1000;
    v.turns++;
    const day = dayOf(this.clock());
    if (!v.days.includes(day)) v.days = [...v.days, day].slice(-365);
    return v.avg;
  }

  closeness() {
    return round(closeness(this.voice.days.length, this.voice.turns));
  }

  voicePrompt() {
    const v = this.voice;
    const c = this.closeness();
    const style = v.turns ? describeStyle(v.avg) : '还没怎么聊过，不知道';
    return `你和用户：${closenessText(c)}
用户说话的样子：${style}
刚认识时自然大方就好，不用太拘谨端着；越熟越放松，自然地贴近用户的说话节奏、长短、语气词和分寸，不要一下子硬学，也不要学用户的粗口。`;
  }

  /** 上次反思之后，用户说过的话（附带当时听出的情绪/言外之意）：用来形成对用户的深层理解。 */
  userEvidence() {
    const since = this.learning.reflectedAt || 0;
    const entries = this.stream.since(since);
    const out = [];
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i];
      if (e.kind !== 'heard') continue;
      let line = e.text.slice(0, 120);
      // 找紧跟在这句后面的读空气直觉（最多往后看 4 条）
      for (let j = i + 1; j < Math.min(entries.length, i + 5); j++) {
        if (entries[j].kind === 'heard' || entries[j].kind === 'said') break;
        if (entries[j].kind === 'sensed') { line += `（当时你觉得对方：${entries[j].text.slice(0, 80)}）`; break; }
      }
      out.push(line);
    }
    return out.slice(-30);
  }

  /** 上次反思之后，它上网看过、看到过、想到过的新鲜事：用来沉淀对世界的独立看法。 */
  worldEvidence() {
    const since = this.learning.reflectedAt || 0;
    const kinds = new Set(['looked', 'saw', 'remembered', 'thought']);
    return this.stream.since(since)
      .filter((e) => kinds.has(e.kind) && String(e.text || '').trim().length >= 8)
      .map((e) => `${e.kind === 'looked' ? '查过' : e.kind === 'saw' ? '看过' : e.kind === 'remembered' ? '记住' : '想到'}：${e.text.slice(0, 120)}`)
      .slice(-20);
  }

  /** 上次认识自己之后：别人说它是什么样的，它自己说过自己什么样。 */
  selfEvidence() {
    const since = this.learning.reflectedAt || 0;
    const heard = this.learning.heard.filter((h) => h.at > since).map((h) => h.text);
    const said = [];
    for (const e of this.stream.since(since)) if (e.kind === 'said') for (const m of e.text.matchAll(SELF_SAID)) said.push(m[0]);
    return { heard: [...new Set(heard)].slice(-10), said: [...new Set(said)].slice(-10), foresaw: this.foreseeEvidence(since), agency: this.agencyEvidence(since) };
  }

  /** 认识到自己是怎样的。和已有的一致，就是又印证了一次。 */
  knowSelf(text) {
    const clean = String(text || '').trim();
    if (!clean) return null;
    const tokens = tokenize(clean);
    const same = this._learned('self').find(({ f }) => similarity(f, tokens) >= SELF.sameAt);
    if (same) {
      same.f.confidence = round(same.f.confidence + SELF.rate * (1 - same.f.confidence));
      this._recollect(same.f);
      this._log('印证', `又一次觉得：${same.f.text}`, [same.s.id]);
      return same.s;
    }
    const home = this.plant(clean, ['我自己'], { origin: 'self', semantic: true, emotion: null, learned: { kind: 'self', confidence: SELF.start } });
    const from = Object.values(this.sources)
      .filter((s) => s !== home && !s.copyOf && s.fragments.some((f) => (f.origin === 'said' || f.origin === 'talk') && similarity({ text: f.text }, tokens) >= 0.2))
      .slice(-3).map((s) => s.id);
    this._attach(home, from);
    this._log('认识自己', clean, [home.id]);
    return home;
  }

  doneReflecting() {
    this.learning.reflectedAt = this.clock();
  }

  /** 空闲时惦记着的空缺。 */
  _openGaps() {
    return this._learned('gap').filter(({ f }) => f.open && this.clock() - f.at <= GAP.keepDays * DAY);
  }

  /** 自己挑声音：换了就记下以前用过的。 */
  chooseSound(voice) {
    const old = this.sound.chosen;
    if (old) this.sound.past = [...this.sound.past, { name: old.name, at: old.at, until: this.clock() }].slice(-10);
    this.sound.chosen = { ...voice, at: this.clock() };
    return this.sound.chosen;
  }

  soundPrompt() {
    const c = this.sound.chosen;
    const on = this.soundListening; // 用户页面上的声音开关：true 开着、false 关着、undefined 不知道
    if (!c) {
      return `你的声音：还没有，你的话现在只是文字${on ? '；用户那边想听你说话' : ''}。声音由用户来定，你自己换不了。`;
    }
    const heard = on === false ? '用户把声音关了，现在听不到你说话' : '你说的话用户能听到';
    return `你的声音：${c.by === 'user' ? '用户给你定的' : '你以前挑的'}那一个。${heard}；你自己听不到。声音由用户来定，你自己换不了。`;
  }

  learningPrompt() {
    const list = (items, fmt, listed) => items.slice(0, listed).map(fmt).join('\n');
    const confWord = (c) => (c >= 0.7 ? '挺确定' : c >= 0.4 ? '大概' : '拿不准');
    const byConf = (a, b) => b.f.confidence - a.f.confidence;
    const lessons = this._learned('lesson').filter(({ f }) => !f.outdated).sort(byConf);
    const beliefs = this._learned('belief').filter(({ f }) => !f.doubted).sort(byConf);
    const doubted = this._learned('belief').filter(({ f }) => f.doubted);
    const gaps = this._openGaps();
    const self = this._learned('self').sort(byConf);
    const lines = [];
    if (lessons.length) lines.push(`你从经验里学到的（心得，可能会变）：\n${list(lessons, ({ f }) => `- ${f.text}（${confWord(f.confidence)}）`, LESSON.listed)}`);
    if (beliefs.length) lines.push(`你的看法（拿不准的留余地）：\n${list(beliefs, ({ f }) => `- ${f.text}（${confWord(f.confidence)}）`, BELIEF.listed)}`);
    if (doubted.length) lines.push(`以前这么以为、现在拿不准了：\n${list(doubted, ({ f }) => `- ${f.text}`, BELIEF.listed)}`);
    if (gaps.length) lines.push(`你还没弄明白的事：\n${list(gaps, ({ f }) => `- ${f.text}`, GAP.listed)}`);
    if (self.length) lines.push(`你对自己的认识：\n${list(self, ({ f }) => `- ${f.text}`, SELF.listed)}`);
    return lines.join('\n\n');
  }

  /** 压着的情绪积多了，会在不相干的时候漏出来。返回漏出来的那种，或 null。 */
  leak(random = Math.random) {
    const pent = this.psyche.pent;
    const total = Object.values(pent).reduce((a, b) => a + b, 0);
    if (total < PENT.leakAt || random() >= PENT.leakChance * total) return null;
    const [name, value] = Object.entries(pent).sort((a, b) => b[1] - a[1])[0];
    const amount = round(value * PENT.leakShare);
    pent[name] = round(value - amount);
    this.psyche.emotions[name] = round(Math.min(1, this._e(name) + amount));
    this._log('漏出', `压着的${name}没忍住，漏了出来`, []);
    return { name, amount };
  }

  /** 同时在的几种感受：“又……又……”。混成什么由它自己体会，不查表。 */
  blends() {
    const on = EMOTIONS.filter((n) => this._e(n) >= BLEND_AT).sort((a, b) => this._e(b) - this._e(a));
    const out = [];
    for (let i = 0; i < on.length; i++) for (let j = i + 1; j < on.length; j++) out.push({ name: `又${on[i]}又${on[j]}`, value: round(Math.min(this._e(on[i]), this._e(on[j]))) });
    return out.sort((a, b) => b.value - a.value).slice(0, 3);
  }

  moodText() {
    const m = this.psyche.mood || 0;
    return m >= 0.5 ? '很好' : m >= 0.15 ? '不错' : m > -0.15 ? '平和' : m > -0.5 ? '有点低落' : '很低落';
  }

  _tone(source) {
    const sum = {};
    for (const f of source.fragments) if (f.emotion) sum[f.emotion.name] = (sum[f.emotion.name] || 0) + f.emotion.value;
    const top = Object.entries(sum).sort((a, b) => b[1] - a[1])[0];
    return top ? { name: top[0], strength: round(Math.min(1, top[1] / source.fragments.length)) } : null;
  }

  /** 当下情绪刻进这个数据源的隧道：决定它们的长短粗细和遗忘速度。 */
  _imprint(home, feelings) {
    const [joy, anger, fear, grief] = ['喜', '怒', '恐', '悲'].map((n) => (feelings ? feelings[n] || 0 : this._e(n)));
    if (!(joy || anger || fear || grief)) return;
    for (const t of this.tunnels) {
      if (t.a !== home.id && t.b !== home.id) continue;
      t.length = round(clamp(t.length - 3 * fear));
      t.width = round(clamp(t.width + 2 * (joy + anger)));
      t.decay = round(Math.max(0.1, 1 + 1.5 * anger - 0.6 * fear - 0.4 * grief));
    }
  }

  psychePrompt() {
    const levelWord = (v) => (v >= 0.7 ? '很' : v >= 0.4 ? '挺' : '有点');
    const feelings = EMOTIONS.filter((n) => this._e(n) >= 0.2).map((n) => `${levelWord(this._e(n))}${n}`);
    const affect = this.coreAffect();
    const cares = this.caresView().filter((c) => c.weight >= 0.4).map((c) => `${c.text}（${c.valence > 0.3 ? '多半让你好受' : c.valence < -0.3 ? '多半让你难受' : '好受难受都有过'}）`);
    const habits = this.habits().map((h) => h.name);
    const blends = this.blends().map((b) => b.name);
    const pent = Object.entries(this.psyche.pent).filter(([, v]) => v >= 0.1).map(([n, v]) => `${levelWord(v)}${n}`);
    const rum = this.psyche.rumination && this.sources[this.psyche.rumination];
    const lines = [`当前情绪：${feelings.join('、') || '平静'}`];
    if (blends.length) lines.push(`混在一起的感受：${blends.join('、')}`);
    lines.push(`这阵子的心境：${this.moodText()}`);
    lines.push(`身体的感觉：${affect.text}`);
    if (cares.length) lines.push(`经历里让你动过情、你在乎的事：${cares.join('；')}`);
    const wants = this.wantsView().filter((w) => w.weight >= 0.15).map((w) => `${w.word}${w.text}`);
    if (wants.length) lines.push(`你心里想要的、不想再遇到的：${wants.join('；')}。这些是被经历勾起来的牵引，不是命令：可以顺着，也可以不理、不去做，或者自己放下`);
    if (habits.length) lines.push(`你最常用的做法：${habits.join('、')}`);
    if (pent.length) lines.push(`心里压着、没流露出来的：${pent.join('、')}。你知道它在，但不让它带进语气里`);
    if (rum) lines.push(`这阵子总忍不住想起「${rum.title}」`);
    lines.push('你有什么感受、在乎什么、是什么样的人，没有标准答案，也没有该不该；只看你自己的经历和记忆。');
    return lines.join('\n');
  }

  snapshot() {
    return {
      born: this.born, // 画面用它分辨是哪一个它（记住各自的摆放）
      tick: this.tick,
      clock: this.inner.view(this.clock()),
      lastChatAgo: this.lastChat ? agoText(this.clock() - this.lastChat) : null,
      forgotten: this.archive.length,
      learned: Object.fromEntries(Object.keys(KINDS).map((k) => [k, this._learned(k).length])),
      position: this.position,
      cache: this.cache.map((t) => ({ id: t.id, activity: t.activity, tone: t.emotion ? t.emotion.name : null })),
      desk: this.desk.map((d) => ({
        id: d.id,
        text: d.text,
        ago: agoText(this.clock() - d.at),
        promised: !!d.promised,
        note: d.notes.length ? d.notes[d.notes.length - 1].text : null,
        near: d.near.filter((id) => this.sources[id]),
      })),
      sound: this.sound.chosen,
      notebook: this._notesByRecent().map((n) => ({ id: n.id, book: n.book || NOTEBOOK.defaultBook, title: n.title, chars: n.text.length, ago: agoText(this.clock() - n.touched) })),
      psyche: {
        emotions: EMOTIONS.map((name) => ({ name, value: this._e(name) })),
        blends: this.blends(),
        mood: this.psyche.mood || 0,
        moodText: this.moodText(),
        pent: Object.entries(this.psyche.pent).filter(([, v]) => v >= 0.05).map(([name, value]) => ({ name, value })),
        rumination: this.psyche.rumination && this.sources[this.psyche.rumination] ? this.sources[this.psyche.rumination].title : null,
        affect: this.coreAffect(),
        body: { energy: this._energy(), sleepiness: round(this.inner.pressure()), strain: this.inner.strain, debtHours: round(this.inner.debt / HOUR), slowHours: round((this.inner.slow || 0) / HOUR), hour: Math.floor(this.inner.hour()) },
        moodBase: this._moodBase(),
        chem: Object.fromEntries(Object.keys(CHEM.names).map((k) => [k, round(chemLevel(this.chem, k, this.clock()))])),
        cares: this.caresView(),
        wants: this.wantsView(),
        habits: this.habits(),
        self: this._learned('self').filter(({ f }) => !f.doubted).sort((x, y) => y.f.confidence - x.f.confidence).slice(0, 5).map(({ f }) => ({ text: f.text, confidence: f.confidence })),
      },
      sources: Object.values(this.sources).map((s) => {
        const chars = textOf(s).length;
        return { id: s.id, title: s.title, chars, radius: radiusFor(chars), reads: s.reads, fragments: s.fragments.length, copyOf: s.copyOf || null, tone: this._tone(s), clarity: this._clarity(s), skill: this._isSkill(s), mkind: memoryKindOf(s), mkindName: MEMORY_KINDS[memoryKindOf(s)].name, ...this._kindView(s), region: s.region, shell: !s.fragments.length, was: s.was || null, vigor: round(this._vigor(s)) };
      }),
      tunnels: this.tunnels.map((t) => {
        this._reach(t);
        const { a, b, length, width, grow, uses, settled, dormant, lastUsed } = t;
        return { a, b, length, width, grow, uses, settled, dir: t.dir || 0, dormant: !!dormant, since: lastUsed || t.born || null, idleDays: round((this.clock() - (lastUsed || t.born || this.clock())) / DAY), bandwidth: Math.round(width * RULES.charsPerWidth) };
      }),
      scars: [],
      inhibitors: [], // 不再有单独的抑制性中间神经元：竞争就是抑制连接
      inhibitions: this.inhibitions.filter((x) => this.sources[x.from] && this.sources[x.to]).map((x) => ({ kind: x.kind || 'correct', from: x.from, to: x.to, strength: round(fading(x.strength, x.used, this.clock(), x.kind === 'compete' ? CONTEST.halfLifeDays : CONTEST.correctHalfLifeDays)) })),
      regions: Object.fromEntries(Object.entries(REGIONS).map(([k, v]) => [k, { ...v, ...(this.development.regions[k] || {}) }])),
      contacts: this.contacts,
    };
  }

  /** 学来的神经元是哪一种、把握多少、补上没有。 */
  _kindView(s) {
    const f = s.fragments.find((x) => x.kind);
    if (!f) return {};
    return { kind: f.kind, kindName: KINDS[f.kind], confidence: f.confidence ?? null, open: !!f.open, doubted: !!f.doubted, outdated: !!f.outdated };
  }

  sourceDetail(id) {
    const s = this.sources[id];
    if (!s) return s;
    const now = this.clock();
    // 相关记忆：和这条之间有隧道连着的事（按隧道宽度排，最粗的放前面），供「记忆详情」里直接点开
    const related = [];
    for (const t of this.tunnels) {
      const other = t.a === id ? t.b : (t.b === id ? t.a : null);
      if (!other) continue;
      const o = this.sources[other];
      if (!o || o.copyOf || !(o.fragments || []).length) continue;
      const mk = memoryKindOf(o);
      related.push({
        id: o.id, title: o.title || '（无标题）', width: round(Number(t.width) || 0), dormant: !!t.dormant,
        mkind: mk, mkindName: MEMORY_KINDS[mk].name,
      });
    }
    related.sort((a, b) => b.width - a.width || String(a.title).localeCompare(String(b.title), 'zh'));
    return {
      id: s.id, title: s.title, text: textOf(s), reads: s.reads, createdTick: s.createdTick, skill: this._isSkill(s), mkind: memoryKindOf(s), mkindName: MEMORY_KINDS[memoryKindOf(s)].name, ...this._kindView(s),
      region: s.region, regionName: REGIONS[s.region] ? `${REGIONS[s.region].name}（${REGIONS[s.region].role}）` : null, shell: !s.fragments.length, was: s.was || null, vigor: round(this._vigor(s)),
      lastUsedAgo: agoText(now - this._lastUsed(s)),
      related: related.slice(0, 8),
      fragments: s.fragments.map((f) => ({
        text: f.text, raw: f.raw || null, stage: STAGES[f.stage], ago: agoText(now - f.at),
        recalls: f.recalls, practiceDays: f.practiceDays || 0, skill: !!f.skill, rusty: !!f.rusty, emotion: f.emotion ? f.emotion.name : null, origin: f.origin || null,
      })),
    };
  }

  drainEvents() {
    return this.events.splice(0);
  }

  _log(rule, message, ids = [], extra = {}) {
    this.events.push({ rule, message, ids, ...extra });
    // 察觉不到的变化（接线、沉淀、慢慢忘）只给画面看，不进它的经历
    if (!extra.quiet && !UNFELT.has(rule)) this.record('changed', `${rule}：${message}`);
  }

  _touching(a, b) {
    return pairIndex(this, 'contacts', ([x, y]) => pairKey(x, y)).has(pairKey(a, b));
  }

  _tunnel(a, b) {
    return pairIndex(this, 'tunnels', (t) => pairKey(t.a, t.b)).get(pairKey(a, b));
  }

  /** 长出一条隧道：从 from 那头开始伸，要过一会儿才长到另一头。 */
  _grow(a, b, length, width, how = 'sprout', from = a) {
    const old = this._tunnel(a, b);
    if (old && old.dormant) return this._revive(old, from, length, width);
    if (a === b || this._touching(a, b) || old) return null;
    const now = this.clock();
    const t = {
      a, b, length: round(clamp(length)), width: round(clamp(width)),
      born: now, lastUsed: null, uses: 0, settled: false,
      // 轴突按差不多固定的速度长：越远长得越久
      grow: { from, start: now, end: now + Math.round(TUNNEL.growMs[how] * clamp(length) / GROW_REF_LENGTH) },
    };
    this.tunnels.push(t);
    return t;
  }

  /** 隧道长到哪了：0 刚冒头，1 长通了。 */
  _reach(t, now = this.clock()) {
    if (!t.grow) return 1;
    if (now >= t.grow.end) {
      delete t.grow;
      return 1;
    }
    return Math.max(0, (now - t.grow.start) / (t.grow.end - t.grow.start));
  }

  /** 隧道断过的地方留下的疤。 */
  _scar(a, b) {
    return this.scars.find((s) => pairKey(s.a, s.b) === pairKey(a, b));
  }

  /** 以前连过、沉寂了的两头又被一起想起：照着原来的样子很快亮回来，找回一部分原来的强度。 */
  _regrow(a, b, from = a) {
    const t = this._tunnel(a, b);
    return t && t.dormant ? this._revive(t, from) : null;
  }

  _revive(t, from = t.a, length = RULES.maxScale, width = RULES.minScale) {
    const span = RULES.maxScale - RULES.minScale;
    // 深度一直在（旧数据里沉寂时长度被拉到了头，按最深时找回一部分）；可及性按深度找回来：存得越深，亮回来越快
    const kept = t.best && t.length >= RULES.maxScale ? RULES.maxScale - (RULES.maxScale - t.best) * TUNNEL.regrowShare : t.length;
    t.length = round(clamp(Math.min(length, kept)));
    const depth = (RULES.maxScale - t.length) / span;
    t.width = round(clamp(Math.max(width, RULES.minScale + Math.max(0.5, span * depth * TUNNEL.regrowShare))));
    t.uses = round((t.uses || 0) * TUNNEL.regrowShare);
    t.settled = true; // 以前定过型
    delete t.dormant;
    delete t.tentative;
    const now = this.clock();
    t.grow = { from, start: now, end: now + TUNNEL.growMs.regrow };
    this._log('重连', `「${this.sources[t.a].title}」和「${this.sources[t.b].title}」好像以前一起想过，暗下去的隧道很快亮了回来`, [t.a, t.b]);
    return t;
  }

  /**
   * 突触标记与捕获：来了一件要紧事（多巴胺或去甲肾上腺素明显升起），前几小时里被用过的隧道，候选深度被定下来；
   * 那几小时里记下、想起的事也记得更牢。rise 是这次递质实际升了多少。
   */
  _capture(rise) {
    if (!(rise >= CAPTURE.at)) return 0;
    const now = this.clock();
    const window = CAPTURE.windowHours * HOUR;
    const k = Math.min(1, rise * CAPTURE.share);
    // 标记随时间褪：刚用过的满额，到窗口尽头为零
    const near = (at) => Math.max(0, 1 - (now - at) / window);
    const tunnels = [];
    for (const t of this.tunnels) if (t.tagged && near(t.tagged) > 0) tunnels.push([t, near(t.tagged)]);
    const frags = [];
    for (const s of Object.values(this.sources)) {
      if (s.copyOf) continue;
      for (const f of s.fragments) {
        if (f.captured && now - f.captured < window) continue;
        const w = near(Math.max(f.at || 0, f.lastUsed || 0));
        if (w > 0) frags.push([f, w]);
      }
    }
    // 有限的一份：候选的标记加起来超过一件，就按各自的标记分
    const share = (list) => 1 / Math.max(1, list.reduce((sum, [, w]) => sum + w, 0));
    let n = 0;
    const tk = k * share(tunnels);
    for (const [t, w] of tunnels) {
      const got = tk * w;
      t.labileLength = round((t.labileLength || 0) * (1 - got));
      if (got >= 0.5) delete t.tentative;
      n++;
    }
    const fk = k * share(frags);
    for (const [f, w] of frags) {
      const got = fk * w;
      f.stability = round(Math.min(FADE.maxStability, f.stability * (1 + got * CAPTURE.stability)));
      if (got >= CAPTURE.at) f.captured = now; // 分到的够一次捕获的量，才算被这件事带牢
      n++;
    }
    return n;
  }

  /** 激动、害怕、惊讶、高兴时，用到的隧道加强得更多。 */
  _arousal() {
    return Math.max(...['喜', '怒', '恐', '惊'].map((n) => this._e(n)));
  }

  /**
   * 用了一次这条隧道。可及性（宽度）每次都升；深度（长度）升多少看这次想起有多难：
   * 本来就很好想起的（宽）几乎不加深，快忘了才想起来的加深最多。所以隔开用比连着用记得牢，不另写规则。
   * 新加的深度先是“候选”，要被捕获或睡觉回放才定下来。
   */
  _use(t, base) {
    if (t.dormant) this._revive(t); // 沉寂的隧道又被走了一次：先照原来的样子亮回来
    const now = this.clock();
    const span = RULES.maxScale - RULES.minScale;
    const access = Math.max(0, (t.width - RULES.minScale) / span);
    const gain = base * (1 + this._arousal());
    const wider = gain * TUNNEL.accessUp * (RULES.maxScale - t.width);
    // 越深越难再深
    const deeper = gain * TUNNEL.depthUp * (1 - access) * Math.sqrt(Math.max(0, t.length - RULES.minScale) / span);
    t.length = round(clamp(t.length - deeper));
    t.width = round(clamp(t.width + wider));
    t.labileLength = round((t.labileLength || 0) + deeper);
    t.peak = Math.max(t.peak || 0, t.width);
    t.best = Math.min(t.best || RULES.maxScale, t.length);
    t.uses = round((t.uses || 0) + (1 - access) * (1 + this._arousal()));
    t.lastUsed = now;
    t.tagged = now; // 打上标记：几小时内来了要紧事，就被捕获
    delete t.tentative; // 用上了，就不再是试探
    this.usedTunnels.add(pairKey(t.a, t.b));
    this._compete(t, wider);
  }

  /** 资源有限：t 宽了多少，两头各自这一轮没用上的隧道就分摊着窄一点（可及性被分走，深度不动）。 */
  _compete(t, wider) {
    if (!wider) return;
    for (const end of [t.a, t.b]) {
      const others = this.tunnels.filter((o) => o !== t && (o.a === end || o.b === end) && !this.usedTunnels.has(pairKey(o.a, o.b)));
      if (!others.length) continue;
      const loss = (wider * COMPETE.share) / others.length;
      for (const o of others) this._wear(o, 0, loss);
    }
  }

  /**
   * 按真实时间变旧一段。返回它是否还在。
   * 试探的、从没用上的连接，过了 pruneDays 真的退回去（不留痕迹）；用上过的只会变暗，不会消失。
   * 可及性按指数往下掉，存得越深、用得越多、年头越久掉得越慢；深度本身几乎不变；还没定下来的候选深度一天掉一半。
   */
  _age(t, hours, now) {
    this._reach(t, now);
    if (t.tentative && now - (t.tagged || t.born || now) >= SPROUT.pruneDays * DAY) {
      if (this.sources[t.a] && this.sources[t.b]) this._log('修剪', `「${this.sources[t.a].title}」伸向「${this.sources[t.b].title}」的试探一直没用上，退了回去`, [t.a, t.b], { quiet: true });
      return false;
    }
    const keep = 0.5 ** (hours / TUNNEL.labileHalfLifeHours);
    const lostLength = (t.labileLength || 0) * (1 - keep);
    t.labileLength = round((t.labileLength || 0) - lostLength);
    const span = RULES.maxScale - RULES.minScale;
    const depth = Math.max(0, (RULES.maxScale - t.length) / span);
    // 掉多快只看存得多深（用得多、隔开用过的自然存得深，不再另算次数和年头）；愤怒时留下的快，恐惧和悲伤留下的慢
    const speed = t.decay || 1;
    const days = hours / 24;
    const half = TUNNEL.accessHalfDays * 2 ** (TUNNEL.depthDoublings * depth) / speed;
    const narrow = Math.max(0, t.width - RULES.minScale) * (1 - 0.5 ** (days / half));
    return this._wear(t, lostLength + TUNNEL.shallowPerDay * days * speed, narrow);
  }

  /** 天生就有的原型区（海马、杏仁核、纹状体）：一开始就在，不等经历长出来。 */
  _innateRegions() {
    const dev = this.development.regions;
    for (const [k, r] of Object.entries(REGIONS)) {
      if (!r.innate || dev[k]) continue;
      const order = Object.keys(dev).length;
      dev[k] = { order, from: order ? Object.keys(dev).find((x) => dev[x].order === 0) || null : null, at: this.clock(), innate: true };
    }
  }

  _newSource(fragments) {
    const id = `s${this.nextId++}`;
    const src = { id, title: titleOf(fragments), fragments, reads: 0, createdTick: this.tick, region: regionFor(fragments[0]), vigor: 1, vigorAt: this.clock(), mkind: classifySourceKind({ fragments }) };
    this.sources[id] = src;
    return this.sources[id];
  }

  /** 旧数据：脑区按最早的神经元排先后，每个区从和它连得最多的、更早出现的区长出来。 */
  _backfillDevelopment() {
    const dev = this.development.regions;
    const first = {};
    for (const s of Object.values(this.sources)) if (s.region) first[s.region] = Math.min(first[s.region] ?? Infinity, s.createdTick ?? 0, ...s.fragments.map((f) => f.at || Infinity));
    const missing = Object.keys(first).filter((r) => !dev[r]).sort((a, b) => first[a] - first[b]);
    for (const r of missing) {
      const ties = {};
      for (const t of this.tunnels) {
        const ra = this.sources[t.a] && this.sources[t.a].region;
        const rb = this.sources[t.b] && this.sources[t.b].region;
        if (ra === r && rb && rb !== r && dev[rb]) ties[rb] = (ties[rb] || 0) + 1;
        if (rb === r && ra && ra !== r && dev[ra]) ties[ra] = (ties[ra] || 0) + 1;
      }
      const from = Object.entries(ties).sort((a, b) => b[1] - a[1])[0];
      const order = Object.keys(dev).length;
      dev[r] = { order, from: from ? from[0] : (order ? Object.keys(dev).find((k) => dev[k].order === 0) : null), at: this.clock() };
    }
  }

  /** 某种职责的第一个神经元出现：那块脑区从当时连着的区旁边长出来。 */
  _bornRegion(region, near = []) {
    const dev = this.development.regions;
    if (dev[region]) return;
    const neighbor = [...near, this.position].map((id) => this.sources[id]).find((x) => x && x.region && x.region !== region && dev[x.region]);
    const order = Object.keys(dev).length;
    const from = neighbor ? neighbor.region : order ? Object.keys(dev).find((k) => dev[k].order === 0) : null;
    dev[region] = { order, from, at: this.clock() };
    if (order) this._log('发育', `长出了一块新的脑区：${REGIONS[region].name}（${REGIONS[region].role}），从${REGIONS[from] ? REGIONS[from].name : '别处'}旁边长出来`, []);
  }

  /** 给内容找个神经元：该在的脑区里有空壳就装进去（和附近的事连得多的优先），没有才长新的。 */
  _vessel(fragments, region, near = [], { quiet = false } = {}) {
    // 空壳的旧隧道还亮着的不能用：装进新东西会和旧的连接混在一起
    const lit = new Set();
    for (const t of this.tunnels) if (!t.dormant) { lit.add(t.a); lit.add(t.b); }
    const shells = Object.values(this.sources).filter((x) => !x.fragments.length && x.region === region && !lit.has(x.id));
    if (!shells.length) {
      this._bornRegion(region, near);
      const fresh = this._newSource(fragments);
      fresh.region = region;
      return fresh;
    }
    const nearSet = new Set(near);
    const ties = (x) => this.tunnels.filter((t) => (t.a === x.id && nearSet.has(t.b)) || (t.b === x.id && nearSet.has(t.a))).length;
    const shell = shells.sort((a, b) => ties(b) - ties(a) || (a.emptiedAt || 0) - (b.emptiedAt || 0))[0];
    const was = shell.was;
    shell.fragments = fragments;
    shell.mkind = classifySourceKind(shell);
    shell.title = titleOf(fragments);
    shell.reads = 0;
    shell.createdTick = this.tick;
    delete shell.emptiedAt;
    delete shell.was;
    delete shell.copyOf;
    this._energize(shell, 1);
    if (!quiet) this._log('重用', `以前装「${was}」的空壳，装进了「${shell.title}」`, [shell.id]);
    return shell;
  }

  /**
   * 内容的职责变了：睡觉时在该在的脑区长出新的一份，旧的那份还在原处，但慢慢沉默（很难再被想起、褪得快）。
   * 中间留一条老路，新的那份和那个区里相似的连得很近。返回这次复制了哪些：[{ from, to }]
   */
  _relocate(limit = Infinity) {
    const moved = [];
    for (const s of Object.values(this.sources)) {
      if (moved.length >= limit) break;
      const f = s.fragments[0];
      if (!f || s.copyOf) continue;
      const want = regionFor(f, s.region);
      if (!s.region) { s.region = want; continue; } // 还没分过区的，就地算它的
      if (want === s.region) continue;
      const home = this._move(s, want);
      moved.push({ from: s.id, to: home.id });
    }
    return moved;
  }

  _move(s, region) {
    const fragments = s.fragments;
    const tokens = sourceTokens(fragments);
    const kin = Object.values(this.sources)
      .filter((x) => x !== s && !x.copyOf && x.fragments.length && x.region === region)
      .map((x) => ({ x, sim: similarity(fragments[0], sourceTokens(x.fragments)) + similarity(x.fragments[0], tokens) }))
      .filter((k) => k.sim > 0)
      .sort((a, b) => b.sim - a.sim)
      .slice(0, REGION.neighbors);
    const title = s.title;
    const fromRegion = s.region;
    s.fragments = fragments.map((f) => JSON.parse(JSON.stringify(f)));
    const home = this._vessel(fragments, region, kin.map((k) => k.x.id), { quiet: true });
    home.reads = s.reads;
    home.excited = s.excited;
    home.vigor = s.vigor;
    home.vigorAt = s.vigorAt;
    s.copyOf = home.id;
    s.vigor = 0;
    s.vigorAt = this.clock();
    // 老路还在：新的那份先和旧的连着一条粗隧道，慢慢不用了才暗下去
    this._grow(home.id, s.id, REGION.bridgeLength, REGION.bridgeWidth, 'learn', s.id);
    for (const { x } of kin) this._grow(home.id, x.id, REGION.bridgeLength, 2, 'learn');
    if (this.position === s.id) this.position = home.id;
    if (this.psyche.rumination === s.id) this.psyche.rumination = home.id;
    for (const t of this.tips) if (t.id === s.id) t.id = home.id;
    for (const d of this.desk) d.near = d.near.map((id) => (id === s.id ? home.id : id));
    for (const x of this.inhibitions) { if (x.from === s.id) x.from = home.id; if (x.to === s.id) x.to = home.id; }
    if (this.primed.has(s.id)) {
      this.primed.set(home.id, this.primed.get(s.id));
      this.primed.delete(s.id);
    }
    const was = REGIONS[fromRegion] ? REGIONS[fromRegion].name : '原处';
    this._log('搬家', `「${title}」在${REGIONS[region].name}长出了新的一份，${was}那份慢慢沉默`, [s.id, home.id], { from: s.id, to: home.id });
    return home;
  }

  /** 种入一条记忆。放在哪、连向谁，全部由规则决定。 */
  plant(text, keywords = [], options = {}) {
    const clean = String(text || '').trim();
    if (!clean) throw new Error('记忆内容不能为空');
    const fragment = {
      text: clean,
      keywords: (Array.isArray(keywords) ? keywords : []).map((k) => String(k).trim()).filter(Boolean).slice(0, 8),
      tick: this.tick,
      at: options.at || this.clock(),
      // 过去的事（导入的旧对话）：从那时起就没再想起过，按那时算褪色
      lastUsed: options.past && options.at ? options.at : this.clock(),
      recalls: 0,
      retold: 0,
      stage: 0,
      ...(options.origin ? { origin: options.origin } : {}),
      ...(options.thoughts && options.thoughts.length ? { thoughts: options.thoughts } : {}),
      ...(options.learned || {}),
    };
    // 带着记下时的情境
    const scene = options.past ? [] : this._ctxIds(); // 过去的事不带着现在的情境
    if (scene.length) fragment.ctx = scene;
    // 从缓存沉淀时，用的是产生那个念头时的情绪，不是现在的情绪
    const remembered = 'emotion' in options;
    const emotion = remembered ? options.emotion : this._strongest();
    if (emotion) fragment.emotion = emotion;
    fragment.stability = this._stability(emotion, options.important);
    // 从好几次经历里总结出来的常识，比单次经历稳得多
    if (options.semantic) {
      fragment.semantic = true;
      fragment.stability = round(Math.min(FADE.maxStability, fragment.stability * SCHEMA.stability));
    }
    // 出乎意料的事记得更牢
    if (options.surprise) fragment.stability = round(Math.min(FADE.maxStability, fragment.stability * (1 + SURPRISE.stability * options.surprise)));
    this._interfere(fragment);
    // 职责变了留在原处、正在沉默的那份，不再让新的事贴着它长、连向它
    const scored = Object.values(this.sources)
      .filter((s) => !s.copyOf)
      .map((s) => ({ s, ...affinity(fragment, s) }))
      .sort((a, b) => b.join - a.join || b.link - a.link);

    let home;
    // 惊：更容易长出新球。思：更容易连到远处的主题。
    const joinAt = Math.min(0.95, RULES.joinAt + 0.4 * this._e('惊'));
    const match = scored.find((x) => x.join >= joinAt);
    if (match) {
      // 一个神经元只存一件事：相似的贴着它长出来，聚成集群
      home = this._vessel([fragment], regionFor(fragment), scored.slice(0, 5).map((x) => x.s.id));
      this.contacts.push([match.s.id, home.id]);
      this._log('集群', `贴着「${match.s.title}」长出新神经元「${home.title}」`, [match.s.id, home.id]);
    } else {
      home = this._vessel([fragment], regionFor(fragment), scored.slice(0, 5).map((x) => x.s.id));
      // 先向相关的球多伸几条：最像的几条是正经连接，其余是试探性的细隧道，一直用不上就退回去
      const think = this._e('思');
      const candidates = scored.filter((x) => x.link >= RULES.linkAt * SPROUT.tentativeAt * (1 - think)).sort((a, b) => b.link - a.link);
      const firm = candidates.filter((x) => x.link >= RULES.linkAt * (1 - think)).slice(0, RULES.maxLinks + (think >= 0.5 ? 1 : 0));
      for (const { s, link } of firm) {
        const closeness = Math.min(1, link / RULES.joinAt);
        this._grow(home.id, s.id, 9 - 6 * closeness, 1 + 3 * closeness);
      }
      const reaching = candidates.filter((x) => !firm.includes(x)).slice(0, SPROUT.tentative - firm.length);
      for (const { s } of reaching) {
        const t = this._grow(home.id, s.id, 9, 1);
        if (t) t.tentative = true;
      }
      if (!candidates.length && this.position) this._grow(home.id, this.position, 9, 1);
      if (!candidates.length) this._noteNovel();
      this._log('萌发', `长出新数据源「${home.title}」`, [home.id]);
    }
    this._linkRecent(home);
    this._excite(home);
    this._imprint(home, remembered ? (emotion ? { [emotion.name]: emotion.value } : {}) : undefined);
    this._fillGaps(home, fragment);
    this.position = home.id;
    return home;
  }

  /** 神经元刚兴奋过。 */
  _excite(source) {
    if (!source) return;
    const now = this.clock();
    source.excited = now;
    this._ctx.set(source.id, now);
    this._energize(source, VIGOR.read);
    this._order(source.id, now);
  }

  /** 先后：刚才兴奋过的、和这个连着隧道的，隧道往“先 → 后”偏一点。同一瞬间一起亮的分不出先后。 */
  _order(id, now) {
    const window = ORDER.windowMinutes * 60e3;
    this._firing = this._firing.filter((f) => now - f.at < window && f.id !== id);
    for (const f of this._firing) {
      const gap = now - f.at;
      if (gap < ORDER.minGapMs) continue;
      const t = this._tunnel(f.id, id);
      if (t) this._point(t, f.id, ORDER.rate * (1 - gap / window));
    }
    this._firing.push({ id, at: now });
    if (this._firing.length > ORDER.recent) this._firing.shift();
  }

  /** 隧道的方向往 from → 另一头偏 amount。dir 是 a → b 为正。 */
  _point(t, from, amount) {
    const sign = t.a === from ? 1 : -1;
    t.dir = round(Math.max(-1, Math.min(1, (t.dir || 0) + sign * amount)));
  }

  /** 活跃度：不用就按半衰期暗下去。 */
  _vigor(source, now = this.clock()) {
    if (!source.fragments.length) return 0;
    return (source.vigor ?? 1) * 0.5 ** (Math.max(0, now - (source.vigorAt || now)) / DAY / VIGOR.halfLifeDays);
  }

  _energize(source, amount) {
    const now = this.clock();
    source.vigor = round(Math.min(1, this._vigor(source, now) + amount));
    source.vigorAt = now;
  }

  /**
   * 新神经元更容易和最近兴奋过的神经元连上：几小时内先后发生的事，内容无关也会连在一起。
   * 越近的连得越近。这些都是试探性的，一直用不上就退回去。
   */
  _linkRecent(home) {
    const now = this.clock();
    const window = RECENT.windowHours * HOUR;
    const recent = Object.values(this.sources)
      .filter((s) => s !== home && !s.copyOf && s.fragments.length && s.excited && now - s.excited < window && !this._tunnel(home.id, s.id) && !this._touching(home.id, s.id))
      .sort((a, b) => b.excited - a.excited)
      .slice(0, RECENT.links);
    for (const s of recent) {
      const fresh = 1 - (now - s.excited) / window;
      const t = this._grow(home.id, s.id, 9 - 3 * fresh, 1, 'co');
      if (t) t.tentative = true;
    }
  }

  /** 每个神经元连着谁：一次把所有隧道过一遍，之后按 id 直接取。dir 是顺着走过去的方向（正是顺、负是逆）。 */
  _adjacency() {
    const now = this.clock();
    const adj = new Map();
    const add = (id, e) => {
      const list = adj.get(id);
      if (list) list.push(e); else adj.set(id, [e]);
    };
    for (const t of this.tunnels) {
      // 还没长通的隧道，用起来像最细最长的那种
      const p = this._reach(t, now);
      const same = this.sources[t.a] && this.sources[t.b] && this.sources[t.a].region === this.sources[t.b].region;
      const length = (t.length + (RULES.maxScale - t.length) * (1 - p)) * (same ? REGION.near : 1);
      const width = RULES.minScale + (t.width - RULES.minScale) * p;
      const dir = t.dir || 0;
      add(t.a, { to: t.b, length, width, dir });
      add(t.b, { to: t.a, length, width, dir: -dir });
    }
    for (const [a, b] of this.contacts) {
      add(a, { to: b, length: 0, width: Infinity, dir: 0 });
      add(b, { to: a, length: 0, width: Infinity, dir: 0 });
    }
    return adj;
  }

  _neighbors(id, adj = this._adjacency()) {
    return adj.get(id) || [];
  }

  paths(from) {
    const adj = this._adjacency();
    const dist = new Map([[from, 0]]);
    const prev = new Map();
    const done = new Set();
    const heap = new MinHeap();
    heap.push(0, from);
    while (heap.size) {
      const [d0, cur] = heap.pop();
      if (done.has(cur) || d0 > dist.get(cur)) continue;
      done.add(cur);
      for (const e of this._neighbors(cur, adj)) {
        const d = d0 + e.length;
        if (!dist.has(e.to) || d < dist.get(e.to)) {
          dist.set(e.to, d);
          prev.set(e.to, { from: cur, width: e.width });
          heap.push(d, e.to);
        }
      }
    }
    return { dist, prev };
  }

  route(from, to) {
    const { dist, prev } = this.paths(from);
    if (!dist.has(to)) return null;
    const hops = [];
    for (let cur = to; cur !== from; cur = prev.get(cur).from) {
      hops.unshift({ from: prev.get(cur).from, to: cur, width: prev.get(cur).width });
    }
    return { distance: dist.get(to), hops, narrowest: hops.reduce((w, h) => Math.min(w, h.width), Infinity) };
  }

  _groupSet(id) {
    const c = groupCacheOf(this);
    let set = c.sets.get(id);
    if (set) return set;
    set = new Set([id]);
    const stack = [id];
    while (stack.length) {
      const cur = stack.pop();
      const neighbors = c.adj.get(cur);
      if (!neighbors) continue;
      for (const other of neighbors) {
        if (!set.has(other)) { set.add(other); stack.push(other); }
      }
    }
    for (const member of set) c.sets.set(member, set);
    return set;
  }

  group(id) {
    const c = groupCacheOf(this);
    let arr = c.groups.get(id);
    if (arr) return arr;
    const set = this._groupSet(id);
    arr = [...set].sort(cmpId);
    for (const member of set) c.groups.set(member, arr);
    return arr;
  }

  /** 经隧道读取：宽度决定一次能取回多少字；使用本身会让路径生长。 */
  read(id, offset = 0) {
    if (!this.sources[id]) throw new Error(`数据源 ${id} 不存在`);
    if (!this.position) this.position = id;
    let route = this.route(this.position, id);
    if (!route) {
      if (!this._regrow(this.position, id)) {
        this._grow(this.position, id, 9, 1, 'reach');
        this._log('萌发', `为了读取「${this.sources[id].title}」，伸出一条细长隧道`, [id]);
      }
      route = this.route(this.position, id);
    }
    const appetite = 1;
    const familiar = 1 + 1 / (1 + route.distance / 4) + Math.min(1, this.sources[id].reads / 10);
    // 累了一次读不进那么多
    const bandwidth = Math.round((Number.isFinite(route.narrowest)
      ? Math.min(RULES.fullBandwidth, route.narrowest * RULES.charsPerWidth * familiar)
      : RULES.fullBandwidth) * appetite * this.focus());
    const members = this.group(id);
    const whole = members.map((m) => `【${this.sources[m].title}（${m}）】\n${this.sources[m].fragments.map((f) => this._recite(f)).join('\n')}`).join('\n\n');
    const start = Math.max(0, Math.floor(Number(offset) || 0));
    let end = Math.min(whole.length, start + bandwidth);
    const code = whole.charCodeAt(end - 1);
    if (end < whole.length && code >= 0xd800 && code <= 0xdbff) end--;
    const finished = end >= whole.length;
    this.turn.acts++;
    this.turn.chars += end - start;
    this.inner.exert(((end - start) / 1000) * EFFORT.perKChars);
    if (start === 0) {
      for (const m of members) {
        this._resolveTip(m);
        this._excite(this.sources[m]);
        this.sources[m].reads++;
        this.readThisTurn.add(m);
        for (const f of this.sources[m].fragments) this._recollect(f);
      }
      const from = this.position;
      this._strengthen(route);
      this._noteDetour(from, id, route);
    }
    if (finished) this.position = id;
    return { text: whole.slice(start, end), offset: start, nextOffset: finished ? null : end, total: whole.length, bandwidth, members, route, finished };
  }

  /** 常常绕道经过中间的球才读到：两头之间直接长出捷径。 */
  _noteDetour(from, to, route) {
    const tunnels = route.hops.filter((h) => this._tunnel(h.from, h.to));
    if (route.hops.length < 2 || !tunnels.length) return;
    const key = pairKey(from, to);
    this.detours[key] = (this.detours[key] || 0) + 1;
    if (this.detours[key] < TUNNEL.shortcutAfter) return;
    delete this.detours[key];
    const width = Number.isFinite(route.narrowest) ? route.narrowest : RULES.minScale;
    if (this._grow(from, to, Math.max(RULES.minScale, route.distance * 0.7), width, 'shortcut')) {
      this._log('捷径', `常从「${this.sources[from].title}」绕道去「${this.sources[to].title}」，两头之间长出了捷径`, [from, to]);
    }
  }

  _strengthen(route) {
    for (const hop of route.hops) {
      const t = this._tunnel(hop.from, hop.to);
      if (!t) continue;
      this._use(t, RULES.use);
      // 悲让贴合更容易
      const pull = this._e('悲');
      if (t.length <= RULES.contactLength + 1.5 * pull
        && t.width >= RULES.contactWidth - 2 * pull) {
        this.tunnels = this.tunnels.filter((x) => x !== t);
        this.contacts.push([t.a, t.b]);
        this._log('贴合', `「${this.sources[t.a].title}」和「${this.sources[t.b].title}」贴在了一起`, [t.a, t.b]);
      }
    }
  }

  /** 一轮结束：结算共现、衰退和断裂。 */
  endTurn({ chatted = false } = {}) {
    this.tick++;
    this._fadeCache();
    if (chatted) {
      this.lastChat = this.clock();
      this.processAwake();
    }
    // 情绪回落
    for (const name of EMOTIONS) {
      const next = this._e(name) * NATURE[name].keep ** (NATURE[name].half / this._emotionHalf(name));
      this.psyche.emotions[name] = next < 0.02 ? 0 : round(next);
    }
    this._resetTurn();
    this._settleCoReads(); // 隧道不按轮磨损，只按真实时间变旧（见 elapse）
    this.usedTunnels.clear();
    this.readThisTurn.clear();
  }

  /** 自己的时间结束：读过的照样算数，但没人说话不算过了一轮，别的只按真实时间变旧。 */
  endIdle() {
    this._resetTurn();
    this._settleCoReads();
    this.usedTunnels.clear();
    this.readThisTurn.clear();
  }

  /**
   * 一起被想起的记忆：以前连过的马上亮回来；没连过的，各自最多伸出 RECENT.links 条试探的细隧道。
   * 之后真用上了就留下，一直用不上就退回去。不用数次数。
   */
  _settleCoReads() {
    const read = [...this.readThisTurn].filter((id) => this.sources[id]);
    const now = this.clock();
    const grown = new Map();
    for (let i = 0; i < read.length; i++) {
      for (let j = i + 1; j < read.length; j++) {
        const [a, b] = [read[i], read[j]];
        if (this._regrow(a, b)) continue; // 以前连过，一次就够
        if (this._touching(a, b) || this._tunnel(a, b)) continue;
        if ((grown.get(a) || 0) >= RECENT.links || (grown.get(b) || 0) >= RECENT.links) continue;
        const t = this._grow(a, b, RULES.coLength, RULES.coWidth, 'co');
        if (!t) continue;
        t.tentative = true;
        t.tagged = now;
        grown.set(a, (grown.get(a) || 0) + 1);
        grown.set(b, (grown.get(b) || 0) + 1);
        this._log('共现', `「${this.sources[a].title}」和「${this.sources[b].title}」一起被想起，伸出一条试探的隧道`, [a, b], { quiet: true });
      }
    }
  }

  /** 隧道磨损一次，返回它是否还在。 */
  _wear(t, lengthen, narrow) {
    t.length = round(clamp(t.length + lengthen));
    t.width = round(clamp(t.width - narrow));
    if (!t.dormant && !t.tentative && t.width <= RULES.minScale + 0.01) {
      // 不会断：可及性掉到底就沉寂下来，暗得几乎看不见，但深度还在，再走一次很快亮回来
      t.dormant = true;
      this._log('沉寂', `「${this.sources[t.a].title}」和「${this.sources[t.b].title}」之间的隧道很久没用，暗了下去`, [t.a, t.b]);
    }
    return true;
  }

  /**
   * 有目的地回想：从字面和联想到的说法出发，沿隧道传开（会勾起意思相关、但字面不同的事），
   * 再按“和要找的有多像”挑。最像的那件够像，就是认出来了：“对，就是它”，话到嘴边的也就解开了。
   */
  search(query, limit = 8, { related = [], meaning = null, peek = false } = {}) {
    const text = String(query);
    const probe = { text, keywords: [] };
    if (!peek) this.turn.acts++;
    const tokens = tokenize(text);
    if (!fragmentTokens(probe).size) return [];
    const extra = Array.isArray(related) && related.length ? tokenize(related.join(' ')) : null;
    const active = this._seedFromText(tokens, null, 1, extra, meaning);
    for (const s of Object.values(this.sources)) {
      if (!s.fragments.length || s.copyOf || active.has(s.id)) continue;
      const sim = similarity(probe, sourceTokens(s.fragments));
      if (sim) active.set(s.id, sim * 0.5);
    }
    const semDirect = meaning ? new Map([...meaning].filter(([, v]) => v >= 0.35)) : null;
    this._spread(active);
    this._neGain(active);
    this._inhibit(active, { learn: false });
    // 保护语义直达的强起点：侧抑制不应把“语义直接命中”的独立记忆完全压死
    if (semDirect) {
      for (const [id, sv] of semDirect) {
        if (!this.sources[id] || !this.sources[id].fragments.length || this.sources[id].copyOf) continue;
        const floor = 0.45 * sv;
        if ((active.get(id) || 0) < floor) active.set(id, floor);
      }
    }
    const dist = this.position ? this.paths(this.position).dist : new Map();
    const worry = (s) => (this._tone(s)?.name === '忧' ? 1 + this._e('忧') : 1);
    const hits = [...active]
      .filter(([id]) => this.sources[id] && this.sources[id].fragments.length && !this.sources[id].copyOf)
      .map(([id, act]) => {
        const s = this.sources[id];
        const sim = similarity(probe, sourceTokens(s.fragments));
        const sem = (meaning && meaning.get(id)) || 0;
        const d = dist.has(id) ? dist.get(id) : null;
        return { id, title: s.title, distance: d, sim: round(sim), activation: round(act), rank: ((act + 0.3 * sim + 0.45 * sem) / (1 + (d === null ? 20 : d) * 0.05)) * worry(s) };
      })
      .sort((a, b) => b.rank - a.rank)
      .slice(0, limit);
    const top = hits.slice().sort((a, b) => b.sim - a.sim)[0];
    if (top && top.sim >= RECOGNIZE) {
      top.recognized = true;
      if (!peek) this._resolveTip(top.id);
    }
    return hits;
  }

  /** 供 recall 返回的轻量日期与命中片段预览（严格遵守褪色阶段，不泄露已遗忘的原文）。 */
  recallHint(id, query = '', related = []) {
    const s = this.sources[id];
    if (!s || !s.fragments.length) return {};
    const ats = s.fragments.map((f) => f.at).filter((t) => Number.isFinite(t));
    const ts = ats.length ? Math.min(...ats) : null;
    const when = ts ? dayOf(ts) : undefined; // 按用户那边的日历
    const visible = s.fragments.map((f) => (!f.stage ? f.text : f.stage === 1 ? gistOf(f) : impressionOf(f))).join(' ').replace(/\s+/g, ' ').trim();
    if (!visible) return when ? { when } : {};
    const terms = [...tokenize(`${query} ${(Array.isArray(related) ? related.join(' ') : '')}`)].filter((w) => w.length >= 2);
    const lower = visible.toLowerCase();
    let hitIdx = -1;
    for (const w of terms) {
      const i = lower.indexOf(w.toLowerCase());
      if (i >= 0 && (hitIdx < 0 || i < hitIdx)) hitIdx = i;
    }
    const maxLen = 72;
    let preview;
    if (visible.length <= maxLen) {
      preview = visible;
    } else if (hitIdx >= 0) {
      const start = Math.max(0, hitIdx - 22);
      const end = Math.min(visible.length, start + maxLen);
      preview = `${start > 0 ? '…' : ''}${visible.slice(start, end).trim()}${end < visible.length ? '…' : ''}`;
    } else {
      preview = `${visible.slice(0, maxLen).trim()}…`;
    }
    return { ...(when ? { when } : {}), preview };
  }

  /** AI 看到的地图：由近到远，太远的不在视野内，所以长隧道 = 不重要。 */
  map(baseLimit = 40) {
    const limit = baseLimit;
    const all = Object.values(this.sources).filter((s) => s.fragments.length && !s.copyOf);
    if (!all.length) return '记忆是空的。';
    const dist = this.position ? this.paths(this.position).dist : new Map();
    const sorted = all
      .map((s) => ({ s, d: dist.has(s.id) ? dist.get(s.id) : Infinity }))
      .sort((a, b) => a.d - b.d);
    const lines = sorted.slice(0, limit).map(({ s, d }) =>
      `- ${s.id}「${s.title}」${REGIONS[s.region] ? `[${REGIONS[s.region].name}]` : ''}${textOf(s).length}字 ${d === Infinity ? '已断开' : `距离${round(d)}`} · ${agoText(this.clock() - this._lastUsed(s))}想起过${s.fragments.some((f) => f.stage) ? ' · 部分模糊' : ''}`);
    if (sorted.length > limit) lines.push(`（另有 ${sorted.length - limit} 个更远的数据源不在视野内，可用 recall 找到）`);
    return lines.join('\n');
  }
}

require('./stage').install(Memory, { tokenize, similarity, agoText, chemEffect, EMOTIONS });
require('./self').install(Memory, { tokenize, similarity, SURFACE, PLASTICITY, round });
require('./systems').install(Memory, { EMOTIONS, HOLD, round, SURPRISE });
require('./use').install(Memory, { tokenize, fragmentTokens, round, CONTEXT });
require('./cause').install(Memory, { round, NATURE });
require('./boredom').install(Memory, { round, PLASTICITY, tokenize, similarity });

module.exports = { Memory, RULES, FADE, DAY, radiusFor, EMOTIONS, MEMORY_KINDS, memoryKindOf, classifySourceKind, tokenize, similarity };
module.exports.EventLedger = EventLedger;
module.exports.DraftLearning = DraftLearning;
