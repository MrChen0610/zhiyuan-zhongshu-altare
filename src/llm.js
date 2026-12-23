// 模型接入：OpenAI 兼容格式（/chat/completions）、OpenAI Responses（/responses）、Anthropic 格式，只用 Node 自带的 fetch。
'use strict';

const { DSML, DSML_END, hasToolMarkup, stripToolMarkup, callsBlockRe } = require('./tool-markup');


const trim = (u) => String(u || '').trim().replace(/\/+$/, '');

function endpoint(cfg, kind) {
  const base = trim(cfg.baseUrl);
  if (cfg.format === 'anthropic') {
    const root = base.replace(/\/v1\/messages$/, '').replace(/\/v1$/, '');
    return `${root}/v1/${kind === 'models' ? 'models' : 'messages'}`;
  }
  const root = base.replace(/\/(chat\/completions|responses)$/, '');
  if (kind === 'models') return `${root}/models`;
  return `${root}/${cfg.format === 'responses' ? 'responses' : 'chat/completions'}`;
}

// DeepSeek 默认开着它自己的“思考模式”：每次先写一大段推理再回答，慢，推理也按输出算钱。
// 平常关掉；cfg.think 为 true（深思、超频、工作）才开
function isDeepSeek(cfg) {
  if (cfg.format === 'deepseek') return true;
  try { return /(^|\.)deepseek\.com$/i.test(new URL(trim(cfg.baseUrl)).hostname); } catch { return false; }
}

function headers(cfg) {
  const h = { 'content-type': 'application/json' };
  if (cfg.format === 'anthropic') {
    h['anthropic-version'] = '2023-06-01';
    if (cfg.apiKey) h['x-api-key'] = cfg.apiKey;
  } else if (cfg.apiKey) {
    h.authorization = `Bearer ${cfg.apiKey}`;
  }
  return h;
}

function redact(value, secret) {
  let text = String(value || '');
  if (!secret) return text;
  for (const token of new Set([String(secret), encodeURIComponent(String(secret))])) {
    if (token) text = text.split(token).join('[已隐藏密钥]');
  }
  return text;
}

async function call(url, options, signal, secret = '') {
  const timeout = AbortSignal.timeout(180000);
  let res;
  try {
    res = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (err) {
    if (signal && signal.aborted) throw new Error('已停止');
    const why = (err.cause && (err.cause.code || err.cause.message)) || err.message;
    throw new Error(`连不上 ${redact(url, secret)}（${redact(why, secret)}）。请检查地址和网络；如果需要代理才能访问，请确认代理已开启。`);
  }
  const raw = await res.text();
  if (!res.ok) throw new Error(`模型接口返回 ${res.status}：${redact(raw, secret).slice(0, 400)}`);
  try {
    return JSON.parse(raw);
  } catch {
    throw new Error(`模型接口返回的不是 JSON：${redact(raw, secret).slice(0, 200)}`);
  }
}

function parseArgs(raw) {
  try {
    return { args: JSON.parse(raw || '{}') };
  } catch {
    return { args: {}, parseError: true };
  }
}

// 每次调用用了多少 token：输入、其中命中缓存的、输出。server 接上一个记账的地方
let usageSink = null;
const onUsage = (fn) => { usageSink = fn; };
function noteUsage(purpose, cfg, u) {
  if (!usageSink || !u) return;
  const input = u.input_tokens != null ? u.input_tokens + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0) : u.prompt_tokens || 0;
  const cached = u.cache_read_input_tokens ?? u.prompt_cache_hit_tokens ?? (u.prompt_tokens_details && u.prompt_tokens_details.cached_tokens) ?? (u.input_tokens_details && u.input_tokens_details.cached_tokens) ?? 0;
  const output = u.output_tokens ?? u.completion_tokens ?? 0;
  try { usageSink({ at: Date.now(), purpose, model: cfg.model, input, cached, output }); } catch { /* 记账失败不影响对话 */ }
}

/**
 * 把“此刻的状态”接在对话最后，而不是放进开头的系统提示。
 * 开头不变，接口的前缀缓存才能命中；状态每一步都是最新的。
 */
