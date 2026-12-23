'use strict';
// 存盘的并发安全：gc 不能删掉 head、prev、h.* 引用的块；head、prev 都坏了要退到更早的完整版本。
const test = require('node:test');
const assert = require('node:assert/strict');
const { PartStore, MAX_PART_BYTES, encodeParts, hash } = require('../src/db-persistence');

/**
 * 内存里的假数据库，行为照支持版本号的库：每篇有 updatedAt（库自己的时钟）和 revision，put 返回写好的文档，
 * del 带 expectedRevision 时版本对不上返回 409。每个操作随机慢一点，好让存盘和清理交错。
 *   clock：库的时钟；numeric：updatedAt 给毫秒数（本机版 SQLite 那样）；revisions:false 模拟老库（没有版本号）
 *   onOp：每个操作做完后调用（用来随时检查不变量）
 */
function fakeDb({ jitter = 3, clock = () => Date.now(), numeric = false, revisions = true, onOp = null } = {}) {
  const rows = new Map(); // id → data
  const meta = new Map(); // id → { at, rev }
  let rev = 0;
  const wait = () => new Promise((r) => setTimeout(r, Math.floor(Math.random() * jitter)));
  const stamp = (id) => {
    const m = meta.get(id) || { at: clock(), rev: 0 };
    return { updatedAt: numeric ? m.at : new Date(m.at).toISOString(), ...(revisions ? { revision: m.rev } : {}) };
  };
  const done = (v) => { onOp?.(); return v; };
  return {
    rows, meta,
    async get(_c, id) { await wait(); return done(rows.has(id) ? { id, data: structuredClone(rows.get(id)), ...stamp(id) } : null); },
    async put(_c, id, data) {
      await wait();
      rows.set(id, structuredClone(data));
      meta.set(id, { at: clock(), rev: ++rev });
      return done({ id, data: structuredClone(data), ...stamp(id) });
    },
    async del(_c, id, { expectedRevision } = {}) {
      await wait();
      if (revisions && expectedRevision !== undefined && rows.has(id) && meta.get(id)?.rev !== expectedRevision) {
        throw Object.assign(new Error('revision conflict'), { status: 409, code: 'REVISION_CONFLICT' });
      }
      const had = rows.delete(id);
      meta.delete(id);
      return done(had);
    },
    async list(_c, { prefix = '', summary = false } = {}) {
      await wait();
      const out = [...rows.keys()].filter((id) => id.startsWith(prefix)).sort()
        .map((id) => (summary ? { id, ...stamp(id) } : { id, data: structuredClone(rows.get(id)), ...stamp(id) }));
      await wait();
      return done(out);
    },
  };
}
/** head、prev、h.* 里引用了、但库里没有的块 */
function missingRefs(db, prefix = 'mem') {
  const out = [];
  for (const name of ['head', 'prev', 'h.0', 'h.1', 'h.2', 'h.3', 'h.4', 'h.5']) {
    const ptr = db.rows.get(`${prefix}.${name}`);
    if (ptr && Array.isArray(ptr.parts)) for (const p of ptr.parts) if (!db.rows.has(p.id)) out.push(`${name}(第${ptr.gen}代):${p.key}#${p.kind}`);
  }
  return out;
}
const quiet = async (fn) => {
  const e = console.error, w = console.warn;
  console.error = () => {}; console.warn = () => {};
  try { return await fn(); } finally { console.error = e; console.warn = w; }
};
// 够大的值：会被拆成好几块，来回切换时同样内容的块会被重复用到
const big = (tag, n = 3) => ({ tag, tunnels: Array.from({ length: n * 900 }, (_, i) => ({ from: `s${i}`, to: `s${i + 1}`, w: i % 7, note: 'x'.repeat(30) })) });
const headIntact = (db, prefix = 'mem') => {
  const head = db.rows.get(`${prefix}.head`);
  return head.parts.filter((p) => !db.rows.has(p.id)).map((p) => p.id);
};

