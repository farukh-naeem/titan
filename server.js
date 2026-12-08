import express from "express";
import { waReady, waSend, mountWhatsApp } from "./whatsapp.js";
import { officeflowReady, officeflowSummary } from "./officeflow.js";
import { openaiReady, openaiTts } from "./openai.js";
import { geminiReady, geminiTts } from "./gemini.js";
import { mountMcp, mcpReady } from "./mcp.js";
import { googleReady, authUrl, handleCallback, googleSummary } from "./google.js";
import { initStorage, load, save, id, now, REDIS_URL } from "./core/store.js";
import { tools, internetTool, runToolInner } from "./core/tools.js";
import { chat, turn, API_KEY } from "./core/brain.js";
import { mountAuth, authed } from "./core/auth.js";
import { freeMode, setFreeMode } from "./core/mode.js";
import { audit, auditList } from "./core/audit.js";
import { storeStatus } from "./core/store.js";
import { configureScheduler, tick, listJobs, history, createJob, setStatus } from "./core/scheduler.js";
import crypto from "crypto";
import { configureApprovals, listApprovals, decide } from "./core/approvals.js";
import { limit, headers } from "./core/security.js";
import { configureNotify, notify, list as notifList, markRead, settings as notifSettings, setSettings as setNotifSettings, subscribe, unsubscribe, vapid } from "./core/notify.js";
import { emailSelf } from "./google.js";
import { completeTask, dailyBriefing, weeklySummary } from "./core/intel.js";
import { createProject, getProject, searchMemory, related } from "./core/memory.js";
import { createResearchJob, runResearchTool, getReport, searchHistory, TEMPLATES } from "./core/research.js";

const PORT = process.env.PORT || 3000;

// ---------- web server ----------
const app = express();
app.disable("x-powered-by");
app.use(headers);
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.static("public"));

// External cron (cron-job.org) can wake Titan and run due automations: GET/POST /cron/tick/<CRON_SECRET or MCP_SECRET>
const CRON_KEY = process.env.CRON_SECRET || process.env.MCP_SECRET || "";
const cronOk = k => CRON_KEY.length >= 16 && String(k).length === CRON_KEY.length && crypto.timingSafeEqual(Buffer.from(String(k)), Buffer.from(CRON_KEY));
app.use("/cron", limit("cron", 12));
app.use("/mcp", limit("mcp", 120));
app.use("/api/login", limit("login", 20));
app.use("/api", limit("api", 300));
app.all("/cron/tick/:key", async (req, res) => { if (!cronOk(req.params.key)) return res.status(404).json({ error: "not found" }); res.json(await tick("cron")); });

mountAuth(app);

app.get("/api/progress", (req, res) => res.json({ busy: !!turn.busy, now: turn.now, done: turn.done || [] }));
app.post("/api/chat", limit("chat", 20), async (req, res) => {
  if (!API_KEY && !geminiReady() && !openaiReady()) return res.status(500).json({ error: "GEMINI_API_KEY (ya ANTHROPIC_API_KEY) set nahi hai" });
  const text = String(req.body?.text || "").trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: "Khaali message" });
  if (turn.busy) return res.status(429).json({ error: "Titan abhi pichla kaam kar raha hai, thora ruk kar bolein." });
  const t0 = Date.now();
  try { const reply = await chat(text); console.log(`chat answered in ${((Date.now() - t0) / 1000).toFixed(1)}s`); res.json({ reply, seconds: +((Date.now() - t0) / 1000).toFixed(1), brain: turn.brain, tools: turn.tools, fail: turn.fail, approvals: turn.approvals || [] }); }
  catch (e) { console.error(e); res.status(500).json({ error: e.message }); }
  finally { turn.busy = false; }
});

app.get("/api/data", (req, res) => { const { notes, tasks, reminders } = load(); res.json({ notes, tasks, reminders }); });

