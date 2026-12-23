// 画图模型：按它写的描述生成一张图。OpenAI 兼容的 /images/generations（OpenAI、硅基流动、智谱等都是这个格式）。
// 只用 Node 自带的 fetch。回来的是 base64 就直接用；是网址就去取。
'use strict';


const MAX_BYTES = 15 * 1024 * 1024;
const trim = (u) => String(u || '').trim().replace(/\/+$/, '');

function endpoint(cfg) {
  const root = trim(cfg.baseUrl).replace(/\/images\/generations$/, '');
  return `${root}/images/generations`;
}

/** 从文件头认出图片格式。 */
function kindOf(buf) {
  if (buf.length > 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

function redact(text, secret) {
  let out = String(text || '');
  if (secret) out = out.split(String(secret)).join('[已隐藏密钥]');
  return out;
}

async function fetchJson(url, options, { signal, secret }) {
  const timeout = AbortSignal.timeout(180000);
  let res;
  try {
    res = await fetch(url, { ...options, signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  } catch (err) {
    if (signal && signal.aborted) throw new Error('已停止');
    throw new Error(`连不上画图接口（${redact((err.cause && (err.cause.code || err.cause.message)) || err.message, secret)}）`);
  }
  const raw = await res.text();
  if (!res.ok) throw new Error(`画图接口返回 ${res.status}：${redact(raw, secret).slice(0, 400)}`);
  try { return JSON.parse(raw); } catch { throw new Error(`画图接口返回的不是 JSON：${redact(raw, secret).slice(0, 200)}`); }
}

async function download(url, { signal }) {
  if (!/^https?:\/\//.test(url)) throw new Error('画图接口给的图片地址不对');
  const timeout = AbortSignal.timeout(60000);
  const res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
  if (!res.ok) throw new Error(`取画好的图失败（${res.status}）`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error('画好的图太大了');
  return buf;
}

/**
 * 画一张。cfg：{ baseUrl, apiKey, model, size? }。返回 { buffer, ext }。
 */
async function paint(cfg, prompt, { signal } = {}) {
  if (!cfg || !cfg.baseUrl || !cfg.model) throw new Error('没有设置画图模型');
  const text = String(prompt || '').trim();
  if (!text) throw new Error('要写想画什么');
  const headers = { 'content-type': 'application/json' };
  if (cfg.apiKey) headers.authorization = `Bearer ${cfg.apiKey}`;
  const body = { model: cfg.model, prompt: text.slice(0, 4000), n: 1, size: cfg.size || '1024x1024' };
  const data = await fetchJson(endpoint(cfg), { method: 'POST', headers, body: JSON.stringify(body) }, { signal, secret: cfg.apiKey });
  const item = (data.data || data.images || [])[0];
  if (!item) throw new Error(`画图接口没有返回图片：${redact(JSON.stringify(data), cfg.apiKey).slice(0, 200)}`);
  const buffer = item.b64_json ? Buffer.from(item.b64_json, 'base64') : await download(String(item.url || ''), { signal });
  if (buffer.length > MAX_BYTES) throw new Error('画好的图太大了');
  const ext = kindOf(buffer);
  if (!ext) throw new Error('画图接口返回的不是 png、jpg 或 webp 图片');
  return { buffer, ext };
}

module.exports = { paint, endpoint, kindOf };
