// 上网：搜索、读网页、取图片。不能访问本机和内网。要在网页上滚动、点按钮、打字，见 browser.js。
'use strict';

const dns = require('dns').promises;
const net = require('net');
const { blockedAddress } = require('./ip-guard');

const TIMEOUT_MS = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_HOPS = 5;
const MAX_TEXT = 8000;
const MAX_RESULTS = 8;
const MAX_LINKS = 15;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_PAGE_IMAGES = 10;
const MAX_IMAGE_RESULTS = 8;
const SMALL_IMAGE = 64; // 标明了尺寸且不超过这么大的，多半是图标
const NOT_CONTENT = /\.svg(\?|$)|sprite|spacer|blank|pixel|favicon|logo|avatar|icon/i;
const HEADERS = { 'user-agent': 'GrowingMemory/1.0', accept: 'text/html,text/plain,application/json;q=0.9,*/*;q=0.5', 'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8' };
const TEXT_TYPES = /text\/|json|xml/;

// 本机、内网、保留地址（判断在 ip-guard.js）：IPv6 里藏着的 IPv4（::ffff:7f00:1 这种 URL 会规范成的写法、
// NAT64、6to4、老的兼容写法）都认得出来；原来只认点分写法，[::ffff:127.0.0.1] 会被当成公网地址放过去
function isPrivateAddress(address) {
  const ip = String(address || '').toLowerCase();
  return blockedAddress(ip) || net.isIP(ip.replace(/^\[|\]$/g, '').split('%')[0]) === 0; // 不是 IP 的一律当不能去
}

/** 每一跳都检查，防止跳转到本机服务（那里存着 API Key）或内网设备。 */
async function assertPublic(href, lookup) {
  const url = new URL(href);
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('只能打开 http 或 https 网址');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addresses = net.isIP(host) ? [host] : (await lookup(host, { all: true })).map((a) => a.address);
  if (!addresses.length || addresses.some(isPrivateAddress)) throw new Error('不能访问本机或内网地址');
}

async function get(href, { signal, fetchImpl = fetch, lookup = dns.lookup, headers = HEADERS, timeoutMs = TIMEOUT_MS } = {}) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const merged = signal ? AbortSignal.any([signal, timeout]) : timeout;
  let current = href;
  for (let hop = 0; hop <= MAX_HOPS; hop++) {
    await assertPublic(current, lookup);
    const res = await fetchImpl(current, { redirect: 'manual', signal: merged, headers });
    const location = res.headers.get('location');
    if (res.status >= 300 && res.status < 400 && location) {
      current = new URL(location, current).href;
      continue;
    }
    if (!res.ok) throw new Error(`网站返回 ${res.status}`);
    return { res, url: current };
  }
  throw new Error('跳转次数太多');
}

async function readBody(res, limit = MAX_BYTES) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body) {
    chunks.push(chunk);
    size += chunk.length;
    if (size >= limit) break;
  }
  return Buffer.concat(chunks);
}

function decode(buffer, contentType) {
  const head = buffer.subarray(0, 2048).toString('latin1');
  const name = (/charset=["']?([\w-]+)/i.exec(contentType || '') || /charset=["']?([\w-]+)/i.exec(head) || [])[1] || 'utf-8';
  try {
    return new TextDecoder(name).decode(buffer);
  } catch {
    return new TextDecoder().decode(buffer);
  }
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ensp: ' ', emsp: ' ', mdash: '—', ndash: '–', hellip: '…', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', middot: '·' };
function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, code) => {
    if (code[0] !== '#') return ENTITIES[code.toLowerCase()] ?? whole;
    const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
    return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
  });
}

const stripTags = (html) => decodeEntities(html.replace(/<[^>]*>/g, '')).replace(/\s+/g, ' ').trim();

