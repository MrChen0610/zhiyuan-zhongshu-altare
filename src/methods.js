// 它自己总结的做法：做成（或做砸）一类事之后，把办法写下来——什么时候用、怎么做。
// 下次遇到类似的事，它在“此刻的你”里看到有哪些做法，需要时读全文照着做；做着发现不对就改，没用了就扔。
// 这里只给它这个本事，写什么、改不改、用不用都由它自己决定，没有任何自动生成或打分。
// 和“练熟了的事”（肌肉记忆）不同：做法是它能说清楚、能翻出来看的东西。
'use strict';

const MAX_ITEMS = 40;
const MAX_STEPS = 3000;

let items = []; // { name, when, steps, at, revised, versions, reads }
let persist = () => {};

const clean = (v, n) => String(v || '').replace(/\r\n?/g, '\n').trim().slice(0, n);
const find = (name) => items.find((m) => m.name === clean(name, 40));

function setup({ list = [], save = () => {} } = {}) {
  items = Array.isArray(list) ? list.filter((m) => m && m.name && m.steps).slice(0, MAX_ITEMS) : [];
  persist = save;
}

/** 写一条新做法，或者改已有的（同名就是改）。 */
function write({ name, when, steps }, now = Date.now()) {
  const n = clean(name, 40);
  const w = clean(when, 200);
  const s = clean(steps, MAX_STEPS);
  if (!n) throw new Error('做法要有个名字');
  if (!w) throw new Error('要写清什么时候用这个做法');
  if (!s) throw new Error('要写下具体怎么做');
  const old = find(n);
  if (old) {
    Object.assign(old, { when: w, steps: s, revised: now, versions: (old.versions || 1) + 1 });
    persist(items);
    return { revised: true, name: n, version: old.versions };
  }
  if (items.length >= MAX_ITEMS) throw new Error(`做法已经有 ${MAX_ITEMS} 条了，先扔掉用不上的再写`);
  items.push({ name: n, when: w, steps: s, at: now, revised: now, versions: 1, reads: 0 });
  persist(items);
  return { created: true, name: n };
}

function read(name) {
  const m = find(name);
  if (!m) throw new Error(`没有叫「${clean(name, 40)}」的做法`);
  m.reads = (m.reads || 0) + 1;
  m.lastRead = Date.now();
  persist(items);
  return { name: m.name, when: m.when, steps: m.steps, ...(m.versions > 1 ? { note: `改过 ${m.versions - 1} 次` } : {}) };
}

function drop(name) {
  const m = find(name);
  if (!m) throw new Error(`没有叫「${clean(name, 40)}」的做法`);
  items.splice(items.indexOf(m), 1);
  persist(items);
  return { dropped: m.name };
}

/** “此刻的你”里的一段：只列名字和什么时候用，全文要读才看得到。 */
function prompt() {
  if (!items.length) return '（还没有。做成或做砸一类事以后，觉得值得记下办法，就用 method 写一条）';
  return items.map((m) => `- 「${m.name}」：${m.when}`).join('\n');
}

const list = () => items.map(({ name, when, steps, at, revised, versions, reads }) => ({ name, when, steps, at, revised, versions: versions || 1, reads: reads || 0 }));

module.exports = { setup, write, read, drop, prompt, list, MAX_ITEMS };
