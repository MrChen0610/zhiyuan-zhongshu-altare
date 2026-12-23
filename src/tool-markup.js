'use strict';

// 工具调用标记（DeepSeek 的 DSML）：模型偶尔会把「我要调工具」按标记写进正文，
// 而不是走原生 tool_calls。标记绝不能露给用户、写进聊天记录或长期记忆；
// 这里统一负责识别、清理和解析。零依赖，llm / agent / memory / server 共用。
const DSML = '<[|｜]+\\s*DSML\\s*[|｜]+\\s*';
const DSML_END = '<\\/[|｜]+\\s*DSML\\s*[|｜]+\\s*';
const DSML_TAG = /<[^>]*DSML[^>]*>/gi;
const DSML_PARTIAL = /<\/?[|｜]+\s*DSML\b[^\n>]*/gi;

/** 有没有 DSML 标记（包括被截断、没写完的标记）。 */
function hasToolMarkup(text) {
  return typeof text === 'string' && /<\/?[|｜]+\s*DSML\b/i.test(text);
}

/** 匹配完整的 calls 块；没闭合的块吃掉从开头到文本末尾，防止半截标记露出来。 */
function callsBlockRe() {
  return new RegExp(`${DSML}(?:function_)?calls\\s*>([\\s\\S]*?)(?:${DSML_END}(?:function_)?calls\\s*>|$)`, 'g');
}

/** 把正文里的 DSML 工具标记全部去掉；没有标记时原样返回（不动空白）。 */
function stripToolMarkup(text) {
  const raw = String(text == null ? '' : text);
  if (!hasToolMarkup(raw)) return raw;
  let out = raw.replace(callsBlockRe(), '');
  out = out.replace(DSML_TAG, '');
  out = out.replace(DSML_PARTIAL, '');
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 清理聊天记录：助手正文里的 DSML 去标记；只剩标记的助手消息（工具没执行成、
 * 模型只输出了一串标记）整条去掉，免得用户看到一屏程序标记。
 * 不改原数组和原消息对象；返回 { rows, changed }。
 */
function cleanChatMarkup(rows) {
  if (!Array.isArray(rows)) return { rows: [], changed: false };
  let changed = false;
  const out = [];
  for (const m of rows) {
    if (!m || typeof m !== 'object') continue;
    if (typeof m.content !== 'string' || !hasToolMarkup(m.content)) { out.push(m); continue; }
    changed = true;
    const content = stripToolMarkup(m.content);
    if (!content.trim() && m.role === 'assistant' && !(Array.isArray(m.images) && m.images.length) && !(Array.isArray(m.made) && m.made.length)) continue;
    out.push({ ...m, content });
  }
  return { rows: out, changed };
}

module.exports = { DSML, DSML_END, hasToolMarkup, stripToolMarkup, callsBlockRe, cleanChatMarkup };