function htmlToText(html) {
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head|nav|footer|iframe|form)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<\/?(p|div|br|li|tr|h[1-6]|section|article|blockquote|pre|ul|ol|table)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return decodeEntities(body).replace(/[ \t\f\r ]+/g, ' ').replace(/ ?\n ?/g, '\n').replace(/\n{2,}/g, '\n').trim();
}

function extractLinks(html, base) {
  const links = new Map();
  for (const m of html.matchAll(/<a\b[^>]*href=["']([^"'#]+)[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (links.size >= MAX_LINKS) break;
    const title = stripTags(m[2]);
    if (!title) continue;
    try {
      const url = new URL(decodeEntities(m[1]), base);
      if (['http:', 'https:'].includes(url.protocol) && !links.has(url.href)) links.set(url.href, title.slice(0, 60));
    } catch { /* 坏链接跳过 */ }
  }
  return [...links].map(([url, title]) => ({ url, title }));
}

const attr = (tag, name) => (new RegExp(`\\b${name}=["']([^"']+)["']`, 'i').exec(tag) || [])[1];

/** 找出网页里值得看的图片：先是网页的封面图，再是正文里的图，跳过图标和占位图。 */
function extractImages(html, base) {
  const images = new Map();
  const add = (src, alt) => {
    if (!src || images.size >= MAX_PAGE_IMAGES) return;
    try {
      const url = new URL(decodeEntities(src), base);
      if (!['http:', 'https:'].includes(url.protocol) || NOT_CONTENT.test(url.href) || images.has(url.href)) return;
      images.set(url.href, stripTags(alt || '').slice(0, 60));
    } catch { /* 坏地址跳过 */ }
  };
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/(property|name)=["'](og:image|twitter:image)(:src)?["']/i.test(tag)) add(attr(tag, 'content'), '封面图');
  }
  for (const [tag] of html.matchAll(/<img\b[^>]*>/gi)) {
    const width = Number(attr(tag, 'width'));
    const height = Number(attr(tag, 'height'));
    if ((width && width <= SMALL_IMAGE) || (height && height <= SMALL_IMAGE)) continue;
    add(attr(tag, 'data-src') || attr(tag, 'data-original') || attr(tag, 'src'), attr(tag, 'alt'));
  }
  return [...images].map(([url, alt]) => ({ url, alt }));
}

/**
 * 网页正文：先找 <article> / <main>；没有就按段落挑——一段里大半是链接文字（导航、推荐、标签云）、
 * 或者 class/id 一看就是侧栏评论广告的，都不算正文。挑出来太少就退回整页文字。
 */
const BOILER = /\b(comment|sidebar|side-bar|footer|header|nav|menu|breadcrumb|share|social|related|recommend|advert|ads?|banner|cookie|popup|modal|subscribe|login|toolbar|pagination|copyright)\b/i;
function mainText(html) {
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|template|head|nav|footer|header|aside|iframe|form|button|select)\b[\s\S]*?<\/\1\s*>/gi, ' ');
  const whole = htmlToText(clean);
  // 有 <article>/<main> 且字够多，就只看它
  let best = '';
  for (const m of clean.matchAll(/<(article|main)\b[^>]*>([\s\S]*?)<\/\1\s*>/gi)) {
    const t = htmlToText(m[2]);
    if (t.length > best.length) best = t;
  }
  if (best.length >= 400 && best.length >= whole.length * 0.25) return best;
  // 按块挑：段落、标题、列表项、表格行、正文里的 div
  const blocks = [];
  for (const m of clean.matchAll(/<(p|h[1-6]|li|tr|pre|blockquote|div|section|td)\b([^>]*)>([\s\S]*?)(?=<\/?(?:p|h[1-6]|li|tr|pre|blockquote|div|section|td|ul|ol|table|article|main)\b)/gi)) {
    if (BOILER.test(m[2])) continue;
    const text = stripTags(m[3]);
    if (!text) continue;
    const linked = [...m[3].matchAll(/<a\b[^>]*>([\s\S]*?)<\/a>/gi)].reduce((n, a) => n + stripTags(a[1]).length, 0);
    if (linked / text.length > 0.5 && text.length < 300) continue;
    if (text.length < 8 && !/^h/i.test(m[1])) continue;
    blocks.push(text);
  }
  const picked = blocks.filter((t, i) => t !== blocks[i - 1]).join('\n');
  return picked.length >= Math.min(300, whole.length * 0.3) ? picked : whole;
}

