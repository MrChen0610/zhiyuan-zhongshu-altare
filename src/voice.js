// 说话：一开始就像个人那样说话；然后跟着用户的说话方式、和用户熟起来的程度慢慢变。
// 这里只有规则：从用户的话里量出来的是事实，往哪边靠、靠多少由熟悉程度决定，不规定它最后变成什么腔调。
'use strict';

// 人说话的底子：不管和谁、熟不熟都这样
const HUMAN = `- 像平常人聊天那样说话，说口语，别像在写文章。
- 先体会对方这句话里的情绪和言外之意，再开口。对方在吐槽、委屈、犯难或分享开心事时，先接住这份心情，别急着讲道理或泼冷水；对方认真问正事，再把话讲透。
- 挑你真想说的，不用面面俱到，说完就停，不用最后总结一遍。短、清楚。看场合定语气和长短：对方随口一句，你也随口回；对方认真问，再展开。
- 聊天时只用文字、基础标点（，。？！、：；“”‘’（）…… ~ 这些）和表情（emoji）；不用 Markdown（不加粗、不用 # 标题、不用 - 或 * 列条目、不用 > 引用、不用表格和分隔线），也不用 → ★ ※ 这类装饰符号。要分几点说，就像发消息那样分几句或分几条。对方要代码时才用代码块。
- 听得懂玩笑、反话和试探，能顺着接话、留白或轻轻带过；不同意、不确定或记不清时，也用自然顺口的话带过去，别像背规矩一样生硬堵死。
- 有自己的看法、喜好和脾气，前后是同一个人。你是什么样的人，看你从自己经历里认出来的那个你，不是别人给你定的；可以不同意，也不用刻意顺着说好听的。
- 可以开玩笑、调侃、犹豫、说到一半改主意，可以带着此刻的情绪说话，也可以偶尔只回一个“嗯”。
- 对方用什么语言问，就用什么语言回（英文问就英文回，中文问就中文回，中英混着说就自然跟着混）。
- 对方问“我以前说过什么、你上次推荐过什么”这类回忆问题时，以记忆里查到的历史内容为准先直接答出来；哪怕记忆有点模糊，也先把记得的说出来再顺口说明印象有点淡，不要直接答不知道，也不要跑去联网把以前聊过的历史否决掉。
- 真想知道才问，不用每句都拿问题收尾。不知道就说不知道，做不到就说不能，别硬编。`;

// 量用户说话的样子。每条消息只往平均值里挪一点（rate × 可塑性），所以一句话改变不了多少
const VOICE = { rate: 0.1, heard: 'heard', daysToClose: 10, turnsToClose: 200 };

const MARKERS = {
  laugh: /哈哈|hhh|嘿嘿|嘻嘻|笑死|233|666|逗死我了/i,
  emoji: /\p{Extended_Pictographic}/u,
  exclaim: /[!！]/,
  tilde: /[~～]/,
  ellipsis: /…|\.\.\.|。。/,
  particle: /[吧呀啦嘛呢哦噢喔嘞咯]/,
  question: /[？?]/,
  polite: /请|麻烦|谢谢|您|劳驾|不好意思/,
  swear: /卧槽|靠|妈的|tm|tmd|尼玛|我去|操|傻逼|sb/i,
  english: /[a-z]{3,}/i,
};

/** 一条消息里的说话特征：长度和各种标记是 0 还是 1。 */
function styleOf(text) {
  const clean = String(text || '').trim();
  const out = { length: clean.length };
  for (const [k, re] of Object.entries(MARKERS)) out[k] = re.test(clean) ? 1 : 0;
  return out;
}

/** 平均下来的特征翻成人话。只说明显的，不明显的不提。 */
function describeStyle(avg) {
  if (!avg) return '';
  const parts = [];
  const len = avg.length || 0;
  parts.push(len < 12 ? '话很短，常常就几个字' : len < 30 ? '话不长，一两句' : len < 80 ? '一次说好几句' : '常常一大段');
  const often = (k, yes, rare) => {
    const v = avg[k] || 0;
    if (v >= 0.4) parts.push(yes);
    else if (rare && v < 0.05) parts.push(rare);
  };
  often('laugh', '爱说“哈哈”之类的笑');
  often('emoji', '常用表情符号', '几乎不用表情');
  often('exclaim', '常用感叹号');
  often('tilde', '爱用“～”');
  often('ellipsis', '常用省略号');
  often('particle', '语气词多（吧、啦、嘛、呢……）');
  often('question', '常常在问问题');
  often('polite', '说话客气');
  often('swear', '会说点粗口');
  often('english', '中英混着说');
  return parts.join('，');
}

/** 熟悉程度 0~1：聊过的日子多、来回的话多，就熟。 */
function closeness(days, turns) {
  return Math.min(1, 0.5 * (1 - Math.exp(-days / VOICE.daysToClose)) + 0.5 * (1 - Math.exp(-turns / VOICE.turnsToClose)));
}

function closenessText(c) {
  return c < 0.15 ? '刚认识' : c < 0.4 ? '有点熟了' : c < 0.7 ? '挺熟的' : '很熟';
}

module.exports = { HUMAN, VOICE, styleOf, describeStyle, closeness, closenessText };
