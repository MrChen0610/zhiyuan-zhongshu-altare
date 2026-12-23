'use strict';

const crypto = require('node:crypto');

const MAX_PART_BYTES = 128 * 1024;
const jsonBytes = (value) => Buffer.byteLength(JSON.stringify(value));
const hash = (value) => crypto.createHash('sha256').update(typeof value === 'string' ? value : JSON.stringify(value)).digest('hex');
const bucketOf = (key, count) => parseInt(hash(String(key)).slice(0, 8), 16) & (count - 1);

// 很长的对象数组（比如几万条隧道）按“表”存：字段名只写一次，每行是 [哪些字段在的位掩码, ...这些字段的值]。
// 只是换个写法，读回来和原来一模一样（不取整、不丢字段；值为 null 的字段照样保留）。
const MAX_TABLE_KEYS = 30;
const plainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);
function tableKeys(arr) {
  const keys = [];
  const seen = new Set();
  for (const entry of arr) {
    if (!plainObject(entry)) return null;
    for (const k in entry) {
      if (entry[k] === undefined || seen.has(k)) continue;
      seen.add(k);
      keys.push(k);
      if (keys.length > MAX_TABLE_KEYS) return null;
    }
  }
  return keys.length ? keys : null;
}
function toRow(entry, keys) {
  let mask = 0;
  const row = [0];
  keys.forEach((k, i) => { if (entry[k] !== undefined) { mask |= 1 << i; row.push(entry[k]); } });
  row[0] = mask;
  return row;
}
function fromRow(row, keys) {
  const out = {};
  let j = 1;
  keys.forEach((k, i) => { if (row[0] & (1 << i)) out[k] = row[j++]; });
  return out;
}
/** 把数组切成不超过 MAX_PART_BYTES 的几块：每条只序列化一次，累加字节数（原来每加一条就把整块重新序列化，越大越慢）。 */
function chunkArray(key, arr) {
  const keys = tableKeys(arr);
  const rows = keys ? arr.map((entry) => toRow(entry, keys)) : arr;
  const shell = (index, value) => (keys ? { key, kind: 'rows', index, keys, value } : { key, kind: 'array', index, value });
  const parts = [];
  let chunk = [];
  let bytes = 0;
  let base = jsonBytes(shell(0, []));
  for (const entry of rows) {
    const size = jsonBytes(entry) + (chunk.length ? 1 : 0);
    if (chunk.length && base + bytes + size > MAX_PART_BYTES) {
      parts.push(shell(parts.length, chunk));
      chunk = [];
      bytes = 0;
      base = jsonBytes(shell(parts.length, []));
      bytes += size - 1;
    } else bytes += size;
    chunk.push(entry);
  }
  parts.push(shell(parts.length, chunk));
  return parts;
}

function encodeParts(value) {
  const source = value && typeof value.toJSON === 'function' ? value.toJSON() : value;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return [{ key: '$', kind: 'value', value: source }];
  const parts = [];
  const core = {};
  for (const key of Object.keys(source).sort()) {
    const item = source[key];
    if (Array.isArray(item) && jsonBytes(item) > MAX_PART_BYTES / 2) {
      parts.push(...chunkArray(key, item));
    } else if (item && typeof item === 'object' && !Array.isArray(item) && jsonBytes(item) > MAX_PART_BYTES / 2) {
      const entries = Object.entries(item);
      let buckets = 2;
      let grouped;
      do {
        grouped = Array.from({ length: buckets }, () => ({}));
        for (const [entryKey, entryValue] of entries) grouped[bucketOf(entryKey, buckets)][entryKey] = entryValue;
        if (grouped.every((bucket, index) => jsonBytes({ key, kind: 'object', index, buckets, value: bucket }) <= MAX_PART_BYTES)) break;
        buckets *= 2;
      } while (buckets <= 1024);
      for (let index = 0; index < grouped.length; index++) {
        if (Object.keys(grouped[index]).length) parts.push({ key, kind: 'object', index, buckets, value: grouped[index] });
      }
    } else {
      core[key] = item;
      if (jsonBytes({ key: '$', kind: 'core', value: core }) > MAX_PART_BYTES) {
        delete core[key];
        parts.push({ key, kind: 'value', value: item });
      }
    }
  }
  if (Object.keys(core).length) parts.unshift({ key: '$', kind: 'core', value: core });
  return parts;
}

