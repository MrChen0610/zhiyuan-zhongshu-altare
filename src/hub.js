// 智能中枢（HUB）：把工作台「智能中枢 / 智能体」的模块收进知远中枢——
// 总览、智能工具、记忆管理、诊断与建议、每周使用报告、AI 自学习。
// 这里只做服务端的汇总与报告口径；展示都在 frontend-src/hub.js。
'use strict';

const DAY = 86400000;
// 参考价（元 / 百万 token），只用于界面估算，实际以服务商账单为准
const PRICE_TABLE = {
  'deepseek-chat': { miss: 2, hit: 0.2, out: 3 },
  'deepseek-reasoner': { miss: 4, hit: 1, out: 16 },
};

const PURPOSE_LABELS = [
  ['chat', '对话'],
  ['work', '工作'],
  ['sleep', '睡眠整理'],
  ['tidy', '整理记忆'],
  ['muse', '走神'], ['self', '自省'],
];

function labelOfPurpose(purpose) {
  const p = String(purpose || '');
  if (!p) return '其他';
  for (const [key, label] of PURPOSE_LABELS) {
    if (key.endsWith(':') ? p.startsWith(key) : (p === key || p.startsWith(`${key}:`))) return label;
  }
  return '其他';
}

function costOf(model, input, cached, output) {
  const p = PRICE_TABLE[String(model || '').toLowerCase()];
  if (!p) return null;
  const miss = Math.max(0, (Number(input) || 0) - (Number(cached) || 0));
  return (miss * p.miss + (Number(cached) || 0) * p.hit + (Number(output) || 0) * p.out) / 1e6;
}

// 经历流里适合放进「每周报告 / 最近经历」的事件：不要沉默的内部变化
const JOURNAL_KINDS = new Set([
  'wrote', 'drew', 'slept', 'remembered', 'practiced', 'learned', 'believed', 'did', 'agency', 'meta',
  'put', 'cleared', 'looked', 'saw', 'missed', 'due', 'felt', 'progress', 'thought',
]);

