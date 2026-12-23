// 服务器自己看图：不用显卡、不连外网，只在本机 CPU 上跑两个小模型。
//   读字：PP-OCRv4（中英文，检测约 5MB + 识别约 11MB），先找出有字的一行行，再一行行认出来
//   看画面：Florence-2-base（约 270MB，int8），说一段画面的大概（英文）
// 运行库（onnxruntime-node、sharp、transformers.js）共用 tools/embed 里装好的；模型放在 tools/vision/models。
// 长时间没人用就卸掉模型，把内存还回去。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');

const IDLE_MS = 10 * 60e3;
const DET = { maxSide: 960, thresh: 0.3, boxThresh: 0.5, unclip: 1.6, minSize: 3 };
const REC = { height: 48, maxWidth: 1600 };
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** 识别模型里自带的字表（metadata_props 里的 character）。 */
function charactersOf(file) {
  const buf = fs.readFileSync(file);
  const key = Buffer.from('\n\tcharacter\x12');
  const at = buf.lastIndexOf(key);
  if (at < 0) throw new Error('识别模型里没有字表');
  let p = at + key.length;
  let len = 0;
  for (let shift = 0; ; shift += 7) { const b = buf[p++]; len += (b & 0x7f) * 2 ** shift; if (b < 0x80) break; }
  return buf.toString('utf8', p, p + len).split('\n').filter((c, i, all) => i < all.length - 1 || c);
}