function decodeParts(parts) {
  let result = {};
  for (const part of parts) {
    if (part.kind === 'value' && part.key === '$') return part.value;
    if (part.kind === 'core') result = { ...result, ...part.value };
    else if (part.kind === 'value') result[part.key] = part.value;
    else if (part.kind === 'array') {
      if (!Array.isArray(result[part.key])) result[part.key] = [];
      for (const entry of part.value) result[part.key].push(entry);
    } else if (part.kind === 'rows') {
      if (!Array.isArray(result[part.key])) result[part.key] = [];
      for (const row of part.value) result[part.key].push(fromRow(row, part.keys));
    } else if (part.kind === 'object') result[part.key] = { ...(result[part.key] || {}), ...part.value };
    else throw new Error(`未知 part 类型：${part.kind}`);
  }
  return result;
}

// 存盘：先写新的数据块（part），确认每一块都在库里了，再改目录（head，旧的挪到 prev，再记进 h.0~h.5 轮着留的几代）。
// 没人用的块由 gc 清掉。gc 很保守，下面几条同时满足才删一块：
//   1. 开始时从库里重新读 head、prev 和全部 h.*（不用内存里的旧值），这些都不引用它；读不全、读到坏目录就整次不删
//   2. 它在库里的最后写入时间比 head 的写入时间还早 RETAIN_MS 以上（用库自己的时钟，不看本机时间）
//   3. 本进程最近 RETAIN_MS 内没写过、没用过它
//   4. 删之前再读一遍 head、prev、h.*，还是不引用它
//   5. 带着列出来时的版本号删（expectedRevision）：这期间谁重写过它，库就拒绝删（库支持版本号时；不支持的库忽略这一项）
// 存盘时用到库里已有、但当前 head 没引用的旧块，会重写一遍（刷新时间和版本号），正在跑的清理就删不掉它。
// head 写好以后再核对一遍所有块都在，缺了就当场补写。
const KEEP_GENERATIONS = 6; // 轮着留几代目录（gc 也保留它们引用的块）
const RETAIN_MS = 10 * 60e3; // 保留期：库里这么久之内写过的块不删
const GC_EVERY_MS = 60e3; // 存盘很密时（比如 0.3 秒一次），最多一分钟清一次
const PART_ID = /^p\.[0-9a-f]{64}$/;
const POINTER_ID = /^.+\.(?:head|prev|h\.\d+)$/;
// 库里的写入时间：服务器上的库给 ISO 字符串，本机的 SQLite 给毫秒数
const timeOf = (doc) => { const v = doc?.updatedAt ?? doc?.createdAt; return typeof v === 'number' ? v : Date.parse(v || '') || NaN; };
const pointerOk = (data) => data && data.schema === 1 && Array.isArray(data.parts) && data.parts.every((p) => p && typeof p.id === 'string');

class PartStore {
  constructor(client, collection, prefix = 'mem') {
    this.client = client;
    this.collection = collection;
    this.prefix = prefix;
    this.saving = null;
    this.pending = null;
    this.generation = 0;
    this.touched = new Map(); // part id → 本进程最近一次写或引用的时间
    this.gcOff = false; // 加载时缺块：这次运行不再删任何块，留着排查和找回
    this.closing = false; // 关机：只存盘，不清理
    this.lastGc = 0;
    this.gcEvery = GC_EVERY_MS;
    this.retain = RETAIN_MS;
    this.now = () => Date.now();
  }