// 读过的网页先记着一会儿：接着往下读（from）不用再下载一次
const pageCache = new Map(); // url → { at, page }
const PAGE_CACHE_MS = 10 * 60 * 1000;
function cached(url) {
  const hit = pageCache.get(url);
  if (hit && Date.now() - hit.at < PAGE_CACHE_MS) return hit.page;
  pageCache.delete(url);
  return null;
}
function remember(keys, page) {
  for (const k of keys) pageCache.set(k, { at: Date.now(), page });
  while (pageCache.size > 40) pageCache.delete(pageCache.keys().next().value);
}

// 直接读被拒时，用无头浏览器打开（agent 里接上；没装浏览器就没有）
let renderer = null;
const setRenderer = (fn) => { renderer = fn; };

// PDF 交给读文件那一套（在单独的进程里解析），server 启动时告诉这里 pdf.js 在哪
let pdfRoot = null;
const setPdfRoot = (dir) => { pdfRoot = dir; };
const MAX_PDF_BYTES = 15 * 1024 * 1024;

async function fetchPage(href, options = {}) {
  const { res, url } = await get(href, options);
  const type = (res.headers.get('content-type') || '').toLowerCase();
  if (/application\/pdf/.test(type) || (/octet-stream/.test(type) && /\.pdf(\?|$)/i.test(url))) {
    if (!pdfRoot) throw new Error('这里读不了 PDF');
    const buffer = await readBody(res, MAX_PDF_BYTES);
    if (buffer.length >= MAX_PDF_BYTES) throw new Error('PDF 太大（超过 15MB）');
    const { extractSandboxed } = require('./files');
    const name = decodeURIComponent(new URL(url).pathname.split('/').pop() || 'page.pdf').replace(/[^\w.一-鿿-]+/g, '_');
    const { text } = await extractSandboxed(buffer, /\.pdf$/i.test(name) ? name : `${name}.pdf`, { pdfRoot });
    return { url, title: name, text: String(text || '').trim(), links: [], images: [], kind: 'pdf' };
  }
  if (type && !TEXT_TYPES.test(type)) throw new Error(`不是文本网页（${type.split(';')[0]}）`);
  const raw = decode(await readBody(res), type);
  const isHtml = /html/.test(type) || /^\s*</.test(raw);
  const title = isHtml ? stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw) || [])[1] || '') : '';
  const published = isHtml ? publishedAt(raw) : '';
  return { url, title, ...(published ? { published } : {}), text: isHtml ? mainText(raw) : raw.trim(), links: isHtml ? extractLinks(raw, url) : [], images: isHtml ? extractImages(raw, url) : [] };
}

