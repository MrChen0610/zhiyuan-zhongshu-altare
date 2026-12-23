// 它眼里的世界：发出去之前，把框架内部的说法换成活人的说法。
// 代码里照旧叫“用户”“数据源”“隧道”，方便我们看；它看到的是“对方”（或对方的名字）、“记忆”、“联系”。
// 只换字，不改意思；存下来的记录不动。
'use strict';

function wordsFor(name) {
  const who = name || '对方';
  return [
    ['程序关了一段时间', '没了知觉一段时间'],
    ['程序关着', '没了知觉'],
    ['打开了页面', '上线了'],
    ['关了页面', '下线了'],
    ['数据源', '记忆'],
    ['隧道', '联系'],
    ...(name ? [[`用户（${name}）`, name], [`用户(${name})`, name], ['用户的名字叫', '对方的名字叫'], ['用户叫', '对方叫']] : []),
    ['用户', who],
  ];
}

function swap(text, words) {
  let out = text;
  for (const [a, b] of words) if (out.includes(a)) out = out.split(a).join(b);
  return out;
}

/** 深拷贝一份请求，所有文字都换成它的说法；图片数据原样。 */
function translate(value, words) {
  if (typeof value === 'string') return swap(value, words);
  if (Array.isArray(value)) return value.map((v) => translate(v, words));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = k === 'data' || k === 'url' || k === 'image_url' || k === 'source' || k === 'name' || k === 'id' || k === 'tool_call_id' || k === 'tool_use_id' ? v : translate(v, words);
    }
    return out;
  }
  return value;
}

/** 返回一个 world(req) 函数：req = { system, messages, tools }。name() 给出对方的名字（没有就叫“对方”）。 */
function createWorld(name = () => null) {
  return (req) => {
    const words = wordsFor(name());
    return {
      system: translate(req.system, words),
      messages: translate(req.messages, words),
      tools: (req.tools || []).map((t) => ({ ...t, description: swap(t.description || '', words), parameters: translate(t.parameters, words) })),
    };
  };
}

module.exports = { createWorld, wordsFor };
