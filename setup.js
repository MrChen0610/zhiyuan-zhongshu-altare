#!/usr/bin/env node
// 本机版：装可选的本地部分（不装也能聊天，只是少了这几样）
//   1. 读文件 + 按意思找记忆（pdfjs、bge-small-zh，约 24MB）：没有时 PDF 读不了、找记忆退回按字面找
//   2. 本机看图（PP-OCRv4 读字 + Florence-2 看画面，约 290MB）：没有时用「API 设置」里的看图模型
//   3. 声音：本地念字引擎 sherpa-onnx（约 25MB，声音模型以后在设置里挑、它自己下）+ Edge 在线声音（Python 的 edge-tts）
// 用法：node setup.js                     全装
//       node setup.js --no-vision --no-voice  按需跳过
// 下载的文件都核对 SHA-256。国内网络慢：HF_ENDPOINT=https://hf-mirror.com 换模型镜像，GITHUB_MIRROR=https://你的镜像/ 加在 GitHub 下载地址前面
'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const ROOT = __dirname;
const HF = (process.env.HF_ENDPOINT || 'https://huggingface.co').replace(/\/+$/, '');
const GH = process.env.GITHUB_MIRROR || '';
const VISION = !process.argv.includes('--no-vision');
const VOICE = !process.argv.includes('--no-voice');
const HEAR = !process.argv.includes('--no-hear');

const EMBED_DIR = path.join(ROOT, 'tools', 'embed', 'models');
const VISION_DIR = path.join(ROOT, 'tools', 'vision', 'models');
const SHERPA_DIR = path.join(ROOT, 'tools', 'sherpa-onnx');
const HEAR_DIR = path.join(ROOT, 'tools', 'hear', 'models');

// [下载地址, 存到哪, sha256（小的配置文件不核对）]
const hf = (repo, remote, dir, local, hash) => [`${HF}/${repo}/resolve/main/${remote}`, path.join(dir, local), hash];
const MODELS = [
  hf('Xenova/bge-small-zh-v1.5', 'config.json', EMBED_DIR, 'Xenova/bge-small-zh-v1.5/config.json'),
  hf('Xenova/bge-small-zh-v1.5', 'tokenizer.json', EMBED_DIR, 'Xenova/bge-small-zh-v1.5/tokenizer.json'),
  hf('Xenova/bge-small-zh-v1.5', 'tokenizer_config.json', EMBED_DIR, 'Xenova/bge-small-zh-v1.5/tokenizer_config.json'),
  hf('Xenova/bge-small-zh-v1.5', 'onnx/model_int8.onnx', EMBED_DIR, 'Xenova/bge-small-zh-v1.5/onnx/model_int8.onnx', 'b9837c19ce154ff0726d398ee77abbc03a7faf0476c6f93016c84e531be7ebb5'),
];
if (VISION) {
  const F = 'onnx-community/Florence-2-base-ft';
  MODELS.push(
    hf('SWHL/RapidOCR', 'PP-OCRv4/ch_PP-OCRv4_det_infer.onnx', VISION_DIR, 'ppocr/ch_PP-OCRv4_det_infer.onnx', 'd2a7720d45a54257208b1e13e36a8479894cb74155a5efe29462512d42f49da9'),
    hf('SWHL/RapidOCR', 'PP-OCRv4/ch_PP-OCRv4_rec_infer.onnx', VISION_DIR, 'ppocr/ch_PP-OCRv4_rec_infer.onnx', '48fc40f24f6d2a207a2b1091d3437eb3cc3eb6b676dc3ef9c37384005483683b'),
    ...['config.json', 'generation_config.json', 'preprocessor_config.json', 'tokenizer.json', 'tokenizer_config.json'].map((f) => hf(F, f, VISION_DIR, `${F}/${f}`)),
    hf(F, 'onnx/decoder_model_merged_quantized.onnx', VISION_DIR, `${F}/onnx/decoder_model_merged_quantized.onnx`, 'f22f52f980c33df0efa15932c2f3db6d9d3595ce6387eca938b8cfe23dc4c641'),
    hf(F, 'onnx/embed_tokens_quantized.onnx', VISION_DIR, `${F}/onnx/embed_tokens_quantized.onnx`, '6b2258db1c8ee9b160576ccde3cd3814d83a2edaed0dd1c6ca9ff3c38fa62214'),
    hf(F, 'onnx/encoder_model_quantized.onnx', VISION_DIR, `${F}/onnx/encoder_model_quantized.onnx`, 'f4ad7a68f1fb875d3bcf735ea14a7021b7ba7e83baf7cf10289881b4ed6d9b85'),
    hf(F, 'onnx/vision_encoder_quantized.onnx', VISION_DIR, `${F}/onnx/vision_encoder_quantized.onnx`, '3b79d54f23f666f731549db23cb070c35a979ce19cbd9720e90e67a78dc9768c'),
  );
}