function withState(cfg, messages, state) {
  const text = String(state || '').trim();
  if (!text) return messages;
  const out = messages.slice();
  const last = out[out.length - 1];
  if (last && (last.role === 'user' || (last.role === 'tool' && typeof last.content === 'string'))) {
    if (typeof last.content === 'string') out[out.length - 1] = { ...last, content: `${last.content}\n\n${text}` };
    else if (Array.isArray(last.content)) out[out.length - 1] = { ...last, content: [...last.content, { type: 'text', text }] };
    else out.push({ role: 'user', content: text });
  } else {
    out.push({ role: 'user', content: text });
  }
  return out;
}

/** 调一步模型。assistant 消息原样保留进历史（思考内容、签名等都不能改动）。 */
let world = null; // 发给模型前，把内部说法换成它的说法（server 接上）
const setWorld = (fn) => { world = fn; };
// 每次真正发请求之前的门：返回非空字符串就不发，拿它当错误原因（server 接上每日额度）。
let beforeCall = null;
const setBeforeCall = (fn) => { beforeCall = fn; };

/**
 * 调一次模型。回来的工具调用只认这一轮真给了它的工具：名单外的（模型编的、接口被人改过返回的）标上 notOffered，
 * 执行那边一律不跑、回一句“没有这个工具”（调用和结果要一一对上，所以不能直接扔掉）。
 */
async function complete(args) {
  const res = await completeRaw(args);
  const offered = new Set((args.tools || []).map((t) => t.name));
  for (const call of res.calls || []) if (!offered.has(call.name)) call.notOffered = true;
  // 兜底：不管哪种接口格式，正文里都不能把 DSML 工具标记露给用户或写进历史
  if (typeof res.text === 'string' && hasToolMarkup(res.text)) res.text = stripToolMarkup(res.text);
  const a = res.assistant;
  if (a && typeof a.content === 'string' && hasToolMarkup(a.content)) res.assistant = { ...a, content: stripToolMarkup(a.content) };
  else if (a && Array.isArray(a.content)) {
    let touched = false;
    const content = a.content.map((p) => {
      if (p && typeof p.text === 'string' && hasToolMarkup(p.text)) { touched = true; return { ...p, text: stripToolMarkup(p.text) }; }
      return p;
    });
    if (touched) res.assistant = { ...a, content };
  }
  return res;
}

