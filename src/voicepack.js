// 本地声音：它自己从 sherpa-onnx 官方的声音模型列表里挑、自己下载，用本地引擎念出来。
// 只下声音模型（数据），只从官方发布页下；引擎是用户同意后装好的，不会去下载或运行别的程序。
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { execFile } = require('child_process');

const VOICEPACK = {
  catalog: 'https://api.github.com/repos/k2-fsa/sherpa-onnx/releases/tags/tts-models',
  from: '/k2-fsa/sherpa-onnx/releases/download/tts-models/',
  maxTotal: 3e9, // 所有下载的声音加起来不超过 3GB
  catalogTtl: 3600e3,
  listed: 40,
  synthMs: 120e3,
  maxChars: 1500,
  keepAudio: 200,
};
// 本地引擎认得的模型：vits（含 piper、melo、aishell3 等）和 kokoro
const SUPPORTED = /^(vits-|sherpa-onnx-vits-|kokoro-).+\.tar\.bz2$/;

// Python 在中文 Windows 上默认按 GBK 读文件，Edge 那边要 UTF-8
const PY_ENV = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
// 念的时候用几个核：留一半给别的事
const THREADS = Math.max(1, Math.min(8, Math.floor(require('os').cpus().length / 2)));
// kokoro 每个说话人的风格向量：510 × 256 个 float32
const KOKORO_STYLE_BYTES = 510 * 256 * 4;
const SPEAKER_KINDS = { zf: '中文女声', zm: '中文男声', af: '美式英语女声', am: '美式英语男声', bf: '英式英语女声', bm: '英式英语男声' };
function speakerLabel(name) {
  const m = /^([a-z]{2})_(.+)$/.exec(name);
  return m && SPEAKER_KINDS[m[1]] ? `${SPEAKER_KINDS[m[1]]} ${m[2]}` : name;
}

// 给用户挑的声音：固定 5 个女声、5 个男声，都是微软 Edge 的中文神经网络声音（网上口碑最好的一批，晓晓、云希最常被推荐）。
// 按口碑排；只列这 10 个，换设备、换浏览器都一样。
const VOICE_MENU = [
  ['zh-CN-XiaoxiaoNeural', '女声', '晓晓 · 温暖自然'],
  ['zh-CN-XiaoyiNeural', '女声', '晓伊 · 活泼'],
  ['zh-TW-HsiaoChenNeural', '女声', '晓臻 · 台湾腔，亲切'],
  ['zh-TW-HsiaoYuNeural', '女声', '晓雨 · 台湾腔，柔和'],
  ['zh-CN-liaoning-XiaobeiNeural', '女声', '晓北 · 东北口音，爽朗'],
  ['zh-CN-YunxiNeural', '男声', '云希 · 阳光自然'],
  ['zh-CN-YunjianNeural', '男声', '云健 · 有激情'],
  ['zh-CN-YunyangNeural', '男声', '云扬 · 沉稳，播音腔'],
  ['zh-CN-YunxiaNeural', '男声', '云夏 · 少年音'],
  ['zh-HK-WanLungNeural', '男声', '云龙 · 粤语，亲切'], // 台湾的云哲（zh-TW-YunJhe）在列表里但念不出声，换成这个
].map(([short, gender, traits]) => ({ name: `edge:${short}`, short, lang: short.split('-').slice(0, 2).join('-'), gender, traits }));

/** 念不出来的原因说成人话：Python 本身跑不起来（没装/没权限）和连不上微软分开说。 */
function edgeError(err, stderr) {
  if (err && (err.code === 'EACCES' || err.code === 'ENOENT')) {
    return new Error(`服务器上的 Python ${err.code === 'EACCES' ? '没有权限运行' : '找不到'}（${err.path || ''}），检查 GM_PYTHON 和 edge-tts 的安装`);
  }
  const last = String(stderr || (err && err.message) || '').trim().split('\n').pop().slice(0, 200);
  if (/No module named/i.test(last)) return new Error('服务器的 Python 里没装 edge-tts');
  return new Error(`Edge 念不出来（要联网）：${last}`);
}