// 听写：SenseVoice-Small（int8，约 240MB）+ Silero VAD
if (HEAR) {
  const SV = 'csukuangfj/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-2024-07-17';
  MODELS.push(
    hf(SV, 'model.int8.onnx', HEAR_DIR, 'sense-voice/model.int8.onnx', 'c71f0ce00bec95b07744e116345e33d8cbbe08cef896382cf907bf4b51a2cd51'),
    hf(SV, 'tokens.txt', HEAR_DIR, 'sense-voice/tokens.txt', 'f449eb28dc567533d7fa59be34e2abca8784f771850c78a47fb731a31429a1dc'),
    [`${GH}https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/silero_vad.onnx`, path.join(HEAR_DIR, 'silero_vad.onnx'), '9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6'],
  );
}

// sherpa-onnx 官方发布的程序（只要念字的那部分）
const SHERPA_VERSION = '2.0.1';
const SHERPA = {
  win32: { name: 'win-x64-shared-MT-Release', sha: 'dc703575a68594435f53dec93df775ff4913af851a196c0537163f21d8d2364e' },
  linux: { name: 'linux-x64-shared', sha: '2e823376987c3b6960d50726b6560155e2ad92da0b8b3886325773225ec6bdec' },
  darwin: { name: 'osx-universal2-shared', sha: 'bf6718f708e15390f1da133dd888661a68df270791b178aaf765d4e3f0baa9fe' },
}[process.platform];
const ENGINE = process.platform === 'win32' ? path.join(SHERPA_DIR, 'tts-utf8.exe') : path.join(SHERPA_DIR, 'bin', 'sherpa-onnx-offline-tts');
const TAR = process.platform === 'win32' ? 'C:\\Windows\\System32\\tar.exe' : 'tar';

function npmCi(dir) {
  console.log(`\n→ 安装依赖：${path.relative(ROOT, dir)}`);
  // 已经按同一份锁文件装好了就不重装（重装会先删掉，正在运行的它用着的文件删不掉）
  const lock = path.join(dir, 'package-lock.json');
  const installed = path.join(dir, 'node_modules', '.package-lock.json');
  if (fs.existsSync(installed) && !process.argv.includes('--reinstall')) {
    const want = Object.keys(JSON.parse(fs.readFileSync(lock, 'utf8')).packages || {}).filter(Boolean).sort().join();
    const have = Object.keys(JSON.parse(fs.readFileSync(installed, 'utf8')).packages || {}).sort().join();
    if (want === have) { console.log('  已有'); return; }
  }
  const r = spawnSync('npm ci --no-audit --no-fund', { cwd: dir, stdio: 'inherit', shell: true });
  if (r.status !== 0) throw new Error(`npm ci 失败：${dir}`);
}

const sha256 = (file) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(file).on('data', (c) => h.update(c)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
});

