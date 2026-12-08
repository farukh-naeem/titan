// P6 Intelligence: smarter tasks + briefings built from real data only.
// - Tasks: 5 priorities, due dates with overdue, repeating tasks, "depends on" other tasks, projects. Old tasks keep working.
// - Daily briefing / weekly summary / calendar conflicts / email thread / business opportunities.
// Each part collects data from its own source; if a source is not connected or fails, the briefing says so instead of guessing.
// No extra AI calls here (no cost): the tools return facts + a short text, and the chat brain phrases them.
import { load, save, id, now } from "./store.js";
import { googleReady, runGoogleTool, gmailThread, gmailFollowups } from "../google.js";
import { officeflowReady, runOfficeflowTool } from "../officeflow.js";

const OFF = 5 * 3600e3;
export const PRIORITIES = ["critical", "high", "medium", "low", "someday"];
const PRANK = Object.fromEntries(PRIORITIES.map((p, i) => [p, i]));
export const normPriority = p => { const x = String(p || "medium").toLowerCase(); return PRIORITIES.includes(x) ? x : x === "urgent" ? "critical" : "medium"; };
const pkDate = (ms = Date.now()) => new Date(ms + OFF).toISOString().slice(0, 10);
// a task's due moment (ms) or null if due is free text / empty. A plain date counts as end of that day (PKT).
export function dueMs(due) {
  const s = String(due || "").trim(); if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return Date.parse(s + "T23:59:59+05:00");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s)) { const t = Date.parse(/[zZ]|[+-]\d{2}:?\d{2}$/.test(s) ? s : s + "+05:00"); return isNaN(t) ? null : t; }
  return null;
}
export function taskView(t, all) {
  const d = dueMs(t.due), open = !t.done;
  const deps = (t.dependsOn || []).map(x => all.find(y => y.id === x)).filter(Boolean);
  return { ...t, priority: normPriority(t.priority), overdue: open && d != null && d < Date.now(), due_today: open && d != null && pkDate(d) === pkDate(),
    blocked_by: deps.filter(x => !x.done).map(x => ({ id: x.id, title: x.title })) };
}
export const sortTasks = ts => ts.slice().sort((a, b) => (a.done - b.done) || (b.overdue - a.overdue) || (PRANK[a.priority] - PRANK[b.priority]) || ((dueMs(a.due) ?? 9e15) - (dueMs(b.due) ?? 9e15)));
function nextDue(due, recur) {
  const base = dueMs(due) ?? Date.now(); const d = new Date(base + OFF);
  const step = { daily: 1, weekly: 7 }[recur];
  if (step) d.setUTCDate(d.getUTCDate() + step);
  else if (recur === "monthly") d.setUTCMonth(d.getUTCMonth() + 1);
  else if (recur === "weekdays") { do d.setUTCDate(d.getUTCDate() + 1); while ([0, 6].includes(d.getUTCDay())); }
  const iso = d.toISOString().slice(0, 10);
  return /T/.test(String(due)) ? iso + String(due).slice(10) : iso;
}

// ---- task operations used by the existing tools (add_task / list_tasks / complete_task keep their names and old fields) ----
export function addTask(db, i) {
  const deps = Array.isArray(i.depends_on) ? i.depends_on.filter(x => db.tasks.some(t => t.id === x)) : [];
  const pr = i.project ? (db.projects || []).find(p => p.id === i.project || p.name.toLowerCase() === String(i.project).toLowerCase()) : null;
  const t = { id: id(), title: String(i.title || "").slice(0, 300), due: i.due || "", priority: normPriority(i.priority), done: false, created: now(),
    ...(["daily", "weekly", "monthly", "weekdays"].includes(i.repeat) && { repeat: i.repeat }), ...(deps.length && { dependsOn: deps }), ...(pr && { project: pr.id }) };
  db.tasks.push(t); return { added: t };
}
export function listTasks(db, i = {}) {
  let ts = db.tasks.map(t => taskView(t, db.tasks)).filter(t => i.include_done || !t.done);
  if (i.overdue_only) ts = ts.filter(t => t.overdue);
  if (i.priority) ts = ts.filter(t => t.priority === normPriority(i.priority));
  if (i.project) { const pr = (db.projects || []).find(p => p.id === i.project || p.name.toLowerCase() === String(i.project).toLowerCase()); ts = ts.filter(t => pr && t.project === pr.id); }
  return { tasks: sortTasks(ts), overdue: ts.filter(t => t.overdue).length };
}
export function completeTask(db, i) {
  const t = db.tasks.find(x => x.id === i.id); if (!t) return { ok: false };
  const v = taskView(t, db.tasks);
  if (v.blocked_by.length && !i.force) return { ok: false, error: `Pehle ye kaam khatam karein: ${v.blocked_by.map(b => b.title).join(", ")}. (Phir bhi karna ho to force=true)` };
  t.done = true; t.completedAt = now();
  let next;
  if (t.repeat) { next = { ...t, id: id(), done: false, completedAt: undefined, created: now(), due: nextDue(t.due, t.repeat) }; delete next.completedAt; db.tasks.push(next); }
  return { ok: true, ...(next && { next_repeat: { id: next.id, due: next.due } }) };
}

