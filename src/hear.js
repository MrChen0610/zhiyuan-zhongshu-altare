// 听写：把你说的话变成字。SenseVoice-Small（中文、粤语、英文、日文、韩文，带标点）+ Silero VAD（只留有人说话的部分），
// 用 sherpa-onnx 在本机 CPU 上跑，不联网、声音不出这台机器。运行库在 tools/hear，模型在 tools/hear/models。
// 整台机器只开一个听写服务（hear-service.js），所有它共用；它们把页面录到的声音转过去，拿回字。
'use strict';

const path = require('path');

const RATE = 16000; // 页面送来的是 16kHz、单声道、16 位的 PCM
const MAX_SECONDS = 60; // 一段最长这么久（再长的页面会先切开）

/** 16 位 PCM（小端）→ [-1, 1] 的浮点数 */
function toFloat(pcm) {
  const n = Math.floor(pcm.length / 2);
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = pcm.readInt16LE(i * 2) / 32768;
  return out;
}

/** 识别结果里的标签（<|zh|> 这种）→ 干净的值 */
const tag = (s) => String(s || '').replace(/^<\|(.*)\|>$/, '$1').toLowerCase();

/**
 * 本机听写。hear(pcm) → { text, lang, emotion }：没听到人说话（只有静音、噪声）时 text 为空。
 * 一次只认一段，别的排队（CPU 上一句话几百毫秒）。
 */
function createLocalHearing({ runtimeRoot, modelRoot, threads = 2, sherpa = null } = {}) {
  const lib = sherpa || require(path.join(runtimeRoot, 'node_modules', 'sherpa-onnx-node'));
  const recognizer = new lib.OfflineRecognizer({
    featConfig: { sampleRate: RATE, featureDim: 80 },
    modelConfig: {
      senseVoice: { model: path.join(modelRoot, 'sense-voice', 'model.int8.onnx'), language: 'auto', useInverseTextNormalization: 1 },
      tokens: path.join(modelRoot, 'sense-voice', 'tokens.txt'),
      numThreads: threads,
      provider: 'cpu',
      debug: 0,
    },
  });
  const vadConfig = {
    sileroVad: { model: path.join(modelRoot, 'silero_vad.onnx'), threshold: 0.5, minSpeechDuration: 0.2, minSilenceDuration: 0.4, maxSpeechDuration: 25, windowSize: 512 },
    sampleRate: RATE,
    numThreads: 1,
    provider: 'cpu',
    debug: 0,
  };

  /** 从第一段人声前 0.3 秒到最后一段后 0.3 秒，原样截下来（VAD 判的起点常常晚半个字）；一点人声都没有返回 null */
  function speechOf(samples) {
    const vad = new lib.Vad(vadConfig, MAX_SECONDS + 5);
    const win = vadConfig.sileroVad.windowSize;
    let first = -1, last = -1;
    const take = () => {
      while (!vad.isEmpty()) {
        const seg = vad.front(false);
        if (first < 0) first = seg.start;
        last = seg.start + seg.samples.length;
        vad.pop();
      }
    };
    for (let i = 0; i + win <= samples.length; i += win) {
      vad.acceptWaveform(samples.subarray(i, i + win));
      take();
    }
    vad.flush();
    take();
    if (first < 0) return null;
    const pad = Math.round(RATE * 0.3);
    return samples.slice(Math.max(0, first - pad), Math.min(samples.length, last + pad));
  }

  let queue = Promise.resolve();
  function hear(pcm) {
    const job = queue.then(async () => {
      if (!Buffer.isBuffer(pcm) || pcm.length < 2) return { text: '', lang: '', emotion: '' };
      if (pcm.length > MAX_SECONDS * RATE * 2) throw Object.assign(new Error(`一段太长了（最多 ${MAX_SECONDS} 秒）`), { status: 413 });
      const speech = speechOf(toFloat(pcm));
      if (!speech) return { text: '', lang: '', emotion: '' };
      const stream = recognizer.createStream();
      stream.acceptWaveform({ samples: speech, sampleRate: RATE });
      await recognizer.decodeAsync(stream);
      const r = recognizer.getResult(stream);
      return { text: String(r.text || '').trim(), lang: tag(r.lang), emotion: tag(r.emotion) };
    });
    queue = job.catch(() => {});
    return job;
  }
  return { hear };
}

/** 它这边：把页面送来的声音交给听写服务，拿回字。 */
function hearClient(socketPath, { timeoutMs = 60e3 } = {}) {
  const http = require('http');
  return (pcm) => new Promise((resolve, reject) => {
    const req = http.request({ socketPath, path: '/hear', method: 'POST', headers: { 'content-type': 'application/octet-stream', 'content-length': pcm.length }, timeout: timeoutMs }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { raw += c; });
      res.on('end', () => {
        let body = {};
        try { body = JSON.parse(raw || '{}'); } catch { /* 下面按出错处理 */ }
        if (res.statusCode !== 200) reject(Object.assign(new Error(`听写出错：${body.error || res.statusCode}`), { status: res.statusCode === 413 ? 413 : 502 }));
        else resolve({ text: String(body.text || ''), lang: String(body.lang || ''), emotion: String(body.emotion || '') });
      });
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('听写太慢了，这句没听清'), { status: 504 })));
    req.on('error', (err) => reject(err.status ? err : Object.assign(new Error(err.code === 'ENOENT' || err.code === 'ECONNREFUSED' ? '服务器的听写服务还没起来' : err.message), { status: 503 })));
    req.end(pcm);
  });
}

/** 装好了没有：运行库和模型文件都在（tools/hear） */
function hearInstalled(appRoot, modelRoot = process.env.HEAR_MODEL_DIR || path.join(appRoot, 'tools', 'hear', 'models')) {
  const fs = require('fs');
  return [path.join(appRoot, 'tools', 'hear', 'node_modules', 'sherpa-onnx-node', 'package.json'), path.join(modelRoot, 'sense-voice', 'model.int8.onnx'), path.join(modelRoot, 'sense-voice', 'tokens.txt'), path.join(modelRoot, 'silero_vad.onnx')]
    .every((f) => { try { fs.accessSync(f, fs.constants.R_OK); return true; } catch { return false; } });
}

/** 页面送来的 base64 → PCM；不合规矩的直接拒 */
function pcmFromBase64(data) {
  const s = String(data || '');
  if (!s || s.length > Math.ceil((MAX_SECONDS * RATE * 2) / 3) * 4 + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) throw Object.assign(new Error('声音格式不对'), { status: 400 });
  const pcm = Buffer.from(s, 'base64');
  if (pcm.length % 2) throw Object.assign(new Error('声音格式不对'), { status: 400 });
  return pcm;
}

module.exports = { createLocalHearing, hearClient, hearInstalled, pcmFromBase64, toFloat, RATE, MAX_SECONDS };