async function download([url, target, hash]) {
  const label = target.startsWith(ROOT) ? path.relative(ROOT, target) : path.basename(target);
  if (fs.existsSync(target) && (!hash || (await sha256(target)) === hash)) { console.log(`  已有 ${label}`); return; }
  fs.mkdirSync(path.dirname(target), { recursive: true });
  process.stdout.write(`  下载 ${label} … `);
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`下载失败（HTTP ${res.status}）：${url}`);
  const tmp = `${target}.part`;
  const out = fs.createWriteStream(tmp);
  let got = 0;
  let shown = -1;
  const total = Number(res.headers.get('content-length')) || 0;
  for await (const chunk of res.body) {
    got += chunk.length;
    if (!out.write(chunk)) await new Promise((r) => out.once('drain', r));
    const pct = total > 5e6 ? Math.floor((got / total) * 100) : -1;
    if (pct !== shown) { shown = pct; process.stdout.write(`\r  下载 ${label} … ${pct}%`); }
  }
  await new Promise((r, j) => out.end((e) => (e ? j(e) : r())));
  if (hash && (await sha256(tmp)) !== hash) { fs.rmSync(tmp, { force: true }); throw new Error(`校验失败：${label}（文件可能不完整，重跑一次即可）`); }
  fs.renameSync(tmp, target);
  console.log(total > 5e6 ? '' : '完成');
}

async function installEngine() {
  console.log(`\n→ 本地念字引擎（sherpa-onnx ${SHERPA_VERSION}）`);
  if (!SHERPA) { console.log(`  ${process.platform} 上没有现成的程序，跳过（可以用 Edge 声音）`); return; }
  if (fs.existsSync(ENGINE)) { console.log('  已有'); return; }
  const base = `sherpa-onnx-v${SHERPA_VERSION}-${SHERPA.name}`;
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'gm-sherpa-'));
  try {
    const archive = path.join(work, `${base}.tar.bz2`);
    await download([`${GH}https://github.com/k2-fsa/sherpa-onnx/releases/download/v${SHERPA_VERSION}/${base}.tar.bz2`, archive, SHERPA.sha]);
    const r = spawnSync(TAR, ['-xjf', archive, '-C', work], { stdio: 'inherit' });
    if (r.status !== 0) throw new Error('解压念字引擎失败');
    const unpacked = path.join(work, base);
    fs.mkdirSync(SHERPA_DIR, { recursive: true });
    if (process.platform === 'win32') {
      // 和以前一样平铺在 tools/sherpa-onnx/ 里：程序和 onnxruntime 的 dll 放在一起
      for (const f of fs.readdirSync(path.join(unpacked, 'bin'))) fs.copyFileSync(path.join(unpacked, 'bin', f), path.join(SHERPA_DIR, f));
      npmCi(path.join(ROOT, 'tools', 'voice'));
      require('./tools/voice/make-engine').makeEngine(path.join(SHERPA_DIR, 'sherpa-onnx-offline-tts.exe'), ENGINE);
    } else {
      for (const d of ['bin', 'lib']) if (fs.existsSync(path.join(unpacked, d))) fs.cpSync(path.join(unpacked, d), path.join(SHERPA_DIR, d), { recursive: true });
    }
    console.log('  装好了。声音模型在页面「设置 → 声音」里挑，它自己下载。');
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

function installEdge() {
  console.log('\n→ Edge 在线声音（Python 的 edge-tts）');
  const python = process.env.GM_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const has = () => spawnSync(python, ['-c', 'import edge_tts'], { stdio: 'ignore' }).status === 0;
  if (spawnSync(python, ['--version'], { stdio: 'ignore' }).status !== 0) {
    console.log(`  没找到 Python（${python}）。想用 Edge 声音：装好 Python 3 后运行 “${python} -m pip install edge-tts”。不装也行，可以用本地声音。`);
    return;
  }
  if (has()) { console.log('  已有'); return; }
  spawnSync(python, ['-m', 'pip', 'install', '--user', 'edge-tts'], { stdio: 'inherit' });
  console.log(has() ? '  装好了' : `  没装上。可以自己运行 “${python} -m pip install edge-tts”（或者用虚拟环境，再把 GM_PYTHON 指向它）。`);
}

(async () => {
  npmCi(path.join(ROOT, 'tools', 'embed'));
  npmCi(path.join(ROOT, 'tools', 'files'));
  if (HEAR) npmCi(path.join(ROOT, 'tools', 'hear'));
  console.log(`\n→ 下载模型（来源 ${HF}）`);
  for (const f of MODELS) await download(f);
  if (VOICE) { await installEngine(); installEdge(); }
  console.log('\n✔ 装好了。重新运行 start 就会用上。');
})().catch((err) => { console.error(`\n✖ ${err.message}`); process.exit(1); });