test('并发多次存盘加清理：head 引用的块一块都不丢', async () => {
  assert.ok(JSON.stringify(big('a')).length > MAX_PART_BYTES, '测试值要大到拆成多块');
  const db = fakeDb();
  const store = new PartStore(db, 'c', 'mem');
  const values = [big('a'), big('b'), big('a', 2), big('c'), big('a')]; // 来回切，块会被重复用
  for (let round = 0; round < 40; round++) {
    const saves = [];
    for (let i = 0; i < 4; i++) saves.push(store.save(values[(round + i) % values.length]));
    saves.push(store.gc()); // 外面另外叫一次清理，也不能删掉正在用的块
    await Promise.all(saves);
    assert.deepEqual(headIntact(db), [], `第 ${round} 轮 head 引用的块丢了`);
    const prev = db.rows.get('mem.prev');
    if (prev) assert.deepEqual(prev.parts.filter((p) => !db.rows.has(p.id)), [], `第 ${round} 轮 prev 引用的块丢了`);
  }
  await store.idle();
  const loaded = await new PartStore(db, 'c', 'mem').load();
  assert.equal(loaded.used, 'head');
  assert.ok(!loaded.degraded);
});

test('清理只在存完以后跑，而且最近写过的块不删', async () => {
  let t = Date.now();
  const db = fakeDb({ jitter: 1, clock: () => t });
  const store = new PartStore(db, 'c', 'mem');
  store.now = () => t;
  await store.save(big('a'));
  await store.save(big('b'));
  await store.save(big('c'));
  await store.idle();
  const firstParts = new Set(db.rows.get('mem.h.1').parts.map((p) => p.id));
  // 最近几代的目录都留着，它们引用的块也还在
  for (const id of firstParts) assert.ok(db.rows.has(id));
  // 时间往后拨，滚出保留范围的那一代的块才会被清掉
  for (let i = 0; i < 8; i++) await store.save({ tag: `small-${i}` });
  t += 60 * 60e3;
  await store.save({ tag: 'last' });
  await store.idle();
  assert.ok([...firstParts].some((id) => !db.rows.has(id)), '滚出保留范围的旧块最终会被清掉');
  assert.deepEqual(headIntact(db), []);
});

test('关机前等清理跑完', async () => {
  const db = fakeDb({ jitter: 5 });
  const store = new PartStore(db, 'c', 'mem');
  let gcDone = false;
  const gc = store.gc.bind(store);
  store.gc = async () => { const r = await gc(); gcDone = true; return r; };
  store.save(big('a'));
  await store.idle();
  assert.equal(gcDone, true);
  assert.equal(store.saving, null);
});

test('head、prev 都缺块：退回到更早的完整版本，并标出来', async () => {
  const db = fakeDb({ jitter: 1 });
  const store = new PartStore(db, 'c', 'mem');
  await store.save(big('old'));
  await store.save(big('mid'));
  await store.save(big('new'));
  await store.idle();
  // 模拟事故：head 和 prev 都引用了一块已经没了的块
  const broken = db.rows.get('mem.head').parts.find((p) => !db.rows.get('mem.h.1').parts.some((q) => q.id === p.id));
  db.rows.delete(broken.id);
  const prevPointer = structuredClone(db.rows.get('mem.head'));
  prevPointer.gen -= 1;
  db.rows.set('mem.prev', prevPointer);
  db.rows.set(`mem.h.${prevPointer.gen % 6}`, prevPointer);
  const errors = [];
  const orig = console.error;
  console.error = (m) => errors.push(String(m));
  try {
    const fresh = new PartStore(db, 'c', 'mem');
    const loaded = await fresh.load();
    assert.equal(loaded.used, 'older');
    assert.equal(loaded.degraded, true);
    assert.equal(loaded.value.tag, 'old');
    assert.equal(fresh.gcOff, true, '出过事的这次运行不清理任何块');
    assert.ok(errors.some((m) => m.includes('退回到')));
    // 接着存不会把代数往回退
    const r = await fresh.save(big('after'));
    assert.ok(r.gen > prevPointer.gen + 1);
  } finally { console.error = orig; }
});

test('所有版本都缺块：主体还在就把剩下的读出来并记一笔，不一直崩溃', async () => {
  const db = fakeDb({ jitter: 1 });
  const store = new PartStore(db, 'c', 'mem');
  await store.save({ name: '它', ...big('only') });
  await store.idle();
  const head = db.rows.get('mem.head');
  const lostPart = head.parts.find((p) => p.kind !== 'core');
  db.rows.delete(lostPart.id);
  await quiet(async () => {
    const loaded = await new PartStore(db, 'c', 'mem').load();
    assert.equal(loaded.used, 'salvaged');
    assert.equal(loaded.value.name, '它');
    assert.ok(loaded.lost.length === 1);
    assert.ok([...db.rows.keys()].some((id) => id.startsWith('mem.incident.')));
    // 主体（core）都没了：不救，报错
    db.rows.delete(head.parts.find((p) => p.kind === 'core').id);
    await assert.rejects(new PartStore(db, 'c', 'mem').load(), /拒绝静默重置/);
  });
});

