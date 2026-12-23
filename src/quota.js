'use strict';
// AI 剩余额度：查询当前对话模型账户的余额（DeepSeek 官方余额接口）。
// 参考 GitHub 同类工具的公开做法（deepseek-quota-monitor / dsh-billing-balance / dsh-quota-usage）：
//   GET https://api.deepseek.com/user/balance（Authorization: Bearer <API Key>）
//   返回 { is_available, balance_infos: [{ currency, total_balance, granted_balance, topped_up_balance }] }
// 只查 DeepSeek 官方域名，不把密钥发往其它地址；结果短暂缓存，失败时沿用上次成功值并标明 stale。

const BALANCE_URL = 'https://api.deepseek.com/user/balance';
const DEFAULT_TTL = 60 * 1000;
const DEFAULT_TIMEOUT = 5000;

function isDeepSeekBase(baseUrl) {
  try {
    const u = new URL(String(baseUrl || ''));
    return u.protocol === 'https:' && /(^|\.)deepseek\.com$/i.test(u.hostname);
  } catch {
    return false;
  }
}

function round2(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 0;
}

function parseBalance(json) {
  if (!json || typeof json !== 'object') return null;
  const infos = Array.isArray(json.balance_infos) ? json.balance_infos : [];
  if (!infos.length) return null;
  const pick = infos.find((x) => x && /^CNY$/i.test(String(x.currency || ''))) || infos[0];
  if (!pick) return null;
  return {
    currency: String(pick.currency || 'CNY'),
    totalBalance: round2(pick.total_balance),
    grantedBalance: round2(pick.granted_balance),
    toppedUpBalance: round2(pick.topped_up_balance),
    isAvailable: json.is_available !== false,
  };
}

function createQuota({ getConfig, fetchImpl, now = () => Date.now(), ttlMs = DEFAULT_TTL, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const doFetch = fetchImpl || ((...args) => fetch(...args));
  let cache = null; // { at, value }

  async function query() {
    const cfg = (getConfig && getConfig()) || {};
    const apiKey = String(cfg.apiKey || '');
    const model = String(cfg.model || '');
    const baseUrl = String(cfg.baseUrl || '');
    if (!apiKey) {
      return { supported: false, available: false, at: now(), reason: '尚未配置对话模型 API Key' };
    }
    if (!isDeepSeekBase(baseUrl)) {
      return { supported: false, available: false, at: now(), provider: '自定义', model, reason: '剩余额度查询仅支持 DeepSeek 官方接口（api.deepseek.com）' };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(BALANCE_URL, {
        method: 'GET',
        headers: { Authorization: `Bearer ${apiKey}`, Accept: 'application/json' },
        signal: controller.signal,
      });
      if (!res || !res.ok) {
        const status = res ? res.status : 0;
        const hint = (status === 401 || status === 403)
          ? `API Key 无效或无权限（HTTP ${status}）`
          : status === 429 ? '请求过于频繁（HTTP 429）' : `余额接口返回 HTTP ${status}`;
        throw new Error(hint);
      }
      const json = await res.json();
      const bal = parseBalance(json);
      if (!bal) throw new Error('余额接口返回格式无法识别');
      return { supported: true, available: true, provider: 'DeepSeek', model, ...bal, at: now() };
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.name === 'TimeoutError')) throw new Error('余额接口请求超时');
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async function get() {
    if (cache && now() - cache.at < ttlMs) return cache.value;
    try {
      const value = await query();
      cache = { at: now(), value };
      return value;
    } catch (err) {
      const message = String((err && err.message) || err || '查询失败');
      const prev = cache && cache.value && cache.value.available ? cache.value : null;
      const value = prev
        ? { ...prev, stale: true, error: message, checkedAt: now() }
        : { supported: true, available: false, provider: 'DeepSeek', error: message, at: now() };
      cache = { at: now(), value };
      return value;
    }
  }

  return { get, _query: query };
}

module.exports = { createQuota, parseBalance, isDeepSeekBase, BALANCE_URL };