// ---- helpers for briefings ----
async function safe(fn) { try { return await fn(); } catch (e) { return { error: String(e.message || e).slice(0, 150) }; } }
const dayBounds = (offsetDays = 0) => { const d = pkDate(Date.now() + offsetDays * 864e5); return { from: d + "T00:00:00+05:00", to: d + "T23:59:59+05:00", date: d }; };
export function conflicts(events) {
  const ev = (events || []).filter(e => /T/.test(e.start || "") && /T/.test(e.end || "")).map(e => ({ ...e, s: Date.parse(e.start), e2: Date.parse(e.end) })).sort((a, b) => a.s - b.s);
  const out = [];
  for (let i = 0; i < ev.length; i++) for (let k = i + 1; k < ev.length && ev[k].s < ev[i].e2; k++)
    out.push({ a: ev[i].title, a_time: ev[i].start, b: ev[k].title, b_time: ev[k].start, overlap_min: Math.round((Math.min(ev[i].e2, ev[k].e2) - ev[k].s) / 60000) });
  return out;
}
export function opportunities(db, query = "", withinDays = 60) {
  const today = pkDate(), lim = pkDate(Date.now() + withinDays * 864e5), q = String(query || "").toLowerCase();
  const seen = new Map();
  for (const r of (db.reports || []).slice().reverse()) for (const it of r.items || []) {
    if (!it.deadline || it.deadline < today || it.deadline > lim) continue;
    if (q && !`${it.title} ${it.org} ${it.summary}`.toLowerCase().includes(q)) continue;
    const k = (it.url || it.title).toLowerCase(); if (seen.has(k)) continue;
    seen.set(k, { title: it.title, org: it.org, url: it.url, deadline: it.deadline, days_left: Math.round((Date.parse(it.deadline) - Date.parse(today)) / 864e5), status: it.status, report: r.id, found: r.created.slice(0, 10) });
  }
  const rank = { verified: 0, unverified: 1, manual: 2 };
  return [...seen.values()].sort((a, b) => (rank[a.status] - rank[b.status]) || (a.days_left - b.days_left));
}