/** 网页上写的发布时间（有就带上，判断新旧用） */
function publishedAt(html) {
  for (const [tag] of html.matchAll(/<meta\b[^>]*>/gi)) {
    if (/(property|name|itemprop)=["'](article:published_time|og:published_time|pubdate|publishdate|datePublished|date)["']/i.test(tag)) {
      const v = attr(tag, 'content');
      if (v && /\d{4}/.test(v)) return v.slice(0, 25);
    }
  }
  const t = /<time\b[^>]*datetime=["']([^"']+)["']/i.exec(html);
  return t && /\d{4}/.test(t[1]) ? t[1].slice(0, 25) : '';
}

/**
 * 打开一个网页，取出正文（去掉导航、广告、评论）、链接和图片。也能读 PDF。
 * 正文一次给 MAX_TEXT 字；没读完会给 next_from，带上它接着往下读。
 */
async function readPage(href, options = {}) {
  const from = Math.max(0, Math.trunc(Number(options.from) || 0));
  // 从头读每次都重新下载；接着往下读才用记着的那份，前后对得上
  let page = from ? cached(href) : null;
  if (!page) {
    try {
      page = await fetchPage(href, options);
    } catch (err) {
      // 网站不让程序直接读（403 之类）：有无头浏览器就用它打开再读一次
      if (!renderer || !/网站返回 (401|403|412|429|451)/.test(err.message) || (options.signal && options.signal.aborted)) throw err;
      try {
        const r = await renderer(href);
        page = { url: r.url, title: stripTags((/<title[^>]*>([\s\S]*?)<\/title>/i.exec(r.html) || [])[1] || ''), text: mainText(r.html), links: extractLinks(r.html, r.url), images: extractImages(r.html, r.url), rendered: true };
      } catch { throw err; }
      if (page.text.length < 200) throw err;
    }
    remember([href, page.url], page);
  }
  const text = page.text.slice(from, from + MAX_TEXT);
  const end = from + text.length;
  return {
    url: page.url,
    title: page.title,
    ...(page.published ? { published: page.published } : {}),
    ...(page.kind ? { kind: page.kind } : {}),
    ...(from ? { from } : {}),
    text,
    total: page.text.length,
    truncated: end < page.text.length,
    ...(end < page.text.length ? { next_from: end } : {}),
    links: from ? [] : page.links,
    images: from ? [] : page.images,
  };
}

const IMAGE_TYPES = { 'image/jpeg': 'jpg', 'image/jpg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

/** 下载一张网上的图片，同样不能访问本机和内网。 */
async function fetchImage(href, options) {
  const { res, url } = await get(href, options);
  const type = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
  const ext = IMAGE_TYPES[type];
  if (!ext) throw new Error(`不是支持的图片（${type || '未知类型'}）`);
  const buffer = await readBody(res, MAX_IMAGE_BYTES);
  if (buffer.length >= MAX_IMAGE_BYTES) throw new Error('图片太大（超过 8MB）');
  return { url, ext, buffer };
}

/** 必应结果页的链接可能是跳转地址，真实网址在 u 参数里。 */
function unwrapBing(href) {
  try {
    const url = new URL(href);
    const u = url.searchParams.get('u');
    if (url.hostname.endsWith('bing.com') && u && u.startsWith('a1')) return Buffer.from(u.slice(2), 'base64url').toString();
  } catch { /* 原样返回 */ }
  return href;
}

function parseBing(html) {
  const out = [];
  for (const part of html.split(/<li[^>]*class="[^"]*\bb_algo\b[^"]*"/).slice(1)) {
    const link = /<h2[^>]*>\s*<a[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    if (!link) continue;
    const snippet = /<p\b[^>]*>([\s\S]*?)<\/p>/.exec(part);
    out.push({ url: unwrapBing(decodeEntities(link[1])), title: stripTags(link[2]), snippet: snippet ? stripTags(snippet[1]) : '' });
  }
  return out;
}

function parseDuckDuckGo(html) {
  const out = [];
  for (const part of html.split(/class="[^"]*\bresult__body\b/).slice(1)) {
    const link = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    if (!link) continue;
    const href = new URL(decodeEntities(link[1]), 'https://duckduckgo.com');
    const snippet = /class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/a>/.exec(part);
    out.push({ url: href.searchParams.get('uddg') || href.href, title: stripTags(link[2]), snippet: snippet ? stripTags(snippet[1]) : '' });
  }
  return out;
}

/**
 * 通用的结果页解析：不靠每家的页面结构，只找“指向别的网站、标题像样”的链接，
 * 跳转包装（?u= / ?url= / uddg=）拆开拿真地址，链接后面那段字当摘要。搜索引擎自己的页面（相关搜索、翻页）不要。
 */
function genericResults(html, base, own) {
  const out = [];
  const seen = new Set();
  const re = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && out.length < 20) {
    let url;
    try { url = new URL(decodeEntities(m[1]), base); } catch { continue; }
    for (const k of ['u', 'url', 'uddg', 'target']) {
      const inner = url.searchParams.get(k);
      if (inner && /^https?:\/\//i.test(inner)) { try { url = new URL(inner); } catch { /* 原样 */ } break; }
    }
    if (!['http:', 'https:'].includes(url.protocol) || own.test(url.hostname)) continue;
    const title = stripTags(m[2]);
    if (title.length < 6 || title.length > 120 || /^(https?:|www\.)/i.test(title)) continue;
    const key = url.href.replace(/#.*$/, '').replace(/\/$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    const after = html.slice(re.lastIndex, re.lastIndex + 1500).split(/<a\b[^>]*href=["']https?:/i)[0];
    out.push({ url: url.href, title, snippet: stripTags(after).slice(0, 160) });
  }
  return out;
}

// 搜索引擎认浏览器式的 UA：写明是知远中枢，不冒充具体的浏览器
const SEARCH_HEADERS = { ...HEADERS, 'user-agent': 'Mozilla/5.0 (compatible; GrowingMemory/1.0)' };
// time：最近一天 / 一周 / 一月 / 一年。哪家不支持按时间筛，有时间要求时就先不用它
const ENGINES = [
  {
    name: '必应',
    url: (q, time) => `https://cn.bing.com/search?q=${encodeURIComponent(q)}${time && time !== 'year' ? `&filters=${encodeURIComponent(`ex1:"ez${{ day: 1, week: 2, month: 3 }[time]}"`)}` : ''}`,
    parse: (html) => parseBing(html),
    time: ['day', 'week', 'month'],
  },
  {
    name: 'DuckDuckGo',
    url: (q, time) => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}${time ? `&df=${time[0]}` : ''}`,
    parse: (html) => parseDuckDuckGo(html),
    time: ['day', 'week', 'month', 'year'],
  },
  {
    name: '夸克',
    url: (q) => `https://quark.sm.cn/s?q=${encodeURIComponent(q)}`,
    parse: (html) => genericResults(html, 'https://quark.sm.cn/', /(^|\.)(sm\.cn|quark\.cn|sm-tc\.cn|uc\.cn)$/i),
    time: [],
  },
  {
    name: '360',
    url: (q) => `https://m.so.com/s?q=${encodeURIComponent(q)}`,
    parse: (html) => genericResults(html, 'https://m.so.com/', /(^|\.)(m\.so\.com|www\.so\.com|so\.com\.cn|360\.cn|qhimg\.com|qhres\.com)$/i),
    time: [],
  },
  {
    // Tavily：给 AI 用的搜索 API，要在设置里填 Key 才用。按意思搜，结果不一定字面沾边，所以不按字面整家丢
    name: 'Tavily',
    api: true,
    trusted: true,
    ready: () => !!searchKeys.tavily,
    run: (query, { time, site, signal, fetchImpl, timeoutMs }) => tavilySearch(query, { key: searchKeys.tavily, time, site, signal, fetchImpl, timeoutMs }),
    time: ['day', 'week', 'month', 'year'],
  },
];

// 搜索 API 的 Key（server 从设置里接上）
const searchKeys = { tavily: '' };
const setSearchKeys = (keys = {}) => { searchKeys.tavily = String(keys.tavily || '').trim(); };

/** 调 Tavily 搜一次。返回 [{url, title, snippet, published?}] */
async function tavilySearch(query, { key, time, site, max = 10, signal, fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  if (!key) throw new Error('没有填 Tavily 的 API Key');
  const timer = AbortSignal.timeout(timeoutMs);
  const res = await fetchImpl('https://api.tavily.com/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ query: String(query).slice(0, 400), search_depth: 'basic', max_results: max, ...(time ? { time_range: time } : {}), ...(site ? { include_domains: [site] } : {}) }),
    signal: signal ? AbortSignal.any([signal, timer]) : timer,
  });
  let body = {};
  try { body = await res.json(); } catch { /* 下面按状态码说 */ }
  if (!res.ok) {
    const why = { 401: 'API Key 不对', 403: 'API Key 没有权限', 429: '用量超了或请求太快', 432: '这个月的额度用完了', 433: '超出了套餐限制' }[res.status];
    throw new Error(`Tavily ${why || `出错（${res.status}）`}${body && body.detail && body.detail.error ? `：${String(body.detail.error).slice(0, 80)}` : ''}`);
  }
  return (Array.isArray(body.results) ? body.results : []).filter((r) => r && r.url).map((r) => ({
    url: String(r.url), title: String(r.title || r.url).slice(0, 200), snippet: String(r.content || '').replace(/\s+/g, ' ').trim().slice(0, 300),
    ...(r.published_date ? { published: String(r.published_date) } : {}),
  }));
}

/** 搜索词拆成用来比对的词：英文按词，中文按相邻两个字（“牛肉面”→“牛肉”“肉面”） */
function terms(query) {
  const out = new Set();
  for (const w of String(query).toLowerCase().replace(/\bsite:\S+/g, ' ').split(/[\s\p{P}\p{S}]+/u)) {
    if (!w) continue;
    for (const seg of w.split(/([㐀-鿿]+)/)) {
      if (!seg) continue;
      if (/^[㐀-鿿]+$/.test(seg)) {
        if (seg.length === 1) out.add(seg);
        for (let i = 0; i + 1 < seg.length; i++) out.add(seg.slice(i, i + 2));
      } else if (seg.length >= 2 || /\d/.test(seg)) out.add(seg);
    }
  }
  return [...out];
}
/** 和搜索词沾边的程度 0~1：标题、摘要里出现了几成搜索词 */
function relevance(words, text) {
  if (!words.length) return 1;
  const t = String(text).toLowerCase();
  return words.filter((w) => t.includes(w)).length / words.length;
}

/**
 * 几家一起搜，合在一起排：每家排得越前分越高，几家都搜到的再往前（倒数名次融合）。
 * 有的搜索引擎会给机器塞不相干的结果，所以先按“和搜索词沾不沾边”过一遍：一家给的大半不沾边，这家整个不算。
 */
async function search(query, options = {}) {
  const time = ['day', 'week', 'month', 'year'].includes(options.time) ? options.time : '';
  const site = String(options.site || '').trim().replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  const q = site ? `${query} site:${site}` : String(query);
  const words = terms(query);
  const limit = Math.max(1, Math.min(15, Number(options.limit) || 10));
  let engines = (time ? ENGINES.filter((e) => e.time.includes(time)) : ENGINES).filter((e) => !e.ready || e.ready());
  if (options.engines) engines = engines.filter((e) => options.engines.includes(e.name));
  const errors = [];
  const runs = await Promise.all(engines.map(async (engine) => {
    try {
      let results;
      if (engine.api) results = await engine.run(String(query), { time, site, signal: options.signal, fetchImpl: options.fetchImpl, timeoutMs: options.timeoutMs || 15000 });
      else {
        const { res } = await get(engine.url(q, time), { ...options, headers: SEARCH_HEADERS, timeoutMs: options.timeoutMs || 12000 });
        results = engine.parse(decode(await readBody(res), res.headers.get('content-type')));
      }
      results = results.filter((r) => /^https?:/.test(r.url));
      if (site) results = results.filter((r) => { try { const h = new URL(r.url).hostname; return h === site || h.endsWith(`.${site}`); } catch { return false; } });
      results = results.map((r) => ({ ...r, title: String(r.title || ''), snippet: String(r.snippet || '') }));
      const scored = results.map((r) => ({ ...r, rel: relevance(words, `${r.title} ${r.snippet} ${r.url}`) }));
      if (!results.length) { errors.push(`${engine.name}没有结果`); return null; }
      // 按意思搜的那家：字面不沾边也留着（只是排得靠后一点）
      if (engine.trusted) return { engine: engine.name, results: scored.map((r) => ({ ...r, rel: Math.max(r.rel, 0.3) })) };
      const near = scored.filter((r) => r.rel > 0);
      if (near.length < Math.max(1, scored.length * 0.4)) { errors.push(`${engine.name}给的结果不沾边`); return null; }
      return { engine: engine.name, results: near };
    } catch (err) {
      if (options.signal && options.signal.aborted) throw err;
      errors.push(`${engine.name}：${String(err.message).slice(0, 60)}`);
      return null;
    }
  }));
  const merged = new Map();
  for (const run of runs.filter(Boolean)) {
    run.results.forEach((r, rank) => {
      const key = r.url.replace(/^https?:\/\/(www\.|m\.)?/, '').replace(/[#?].*$/, '').replace(/\/$/, '');
      const hit = merged.get(key) || { url: r.url, title: r.title, snippet: r.snippet, from: [], score: 0, rel: 0 };
      if (r.published && !hit.published) hit.published = r.published;
      hit.score += 1 / (rank + 4);
      hit.rel = Math.max(hit.rel, r.rel);
      if (!hit.from.includes(run.engine)) hit.from.push(run.engine);
      if (r.snippet.length > hit.snippet.length) hit.snippet = r.snippet;
      merged.set(key, hit);
    });
  }
  const results = [...merged.values()]
    .map((r) => ({ ...r, score: r.score * (1 + 0.5 * (r.from.length - 1)) * (0.5 + r.rel) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ url, title, snippet, from, published }) => ({ url, title, snippet, from, ...(published ? { published } : {}) }));
  if (!results.length) throw new Error(`搜索失败（${errors.join('；') || '没有结果'}）`);
  return { engines: runs.filter(Boolean).map((r) => r.engine), ...(errors.length ? { skipped: errors } : {}), ...(time ? { time } : {}), ...(site ? { site } : {}), results };
}

/** 一页正文切成一段段（几百字一段），挑和问题最沾边的 */
function passages(text, words, { size = 420, keep = 3 } = {}) {
  const paras = String(text).split(/\n+/).map((p) => p.trim()).filter(Boolean);
  const chunks = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length > size) { chunks.push(cur); cur = ''; }
    cur = cur ? `${cur}\n${p}` : p;
    while (cur.length > size * 1.6) { chunks.push(cur.slice(0, size)); cur = cur.slice(size); }
  }
  if (cur) chunks.push(cur);
  return chunks
    .map((c, i) => ({ c, i, s: relevance(words, c) + (/\d/.test(c) ? 0.05 : 0) }))
    .filter((x) => x.s >= Math.min(0.5, 2 / Math.max(1, words.length)) - 0.001) // 至少沾两个词，只碰上一个常见词的不算
    .sort((a, b) => b.s - a.s)
    .slice(0, keep)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.c);
}

/**
 * 深入查：搜完把前几个网页打开读，每页挑出和问题最沾边的几段，编好号带回来，回答时可以标 [1][2]。
 * 打不开的跳过，换下一个；没读到的结果也列出来（只有标题和摘要）。
 */
async function deepSearch(query, options = {}) {
  const want = Math.max(1, Math.min(6, Number(options.pages) || 4));
  const found = await search(query, { ...options, limit: 12 });
  const words = terms(query);
  const sources = [];
  const failed = [];
  const queue = found.results.slice();
  const hosts = new Map();
  // 同一个网站最多读两页，免得全是一家
  const next = () => {
    while (queue.length) {
      const r = queue.shift();
      let host = '';
      try { host = new URL(r.url).hostname.replace(/^www\./, ''); } catch { continue; }
      if ((hosts.get(host) || 0) >= 2) continue;
      hosts.set(host, (hosts.get(host) || 0) + 1);
      return r;
    }
    return null;
  };
  const worker = async () => {
    for (let r = next(); r && sources.length < want; r = next()) {
      try {
        const page = await readPage(r.url, { ...options, timeoutMs: options.pageTimeoutMs || 12000 });
        const picked = passages(page.text, words);
        if (!picked.length) { failed.push({ url: r.url, why: '正文里没找到相关的' }); continue; }
        sources.push({ title: page.title || r.title, url: page.url, ...(page.published ? { published: page.published } : {}), passages: picked, rank: found.results.indexOf(r) });
      } catch (err) {
        if (options.signal && options.signal.aborted) throw err;
        failed.push({ url: r.url, why: String(err.message).slice(0, 60) });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(3, want) }, worker));
  sources.sort((a, b) => a.rank - b.rank);
  const used = new Set(sources.map((s) => s.url));
  return {
    query,
    engines: found.engines,
    ...(found.time ? { time: found.time } : {}),
    ...(found.site ? { site: found.site } : {}),
    sources: sources.slice(0, want).map(({ rank, ...s }, i) => ({ n: i + 1, ...s })),
    more: found.results.filter((r) => !used.has(r.url)).slice(0, 6).map(({ url, title, snippet }) => ({ url, title, snippet })),
    ...(failed.length ? { unreadable: failed.slice(0, 6) } : {}),
  };
}

function parseBingImages(html) {
  const out = [];
  for (const m of html.matchAll(/\bm="(\{[^"]*\})"/g)) {
    try {
      const data = JSON.parse(decodeEntities(m[1]));
      if (/^https?:/.test(data.murl || '') && !NOT_CONTENT.test(data.murl)) out.push({ url: data.murl, title: stripTags(data.t || '').slice(0, 60), page: data.purl || '' });
    } catch { /* 这一条解析不了就跳过 */ }
  }
  return out;
}

