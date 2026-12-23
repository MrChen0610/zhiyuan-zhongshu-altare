// 知远中枢 · 原「智能中枢 / 智能体」模块（原生版，只读知远中枢自己的数据）
// 已按左侧栏归位，不再共用一个二级页签条：
//   总览 → 09 智能中枢；记忆管理 → 13 记忆；
//   AI 自学习 → 08 设置 → 自学习；智能工具 → 10 工具；诊断与建议 → 11 诊断；每周报告 → 12 周报。
// 数据来自 /api/hub（src/hub.js）、/api/graph、/api/source/:id；写操作只有「忘掉这条」「整理记忆」「技能开关」。

/* ---------------- 页面内确认框 ----------------
   替代浏览器自带的 confirm（原生弹窗顶着「127.0.0.1:7788 显示」，和整站风格对不上）。
   用 <dialog> 做成和设置页一样的标题栏 + 正文 + 取消 / 确定，支持 Esc 与点遮罩取消。 */
let askDlg = null;
function askConfirm({ title = '请确认', text = '', ok = '确定', cancel = '取消', danger = false } = {}) {
  return new Promise((resolve) => {
    if (!askDlg) {
      askDlg = document.createElement('dialog');
      askDlg.className = 'ask';
      askDlg.setAttribute('aria-labelledby', 'askDlgTitle');
      askDlg.innerHTML = `<div class="pnl-h dlg-h"><span class="code">ASK</span><h2 class="t" id="askDlgTitle"><span class="en">CONFIRM</span>/ <span data-ask-title>请确认</span></h2></div>
        <p class="ask-text" data-ask-text></p>
        <div class="ask-actions"><button type="button" class="qbtn" data-ask-cancel><b>取消</b></button><button type="button" class="qbtn on" data-ask-ok><b>确定</b></button></div>`;
      document.body.append(askDlg);
      askDlg.addEventListener('click', (e) => {
        if (e.target === askDlg) { askDlg._done(false); return; }
        const b = e.target.closest ? e.target.closest('button') : null;
        if (!b) return;
        if (b.hasAttribute('data-ask-ok')) askDlg._done(true);
        else if (b.hasAttribute('data-ask-cancel')) askDlg._done(false);
      });
      askDlg.addEventListener('cancel', (e) => { e.preventDefault(); askDlg._done(false); });
      askDlg.addEventListener('close', () => { if (askDlg._done) askDlg._done(false); });
    }
    const okBtn = askDlg.querySelector('[data-ask-ok]');
    const cancelBtn = askDlg.querySelector('[data-ask-cancel]');
    askDlg.querySelector('[data-ask-title]').textContent = title;
    askDlg.querySelector('[data-ask-text]').textContent = text;
    okBtn.querySelector('b').textContent = ok;
    cancelBtn.querySelector('b').textContent = cancel;
    okBtn.className = danger ? 'qbtn danger' : 'qbtn on';
    let settled = false;
    askDlg._done = (val) => {
      if (settled) return;
      settled = true;
      if (askDlg.open) askDlg.close();
      resolve(val);
    };
    if (!askDlg.open) askDlg.showModal();
    cancelBtn.focus();
  });
}

