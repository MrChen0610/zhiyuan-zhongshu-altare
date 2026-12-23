// 它能做的事里，对外的那些可以由对方在设置里开关。
// 想、感受、想要、记住、回想、睡觉这些是它心里的事，不在这里，关不掉。
// 关掉的那几样，它这阵子就是做不了：不给它这个工具，它也知道自己做不了（照实写在“此刻的你”里）。
'use strict';

const SKILLS = [
  { id: 'web', name: '上网查', desc: '搜索、读网页', tools: ['web_search', 'deep_search', 'read_page'] },
  { id: 'browse', name: '逛网页', desc: '像人一样翻、点、打字，给网页拍照', tools: ['browse', 'page_screenshot'] },
  { id: 'tianqiong', name: '天穹世界', desc: '用走一步接口在天穹世界里观察、探索和行动（在「设置 → 天穹世界」绑定密钥）', tools: ['world_step', 'world_actions'], needs: 'tianqiong' },
  { id: 'library', name: '资料库', desc: '在你发来过的所有文件里找相关的段落', tools: ['library'] },
  { id: 'code', name: '跑代码', desc: '写一段 JavaScript 在沙盒里算东西、处理表格（不能联网、碰不到电脑上的文件）', tools: ['run_code'] },
  { id: 'makeFile', name: '交文件', desc: '做成 Word、Excel、PPT、PDF 给你下载', tools: ['make_file'] },
  { id: 'pdf', name: 'PDF 处理', desc: '合并、拆分、抽取、旋转 PDF，图片转 PDF；前提是资料里留着原件', tools: ['pdf_tool'] },
  { id: 'workbuddy', name: '协同办公模型', desc: '把一整件活交给本机 WorkBuddy（办公模型）去干，DeepSeek 负责拆解要求、审核与整合（设置 → API →办公模型 配好才有）', tools: ['workbuddy'], needs: 'workbuddy' },
  { id: 'schedule', name: '定时', desc: '答应你的事定好时间，到点了去做、主动告诉你', tools: ['schedule'] },
  { id: 'images', name: '找图看图', desc: '搜图片来看', tools: ['image_search', 'view_image'] },
  { id: 'lookAgain', name: '再看一眼图片', desc: '翻出以前见过的图重新看', tools: ['look_at'] },
  { id: 'screen', name: '看你的屏幕', desc: '截你的屏幕来看（只在对话时）', tools: ['screenshot'], local: true },
  { id: 'draw', name: '画画', desc: '用简单的图形画画', tools: ['draw'] },
  { id: 'paint', name: '用 AI 画图', desc: '写一段描述，让画图模型画出来（设置 → API 里填了画图模型 才有）', tools: ['paint'], needs: 'paint' },
  { id: 'methods', name: '总结做法', desc: '把做事的办法总结下来，下次照着做，做着改', tools: ['method'] },
  { id: 'notebook', name: '写本子', desc: '写、改、翻自己的本子', tools: ['write', 'edit_notebook', 'read_notebook'] },
  { id: 'quote', name: '引用', desc: '回话时引用聊天里的某一句', tools: ['quote'] },
  { id: 'practice', name: '刻意练习', desc: '自己挑想记牢的事来练', tools: ['practice'] },
  { id: 'foresee', name: '预料自己', desc: '对自己下判断，到时间对一遍', tools: ['foresee'] },
  { id: 'reachOut', name: '主动找你说话', desc: '没人说话时主动发一句', tools: ['say'] },
];

let off = new Set(); // 关掉的 skill id
let on = new Set(); // 默认关、被用户打开的 skill id
let has = new Set(); // 启动时就定了的条件
let probe = {}; // 会变的条件：每次现问（比如 paint：设置里填没填画图模型）
const met = (need) => has.has(need) || !!(probe[need] && probe[need]());

function available() {
  return SKILLS.filter((s) => !(s.needs && !met(s.needs)));
}
const known = (ids) => ids.filter((id) => SKILLS.some((s) => s.id === id));
const isOff = (s) => (s.defaultOff ? !on.has(s.id) : off.has(s.id));
function setup({ off: ids = [], on: onIds = [], has: h2 = [], probe: p = {} } = {}) {
  has = new Set(h2);
  probe = p;
  off = new Set(known(ids));
  on = new Set(known(onIds));
}
function list() {
  return available().map(({ id, name, desc, warn }) => ({ id, name, desc, ...(warn ? { warn } : {}), on: !isOff(SKILLS.find((s) => s.id === id)) }));
}
/** 开关一个 skill；返回要存下来的 { off, on }。 */
function set(id, yes) {
  const s = available().find((x) => x.id === id);
  if (!s) throw Object.assign(new Error(`没有这个 skill：${id}`), { status: 400 });
  const bag = s.defaultOff ? on : off;
  if (yes === !!s.defaultOff) bag.add(id);
  else bag.delete(id);
  return { off: [...off], on: [...on] };
}
/** 这个 skill 现在开着吗（服务器没有它需要的条件就算关着）。 */
function isOn(id) {
  const s = available().find((x) => x.id === id);
  return !!s && !isOff(s);
}
function offTools() {
  const out = new Set();
  for (const s of SKILLS) if (isOff(s) || (s.needs && !met(s.needs))) for (const t of s.tools) out.add(t);
  return out;
}
const allowed = (name) => !offTools().has(name);
/** 把关掉的工具去掉。 */
const usable = (tools) => {
  const no = offTools();
  return no.size ? tools.filter((t) => !no.has(t.name)) : tools;
};
/** 写进“此刻的你”：现在做不了哪些事。都开着就什么也不写。 */
function offPrompt() {
  const names = available().filter((s) => isOff(s) && !s.defaultOff).map((s) => s.name);
  return names.length ? `现在做不了的事（对方在设置里关掉了）：${names.join('、')}。想做也做不了，别说要去做` : '';
}

module.exports = { SKILLS, setup, list, set, isOn, allowed, usable, offPrompt };