function createHub({ memory, getHistory, getFeed, usageRows, made, files, stream, skills, methods, selfcode, getConfig, getVersion, zone, getSchedule }) {
  /** 最近 n 天的日期键（用户那边日历），从早到晚 */
  function lastDays(n, now) {
    const out = [];
    for (let i = n - 1; i >= 0; i--) out.push(zone.dayOf(now - i * DAY));
    return out;
  }

  function memorySummary(snap) {
    const sources = snap.sources || [];
    const tunnels = snap.tunnels || [];
    const regionCount = {};
    const kindCount = {};
    const toneCount = {};
    let chars = 0;
    let clarity = 0;
    let reads = 0;
    let dormant = 0;
    for (const s of sources) {
      regionCount[s.region] = (regionCount[s.region] || 0) + 1;
      if (s.kind) kindCount[s.kind] = (kindCount[s.kind] || 0) + 1;
      if (s.tone && s.tone.name) toneCount[s.tone.name] = (toneCount[s.tone.name] || 0) + 1;
      chars += Number(s.chars) || 0;
      clarity += Number(s.clarity) || 0;
      reads += Number(s.reads) || 0;
    }
    for (const t of tunnels) {
      const flags = Number(t[5]) || 0; // 位 0 = 沉寂，位 1 = 未定型
      if (flags & 1) dormant++;
    }
    const regions = Object.entries(snap.regions || {}).map(([key, r]) => ({
      key,
      name: r.name || key,
      role: r.role || '',
      count: regionCount[key] || 0,
      at: Number(r.at) || 0,
    })).sort((a, b) => (snap.regions[a.key].order ?? 99) - (snap.regions[b.key].order ?? 99) || a.key.localeCompare(b.key));
    const learned = snap.learned || {};
    const learnedTotal = Object.values(learned).reduce((n, v) => n + (Number(v) || 0), 0);
    return {
      sources: sources.length,
      tunnels: tunnels.length,
      dormantTunnels: dormant,
      forgotten: Number(snap.forgotten) || 0,
      chars: Math.round(chars),
      clarity: sources.length ? Math.round((clarity / sources.length) * 100) / 100 : 0,
      reads,
      regions,
      kinds: Object.entries(kindCount).map(([kind, count]) => ({ kind, count })),
      tones: Object.entries(toneCount).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count),
      learned: {
        lesson: Number(learned.lesson) || 0,
        belief: Number(learned.belief) || 0,
        gap: Number(learned.gap) || 0,
        self: Number(learned.self) || 0,
      },
      learnedTotal,
      sleeping: !!snap.sleeping,
      lastChatAgo: snap.lastChatAgo || null,
    };
  }

  function activity(now) {
    const days = lastDays(7, now);
    const idx = new Map(days.map((d, i) => [d, i]));
    const empty = (date) => ({
      date, calls: 0, chat: 0, chatUser: 0, feed: 0,
      tokensIn: 0, cached: 0, tokensOut: 0, cost: 0, costKnown: true,
      events: 0, wrote: 0, drew: 0, made: 0, files: 0,
    });
    const rows = days.map(empty);
    const at = (value) => {
      const ms = Number(value) || 0;
      if (!ms) return -1;
      const i = idx.get(zone.dayOf(ms));
      return i == null ? -1 : i;
    };

    for (const m of getHistory() || []) {
      const i = at(m && m.at);
      if (i < 0) continue;
      rows[i].chat++;
      if (m.role === 'user') rows[i].chatUser++;
    }
    const feed = getFeed ? getFeed() : null;
    for (const item of (feed && feed.items) || []) {
      const i = at(item && item.at);
      if (i >= 0) rows[i].feed++;
    }

    const byPurpose = new Map();
    const totalUsage = { calls: 0, input: 0, cached: 0, output: 0, cost: 0, costKnown: true };
    for (const r of usageRows || []) {
      const i = at(r && r.at);
      if (i < 0) continue;
      const row = rows[i];
      const input = Number(r.input) || 0;
      const cached = Number(r.cached) || 0;
      const output = Number(r.output) || 0;
      row.tokensIn += input;
      row.cached += cached;
      row.tokensOut += output;
      row.calls++;
      totalUsage.calls++;
      totalUsage.input += input;
      totalUsage.cached += cached;
      totalUsage.output += output;
      const cost = costOf(r.model, input, cached, output);
      if (cost == null) { row.costKnown = false; totalUsage.costKnown = false; } else { row.cost += cost; totalUsage.cost += cost; }
      const label = labelOfPurpose(r.purpose);
      if (!byPurpose.has(label)) byPurpose.set(label, { label, calls: 0, input: 0, cached: 0, output: 0, cost: 0, costKnown: true });
      const p = byPurpose.get(label);
      p.calls++;
      p.input += input;
      p.cached += cached;
      p.output += output;
      if (cost == null) p.costKnown = false; else p.cost += cost;
    }

    const events = stream && Array.isArray(stream.entries) ? stream.entries : [];
    for (const e of events) {
      const i = at(e && e.at);
      if (i < 0) continue;
      rows[i].events++;
      if (e.kind === 'wrote') rows[i].wrote++;
      else if (e.kind === 'drew') rows[i].drew++;
    }
    for (const f of (made && made.list ? made.list() : [])) {
      const i = at(f && f.at);
      if (i >= 0) rows[i].made++;
    }
    for (const f of (files && files.list ? files.list() : [])) {
      const i = at(f && f.at);
      if (i >= 0) rows[i].files++;
    }

    const totals = {
      calls: 0, chat: 0, chatUser: 0, feed: 0,
      tokensIn: 0, cached: 0, tokensOut: 0, cost: 0, costKnown: true,
      events: 0, wrote: 0, drew: 0, made: 0, files: 0,
    };
    for (const r of rows) {
      for (const k of ['calls', 'chat', 'chatUser', 'feed', 'tokensIn', 'cached', 'tokensOut', 'events', 'wrote', 'drew', 'made', 'files']) totals[k] += r[k];
      if (!r.costKnown) totals.costKnown = false; else totals.cost += r.cost;
    }
    totals.cost = Math.round(totals.cost * 1e6) / 1e6;
    const purposes = [...byPurpose.values()].map((p) => ({ ...p, cost: Math.round(p.cost * 1e6) / 1e6 }));
    const usage = { ...totalUsage, cost: Math.round(totalUsage.cost * 1e6) / 1e6 };
    return { days: rows.map((r) => ({ ...r, cost: Math.round(r.cost * 1e6) / 1e6 })), totals, purposes, usage };
  }

  function journalEntries(now) {
    const since = now - 7 * DAY;
    const entries = (stream && Array.isArray(stream.entries) ? stream.entries : [])
      .filter((e) => e && Number(e.at) >= since && JOURNAL_KINDS.has(e.kind))
      .slice(-60)
      .map((e) => ({ at: Number(e.at) || 0, kind: e.kind, text: String(e.text || '').slice(0, 240) }));
    return entries.reverse();
  }

  function report() {
    const now = Date.now();
    const snap = memory.snapshot();
    const act = activity(now);
    const cfg = (getConfig && getConfig()) || {};
    // 今日一览：今天（按用户时区那一日）的对话、经历、交付与花费
    const todayRow = act.days && act.days.length ? act.days[act.days.length - 1] : null;
    const today = todayRow ? {
      date: todayRow.date,
      chat: todayRow.chat,
      chatUser: todayRow.chatUser,
      feed: todayRow.feed,
      events: todayRow.events,
      wrote: todayRow.wrote,
      drew: todayRow.drew,
      made: todayRow.made,
      files: todayRow.files,
      calls: todayRow.calls,
      tokensIn: todayRow.tokensIn,
      tokensOut: todayRow.tokensOut,
      cost: todayRow.cost,
      costKnown: todayRow.costKnown,
    } : null;
    // 手边放着的事（待办）与定好的事（定时提醒）—— 给总览「今日一览」直接用
    const deskItems = (snap.desk || []).slice(0, 8).map((d) => ({
      id: d.id,
      text: String(d.text || '').slice(0, 140),
      ago: d.ago || '',
      promised: !!d.promised,
      note: d.note ? String(d.note).slice(0, 100) : '',
    }));
    let scheduleAll = [];
    try { scheduleAll = typeof getSchedule === 'function' ? (getSchedule() || []) : []; } catch { scheduleAll = []; }
    return {
      now,
      version: (getVersion && getVersion()) || '',
      profile: {
        version: (getVersion && getVersion()) || '',
        model: cfg.model || '',
        ready: !!(cfg.baseUrl && cfg.model),
      },
      memory: memorySummary(snap),
      psyche: snap.psyche ? {
        mood: snap.psyche.mood,
        moodText: snap.psyche.moodText,
        emotions: snap.psyche.emotions || [],
        wants: (snap.psyche.wants || []).slice(0, 4),
        cares: (snap.psyche.cares || []).slice(0, 4),
        self: (snap.psyche.self || []).slice(0, 4),
        body: snap.psyche.body || null,
      } : null,
      clock: snap.clock || null,
      today,
      deskItems,
      schedule: scheduleAll.slice(0, 8),
      scheduleTotal: scheduleAll.length,
      activity: act,
      journal: journalEntries(now),
      learning: {
        learned: (snap.learned && {
          lesson: Number(snap.learned.lesson) || 0,
          belief: Number(snap.learned.belief) || 0,
          gap: Number(snap.learned.gap) || 0,
          self: Number(snap.learned.self) || 0,
        }) || { lesson: 0, belief: 0, gap: 0, self: 0 },
        skills: (skills && skills.list ? skills.list() : []).map((s) => ({ id: s.id, name: s.name, desc: s.desc || '', on: !!s.on })),
        methods: (methods && methods.list ? methods.list() : []).map((m) => ({ name: m.name || '', when: m.when || '', steps: String(m.steps || '').slice(0, 600) })),
        proposals: (selfcode && selfcode.list ? selfcode.list() : []).map((p) => ({ id: p.id, title: p.title || p.summary || '', status: p.status || '', at: p.at || p.createdAt || 0 })).slice(0, 20),
      },
      notebook: (snap.notebook || []).length,
      desk: (snap.desk || []).length,
      files: {
        made: made && made.list ? made.list().length : 0,
        library: files && files.list ? files.list().length : 0,
      },
    };
  }

  return { report, _memorySummary: memorySummary };
}

module.exports = { createHub, costOf, labelOfPurpose, PRICE_TABLE };
