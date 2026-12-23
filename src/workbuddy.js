// WorkBuddy（可选）：知远中枢主动调用本机的 WorkBuddy 干活。
// 走 WorkBuddy 安装包里自带的命令行（cli/bin/codebuddy，无头模式 -p --output-format json），
// 不用另起服务、不用接入令牌：知远中枢派一件活，就启动一次命令行，等它把结果回报回来。
// 模型可以三种来源，跟「看图 / 画图 / 搜索 API」一样在 设置 → API 里填：
//   app    用 WorkBuddy 自己的账号（本机 WorkBuddy 登录过 / 命令行已登录）；
//   main   沿用上面那套对话模型的 API（OpenAI 兼容的才支持）；
//   custom 自己填一家模型服务商的 Base URL + API Key + 模型（如 DeepSeek）。
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');

const DEFAULT_TIMEOUT_MIN = 10;
const MAX_TIMEOUT_MIN = 60;
const TEST_TIMEOUT_MS = 90000;
const TEST_PROMPT = '请只回复两个字：在线';
const CLI_REL_IN_VERSIONS = ['resources', 'app.asar.unpacked', 'cli'];
const OUT_KEEP = 2 * 1024 * 1024;
const TIMEOUT_CODE = 'EWORKBUDDY_TIMEOUT';

const str = (value, max) => String(value == null ? '' : value).trim().slice(0, max);
const stripSlash = (url) => String(url || '').trim().replace(/\/+$/, '');
const SOURCES = new Set(['app', 'main', 'custom']);

function normalize(raw) {
  const input = raw && typeof raw === 'object' ? raw : {};
  const timeoutMin = Math.min(MAX_TIMEOUT_MIN, Math.max(1, Math.round(Number(input.timeoutMin) || DEFAULT_TIMEOUT_MIN)));
  return {
    source: SOURCES.has(input.source) ? input.source : 'main',
    baseUrl: stripSlash(input.baseUrl).slice(0, 300),
    apiKey: typeof input.apiKey === 'string' ? input.apiKey.trim().slice(0, 400) : '',
    model: str(input.model, 120),
    cliPath: str(input.cliPath, 400),
    workdir: str(input.workdir, 400),
    allowTools: input.allowTools === true,
    timeoutMin,
  };
}

/* ---------------- 找 WorkBuddy 自带的命令行 ---------------- */

function readCliAt(cliDir) {
  const script = path.join(cliDir, 'bin', 'codebuddy');
  try {
    if (!fs.existsSync(script)) return null;
    let version = '';
    try { version = String(JSON.parse(fs.readFileSync(path.join(cliDir, 'package.json'), 'utf8')).version || ''); } catch { /* 版本号读不到不影响用 */ }
    return { script, version };
  } catch { return null; }
}

// 在一棵安装目录里找：.../WorkBuddy/versions/<ver>/resources/app.asar.unpacked/cli
function inspectVersionDir(versionDir) {
  const dir = path.join(versionDir, ...CLI_REL_IN_VERSIONS);
  return readCliAt(dir);
}

// 在一个目录里按「像不像 WorkBuddy 安装目录」逐层试探（支持填 WorkBuddy 根目录 / 版本目录 / cli 目录 / codebuddy 文件）
function inspectCustomPath(rawPath) {
  const p = String(rawPath || '').trim().replace(/^"|"$/g, '');
  if (!p) return null;
  const candidates = [p];
  if (path.basename(p).toLowerCase() === 'codebuddy') candidates.push(path.dirname(path.dirname(p)));
  candidates.push(path.join(p, ...CLI_REL_IN_VERSIONS), path.join(p, 'resources', 'app.asar.unpacked', 'cli'), path.join(p, 'cli'));
  for (const c of candidates) {
    try {
      const st = fs.statSync(c);
      if (st.isFile()) return { script: c, version: '' };
      if (st.isDirectory()) {
        const found = readCliAt(c) || readCliAt(path.join(c, 'cli')) || readCliAt(path.join(c, ...CLI_REL_IN_VERSIONS));
        if (found) return found;
      }
    } catch { /* 换下一个候选 */ }
  }
  return null;
}

