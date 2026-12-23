// 声音：不预设它是什么声音。打开的页面告诉这里浏览器里装了哪些声音，由用户在页面上替它定；它自己选不了、也换不了。
// 它听不到声音本身。
'use strict';

const SOUND = { listed: 60, rate: [0.5, 2], pitch: [0, 2], tryChars: 120 };

let available = [];
let pack = null; // 本地声音（它自己下载的）
const setPack = (p) => { pack = p; };
const getPack = () => pack;
const localVoices = () => (pack && pack.installed() ? pack.local() : []);

/** 页面报上来的可用声音。 */
function setAvailable(list) {
  const seen = new Set();
  available = (Array.isArray(list) ? list : [])
    .map((v) => ({ name: String(v.name || '').slice(0, 120), lang: String(v.lang || '').slice(0, 20), local: !!v.local }))
    .filter((v) => v.name && !seen.has(v.name) && seen.add(v.name))
    .slice(0, 600);
  return available.length;
}
const voices = () => available;

function findVoice(name) {
  const n = String(name || '').trim().toLowerCase();
  if (!n) return null;
  // Edge 在线声音：edge:zh-CN-XiaoxiaoNeural，也认 Xiaoxiao 这样的短名
  const edge = pack && pack.edgeVoices ? pack.edgeVoices() : [];
  const e = edge.find((v) => v.name.toLowerCase() === n || v.short.toLowerCase() === n.replace(/^edge:/, '')) || (n.startsWith('edge:') ? null : edge.find((v) => v.short.toLowerCase().includes(n)));
  if (e || n.startsWith('edge:')) return e ? { ...e, engine: 'edge' } : null;
  // 自己下载的：带不带 local: 都认，写一部分名字也认
  const bare = n.replace(/^local:/, '');
  const mine = localVoices();
  const own = mine.find((v) => v.name.toLowerCase() === `local:${bare}`) || mine.find((v) => v.name.toLowerCase().includes(bare));
  if (own || n.startsWith('local:')) return own || null;
  return available.find((v) => v.name.toLowerCase() === n) || available.find((v) => v.name.toLowerCase().includes(n)) || null;
}

function listVoices(query) {
  const q = String(query || '').trim().toLowerCase();
  const hit = q ? available.filter((v) => v.name.toLowerCase().includes(q) || v.lang.toLowerCase().includes(q)) : available;
  const mine = localVoices().filter((v) => !q || v.name.toLowerCase().includes(q));
  const online = (pack && pack.edgeVoices ? pack.edgeVoices() : []).filter((v) => !q || v.name.toLowerCase().includes(q) || v.lang.toLowerCase().includes(q)).map(({ name, gender, traits }) => ({ name, gender, traits }));
  return { downloaded: mine, edgeOnline: online, total: available.length, matched: hit.length, voices: hit.slice(0, SOUND.listed) };
}

const clamp = (x, [lo, hi], d) => (Number.isFinite(+x) && x !== null && x !== '' ? Math.min(hi, Math.max(lo, +x)) : d);

module.exports = { SOUND, setAvailable, voices, findVoice, listVoices, clamp, setPack, getPack, localVoices };
