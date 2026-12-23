'use strict';
// 思维经验：草稿和终稿不一样，才值得抽一条。
//
// 大肥鱼 feiyu_learn 的核心：草稿 = 模型按人设先写的；终稿 = 真正发出去的。
// 一样就不产生经验，不一样才抽一条。知远中枢本来就有"超频自查草稿"这一步，
// 这里把草稿→终稿的差沉淀成可复用的思维经验，让"想事情的方式"也从经历里长出来。
//
// 零依赖。差异判断纯文本，不调模型：宁可少抽一条，也不把随口改动当成规矩。
// 与 learning.js 分工：那边从"用户后果"学做法，这边从"自己改稿"学判断。

const MAX_LESSONS = 40;
const MAX_CHARS = 240;
const MIN_CHARS = 8;

const STOP = /[，。！？；：、,.!?;:\s"'“”‘’()（）\[\]【】—…]+/;
const NOISE = /^(嗯|啊|哦|好吧|好的|行|对|嗯嗯|这样|那个|就是|然后|所以|不过|但是|其实)$/;
// 高频通用词：对所有句子都差不多，留着只会让"两件不同的事"看着像同一件
const GENERIC = new Set(['文件', '号文', '别漏', '漏了', '一下', '一个', '这次', '这事', '这么', '办吧', '可以', '应该', '需要', '然后', '就是', '不过', '但是']);

function text(x) {
  return String(x == null ? '' : x).replace(/\s+/g, ' ').trim();
}

function stableId(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36);
}

/** 中文按滑窗二字词，英文按单词。用于差异比对与去重，不依赖分词库。 */
function terms(s) {
  const out = new Set();
  const clean = text(s).slice(0, MAX_CHARS * 4);
  for (const w of clean.toLowerCase().split(STOP)) {
    if (w.length >= 2 && !NOISE.test(w) && !GENERIC.has(w)) out.add(w);
  }
  const han = clean.match(/[\u4e00-\u9fa5]{2,}/g) || [];
  for (const run of han) {
    for (let i = 0; i + 1 < run.length; i++) {
      const g = run.slice(i, i + 2);
      if (!GENERIC.has(g)) out.add(g);
    }
  }
  return out;
}

function jaccard(a, b) {
  if (!a.size || !b.size) return 0;
  let hit = 0;
  for (const t of a) if (b.has(t)) hit++;
  return hit / (a.size + b.size - hit);
}

/** 草稿和终稿是不是"同一句话"：字面一样，或高度重合都算没学到东西。 */
function sameAnswer(draft, final) {
  const a = text(draft);
  const b = text(final);
  if (!a || !b) return true;
  if (a === b) return true;
  const ta = terms(a), tb = terms(b);
  if (jaccard(ta, tb) >= 0.86) return true;
  // 终稿只是草稿的截断（超频里常见：自查后说得更短），不算学到新东西。
  // 只在"短的那句几乎就是长的那句"（长度差 < 15%）时算截断，别把"后面又补了一句"误判成截断。
  const long = Math.max(a.length, b.length);
  const short = Math.min(a.length, b.length);
  if (short >= 6 && short >= long * 0.7 && (a.includes(b) || b.includes(a))) return true;
  return false;
}

/**
 * 从终稿里挑出"草稿里没有的、真正新说的话"。
 * 用句子做粒度，不逐字 diff——经验要能读懂，不是补丁。
 */
function diffLines(draft, final) {
  const base = terms(draft);
  const parts = text(final).split(/(?<=[。！？!?；;])/).map((x) => text(x)).filter(Boolean);
  const fresh = parts.filter((line) => {
    if (line.length < MIN_CHARS) return false;
    const lt = terms(line);
    let hit = 0;
    for (const t of lt) if (base.has(t)) hit++;
    // 新句子里至少六成词是草稿里没出现过的，才算真的新说
    return lt.size && hit / lt.size <= 0.4;
  });
  return fresh.slice(-3);
}

class DraftLearning {
  constructor(state = {}) {
    const rows = Array.isArray(state.rows) ? state.rows : [];
    this.rows = rows.slice(-MAX_LESSONS).map((r) => ({
      id: r.id || stableId(`${r.at}|${r.rule}`),
      at: Number(r.at) || Date.now(),
      scene: text(r.scene).slice(0, 120),
      rule: text(r.rule).slice(0, MAX_CHARS),
      model: text(r.model).slice(0, 60),
      hits: Number(r.hits) || 0,
      last: Number(r.last) || 0,
    }));
  }

  toJSON() {
    return { rows: this.rows };
  }

  /**
   * 学一轮。草稿==终稿 → 不产生经验；不一样 → 抽一条（去重、限量）。
   * 返回 { learned, id?, rule?, reason? }。
   */
  learn({ draft = '', final = '', scene = '', model = '', now = Date.now() } = {}) {
    if (sameAnswer(draft, final)) return { learned: false, reason: 'same' };
    const fresh = diffLines(draft, final);
    if (!fresh.length) return { learned: false, reason: 'no-diff' };
    const rule = fresh.join(' ').slice(0, MAX_CHARS);
    if (rule.length < MIN_CHARS) return { learned: false, reason: 'too-short' };
    const key = terms(rule);
    // 同一条经验反复学到：只加分，不重复记
    for (const r of this.rows) {
      if (jaccard(key, terms(r.rule)) >= 0.82) {
        r.hits++;
        r.last = now;
        return { learned: false, reason: 'dup', id: r.id, hits: r.hits };
      }
    }
    const id = stableId(`${now}|${rule}`);
    this.rows.push({ id, at: now, scene: text(scene).slice(0, 120), rule, model: text(model).slice(0, 60), hits: 1, last: now });
    if (this.rows.length > MAX_LESSONS) this.rows.splice(0, this.rows.length - MAX_LESSONS);
    return { learned: true, id, rule, hits: 1 };
  }

  /** 只读视图。 */
  view(limit = 12) {
    return this.rows.slice(-limit).reverse().map((r) => ({ ...r }));
  }

  /** 某条思维经验不灵了，就删掉（和做法库的 drop 一个意思）。 */
  drop(id) {
    const i = this.rows.findIndex((r) => r.id === String(id));
    if (i < 0) return null;
    const [row] = this.rows.splice(i, 1);
    return { id: row.id, rule: row.rule };
  }

  /** 注入 statePrompt：作为"她的思维"被模型带着想，不是想完再检查。 */
  prompt() {
    if (!this.rows.length) return '';
    const top = this.rows.slice(-8);
    const lines = top.map((r) => `- ${r.rule}${r.hits > 1 ? `（${r.hits} 次印证）` : ''}`);
    return `【她的思维】这些是从自己改过的话里长出来的判断，想事情时带着，不是想完再检查；和当前情况不符就别照搬：\n${lines.join('\n')}`;
  }

  stats() {
    return {
      total: this.rows.length,
      reinforced: this.rows.filter((r) => r.hits > 1).length,
      recent: this.rows.slice(-3).map((r) => ({ id: r.id, rule: r.rule, at: r.at, hits: r.hits })),
      rule: '草稿和终稿一样就不产生经验；不一样才抽一条，反复印证才当判断。',
    };
  }
}

function createDraftLearning(state) {
  return new DraftLearning(state);
}

module.exports = { DraftLearning, createDraftLearning, sameAnswer, diffLines, terms, jaccard, MAX_LESSONS, MAX_CHARS };