// Due reminders: client polls this, gets ones that are due and marks them fired
app.get("/api/due", (req, res) => {
  const db = load(); const t = Date.now();
  const due = db.reminders.filter(r => !r.fired && Date.parse(r.at) <= t);
  due.forEach(r => r.fired = true); save(db);
  res.json({ due });
});

// ---------- natural voice ----------
app.post("/api/tts", async (req, res) => {
  try {
    const text = String(req.body.text || "").slice(0, 1500), v = String(req.body.voice || "Kore");
    if (v.startsWith("oa:") && !freeMode()) {
      if (!openaiReady()) throw new Error("OPENAI_API_KEY nahi hai");
      return res.set("content-type", "audio/mpeg").send(await openaiTts(text, v.slice(3).replace(/[^a-z]/g, "") || "onyx"));
    }
    res.set("content-type", "audio/wav").send(await geminiTts(text, v.startsWith("oa:") ? "Charon" : v.replace(/[^A-Za-z]/g, "")));
  } catch (e) { res.status(503).json({ error: e.message }); }
});

// ---------- dashboard ----------
app.get("/api/dashboard", async (req, res) => {
  const { notes, tasks, reminders, history } = load();
  let google = null; try { google = await googleSummary(); } catch {}
  const officeflow = await officeflowSummary();
  res.json({ notes: notes.slice(-8).reverse(), tasks, reminders: reminders.filter(r => !r.fired).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    history: history.slice(-20), google, officeflow,
    status: { google: googleReady(), whatsapp: waReady(), officeflow: officeflowReady(), memory: REDIS_URL ? "permanent" : "temporary", brain: freeMode() ? (geminiReady() ? "gemini (free mode)" : "none") : API_KEY ? "claude" : openaiReady() ? "chatgpt" : geminiReady() ? "gemini" : "none", freeMode: freeMode() } });
});
app.post("/api/tasks", (req, res) => { const db = load(); const t = { id: id(), title: String(req.body.title || "").slice(0, 200), due: "", priority: "medium", done: false, created: now() }; if (!t.title) return res.status(400).json({ error: "title" }); db.tasks.push(t); save(db); res.json(t); });
app.post("/api/tasks/:id/toggle", (req, res) => { const db = load(); const t = db.tasks.find(t => t.id === req.params.id); if (!t) return res.json({ ok: false });
  if (t.done) { t.done = false; delete t.completedAt; save(db); return res.json({ ok: true }); }
  const r = completeTask(db, { id: t.id, force: true }); save(db); res.json(r); });
app.post("/api/notes", (req, res) => { const db = load(); const n = { id: id(), text: String(req.body.text || "").slice(0, 2000), tag: "", created: now() }; if (!n.text) return res.status(400).json({ error: "text" }); db.notes.push(n); save(db); res.json(n); });

app.get("/api/audit", async (req, res) => res.json({ events: await auditList(req.query.limit) }));
app.get("/api/automations", (req, res) => res.json({ automations: listJobs(req.query.all === "1"), runs: history(req.query.id, req.query.limit) }));
app.post("/api/automations", (req, res) => { const r = createJob(req.body || {}); res.status(r.error ? 400 : 200).json(r); });
app.post("/api/automations/:id/:action", (req, res) => { if (!["pause", "resume", "cancel"].includes(req.params.action)) return res.status(404).json({ error: "action" }); const r = setStatus(req.params.id, req.params.action); res.status(r.error ? 400 : 200).json(r); });
app.post("/api/automations-tick", async (req, res) => res.json(await tick("manual")));
app.get("/api/notifications", (req, res) => res.json(notifList(req.query.unread === "1", req.query.limit)));
app.post("/api/notifications/read", (req, res) => res.json(markRead(req.body?.all ? "all" : req.body?.ids || [])));
app.get("/api/notify-settings", (req, res) => res.json(notifSettings()));
app.post("/api/notify-settings", (req, res) => res.json(setNotifSettings(req.body || {})));
app.post("/api/notify-test", async (req, res) => res.json(await notify({ title: "Test notification", body: "Titan ki notification theek chal rahi hai ✅", source: "test" })));
app.get("/api/push/key", (req, res) => res.json({ publicKey: vapid().publicKey }));
app.post("/api/push/subscribe", (req, res) => { const r = subscribe(req.body); res.status(r.error ? 400 : 200).json(r); });
app.post("/api/push/unsubscribe", (req, res) => res.json(unsubscribe(String(req.body?.endpoint || ""))));
app.get("/api/research", (req, res) => { const db = load(); res.json({ templates: Object.fromEntries(Object.entries(TEMPLATES).map(([k, v]) => [k, v.label])), ...searchHistory(req.query.q, req.query.limit),
  reports: (db.reports || []).slice().reverse().map(r => ({ id: r.id, job: r.job, created: r.created, counts: r.counts, summary: r.summary })) }); });