function semverish(name) {
  const m = String(name).match(/^(\d+)\.(\d+)\.(\d+)/);
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

function latestUnderVersions(versionsRoot) {
  let names = [];
  try { names = fs.readdirSync(versionsRoot, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { return null; }
  names = names.filter((n) => semverish(n)).sort((a, b) => {
    const x = semverish(a); const y = semverish(b);
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  });
  for (const name of names) {
    const found = inspectVersionDir(path.join(versionsRoot, name));
    if (found) return found;
  }
  return null;
}

// 自动查找本机 WorkBuddy 安装目录里的 codebuddy 命令行
function autoDetectCli() {
  const roots = [];
  if (process.env.WORKBUDDY_CLI) roots.push({ kind: 'custom', value: process.env.WORKBUDDY_CLI });
  const addVersionsRoot = (p) => { if (p && !roots.some((r) => r.value === p)) roots.push({ kind: 'versions', value: p }); };
  const addInstallRoot = (p) => { if (p) addVersionsRoot(path.join(p, 'versions')); };
  if (process.env.LOCALAPPDATA) addInstallRoot(path.join(process.env.LOCALAPPDATA, 'Programs', 'WorkBuddy'));
  if (process.env.APPDATA) addInstallRoot(path.join(process.env.APPDATA, '..', 'Local', 'Programs', 'WorkBuddy'));
  addInstallRoot(path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'WorkBuddy'));
  if (process.env.ProgramFiles) addInstallRoot(path.join(process.env.ProgramFiles, 'WorkBuddy'));
  if (process.env['ProgramFiles(x86)']) addInstallRoot(path.join(process.env['ProgramFiles(x86)'], 'WorkBuddy'));
  // 有的机器把 AppData 挪到了别的盘（WorkBuddy 装在 D:\AppData\Local\Programs 这类位置）
  for (const drive of ['C', 'D', 'E', 'F', 'G', 'H']) {
    addInstallRoot(`${drive}:\\AppData\\Local\\Programs\\WorkBuddy`);
    addInstallRoot(`${drive}:\\Program Files\\WorkBuddy`);
  }
  for (const root of roots) {
    const found = root.kind === 'custom' ? inspectCustomPath(root.value) : latestUnderVersions(root.value);
    if (found) return { ...found, from: root.kind === 'custom' ? 'env' : 'auto' };
  }
  return null;
}

function resolveCli(cliPath) {
  const custom = String(cliPath || '').trim();
  if (custom) {
    const found = inspectCustomPath(custom);
    return found ? { ...found, from: 'custom' } : null;
  }
  return autoDetectCli();
}

/* ---------------- 配置解析 ---------------- */

// 把设置里的「模型来源」落成真正要传给命令行的一组参数；不完整时抛出能直接给用户看的话
function effective(raw, mainConfig) {
  const rawIsSet = !!(raw && typeof raw === 'object');
  if (!rawIsSet) throw Object.assign(new Error('办公模型还没配置：请到 设置 → API →办公模型里填好并点「测试并保存」'), { status: 400 });
  const s = normalize(raw);
  const cli = resolveCli(s.cliPath);
  if (!cli) {
    throw Object.assign(new Error(s.cliPath
      ? `填的办公模型命令行路径没找到：${s.cliPath}`
      : '没找到本机办公模型自带的命令行：请确认这台电脑装了办公模型，或在「办公模型命令行」里填它的 codebuddy 路径'), { status: 400 });
  }
  const eff = { ...s, cli, baseUrl: '', apiKey: '', model: '' };
  if (s.source === 'main') {
    const m = mainConfig && typeof mainConfig === 'object' ? mainConfig : {};
    if (!m.baseUrl || !m.model) throw Object.assign(new Error('「沿用上面的对话模型 API」需要先把上面的对话模型配好；或者把模型来源改成「办公模型自己的账号」'), { status: 400 });
    if (m.format === 'anthropic') throw Object.assign(new Error('上面的对话模型是 Anthropic 接口，办公模型命令行只支持 OpenAI 兼容的接口（DeepSeek / OpenAI / 通义 / Kimi 等）'), { status: 400 });
    if (!m.apiKey) throw Object.assign(new Error('上面的对话模型没有填 API Key，没法转给办公模型用'), { status: 400 });
    eff.baseUrl = stripSlash(m.baseUrl);
    eff.apiKey = String(m.apiKey);
    eff.model = String(m.model);
  } else if (s.source === 'custom') {
    if (!s.baseUrl) throw Object.assign(new Error('请填写模型接口地址 Base URL'), { status: 400 });
    if (!s.model) throw Object.assign(new Error('请填写模型名称'), { status: 400 });
    eff.baseUrl = s.baseUrl;
    eff.apiKey = s.apiKey;
    eff.model = s.model;
  }
  return eff;
}

function snapshot(raw, mainConfig) {
  const configured = !!(raw && typeof raw === 'object');
  const s = normalize(raw);
  const cli = resolveCli(s.cliPath);
  const main = mainConfig && typeof mainConfig === 'object' ? mainConfig : {};
  let baseUrl = ''; let model = ''; let hasKey = false; let keyHint = '';
  if (s.source === 'main') {
    baseUrl = stripSlash(main.baseUrl); model = str(main.model, 120); hasKey = !!main.apiKey;
    keyHint = hasKey ? `…${String(main.apiKey).slice(-4)}` : '';
  } else if (s.source === 'custom') {
    baseUrl = s.baseUrl; model = s.model; hasKey = !!s.apiKey;
    keyHint = hasKey ? `…${s.apiKey.slice(-4)}` : '';
  }
  return {
    configured,
    ready: configured && !!cli,
    source: s.source,
    cliPath: s.cliPath,
    cliFound: !!cli,
    cliDetected: cli ? cli.script : '',
    cliVersion: cli ? cli.version : '',
    baseUrl,
    model,
    hasKey,
    keyHint,
    workdir: s.workdir,
    allowTools: s.allowTools,
    timeoutMin: s.timeoutMin,
  };
}

/* ---------------- 真正去调用 WorkBuddy 命令行 ---------------- */

function cleanEnv(eff) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    // 不继承外面（比如在 WorkBuddy 终端里启动知远中枢时）带进来的会话变量，免得串到别的会话
    if (/^(CODEBUDDY_|CLAUDE_)/.test(k)) continue;
    env[k] = v;
  }
  env.CODEBUDDY_DISABLE_IDE = '1';
  // WorkBuddy 安装包里只带了精简版无头包（dist/codebuddy-lite-wb.mjs），要告诉入口脚本走它
  env.CODEBUDDY_FORCE_LITE_WB_BUNDLE = '1';
  env.CODEBUDDY_FORCE_HEADLESS_BUNDLE = '1';
  if (eff.baseUrl && eff.apiKey) {
    env.CODEBUDDY_BASE_URL = eff.baseUrl;
    env.CODEBUDDY_API_KEY = eff.apiKey;
  }
  return env;
}