/** 维基共享资源的公开接口。图片多为百科类，日常内容不一定全。 */
function parseCommons(raw) {
  const pages = Object.values(JSON.parse(raw).query?.pages || {});
  return pages
    .sort((a, b) => (a.index || 0) - (b.index || 0))
    .map((p) => ({ info: (p.imageinfo || [])[0], title: p.title }))
    .filter(({ info }) => info && IMAGE_TYPES[info.mime])
    .map(({ info, title }) => ({ url: info.thumburl || info.url, title: String(title).replace(/^File:/, '').replace(/\.\w+$/, '').slice(0, 60), page: info.descriptionurl || '' }));
}

const IMAGE_ENGINES = [
  { name: '必应图片', url: (q) => `https://cn.bing.com/images/search?q=${encodeURIComponent(q)}`, parse: parseBingImages },
  { name: '维基共享资源', url: (q) => `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=${MAX_IMAGE_RESULTS}&gsrsearch=${encodeURIComponent(q)}&prop=imageinfo&iiprop=url|mime&iiurlwidth=960`, parse: parseCommons },
];

/** 搜图片，返回图片网址，要真正看图还得再打开。第一个有结果的引擎就用。 */
async function searchImages(query, options = {}) {
  const errors = [];
  for (const engine of IMAGE_ENGINES) {
    try {
      const { res } = await get(engine.url(query), options);
      const results = engine.parse(decode(await readBody(res), res.headers.get('content-type'))).slice(0, MAX_IMAGE_RESULTS);
      if (results.length) return { engine: engine.name, results };
      errors.push(`${engine.name}没有结果`);
    } catch (err) {
      if (options.signal && options.signal.aborted) throw err;
      errors.push(`${engine.name}：${err.message}`);
    }
  }
  throw new Error(`没搜到图片（${errors.join('；')}）`);
}

module.exports = { setSearchKeys, tavilySearch, search, deepSearch, searchImages, readPage, fetchImage, extractImages, parseBingImages, parseCommons, htmlToText, mainText, genericResults, terms, relevance, passages, setPdfRoot, setRenderer, isPrivateAddress, parseBing, parseDuckDuckGo };
