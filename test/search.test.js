'use strict';
// 搜索增强：几家一起搜合并、过滤不沾边的结果、网页正文、接着往下读、深入查
const test = require('node:test');
const assert = require('node:assert/strict');
const web = require('../src/web');

const lookup = async () => [{ address: '93.184.216.34', family: 4 }];
const html = (body) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'text/html; charset=utf-8' }), body: [Buffer.from(body)] });
// 假的网络：按网址里的关键字回不同的页面
function fakeNet(routes) {
  const hits = [];
  const fetchImpl = async (url) => {
    hits.push(url);
    for (const [k, body] of Object.entries(routes)) if (url.includes(k)) return typeof body === 'function' ? body(url) : html(body);
    return { ok: false, status: 404, headers: new Headers(), body: [] };
  };
  return { fetchImpl, lookup, hits };
}

test('terms：英文按词，中文按相邻两个字；site: 不算', () => {
  assert.deepEqual(web.terms('兰州牛肉面 history site:zhihu.com'), ['兰州', '州牛', '牛肉', '肉面', 'history']);
  assert.equal(web.relevance(web.terms('牛肉面 历史'), '兰州牛肉面的历史'), 1);
  assert.equal(web.relevance(web.terms('牛肉面 历史'), '今天天气不错'), 0);
});

test('genericResults：拆开跳转包装，跳过搜索引擎自己的链接，去重，链接后面的字当摘要', () => {
  const page = `
    <a href="/s?q=相关搜索词很长很长">相关搜索：兰州牛肉面做法</a>
    <a href="https://m.so.com/jump?u=https%3A%2F%2Fa.example%2Fnoodle&m=1">兰州牛肉面的历史起源</a><p>始于清朝嘉庆年间</p>
    <a href="https://a.example/noodle">兰州牛肉面的历史起源（重复）</a>
    <a href="https://b.example/x">短</a>
    <a href="https://c.example/y">一碗面的百年故事讲给你听</a><span>马保子 1915 年</span>`;
  const r = web.genericResults(page, 'https://m.so.com/', /(^|\.)so\.com$/);
  assert.deepEqual(r.map((x) => x.url), ['https://a.example/noodle', 'https://c.example/y']);
  assert.match(r[0].snippet, /嘉庆/);
});

test('search：几家一起搜合并排序；一家给的大半不沾边就整家不要；都搜到的排前面', async () => {
  const bing = `<li class="b_algo"><h2><a href="https://junk.example/1">ChatGPT 下载</a></h2><p>会员</p></li>
    <li class="b_algo"><h2><a href="https://junk.example/2">八字算命</a></h2><p>阴阳</p></li>`;
  const ddg = `<div class="result__body"><a class="result__a" href="https://shared.example/a">兰州牛肉面历史</a><a class="result__snippet">马保子</a></div>
    <div class="result__body"><a class="result__a" href="https://only-ddg.example/b">牛肉面的做法和历史</a><a class="result__snippet">汤</a></div>`;
  const quark = `<a href="https://only-quark.example/c">兰州牛肉面 百科</a><p>甘肃</p><a href="https://www.shared.example/a/">兰州牛肉面的历史</a><p>清朝</p>`;
  const net = fakeNet({ 'bing.com': bing, 'duckduckgo.com': ddg, 'quark.sm.cn': quark, 'm.so.com': '<p>没有结果</p>' });
  const r = await web.search('兰州牛肉面 历史', net);
  assert.deepEqual(r.engines.sort(), ['DuckDuckGo', '夸克']);
  assert.ok(r.skipped.some((s) => /必应.*不沾边/.test(s)));
  assert.equal(r.results[0].url, 'https://shared.example/a', '两家都搜到的排第一');
  assert.deepEqual(r.results[0].from.sort(), ['DuckDuckGo', '夸克']);
  assert.ok(!r.results.some((x) => x.url.includes('junk')));
});

test('search：按时间筛时只用支持的那几家，网址里带上筛选；site 只留那个网站的', async () => {
  const ddg = `<div class="result__body"><a class="result__a" href="https://news.example/a">人工智能新闻一周</a><a class="result__snippet">AI</a></div>
    <div class="result__body"><a class="result__a" href="https://other.example/b">人工智能新闻另一家</a><a class="result__snippet">AI</a></div>`;
  const net = fakeNet({ 'duckduckgo.com': ddg, 'bing.com': '<p></p>' });
  const r = await web.search('人工智能 新闻', { ...net, time: 'week', site: 'news.example' });
  assert.ok(net.hits.every((u) => !u.includes('quark') && !u.includes('so.com')), '夸克、360 不能按时间筛，不用');
  assert.ok(net.hits.some((u) => u.includes('df=w')));
  assert.ok(net.hits.some((u) => decodeURIComponent(u).includes('site:news.example')));
  assert.deepEqual(r.results.map((x) => x.url), ['https://news.example/a']);
});

test('mainText：有 article 就只看它；没有就去掉链接一大堆的块和侧栏', () => {
  const withArticle = `<nav>首页 新闻 体育</nav><article>${'<p>正文第一段，讲牛肉面的历史。</p>'.repeat(30)}</article><div class="sidebar">热门推荐</div>`;
  const t = web.mainText(withArticle);
  assert.match(t, /牛肉面的历史/);
  assert.doesNotMatch(t, /首页|热门推荐/);
  const noArticle = `<div class="menu"><a href="/1">链接一</a><a href="/2">链接二</a></div>
    <div><a href="/a">推荐文章甲</a> <a href="/b">推荐文章乙</a> <a href="/c">推荐文章丙</a></div>
    ${Array.from({ length: 12 }, (_, i) => `<p>这是第 ${i} 段真正的正文内容，写得比较长，讲的是事情的来龙去脉和细节。</p>`).join('')}
    <div class="comment-list"><p>网友评论：好吃</p></div>`;
  const u = web.mainText(noArticle);
  assert.match(u, /来龙去脉/);
  assert.doesNotMatch(u, /推荐文章|网友评论|链接一/);
});