  get pointerIds() {
    return ['head', 'prev', ...Array.from({ length: KEEP_GENERATIONS }, (_, i) => `h.${i}`)].map((n) => `${this.prefix}.${n}`);
  }

  /**
   * 从库里重新读同一个集合里全部目录（自己的 head/prev/h.* 以及同集合其他前缀如 chat.*、thread.<tid>.* 的 head/prev/h.*），
   * 取引用并集后再删。有任意目录读出来是坏的就返回 null（这次不删任何块）。
   */
  async _refs() {
    const summary = await this.client.list(this.collection, { summary: true });
    const ids = new Set(this.pointerIds);
    for (const row of summary) {
      if (row && typeof row.id === 'string' && POINTER_ID.test(row.id)) ids.add(row.id);
    }
    const idList = [...ids];
    const docs = await Promise.all(idList.map((id) => this.client.get(this.collection, id)));
    const keep = new Set();
    let head = null;
    const ownHeadId = `${this.prefix}.head`;
    for (let i = 0; i < idList.length; i++) {
      const doc = docs[i];
      if (!doc) continue;
      if (!pointerOk(doc.data)) return null;
      for (const p of doc.data.parts) keep.add(p.id);
      if (idList[i] === ownHeadId) head = doc;
    }
    if (!head) return null; // 没有 head：要么是新的，要么出了事，都不清理
    return { keep, headAt: timeOf(head), head };
  }

  /** 读出一份目录对应的完整内容；缺块或块坏了就抛错，带上缺的块。 */
  _assemble(pointer, byId) {
    const missing = [];
    const parts = [];
    for (const meta of pointer.parts) {
      const data = byId.get(meta.id);
      if (!data || hash(data) !== meta.id.slice(2)) missing.push(meta.id);
      else parts.push(data);
    }
    if (missing.length) throw Object.assign(new Error(`缺失或损坏的 part：${missing.map((id) => id.slice(0, 12)).join('、')}`), { missing, parts });
    return parts;
  }

