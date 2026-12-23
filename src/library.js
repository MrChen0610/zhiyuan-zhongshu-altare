// 资料库：对方发来过的所有文件放在一起，它能按问题翻出相关的段落（带文件和位置，要细读再用 read_file 从那里接着读）。
// 和深入查一样按字面挑段落：英文按词、中文按相邻两个字，沾得越多越靠前；一个文件最多给几段，免得一份长文件占满。
'use strict';

const { terms } = require('./web');

const CHUNK = 600; // 一段多少字
const STEP = 450; // 相邻两段错开多少字（有重叠，一句话不会被切断在两段之间看不全）
const PER_FILE = 3;

/** 一份文字里和问题最沾边的几段：{from, text, score} */
function bestChunks(text, words, keep = PER_FILE) {
  const lower = text.toLowerCase();
  const hits = [];
  for (const w of words) for (let i = lower.indexOf(w); i >= 0; i = lower.indexOf(w, i + w.length)) hits.push([i, w]);
  if (!hits.length) return [];
  hits.sort((a, b) => a[0] - b[0]);
  const scored = [];
  for (let start = 0; start < text.length; start += STEP) {
    const end = start + CHUNK;
    const inside = hits.filter(([i]) => i >= start && i < end);
    if (!inside.length) continue;
    const distinct = new Set(inside.map(([, w]) => w)).size;
    // 沾到的不同的词最要紧，同一个词出现很多次只多算一点
    scored.push({ from: start, score: distinct / words.length + Math.min(0.3, inside.length * 0.02) });
  }
  scored.sort((a, b) => b.score - a.score);
  const picked = [];
  for (const c of scored) {
    if (picked.length >= keep) break;
    if (picked.some((p) => Math.abs(p.from - c.from) < CHUNK)) continue; // 不要重叠的两段
    // 段落从一行的开头起，读着顺
    let from = c.from;
    const nl = text.lastIndexOf('\n', from);
    if (nl >= 0 && from - nl < 150) from = nl + 1;
    picked.push({ from, score: c.score, text: text.slice(from, from + CHUNK).trim() });
  }
  return picked;
}

/** files：createFiles 的那个 */
function createLibrary(files) {
  /** 按问题找。ids 给了就只在这几个文件里找 */
  async function search(query, { ids = null, limit = 8 } = {}) {
    const words = terms(query);
    if (!words.length) throw new Error('要写要找什么');
    const list = files.list().filter((f) => !ids || ids.includes(f.id));
    if (!list.length) return { results: [], note: ids ? '没有这些文件' : '资料库是空的：对方还没发过文件' };
    const results = [];
    const min = Math.min(0.5, 2 / words.length);
    for (const meta of list) {
      let text;
      try { text = await files.text(meta.id); } catch { continue; }
      const nameHit = words.filter((w) => meta.name.toLowerCase().includes(w)).length / words.length;
      for (const c of bestChunks(text, words)) {
        if (c.score < min) continue;
        results.push({ id: meta.id, name: meta.name, from: c.from, score: Math.round((c.score + nameHit * 0.2) * 100) / 100, text: c.text });
      }
    }
    results.sort((a, b) => b.score - a.score);
    return { results: results.slice(0, Math.max(1, Math.min(20, limit))), searched: list.length };
  }
  function list() {
    return files.list().sort((a, b) => b.at - a.at).map(({ id, name, kind, chars, at, cut }) => ({ id, name, kind, chars, at, ...(cut ? { cut: true } : {}) }));
  }
  return { search, list };
}

module.exports = { createLibrary, bestChunks };