app.get("/api/research/report/:id", (req, res) => { const r = getReport(req.params.id); res.status(r.error ? 404 : 200).json(r); });
app.post("/api/research", (req, res) => { const r = createResearchJob(req.body || {}); res.status(r.error ? 400 : 200).json(r); });
app.post("/api/research/:id/run", async (req, res) => { const r = await runResearchTool("execute_research", { id: req.params.id, wait: !!req.body?.wait }); res.status(r.error ? 400 : 200).json(r); });
app.get("/api/projects", (req, res) => res.json(getProject(req.query.p)));
app.post("/api/projects", (req, res) => { const r = createProject(req.body || {}); res.status(r.error ? 400 : 200).json(r); });
app.get("/api/memory/search", async (req, res) => { const r = req.query.related ? await related(req.query.related) : await searchMemory(req.query.q, { project: req.query.project, limit: +req.query.limit || 15 }); res.status(r.error ? 404 : 200).json(r); });
app.get("/api/briefing-data", async (req, res) => res.json(req.query.week ? await weeklySummary() : await dailyBriefing()));
app.get("/api/approvals", (req, res) => res.json({ pending: listApprovals() }));
app.post("/api/approvals/:id/:action", async (req, res) => { if (!["approve", "reject"].includes(req.params.action)) return res.status(404).json({ error: "action" });
  const r = await decide(req.params.id, req.params.action === "approve"); const { code, ...body } = r; res.status(code || 200).json(body); });
app.get("/api/system", (req, res) => res.json({ store: storeStatus(), freeMode: freeMode(), uptimeSec: Math.round(process.uptime()) }));
app.post("/api/settings", (req, res) => { if (typeof req.body?.freeMode === "boolean") setFreeMode(req.body.freeMode); res.json({ freeMode: freeMode() }); });
app.post("/api/reset-chat", (req, res) => { const db = load(); db.history = []; save(db); res.json({ ok: true }); });