function createVoicepack({ root, engine, python = process.env.GM_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'), fetchImpl = fetch, tar = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar', run = execFile }) {
  const dir = path.join(root, 'voices');
  const audioDir = path.join(dir, '_audio');
  fs.mkdirSync(audioDir, { recursive: true });
  let catalog = null;
  let catalogAt = 0;
  let downloading = null;

  const installed = () => !!engine && fs.existsSync(engine);

  async function getCatalog() {
    if (catalog && Date.now() - catalogAt < VOICEPACK.catalogTtl) return catalog;
    const res = await fetchImpl(VOICEPACK.catalog, { headers: { 'User-Agent': 'memory-voice', Accept: 'application/vnd.github+json' } });
    if (!res.ok) throw new Error(`拿不到声音列表（${res.status}）`);
    const j = await res.json();
    catalog = (j.assets || [])
      .filter((a) => SUPPORTED.test(a.name))
      .map((a) => ({ name: a.name.replace(/\.tar\.bz2$/, ''), mb: Math.round(a.size / 1e6), size: a.size, url: a.browser_download_url }));
    catalogAt = Date.now();
    return catalog;
  }

  /** 已经下好的声音：每个文件夹一个。 */
  function local() {
    return fs.readdirSync(dir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
      .map((d) => ({ name: d.name, files: describe(path.join(dir, d.name)) }))
      .filter((v) => v.files)
      .map((v) => ({ name: `local:${v.name}`, kind: v.files.kind, mb: v.files.mb, works: worksOf(path.join(dir, v.name)), speakers: speakersOf(path.join(dir, v.name), v.files) }));
  }

  /** 一个模型里有几个说话人：kokoro 的 voices.bin 里每人一段；有 speakers.txt 就用里面的名字。 */
  function speakersOf(folder, f) {
    if (!f.voices) return [{ sid: 0, name: '默认', label: '默认' }];
    const count = Math.floor(size(f.voices) / KOKORO_STYLE_BYTES) || 1;
    let names = [];
    try { names = fs.readFileSync(path.join(folder, 'speakers.txt'), 'utf8').split(/\s+/).filter(Boolean); } catch { /* 没有名字表 */ }
    return Array.from({ length: count }, (_, sid) => {
      const name = names[sid] || `#${sid}`;
      return { sid, name, label: speakerLabel(name) };
    });
  }

  /** 试念过没有：true 能用，false 念不出来（多半是旧格式），null 还没试过。 */
  function worksOf(folder) {
    if (fs.existsSync(path.join(folder, '.ok'))) return true;
    if (fs.existsSync(path.join(folder, '.broken'))) return false;
    return null;
  }

  /** 认出模型文件夹里各个文件是干什么的。 */
  function describe(folder) {
    let all;
    try { all = walk(folder); } catch { return null; }
    const rel = (f) => f;
    const onnx = all.filter((f) => f.endsWith('.onnx')).sort((a, b) => size(a) - size(b));
    const pick = onnx.find((f) => /int8/.test(f)) || onnx[onnx.length - 1];
    const tokens = all.find((f) => path.basename(f) === 'tokens.txt');
    if (!pick || !tokens) return null;
    const voices = all.find((f) => path.basename(f) === 'voices.bin');
    let lexicon = all.filter((f) => /^lexicon.*\.txt$/.test(path.basename(f)) && path.dirname(f) === folder);
    // 英语词典美式、英式都有时只用一个，免得同一个词两种读法打架
    if (lexicon.some((f) => /lexicon-us-en/.test(f))) lexicon = lexicon.filter((f) => !/lexicon-gb-en/.test(f));
    const fsts = all.filter((f) => /\.fst$/.test(f) && path.dirname(f) === folder);
    const mb = Math.round(all.reduce((s, f) => s + size(f), 0) / 1e6);
    return { kind: voices ? 'kokoro' : 'vits', model: rel(pick), tokens, voices, lexicon, fsts, mb };
  }
  function walk(d) {
    return fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
      const p = path.join(d, e.name);
      return e.isDirectory() ? walk(p) : [p];
    });
  }
  function size(f) { try { return fs.statSync(f).size; } catch { return 0; } }
  const usedBytes = () => (fs.existsSync(dir) ? walk(dir).reduce((s, f) => s + size(f), 0) : 0);

  /** 开始下载一个声音；下完（或失败）时调用 done。一次只下一个。 */
  async function download(name, done) {
    if (downloading) throw new Error(`正在下 ${downloading}，等它下完`);
    const item = (await getCatalog()).find((c) => c.name === String(name).replace(/\.tar\.bz2$/, ''));
    if (!item) throw new Error(`官方列表里没有 ${name}，先 catalog 看看`);
    const url = new URL(item.url);
    if (url.hostname !== 'github.com' || !url.pathname.startsWith(VOICEPACK.from)) throw new Error('只从官方发布页下');
    if (fs.existsSync(path.join(dir, item.name))) throw new Error('这个声音已经下好了');
    if (usedBytes() + item.size * 1.6 > VOICEPACK.maxTotal) throw new Error(`地方不够了：声音一共只能占 ${VOICEPACK.maxTotal / 1e9}GB，可以先删掉不要的`);
    downloading = item.name;
    const archive = path.join(dir, `_${item.name}.tar.bz2`);
    (async () => {
      try {
        const res = await fetchImpl(item.url, { headers: { 'User-Agent': 'memory-voice' } });
        if (!res.ok || !res.body) throw new Error(`下载失败（${res.status}）`);
        await fs.promises.writeFile(archive, res.body);
        const staging = path.join(dir, `_x_${item.name}`);
        fs.rmSync(staging, { recursive: true, force: true });
        fs.mkdirSync(staging);
        await new Promise((resolve, reject) => run(tar, ['-xjf', archive, '-C', staging], { timeout: 600e3, windowsHide: true }, (err) => (err ? reject(err) : resolve())));
        // 解出来的东西不能跑到 staging 外面（tar 默认也会拦 .. 和绝对路径）
        const top = fs.readdirSync(staging);
        const inner = top.length === 1 && fs.statSync(path.join(staging, top[0])).isDirectory() ? path.join(staging, top[0]) : staging;
        if (!describe(inner)) throw new Error('解出来的不是认得的声音模型');
        fs.renameSync(inner, path.join(dir, item.name));
        fs.rmSync(staging, { recursive: true, force: true });
        let works = true;
        try { await speak({ name: item.name, rate: 1 }, '你好。Hello.'); } catch { works = false; }
        done(null, { name: `local:${item.name}`, mb: item.mb, works });
      } catch (err) {
        done(err);
      } finally {
        fs.rmSync(archive, { force: true });
        downloading = null;
      }
    })();
    return item;
  }

  function remove(name) {
    const folder = folderOf(name);
    fs.rmSync(folder, { recursive: true, force: true });
  }
  function folderOf(name) {
    const base = String(name).replace(/^local:/, '');
    if (!/^[\w.-]+$/.test(base) || base.startsWith('_') || base.startsWith('.')) throw new Error('没有这个声音'); // 不许 . 和 ..（跑到上一层目录）
    const folder = path.join(dir, base);
    if (!fs.existsSync(folder)) throw new Error('没有这个声音');
    return folder;
  }

  /** 用本地声音念一段话，得到 wav 文件名。 */
  // ---- Edge 在线语音：用户装了 edge-tts 才有 ----
  // 只用上面那 10 个；念的时候才去连微软（服务器要装 edge-tts、能上网）
  const edge = VOICE_MENU;
  const loadEdge = async () => edge;
  const edgeVoices = () => edge;

  async function speakEdge(voice, words) {
    const short = String(voice.name).replace(/^edge:/, '');
    if (!/^[A-Za-z]{2}-[\w-]+Neural$/.test(short)) throw new Error('没有这个声音');
    const rate = voice.rate || 1;
    const key = crypto.createHash('sha1').update(JSON.stringify([voice.name, rate, words])).digest('hex').slice(0, 16);
    const out = path.join(audioDir, `${key}.mp3`);
    if (fs.existsSync(out)) return `${key}.mp3`;
    const input = path.join(audioDir, `${key}.txt`);
    fs.writeFileSync(input, words);
    const pct = Math.round((rate - 1) * 100);
    try {
      await new Promise((resolve, reject) => run(python, ['-m', 'edge_tts', '--voice', short, '--file', input, `--rate=${pct >= 0 ? '+' : ''}${pct}%`, '--write-media', out], { timeout: 60e3, windowsHide: true, env: PY_ENV }, (err, so, se) => (err ? reject(edgeError(err, se)) : resolve())));
    } finally {
      fs.rmSync(input, { force: true });
    }
    if (!fs.existsSync(out) || !fs.statSync(out).size) throw new Error('Edge 没返回声音');
    prune();
    return `${key}.mp3`;
  }

  async function speak(voice, text) {
    if (String(voice.name).startsWith('edge:')) return speakEdge(voice, String(text).slice(0, VOICEPACK.maxChars));
    if (!installed()) throw new Error('本地语音引擎没装');
    const folder = folderOf(voice.name);
    const f = describe(folder);
    if (!f) throw new Error('这个声音的文件不全');
    const words = String(text).slice(0, VOICEPACK.maxChars);
    const rate = voice.rate || 1;
    const key = crypto.createHash('sha1').update(JSON.stringify([voice.name, voice.sid || 0, rate, words])).digest('hex').slice(0, 16);
    const out = path.join(audioDir, `${key}.wav`);
    if (fs.existsSync(out)) return `${key}.wav`;
    const args = f.kind === 'kokoro'
      ? [`--kokoro-model=${f.model}`, `--kokoro-voices=${f.voices}`, `--kokoro-tokens=${f.tokens}`, ...(f.lexicon.length ? [`--kokoro-lexicon=${f.lexicon.join(',')}`] : []), `--kokoro-length-scale=${1 / rate}`]
      : [`--vits-model=${f.model}`, `--vits-tokens=${f.tokens}`, ...(f.lexicon.length ? [`--vits-lexicon=${f.lexicon[0]}`] : []), `--vits-length-scale=${1 / rate}`];
    if (f.fsts.length) args.push(`--tts-rule-fsts=${f.fsts.join(',')}`);
    args.push(`--sid=${Math.max(0, Math.floor(voice.sid || 0))}`, `--num-threads=${THREADS}`, `--output-filename=${out}`, words);
    try {
      await new Promise((resolve, reject) => run(engine, args, { timeout: VOICEPACK.synthMs, windowsHide: true, cwd: folder }, (err, so, se) => (err ? reject(Object.assign(err, { said: String(se || so || '') })) : resolve())));
      if (!fs.existsSync(out)) throw new Error('没有生成声音');
    } catch (err) {
      // 记下引擎自己说的话（去掉回显的命令行），自检时看得到
      const said = String(err.said || err.message).split('\n').map((l) => l.trim()).filter((l) => l && !/parse-options\.cc/.test(l)).slice(-6).join('\n');
      fs.writeFileSync(path.join(folder, '.broken'), said.slice(0, 800));
      throw new Error(f.lexicon.length ? '这个声音念不出来' : '这个声音模型是旧格式（缺发音词典），现在的引擎念不了');
    }
    fs.writeFileSync(path.join(folder, '.ok'), '');
    fs.rmSync(path.join(folder, '.broken'), { force: true });
    prune();
    return `${key}.wav`;
  }
  function prune() {
    const files = fs.readdirSync(audioDir).map((n) => ({ n, t: fs.statSync(path.join(audioDir, n)).mtimeMs })).sort((a, b) => b.t - a.t);
    for (const { n } of files.slice(VOICEPACK.keepAudio)) fs.rmSync(path.join(audioDir, n), { force: true });
  }
  function audioFile(name) {
    if (!/^[0-9a-f]{16}\.(wav|mp3)$/.test(name)) return null;
    const p = path.join(audioDir, name);
    return fs.existsSync(p) ? p : null;
  }

  /** 自检：每个下好的声音文件夹里有什么、能不能念、念不出来时引擎说了什么。 */
  function inspect() {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('_')).map((d) => {
      const folder = path.join(dir, d.name);
      const f = describe(folder);
      let broken = null;
      try { broken = fs.readFileSync(path.join(folder, '.broken'), 'utf8').split('\n').filter((l) => l.trim()).slice(-4).join('\n'); } catch { /* 没坏过 */ }
      return {
        name: `local:${d.name}`,
        files: fs.readdirSync(folder).filter((n) => !n.startsWith('.')),
        recognized: f ? { kind: f.kind, model: path.basename(f.model), lexicon: f.lexicon.map((x) => path.basename(x)), voicesBin: !!f.voices, ruleFsts: f.fsts.length } : null,
        works: worksOf(folder),
        ...(broken ? { engineSaid: broken } : {}),
      };
    });
  }

  return { loadEdge, edgeVoices, inspect, installed, getCatalog, local, download, remove, speak, audioFile, busy: () => downloading, usedBytes };
}

module.exports = { VOICE_MENU, createVoicepack, VOICEPACK, SUPPORTED };