  async load() {
    const [head, prev, ...ring] = await Promise.all(this.pointerIds.map((id) => this.client.get(this.collection, id)));
    const generations = ring.filter(Boolean);
    if (!head && !prev && !generations.length) return { found: false, value: null };
    const documents = await this.client.list(this.collection, { prefix: 'p.' });
    const byId = new Map(documents.map((row) => [row.id, row.data]));
    // 先 head、再 prev，然后更早的几代（按代数从新到旧）
    const tries = [['head', head], ['prev', prev]];
    for (const row of generations.sort((a, b) => (Number(b.data?.gen) || 0) - (Number(a.data?.gen) || 0))) tries.push([`第 ${row.data?.gen} 代`, row]);
    const seen = new Set();
    let newest = null;
    const failures = [];
    for (const [name, doc] of tries) {
      const pointer = doc?.data;
      if (!pointerOk(pointer)) continue;
      const key = `${pointer.gen}|${pointer.parts.map((p) => p.id).join(',')}`;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const parts = this._assemble(pointer, byId);
        this.generation = Math.max(this.generation, ...[head, prev, ...generations].map((d) => Number(d?.data?.gen) || 0));
        if (failures.length) {
          this.gcOff = true;
          console.error(`[持久化] !!! ${this.collection} ${this.prefix}：${failures.join('；')}。退回到 ${name}（第 ${pointer.gen} 代，${pointer.savedAt || '时间未知'}）。这次运行不清理任何数据块，请尽快排查。`);
        }
        return { found: true, value: decodeParts(parts), used: name === 'head' || name === 'prev' ? name : 'older', gen: Number(pointer.gen) || 0, ...(failures.length ? { degraded: true, failures } : {}) };
      } catch (error) {
        failures.push(`${name}（第 ${pointer.gen} 代）${error.message}`);
        if (!newest) newest = { name, pointer, error };
        console.warn(`[持久化] ${this.prefix} 的 ${name} 不可用，尝试更早的一代：${error.message}`);
      }
    }
    // 所有版本都缺块：最新那一版里还在的块照样读出来（缺的那几块就没了），不让服务一直崩溃重启。
    // 主体（core）都没了就不救，宁可报错也不当成空记忆覆盖掉。
    const coreGone = newest && newest.error.missing.some((id) => newest.pointer.parts.find((p) => p.id === id)?.kind === 'core');
    if (newest && !coreGone && newest.error.parts.length) {
      this.gcOff = true;
      this.generation = Math.max(this.generation, ...[head, prev, ...generations].map((d) => Number(d?.data?.gen) || 0));
      const lost = newest.pointer.parts.filter((p) => newest.error.missing.includes(p.id)).map((p) => `${p.key}#${p.kind}`);
      const incident = { at: new Date(this.now()).toISOString(), gen: newest.pointer.gen, missing: newest.error.missing, lost, failures };
      await this.client.put(this.collection, `${this.prefix}.incident.${this.now()}`, incident).catch(() => {});
      console.error(`[持久化] !!!!! ${this.collection} ${this.prefix}：所有保存过的版本都不完整（${failures.join('；')}）。按 ${newest.name}（第 ${newest.pointer.gen} 代）把还在的块读出来，丢了：${lost.join('、')}。这次运行不清理任何数据块，详情记在 ${this.prefix}.incident.*`);
      return { found: true, value: decodeParts(newest.error.parts), used: 'salvaged', gen: Number(newest.pointer.gen) || 0, degraded: true, failures, lost };
    }
    throw new Error(`${this.collection} ${this.prefix} 所有保存过的版本都不完整（${failures.join('；')}），拒绝静默重置`);
  }

  /** 存一份。连着存很多次只存最新的那份；返回的 promise 在手上这一轮存完时结束。 */
  save(value) {
    this.pending = value && typeof value.toJSON === 'function' ? value.toJSON() : structuredClone(value);
    return this._kick();
  }

  _kick() {
    if (!this.saving) {
      const run = this._drain();
      this.saving = run.finally(() => {
        this.saving = null;
        // 收尾的那一刻又来了新的：接着存（不然它会一直等到下一次 save 才落盘）
        if (this.pending !== null) {
          if (this.failedAt && this.now() - this.failedAt < 3000) { const t = setTimeout(() => this._kick().catch(() => {}), 3000); t.unref?.(); } else this._kick().catch(() => {});
        }
      });
    }
    return this.saving;
  }

  /** 等手上的存盘和清理都做完（关机前用）。等太久就算了，返回 false。 */
  async idle(timeoutMs = Infinity) {
    const deadline = Date.now() + timeoutMs;
    while (this.saving || this.pending !== null) {
      if (Date.now() >= deadline) return false;
      if (!this.saving) this._kick().catch(() => {});
      const wait = this.saving.catch(() => {});
      if (Number.isFinite(timeoutMs)) await Promise.race([wait, new Promise((r) => { const t = setTimeout(r, Math.max(0, deadline - Date.now())); t.unref?.(); })]);
      else await wait;
    }
    return true;
  }

  async _drain() {
    let result;
    for (;;) {
      while (this.pending !== null) {
        const value = this.pending;
        this.pending = null;
        try {
          result = await this._commit(value);
          this.failedAt = 0;
        } catch (error) {
          if (this.pending === null) this.pending = value; // 没存成：留着，下一轮再存（新的来了就存新的）
          this.failedAt = this.now();
          throw error;
        }
      }
      // head 已经写好了才清理；存盘很密时不是每次都清
      if (!this.closing && !this.gcOff && this.now() - this.lastGc >= this.gcEvery) {
        this.lastGc = this.now();
        try { await this.gc(); } catch (error) { console.warn(`[持久化] part GC 失败：${error.message}`); }
      }
      if (this.pending === null) return result;
    }
  }

  /** 写一篇文档并确认真的写进去了（库返回的就是这一篇） */
  async _put(id, data) {
    const doc = await this.client.put(this.collection, id, data);
    if (!doc || doc.id !== id) throw new Error(`写 ${id.slice(0, 14)} 没有得到确认`);
    return doc;
  }

  async _listParts() {
    const rows = await this.client.list(this.collection, { prefix: 'p.', summary: true });
    return new Map(rows.map((row) => [row.id, row]));
  }

  async _commit(value) {
    const rawParts = encodeParts(value);
    const parts = rawParts.map((data) => ({ id: `p.${hash(data)}`, data }));
    const now = this.now();
    for (const part of parts) this.touched.set(part.id, now); // 先登记：本进程的清理不会动它们
    const [existing, ownHead] = await Promise.all([this._listParts(), this.client.get(this.collection, `${this.prefix}.head`).catch(() => null)]);
    let written = 0;
    const failAfter = Number(process.env.GM_TEST_FAIL_AFTER_PARTS);
    // 只有当前 head 引用的块可以不重写：head 挪成 prev 以后它们一直有目录引用着。
    // 只被 prev 或更早几代引用的旧块不算（写 prev 那一刻它可能就没人引用了），和库里没人引用的一样重写一遍，刷新时间和版本号
    const inHead = new Set(ownHead && pointerOk(ownHead.data) ? ownHead.data.parts.map((p) => p.id) : []);
    const reused = [];
    for (const part of parts) {
      if (existing.has(part.id) && inHead.has(part.id)) { reused.push(part); continue; }
      await this._put(part.id, part.data);
      written++;
      if (Number.isFinite(failAfter) && failAfter >= 0 && written >= failAfter) throw new Error('GM_TEST_FAIL_AFTER_PARTS injected failure');
    }
    // 写 head 之前核对一遍块都在（老库没有版本号，清理挡不住并发重写，这里再兜一次）
    const ready = await this._listParts();
    for (const part of parts) if (!ready.has(part.id)) { await this._put(part.id, part.data); written++; }
    const current = await this.client.get(this.collection, `${this.prefix}.head`);
    // 这期间别的进程换了 head：没重写的块要是不在新 head 里了，也重写一遍（它们可能只剩更早的几代还引用着）
    if (reused.length) {
      const nowInHead = new Set(pointerOk(current?.data) ? current.data.parts.map((p) => p.id) : []);
      for (const part of reused) if (!nowInHead.has(part.id)) { await this._put(part.id, part.data); written++; }
    }
    if (current && pointerOk(current.data)) await this._put(`${this.prefix}.prev`, current.data);
    const pointer = { schema: 1, gen: Math.max(this.generation, Number(current?.data?.gen) || 0) + 1, parts: parts.map((part) => ({ id: part.id, key: part.data.key, kind: part.data.kind })), savedAt: new Date(now).toISOString() };
    await this._put(`${this.prefix}.head`, pointer);
    this.generation = pointer.gen;
    await this._put(`${this.prefix}.h.${pointer.gen % KEEP_GENERATIONS}`, pointer);
    // head 写好以后再核对一遍：万一有块在这期间没了，当场补写
    const after = await this._listParts();
    const lost = parts.filter((p) => !after.has(p.id));
    if (lost.length) {
      console.error(`[持久化] !!! ${this.collection} ${this.prefix} 第 ${pointer.gen} 代：head 写好后发现 ${lost.length} 块不在了，已补写`);
      for (const part of lost) await this._put(part.id, part.data);
    }
    return { written, total: parts.length, gen: pointer.gen };
  }

  /** 核对库里的 head 是完整的：目录能读、引用的块都在（关机前用）。缺了返回缺的块，好了返回 [] */
  async verify() {
    const head = await this.client.get(this.collection, `${this.prefix}.head`);
    if (!head) return this.generation ? ['head'] : [];
    if (!pointerOk(head.data)) return ['head'];
    const have = await this._listParts();
    return head.data.parts.filter((p) => !have.has(p.id)).map((p) => p.id);
  }

  async gc() {
    if (this.gcOff) return { removed: 0, skipped: 'off' };
    const refs = await this._refs();
    if (!refs || !Number.isFinite(refs.headAt)) return { removed: 0, skipped: 'refs' };
    const docs = await this.client.list(this.collection, { prefix: 'p.', summary: true });
    const now = this.now();
    for (const [id, at] of this.touched) if (now - at > this.retain) this.touched.delete(id);
    const cutoff = refs.headAt - this.retain;
    let doomed = docs.filter((doc) => PART_ID.test(doc.id) && !refs.keep.has(doc.id) && !this.touched.has(doc.id) && timeOf(doc) < cutoff);
    if (!doomed.length) return { removed: 0 };
    // 删之前再读一遍目录：这期间有新的目录引用了它，就不删
    const again = await this._refs();
    if (!again) return { removed: 0, skipped: 'refs' };
    doomed = doomed.filter((doc) => !again.keep.has(doc.id) && !this.touched.has(doc.id));
    let removed = 0;
    for (let i = 0; i < doomed.length; i += 8) {
      let slice = doomed.slice(i, i + 8);
      // 老库没有版本号、做不了带条件的删除：删之前再列一次，写入时间变了（有人重写过）的不删，再读一遍目录
      if (slice.some((doc) => !Number.isInteger(doc.revision))) {
        const [fresh, refsNow] = await Promise.all([this._listParts(), this._refs()]);
        if (!refsNow) break;
        slice = slice.filter((doc) => fresh.has(doc.id) && timeOf(fresh.get(doc.id)) === timeOf(doc) && !refsNow.keep.has(doc.id) && !this.touched.has(doc.id));
      }
      const batch = await Promise.all(slice.map((doc) => this.client.del(this.collection, doc.id, Number.isInteger(doc.revision) ? { expectedRevision: doc.revision } : undefined)
        .then(() => true, (error) => { if (error.status === 409) return false; throw error; })));
      removed += batch.filter(Boolean).length;
    }
    return { removed };
  }
}