function friendlyMessage(raw) {
  const msg = String(raw || '').replace(/\s+/g, ' ').trim();
  if (/Authentication required|Please use \/login|not logged in|未登录/i.test(msg)) {
    return '办公模型命令行还没登录。两种办法任选：① 在 设置 → API →办公模型里把「模型来源」改成「沿用上面的对话模型 API」或「自己填模型 API」（比如 DeepSeek）；② 在本机终端运行一次办公模型自带的 codebuddy 并输入 /login 登录。';
  }
  if (/Authentication Fails|invalid[\s\S]{0,24}api[\s-]?key|incorrect api key|\b401\b[\s\S]{0,40}(unauthor|key|auth)/i.test(msg)) {
    return `模型服务鉴权失败（401）：API Key 不对，或 Base URL 和 Key 不是同一家。原始信息：${msg.slice(0, 200)}`;
  }
  if (/Insufficient Balance|insufficient[\s_-]*(quota|balance)|余额不足|欠费/i.test(msg)) return `模型账户余额不足：${msg.slice(0, 200)}`;
  if (/Invalid URL|no Route matched|Cannot POST|404 Not Found/i.test(msg)) return `模型接口地址不对（404）：Base URL 要填服务商的根地址（如 https://api.deepseek.com 或 https://api.openai.com/v1）。原始信息：${msg.slice(0, 200)}`;
  if (/fetch config failed|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|socket hang up/i.test(msg)) return `连不上模型服务：${msg.slice(0, 200)}`;
  return msg.slice(0, 600) || '办公模型没有返回内容';
}