export async function dailyBriefing() {
  const db = load(); const T = dayBounds(0);
  const tl = listTasks(db).tasks;
  const out = { date: T.date,
    tasks: { overdue: tl.filter(t => t.overdue).map(t => ({ title: t.title, due: t.due, priority: t.priority })), due_today: tl.filter(t => t.due_today).map(t => ({ title: t.title, priority: t.priority })),
      top: tl.filter(t => !t.overdue && !t.due_today && ["critical", "high"].includes(t.priority)).slice(0, 5).map(t => ({ title: t.title, priority: t.priority })) },
    reminders: (db.reminders || []).filter(r => !r.fired && pkDate(Date.parse(r.at)) === T.date).map(r => ({ text: r.text, at: r.at })) };
  if (googleReady()) {
    const cal = await safe(() => runGoogleTool("calendar_list", { from: T.from, to: T.to }));
    out.calendar = cal.error ? cal : { events: cal.events, conflicts: conflicts(cal.events) };
    out.email = await safe(async () => ({ important_unread: (await runGoogleTool("gmail_search", { query: "is:unread is:important newer_than:1d", max: 5 })).emails?.map(e => ({ from: e.from, subject: e.subject })),
      unread_total: (await runGoogleTool("gmail_count", { query: "is:unread in:inbox" })).count }));
    out.follow_ups = await safe(() => gmailFollowups(14, 5));
  } else out.calendar = out.email = { error: "Google connected nahi" };
  if (officeflowReady()) {
    out.office_mine = await safe(() => runOfficeflowTool("officeflow_my_day", {}));     // personal
    out.office_team = await safe(async () => { const o = await runOfficeflowTool("officeflow_overview", {}); return o.stats || o; });  // team
  }
  out.opportunities = opportunities(db, "", 14).slice(0, 5);
  out.text = briefText(out); return out;
}
function briefText(b) {
  const L = [`☀️ Briefing ${b.date}`];
  L.push(b.tasks.overdue.length ? `⚠️ Overdue kaam (${b.tasks.overdue.length}): ${b.tasks.overdue.map(t => t.title).join(", ")}` : "✅ Koi overdue kaam nahi");
  if (b.tasks.due_today.length) L.push(`📌 Aaj ke kaam: ${b.tasks.due_today.map(t => t.title).join(", ")}`);
  if (b.tasks.top.length) L.push(`⭐ Ahem: ${b.tasks.top.map(t => t.title).join(", ")}`);
  if (b.reminders.length) L.push(`⏰ Reminders: ${b.reminders.map(r => r.text).join(", ")}`);
  if (b.calendar?.events) { L.push(b.calendar.events.length ? `📅 Meetings: ${b.calendar.events.map(e => `${(e.start || "").slice(11, 16) || "din bhar"} ${e.title}`).join(", ")}` : "📅 Aaj koi meeting nahi");
    if (b.calendar.conflicts.length) L.push(`❗ Takrao: ${b.calendar.conflicts.map(c => `${c.a} / ${c.b}`).join("; ")}`); }
  else L.push("📅 Calendar: " + (b.calendar?.error || "-"));
  if (b.email?.important_unread) L.push(`✉️ Unread: ${b.email.unread_total ?? "?"}${b.email.important_unread.length ? " · ahem: " + b.email.important_unread.map(e => e.subject).join(", ") : ""}`);
  else if (b.email?.error) L.push("✉️ Email: " + b.email.error);
  if (Array.isArray(b.follow_ups) && b.follow_ups.length) L.push(`↩️ Jawab ka intezar (${b.follow_ups.length}): ${b.follow_ups.map(f => f.subject).join(", ")}`);
  if (b.office_team && !b.office_team.error) L.push(`🏢 Team: present ${b.office_team.present ?? "?"}, late ${b.office_team.late ?? "?"}, absent ${b.office_team.absent ?? "?"}`);
  if (b.office_mine && !b.office_mine.error) L.push(`👤 Mera OfficeFlow din: ${(b.office_mine.items || []).length} plan, ${(b.office_mine.dueTasks || []).length} due`);
  if (b.opportunities.length) L.push(`💼 Qareeb deadlines: ${b.opportunities.map(o => `${o.title} (${o.days_left} din, ${o.status})`).join("; ")}`);
  return L.join("\n");
}

export async function weeklySummary() {
  const db = load(); const since = Date.now() - 7 * 864e5, inWeek = s => s && Date.parse(s) >= since;
  const tv = db.tasks.map(t => taskView(t, db.tasks));
  const runs = (db.executions || []).filter(e => inWeek(e.at));
  const reps = (db.reports || []).filter(r => inWeek(r.created));
  const out = { from: pkDate(since), to: pkDate(),
    tasks: { completed: tv.filter(t => inWeek(t.completedAt)).map(t => t.title), added: tv.filter(t => inWeek(t.created)).length, open: tv.filter(t => !t.done).length, overdue: tv.filter(t => t.overdue).map(t => t.title) },
    notes_added: db.notes.filter(n => inWeek(n.created)).length,
    automations: { runs: runs.length, failed: runs.filter(r => !r.ok).length },
    research: { reports: reps.length, new_items: reps.reduce((s, r) => s + (r.counts?.new || 0), 0), verified: reps.reduce((s, r) => s + (r.counts?.verified || 0), 0) },
    upcoming_deadlines: opportunities(db, "", 7) };
  if (googleReady()) { const nx = await safe(() => runGoogleTool("calendar_list", { from: new Date().toISOString(), to: new Date(Date.now() + 7 * 864e5).toISOString() }));
    out.next_week_meetings = nx.error ? nx : { count: nx.events.length, conflicts: conflicts(nx.events) }; }
  out.text = [`📊 Hafta ${out.from} → ${out.to}`, `✅ Mukammal kaam: ${out.tasks.completed.length}${out.tasks.completed.length ? " (" + out.tasks.completed.slice(0, 8).join(", ") + ")" : ""}`,
    `➕ Naye kaam: ${out.tasks.added} · Khule: ${out.tasks.open} · Overdue: ${out.tasks.overdue.length}`, `📝 Naye notes: ${out.notes_added}`,
    `⏰ Automations: ${out.automations.runs} runs, ${out.automations.failed} fail`, `📑 Research: ${out.research.reports} reports, ${out.research.new_items} naye, ${out.research.verified} verified`,
    out.next_week_meetings?.count != null ? `📅 Agle hafte meetings: ${out.next_week_meetings.count}${out.next_week_meetings.conflicts.length ? `, ${out.next_week_meetings.conflicts.length} takrao` : ""}` : "",
    out.upcoming_deadlines.length ? `💼 7 din mein deadlines: ${out.upcoming_deadlines.map(o => o.title).join(", ")}` : ""].filter(Boolean).join("\n");
  return out;
}