// ---------- Google connect (password via ?p=) ----------
app.get("/auth/google", (req, res) => {
  if (!authed(req)) return res.status(401).send("Pehle Titan mein login karein");
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.BASE_URL) return res.status(500).send("GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET / BASE_URL set nahi hain");
  res.redirect(authUrl());
});
app.get("/auth/google/callback", async (req, res) => {
  try {
    const rt = await handleCallback(req.query.code, req.query.state);
    res.send(`<body style="font-family:sans-serif;background:#0b0f1a;color:#eee;padding:24px"><h2>Google connect ho gaya</h2>
<p>Isay hamesha ke liye save karne ke liye: Render &rarr; titan &rarr; Environment mein naya variable banayein:</p>
<p><b>GOOGLE_REFRESH_TOKEN</b></p><textarea style="width:100%;height:90px">${rt}</textarea>
<p>Ye token kisi ko na dikhayein. Save karne ke baad <a style="color:#f5b942" href="/">Titan par wapas jayein</a>.</p></body>`);
  } catch (e) { res.status(400).send("Error: " + String(e.message).replace(/[<>&"]/g, "")); }
});
// Full ChatGPT connector URL, only for the logged-in owner (behind the /api login check)
app.get("/api/mcp-url", (req, res) => {
  if (!mcpReady()) return res.status(400).json({ error: "Render mein MCP_SECRET (kam az kam 16 huroof) set nahi hai" });
  const base = (process.env.BASE_URL || `${req.protocol}://${req.get("host")}`).replace(/\/$/, "");
  res.json({ url: `${base}/mcp/${process.env.MCP_SECRET}` });
});
app.get("/api/status", (req, res) => res.json({ google: googleReady(), whatsapp: waReady() }));
mountWhatsApp(app, chat);
// ChatGPT connector (MCP). ChatGPT itself asks the user before write actions, so the in-app "haan" check is not used here.
mountMcp(app, () => [...tools.filter(t => t.input_schema), internetTool], async (name, input) => { const t0 = Date.now(); let out;
  try { out = await runToolInner(name, input); return out; } finally { audit({ type: "tool", name, source: "mcp", ok: !out?.error, ms: Date.now() - t0, error: out?.error }); } });

// When WhatsApp is set up, the server itself sends due reminders there (works even if app is closed)
// P3: due reminders also go out as notifications (phone push / WhatsApp / own email, per settings), even if the app is closed.
// "notified" is separate from "fired" so the open app still shows and speaks the reminder.
setInterval(async () => {
  const db = load(); const t = Date.now();
  const due = db.reminders.filter(r => !r.notified && Date.parse(r.at) <= t && Date.parse(r.at) > t - 6 * 3600e3);
  if (!due.length) return;
  due.forEach(r => r.notified = true); save(db);
  for (const r of due) { try { await notify({ title: "⏰ Reminder", body: r.text, source: "reminder" }); } catch (e) { console.error("reminder notify:", e.message); } }
}, +process.env.REMINDER_TICK_MS || 30000);

app.get("/health", (req, res) => res.send("ok"));
// Never show internal error details (file paths, stack) to the browser
app.use((err, req, res, next) => {
  const st = err.status || err.statusCode || 500;
  if (st >= 500) console.error(err);
  res.status(st).json({ error: st === 413 ? "Message bohat lamba hai" : st === 400 ? "Ghalat request" : "Server error" });
});
// ---------- daily morning briefing on WhatsApp ----------
const BRIEF_AT = process.env.BRIEFING_TIME || "08:00"; // Pakistan time, HH:MM; "off" to disable
const TZ = process.env.TIMEZONE || "Asia/Karachi";
function localParts() {
  const f = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date()).map(x => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour === "24" ? "00" : p.hour}:${p.minute}` };
}
async function sendBriefing() {
  const text = await chat("Subah ki briefing banao: aaj ki Google Calendar meetings, pichle 24 ghante ki zaroori unread emails (sirf ahem wali), meri pending tasks aur aaj ke reminders. Chhota rakho, WhatsApp ke liye. Jo cheez connected na ho usay skip karo.", "briefing");
  await waSend(process.env.WA_OWNER_NUMBER, text);
}
setInterval(async () => {
  if (!waReady() || BRIEF_AT === "off") return;
  const { date, time } = localParts();
  const db = load();
  if (time >= BRIEF_AT && db.meta.lastBriefing !== date) {
    db.meta.lastBriefing = date; save(db);
    try { await sendBriefing(); } catch (e) { console.error("briefing:", e.message); }
  }
}, 60000);
app.post("/api/briefing", async (req, res) => {
  try { await sendBriefing(); res.json({ ok: true }); } catch (e) { res.status(500).json({ error: e.message }); }
});

configureScheduler({ chat, runTool: runToolInner, isBusy: () => !!turn.busy,
  deliver: (title, body) => notify({ title, body, source: "automation" }) });
configureApprovals(runToolInner);
configureNotify({ googleReady, emailSelf, waReady, waSend });
setInterval(() => tick("timer").catch(e => console.error("scheduler:", e.message)), +process.env.SCHEDULER_TICK_MS || 60000);
initStorage().then(() => app.listen(PORT, () => console.log(`Titan running on :${PORT}`)));