export function setupHub({ api, ask, go }) {
  const esc = (value) => String(value == null ? '' : value)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const $ = (sel, r) => (r || document).querySelector(sel);
  const $$ = (sel, r) => Array.from((r || document).querySelectorAll(sel));
  const fmt = (n) => {
    n = Number(n) || 0;
    if (Math.abs(n) < 1000) return String(Math.round(n));
    if (Math.abs(n) < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 2 : 1)}k`;
    return `${(n / 1e6).toFixed(2)}M`;
  };
  const costText = (c) => (c == null ? '—' : `¥${c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`);
  const pct = (v) => `${Math.max(0, Math.min(100, Math.round((Number(v) || 0) * 100)))}%`;
  const dateShort = (date) => String(date || '').slice(5);
  const dayLabel = (date) => {
    const d = String(date || '');
    const wd = ['日', '一', '二', '三', '四', '五', '六'];
    const t = new Date(`${d}T00:00:00`);
    return Number.isNaN(t.getTime()) ? d : `周${wd[t.getDay()]}`;
  };
  const timeText = (at) => {
    const d = new Date(Number(at) || 0);
    if (!Number(at)) return '';
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getMonth() + 1}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const ago = (at) => {
    const ms = Date.now() - Number(at || 0);
    if (!Number(at)) return '';
    if (ms < 60000) return '刚刚';
    if (ms < 3600000) return `${Math.floor(ms / 60000)} 分钟前`;
    if (ms < 86400000) return `${Math.floor(ms / 3600000)} 小时前`;
    return `${Math.floor(ms / 86400000)} 天前`;
  };

  const QUICK = [
    '这个工作台一共有哪些业务模块？',
    '当前有哪些项目正在推进？',
    '今天有哪些待办和需要跟进的事项？',
    '给我一份本周工作台使用概览',
  ];
  // 智能协助台卡片里的常用协助场景（点击即发给知远中枢对话）
  const ASSIST_PRESETS = [
    '帮我写一份本周工作简报',
    '起草一份给甲方的进度说明',
    '把一份合同条款提炼成要点',
    '整理一份会议纪要模板',
  ];
  const KIND_LABEL = {
    lesson: '心得', belief: '信念', gap: '空缺', self: '自我',
  };
  const JOURNAL_LABEL = {
    wrote: '在本子上写了', drew: '画了', slept: '睡了一觉', remembered: '记住了', practiced: '刻意练了',
    learned: '学到了', believed: '看法', did: '做了', agency: '发现', meta: '察觉', put: '放到手边',
    cleared: '从手边拿走', looked: '上网', saw: '看到', missed: '想到了用户', due: '到点了', felt: '感到',
    progress: '接着做', thought: '想到',
  };

  let pendingMem = ''; // 从诊断等页面跳过来时要展开的记忆 id
  let report = null;
  let reportAt = 0;
  let graph = null;
  let graphAt = 0;
  let graphLoading = null;
  let loading = false;
  let error = '';
  let notice = '';
  let noticeTimer = null;
  let toolboxSub = 'formula';
  let memState = { q: '', region: '', kind: '', mk: '', sort: 'reads', limit: 60, open: '', detail: null, search: null, searching: false };
  let weeklyCopy = '';
  let ovExtras = { skills: null, skillsErr: '', at: 0, loading: null };
  let memProfile = null; // 记忆画像（/api/memory/profile）
  let memProfileAt = 0;
  let memProfileLoading = null;
  let memSearchTimer = 0;

  const mounts = {}; // 模块 → { root, body, notice, pill }
  const rendered = new Set(); // 已经渲染过的模块（刷新时按它重绘）
  const NEED_GRAPH = new Set(['memory', 'advisor', 'learning']);

  /* ---------------- 静态骨架：每个模块挂在自己的视图里 ---------------- */
  const PANEL_SPECS = {
    overview: { id: 'hubPanel', code: 'HUB-13', name: '中枢', en: 'HUB', sub: '产品矩阵总览 · 知远中枢 · 智能协助台 · 项目协同台 · 官网后台', pill: true, refresh: true },
    toolbox: { id: 'toolsPanel', code: 'TOOL-14', name: '智能工具', en: 'TOOLBOX', sub: '公式助手 · 文本摘要 · 表格转换 · 数据导出', pill: false, refresh: false },
    advisor: { id: 'advisorPanel', code: 'ADV-15', name: '诊断与建议', en: 'ADVISOR', sub: '记忆、用量、学习与状态的体检与建议', pill: true, refresh: true },
    weekly: { id: 'weeklyPanel', code: 'WKL-16', name: '每周报告', en: 'WEEKLY REPORT', sub: '最近 7 天使用、用量费用与经历流', pill: true, refresh: true },
    memory: { id: 'memoryPanel', code: 'MEM-17', name: '记忆管理', en: 'MEMORY', sub: '搜索、筛选、查看、忘掉、整理睡眠', pill: true, refresh: true },
  };
  for (const [name, spec] of Object.entries(PANEL_SPECS)) {
    const root = document.getElementById(spec.id);
    if (!root) continue;
    root.classList.add('hub-panel');
    root.innerHTML = `
      <div class="hub-shell">
        <header class="hub-top">
          <div class="hub-title">
            <span class="code">${spec.code}</span>
            <span class="hub-name">${spec.name} <em>${spec.en}</em></span>
            <span class="hub-sub">${esc(spec.sub)}</span>
          </div>
          <div class="hub-top-right">
            ${spec.pill ? '<span class="hub-pill" data-hub-pill></span>' : ''}
            ${spec.refresh ? '<button type="button" class="qbtn" data-hub-refresh title="重新汇总记忆、用量与经历数据"><b>刷新</b></button>' : ''}
          </div>
        </header>
        <div class="hub-notice" data-hub-notice hidden></div>
        <div class="hub-body" data-hub-body></div>
      </div>`;
    mounts[name] = {
      root,
      body: root.querySelector('[data-hub-body]'),
      notice: root.querySelector('[data-hub-notice]'),
      pill: root.querySelector('[data-hub-pill]'),
    };
  }
  // 08 设置 → 自学习
  const learnRoot = document.getElementById('prefLearning');
  if (learnRoot) {
    learnRoot.innerHTML = `<div class="hub-notice" data-hub-notice hidden></div><div data-hub-body></div>`;
    mounts.learning = { root: learnRoot, body: learnRoot.querySelector('[data-hub-body]'), notice: learnRoot.querySelector('[data-hub-notice]'), pill: null };
  }

  function mountOf(mod) {
    return mounts[mod];
  }
  function active(mod) {
    return !!mounts[mod];
  }
  function say(text) {
    notice = text || '';
    for (const m of Object.values(mounts)) {
      if (!m.notice) continue;
      m.notice.textContent = notice;
      m.notice.hidden = !notice;
    }
    clearTimeout(noticeTimer);
    if (notice) noticeTimer = setTimeout(() => { for (const m of Object.values(mounts)) if (m.notice) m.notice.hidden = true; }, 7000);
  }
  function fail(err, mod) {
    error = (err && err.message) || '加载失败';
    if (mod && active(mod)) renderModule(mod);
  }

  async function loadReport(force) {
    if (!force && report && Date.now() - reportAt < 15000) return report;
    loading = true;
    try {
      report = await api('/api/hub');
      reportAt = Date.now();
      error = '';
    } finally {
      loading = false;
    }
    return report;
  }
  async function loadGraph(force) {
    if (!force && graph && Date.now() - graphAt < 15000) return graph;
    if (graphLoading) return graphLoading;
    graphLoading = api('/api/graph').then((g) => {
      graph = g;
      graphAt = Date.now();
      graphLoading = null;
      return g;
    }).catch((err) => { graphLoading = null; throw err; });
    return graphLoading;
  }
  function refresh(force) {
    if (force) {
      ovExtras = { skills: null, skillsErr: '', at: 0, loading: null };
      memProfile = null; memProfileAt = 0; memProfileLoading = null;
    }
    return Promise.all([loadReport(true), loadGraph(true).catch(() => null)])
      .then(() => {
        for (const mod of Array.from(rendered)) renderModule(mod);
      })
      .catch((err) => { say(err.message || '刷新失败'); });
  }

  /* ---------------- 渲染入口：按模块渲染到各自的挂载点 ---------------- */
  function renderModule(mod) {
    const m = mountOf(mod);
    if (!m || !m.body) return;
    const body = m.body;
    if (m.pill) {
      const p = report && report.profile;
      m.pill.textContent = p ? (p.ready ? `MODEL · ${p.model}` : '未配置模型') : '加载中…';
      m.pill.classList.toggle('off', !!(p && !p.ready));
    }
    if (mod === 'toolbox') { renderToolbox(body); return; }
    if (!report) {
      body.innerHTML = error
        ? `<div class="hub-empty"><b>汇总数据没取到</b><span>${esc(error)}</span><button type="button" class="qbtn" data-hub-act="reload"><b>重试</b></button></div>`
        : `<div class="hub-empty"><b>正在汇总…</b><span>记忆、用量与经历流</span></div>`;
      return;
    }
    if (NEED_GRAPH.has(mod) && !graph) {
      body.innerHTML = `<div class="hub-empty"><b>正在读取记忆图谱…</b><span>神经元与隧道</span></div>`;
      loadGraph().then(() => { if (report && active(mod)) renderModule(mod); }).catch((err) => {
        if (!active(mod)) return;
        body.innerHTML = `<div class="hub-empty"><b>记忆图谱读取失败</b><span>${esc(err.message || '')}</span><button type="button" class="qbtn" data-hub-act="reload"><b>重试</b></button></div>`;
      });
      return;
    }
    rendered.add(mod);
    if (mod === 'overview') renderOverview(body);
    else if (mod === 'memory') {
      renderMemory(body);
      if (pendingMem) { const id = pendingMem; pendingMem = ''; openMem(id); }
    }
    else if (mod === 'advisor') renderAdvisor(body);
    else if (mod === 'weekly') renderWeekly(body);
    else if (mod === 'learning') renderLearning(body);
  }
  function show(mod) {
    if (!mountOf(mod)) return;
    if (mod === 'toolbox') { renderModule(mod); return; }
    if (!report) {
      renderModule(mod);
      loadReport()
        .then(() => (NEED_GRAPH.has(mod) ? loadGraph() : null))
        .then(() => { if (report && active(mod)) renderModule(mod); })
        .catch((err) => { fail(err, mod); });
      return;
    }
    renderModule(mod);
    if (NEED_GRAPH.has(mod) && !graph) return; // renderModule 已经去读图谱了
    if (Date.now() - reportAt > 15000) loadReport().then(() => { if (active(mod)) renderModule(mod); }).catch(() => {});
  }
  function openMemory(openId) {
    if (openId) pendingMem = String(openId);
    show('memory');
  }

  /* ---------------- 1) 总览 ---------------- */
  function journalHtml(list) {
    if (!list || !list.length) return `<p class="hub-hint">这周还没有记下什么经历。</p>`;
    return list.map((e) => `<div class="hub-jrow"><time>${esc(timeText(e.at))}</time><span class="hub-jk">${esc(JOURNAL_LABEL[e.kind] || e.kind)}</span><span class="hub-jt">${esc(e.text)}</span></div>`).join('');
  }
  /* 智能中枢 · 技能目录（/api/skills） */
  function ensureOverviewExtras(force) {
    if (!force && ovExtras.at && Date.now() - ovExtras.at < 15000) return Promise.resolve(ovExtras);
    if (ovExtras.loading) return ovExtras.loading;
    ovExtras.loading = api('/api/skills')
      .then((r) => ({ ok: true, skills: (r && r.skills) || [] }))
      .catch((e) => ({ ok: false, error: (e && e.message) || '技能目录读取失败' }))
      .then((s) => {
        ovExtras.skills = s.ok ? s.skills : null;
        ovExtras.skillsErr = s.ok ? '' : s.error;
        ovExtras.at = Date.now();
        ovExtras.loading = null;
        return ovExtras;
      });
    return ovExtras.loading;
  }
  function skillsInnerHtml() {
    if (ovExtras.skillsErr) return `<p class="hub-hint">技能目录读取失败：${esc(ovExtras.skillsErr)}</p>`;
    if (!ovExtras.skills) return `<p class="hub-hint">正在读取技能目录…</p>`;
    if (!ovExtras.skills.length) return `<p class="hub-hint">知远中枢当前没有可用技能。</p>`;
    return `<div class="hub-skill-list">${ovExtras.skills.map((s) => `<div class="hub-skill-item${s.on ? ' on' : ''}"><b>${esc(s.name || s.id)}</b><small>${esc(s.desc || '')}</small><em>${s.on ? '已开' : '关闭'}</em></div>`).join('')}</div>`;
  }
  function paintOverviewExtras() {
    const sk = $('#hubSkillCatalog');
    if (sk) sk.innerHTML = skillsInnerHtml();
    const cnt = $('[data-hub-sk-count]');
    if (cnt) {
      if (ovExtras.skillsErr) cnt.textContent = '读取失败';
      else if (!ovExtras.skills) cnt.textContent = '读取中…';
      else cnt.textContent = `已开 ${ovExtras.skills.filter((s) => s.on).length} / 共 ${ovExtras.skills.length}`;
    }
  }
  function renderOverview(body) {
    const h = report;
    const m = h.memory;
    const t = h.activity.totals;
    const p = h.profile;
    // 知远接入自检：三态文案 + 颜色（数据来自 /api/hub 的 zhiyuanLink，无额外请求）
    const zy = h.zhiyuanLink || {};
    const zyState = zy.status || (zy.connected ? 'connected' : 'unknown');
    const zyView = {
      connected: { cls: 'live', text: '已接入 · 同一颗大脑', foot: '链路正常：本机模型 → 工作台 8099 → /api/xqs 反代已连通' },
      'model-missing': { cls: 'off', text: '待配置模型', foot: '知远中枢尚未配置模型：到「设置 → API」填好接口地址与模型再接入' },
      'workbench-offline': { cls: 'off', text: '工作台离线', foot: '没探测到知远工作台（8099）：确认 docker compose 已启动后再看' },
      'proxy-missing': { cls: 'off', text: '反代未连通', foot: '工作台在线但 /api/xqs 反代不通：确认 nginx 已加载反代并指向本机 127.0.0.1:7788' },
      unknown: { cls: 'wip', text: '接入状态未知', foot: '自检数据不可用，点右上「刷新」重试' },
    }[zyState] || { cls: 'wip', text: '接入状态未知', foot: '' };
    const zyDetail = zy.summary ? `<span class="hub-foot" title="${esc(zy.summary)}">最近自检 ${timeText(zy.at)}${zy.hint ? ' · ' + esc(zy.hint) : ''}</span>` : '';
    // 官网后台 = 现有独立应用 admin/site-admin.html（入口与在线状态来自 zhiyuanLink.siteAdmin）
    const sa = zy.siteAdmin || {};
    const saOn = !!sa.online;
    const saUrl = sa.url || 'http://localhost:8099/admin/site-admin.html';
    const saHome = sa.home || 'http://localhost:8099/website/index.html';
    // 智能协助台：把日常事务一句话交给知远中枢去办
    const skillsOn = (h.learning.skills || []).filter((s) => s.on).length;
    // 今日一览：今天它做了什么（/api/hub 的 today / deskItems / schedule / meaning）
    const td = h.today || {};
    const desks = h.deskItems || [];
    const sched = h.schedule || [];
    const mean = h.meaning || {};
    const q = h.quota || {};
    const cur = q && q.currency && !/^CNY$/i.test(String(q.currency)) ? `${q.currency} ` : '¥';
    const balText = q && q.available && q.totalBalance != null ? `${cur}${(Number(q.totalBalance) || 0).toFixed(2)}` : '';
    const balLow = balText && Number(q.totalBalance) < 10;
    const moodLine = [
      h.psyche && h.psyche.moodText ? `此刻心境：${esc(h.psyche.moodText)}` : '',
      h.clock && h.clock.awake ? `醒着 ${esc(h.clock.awake)}` : '',
      h.clock && h.clock.tired ? '有点困' : '',
    ].filter(Boolean).join(' · ');
    body.innerHTML = `
      <div class="hub-overview">
        <section class="hub-hero">
          <div class="hub-hero-main">
            <span class="hub-eyebrow">INTELLIGENT HUB</span>
            <h3>不预设性格、按真实时间生长记忆的 AI 伙伴序列</h3>
            <p><b>知远中枢</b>是本机的 AI 伙伴，会自己长记忆；<b>智能协助台</b>把写材料、查资料、理待办这类事一句话交给 AI 去办；<b>项目协同台</b>把工作台的全部业务模块、项目与台账装进上下文；<b>官网后台</b>管理站点内容、发布上线、留言简历与注册用户。四者同属中枢产品矩阵。</p>
          </div>
          <div class="hub-hero-stats">
            <div><b>${m.sources}</b><span>神经元</span></div>
            <div><b>${m.tunnels}</b><span>隧道</span></div>
            <div><b>${m.forgotten}</b><span>已遗忘</span></div>
            <div><b>${t.chat}</b><span>7 天对话</span></div>
          </div>
        </section>
        <section class="hub-cockpit">
          <div class="hub-panel-h"><h4>今日一览</h4><span>${esc(td.date || '')} · 今天它做了什么 · 实时汇总</span></div>
          <div class="hub-cpit-stats">
            <div><b>${Number(td.chat) || 0}</b><span>今日对话</span></div>
            <div><b>${Number(td.events) || 0}</b><span>今日经历</span></div>
            <div><b>${(Number(td.made) || 0) + (Number(td.files) || 0)}</b><span>今日交付与资料</span></div>
            <div><b>${costText(td.cost)}</b><span>今日模型花费</span></div>
          </div>
          <div class="hub-cpit-cols">
            <div class="hub-cpit-col">
              <div class="hub-side-lab">手边放着的事 · ${desks.length}</div>
              ${desks.length
                ? desks.map((d) => `<div class="hub-cpit-row"><b>${esc(d.text || '')}</b><small>${esc(d.ago || '')}${d.promised ? ' · 答应过' : ''}</small></div>`).join('')
                : '<p class="hub-hint">手边没有挂着的事。</p>'}
            </div>
            <div class="hub-cpit-col">
              <div class="hub-side-lab">定好的事 · ${Number(h.scheduleTotal != null ? h.scheduleTotal : sched.length)}</div>
              ${sched.length
                ? sched.map((s) => `<div class="hub-cpit-row"><b>${esc(s.what || '')}</b><small>${esc(s.when || '')}${s.repeat ? ` · ${esc(s.repeat)}` : ''}${s.task ? ' · 要做' : ''}</small></div>`).join('')
                : '<p class="hub-hint">还没有定好的事；在对话里说“明早八点提醒我…”它会自己定。</p>'}
            </div>
            <div class="hub-cpit-col">
              <div class="hub-side-lab">状态体检</div>
              <div class="hub-cpit-checks">
                <span class="${p.ready ? 'ok' : 'off'}">模型 ${p.ready ? esc(p.model || '') : '未配置'}</span>
                <span class="${mean.ready ? 'ok' : 'off'}">语义检索 ${mean.ready ? `向量 ${Number(mean.vectors) || 0} 条` : '未就绪'}</span>
                <span class="${zyState === 'connected' ? 'ok' : 'off'}">接入 ${esc(zyView.text)}</span>
                <span class="${balText ? (balLow ? 'off' : 'ok') : 'off'}">余额 ${balText || '未读取'}</span>
              </div>
              ${moodLine ? `<p class="hub-hint">${moodLine}</p>` : ''}
            </div>
          </div>
        </section>
        <div class="hub-cards">
          <article class="hub-card">
            <header class="hub-card-h">
              <span class="hub-emblem">枢</span>
              <div>
                <span class="hub-status ${p.ready ? 'live' : 'off'}">${p.ready ? '运行中' : '待配置模型'}</span>
                <h3>知远中枢 <em>ZHIYUANZHONGSHU</em></h3>
                <p>本机 AI 伙伴：会自己长记忆，每件事是一个神经元，常一起想起的事之间长出隧道；会困、会睡，睡觉时整理定型。</p>
              </div>
            </header>
            <div class="hub-kpis">
              <div><b>${m.sources}</b><span>神经元</span></div>
              <div><b>${m.tunnels}</b><span>隧道</span></div>
              <div><b>${pct(m.clarity)}</b><span>平均清晰度</span></div>
              <div><b>${esc(p.model || '—')}</b><span>模型</span></div>
            </div>
            <div class="hub-actions">
              <button type="button" class="qbtn on" data-hub-goto="chat"><b>去对话</b></button>
              <button type="button" class="qbtn" data-hub-goto="brain"><b>脑图</b></button>
              <span class="hub-foot">版本 v${esc(h.version || '–')} · 数据都在本机</span>
            </div>
          </article>
          <article class="hub-card hub-card-assist" title="点卡片快速提问">
            <header class="hub-card-h">
              <span class="hub-emblem alt">助</span>
              <div>
                <span class="hub-status ${p.ready ? 'live' : 'off'}">${p.ready ? '随时待命 · 智能协助台' : '待配置模型'}</span>
                <h3>智能协助台 <em>ASSIST DESK</em></h3>
                <p>有事直接说，AI 帮你办：写材料、查资料、理待办、算数据。一句话说清要做什么，就交给本机知远中枢调度已开的技能去完成，不用先想好用哪个功能。</p>
              </div>
            </header>
            <div class="hub-kpis">
              <div><b>${skillsOn}</b><span>已开技能</span></div>
              <div><b>${t.chat}</b><span>7 天对话</span></div>
              <div><b>${t.events}</b><span>经历流事件</span></div>
              <div><b>${h.files.made}</b><span>已交付文件</span></div>
            </div>
            <div class="hub-assist-chips">
              ${ASSIST_PRESETS.map((q) => `<button type="button" class="hub-chip" data-hub-ask="${esc(q)}">${esc(q)}</button>`).join('')}
            </div>
            <div class="hub-actions">
              <button type="button" class="qbtn" data-hub-goto="tools"><b>智能工具</b></button>
              <span class="hub-foot">${p.ready ? '对话由本机知远中枢驱动 · 只依据真实资料作答' : '先到「设置 → API」填好接口地址与模型'}</span>
            </div>
          </article>
          <article class="hub-card">
            <header class="hub-card-h">
              <span class="hub-emblem alt">台</span>
              <div>
                <span class="hub-status ${zyView.cls}">${zyView.text}</span>
                <h3>项目协同台 <em>PROJECT WORKBENCH</em></h3>
                <p>知远办公的项目协同工作台：全部业务模块、项目与台账装进上下文，点工作台右下角的「知远 AI 助手」即可对话，只依据工作台真实数据作答；对话通道就是本机知远中枢。</p>
              </div>
            </header>
            <div class="hub-kpis">
              <div><b>${h.notebook}</b><span>图书馆书目</span></div>
              <div><b>${h.files.made}</b><span>交付文件</span></div>
              <div><b>${h.files.library}</b><span>资料库</span></div>
              <div><b>${skillsOn}</b><span>已开技能</span></div>
            </div>
            <div class="hub-actions">
              <a class="qbtn hub-a" href="http://localhost:8099/workbench/workbench.html" target="_blank" rel="noopener"><b>打开项目协同台</b></a>
              <button type="button" class="qbtn" data-hub-act="zy-recheck" title="立即重新检查接入链路"><b>重新检查</b></button>
              <span class="hub-foot">${zyView.foot}</span>
              ${zyDetail}
            </div>
          </article>
          <article class="hub-card">
            <header class="hub-card-h">
              <span class="hub-emblem">京</span>
              <div>
                <span class="hub-status ${saOn ? 'live' : 'off'}">${saOn ? '已上线 · 官网后台' : '官网后台离线'}</span>
                <h3>官网后台 <em>SITE ADMIN</em></h3>
                <p>知远建设集团官网的后台：站点信息、首页版块、子页面、导航栏目、单页与轮播、媒体库，发布上线与回滚，以及官网留言、应聘简历、注册用户，都在这里一处管理。</p>
              </div>
            </header>
            <div class="hub-kpis">
              <div><b>${saOn ? '在线' : '离线'}</b><span>后台状态</span></div>
              <div><b>${esc(sa.status ? ('HTTP ' + sa.status) : '—')}</b><span>探测响应</span></div>
              <div><b>14</b><span>管理页签</span></div>
            </div>
            <div class="hub-actions">
              <a class="qbtn hub-a" href="${esc(saUrl)}" target="_blank" rel="noopener"><b>打开官网后台</b></a>
              <a class="qbtn hub-a" href="${esc(saHome)}" target="_blank" rel="noopener"><b>打开知远官网</b></a>
              <span class="hub-foot">${saOn ? '站点内容 · 发布上线 · 留言简历 · 注册用户' : '没探测到官网后台（8099）：确认工作台 docker compose 已启动后再打开'}</span>
            </div>
          </article>
        </div>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>技能目录</h4><span>来自 /api/skills · <b data-hub-sk-count>读取中…</b></span><button type="button" class="qbtn hub-x" data-hub-goto="learning"><b>去技能开关</b></button></div>
          <div id="hubSkillCatalog">${skillsInnerHtml()}</div>
        </section>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>快捷提问</h4><span>点击即发给知远中枢对话</span></div>
          <div class="hub-quick">
            ${QUICK.map((q) => `<button type="button" class="hub-qbtn" data-hub-ask="${esc(q)}"><span>${esc(q)}</span><em>发送 →</em></button>`).join('')}
          </div>
        </section>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>最近经历</h4><span>近 7 天 · 它自己记下的事</span></div>
          <div class="hub-journal">${journalHtml((h.journal || []).slice(0, 8))}</div>
        </section>
      </div>`;
    paintOverviewExtras();
    ensureOverviewExtras().then(paintOverviewExtras);
  }

  /* ---------------- 2) 智能工具 ---------------- */
  const FORMULA_TEMPLATES = [
    { cat: '经营指标', items: [
      { label: '回款率', formula: '=已回款金额/合同总金额', note: '=B2/B3，结果格式设为百分比' },
      { label: '利润率', formula: '=(收入-成本-费用)/收入', note: '=(B2-B3-B4)/B2' },
      { label: '产值完成率', formula: '=实际完成产值/计划产值', note: '=B2/B3' },
      { label: '成本偏差率', formula: '=(实际成本-目标成本)/目标成本', note: '=(B2-B3)/B3' },
    ] },
    { cat: '进度工期', items: [
      { label: '工期进度', formula: '=已完成工期/总工期', note: '=B2/B3，跨年项目注意日期差' },
      { label: '剩余天数', formula: '=DATEDIF(今天,竣工日,"d")', note: '=DATEDIF(TODAY(),B2,"d")' },
      { label: '逾期天数', formula: '=MAX(0,今天-计划完成日)', note: '=MAX(0,TODAY()-B2)' },
    ] },
    { cat: '成本造价', items: [
      { label: '材料损耗率', formula: '=(领用-实耗)/领用', note: '=(B2-B3)/B2' },
      { label: '单方造价', formula: '=总造价/建筑面积', note: '=B2/B3' },
      { label: '人材机占比', formula: '=人工费/总成本', note: '=B2/B3，可分别算人/材/机' },
    ] },
    { cat: '考勤人事', items: [
      { label: '出勤率', formula: '=实际出勤天数/应出勤天数', note: '=B2/B3' },
      { label: '工龄', formula: '=DATEDIF(入职日,今天,"y")', note: '=DATEDIF(B2,TODAY(),"y")' },
      { label: '人均产值', formula: '=总产值/在岗人数', note: '=B2/B3' },
    ] },
    { cat: '条件判断', items: [
      { label: '进度等级', formula: '=IF(进度>=90%,"优秀",IF(进度>=70%,"正常","滞后"))', note: '=IF(B2>=0.9,"优秀",IF(B2>=0.7,"正常","滞后"))' },
      { label: '超预算预警', formula: '=IF(实际>预算,"超支",IF(实际>预算*0.9,"预警","正常"))', note: '=IF(B2>B3,"超支",IF(B2>B3*0.9,"预警","正常"))' },
      { label: '跨表求和', formula: '=SUMIF(明细表!B:B,项目名,明细表!C:C)', note: '=SUMIF(明细!B:B,A2,明细!C:C)' },
    ] },
  ];
  const FUNC_DICT = [
    { key: /SUM\s*\(/i, name: 'SUM', desc: '求和：对指定区域的所有数值相加' },
    { key: /SUMIF\s*\(/i, name: 'SUMIF', desc: '条件求和：对满足条件的单元格求和' },
    { key: /SUMIFS\s*\(/i, name: 'SUMIFS', desc: '多条件求和：对满足多个条件的单元格求和' },
    { key: /AVERAGE\s*\(/i, name: 'AVERAGE', desc: '平均值：计算一组数值的算术平均' },
    { key: /COUNT\s*\(/i, name: 'COUNT', desc: '计数：统计数值单元格的个数' },
    { key: /COUNTIF\s*\(/i, name: 'COUNTIF', desc: '条件计数：统计满足条件的单元格个数' },
    { key: /IF\s*\(/i, name: 'IF', desc: '条件判断：根据条件返回不同的值' },
    { key: /IFS\s*\(/i, name: 'IFS', desc: '多条件判断：依次判断多个条件' },
    { key: /MAX\s*\(/i, name: 'MAX', desc: '最大值：返回一组数值中的最大值' },
    { key: /MIN\s*\(/i, name: 'MIN', desc: '最小值：返回一组数值中的最小值' },
    { key: /ROUND\s*\(/i, name: 'ROUND', desc: '四舍五入：按指定位数四舍五入' },
    { key: /VLOOKUP\s*\(/i, name: 'VLOOKUP', desc: '纵向查找：在首列查找并返回对应行的值' },
    { key: /XLOOKUP\s*\(/i, name: 'XLOOKUP', desc: '高级查找：更灵活的查找函数（Excel 365）' },
    { key: /DATEDIF\s*\(/i, name: 'DATEDIF', desc: '日期差：计算两个日期之间的天数/月数/年数' },
    { key: /TODAY\s*\(\s*\)/i, name: 'TODAY', desc: '今天日期：返回当前日期（动态更新）' },
    { key: /NOW\s*\(\s*\)/i, name: 'NOW', desc: '当前时间：返回当前日期和时间' },
    { key: /TEXT\s*\(/i, name: 'TEXT', desc: '格式化：把数值按指定格式转为文本' },
    { key: /LEFT\s*\(|RIGHT\s*\(|MID\s*\(/i, name: 'LEFT/RIGHT/MID', desc: '文本截取：从左/右/中间截取字符' },
    { key: /CONCATENATE\s*\(|&\s*["']/i, name: '文本拼接', desc: '连接：把多个文本合并成一个' },
  ];
  const FORMULA_RULES = [
    { re: /回款率|收款率/, formula: '=已回款金额/合同总金额', note: '=B2/B3，结果设为百分比', tip: '回款率 = 已回款 ÷ 合同总额' },
    { re: /利润率|净利率/, formula: '=(收入-成本-费用)/收入', note: '=(B2-B3-B4)/B2', tip: '利润率 = (收入-成本-费用) ÷ 收入' },
    { re: /完成率|达成率|产值完成/, formula: '=实际完成/计划目标', note: '=B2/B3', tip: '完成率 = 实际完成 ÷ 计划目标' },
    { re: /出勤率/, formula: '=实际出勤天数/应出勤天数', note: '=B2/B3', tip: '出勤率 = 实际出勤 ÷ 应出勤' },
    { re: /损耗率/, formula: '=(领用-实耗)/领用', note: '=(B2-B3)/B2', tip: '损耗率 = (领用-实耗) ÷ 领用' },
    { re: /占比|比重/, formula: '=单项/总计', note: '=B2/B3', tip: '占比 = 单项 ÷ 总计' },
    { re: /人均/, formula: '=总量/人数', note: '=B2/B3', tip: '人均 = 总量 ÷ 人数' },
    { re: /逾期|超期/, formula: '=MAX(0,今天-计划完成日)', note: '=MAX(0,TODAY()-B2)', tip: '逾期天数 = max(0, 今天-计划完成日)' },
    { re: /工龄/, formula: '=DATEDIF(入职日,今天,"y")', note: '=DATEDIF(B2,TODAY(),"y")', tip: '工龄 = 入职日到今天的年数' },
    { re: /求和|合计|加总|总计/, formula: '=SUM(区域)', note: '=SUM(B2:B20)', tip: '求和：对区域相加' },
    { re: /平均/, formula: '=AVERAGE(区域)', note: '=AVERAGE(B2:B20)', tip: '平均值：对区域求平均' },
    { re: /最大|最高/, formula: '=MAX(区域)', note: '=MAX(B2:B20)', tip: '最大值' },
    { re: /最小|最低/, formula: '=MIN(区域)', note: '=MIN(B2:B20)', tip: '最小值' },
    { re: /条件求和|筛选.*求和|按.*求和/, formula: '=SUMIF(条件区域,条件,求和区域)', note: '=SUMIF(A:A,"项目A",B:B)', tip: '条件求和：满足条件才相加' },
    { re: /判断|如果|超过.*则|等级/, formula: '=IF(条件,真值,假值)', note: '=IF(B2>=0.9,"优秀","正常")', tip: '条件判断：满足条件返回真值，否则假值' },
  ];
  function parseFormulaQuery(q) {
    const t = String(q || '').toLowerCase();
    for (const r of FORMULA_RULES) if (r.re.test(t)) return r;
    return null;
  }
  function explainFormula(f) {
    const t = String(f || '').trim();
    if (!t) return { found: [], summary: '请输入公式' };
    const seen = new Set();
    const found = [];
    for (const d of FUNC_DICT) {
      if (!d.key.test(t) || seen.has(d.name)) continue;
      seen.add(d.name);
      found.push({ name: d.name, desc: d.desc });
    }
    const summary = found.length
      ? `共识别 ${found.length} 个函数：${found.map((x) => x.name).join('、')}`
      : '未识别到常见函数。请确认公式中的函数名是否正确（如 SUM、IF、VLOOKUP 等）。';
    return { found, summary };
  }
  function summarizeText(text, maxSentences) {
    const src = String(text || '').replace(/\s+/g, ' ').trim();
    if (!src) return { summary: '', detail: { sentences: 0, words: 0 } };
    const sentences = src.split(/(?<=[。！？；!?;]|\n)/).map((s) => s.trim()).filter((s) => s.length > 1);
    if (!sentences.length) return { summary: src.slice(0, 200), detail: { sentences: 1, words: src.length } };
    const wordCount = src.replace(/\s/g, '').length;
    const freq = {};
    const tokens = src.match(/[\u4e00-\u9fa5]{2,4}|[a-zA-Z0-9_]{2,}/g) || [];
    for (const w of tokens) freq[w] = (freq[w] || 0) + 1;
    const stop = new Set(['的', '了', '在', '是', '和', '与', '及', '或', '等', '对', '为', '于', '由', '中', '上', '下', '该', '本', '各', '其', '而', '并', '但', '且', '也', '都', '被', '将', '把', '从', '向', '关于', '以及', '根据', '按照', '通过', '进行', '相关', '有关', '一个', '这个', '我们', '他们', '需要', '可以', '项目', '公司', '单位', '工程', '建设', '施工', '工作', '情况', '问题', '要求', '规定']);
    const keywords = Object.keys(freq).filter((w) => !stop.has(w)).sort((a, b) => freq[b] - freq[a]).slice(0, 15);
    const scored = sentences.map((s, i) => {
      let score = 0;
      for (const k of keywords) if (s.includes(k)) score += freq[k];
      if (i === 0) score += 3;
      if (i === sentences.length - 1) score += 2;
      score += Math.min(s.replace(/\s/g, '').length / 30, 2);
      return { s, score };
    }).sort((a, b) => b.score - a.score);
    const n = Math.min(maxSentences || 3, sentences.length);
    const picked = scored.slice(0, n).map((x) => x.s);
    const ordered = sentences.filter((s) => picked.includes(s));
    return { summary: ordered.join(''), keywords, detail: { sentences: sentences.length, words: wordCount, ratio: Math.round((n / sentences.length) * 100) } };
  }
  function downloadText(name, text, mime) {
    try {
      const blob = new Blob([text], { type: mime || 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name;
      document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 0);
      return true;
    } catch { say('导出失败：浏览器不允许下载'); return false; }
  }
  function parseCsvLine(line, delim) {
    const out = []; let cur = ''; let q = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur);
    return out;
  }
  function parseTable(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    if (t.startsWith('[') || t.startsWith('{')) {
      let data;
      try { data = JSON.parse(t); } catch { return null; }
      const rows = Array.isArray(data) ? data : (Array.isArray(data.rows) ? data.rows : [data]);
      return rows.filter((r) => r && typeof r === 'object').map((r) => ({ ...r }));
    }
    const lines = t.split(/\r?\n/).filter((l) => l.trim());
    if (lines.length < 2) return null;
    const delim = lines[0].includes('\t') ? '\t' : ',';
    const heads = parseCsvLine(lines[0], delim).map((s) => s.trim().replace(/^"|"$/g, ''));
    if (!heads.length) return null;
    const rows = lines.slice(1).map((line) => {
      const cells = parseCsvLine(line, delim).map((s) => s.trim().replace(/^"|"$/g, ''));
      const o = {};
      heads.forEach((h, i) => { o[h] = cells[i] ?? ''; });
      return o;
    });
    return rows;
  }
  function sqlEscape(v) {
    if (v == null) return 'NULL';
    if (typeof v === 'number') return String(v);
    if (typeof v === 'boolean') return v ? '1' : '0';
    return `'${String(v).replace(/'/g, "''").replace(/\\/g, '\\\\')}'`;
  }
  function rowsToSQL(rows, table) {
    const cols = Object.keys(rows[0] || {});
    if (!cols.length) return '';
    return rows.map((r) => `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map((c) => sqlEscape(r[c])).join(', ')});`).join('\n');
  }
  function rowsToCSV(rows) {
    const cols = Object.keys(rows[0] || {});
    const cell = (v) => { const s = v == null ? '' : String(v); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    return [cols.join(','), ...rows.map((r) => cols.map((c) => cell(r[c])).join(','))].join('\n');
  }
  function renderToolbox(body) {
    const subs = [['formula', '公式助手'], ['export', '数据导出'], ['summary', '文本摘要']];
    body.innerHTML = `
      <div class="hub-tool">
        <div class="hub-subtabs" role="tablist">
          ${subs.map(([k, n]) => `<button type="button" class="hub-subtab${toolboxSub === k ? ' on' : ''}" data-hub-sub="${k}">${n}</button>`).join('')}
          <span class="hub-hint">纯前端工具 · 不经过模型、不联网</span>
        </div>
        <div id="hubToolBody"></div>
      </div>`;
    const box = $('#hubToolBody', body);
    if (toolboxSub === 'formula') renderFormulaTool(box);
    else if (toolboxSub === 'export') renderExportTool(box);
    else renderSummaryTool(box);
  }
  function renderFormulaTool(box) {
    box.innerHTML = `
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>自然语言生成公式</h4><span>说需求，给公式与写法</span></div>
        <div class="hub-row">
          <input type="text" id="hubFq" class="hub-input grow" placeholder="例如：帮我算回款率 / 判断进度是否滞后">
          <button type="button" class="qbtn on" data-hub-act="fq"><b>生成公式</b></button>
        </div>
        <div id="hubFqOut" class="hub-out"></div>
      </section>
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>公式解释</h4><span>粘贴 Excel 公式，看它用了哪些函数</span></div>
        <div class="hub-row">
          <input type="text" id="hubFe" class="hub-input grow" placeholder='例如：=SUMIF(A:A,"项目A",B:B)'>
          <button type="button" class="qbtn" data-hub-act="fe"><b>解释</b></button>
        </div>
        <div id="hubFeOut" class="hub-out"></div>
      </section>
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>常用公式模板</h4><span>点一个填到上面的解释框</span></div>
        <div class="hub-tpls">
          ${FORMULA_TEMPLATES.map((g) => `<div class="hub-tpl-g"><div class="hub-tpl-cat">${esc(g.cat)}</div><div class="hub-tpl-grid">${g.items.map((it) => `<button type="button" class="hub-tpl" data-hub-tpl="${esc(it.label)}"><b>${esc(it.label)}</b><code>${esc(it.formula)}</code><small>${esc(it.note)}</small></button>`).join('')}</div></div>`).join('')}
        </div>
      </section>`;
  }
  function renderExportTool(box) {
    box.innerHTML = `
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>导出知远中枢的数据</h4><span>下载到本机，随时可归档</span></div>
        <div class="hub-row hub-wrap">
          <a class="qbtn hub-a" href="/api/export" download><b>记忆 JSON</b></a>
          <a class="qbtn hub-a" href="/api/history/export" download><b>聊天记录 JSON</b></a>
          <button type="button" class="qbtn" data-hub-export="feed"><b>总对话 JSON</b></button>
          <button type="button" class="qbtn" data-hub-export="made"><b>交付文件清单</b></button>
          <button type="button" class="qbtn" data-hub-export="library"><b>资料库清单</b></button>
        </div>
        <p class="hub-hint">记忆 JSON 是完整的记忆快照；聊天记录与总对话只导出文字；清单是文件的名字、大小与时间。</p>
      </section>
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>表格数据转换</h4><span>粘贴 CSV / TSV 或 JSON 数组，转成 JSON / SQL / CSV</span></div>
        <textarea id="hubConvIn" class="hub-textarea" rows="7" placeholder="例如：&#10;项目,进度,负责人&#10;滨江路改造,82%,张三&#10;（也可以粘贴 [{&quot;项目&quot;:&quot;滨江路改造&quot;,&quot;进度&quot;:&quot;82%&quot;}]）"></textarea>
        <div class="hub-row hub-wrap">
          <label class="hub-field">输出格式
            <select id="hubConvFmt" class="hub-input">
              <option value="json">JSON</option>
              <option value="sql">SQL INSERT</option>
              <option value="csv">CSV</option>
            </select>
          </label>
          <label class="hub-field">表名
            <input id="hubConvTable" class="hub-input" value="table_name" maxlength="40">
          </label>
          <button type="button" class="qbtn on" data-hub-act="conv"><b>转换并下载</b></button>
        </div>
        <div id="hubConvOut" class="hub-out"></div>
      </section>`;
  }
  function renderSummaryTool(box) {
    box.innerHTML = `
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>合同 / 标书 / 文档摘要</h4><span>关键词 + 位置 + 长度加权，纯前端算法</span></div>
        <textarea id="hubSumIn" class="hub-textarea" rows="8" placeholder="粘贴合同条款、标书内容或会议纪要…"></textarea>
        <div class="hub-row hub-wrap">
          <label class="hub-field">摘要句数
            <select id="hubSumN" class="hub-input">
              <option value="3" selected>3</option><option value="5">5</option><option value="8">8</option>
            </select>
          </label>
          <button type="button" class="qbtn on" data-hub-act="sum"><b>生成摘要</b></button>
          <button type="button" class="qbtn" data-hub-act="sum-ask" title="把原文发给知远中枢，让它用模型总结"><b>让知远中枢总结</b></button>
        </div>
        <div id="hubSumOut" class="hub-out"></div>
        <p class="hub-hint">本摘要适合快速提取要点；对语义理解要求高的长文档，点「让知远中枢总结」交给模型。</p>
      </section>`;
  }

  async function loadMemProfile(force) {
    if (!force && memProfile && Date.now() - memProfileAt < 15000) return memProfile;
    if (memProfileLoading) return memProfileLoading;
    memProfileLoading = api('/api/memory/profile')
      .then((p) => { memProfile = p || {}; memProfileAt = Date.now(); memProfileLoading = null; return memProfile; })
      .catch((err) => { memProfile = memProfile || { error: (err && err.message) || '读取失败' }; memProfileAt = Date.now(); memProfileLoading = null; return memProfile; });
    return memProfileLoading;
  }
  // 记忆画像导出为 Markdown：构成 / 人格内核 / 特质 / 检索内核 / 认知流，只读快照的现算结果
  function portraitMarkdown(p) {
    const mdCell = (v) => String(v == null ? '' : v).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
    const now = new Date();
    const pad2 = (n) => String(n).padStart(2, '0');
    const day = `${now.getFullYear()}${pad2(now.getMonth() + 1)}${pad2(now.getDate())}`;
    const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
    const pctOf = (v) => (typeof v === 'number' ? `${Math.round(v * 100)}%` : '—');
    const comp = (p.composition && p.composition.list) || [];
    const metrics = (p.persona && p.persona.metrics) || [];
    const traits = p.traits || [];
    const flow = p.flow || [];
    const R = p.retrieval || {};
    const ev = R.eval || {};
    const lines = [];
    lines.push('# 知远中枢 · 记忆画像');
    lines.push('');
    lines.push(`> 生成时间：${stamp} · 数据来自本机记忆快照（/api/memory/profile），只读、不改动任何记忆`);
    lines.push('');
    lines.push(`## 一、记忆构成（有效神经元 ${Number(p.composition && p.composition.total) || 0} 条）`);
    lines.push('');
    lines.push('| 类别 | 条数 | 占比 | 口径 |');
    lines.push('| --- | --- | --- | --- |');
    for (const c of comp) lines.push(`| ${mdCell(c.name)} | ${Number(c.count) || 0} | ${Number(c.pct) || 0}% | ${mdCell(c.note || '')} |`);
    lines.push('');
    lines.push(`## 二、人格内核（综合 ${Number(p.persona && p.persona.score) || 0} / 100）`);
    lines.push('');
    lines.push('| 维度 | 百分制 | 实测依据 |');
    lines.push('| --- | --- | --- |');
    for (const m of metrics) lines.push(`| ${mdCell(m.name)} | ${Number(m.pct) || 0} | ${mdCell(m.detail || '')} |`);
    lines.push('');
    lines.push('## 三、记忆特质');
    lines.push('');
    lines.push('| 特质 | 读数 | 说明 |');
    lines.push('| --- | --- | --- |');
    for (const t of traits) lines.push(`| ${mdCell(t.name)} | ${mdCell(t.display)} | ${mdCell(t.note || '')} |`);
    lines.push('');
    lines.push('## 四、检索内核');
    lines.push('');
    lines.push(`- 状态：${R.ready ? '语义索引就绪' : '语义索引未就绪（按字面检索）'}`);
    lines.push(`- 模型：${R.model || '—'}（向量 ${Number(R.vectors) || 0} 条 · 覆盖 ${Math.round((Number(R.coverage) || 0) * 100)}% · 有效记忆 ${Number(R.sources) || 0} 条）`);
    lines.push(`- 自评测（抽样 ${Number(ev.samples) || 0} 条${ev.at ? ` · ${ev.at}` : ''}）：语义 R@5 ${pctOf(ev.r5)} · 关键词命中 ${pctOf(ev.kw)} · 自然问句 ${pctOf(ev.nl)} · 负例误中 ${pctOf(ev.neg)}`);
    lines.push('');
    lines.push(`## 五、认知流（最近 ${flow.length} 条）`);
    lines.push('');
    if (flow.length) for (const f of flow) lines.push(`- ${timeText(f.at)} · ${f.label || ''}：${String(f.text || '').replace(/\s+/g, ' ')}`);
    else lines.push('- （暂无）');
    lines.push('');
    lines.push('---');
    lines.push(`知远中枢 v${report && report.version ? report.version : ''} · 仅供本人查看 · 由 17 记忆管理导出`);
    return { day, text: `${lines.join('\n')}\n` };
  }
  function paintMemProfile() {
    const box = $('#hubMemProfile');
    if (!box) return;
    const p = memProfile;
    if (!p) { box.innerHTML = '<p class="hub-hint">正在计算记忆画像（记忆构成 / 人格内核 / 记忆特质 / 认知流 / 检索内核）…</p>'; return; }
    if (p.error) { box.innerHTML = `<p class="hub-hint">记忆画像读取失败：${esc(p.error)}</p>`; return; }
    const comp = (p.composition && p.composition.list) || [];
    const segs = comp.filter((x) => Number(x.count) > 0).map((x) => `<i class="mk-${esc(x.key)}" style="width:${Math.max(1, Number(x.pct) || 0)}%" title="${esc(x.name)} ${Number(x.count) || 0} 条 · ${Number(x.pct) || 0}%"></i>`).join('');
    const legend = comp.map((x) => `<button type="button" class="hub-mk-chip mk-${esc(x.key)}${memState.mk === x.key ? ' on' : ''}" data-hub-act="mem-mk" data-mk="${esc(x.key)}" title="${esc(x.note || '')}"><b>${esc(x.name)}</b><span>${Number(x.count) || 0}</span></button>`).join('');
    const metrics = ((p.persona && p.persona.metrics) || []).map((m) => `<div class="hub-pk" title="${esc(m.detail || '')}"><div class="hub-pk-h"><span>${esc(m.name)}</span><b>${Number(m.pct) || 0}</b></div><div class="hub-pk-bar"><i style="width:${Math.max(2, Math.min(100, Number(m.pct) || 0))}%"></i></div><small>${esc(m.detail || '')}</small></div>`).join('');
    const traits = (p.traits || []).map((t) => `<div class="hub-tr" title="${esc(t.note || '')}"><b>${esc(t.display)}</b><span>${esc(t.name)}</span></div>`).join('');
    const R = p.retrieval || {};
    const ev = R.eval || {};
    const evRows = [['语义召回 R@5', ev.r5], ['关键词命中', ev.kw], ['自然问句', ev.nl], ['误命中率', ev.neg]].map(([k, v]) => `<div class="hub-ev"><span>${k}</span><b>${typeof v === 'number' ? `${Math.round(v * 100)}%` : '—'}</b></div>`).join('');
    const flow = (p.flow || []).map((f) => `<div class="hub-fl"><time>${esc(timeText(f.at))}</time><em class="fl-${esc(f.type || 'memory')}">${esc(f.label || '')}</em><span title="${esc(f.meta || '')}">${esc(f.text || '')}</span></div>`).join('');
    // 思维经验：草稿和终稿不一样才抽的一条，反复印证才当判断
    const dl = p.draftLearning || {};
    const dlRows = (dl.recent || []).map((r) => `<div class="hub-dl-row"><span>${esc(r.rule || '')}</span><em>${Number(r.hits) || 0} 次印证</em></div>`).join('');
    // 事实底账：一行一件事只追加，压不掉的那层；冻结快照护前缀缓存
    const led = p.ledger || {};
    const ledEntries = (led.entries || []).slice().reverse().map((r) => {
      const cert = { confirmed: '确认', probable: '似乎', vague: '记不清' }[r.certainty] || r.certainty;
      const fix = r.kind === 'correction' ? `<em class="hub-led-fix">更正 ${esc(r.ref || '')}</em>` : '';
      return `<div class="hub-led-row"><span class="hub-led-cert c-${esc(r.certainty)}">${esc(cert)}</span><span class="hub-led-who">${esc(r.who || '')}</span><span class="hub-led-text">${esc(r.event || '')}</span>${fix}</div>`;
    }).join('');
    box.innerHTML = `
      <div class="hub-prof-grid">
        <section class="hub-prof-card hub-prof-mix">
          <div class="hub-panel-h"><h4>记忆构成</h4><span>五类固化口径 · 有效神经元 ${Number(p.composition && p.composition.total) || 0} 条${memState.mk ? ` · 已筛「${esc((comp.find((x) => x.key === memState.mk) || {}).name || '')}」` : ''}</span></div>
          <div class="hub-mix">${segs || '<i style="width:100%;opacity:.2"></i>'}</div>
          <div class="hub-mk-legend">${legend}</div>
        </section>
        <section class="hub-prof-card hub-prof-persona">
          <div class="hub-panel-h"><h4>人格内核</h4><span>真实行为量现算 · 综合 ${Number(p.persona && p.persona.score) || 0} / 100</span></div>
          <div class="hub-pk-grid">${metrics}</div>
        </section>
        <section class="hub-prof-card">
          <div class="hub-panel-h"><h4>记忆特质</h4><span>清晰度 · 活跃度 · 固化 · 联结 · 脑区 · 跨度</span></div>
          <div class="hub-tr-grid">${traits}</div>
        </section>
        <section class="hub-prof-card">
          <div class="hub-panel-h"><h4>检索内核</h4><span>${R.ready ? '语义索引就绪' : '语义索引未就绪（按字面检索）'} · ${esc(R.model || '')}</span></div>
          <div class="hub-retr">
            <div class="hub-retr-status ${R.ready ? 'ok' : 'off'}">
              <b>${R.ready ? `向量 ${Number(R.vectors) || 0} 条 · 覆盖 ${Math.round((Number(R.coverage) || 0) * 100)}%` : `向量 0 条 · ${esc(R.broken || '模型未安装')}`}</b>
              <small>有效记忆 ${Number(R.sources) || 0} 条 · 自评测抽样 ${Number(ev.samples) || 0} 条${ev.at ? ` · ${esc(ev.at)}` : ''}</small>
            </div>
            <div class="hub-ev-grid">${evRows}</div>
          </div>
        </section>
      </div>
      <section class="hub-prof-card hub-prof-dl">
        <div class="hub-panel-h"><h4>思维经验</h4><span>草稿≠终稿才抽一条 · 共 ${Number(dl.total) || 0} 条${Number(dl.reinforced) ? ` · 印证 ${dl.reinforced} 条` : ''}</span></div>
        <div class="hub-dl">${dlRows || '<p class="hub-hint">还没有思维经验。超频自查把草稿改出实质差别时，才会抽一条。</p>'}</div>
        <p class="hub-hint">${esc(dl.rule || '')}</p>
      </section>
      <section class="hub-prof-card hub-prof-ledger">
        <div class="hub-panel-h"><h4>事实底账</h4><span>一行一件事 · 只追加不删 · 共 ${Number(led.total) || 0} 条${led.corrections ? ` · 更正 ${led.corrections} 处` : ''}${led.frozen ? ` · 冻结快照 ${esc(led.frozen.id)}` : ''}</span></div>
        <div class="hub-led">${ledEntries || '<p class="hub-hint">还没有记进底账的确定事实。用户明确说过的、或睡前认出的事实会落在这里。</p>'}</div>
        <p class="hub-hint">神经元会被淡忘、被睡眠整理重写；底账只加不删，更正也另起一行。${esc(led.rule || '')}</p>
      </section>
      <section class="hub-prof-card hub-prof-flow">
        <div class="hub-panel-h"><h4>认知流</h4><span>念头 → 待办 → 记忆 → 笔记 · 最新在前</span></div>
        <div class="hub-flow">${flow || '<p class="hub-hint">还没有念头或记忆在流动。</p>'}</div>
      </section>`;
  }
  function paintAdviceProfile() {
    const box = $('#hubAdvProfile');
    if (!box) return;
    const p = memProfile;
    if (!p) { box.innerHTML = '<p class="hub-hint">正在读取记忆画像…</p>'; return; }
    if (p.error) { box.innerHTML = `<p class="hub-hint">记忆画像读取失败：${esc(p.error)}</p>`; return; }
    const metrics = ((p.persona && p.persona.metrics) || []).map((m) => `<div class="hub-tr" title="${esc(m.detail || '')}"><b>${Number(m.pct) || 0}</b><span>${esc(m.name)}</span></div>`).join('');
    const R = p.retrieval || {};
    const ev = R.eval || {};
    const comp = ((p.composition && p.composition.list) || []).map((x) => `<span class="hub-mk-chip mk-${esc(x.key)}" title="${esc(x.note || '')}"><b>${esc(x.name)}</b><span>${Number(x.count) || 0}</span></span>`).join('');
    box.innerHTML = `
      <section class="hub-panel">
        <div class="hub-panel-h"><h4>记忆画像 · 人格内核与检索内核</h4><span>${esc(p.generated_at || '')} 现算 · 只读</span></div>
        <div class="hub-tr-grid hub-tr-grid-4">${metrics}</div>
        <div class="hub-adv-prof-row">
          <div class="hub-adv-prof-col"><span class="hub-side-lab">记忆构成</span><div class="hub-mk-legend">${comp}</div></div>
          <div class="hub-adv-prof-col"><span class="hub-side-lab">检索内核</span>
            <div class="hub-retr-status ${R.ready ? 'ok' : 'off'}"><b>${R.ready ? `语义索引就绪 · 向量 ${Number(R.vectors) || 0} 条 · 覆盖 ${Math.round((Number(R.coverage) || 0) * 100)}%` : `语义索引未就绪 · ${esc(R.broken || '模型未安装')}`}</b>
            <small>R@5 ${typeof ev.r5 === 'number' ? `${Math.round(ev.r5 * 100)}%` : '—'} · 关键词 ${typeof ev.kw === 'number' ? `${Math.round(ev.kw * 100)}%` : '—'} · 自然问句 ${typeof ev.nl === 'number' ? `${Math.round(ev.nl * 100)}%` : '—'} · 误命中 ${typeof ev.neg === 'number' ? `${Math.round(ev.neg * 100)}%` : '—'}</small></div>
          </div>
        </div>
        <button type="button" class="qbtn" data-hub-goto="memory"><b>到记忆管理看完整画像</b></button>
      </section>`;
  }

  /* ---------------- 3) 记忆管理 ---------------- */
  function regionOptions(selected, allLabel) {
    const regions = (graph && graph.regions) || {};
    const counts = {};
    for (const s of (graph && graph.sources) || []) counts[s.region] = (counts[s.region] || 0) + 1;
    const list = Object.entries(regions).map(([key, r]) => ({ key, name: r.name || key, count: counts[key] || 0 }))
      .sort((a, b) => ((regions[a.key].order ?? 99) - (regions[b.key].order ?? 99)) || a.key.localeCompare(b.key));
    return `<option value="">${esc(allLabel || '全部脑区')}</option>` + list.map((r) => `<option value="${esc(r.key)}"${selected === r.key ? ' selected' : ''}>${esc(r.name)}（${r.count}）</option>`).join('');
  }
  function sourceMeta(s, regions) {
    const r = (regions || {})[s.region];
    return {
      regionName: r ? r.name : (s.region || ''),
      kindName: s.kindName || KIND_LABEL[s.kind] || '',
      tone: s.tone && s.tone.name ? s.tone.name : '',
    };
  }
  function renderMemory(body) {
    const g = graph;
    const m = report.memory;
    const all = g.sources || [];
    body.innerHTML = `
      <div class="hub-mem">
        <div class="hub-kpis hub-kpis-5">
          <div><b>${m.sources}</b><span>神经元</span></div>
          <div><b>${m.tunnels}</b><span>隧道（沉寂 ${m.dormantTunnels}）</span></div>
          <div><b>${m.forgotten}</b><span>已遗忘</span></div>
          <div><b>${pct(m.clarity)}</b><span>平均清晰度</span></div>
          <div><b>${fmt(m.chars)}</b><span>总字数</span></div>
        </div>
        <div id="hubMemProfile" class="hub-prof"></div>
        <div class="hub-bar">
          <input type="text" id="hubMemQ" class="hub-input" placeholder="搜索标题、正文或按意思找…" value="${esc(memState.q)}">
          <select id="hubMemRegion" class="hub-input">${regionOptions(memState.region)}</select>
          <select id="hubMemKind" class="hub-input">
            <option value="">全部类型</option>
            <option value="lesson"${memState.kind === 'lesson' ? ' selected' : ''}>心得</option>
            <option value="belief"${memState.kind === 'belief' ? ' selected' : ''}>信念</option>
            <option value="gap"${memState.kind === 'gap' ? ' selected' : ''}>空缺</option>
            <option value="self"${memState.kind === 'self' ? ' selected' : ''}>自我</option>
            <option value="skill"${memState.kind === 'skill' ? ' selected' : ''}>技能</option>
          </select>
          <select id="hubMemSort" class="hub-input">
            <option value="reads"${memState.sort === 'reads' ? ' selected' : ''}>按读取次数</option>
            <option value="chars"${memState.sort === 'chars' ? ' selected' : ''}>按字数</option>
            <option value="fuzzy"${memState.sort === 'fuzzy' ? ' selected' : ''}>最模糊优先</option>
            <option value="clear"${memState.sort === 'clear' ? ' selected' : ''}>最清晰优先</option>
            <option value="title"${memState.sort === 'title' ? ' selected' : ''}>按标题</option>
          </select>
          <span class="hub-bar-info" id="hubMemCount"></span>
          <a class="qbtn hub-a" href="/api/export" download><b>导出全部记忆</b></a>
          <button type="button" class="qbtn" data-hub-act="mem-portrait" title="把记忆构成、人格内核、记忆特质、检索内核与认知流导出成 Markdown"><b>导出画像</b></button>
          <button type="button" class="qbtn" data-hub-act="mem-sleep" title="让它整理一遍记忆，整理完会在对话里告诉你结果"><b>让它整理记忆</b></button>
        </div>
        <div class="hub-hint" id="hubMemSearchNote"></div>
        <div id="hubMemDetail"></div>
        <div class="hub-mem-list" id="hubMemList"></div>
        <div class="hub-more" id="hubMemMore"></div>
        <p class="hub-hint">这里管的是知远中枢自己的记忆（${all.length} 个神经元）。搜索会同时走字面、隧道扩散与语义（模型就绪时）；「忘掉这条」会把它的碎片归档到遗忘区，并移除与它相连的隧道。</p>
      </div>`;
    paintMemProfile();
    drawMemList();
    drawMemDetail();
    loadMemProfile().then(() => { if (active('memory')) paintMemProfile(); });
  }
  function scheduleMemSearch() {
    clearTimeout(memSearchTimer);
    const q = memState.q.trim();
    if (!q) {
      memState.search = null;
      memState.searching = false;
      drawMemList();
      return;
    }
    memState.search = null;
    memState.searching = true;
    memState.limit = 60;
    drawMemList();
    memSearchTimer = setTimeout(async () => {
      let r;
      try {
        r = await api(`/api/memory/search?q=${encodeURIComponent(q)}&limit=40`);
      } catch (err) {
        r = { hits: [], semantic: false, error: (err && err.message) || '搜索失败' };
      }
      if (memState.q.trim() !== q) return;
      memState.search = { q, hits: (r && r.hits) || [], semantic: !!(r && r.semantic), err: (r && r.error) || '' };
      memState.searching = false;
      drawMemList();
    }, 240);
  }
  function filteredMem() {
    const g = graph;
    const regions = g.regions || {};
    const q = memState.q.trim();
    const low = q.toLowerCase();
    let list;
    let fromSearch = false;
    if (q && memState.search && memState.search.q === q && !memState.search.err) {
      const byId = new Map((g.sources || []).map((s) => [s.id, s]));
      list = memState.search.hits.map((h) => {
        const s = byId.get(h.id);
        return s ? Object.assign({}, s, { hit: h }) : Object.assign({ id: h.id, title: h.title, region: h.region, clarity: 0, reads: 0, chars: 0, hit: h }, h);
      });
      fromSearch = true;
    } else {
      list = (g.sources || []).slice();
      if (q) list = list.filter((s) => `${s.title || ''} ${s.mkindName || ''} ${s.kindName || ''} ${(regions[s.region] && regions[s.region].name) || ''}`.toLowerCase().includes(low));
    }
    if (memState.region) list = list.filter((s) => s.region === memState.region);
    if (memState.mk) list = list.filter((s) => (s.mkind || 'fact') === memState.mk);
    if (memState.kind === 'skill') list = list.filter((s) => s.skill);
    else if (memState.kind) list = list.filter((s) => s.kind === memState.kind);
    if (!fromSearch) {
      const num = (v) => Number(v) || 0;
      const sorters = {
        reads: (a, b) => num(b.reads) - num(a.reads) || num(b.chars) - num(a.chars),
        chars: (a, b) => num(b.chars) - num(a.chars),
        fuzzy: (a, b) => num(a.clarity) - num(b.clarity) || num(b.chars) - num(a.chars),
        clear: (a, b) => num(b.clarity) - num(a.clarity) || num(b.chars) - num(a.chars),
        title: (a, b) => String(a.title || '').localeCompare(String(b.title || ''), 'zh'),
      };
      list.sort(sorters[memState.sort] || sorters.reads);
    }
    return list;
  }
  function drawMemList() {
    const listEl = $('#hubMemList');
    if (!listEl || !graph) return;
    const regions = graph.regions || {};
    const list = filteredMem();
    const count = $('#hubMemCount');
    const note = $('#hubMemSearchNote');
    const q = memState.q.trim();
    let countText = `${list.length} 条`;
    if (q && memState.searching) countText = '检索中…';
    else if (q && memState.search && memState.search.q === q) countText = `${list.length} 条 · ${memState.search.semantic ? '语义+字面+隧道' : '字面+隧道'}`;
    if (count) count.textContent = countText;
    if (note) {
      if (!q) note.textContent = memState.mk ? `已按记忆构成筛选：${memState.mk === 'fact' ? '事实' : memState.mk === 'lesson' ? '教训' : memState.mk === 'preference' ? '偏好' : memState.mk === 'msg' ? '原话' : '知识库'}（再点一次「记忆构成」图例取消）` : '';
      else if (memState.searching) note.textContent = '正在按字面、隧道扩散与语义检索…';
      else if (memState.search && memState.search.err) note.textContent = `检索接口失败，已退回本地筛选：${memState.search.err}`;
      else if (memState.search && memState.search.q === q) note.textContent = memState.search.semantic ? '检索内核就绪：语义 + 字面 + 隧道扩散，按相关度排序（点任意一条看原文）' : '语义索引未就绪：本次按字面 + 隧道扩散排序（检索内核状态见上方「检索内核」）';
      else note.textContent = '';
    }
    const shown = list.slice(0, memState.limit);
    if (!shown.length) {
      listEl.innerHTML = `<div class="hub-empty small"><b>${q && memState.searching ? '正在检索…' : '没有符合条件的记忆'}</b><span>换成正文里的词，或按「记忆构成」图例筛一类</span></div>`;
    } else {
      listEl.innerHTML = shown.map((s) => {
        const meta = sourceMeta(s, regions);
        const clarity = Math.max(0, Math.min(1, Number(s.clarity) || 0));
        const hit = s.hit;
        const preview = hit && hit.preview ? `<p class="hub-mem-preview">${esc(hit.preview)}</p>` : '';
        const score = hit && hit.activation != null ? `<em class="hub-mem-score" title="激活 ${hit.activation} · 字面 ${hit.sim != null ? hit.sim : '—'}${hit.recognized ? ' · 认出来了' : ''}">激活 ${esc(String(hit.activation))}</em>` : '';
        return `<div class="hub-mem-row${memState.open === s.id ? ' open' : ''}" data-mem-id="${esc(s.id)}">
          <div class="hub-mem-title"><b>${esc(s.title || '（无标题）')}${s.mkindName ? `<i class="hub-mk-tag mk-${esc(s.mkind || 'fact')}">${esc(s.mkindName)}</i>` : ''}${score}</b>${preview}<small>${esc(meta.regionName)}${meta.kindName ? ` · ${esc(meta.kindName)}` : ''}${meta.tone ? ` · 情绪 ${esc(meta.tone)}` : ''}${s.skill ? ' · 技能' : ''}</small></div>
          <div class="hub-mem-clarity" title="清晰度 ${pct(clarity)}"><span class="hub-mem-bar"><i style="width:${pct(clarity)}"></i></span><span class="hub-mem-pct">${pct(clarity)}</span></div>
          <div class="hub-mem-num" title="读取次数">${Number(s.reads) || 0} 次</div>
          <div class="hub-mem-num" title="字数">${Number(s.chars) || 0} 字</div>
          <button type="button" class="qbtn hub-sm" data-hub-act="mem-open" data-id="${esc(s.id)}"><b>查看</b></button>
        </div>`;
      }).join('');
    }
    const more = $('#hubMemMore');
    if (more) {
      more.innerHTML = list.length > shown.length
        ? `<button type="button" class="qbtn" data-hub-act="mem-more"><b>加载更多（还有 ${list.length - shown.length} 条）</b></button>`
        : '';
    }
  }
  function drawMemDetail() {
    const box = $('#hubMemDetail');
    if (!box) return;
    const d = memState.detail;
    if (!d) { box.innerHTML = ''; return; }
    const frags = (d.fragments || []).map((f) => `<li><span>${esc(f.text)}</span><small>${esc(f.stage || '')}${f.emotion ? ` · ${esc(f.emotion)}` : ''}${f.ago ? ` · ${esc(f.ago)}` : ''}${f.recalls ? ` · 想起 ${f.recalls} 次` : ''}</small></li>`).join('');
    const related = (d.related || []).map((r) => `<button type="button" class="hub-rel" data-hub-act="mem-open" data-id="${esc(r.id)}" title="一起想起过 · 隧道宽度 ${esc(String(r.width || 0))}${r.dormant ? ' · 已沉寂' : ''}"><b>${esc(r.title || '（无标题）')}</b><i class="hub-mk-tag mk-${esc(r.mkind || 'fact')}">${esc(r.mkindName || '')}</i></button>`).join('');
    box.innerHTML = `
      <section class="hub-panel hub-mem-detail">
        <div class="hub-panel-h"><h4>${esc(d.title || '记忆详情')}</h4><button type="button" class="hub-x" data-hub-act="mem-close" aria-label="关闭">×</button></div>
        <div class="hub-side-meta">
          <span>${esc(d.regionName || d.region || '')}</span>
          ${d.mkindName ? `<span>构成 · ${esc(d.mkindName)}</span>` : ''}
          ${d.kindName ? `<span>${esc(d.kindName)}${d.confidence != null ? ` · 把握 ${pct(d.confidence)}` : ''}</span>` : ''}
          <span>清晰度 ${pct(d.vigor != null ? d.vigor : d.clarity)}</span>
          <span>读过 ${Number(d.reads) || 0} 次</span>
          ${d.lastUsedAgo ? `<span>上次想起 ${esc(d.lastUsedAgo)}</span>` : ''}
        </div>
        <div class="hub-side-text">${esc(d.text || '')}</div>
        ${frags ? `<div class="hub-side-lab">碎片 · ${d.fragments.length}</div><ul class="hub-frags">${frags}</ul>` : ''}
        ${related ? `<div class="hub-side-lab">相关记忆 · ${d.related.length}（一起想起过）</div><div class="hub-related">${related}</div>` : ''}
        <div class="hub-actions">
          <button type="button" class="qbtn hub-danger" data-hub-act="mem-forget" data-id="${esc(d.id)}" title="碎片归档到遗忘区，节点与隧道移除"><b>忘掉这条</b></button>
        </div>
      </section>`;
  }
  async function openMem(id) {
    if (!id) return;
    memState.open = id;
    drawMemList();
    try {
      memState.detail = await api(`/api/source/${encodeURIComponent(id)}`);
    } catch (err) {
      say(err.message || '这条记忆没读到');
      memState.detail = null;
    }
    drawMemDetail();
    const box = $('#hubMemDetail');
    if (box && box.scrollIntoView) box.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /* ---------------- 5) 诊断与建议 ---------------- */
  function buildAdvice(h, g) {
    const m = h.memory;
    const t = h.activity.totals;
    const out = [];
    const sources = (g && g.sources) || [];
    const regions = (g && g.regions) || {};
    const weak = sources.filter((s) => (Number(s.clarity) || 0) < 0.5);
    const forgottenRate = m.sources + m.forgotten ? m.forgotten / (m.sources + m.forgotten) : 0;
    const tunnelsPer = m.sources ? m.tunnels / m.sources : 0;
    const dormantRate = m.tunnels ? m.dormantTunnels / m.tunnels : 0;
    const emptyRegions = m.regions.filter((r) => !r.count);
    const skillsOn = (h.learning.skills || []).filter((s) => s.on).length;

    if (m.sources === 0) {
      out.push({ level: 'warn', title: '还没有任何记忆', text: '先和它聊几句，或者让它整理一份资料，记忆才会长出来。', go: 'chat' });
    } else if (m.sources < 20) {
      out.push({ level: 'idea', title: '记忆还很少', text: `目前只有 ${m.sources} 个神经元。多聊、多让它看资料，隧道会慢慢连起来。`, go: 'chat' });
    } else {
      out.push({ level: 'ok', title: `记忆规模正常：${m.sources} 个神经元、${m.tunnels} 条隧道`, text: `平均每条记忆连着 ${tunnelsPer.toFixed(1)} 条隧道，共 ${fmt(m.chars)} 字。`, go: 'memory' });
    }
    if (forgottenRate > 0.3) out.push({ level: 'idea', title: `遗忘比例偏高（${pct(forgottenRate)}）`, text: `已遗忘 ${m.forgotten} 条。旧事淡出是正常的；如果觉得忘得太快，可以多和它提起重要的事。`, go: 'memory' });
    if (weak.length) out.push({ level: 'warn', title: `${weak.length} 条记忆已经模糊（清晰度 < 50%）`, text: `例如「${(weak[0].title || '').slice(0, 22)}」等。可以在记忆管理里看看，或者让它睡一觉整理定型。`, go: 'memory' });
    else if (m.sources) out.push({ level: 'ok', title: '记忆清晰度良好', text: `平均清晰度 ${pct(m.clarity)}，没有明显变模糊的条目。`, go: 'memory' });
    if (m.sources > 10 && tunnelsPer < 1) out.push({ level: 'idea', title: '隧道偏少，知识还比较孤立', text: '多聊彼此相关的话题，或让它围绕同一份资料反复想，隧道会越连越密。', go: 'memory' });
    if (dormantRate > 0.25) out.push({ level: 'idea', title: `沉寂隧道占 ${pct(dormantRate)}`, text: '有些隧道很久没用了。不用刻意处理，常一起想起的事会自己亮回来。', go: 'memory' });
    if (emptyRegions.length && m.sources >= 10) out.push({ level: 'idea', title: `${emptyRegions.length} 个脑区还没长出东西`, text: `还空着：${emptyRegions.map((r) => r.name).join('、')}。不同的话题会长到不同脑区，可以聊点新方向。`, go: 'memory' });
    if (m.learnedTotal === 0 && m.sources >= 10) out.push({ level: 'idea', title: '还没有学来的心得或信念', text: '在对话里纠正它、告诉它你的偏好，它会慢慢把做法沉淀成心得与信念。', go: 'learning' });
    else if (m.learnedTotal > 0) out.push({ level: 'ok', title: `学来的东西：心得 ${m.learned.lesson} · 信念 ${m.learned.belief} · 空缺 ${m.learned.gap} · 自我 ${m.learned.self}`, text: '这些是它从真实对话里自己总结的，可在「AI 自学习」里逐条看。', go: 'learning' });
    if (!t.chat && !t.feed) out.push({ level: 'idea', title: '最近 7 天还没有对话', text: '找它聊聊，记忆和报告才会有新内容。', go: 'chat' });
    else out.push({ level: 'ok', title: `近 7 天：${t.chat} 条对话 · ${t.feed} 条总对话`, text: `经历流记下 ${t.events} 件事，写下 ${t.wrote} 篇、交付 ${t.made} 个文件。`, go: 'weekly' });
    if (!skillsOn && (h.learning.skills || []).length) out.push({ level: 'warn', title: '所有技能都关着', text: '到「AI 自学习」里把需要的技能打开，它才能上网、跑代码、查资料库。', go: 'learning' });
    const p = h.psyche;
    if (p && typeof p.mood === 'number' && p.mood < -0.25) out.push({ level: 'idea', title: `此刻心境偏低（${p.moodText || ''}）`, text: '它的情绪会被对话影响；可以跟它说说话，或者让它睡一觉。', go: 'chat' });
    return out;
  }
  function renderAdvisor(body) {
    const h = report;
    const m = h.memory;
    const t = h.activity.totals;
    const advice = buildAdvice(h, graph);
    const weak = (graph.sources || []).filter((s) => (Number(s.clarity) || 0) < 0.5).length;
    const levels = { ok: ['正常', 'ok'], warn: ['需要注意', 'warn'], idea: ['建议', 'idea'] };
    body.innerHTML = `
      <div class="hub-adv">
        <div class="hub-kpis hub-kpis-4">
          <div><b>${m.sources}</b><span>神经元 · ${m.tunnels} 条隧道</span></div>
          <div><b>${pct(m.clarity)}</b><span>平均清晰度 · ${weak} 条模糊</span></div>
          <div><b>${t.chat}</b><span>7 天对话</span></div>
          <div><b>${m.learnedTotal}</b><span>学来的心得/信念</span></div>
        </div>
        <div class="hub-adv-list">
          ${advice.map((a) => {
            const [lab, cls] = levels[a.level] || levels.idea;
            return `<article class="hub-adv-item ${cls}">
              <span class="hub-adv-tag">${lab}</span>
              <div class="hub-adv-main"><b>${esc(a.title)}</b><p>${esc(a.text)}</p></div>
              ${a.go ? `<button type="button" class="qbtn hub-sm" data-hub-goto="${a.go}"><b>去看看</b></button>` : ''}
            </article>`;
          }).join('')}
        </div>
        <div id="hubAdvProfile"></div>
        <div class="hub-actions">
          <button type="button" class="qbtn" data-hub-goto="memory"><b>记忆管理</b></button>
          <button type="button" class="qbtn" data-hub-act="mem-portrait" title="把记忆构成、人格内核、记忆特质、检索内核与认知流导出成 Markdown"><b>导出画像</b></button>
          <button type="button" class="qbtn on" data-hub-act="advisor-refresh"><b>重新诊断</b></button>
        </div>
        <p class="hub-hint">诊断只依据知远中枢自己的记忆快照、用量与经历流，规则写在页面上，不调用模型、不改动任何数据。</p>
      </div>`;
    paintAdviceProfile();
    loadMemProfile().then(() => { if (active('advisor')) paintAdviceProfile(); });
  }

  /* ---------------- 6) 每周使用报告 ---------------- */
  function barChart(values, labels, title) {
    const W = 420, H = 150, padL = 8, padR = 8, padT = 14, padB = 22;
    const max = Math.max(1, ...values);
    const bw = (W - padL - padR) / Math.max(1, values.length);
    const bars = values.map((v, i) => {
      const h = Math.round(((H - padT - padB) * (Number(v) || 0)) / max);
      const x = padL + i * bw + bw * 0.2;
      const y = H - padB - h;
      return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${(bw * 0.6).toFixed(1)}" height="${h}" fill="var(--amber)" opacity="${v ? 0.85 : 0.2}"/>
        <text x="${(x + bw * 0.3).toFixed(1)}" y="${(H - 6).toFixed(1)}" text-anchor="middle" class="hub-bar-x">${esc(labels[i] || '')}</text>
        ${v ? `<text x="${(x + bw * 0.3).toFixed(1)}" y="${(y - 4).toFixed(1)}" text-anchor="middle" class="hub-bar-v">${esc(String(v))}</text>` : ''}`;
    }).join('');
    return `<figure class="hub-chart"><figcaption>${esc(title)}</figcaption><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(title)}"><line x1="${padL}" y1="${H - padB}" x2="${W - padR}" y2="${H - padB}" stroke="var(--line)"/>${bars}</svg></figure>`;
  }
  const LOW_BALANCE = 10; // 余额低于这个数（元）标红提醒充值
  function quotaCard(q, days) {
    const head = '<section class="hub-panel hub-quota"><div class="hub-panel-h"><h4>AI 剩余额度</h4><span>对话模型账户余额 · 由知远中枢本机代查（密钥不出本机）</span></div>';
    if (!q) return head + '<p class="hub-hint">未读取到额度信息（知远中枢服务未返回 quota）。</p></section>';
    if (!q.supported) {
      return head + `<p class="hub-hint">${esc(q.reason || '当前对话模型不支持查询剩余额度（仅支持 DeepSeek 官方接口 api.deepseek.com）')}</p></section>`;
    }
    if (!q.available) {
      return head + `<p class="hub-hint" style="color:var(--red)">额度查询失败：${esc(q.error || q.reason || '未知原因')}</p></section>`;
    }
    const cur = !q.currency || /^CNY$/i.test(String(q.currency)) ? '¥' : `${esc(q.currency)} `;
    const money = (n) => cur + (Number(n) || 0).toFixed(2);
    const total = Number(q.totalBalance) || 0;
    const low = total < LOW_BALANCE || q.isAvailable === false;
    const cap = Math.max(0, Math.round(Number(q.dailyCap) || 0));
    const today = days && days.length ? days[days.length - 1] : null;
    const used = q.dailyUsed != null
      ? Math.max(0, Math.round(Number(q.dailyUsed) || 0))
      : (today ? Math.max(0, Math.round(Number(today.calls) || 0)) : 0);
    const left = cap > 0 ? Math.max(0, cap - used) : 0;
    const when = q.at ? timeText(q.at) : '';
    const note = q.stale ? ` · 最近一次查询失败（${esc(q.error || '')}），显示的是上次成功的余额` : '';
    return head + `
      <div class="hub-kpis hub-kpis-4" style="margin-top:2px">
        <div><b style="${low ? 'color:var(--red)' : ''}">${money(q.totalBalance)}</b><span>账户余额${low ? ' · 余额偏低，请及时充值' : ''}</span></div>
        <div><b>${money(q.toppedUpBalance)}</b><span>充值余额</span></div>
        <div><b>${money(q.grantedBalance)}</b><span>赠金余额</span></div>
        <div><b>${cap > 0 ? `${left} / ${cap}` : '不限'}</b><span>今日剩余调用（已用 ${used} 次）</span></div>
      </div>
      <div class="hub-cap-row">
        <label for="hubDailyCap">每日调用上限</label>
        <input id="hubDailyCap" type="number" min="0" max="100000" step="1" value="${cap}" inputmode="numeric" aria-label="每日调用上限">
        <span>次</span>
        <button type="button" class="qbtn" data-hub-act="save-daily-cap"><b>保存</b></button>
        <span class="hub-hint">0 = 不限制 · 默认 300 次/天 · 达到上限后对话与自主调用都会暂停</span>
      </div>
      <p class="hub-hint">读取时间 ${esc(when)}${when ? ' · ' : ''}账户余额低于 ¥${LOW_BALANCE} 会标红提醒${note}</p>
    </section>`;
  }
  function renderWeekly(body) {
    const h = report;
    const act = h.activity;
    const days = act.days || [];
    const t = act.totals;
    const labels = days.map((d) => dayLabel(d.date));
    const range = days.length ? `${days[0].date} ~ ${days[days.length - 1].date}` : '';
    weeklyCopy = buildWeeklyMarkdown(h);
    body.innerHTML = `
      <div class="hub-weekly">
        <div class="hub-weekly-h"><div><b>最近 7 天使用报告</b><span>${esc(range)} · 按你所在时区的日历</span></div></div>
        ${quotaCard(h.quota, days)}
        <div class="hub-kpis hub-kpis-4">
          <div><b>${t.chat}</b><span>对话消息（用户 ${t.chatUser} 条）</span></div>
          <div><b>${t.feed}</b><span>总对话问答</span></div>
          <div><b>${fmt(act.usage.calls)}</b><span>模型调用 · ${costText(act.usage.costKnown ? act.usage.cost : null)}</span></div>
          <div><b>${fmt(act.usage.input)}</b><span>输入 tokens（缓存 ${fmt(act.usage.cached)} · 命中 ${act.usage.input ? Math.round(act.usage.cached / act.usage.input * 100) : 0}%）</span></div>
          <div><b>${fmt(act.usage.output)}</b><span>输出 tokens</span></div>
          <div><b>${t.events}</b><span>经历流事件 · 写 ${t.wrote} · 画 ${t.drew}</span></div>
          <div><b>${t.made}</b><span>新增交付 · 资料 ${t.files}</span></div>
        </div>
        <div class="hub-charts">
          ${barChart(days.map((d) => d.chat), labels, '每日对话消息')}
          ${barChart(days.map((d) => d.events), labels, '每日经历流事件')}
        </div>
        <div class="hub-two">
          <section class="hub-panel">
            <div class="hub-panel-h"><h4>用量与费用（按用途）</h4><span>参考价估算，以服务商账单为准</span></div>
            <table class="hub-table">
              <thead><tr><th>用途</th><th>调用</th><th>输入</th><th>输出</th><th>估算费用</th></tr></thead>
              <tbody>
                ${(act.purposes || []).length ? act.purposes.map((p) => `<tr><td>${esc(p.label)}</td><td>${p.calls}</td><td>${fmt(p.input)}</td><td>${fmt(p.output)}</td><td>${costText(p.costKnown ? p.cost : null)}</td></tr>`).join('')
                  : '<tr><td colspan="5" class="hub-td-empty">这周还没有模型调用</td></tr>'}
              </tbody>
            </table>
          </section>
          <section class="hub-panel">
            <div class="hub-panel-h"><h4>每日明细</h4><span>${esc(range)}</span></div>
            <div class="hub-table-scroll">
            <table class="hub-table">
              <thead><tr><th>日期</th><th>对话</th><th>总对话</th><th>事件</th><th>交付</th><th>tokens</th><th>费用</th></tr></thead>
              <tbody>
                ${days.map((d) => `<tr><td>${esc(dateShort(d.date))} ${esc(dayLabel(d.date))}</td><td>${d.chat}</td><td>${d.feed}</td><td>${d.events}</td><td>${d.made}</td><td>${fmt(d.tokensIn + d.tokensOut)}</td><td>${costText(d.costKnown ? d.cost : null)}</td></tr>`).join('')}
              </tbody>
            </table>
            </div>
          </section>
        </div>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>这周它经历了什么</h4><span>经历流摘录 · 最新在前</span></div>
          <div class="hub-journal">${journalHtml((h.journal || []).slice(0, 14))}</div>
        </section>
        <div class="hub-actions">
          <button type="button" class="qbtn on" data-hub-act="weekly-copy"><b>复制报告（Markdown）</b></button>
          <button type="button" class="qbtn" data-hub-act="reload"><b>刷新</b></button>
        </div>
      </div>`;
  }
  function buildWeeklyMarkdown(h) {
    const act = h.activity;
    const days = act.days || [];
    const t = act.totals;
    const lines = [];
    lines.push(`# 知远中枢 · 最近 7 天使用报告`);
    lines.push('');
    if (days.length) lines.push(`统计区间：${days[0].date} ~ ${days[days.length - 1].date}`);
    lines.push('');
    lines.push(`- 对话消息：${t.chat} 条（用户 ${t.chatUser} 条）`);
    lines.push(`- 总对话问答：${t.feed} 条`);
    lines.push(`- 模型调用：${act.usage.calls} 次，输入 ${act.usage.input} tokens（缓存 ${act.usage.cached}），输出 ${act.usage.output} tokens`);
    lines.push(`- 估算费用：${costText(act.usage.costKnown ? act.usage.cost : null)}`);
    const q = h.quota;
    if (q && q.supported && q.available) {
      const low = Number(q.totalBalance) < LOW_BALANCE || q.isAvailable === false;
      lines.push(`- AI 剩余额度：账户余额 ¥${Number(q.totalBalance).toFixed(2)}（充值 ¥${Number(q.toppedUpBalance).toFixed(2)} / 赠金 ¥${Number(q.grantedBalance).toFixed(2)}）${low ? '，余额偏低请及时充值' : ''}`);
      const used = q.dailyUsed != null ? Math.max(0, Math.round(Number(q.dailyUsed) || 0)) : (days.length ? Math.max(0, Math.round(Number(days[days.length - 1].calls) || 0)) : 0);
      if (Number(q.dailyCap) > 0) lines.push(`- 今日模型调用：${used} / ${q.dailyCap} 次（剩余 ${Math.max(0, q.dailyCap - used)} 次）`);
      else lines.push(`- 今日模型调用：${used} 次（每日上限未设，不限制）`);
    } else if (q && q.supported) {
      lines.push(`- AI 剩余额度：查询失败（${q.error || q.reason || '未知原因'}）`);
    } else {
      lines.push(`- AI 剩余额度：暂不可查（${(q && (q.reason || q.error)) || '未返回额度信息'}）`);
    }
    lines.push(`- 记忆：${h.memory.sources} 个神经元，${h.memory.tunnels} 条隧道，已遗忘 ${h.memory.forgotten} 条，平均清晰度 ${pct(h.memory.clarity)}`);
    lines.push(`- 经历流事件：${t.events} 件；写下 ${t.wrote} 篇；交付 ${t.made} 个文件`);
    lines.push('');
    lines.push(`## 每日明细`);
    lines.push('| 日期 | 对话 | 总对话 | 事件 | 交付 | tokens | 费用 |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const d of days) lines.push(`| ${d.date} | ${d.chat} | ${d.feed} | ${d.events} | ${d.made} | ${d.tokensIn + d.tokensOut} | ${costText(d.costKnown ? d.cost : null)} |`);
    lines.push('');
    lines.push(`## 用量（按用途）`);
    lines.push('| 用途 | 调用 | 输入 | 输出 | 费用 |');
    lines.push('|---|---|---|---|---|');
    for (const p of act.purposes || []) lines.push(`| ${p.label} | ${p.calls} | ${p.input} | ${p.output} | ${costText(p.costKnown ? p.cost : null)} |`);
    if ((h.journal || []).length) {
      lines.push('');
      lines.push(`## 这周它经历了什么`);
      for (const e of h.journal.slice(0, 10)) lines.push(`- ${timeText(e.at)} ${JOURNAL_LABEL[e.kind] || e.kind}：${e.text}`);
    }
    return lines.join('\n');
  }

  /* ---------------- 7) AI 自学习 ---------------- */
  function renderLearning(body) {
    const h = report;
    const l = h.learning;
    const learnedSources = (graph.sources || []).filter((s) => s.kind);
    const skills = l.skills || [];
    const methods = l.methods || [];
    const proposals = l.proposals || [];
    const p = h.psyche || {};
    body.innerHTML = `
      <div class="hub-learn">
        <div class="hub-kpis hub-kpis-5">
          <div><b>${l.learned.lesson}</b><span>心得</span></div>
          <div><b>${l.learned.belief}</b><span>信念</span></div>
          <div><b>${l.learned.gap}</b><span>空缺</span></div>
          <div><b>${l.learned.self}</b><span>自我</span></div>
          <div><b>${methods.length}</b><span>自己总结的方法</span></div>
        </div>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>学来的心得与信念</h4><span>从真实对话里沉淀的神经元 · 共 ${learnedSources.length} 条</span></div>
          ${learnedSources.length ? `<div class="hub-learn-list">${learnedSources.map((s) => `<div class="hub-learn-row">
            <span class="hub-kind ${esc(s.kind)}">${esc(s.kindName || KIND_LABEL[s.kind] || s.kind)}</span>
            <div class="hub-learn-main"><b>${esc(s.title || '')}</b><small>${esc((graph.regions[s.region] || {}).name || s.region || '')} · 清晰度 ${pct(s.clarity)}${s.confidence != null ? ` · 把握 ${pct(s.confidence)}` : ''}${s.reads ? ` · 读过 ${s.reads} 次` : ''}</small></div>
          </div>`).join('')}</div>` : `<p class="hub-hint">还没有学来的心得或信念。在对话里纠正它、告诉它你的偏好，它会把做法慢慢沉淀下来。</p>`}
        </section>
        <div class="hub-two">
          <section class="hub-panel">
            <div class="hub-panel-h"><h4>技能开关</h4><span>${skills.filter((s) => s.on).length} / ${skills.length} 已开启</span></div>
            <div class="hub-skills">
              ${skills.map((s) => `<button type="button" class="hub-skill${s.on ? ' on' : ''}" data-hub-skill="${esc(s.id)}" data-on="${s.on ? '1' : '0'}" title="${esc(s.desc || '')}"><i></i><b>${esc(s.name || s.id)}</b><small>${esc(s.desc || '')}</small><em>${s.on ? '已开' : '关闭'}</em></button>`).join('')}
            </div>
          </section>
          <section class="hub-panel">
            <div class="hub-panel-h"><h4>此刻的它</h4><span>${esc(p.moodText || '')}</span></div>
            <div class="hub-self">
              ${(p.self || []).length ? `<div class="hub-side-lab">自我认知</div>${p.self.map((x) => `<div class="hub-self-row"><span>${esc(x.text)}</span><small>把握 ${pct(x.confidence)}</small></div>`).join('')}` : `<p class="hub-hint">还没有形成明确的自我认知。</p>`}
              ${(p.wants || []).length ? `<div class="hub-side-lab">此刻想要</div>${p.wants.map((x) => `<div class="hub-self-row"><span>${esc(x.text)}</span><small>${esc(x.word || '')}</small></div>`).join('')}` : ''}
              ${(p.cares || []).length ? `<div class="hub-side-lab">在意的事</div>${p.cares.map((x) => `<div class="hub-self-row"><span>${esc(x.text)}</span><small>${Number(x.valence) >= 0 ? '偏正面' : '偏负面'}</small></div>`).join('')}` : ''}
            </div>
          </section>
        </div>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>自己总结的方法</h4><span>${methods.length} 条</span></div>
          ${methods.length ? methods.map((m) => `<details class="hub-method"><summary><b>${esc(m.name || '未命名方法')}</b><span>${esc(m.when || '')}</span></summary><pre>${esc(m.steps || '')}</pre></details>`).join('') : `<p class="hub-hint">还没有总结出方法。多问它几类相似的问题，它会自己提炼做法。</p>`}
        </section>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>自我改进提案</h4><span>${proposals.length} 条</span></div>
          ${proposals.length ? proposals.map((x) => `<div class="hub-learn-row"><span class="hub-kind">${esc(x.status || '待定')}</span><div class="hub-learn-main"><b>${esc(x.title || x.id)}</b><small>${esc(x.id)}${x.at ? ` · ${esc(timeText(x.at))}` : ''}</small></div></div>`).join('') : `<p class="hub-hint">暂无提案。它在遇到反复出错时，会提出改自己代码的建议，等你决定。</p>`}
        </section>
        <section class="hub-panel">
          <div class="hub-panel-h"><h4>它是怎么学的</h4><span>规则在 src/learning.js，不规定它学成什么样</span></div>
          <ul class="hub-bullets">
            <li><b>心得</b>：每种做法有一个「预期后果」，每次真实结果按差值修正；用户的正反馈、纠正都会改它。</li>
            <li><b>信念</b>：看法随证据改，不是一次对话就定死。</li>
            <li><b>空缺</b>：被纠正、被问住的地方会留下「还不知道」，等以后补上。</li>
            <li><b>自我</b>：从它自己说过的话和用户的回应里认识自己。</li>
            <li><b>睡眠整理</b>：睡一觉时把白天的念头整理、概括成规律，同时巩固常用的隧道。</li>
          </ul>
          <div class="hub-actions">
            <button type="button" class="qbtn on" data-hub-act="mem-sleep"><b>让它整理记忆</b></button>
            <button type="button" class="qbtn" data-hub-goto="brain"><b>打开脑图</b></button>
          </div>
        </section>
      </div>`;
  }

  /* ---------------- 事件（每个挂载点各自监听，按所在模块重绘） ---------------- */
  function handlersFor(ctx) {
    const cur = () => ctx;
    const rerender = () => renderModule(cur());

    const onClick = async (e) => {
      const t = e.target.closest ? e.target.closest('button, a, .hub-mem-row') : null;
      if (!t) return;
      if (t.closest('[data-hub-refresh]')) { refresh(true); return; }
      if (t.classList.contains('hub-mem-row')) { openMem(t.getAttribute('data-mem-id')); return; }
      const sub = t.closest('[data-hub-sub]');
      if (sub) { toolboxSub = sub.getAttribute('data-hub-sub') || 'formula'; rerender(); return; }
      const askBtn = t.closest('[data-hub-ask]');
      if (askBtn) {
        const q = askBtn.getAttribute('data-hub-ask') || '';
        if (typeof ask === 'function') ask(q);
        return;
      }
      const goBtn = t.closest('[data-hub-goto]');
      if (goBtn) {
        const dest = goBtn.getAttribute('data-hub-goto');
        if (typeof go === 'function') go(dest);
        return;
      }
      const exp = t.closest('[data-hub-export]');
      if (exp) {
        const kind = exp.getAttribute('data-hub-export');
        try {
          if (kind === 'feed') {
            const feed = await api('/api/feed');
            downloadText(`zhiyuanzhongshu-feed-${Date.now()}.json`, JSON.stringify(feed, null, 2), 'application/json');
          } else if (kind === 'made') {
            const made = await api('/api/made');
            downloadText(`zhiyuanzhongshu-made-${Date.now()}.json`, JSON.stringify(made, null, 2), 'application/json');
          } else if (kind === 'library') {
            const lib = await api('/api/library');
            downloadText(`zhiyuanzhongshu-library-${Date.now()}.json`, JSON.stringify(lib, null, 2), 'application/json');
          }
          say('已导出');
        } catch (err) { say(err.message || '导出失败'); }
        return;
      }
      const skill = t.closest('[data-hub-skill]');
      if (skill) {
        const id = skill.getAttribute('data-hub-skill');
        const on = skill.getAttribute('data-on') === '1';
        skill.disabled = true;
        try {
          const res = await api('/api/skills', { id, on: !on });
          if (report && report.learning) report.learning.skills = res.skills || report.learning.skills;
          say(`已${on ? '关闭' : '开启'}技能`);
          rerender();
        } catch (err) { say(err.message || '切换失败'); skill.disabled = false; }
        return;
      }
      const actEl = t.closest('[data-hub-act]');
      const act = actEl ? actEl.getAttribute('data-hub-act') : '';
      if (!act) return;
      if (act === 'reload') { refresh(true); return; }
      if (act === 'zy-recheck') {
        actEl.disabled = true;
        try {
          const zy = await api('/api/zhiyuan/status?force=1');
          if (report) report.zhiyuanLink = zy;
          renderModule('overview');
          say(zy && zy.summary ? zy.summary : '已重新检查接入状态');
        } catch (err) { say(err.message || '检查失败'); }
        finally { actEl.disabled = false; }
        return;
      }
      if (act === 'fq') {
        const q = $('#hubFq'); const out = $('#hubFqOut');
        if (!q || !out) return;
        const r = parseFormulaQuery(q.value);
        out.innerHTML = r
          ? `<div class="hub-result"><b>${esc(r.tip)}</b><code>${esc(r.formula)}</code><small>${esc(r.note)}</small></div>`
          : `<div class="hub-hint">未识别到可匹配的公式，请换一种说法（例如「回款率」「人均产值」「条件求和」），或从下方模板库选择。</div>`;
        return;
      }
      if (act === 'fe') {
        const f = $('#hubFe'); const out = $('#hubFeOut');
        if (!f || !out) return;
        const r = explainFormula(f.value);
        out.innerHTML = `<div class="hub-result"><b>${esc(r.summary)}</b>${r.found.map((x) => `<div class="hub-fn"><code>${esc(x.name)}</code><span>${esc(x.desc)}</span></div>`).join('')}</div>`;
        return;
      }
      if (act === 'conv') {
        const input = $('#hubConvIn'); const fmtEl = $('#hubConvFmt'); const tableEl = $('#hubConvTable'); const out = $('#hubConvOut');
        if (!input || !out) return;
        let rows;
        try { rows = parseTable(input.value); } catch { rows = null; }
        if (!rows || !rows.length) { out.innerHTML = `<div class="hub-hint">没解析出数据：请粘贴带表头的 CSV / TSV，或 JSON 对象数组。</div>`; return; }
        const fmt = fmtEl ? fmtEl.value : 'json';
        const table = (tableEl && tableEl.value.trim().replace(/[^\w\u4e00-\u9fa5]/g, '_')) || 'table_name';
        let text; let name; let mime;
        if (fmt === 'sql') { text = rowsToSQL(rows, table); name = `${table}.sql`; mime = 'text/plain;charset=utf-8'; }
        else if (fmt === 'csv') { text = rowsToCSV(rows); name = `${table}.csv`; mime = 'text/csv;charset=utf-8'; }
        else { text = JSON.stringify(rows, null, 2); name = `${table}.json`; mime = 'application/json;charset=utf-8'; }
        out.innerHTML = `<div class="hub-result"><b>已解析 ${rows.length} 行 · ${Object.keys(rows[0] || {}).length} 列</b><pre class="hub-pre">${esc(text.slice(0, 1200))}${text.length > 1200 ? '\n…' : ''}</pre></div>`;
        downloadText(name, text, mime);
        say(`已转换并下载 ${name}`);
        return;
      }
      if (act === 'sum') {
        const input = $('#hubSumIn'); const nEl = $('#hubSumN'); const out = $('#hubSumOut');
        if (!input || !out) return;
        const r = summarizeText(input.value, nEl ? parseInt(nEl.value, 10) : 3);
        if (!r.summary) { out.innerHTML = `<div class="hub-hint">请先粘贴需要摘要的文本。</div>`; return; }
        out.innerHTML = `<div class="hub-result"><b>摘要（${r.detail.sentences} 句 / ${r.detail.words} 字，压缩至 ${r.detail.ratio}%）</b><p class="hub-sum-text">${esc(r.summary)}</p>${r.keywords && r.keywords.length ? `<div class="hub-chips">${r.keywords.map((k) => `<span>${esc(k)}</span>`).join('')}</div>` : ''}</div>`;
        return;
      }
      if (act === 'sum-ask') {
        const input = $('#hubSumIn');
        const text = input ? input.value.trim() : '';
        if (!text) { say('先粘贴要总结的文本'); return; }
        if (typeof ask === 'function') ask(`请帮我总结下面这段文字，给出要点与结论：\n\n${text.slice(0, 4000)}`);
        return;
      }
      if (act === 'mem-mk') {
        const mk = actEl.getAttribute('data-mk') || '';
        memState.mk = memState.mk === mk ? '' : mk;
        memState.limit = 60;
        paintMemProfile();
        drawMemList();
        return;
      }
      if (act === 'mem-portrait') {
        try {
          const p = await loadMemProfile(true);
          if (!p || p.error) { say((p && p.error) || '记忆画像还没算好，稍后再试'); return; }
          const md = portraitMarkdown(p);
          downloadText(`知远中枢-记忆画像-${md.day}.md`, md.text, 'text/markdown;charset=utf-8');
          say('记忆画像已导出 Markdown');
        } catch (err) { say(err.message || '导出画像失败'); }
        return;
      }
      if (act === 'mem-open') { openMem(actEl.getAttribute('data-id')); return; }
      if (act === 'mem-close') { memState.open = ''; memState.detail = null; drawMemDetail(); drawMemList(); return; }
      if (act === 'mem-more') { memState.limit += 60; drawMemList(); return; }
      if (act === 'mem-forget') {
        const id = actEl.getAttribute('data-id');
        const title = (memState.detail && memState.detail.title) || '这条记忆';
        if (!(await askConfirm({ title: '忘掉这条记忆', text: `让知远中枢忘掉「${title}」？\n\n碎片会归档到遗忘区，节点和与它相连的隧道会移除，不能撤销。`, ok: '忘掉', danger: true }))) return;
        t.disabled = true;
        try {
          await api('/api/memory/forget', { id });
          memState.open = ''; memState.detail = null;
          say('已忘掉这条记忆');
          await Promise.all([loadReport(true), loadGraph(true)]);
          rerender();
        } catch (err) { say(err.message || '没忘掉'); t.disabled = false; }
        return;
      }
      if (act === 'mem-sleep') {
        if (!(await askConfirm({ title: '让它整理记忆', text: '让它现在整理一遍记忆？\n\n会把攒下的念头整理进记忆、重温旧记忆、总结规律、反思，整理完会在对话里告诉你结果。没开「精力与困意」时直接整理（不睡）；开着时它会睡一觉。', ok: '让它整理' }))) return;
        t.disabled = true;
        try {
          const r = await api('/api/tidy', {});
          say(r && r.tidying ? '它开始整理了，整理完会在对话里说结果' : r && r.sleeping ? '它开始睡了，整理完会自己醒' : '它现在正忙，暂时没整理');
          await loadReport(true);
          rerender();
        } catch (err) { say(err.message || '现在整理不了'); t.disabled = false; }
        return;
      }
      if (act === 'advisor-refresh') { refresh(true); return; }
      if (act === 'save-daily-cap') {
        const input = document.getElementById('hubDailyCap');
        const raw = input ? String(input.value || '').trim() : '';
        const n = Number(raw);
        if (raw === '' || !Number.isFinite(n) || n < 0 || n > 100000) {
          say('每日调用上限要填 0 ~ 100000 的整数（0 = 不限制）');
          return;
        }
        actEl.disabled = true;
        try {
          const res = await api('/api/config/daily-cap', { dailyCap: Math.round(n) });
          if (report && report.quota) {
            report.quota.dailyCap = res.dailyCap;
            if (res.dailyUsed != null) report.quota.dailyUsed = res.dailyUsed;
          }
          say(res.dailyCap > 0 ? `每日调用上限已设为 ${res.dailyCap} 次` : '已取消每日调用上限（不限制）');
          rerender();
        } catch (err) { say(err.message || '保存失败'); actEl.disabled = false; }
        return;
      }
      if (act === 'weekly-copy') {
        try {
          await navigator.clipboard.writeText(weeklyCopy || '');
          say('报告已复制到剪贴板');
        } catch { say('浏览器不允许写剪贴板，请手动复制页面内容'); }
        return;
      }
    };

    const onInput = (e) => {
      const id = e.target && e.target.id;
      if (id === 'hubMemQ') { memState.q = e.target.value; memState.limit = 60; scheduleMemSearch(); }
    };
    const onChange = (e) => {
      const id = e.target && e.target.id;
      if (id === 'hubMemRegion') { memState.region = e.target.value; memState.limit = 60; drawMemList(); }
      else if (id === 'hubMemKind') { memState.kind = e.target.value; memState.limit = 60; drawMemList(); }
      else if (id === 'hubMemSort') { memState.sort = e.target.value; memState.limit = 60; drawMemList(); }
    };
    const onKeydown = (e) => {
      if (e.key !== 'Enter') return;
      const id = e.target && e.target.id;
      if (id === 'hubFq') { e.preventDefault(); const b = document.querySelector('[data-hub-act="fq"]'); if (b) b.click(); }
      else if (id === 'hubFe') { e.preventDefault(); const b = document.querySelector('[data-hub-act="fe"]'); if (b) b.click(); }
    };
    return { onClick, onInput, onChange, onKeydown };
  }
  for (const [name, m] of Object.entries(mounts)) {
    const h = handlersFor(name);
    m.root.addEventListener('click', h.onClick);
    m.root.addEventListener('input', h.onInput);
    m.root.addEventListener('change', h.onChange);
    m.root.addEventListener('keydown', h.onKeydown);
  }

  return {
    show,
    openMemory,
    refresh: () => refresh(true),
  };
}
