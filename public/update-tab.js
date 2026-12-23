// 设置里的“更新”页（知远定制版）：只检查 GitHub 上有没有新版本并提示，不下载、不替换文件。
// 官方包不含智能中枢 HUB / 办公模型桥 / AI 额度 / 在线查看器等定制，一键覆盖会让它们消失；
// 要升级请按 README 在 zhiyuan 分支手动合并上游、跑完测试后重新打包。后端 POST /hub/update 也会一律拒绝。
const $ = (id) => document.getElementById(id);
const el = (tag, text, cls) => { const e = document.createElement(tag); if (text !== undefined) e.textContent = text; if (cls) e.className = cls; return e; };

async function hub(path) {
  const res = await fetch(path, { cache: 'no-store' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败 ${res.status}`);
  return data;
}
const day = (iso) => { try { return new Date(iso).toLocaleDateString('zh-CN'); } catch { return ''; } };

export function initUpdateTab() {
  const page = $('page-update');
  const tab = $('tab-update');
  if (!page || !tab) return;

  const status = el('p', '', 'hint');
  const versions = el('b', '版本');
  const checkBtn = el('button', '检查更新', 'qbtn');
  checkBtn.type = 'button';
  const pageLink = el('a', '查看发布页', 'qbtn');
  pageLink.target = '_blank';
  pageLink.rel = 'noopener noreferrer';
  pageLink.hidden = true;
  const notesBox = el('section', undefined, 'pref-group');
  const notesHead = el('h3', '更新说明');
  const notes = el('div', '', 'update-notes');
  notesBox.append(notesHead, el('div', undefined, 'pref-card')); notesBox.lastChild.append(notes);
  notesBox.hidden = true;

  const group = el('section', undefined, 'pref-group');
  const card = el('div', undefined, 'pref-card');
  const row = el('div', undefined, 'pref');
  const text = el('div', undefined, 'pref-text');
  text.append(versions, status);
  const actions = el('div', undefined, 'pref-actions');
  actions.append(checkBtn, pageLink);
  row.append(text, actions);
  const foot = el('div', undefined, 'pref');
  foot.append(el('p', '知远定制版：这里只检查 GitHub 上有没有新版本并提示，不会下载或替换程序文件——官方包一键更新会覆盖中枢 / 办公模型等定制功能。看到新版本后，请按 README 在 zhiyuan 分支合并上游、跑完测试再重新打包。只查询版本信息，不动 data/ 里的记忆与设置；国内网络可在启动前设置 HTTPS_PROXY 或 GITHUB_MIRROR。', 'hint'));
  card.append(row, foot);
  group.append(el('h3', '版本检查（只提示）'), card);
  page.append(group, notesBox);

  let info = null;
  function show(r) {
    info = r;
    const pub = r.publishedAt ? `（${day(r.publishedAt)} 发布）` : '';
    versions.textContent = r.latest ? `当前 v${r.current} · GitHub 上最新 v${r.latest}` : `当前 v${r.current}`;
    if (r.error) {
      status.textContent = `查不到新版本：${r.error}（如在国内网络环境，可在启动前设置 HTTPS_PROXY 或直接去 GitHub 查看。）`;
    } else if (r.available) {
      status.textContent = `发现新版本 v${r.latest}${pub}。${r.notice || '这是知远定制版：只提示新版本，不执行一键更新。'}`;
    } else {
      status.textContent = '已经是最新的了。';
    }
    pageLink.href = r.page || 'https://github.com/mooxy3/xuqiongshu/releases';
    if (r.available) {
      pageLink.textContent = '查看发布页';
      pageLink.hidden = false;
    } else if (r.error) {
      pageLink.textContent = '去 GitHub 查看';
      pageLink.hidden = false;
    } else {
      pageLink.hidden = true;
    }
    tab.classList.toggle('has-update', !!r.available);
    notesBox.hidden = !(r.notes && (r.available || r.latest === r.current));
    notesHead.textContent = r.available ? `v${r.latest} 的更新说明` : `v${r.latest} 的更新说明（你现在用的就是这一版）`;
    notes.textContent = r.notes || '';
  }
  async function check(force) {
    checkBtn.disabled = true;
    status.textContent = '正在问 GitHub……';
    try { show(await hub(force ? '/hub/update/check' : '/hub/update')); } catch (err) {
      status.textContent = `查不到新版本：${err.message}`;
      pageLink.href = 'https://github.com/mooxy3/xuqiongshu/releases';
      pageLink.textContent = '去 GitHub 查看';
      pageLink.hidden = false;
    } finally { checkBtn.disabled = false; }
  }
  checkBtn.onclick = () => check(true);
  // 一打开页面就悄悄看一次（服务器那边十分钟内只真的问一次 GitHub）；有新版本时“更新”那一页标个红点
  check(false);
  tab.addEventListener('click', () => { if (!info) check(false); });
}