// ---- v2.3.27：线上 2026-12-01 gm_u12_state 第 5531 代（当时的 head）丢了 $#core ----

/** 一组会互相复用块的值：来回切，同一块会先没人引用、过一会又被新的 head 用上 */
const pool = [big('a'), big('b'), big('a', 2), { tag: 'small', n: 1 }, big('c'), big('a')];

for (const mode of [
  { name: '库有版本号', revisions: true },
  // 没有版本号的库做不了带条件的删除：清理和别的进程的重写之间还有一个很窄的空子，head 可能短暂缺块，
  // 写 head 后的核对会当场补上。这两种只要求存完以后都是完整的（库有版本号时要求任何时刻都完整）
  { name: '老库，没有版本号', revisions: false, settledOnly: true },
  { name: '本机版，毫秒时间戳', revisions: false, numeric: true, settledOnly: true },
]) {
  test(`压力：两个进程同时写同一份存档，不到一次存盘的间隔连续存盘，清理并发，${mode.settledOnly ? '存完以后' : '任何时刻'} head/prev/h.* 引用的块都在（${mode.name}）`, async () => {
    const violations = [];
    let db = null;
    db = fakeDb({ jitter: 3, revisions: mode.revisions, numeric: mode.numeric, onOp: () => { const m = missingRefs(db); if (m.length) violations.push(m.join(',')); } });
    // 保留期压到 150ms、清理不限频：清理真的会删东西，压力才有意义（线上保留期 10 分钟，远长于一次存盘）
    const mk = () => Object.assign(new PartStore(db, 'c', 'mem'), { retain: 150, gcEvery: 0 });
    const a = mk();
    const b = mk();
    let removed = 0;
    for (const s of [a, b]) { const gc = s.gc.bind(s); s.gc = async () => { const r = await gc(); removed += r.removed || 0; return r; }; }
    const until = Date.now() + 2500;
    let i = 0;
    const writer = async (store, offset) => {
      while (Date.now() < until) {
        store.save(pool[(i++ + offset) % pool.length]).catch(() => {});
        if (Math.random() < 0.3) store.gc().catch(() => {}); // 外面另外叫的清理
        await new Promise((r) => setTimeout(r, 5 + Math.random() * 25));
      }
      await store.idle();
    };
    await quiet(() => Promise.all([writer(a, 0), writer(b, 3)]));
    if (!mode.settledOnly) assert.deepEqual(violations.slice(0, 5), [], '有目录引用了已经被删的块');
    assert.deepEqual(missingRefs(db), [], '存完以后有目录引用了不在的块');
    assert.ok(removed > 0, '清理要真的删过东西，测试才算数');
    const loaded = await new PartStore(db, 'c', 'mem').load();
    assert.equal(loaded.used, 'head');
    assert.ok(!loaded.degraded);
  });
}

test('PUT 失败（抛错、没确认、确认的不是这一篇）：整次存盘失败，head 不动；之后能接着存', async () => {
  const db = fakeDb({ jitter: 1 });
  const store = new PartStore(db, 'c', 'mem');
  await store.save(big('a'));
  const before = structuredClone(db.rows.get('mem.head'));
  const put = db.put;
  for (const how of ['throw', 'silent', 'wrong-id']) {
    let n = 0;
    db.put = async (c, id, data) => {
      if (id.startsWith('p.') && ++n === 1) {
        if (how === 'throw') throw Object.assign(new Error('TIMEOUT'), { code: 'TIMEOUT' });
        if (how === 'silent') return null;
        return { id: 'p.other', data };
      }
      return put(c, id, data);
    };
    await quiet(() => assert.rejects(store.save(big(`fail-${how}`))));
    assert.deepEqual(db.rows.get('mem.head'), before, `${how}：head 不能被改`);
    assert.deepEqual(missingRefs(db), []);
    store.pending = null; // 不让后台重试干扰下一种情况
    await store.idle();
  }
  db.put = put;
  await store.save(big('ok'));
  assert.equal((await new PartStore(db, 'c', 'mem').load()).value.tag, 'ok');
});

