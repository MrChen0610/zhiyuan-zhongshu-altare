// 记忆怎么落到文件里（存盘和导出都用这个）：外两层展开，每个神经元、每条隧道、每个念头各占一行：比每个字段一行小得多，又能一眼看清、能逐行比较
'use strict';

/** 外两层展开，再往里每一项一行。 */
function structuredJSON(value, depth = 0) {
  if (value && typeof value.toJSON === 'function') value = value.toJSON(); // 和 JSON.stringify 一样认 toJSON
  const pad = ' '.repeat(depth + 1);
  const end = ' '.repeat(depth);
  if (Array.isArray(value)) {
    if (!value.length) return '[]';
    const items = value.map((v) => (depth < 1 && isBig(v) ? structuredJSON(v, depth + 1) : JSON.stringify(v)));
    return `[\n${items.map((x) => pad + x).join(',\n')}\n${end}]`;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).filter(([, v]) => v !== undefined);
    if (!entries.length) return '{}';
    const items = entries.map(([k, v]) => `${JSON.stringify(k)}: ${depth < 1 && isBig(v) ? structuredJSON(v, depth + 1) : JSON.stringify(v)}`);
    return `{\n${items.map((x) => pad + x).join(',\n')}\n${end}}`;
  }
  return JSON.stringify(value);
}
const isBig = (v) => v && typeof v === 'object' && typeof v.toJSON !== 'function' && Object.keys(v).length > 0;

module.exports = { structuredJSON };
