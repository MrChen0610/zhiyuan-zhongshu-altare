'use strict';

// 每日模型调用上限：0 = 不限制；默认 300（可用环境变量 MUSE_DAILY 改默认值）。
// 周报「AI 剩余额度」卡片里可自定义，存在本机设置里（按这颗大脑各自一份）。
const DEFAULT_CAP = 300;
const MAX_CAP = 100000;

/** 把设置值规整成 0..MAX_CAP 的整数；空/非法值回落默认值。0 表示不限制。 */
function normalizeCap(value, fallback = DEFAULT_CAP) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(MAX_CAP, Math.round(n));
}

/** 额度用完时给模型调用层的提示：说清在哪改、怎么取消限制。 */
function capError(cap) {
  return `今日模型调用已达上限（${cap} 次）。可在「周报 → AI 剩余额度」里调大上限，或设为 0 不限制。`;
}

module.exports = { DEFAULT_CAP, MAX_CAP, normalizeCap, capError };
