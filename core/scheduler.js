// P2 Scheduler: saved jobs that run on their own (once, every N minutes, daily, weekly).
// Data: db.jobs (one record per job) and db.executions (run history, newest 300 kept).
// Safety:
//  - A job never runs a "risky" action (send/delete email, WhatsApp send, OfficeFlow changes). Those still need the user's live "haan".
//  - Idempotent: each run takes a lock "titan:v2:run:<job>:<slot>" (Redis SET NX), so two servers or two ticks never run the same slot twice.
//  - Failures retry up to job.maxRetries times (2, 4, 8 minutes later), then the job moves to its next slot.
//  - Runs only when Titan is not busy with a chat; otherwise it waits for the next tick.
// Times: Pakistan time (UTC+5, no daylight saving).
import { load, save, id, now, REDIS_URL, redis } from "./store.js";
import { audit } from "./audit.js";

const OFF = 5 * 3600e3;                       // UTC+5
const MAX_EXEC = 300, MIN_EVERY = 5;
export const BLOCKED = /^(gmail_send|gmail_trash|gmail_bulk_trash|calendar_delete|whatsapp_send|officeflow_(create_task|update_task|create_meeting|attendance)|notify_settings_set|create_research_job|automation_.*)$/;
const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
let cfg = { chat: null, runTool: null, isBusy: () => false, deliver: null };
export function configureScheduler(c) { cfg = { ...cfg, ...c }; }

// ---- schedule maths ----
const hhmm = s => { const m = /^(\d{1,2}):(\d{2})$/.exec(String(s || "").trim()); if (!m || +m[1] > 23 || +m[2] > 59) return null; return +m[1] * 60 + +m[2]; };
function parseAt(at) {
  let s = String(at || "").trim();
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(s)) s += "+05:00";
  return Date.parse(s);
}
// Next run strictly after `after` (ms). Returns null when the schedule has no more runs.
export function nextRun(sch, after) {
  if (sch.type === "once") { const t = parseAt(sch.at); return t > after ? t : null; }
  if (sch.type === "every") return after + sch.minutes * 60e3;
  const mins = hhmm(sch.time);
  const local = new Date(after + OFF); // UTC fields of this = Pakistan wall clock
  for (let d = 0; d <= 7; d++) {
    const day = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d));
    if (sch.type === "weekly" && day.getUTCDay() !== DAYS.indexOf(sch.day)) continue;
    const t = day.getTime() + mins * 60e3 - OFF;
    if (t > after) return t;
  }
  return null;
}
function validSchedule(s) {
  if (!s || typeof s !== "object") return "schedule chahiye";
  if (s.type === "once") { const t = parseAt(s.at); if (isNaN(t)) return "'at' ka waqt samajh nahi aaya (ISO, maslan 2026-12-09T09:00:00+05:00)"; if (t < Date.now() - 60e3) return "Ye waqt guzar chuka hai"; return null; }
  if (s.type === "every") { if (!(+s.minutes >= MIN_EVERY && +s.minutes <= 10080)) return `minutes ${MIN_EVERY} se 10080 ke darmiyan ho`; return null; }
  if (s.type === "daily") return hhmm(s.time) == null ? "time HH:MM (Pakistan time) ho" : null;
  if (s.type === "weekly") return hhmm(s.time) == null || !DAYS.includes(s.day) ? "weekly ke liye day (mon..sun) aur time HH:MM chahiye" : null;
  return "schedule.type: once | every | daily | weekly";
}
const fmt = ms => ms ? new Date(ms + OFF).toISOString().slice(0, 16).replace("T", " ") + " PKT" : "-";
const view = j => ({ id: j.id, name: j.name, kind: j.kind, prompt: j.prompt, tool: j.tool, schedule: j.schedule, status: j.status,
  next_run: fmt(j.nextRun), last_run: fmt(j.lastRun), last_ok: j.lastOk, runs: j.runs || 0, fails: j.fails || 0 });