test('readPage：正文太长分段给，带 next_from 接着读；第二次不再下载', async () => {
  const long = `<html><head><title>长文</title><meta property="article:published_time" content="2026-11-01T08:00:00Z"></head><body><article>${Array.from({ length: 900 }, (_, i) => `<p>第${i}段，内容内容内容内容内容。</p>`).join('')}</article></body></html>`;
  const net = fakeNet({ 'long.example': long });
  const first = await web.readPage('https://long.example/a', net);
  assert.equal(first.title, '长文');
  assert.equal(first.published, '2026-11-01T08:00:00Z');
  assert.ok(first.truncated && first.next_from > 0);
  const second = await web.readPage('https://long.example/a', { ...net, from: first.next_from });
  assert.equal(second.from, first.next_from);
  assert.ok(second.text.length > 0 && !second.text.startsWith(first.text.slice(0, 20)));
  assert.equal(net.hits.length, 1, '接着读用的是记着的那份');
});

test('passages：挑和问题沾边的段落，只沾一个常见词的不要', () => {
  const text = ['今天的新闻：比利时峰会、谷歌发布会、历史上的今天。', '兰州牛肉面始于 1915 年，马保子首创热锅子面，后来成了兰州的招牌。', '天气晴。'].join('\n');
  const p = web.passages(text, web.terms('兰州牛肉面 起源 历史'), { size: 60 });
  assert.equal(p.length, 1);
  assert.match(p[0], /马保子/);
});

test('deepSearch：读前几个网页挑段落、编号；打不开的跳过换下一个', async () => {
  const ddg = ['a', 'b', 'c'].map((k) => `<div class="result__body"><a class="result__a" href="https://${k}.example/p">兰州牛肉面历史 ${k}</a><a class="result__snippet">牛肉面</a></div>`).join('');
  const page = (k) => `<html><head><title>页面${k}</title></head><body><article>${'<p>兰州牛肉面的历史可以追溯到清朝，马保子在 1915 年首创。</p>'.repeat(20)}</article></body></html>`;
  const net = fakeNet({
    'duckduckgo.com': ddg,
    'bing.com': '<p></p>',
    'a.example': () => ({ ok: false, status: 500, headers: new Headers(), body: [] }),
    'b.example': page('B'),
    'c.example': page('C'),
  });
  const r = await web.deepSearch('兰州牛肉面 历史', { ...net, pages: 2, engines: ['DuckDuckGo', '必应'] });
  assert.deepEqual(r.sources.map((s) => [s.n, s.title]), [[1, '页面B'], [2, '页面C']]);
  assert.ok(r.sources[0].passages.length >= 1);
  assert.ok(r.unreadable.some((u) => u.url.includes('a.example')));
});

test('Tavily：填了 Key 才用；按意思搜的结果不按字面丢；时间和网站交给 Tavily 筛；Key 不对说清楚', async () => {
  const calls = [];
  const ddg = `<div class="result__body"><a class="result__a" href="https://shared.example/a">兰州牛肉面历史</a><a class="result__snippet">马保子</a></div>`;
  const net = fakeNet({ 'duckduckgo.com': ddg, 'bing.com': '<p></p>' });
  const fetchImpl = async (url, init) => {
    if (String(url).startsWith('https://api.tavily.com/')) {
      calls.push({ auth: init.headers.authorization, body: JSON.parse(init.body) });
      if (init.headers.authorization === 'Bearer bad') return { ok: false, status: 401, json: async () => ({ detail: { error: 'Unauthorized' } }) };
      return { ok: true, status: 200, json: async () => ({ results: [
        { url: 'https://shared.example/a', title: 'Lanzhou beef noodles', content: 'history of the dish', published_date: '2026-11-01' },
        { url: 'https://en.example/b', title: 'Beef noodle soup', content: 'Ma Baozi 1915' },
      ] }) };
    }
    return net.fetchImpl(url, init);
  };
  web.setSearchKeys({});
  const without = await web.search('兰州牛肉面 历史', { ...net, fetchImpl, engines: ['DuckDuckGo', 'Tavily'] });
  assert.deepEqual(without.engines, ['DuckDuckGo'], '没填 Key 不用 Tavily');
  assert.equal(calls.length, 0);
  web.setSearchKeys({ tavily: 'tvly-good' });
  const r = await web.search('兰州牛肉面 历史', { ...net, fetchImpl, engines: ['DuckDuckGo', 'Tavily'], time: 'week' });
  assert.deepEqual(r.engines.sort(), ['DuckDuckGo', 'Tavily']);
  assert.deepEqual(r.results[0].from.sort(), ['DuckDuckGo', 'Tavily'], '两家都搜到的排第一');
  assert.equal(r.results[0].published, '2026-11-01');
  assert.ok(r.results.some((x) => x.url === 'https://en.example/b'), '英文结果字面不沾边也留着');
  assert.equal(calls[0].auth, 'Bearer tvly-good');
  assert.equal(calls[0].body.time_range, 'week');
  await web.search('x 新闻', { ...net, fetchImpl, engines: ['Tavily'], site: 'news.example' }).catch(() => {});
  assert.deepEqual(calls.at(-1).body.include_domains, ['news.example']);
  await assert.rejects(web.tavilySearch('x', { key: 'bad', fetchImpl }), /API Key 不对/);
  web.setSearchKeys({});
});
