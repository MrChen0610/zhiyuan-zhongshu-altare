// 按意思找记忆的起点：一个本地小模型（bge-small-zh，int8，约 24MB）把一句话、一段记忆各变成一个向量，
// 意思越近向量越近。它不会说话、不做决定，只告诉回忆“从哪几件开始亮”；之后怎么沿隧道扩散、谁压住谁，还是原来的规则。
// 模型和运行库在 tools/embed 里，只在本机跑、不联网。装不上或出错时就当没有它，回到只按字面找。
'use strict';

const path = require('path');
const crypto = require('crypto');

const MEANING = {
  model: 'Xenova/bge-small-zh-v1.5',
  floor: 0.5, // 余弦相似度低于这个算意思不沾边（这个模型里不相干的句子也有 0.3~0.4）
  top: 6, // 一句话最多从几件意思相近的记忆开始亮
  batch: 16,
  chars: 400, // 一段记忆取前面这么多字来代表它
  query: '为这个句子生成表示以用于检索相关文章：', // 这个模型约定：拿短句去找段落时，短句前加这句
};

const sourceText = (s) => `${s.title || ''}\n${s.fragments.map((f) => f.text).join('\n')}`.slice(0, MEANING.chars);
const hashOf = (text) => crypto.createHash('sha1').update(text).digest('hex').slice(0, 16);
// 向量按 int8 存：每个数除以这条向量里最大的绝对值再乘 127 取整，另记一个比例 s。体积是 float32 的四分之一，
// 算出来的相似度差不到千分之几。存的是 { h, q: base64 的 int8, s }；以前存的 float32（{ h, v }）读进来自动换算。
const quantize = (arr) => {
  let max = 0;
  for (const x of arr) max = Math.max(max, Math.abs(x));
  const s = max / 127 || 1;
  const q = Int8Array.from(arr, (x) => Math.round(x / s));
  return { q, s };
};
const toRow = (h, { q, s }) => ({ h, q: Buffer.from(q.buffer, q.byteOffset, q.length).toString('base64'), s });
/** 存着的一行 → 内存里用的 { h, q: Int8Array, s }（解一次，之后每次找都直接用）。 */
function fromRow(row) {
  if (!row || typeof row.h !== 'string') return null;
  if (typeof row.q === 'string') {
    const buf = Buffer.from(row.q, 'base64');
    return { h: row.h, q: new Int8Array(buf.buffer, buf.byteOffset, buf.length), s: Number(row.s) || 0 };
  }
  if (typeof row.v === 'string') {
    const buf = Buffer.from(row.v, 'base64');
    return { h: row.h, ...quantize(new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length))) };
  }
  return null;
}

function createEmbedder({ root, load = null, vectors = {}, saveVector = null, deleteVector = null } = {}) {
  let extractor = null;
  let loading = null;
  let broken = null;
  let indexing = null;
  const store = { model: MEANING.model, vectors: {} };
  for (const [id, row] of Object.entries(vectors || {})) { const v = fromRow(row); if (v) store.vectors[id] = v; }

  /** 载入模型；只从本地读，不联网下载。 */
  async function ready() {
    if (extractor) return extractor;
    if (broken) return null;
    if (!loading) {
      loading = (async () => {
        try {
          if (load) extractor = await load();
          else {
            const lib = require(require.resolve('@huggingface/transformers', { paths: [root] }));
            lib.env.cacheDir = path.join(root, 'models');
            lib.env.allowRemoteModels = false;
            extractor = await lib.pipeline('feature-extraction', MEANING.model, { dtype: 'int8' });
          }
          return extractor;
        } catch (err) {
          broken = err;
          return null;
        }
      })();
    }
    return loading;
  }

  async function embed(texts) {
    const fe = await ready();
    if (!fe) return null;
    const out = await fe(texts, { pooling: 'cls', normalize: true });
    return out.tolist();
  }

  /** 给内容变过的记忆重算向量；删掉的不留。一次只跑一份。 */
  function index(memory) {
    if (indexing) return indexing;
    indexing = (async () => {
      if (!(await ready())) return 0;
      const live = Object.values(memory.sources).filter((s) => !s.copyOf && s.fragments.length);
      const keep = new Set(live.map((s) => s.id));
      for (const id of Object.keys(store.vectors)) if (!keep.has(id)) {
        delete store.vectors[id];
        if (deleteVector) await deleteVector(id);
      }
      const todo = live.map((s) => ({ id: s.id, text: sourceText(s) })).map((x) => ({ ...x, h: hashOf(x.text) }))
        .filter((x) => !store.vectors[x.id] || store.vectors[x.id].h !== x.h);
      for (let i = 0; i < todo.length; i += MEANING.batch) {
        const part = todo.slice(i, i + MEANING.batch);
        const vecs = await embed(part.map((x) => x.text));
        if (!vecs) break;
        for (let k = 0; k < part.length; k++) {
          const x = part[k];
          const qv = quantize(vecs[k]);
          store.vectors[x.id] = { h: x.h, ...qv };
          if (saveVector) await saveVector(x.id, toRow(x.h, qv));
        }
        await new Promise((r) => setImmediate(r)); // 让出手，别卡住聊天
      }
      return todo.length;
    })().finally(() => { indexing = null; });
    return indexing;
  }

  /**
   * 这句话意思上靠近哪几件记忆：返回 Map(id → 0~1)，越近越大。
   * 只看已经算好向量的记忆（新的那几件下一轮就有了）。模型不在就返回 null。
   */
  async function near(memory, text) {
    const q = String(text || '').trim();
    if (!q) return null;
    const got = await embed([MEANING.query + q.slice(0, MEANING.chars)]);
    if (!got) return null;
    const qv = got[0];
    const scored = [];
    for (const [id, row] of Object.entries(store.vectors)) {
      const s = memory.sources[id];
      if (!s || s.copyOf || !s.fragments.length) continue;
      const v = row.q;
      let sum = 0;
      for (let i = 0; i < v.length; i++) sum += v[i] * qv[i];
      const dot = sum * row.s;
      if (dot >= MEANING.floor) scored.push([id, (dot - MEANING.floor) / (1 - MEANING.floor)]);
    }
    scored.sort((a, b) => b[1] - a[1]);
    return new Map(scored.slice(0, MEANING.top));
  }

  return { ready, index, near, status: () => ({ ready: !!extractor, broken: broken ? String(broken.message || broken).slice(0, 200) : null, vectors: Object.keys(store.vectors).length }) };
}

module.exports = { createEmbedder, MEANING, sourceText, quantize, fromRow, toRow };