// ---- CRUD ----
export function createJob(input) {
  const name = String(input.name || "").trim().slice(0, 100);
  const kind = input.tool ? "tool" : "prompt";
  if (!name) return { error: "name chahiye" };
  if (kind === "prompt" && !String(input.prompt || "").trim()) return { error: "prompt chahiye (Titan ko kya karna hai)" };
  if (kind === "tool" && BLOCKED.test(input.tool)) return { error: `'${input.tool}' khud-ba-khud nahi chal sakta (bhejna/mitana har baar user ki haan maangta hai)` };
  const sch = { type: input.schedule?.type, at: input.schedule?.at, minutes: input.schedule?.minutes != null ? +input.schedule.minutes : undefined, time: input.schedule?.time, day: String(input.schedule?.day || "").toLowerCase().slice(0, 3) || undefined };
  const bad = validSchedule(sch); if (bad) return { error: bad };
  const db = load(); db.jobs = db.jobs || [];
  if (db.jobs.filter(j => j.status === "active").length >= 50) return { error: "50 se zyada active automations nahi ho saktin" };
  const j = { id: id(), name, kind, prompt: kind === "prompt" ? String(input.prompt).slice(0, 2000) : undefined, tool: kind === "tool" ? String(input.tool) : undefined,
    args: kind === "tool" ? (input.args && typeof input.args === "object" ? input.args : {}) : undefined, schedule: sch, deliver: input.deliver === "none" ? "none" : "auto",
    status: "active", maxRetries: Math.min(5, Math.max(0, input.max_retries ?? 2)), attempt: 0, runs: 0, fails: 0, created: now() };
  j.nextRun = sch.type === "every" ? Date.now() + sch.minutes * 60e3 : nextRun(sch, Date.now() - 1);
  db.jobs.push(j); save(db); audit({ type: "job", name: "create", ok: true });
  return { created: view(j) };
}
export function listJobs(all) { return (load().jobs || []).filter(j => all || j.status !== "cancelled").map(view); }
export function setStatus(jobId, action) {
  const db = load(); const j = (db.jobs || []).find(x => x.id === jobId);
  if (!j) return { error: "Ye automation nahi mili" };
  if (j.status === "cancelled" || j.status === "done") return { error: `Ye automation pehle hi ${j.status} hai` };
  if (action === "pause") j.status = "paused";
  if (action === "cancel") j.status = "cancelled";
  if (action === "resume") { j.status = "active"; j.attempt = 0; if (!j.nextRun || j.nextRun < Date.now()) j.nextRun = j.schedule.type === "once" ? Math.max(Date.now(), parseAt(j.schedule.at)) : nextRun(j.schedule, Date.now()); }
  save(db); audit({ type: "job", name: action, ok: true });
  return { ok: true, job: view(j) };
}
export function history(jobId, limit = 20) {
  return (load().executions || []).filter(e => !jobId || e.jobId === jobId).slice(-Math.min(100, +limit || 20)).reverse();
}

