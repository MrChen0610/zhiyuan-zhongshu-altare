// 本机读图里的字：用 Windows 自带的 OCR（Windows.Media.Ocr），不联网、不装第三方组件。
// 也用于扫描版 PDF：先用 pdf.js 把页面画成图，再一页一页认字。
'use strict';

const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const SCRIPT = path.join(__dirname, '..', 'tools', 'ocr', 'ocr.ps1');
const FILES_ROOT = path.join(__dirname, '..', 'tools', 'files');
const PS_TIMEOUT_MS = 45000;
const MAX_SIDE = 2400; // Windows OCR 的图片边长上限是 2600，留点余量

let probe = null;

/** Windows OCR 会在每个汉字之间塞空格；把汉字之间、汉字与数字/字母之间多余的空格收掉，保留英文单词间的空格。 */
function cleanOcrText(raw) {
  return String(raw || '')
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trim()
      .replace(/([\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/g, '$1')
      .replace(/([\u3400-\u9fff])\s+(?=[0-9A-Za-z])/g, '$1')
      .replace(/([0-9A-Za-z])\s+(?=[\u3400-\u9fff])/g, '$1'))
    .filter(Boolean)
    .join('\n')
    .trim();
}

/** 这台机器现在能不能用本机 OCR（Windows + 有中文或英文识别语言）。 */
async function available() {
  if (process.platform !== 'win32') return false;
  if (probe) return probe;
  probe = new Promise((resolve) => {
    if (!fs.existsSync(SCRIPT)) return resolve(false);
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      '[void][Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]; [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages.Count'], { timeout: 15000, windowsHide: true },
    (err, out) => resolve(!err && Number(String(out || '').trim()) > 0));
  });
  return probe;
}

function loadCanvas(root) {
  try { return require(require.resolve('@napi-rs/canvas', { paths: [root || FILES_ROOT] })); } catch { return null; }
}

/** 把任意图片规整成不超过 MAX_SIDE 的 PNG（顺带把 webp 之类转成 Windows OCR 认得的格式）。 */
function toPng(buffer, ext, root) {
  const ext0 = String(ext || '').toLowerCase().replace(/^\./, '');
  const direct = ['png', 'jpg', 'jpeg', 'bmp', 'tif', 'tiff'];
  const canvasLib = loadCanvas(root);
  if (!canvasLib) {
    if (direct.includes(ext0)) return buffer;
    throw new Error('要读这张图，需要装好图片组件（tools/files 里 npm install）');
  }
  const { createCanvas, loadImage } = canvasLib;
  return loadImage(buffer).then((img) => {
    const w = img.width || 0;
    const h = img.height || 0;
    if (!w || !h) throw new Error('图片打不开');
    const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = createCanvas(cw, ch);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(img, 0, 0, cw, ch);
    return canvas.toBuffer('image/png');
  }).catch((err) => {
    if (direct.includes(ext0)) return buffer;
    throw new Error(`这张图读不了：${err.message || '格式不支持'}`);
  });
}

function recognizeFile(filePath, lang = 'zh-Hans-CN') {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Path', filePath, '-Lang', lang], {
      timeout: PS_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8', windowsHide: true,
    }, (err, out, serr) => {
      if (err) {
        const detail = String(serr || err.message || '').trim().split(/\r?\n/)[0].slice(0, 160);
        if (/ENOENT/i.test(String(err.code || '')) || /not recognized/i.test(detail)) return reject(new Error('本机找不到 PowerShell，读不了图片里的字'));
        return reject(new Error(`本机 OCR 识别失败：${detail || '系统没有可用的识别语言'}`));
      }
      resolve(cleanOcrText(String(out || '').replace(/^\ufeff/, '')));
    });
  });
}

function withTempDir(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zy-ocr-'));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 临时目录，清不掉也没关系 */ } });
}

/** 认一张图里的文字。ext 是原扩展名（png / jpg / webp …）。 */
async function ocrImage(buffer, ext, { lang = 'zh-Hans-CN', root } = {}) {
  if (process.platform !== 'win32') throw new Error('本机 OCR 目前只支持 Windows（用系统自带的识别引擎）');
  if (!buffer || !buffer.length) throw new Error('图片是空的');
  const png = await toPng(buffer, ext, root);
  return withTempDir(async (dir) => {
    const file = path.join(dir, 'page.png');
    fs.writeFileSync(file, png);
    return recognizeFile(file, lang);
  });
}

/** 认一份扫描版 PDF（整页都是图、没有文字层）：逐页渲染再 OCR。 */
async function ocrPdf(buffer, { pdfRoot, maxPages = 12, timeLimitMs = 100000, lang = 'zh-Hans-CN' } = {}) {
  if (process.platform !== 'win32') throw new Error('本机 OCR 目前只支持 Windows（用系统自带的识别引擎）');
  const root = pdfRoot || FILES_ROOT;
  if (!loadCanvas(root)) throw new Error('读扫描版 PDF 需要图片与 PDF 组件（tools/files 里要先 npm install）');
  let pdfjs;
  try {
    const entry = require.resolve('pdfjs-dist/legacy/build/pdf.mjs', { paths: [root] });
    pdfjs = await import(require('url').pathToFileURL(entry).href);
  } catch { throw new Error('服务器还没装读 PDF 的组件（tools/files 里要先 npm install）'); }
  const { createCanvas, loadImage: _loadImage } = loadCanvas(root);
  const doc = await pdfjs.getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const pagesOut = [];
  const total = doc.numPages;
  const limit = Math.min(total, Math.max(1, Number(maxPages) || 12));
  const started = Date.now();
  try {
    for (let i = 1; i <= limit; i++) {
      if (Date.now() - started > timeLimitMs) break;
      const page = await doc.getPage(i);
      const base = page.getViewport({ scale: 1 });
      const scale = Math.min(2.5, Math.max(1.2, MAX_SIDE / Math.max(base.width || 1, base.height || 1)));
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(Math.max(1, Math.ceil(viewport.width)), Math.max(1, Math.ceil(viewport.height)));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport }).promise;
      const png = canvas.toBuffer('image/png');
      page.cleanup();
      const text = await withTempDir(async (dir) => {
        const file = path.join(dir, 'page.png');
        fs.writeFileSync(file, png);
        return recognizeFile(file, lang);
      });
      if (text && text.trim()) pagesOut.push(text);
    }
  } finally { await doc.destroy().catch(() => {}); }
  return { text: pagesOut.join('\n\n'), pages: total, ocrPages: Math.max(0, limit), truncated: total > limit };
}

module.exports = { available, ocrImage, ocrPdf, recognizeFile, toPng };