test('进程在存盘、清理的任意一步被杀：重新加载读到的一定是完整的一代', async () => {
  for (let killAt = 1; killAt <= 45; killAt++) {
    const db = fakeDb({ jitter: 1 });
    const first = Object.assign(new PartStore(db, 'c', 'mem'), { retain: 0, gcEvery: 0 });
    await first.save(big('a'));
    await first.save(big('b'));
    // 从这里开始数操作，第 killAt 个操作起进程就没了（之后的操作永远不返回，也不落地）
    let ops = 0;
    const victim = {};
    for (const k of ['get', 'put', 'del', 'list']) victim[k] = (...args) => (++ops >= killAt ? new Promise(() => {}) : db[k](...args));
    const store = Object.assign(new PartStore(victim, 'c', 'mem'), { retain: 0, gcEvery: 0 });
    store.save(big('c'));
    store.save({ tag: 'small' });
    await new Promise((r) => setTimeout(r, 40));
    const loaded = await new PartStore(db, 'c', 'mem').load();
    assert.ok(!loaded.degraded, `第 ${killAt} 步被杀后读出来是坏的：${loaded.failures}`);
    assert.ok(['b', 'c', 'small'].includes(loaded.value.tag), `第 ${killAt} 步：${loaded.value.tag}`);
    assert.deepEqual(missingRefs(db), [], `第 ${killAt} 步被杀后有目录引用了不在的块`);
  }
});

test('清理：head 不在、或者有目录读出来是坏的，就一块都不删', async () => {
  let t = Date.now();
  const db = fakeDb({ jitter: 1, clock: () => t });
  const store = Object.assign(new PartStore(db, 'c', 'mem'), { retain: 10, gcEvery: Infinity });
  store.now = () => t;
  await store.save(big('a'));
  await store.save({ tag: 'small' });
  t += 1000;
  await store.save({ tag: 'small2' });
  const parts = () => [...db.rows.keys()].filter((id) => id.startsWith('p.')).length;
  const n = parts();
  const head = db.rows.get('mem.head');
  store.touched.clear();
  db.rows.set('mem.h.3', { schema: 1, parts: 'oops' });
  assert.deepEqual(await store.gc(), { removed: 0, skipped: 'refs' });
  db.rows.delete('mem.h.3');
  db.rows.delete('mem.head');
  assert.deepEqual(await store.gc(), { removed: 0, skipped: 'refs' });
  assert.equal(parts(), n);
  db.rows.set('mem.head', head);
});

test('清理：列出来以后块被别人重写过（版本号变了），带版本号的删除被库拒绝，块留着', async () => {
  let t = Date.now();
  const db = fakeDb({ jitter: 1, clock: () => t });
  const store = Object.assign(new PartStore(db, 'c', 'mem'), { retain: 10, gcEvery: Infinity });
  store.now = () => t;
  await store.save(big('old'));
  for (let i = 0; i < 7; i++) { t += 100; await store.save({ tag: `s${i}` }); } // big('old') 滚出了全部目录
  t += 1000;
  store.touched.clear();
  const pointers = JSON.stringify([...db.rows.entries()].filter(([k]) => k.startsWith('mem.')));
  const orphans = [...db.rows.keys()].filter((id) => id.startsWith('p.') && !pointers.includes(id));
  assert.ok(orphans.length > 1);
  // 清理列完块、删之前，另一个进程把其中一块重写了（又要用它）
  const del = db.del;
  let rewrote = false;
  db.del = async (c, id, opts) => {
    if (!rewrote) { rewrote = true; await db.put(c, orphans[0], db.rows.get(orphans[0])); }
    return del(c, id, opts);
  };
  const r = await store.gc();
  assert.ok(db.rows.has(orphans[0]), '被重写过的块不能删');
  assert.equal(r.removed, orphans.length - 1);
});

test('存盘用到只剩旧目录引用的块时会重写它（刷新时间和版本号）', async () => {
  let t = Date.now();
  const db = fakeDb({ jitter: 1, clock: () => t });
  const store = Object.assign(new PartStore(db, 'c', 'mem'), { retain: 10, gcEvery: Infinity });
  store.now = () => t;
  await store.save(big('x'));
  await store.save({ tag: 'small' }); // big('x') 的块只剩 prev 和 h.* 引用
  t += 1000;
  const xParts = db.rows.get('mem.prev').parts.map((p) => p.id);
  const before = xParts.map((id) => db.meta.get(id).rev);
  await store.save(big('x'));
  const after = xParts.map((id) => db.meta.get(id).rev);
  assert.ok(after.every((r, i) => r > before[i]), '复用的旧块要重写');
  // 还在当前 head 里的块不用重写
  const again = xParts.map((id) => db.meta.get(id).rev);
  await store.save({ ...big('x'), extra: 1 });
  assert.ok(xParts.some((id, i) => db.rows.has(id) && db.meta.get(id).rev === again[i]));
});