class BatchLog {
  constructor(client, collection) {
    this.client = client;
    this.collection = collection;
    this.buffers = { s: [], u: [] };
    this.bytes = { s: 0, u: 0 };
    this.seq = 0;
    this.timer = null;
  }
  append(kind, value) {
    const type = kind === 'usage' ? 'u' : 's';
    this.buffers[type].push(value);
    this.bytes[type] += jsonBytes(value);
    if (this.buffers[type].length >= 200 || this.bytes[type] >= 100 * 1024) return this.flush();
    if (!this.timer) { this.timer = setTimeout(() => { this.timer = null; this.flush().catch((e) => console.warn(`[日志] flush 失败：${e.message}`)); }, 1000); this.timer.unref(); }
    return Promise.resolve();
  }
  async flush() {
    clearTimeout(this.timer); this.timer = null;
    for (const type of ['s', 'u']) {
      const rows = this.buffers[type];
      if (!rows.length) continue;
      this.buffers[type] = []; this.bytes[type] = 0;
      const id = `${type}.${String(Date.now()).padStart(13, '0')}.${String(this.seq++).padStart(4, '0')}`;
      await this.client.put(this.collection, id, { rows });
    }
  }
  async load(kind) {
    const prefix = kind === 'usage' ? 'u.' : 's.';
    return (await this.client.list(this.collection, { prefix })).flatMap((doc) => Array.isArray(doc.data?.rows) ? doc.data.rows : []);
  }
}

module.exports = { BatchLog, MAX_PART_BYTES, PartStore, decodeParts, encodeParts, hash };