// ---- AI / MCP tools (5) ----
export const intelTools = [
  { name: "generate_daily_briefing", description: "Today's briefing from real data: overdue/due/important tasks, reminders, calendar + conflicts, important unread email, emails waiting for a reply, OfficeFlow (mine vs team), near tender deadlines. Unconnected sources are reported, not guessed.",
    input_schema: { type: "object", properties: {} } },
  { name: "generate_weekly_summary", description: "Summary of the last 7 days (tasks done/added/overdue, notes, automations, research) and next week's meetings/deadlines.", input_schema: { type: "object", properties: {} } },
  { name: "check_calendar_conflicts", description: "Find overlapping Google Calendar events in the next N days (default 7).", input_schema: { type: "object", properties: { days: { type: "number" } } } },
  { name: "summarize_email_thread", description: "Get a whole email conversation (thread_id, or a message id from gmail_search) to summarize: participants, messages oldest->newest, whether the last message was mine (waiting for reply). Or follow_ups=true: list my sent emails with no reply yet.",
    input_schema: { type: "object", properties: { thread_id: { type: "string" }, message_id: { type: "string" }, follow_ups: { type: "boolean" } } } },
  { name: "analyze_business_opportunities", description: "Open opportunities (e.g. tenders) found by research, ranked: verified first, then nearest deadline. Optional keyword filter and days window.",
    input_schema: { type: "object", properties: { query: { type: "string" }, within_days: { type: "number" } } } },
];
export async function runIntelTool(name, i = {}) {
  switch (name) {
    case "generate_daily_briefing": return dailyBriefing();
    case "generate_weekly_summary": return weeklySummary();
    case "check_calendar_conflicts": {
      if (!googleReady()) return { error: "Google connected nahi" };
      const days = Math.min(30, Math.max(1, +i.days || 7));
      const r = await runGoogleTool("calendar_list", { from: new Date().toISOString(), to: new Date(Date.now() + days * 864e5).toISOString() });
      if (r.error) return r; return { days, events: r.events.length, conflicts: conflicts(r.events) };
    }
    case "summarize_email_thread": {
      if (!googleReady()) return { error: "Google connected nahi" };
      if (i.follow_ups) return { waiting_for_reply: await gmailFollowups(14, 15) };
      let tid = i.thread_id;
      if (!tid && i.message_id) { const m = await runGoogleTool("gmail_read", { id: i.message_id }); tid = m.threadId; if (!tid) return { error: "Thread nahi mila" }; }
      if (!tid) return { error: "thread_id ya message_id chahiye" };
      const t = await gmailThread(tid); const last = t.messages.slice(-1)[0];
      return { thread_id: t.id, subject: t.messages[0]?.subject, participants: [...new Set(t.messages.map(m => m.from))], count: t.messages.length, last_from_me: !!last?.fromMe, messages: t.messages };
    }
    case "analyze_business_opportunities": { const o = opportunities(load(), i.query, Math.min(3650, +i.within_days || 60)); return { count: o.length, opportunities: o.slice(0, 30), note: o.length ? undefined : "Research reports mein koi khula mauqa nahi mila. Pehle research job chalayein." }; }
  }
  return { error: "unknown tool" };
}