// ---- running ----
const memLocks = new Map();
async function lock(key) {
  if (REDIS_URL) { try { return (await redis(["SET", "titan:v2:run:" + key, "1", "NX", "EX", "86400"])) === "OK"; } catch { /* Redis down: fall through to memory lock */ } }
  if (memLocks.has(key)) return false; memLocks.set(key, Date.now());
  for (const [k, t] of memLocks) if (t < Date.now() - 864e5) memLocks.delete(k);
  return true;
}
let ticking = false;
export async function tick(source = "timer") {
  if (ticking) return { skipped: "already running" };
  ticking = true; const ran = [];
  try {
    const due = (load().jobs || []).filter(j => j.status === "active" && j.nextRun && j.nextRun <= Date.now()).sort((a, b) => a.nextRun - b.nextRun);
    for (const j0 of due) {
      if (cfg.isBusy()) { ran.push({ id: j0.id, skipped: "busy" }); break; }
      const slot = `${j0.id}:${j0.nextRun}:${j0.attempt || 0}`;
      if (!(await lock(slot))) { ran.push({ id: j0.id, skipped: "locked" }); continue; }
      const t0 = Date.now(); let ok = false, output = "", error = "";
      try {
        if (j0.kind === "tool") {
          if (BLOCKED.test(j0.tool)) throw new Error("blocked tool");
          const r = await cfg.runTool(j0.tool, j0.args || {});
          if (r?.error) throw new Error(String(r.error)); output = JSON.stringify(r);
        } else {
          output = String(await cfg.chat(j0.prompt, "scheduler") || "");
        }
        ok = true;
      } catch (e) { error = String(e.message || e).slice(0, 300); }
      const ms = Date.now() - t0;
      // re-load: the job may have been paused/cancelled while it ran
      const db = load(); const j = (db.jobs || []).find(x => x.id === j0.id); if (!j) continue;
      j.lastRun = t0; j.lastOk = ok; j.runs = (j.runs || 0) + 1; if (!ok) j.fails = (j.fails || 0) + 1;
      const retry = !ok && (j.attempt || 0) < (j.maxRetries ?? 2);
      if (retry) { j.attempt = (j.attempt || 0) + 1; j.nextRun = Date.now() + 2 ** j.attempt * 60e3; }
      else { j.attempt = 0; j.nextRun = nextRun(j.schedule, Math.max(Date.now(), j0.nextRun)); if (!j.nextRun && j.status === "active") j.status = "done"; }
      db.executions = [...(db.executions || []), { id: id(), jobId: j.id, job: j.name, at: new Date(t0).toISOString(), ok, ms, attempt: j0.attempt || 0, source,
        output: output.slice(0, 1500), error: error || undefined, willRetry: retry || undefined }].slice(-MAX_EXEC);
      save(db);
      audit({ type: "job", name: "run", source, ok, ms, error: error || undefined });
      ran.push({ id: j.id, ok });
      if (j.deliver !== "none" && cfg.deliver && (ok ? j0.kind === "prompt" && output : !retry)) { try { await cfg.deliver(ok ? `⏰ ${j.name}` : `⚠️ Automation fail: ${j.name}`, ok ? output : error); } catch (e) { console.error("job deliver:", e.message); } }
    }
  } finally { ticking = false; }
  return { ran };
}

// ---- AI / MCP tools ----
export const automationTools = [
  { name: "automation_create", description: "Create a scheduled automation that Titan runs by itself. Either 'prompt' (what Titan should do, e.g. 'meri pending tasks ka khulasa do') or 'tool' + 'args' (a safe read-only tool). Sending/deleting is NOT allowed in automations. Times are Pakistan time (UTC+5). Confirm details with the user first.",
    input_schema: { type: "object", properties: {
      name: { type: "string" }, prompt: { type: "string" }, tool: { type: "string" }, args: { type: "object" },
      schedule: { type: "object", description: "{type:'once', at:'2026-12-09T09:00:00+05:00'} | {type:'every', minutes:60} | {type:'daily', time:'08:30'} | {type:'weekly', day:'mon', time:'09:00'}",
        properties: { type: { type: "string", enum: ["once", "every", "daily", "weekly"] }, at: { type: "string" }, minutes: { type: "number" }, time: { type: "string" }, day: { type: "string", enum: DAYS } }, required: ["type"] },
      deliver: { type: "string", enum: ["auto", "none"], description: "auto = notify the owner with the result (bell/push, and WhatsApp/email if on)" }, max_retries: { type: "number" } }, required: ["name", "schedule"] } },
  { name: "automation_list", description: "List scheduled automations with status and next run.", input_schema: { type: "object", properties: { include_cancelled: { type: "boolean" } } } },
  { name: "automation_pause", description: "Pause an automation by id.", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "automation_resume", description: "Resume a paused automation by id.", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "automation_cancel", description: "Cancel (stop for good) an automation by id. History is kept.", input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "automation_history", description: "Show recent runs of automations (all, or one job id).", input_schema: { type: "object", properties: { id: { type: "string" }, limit: { type: "number" } } } },
];
export function runAutomationTool(name, input = {}) {
  switch (name) {
    case "automation_create": return createJob(input);
    case "automation_list": return { automations: listJobs(input.include_cancelled) };
    case "automation_pause": return setStatus(input.id, "pause");
    case "automation_resume": return setStatus(input.id, "resume");
    case "automation_cancel": return setStatus(input.id, "cancel");
    case "automation_history": return { runs: history(input.id, input.limit) };
  }
  return { error: "unknown tool" };
}