// 从命令行输出里取最终结果。实测 WorkBuddy CLI 的 `--output-format json` 会输出一个多行 JSON 数组
// （对话过程 + 最后一条 type=result），老版本 / 别的输出格式则可能是单行 JSON；前面还可能混着别的日志。
function pickResult(stdout) {
  const text = String(stdout || '').trim();
  if (!text) return null;
  const accept = (value) => {
    if (!value || typeof value !== 'object') return null;
    if (Array.isArray(value)) {
      for (let i = value.length - 1; i >= 0; i -= 1) { const hit = accept(value[i]); if (hit) return hit; }
      return null;
    }
    return (value.type === 'result' || 'result' in value) ? value : null;
  };
  const tryParse = (s) => { try { return accept(JSON.parse(s)); } catch { return null; } };
  const whole = tryParse(text);
  if (whole) return whole;
  const arrStart = text.indexOf('['); const arrEnd = text.lastIndexOf(']');
  if (arrStart >= 0 && arrEnd > arrStart) { const hit = tryParse(text.slice(arrStart, arrEnd + 1)); if (hit) return hit; }
  const objStart = text.indexOf('{'); const objEnd = text.lastIndexOf('}');
  if (objStart >= 0 && objEnd > objStart) { const hit = tryParse(text.slice(objStart, objEnd + 1)); if (hit) return hit; }
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (!lines[i].startsWith('{')) continue;
    const hit = tryParse(lines[i]);
    if (hit) return hit;
  }
  return null;
}

/**
 * 调一次 WorkBuddy：把 prompt 从标准输入喂给 `codebuddy -p`，返回它的最终答复。
 * 传了 onEvent 时改用 `--output-format stream-json`（逐行 NDJSON）：过程里每来一条事件（开始、在写什么、
 * 用了什么工具、出结果了）就回调一次，给界面显示「AI 正在干什么」用；最终结果仍从 result 事件里取。
 * @param {object} eff effective() 的结果（带 resolve 好的 cli）
 * @param {{ prompt: string, system?: string, maxTurns?: number, timeoutMs?: number, signal?: AbortSignal, onEvent?: (event: object) => void }} opts
 * @returns {Promise<{ text: string, sessionId: string, durationMs: number, turns: number }>}
 */