test('收尾那一刻来的存盘不会丢：不用再叫 save 也会落盘', async () => {
  const db = fakeDb({ jitter: 1 });
  const store = new PartStore(db, 'c', 'mem');
  const drain = store._drain.bind(store);
  let once = false;
  // 这一轮已经结束、saving 还没清掉之前塞进一份新的
  store._drain = async () => { const r = await drain(); if (!once) { once = true; store.pending = { tag: 'late' }; } return r; };
  await store.save({ tag: 'first' });
  await new Promise((r) => setTimeout(r, 50));
  await store.idle();
  assert.equal(db.rows.get('mem.head').gen, 2);
  assert.equal((await new PartStore(db, 'c', 'mem').load()).value.tag, 'late');
});

test('v2.3.25 存下的数据照常读、接着存', async () => {
  const db = fakeDb({ jitter: 1 });
  const value = { name: '它', ...big('legacy') };
  const parts = encodeParts(value).map((data) => ({ id: `p.${hash(data)}`, data }));
  const old = Date.now() - 3600e3;
  for (const p of parts) { db.rows.set(p.id, p.data); db.meta.set(p.id, { at: old, rev: 1 }); }
  const pointer = { schema: 1, gen: 5531, parts: parts.map((p) => ({ id: p.id, key: p.data.key, kind: p.data.kind })), savedAt: '2026-12-01T00:00:00.000Z' };
  db.rows.set('mem.head', pointer); db.meta.set('mem.head', { at: old, rev: 2 });
  const store = new PartStore(db, 'c', 'mem');
  const loaded = await store.load();
  assert.equal(loaded.value.name, '它');
  assert.equal(loaded.gen, 5531);
  await store.save({ ...loaded.value, name: '它2' });
  await store.idle();
  assert.equal(db.rows.get('mem.head').gen, 5532);
  assert.deepEqual(missingRefs(db), []);
});

test('同一集合两个 PartStore（chat 与 thread.t2）越过保留期互相 GC：两边的块都必须还在', async () => {
  let t = Date.now();
  const db = fakeDb({ jitter: 1, clock: () => t });
  const mainStore = Object.assign(new PartStore(db, 'gm_u1_chat', 'chat'), { retain: 1000, gcEvery: Infinity });
  const branchStore = Object.assign(new PartStore(db, 'gm_u1_chat', 'thread.t2'), { retain: 1000, gcEvery: Infinity });
  mainStore.now = () => t;
  branchStore.now = () => t;

  await mainStore.save([{ role: 'user', content: '主会话消息 A', at: t }]);
  t += 500;
  await branchStore.save([{ role: 'user', content: '支线会话消息 B', at: t }]);

  // 推进时间越过保留期（> 10 分钟），并在主会话写新版本触发 GC
  t += 20 * 60e3;
  await mainStore.save([{ role: 'user', content: '主会话消息 A2', at: t }]);
  mainStore.touched.clear();
  await mainStore.gc();

  // 支线会话的块必须完好无损
  const b1 = await new PartStore(db, 'gm_u1_chat', 'thread.t2').load();
  assert.ok(b1.found && !b1.degraded);
  assert.equal(b1.value[0].content, '支线会话消息 B');

  // 再次越过保留期，在支线会话写新版本并触发 GC
  t += 20 * 60e3;
  await branchStore.save([{ role: 'user', content: '支线会话消息 B2', at: t }]);
  branchStore.touched.clear();
  await branchStore.gc();

  // 主会话的块也必须完好无损，两边都能完整读出
  const m1 = await new PartStore(db, 'gm_u1_chat', 'chat').load();
  const b2 = await new PartStore(db, 'gm_u1_chat', 'thread.t2').load();
  assert.ok(m1.found && !m1.degraded && m1.value[0].content === '主会话消息 A2');
  assert.ok(b2.found && !b2.degraded && b2.value[0].content === '支线会话消息 B2');
  assert.deepEqual(missingRefs(db), []);
});