function createLocalSight({ runtimeRoot, modelRoot, caption = true, threads = Math.max(1, Math.min(4, os.cpus().length)), log = console } = {}) {
  const need = (name) => require(require.resolve(name, { paths: [runtimeRoot] }));
  let ocr = null; // { ort, det, rec, chars }
  let florence = null; // { lib, model, processor }
  let idle = null;
  let queue = Promise.resolve();

  const sessionOptions = { intraOpNumThreads: threads, interOpNumThreads: 1, graphOptimizationLevel: 'all', enableCpuMemArena: false };
  async function loadOcr() {
    if (ocr) return ocr;
    const ort = need('onnxruntime-node');
    const dir = path.join(modelRoot, 'ppocr');
    const recFile = path.join(dir, 'ch_PP-OCRv4_rec_infer.onnx');
    ocr = {
      ort,
      det: await ort.InferenceSession.create(path.join(dir, 'ch_PP-OCRv4_det_infer.onnx'), sessionOptions),
      rec: await ort.InferenceSession.create(recFile, sessionOptions),
      chars: [...charactersOf(recFile), ' '],
    };
    return ocr;
  }
  async function loadFlorence() {
    if (florence) return florence;
    const lib = need('@huggingface/transformers');
    lib.env.cacheDir = modelRoot;
    lib.env.allowRemoteModels = false;
    const id = 'onnx-community/Florence-2-base-ft';
    florence = {
      lib,
      model: await lib.Florence2ForConditionalGeneration.from_pretrained(id, { dtype: 'q8', session_options: sessionOptions }),
      processor: await lib.AutoProcessor.from_pretrained(id),
    };
    return florence;
  }
  async function unload() {
    const o = ocr; const f = florence;
    ocr = null; florence = null;
    try { if (o) { await o.det.release(); await o.rec.release(); } } catch { /* 已经放掉了 */ }
    try { if (f) await f.model.dispose(); } catch { /* 已经放掉了 */ }
  }

  /** 读出图里的字：一块一块，带位置（x、y 是这块字的中心，按原图像素），从上到下、同一行从左到右。 */
  async function readBoxes(input) {
    const { ort, det, rec, chars } = await loadOcr();
    const sharp = need('sharp');
    const base = sharp(input, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' }).removeAlpha();
    const { data: rgb, info } = await base.clone().raw().toBuffer({ resolveWithObject: true });
    const W = info.width; const H = info.height;
    // 检测：缩到最长边不超过 960、边长是 32 的倍数
    const scale = Math.min(1, DET.maxSide / Math.max(W, H));
    const dw = Math.max(32, Math.round((W * scale) / 32) * 32);
    const dh = Math.max(32, Math.round((H * scale) / 32) * 32);
    const small = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).resize(dw, dh, { fit: 'fill' }).raw().toBuffer();
    const plane = dw * dh;
    const x = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      for (let c = 0; c < 3; c++) {
        const ch = 2 - c; // 模型按 BGR 训练
        x[c * plane + i] = (small[i * 3 + ch] / 255 - MEAN[c]) / STD[c];
      }
    }
    const out = await det.run({ [det.inputNames[0]]: new ort.Tensor('float32', x, [1, 3, dh, dw]) });
    const prob = out[det.outputNames[0]].data;
    // 连通的一块就是一行字
    const seen = new Uint8Array(plane);
    const boxes = [];
    const stack = new Int32Array(plane);
    for (let i = 0; i < plane; i++) {
      if (seen[i] || prob[i] < DET.thresh) continue;
      let top = 0; stack[top++] = i; seen[i] = 1;
      let x0 = dw; let y0 = dh; let x1 = 0; let y1 = 0; let sum = 0; let n = 0;
      while (top) {
        const j = stack[--top];
        const px = j % dw; const py = (j - px) / dw;
        sum += prob[j]; n++;
        if (px < x0) x0 = px; if (px > x1) x1 = px; if (py < y0) y0 = py; if (py > y1) y1 = py;
        const around = [px > 0 ? j - 1 : -1, px < dw - 1 ? j + 1 : -1, py > 0 ? j - dw : -1, py < dh - 1 ? j + dw : -1];
        for (const k of around) if (k >= 0 && !seen[k] && prob[k] >= DET.thresh) { seen[k] = 1; stack[top++] = k; }
      }
      const bw = x1 - x0 + 1; const bh = y1 - y0 + 1;
      if (Math.min(bw, bh) < DET.minSize || sum / n < DET.boxThresh) continue;
      const grow = (bw * bh * DET.unclip) / (2 * (bw + bh)); // 检测出的块比字窄一圈，往外扩
      const sx = W / dw; const sy = H / dh;
      const left = Math.max(0, Math.floor((x0 - grow) * sx));
      const topY = Math.max(0, Math.floor((y0 - grow) * sy));
      const right = Math.min(W, Math.ceil((x1 + 1 + grow) * sx));
      const bottom = Math.min(H, Math.ceil((y1 + 1 + grow) * sy));
      if (right - left >= 4 && bottom - topY >= 4) boxes.push({ left, top: topY, width: right - left, height: bottom - topY });
    }
    // 从上到下，同一行从左到右
    boxes.sort((a, b) => (Math.abs(a.top - b.top) < Math.min(a.height, b.height) / 2 ? a.left - b.left : a.top - b.top));
    const found = [];
    for (const box of boxes.slice(0, 200)) {
      const rw = Math.min(REC.maxWidth, Math.max(16, Math.round((box.width * REC.height) / box.height)));
      const crop = await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).extract(box).resize(rw, REC.height, { fit: 'fill' }).raw().toBuffer();
      const rp = rw * REC.height;
      const t = new Float32Array(3 * rp);
      for (let i = 0; i < rp; i++) for (let c = 0; c < 3; c++) t[c * rp + i] = (crop[i * 3 + (2 - c)] / 255 - 0.5) / 0.5;
      const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', t, [1, 3, REC.height, rw]) });
      const logits = r[rec.outputNames[0]];
      const [, steps, classes] = logits.dims;
      let text = ''; let prev = 0; let conf = 0; let kept = 0;
      for (let s = 0; s < steps; s++) {
        let best = 0; let bv = -Infinity;
        for (let k = 0; k < classes; k++) { const v = logits.data[s * classes + k]; if (v > bv) { bv = v; best = k; } }
        if (best !== 0 && best !== prev) { text += chars[best - 1] ?? ''; conf += bv; kept++; }
        prev = best;
      }
      text = text.trim();
      if (!text || (kept && conf / kept < 0.5)) continue;
      found.push({ text, x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2), w: box.width, h: box.height, top: box.top });
    }
    return { width: W, height: H, boxes: found };
  }

  /** 读出图里的字：一行一行，从上到下。 */
  async function readText(input) {
    const { boxes } = await readBoxes(input);
    const lines = [];
    let lastTop = -1e9; let lastH = 0;
    for (const box of boxes) {
      // 和上一块差不多高，算同一行，用空格接上
      if (lines.length && Math.abs(box.top - lastTop) < Math.min(box.h, lastH) / 2) lines[lines.length - 1] += ` ${box.text}`;
      else lines.push(box.text);
      lastTop = box.top; lastH = box.h;
    }
    return lines;
  }

  /** 说一段画面的大概（英文）。 */
  async function describeScene(input) {
    const { lib, model, processor } = await loadFlorence();
    const sharp = need('sharp');
    const png = await sharp(input, { failOn: 'none' }).rotate().flatten({ background: '#ffffff' }).resize(768, 768, { fit: 'inside', withoutEnlargement: true }).png().toBuffer();
    const image = await lib.RawImage.fromBlob(new Blob([png], { type: 'image/png' }));
    const task = '<MORE_DETAILED_CAPTION>';
    const inputs = await processor(image, processor.construct_prompts(task));
    const ids = await model.generate({ ...inputs, max_new_tokens: 160 });
    const raw = processor.batch_decode(ids, { skip_special_tokens: false })[0];
    return String(processor.post_process_generation(raw, task, image.size)[task] || '').trim();
  }

  /** 排队：一次只看一张，CPU 不会被几个人同时挤满。 */
  function queued(work) {
    const job = queue.then(async () => {
      clearTimeout(idle);
      try { return await work(); } finally {
        idle = setTimeout(() => { unload(); }, IDLE_MS);
        if (idle.unref) idle.unref();
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  /** 只读字、带位置（看电脑屏幕用：知道哪儿写着什么，才能点）。 */
  const read = (input) => queued(() => readBoxes(input));

  /** 看一张图：画面大概 + 图里的字。 */
  function see(input) {
    const job = queue.then(async () => {
      clearTimeout(idle);
      const started = Date.now();
      try {
        const text = await readText(input).catch((err) => { log.warn && log.warn(`[看图] 读字失败：${err.message}`); return []; });
        const scene = caption ? await describeScene(input).catch((err) => { log.warn && log.warn(`[看图] 看画面失败：${err.message}`); return ''; }) : '';
        return { scene, text, ms: Date.now() - started };
      } finally {
        idle = setTimeout(() => { unload(); }, IDLE_MS);
        if (idle.unref) idle.unref();
      }
    });
    queue = job.catch(() => {});
    return job;
  }

  return { see, read, readText, readBoxes, describeScene, unload };
}

/** 把看到的写成一段话给它。 */
function sightText({ scene, text }) {
  const parts = [];
  if (scene) parts.push(`画面（服务器上的小模型看的，英文，只是大概）：${scene}`);
  if (text.length) parts.push(`图里的字：\n${text.join('\n').slice(0, 4000)}`);
  return parts.join('\n') || '没看出什么：画面说不上来，也没有认出字';
}

/** 它这边：把图片发给共用的看图服务。 */
function sightClient(socketPath, { timeoutMs = 180e3 } = {}) {
  const http = require('http');
  return (buffer, { signal } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: '/see', method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': buffer.length }, timeout: timeoutMs, signal }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { /* 下面按出错处理 */ }
        if (res.statusCode !== 200) reject(new Error(`服务器看图出错：${body.error || res.statusCode}`));
        else resolve(sightText({ scene: body.scene || '', text: Array.isArray(body.text) ? body.text : [] }));
      });
    });
    req.on('timeout', () => req.destroy(new Error('服务器看图太慢了，这次没看成')));
    req.on('error', (err) => reject(err.name === 'AbortError' ? err : new Error(err.code === 'ENOENT' || err.code === 'ECONNREFUSED' ? '服务器的看图服务还没起来' : err.message)));
    req.end(buffer);
  });
}

/** 它这边：把屏幕截图发给看图服务，只读字、带位置。返回 { width, height, boxes: [{ text, x, y, w, h }] }。 */
function sightReader(socketPath, { timeoutMs = 120e3 } = {}) {
  const http = require('http');
  return (buffer, { signal } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: '/read', method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': buffer.length }, timeout: timeoutMs, signal }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { /* 下面按出错处理 */ }
        if (res.statusCode !== 200) reject(new Error(`服务器读字出错：${body.error || res.statusCode}`));
        else resolve({ width: body.width || 0, height: body.height || 0, boxes: Array.isArray(body.boxes) ? body.boxes : [] });
      });
    });
    req.on('timeout', () => req.destroy(new Error('服务器读字太慢了，这次没读成')));
    req.on('error', (err) => reject(err.name === 'AbortError' ? err : new Error(err.code === 'ENOENT' || err.code === 'ECONNREFUSED' ? '服务器的看图服务还没起来' : err.message)));
    req.end(buffer);
  });
}

module.exports = { createLocalSight, sightText, sightClient, sightReader, charactersOf };