function invoke(eff, { prompt, system = '', maxTurns = 0, timeoutMs = 0, signal, onEvent } = {}) {
  return new Promise((resolve, reject) => {
    const text = String(prompt == null ? '' : prompt);
    if (!text.trim()) { reject(new Error('要交给办公模型的任务不能为空')); return; }
    const cwd = eff.workdir && fs.existsSync(eff.workdir) ? eff.workdir : (eff.defaultDir || null);
    if (cwd) { try { fs.mkdirSync(cwd, { recursive: true }); } catch { /* 建不了就用进程当前目录 */ } }
    const streaming = typeof onEvent === 'function';
    const args = [eff.cli.script, '-p', '--output-format', streaming ? 'stream-json' : 'json', '--no-session-persistence'];
    if (eff.model) args.push('--model', eff.model);
    if (system) args.push('--append-system-prompt', String(system).slice(0, 8000));
    if (maxTurns > 0) args.push('--max-turns', String(maxTurns));
    if (eff.allowTools) args.push('-y');

    let child;
    try {
      child = spawn(process.execPath, args, {
        cwd: cwd || process.cwd(),
        env: cleanEnv(eff),
        windowsHide: true,
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    } catch (err) { reject(new Error(`启动办公模型命令行失败：${err.message}`)); return; }

    let out = '';
    let errText = '';
    let settled = false;
    let timedOut = false;
    const limit = timeoutMs > 0 ? timeoutMs : (eff.timeoutMin || DEFAULT_TIMEOUT_MIN) * 60000;
    const killTimer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch { /* 已经退了 */ }
      setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* 已经退了 */ } }, 3000).unref();
    }, limit);
    const onAbort = () => { try { child.kill(); } catch { /* 已经退了 */ } };
    if (signal) {
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    }
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      fn(value);
    };

    // 流式输出：按行解析 NDJSON，每条事件回调给 onEvent（解析失败 / 非 JSON 行忽略，不影响最终结果）
    let lineBuf = '';
    const feedLines = (flush) => {
      if (!streaming) return;
      let idx;
      while ((idx = lineBuf.indexOf('\n')) >= 0) {
        const line = lineBuf.slice(0, idx).trim();
        lineBuf = lineBuf.slice(idx + 1);
        if (!line.startsWith('{')) continue;
        try { onEvent(JSON.parse(line)); } catch { /* 半行或非 JSON 的过程输出，忽略 */ }
      }
      if (flush) {
        const rest = lineBuf.trim();
        lineBuf = '';
        if (rest.startsWith('{')) { try { onEvent(JSON.parse(rest)); } catch { /* 忽略 */ } }
      }
      if (lineBuf.length > 400000) lineBuf = '';
    };
    child.stdout.on('data', (chunk) => {
      const piece = chunk.toString('utf8');
      out += piece;
      if (out.length > OUT_KEEP) out = out.slice(-OUT_KEEP);
      if (streaming) { lineBuf += piece; feedLines(false); }
    });
    child.stderr.on('data', (chunk) => { errText += chunk.toString('utf8'); if (errText.length > 20000) errText = errText.slice(-20000); });
    child.on('error', (err) => finish(reject, new Error(`启动办公模型命令行失败：${err.message}`)));
    child.on('close', (code) => {
      feedLines(true);
      const parsed = pickResult(out);
      if (parsed) {
        const reply = typeof parsed.result === 'string' ? parsed.result : '';
        if (parsed.is_error === true || parsed.subtype === 'error') {
          const detail = reply || errText || `退出码 ${code}`;
          const friendly = friendlyMessage(detail);
          finish(reject, Object.assign(new Error(friendly), { raw: detail }));
          return;
        }
        finish(resolve, {
          text: reply.trim(),
          sessionId: String(parsed.session_id || ''),
          durationMs: Number(parsed.duration_ms) || 0,
          turns: Number(parsed.num_turns) || 0,
        });
        return;
      }
      if (signal && signal.aborted) { finish(reject, Object.assign(new Error('已停止'), { aborted: true })); return; }
      if (timedOut) {
        finish(reject, Object.assign(new Error(`办公模型执行超时（超过 ${Math.max(1, Math.round(limit / 60000))} 分钟），已停掉`), { code: TIMEOUT_CODE }));
        return;
      }
      const raw = String(out || errText || '').trim() || `退出码 ${code}`;
      finish(reject, Object.assign(new Error(friendlyMessage(raw)), { raw }));
    });

    // prompt 走标准输入，避开 Windows 命令行长度上限
    try { child.stdin.end(text, 'utf8'); } catch { /* 写不进去就等它自己报错 */ }
  });
}

// 测试连接：让 WorkBuddy 回两个字，通了才算配好
async function test(eff) {
  const res = await invoke(eff, { prompt: TEST_PROMPT, maxTurns: 1, timeoutMs: TEST_TIMEOUT_MS });
  return res.text || '（办公模型已回复，但没有文字）';
}

function createWorkbuddy({ dataDir }) {
  const defaultDir = dataDir ? path.join(dataDir, 'workspace') : '';
  // 把 defaultDir 填进 eff，供 invoke 在没填工作目录时当 cwd
  const withDefault = (eff) => ({ ...eff, defaultDir: eff.workdir || defaultDir, workdir: eff.workdir || defaultDir });
  return {
    normalize, snapshot, effective, resolveCli, autoDetectCli,
    async run(eff, opts) { return invoke(withDefault(eff), opts); },
    async test(eff) { return test(withDefault(eff)); },
  };
}

module.exports = { createWorkbuddy, normalize, snapshot, effective, resolveCli, autoDetectCli, invoke, DEFAULT_TIMEOUT_MIN, MAX_TIMEOUT_MIN };