async function completeRaw({ cfg, system, messages, tools = [], signal, purpose = 'other' }) {
  if (beforeCall) {
    const block = beforeCall({ cfg, system, messages, tools, signal, purpose });
    if (block) throw new Error(String(block));
  }
  if (world) ({ system, messages, tools } = world({ system, messages, tools }));
  if (cfg.format === 'anthropic') {
    const body = { model: cfg.model, max_tokens: 16000, system, messages };
    if (isDeepSeek(cfg)) body.reasoning = { effort: cfg.think === 'medium' ? 'medium' : cfg.think ? 'high' : 'none' };
    if (tools.length) {
      body.tools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters }));
    }
    const data = await call(endpoint(cfg), { method: 'POST', headers: headers(cfg), body: JSON.stringify(body) }, signal, cfg.apiKey);
    noteUsage(purpose, cfg, data.usage);
    if (data.stop_reason === 'refusal') throw new Error('模型拒绝了这次请求');
    const content = data.content || [];
    return {
      text: content.filter((b) => b.type === 'text').map((b) => b.text).join(''),
      calls: content.filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, name: b.name, args: b.input || {} })),
      assistant: { role: 'assistant', content },
    };
  }
  if (cfg.format === 'responses') return completeResponses({ cfg, system, messages, tools, signal, purpose });
  const body = { model: cfg.model, messages: [{ role: 'system', content: system }, ...messages] };
  if (isDeepSeek(cfg)) body.thinking = { type: cfg.think ? 'enabled' : 'disabled' };
  if (tools.length) body.tools = tools.map((t) => ({ type: 'function', function: t }));
  const data = await call(endpoint(cfg), { method: 'POST', headers: headers(cfg), body: JSON.stringify(body) }, signal, cfg.apiKey);
  noteUsage(purpose, cfg, data.usage);
  const message = data.choices && data.choices[0] && data.choices[0].message;
  if (!message) throw new Error(`模型接口响应缺少 choices：${redact(JSON.stringify(data), cfg.apiKey).slice(0, 200)}`);
  // 正文里写的工具调用只认这一轮真给了它的工具（白名单）；别的名字一律不当真，标记照样从正文里拿掉。
  // 注意：哪怕这一轮没给工具（最后收尾那一步）、或者同时有原生 tool_calls，标记也必须清掉，不能露给用户。
  const nativeCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
  const leaked = leakedCalls(message.content, tools.map((t) => t.name));
  if (leaked) {
    if (!nativeCalls.length && tools.length && leaked.calls.length) {
      // 模型把要用的工具写成了正文里的标记：当成真的工具调用，正文里不留这些标记
      const toolCalls = leaked.calls.map((c, i) => ({ id: `leak_${Date.now().toString(36)}_${i}`, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
      return {
        text: leaked.text,
        calls: toolCalls.map((c, i) => ({ id: c.id, name: c.function.name, args: leaked.calls[i].args })),
        assistant: { ...message, content: leaked.text, tool_calls: toolCalls },
      };
    }
    // 没给工具（调用被丢掉）或已经有原生 tool_calls（以原生为准）：只把正文清理干净
    return {
      text: leaked.text,
      calls: nativeCalls.map((c) => ({ id: c.id, name: c.function.name, ...parseArgs(c.function.arguments) })),
      assistant: { ...message, content: leaked.text },
    };
  }
  return {
    text: message.content || '',
    calls: nativeCalls.map((c) => ({ id: c.id, name: c.function.name, ...parseArgs(c.function.arguments) })),
    assistant: message,
  };
}

// DeepSeek 偶尔不走 tool_calls，而是把工具调用按它自己的标记写进正文：
// <｜DSML｜calls><｜DSML｜invoke name="x"><｜DSML｜parameter name="q" string="true">值</｜DSML｜parameter>…
// string="true" 的值原样当字符串，其余按 JSON 解析（解析不了就当字符串）。没有这种标记就返回 null
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
/** allowed：这一轮给了它的工具名；给了就只留名单里的调用（不在名单里的丢掉，丢掉的记在 dropped） */
function leakedCalls(content, allowed = null) {
  const only = allowed ? new Set(allowed) : null;
  const dropped = [];
  const text = String(content || '');
  const hadMarkup = hasToolMarkup(text);
  const block = callsBlockRe();
  const calls = [];
  for (const b of text.matchAll(block)) {
    for (const inv of b[1].matchAll(new RegExp(`${DSML}invoke\\s+name="([^"]+)"\\s*>([\\s\\S]*?)${DSML_END}invoke\\s*>`, 'g'))) {
      const args = {};
      for (const p of inv[2].matchAll(new RegExp(`${DSML}parameter\\s+name="([^"]+)"(?:\\s+string="(true|false)")?\\s*>([\\s\\S]*?)${DSML_END}parameter\\s*>`, 'g'))) {
        const raw = p[3].trim();
        if (UNSAFE_KEYS.has(p[1])) continue;
        if (p[2] === 'true') args[p[1]] = raw;
        else { try { args[p[1]] = JSON.parse(raw); } catch { args[p[1]] = raw; } }
      }
      if (only && !only.has(inv[1])) { dropped.push(inv[1]); continue; }
      calls.push({ name: inv[1], args });
    }
  }
  const cleaned = stripToolMarkup(text);
  if (!calls.length && !dropped.length) {
    // 只有标记（或被截断的标记）没有解析出调用：也要把标记拿掉，不能让原文露出去
    return hadMarkup ? { calls: [], text: cleaned } : null;
  }
  if (dropped.length) console.warn(`[工具] 模型在正文里写了这一轮没给它的工具，没当真：${[...new Set(dropped)].join('、').slice(0, 200)}`);
  return { calls, text: cleaned, ...(dropped.length ? { dropped } : {}) };
}

/**
 * OpenAI Responses API（/v1/responses）。历史还是按 Chat Completions 的样子存（换格式不用改历史），
 * 发出去时翻成 Responses 的 input，回来再翻回一条 assistant 消息。不在服务商那边存对话（store:false）。
 */
function toResponsesInput(messages) {
  const input = [];
  const parts = (content, role) => {
    if (!Array.isArray(content)) return String(content ?? '');
    return content.map((p) => {
      if (p.type === 'image_url') return { type: 'input_image', image_url: (p.image_url && p.image_url.url) || p.image_url };
      return { type: role === 'assistant' ? 'output_text' : 'input_text', text: String(p.text ?? '') };
    });
  };
  for (const m of messages) {
    if (m.role === 'tool') {
      input.push({ type: 'function_call_output', call_id: m.tool_call_id, output: typeof m.content === 'string' ? m.content : JSON.stringify(m.content) });
    } else if (m.role === 'assistant') {
      const text = Array.isArray(m.content) ? m.content.map((p) => p.text || '').join('') : String(m.content || '');
      if (text) input.push({ role: 'assistant', content: text });
      for (const c of m.tool_calls || []) input.push({ type: 'function_call', call_id: c.id, name: c.function.name, arguments: c.function.arguments || '{}' });
    } else {
      input.push({ role: m.role === 'system' ? 'developer' : 'user', content: parts(m.content, m.role) });
    }
  }
  return input;
}
async function completeResponses({ cfg, system, messages, tools, signal, purpose }) {
  const body = { model: cfg.model, instructions: system, input: toResponsesInput(messages), store: false };
  if (tools.length) body.tools = tools.map((t) => ({ type: 'function', name: t.name, description: t.description, parameters: t.parameters }));
  const data = await call(endpoint(cfg), { method: 'POST', headers: headers(cfg), body: JSON.stringify(body) }, signal, cfg.apiKey);
  noteUsage(purpose, cfg, data.usage);
  if (data.error) throw new Error(`模型接口出错：${redact(JSON.stringify(data.error), cfg.apiKey).slice(0, 300)}`);
  const output = Array.isArray(data.output) ? data.output : null;
  if (!output) throw new Error(`模型接口响应缺少 output：${redact(JSON.stringify(data), cfg.apiKey).slice(0, 200)}`);
  let text = '';
  const calls = [];
  for (const item of output) {
    if (item.type === 'message') {
      for (const p of item.content || []) {
        if (p.type === 'output_text') text += p.text || '';
        else if (p.type === 'refusal') throw new Error('模型拒绝了这次请求');
      }
    } else if (item.type === 'function_call') {
      calls.push({ id: item.call_id || item.id, name: item.name, ...parseArgs(item.arguments) });
    }
  }
  const assistant = { role: 'assistant', content: text };
  if (calls.length) assistant.tool_calls = calls.map((c) => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.args) } }));
  return { text, calls, assistant };
}

function toolResults(cfg, results) {
  if (cfg.format === 'anthropic') {
    return [{
      role: 'user',
      content: results.map((r) => ({ type: 'tool_result', tool_use_id: r.id, content: r.content, is_error: !!r.isError })),
    }];
  }
  return results.map((r) => ({ role: 'tool', tool_call_id: r.id, content: r.content }));
}

function imageMessage(cfg, mime, base64, text) {
  if (cfg.format === 'anthropic') {
    return { role: 'user', content: [{ type: 'image', source: { type: 'base64', media_type: mime, data: base64 } }, { type: 'text', text }] };
  }
  return { role: 'user', content: [{ type: 'image_url', image_url: { url: `data:${mime};base64,${base64}` } }, { type: 'text', text }] };
}

async function listModels(cfg) {
  const data = await call(endpoint(cfg, 'models'), { headers: headers(cfg) }, undefined, cfg.apiKey);
  return (data.data || data.models || []).map((m) => m.id || m.name).filter(Boolean).sort();
}

module.exports = { isDeepSeek, leakedCalls, complete, toolResults, imageMessage, listModels, onUsage, withState, setWorld, setBeforeCall, toResponsesInput, stripToolMarkup, hasToolMarkup };
