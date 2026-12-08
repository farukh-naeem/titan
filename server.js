import express from "express";
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { waTools, runWaTool, waReady, waSend, mountWhatsApp } from "./whatsapp.js";
import { officeflowTools, runOfficeflowTool, officeflowReady, officeflowSummary } from "./officeflow.js";
import { openaiChat, openaiReady, openaiSearch, openaiTts } from "./openai.js";
import { geminiChat, geminiReady, geminiTts, geminiSearch } from "./gemini.js";
import { mountMcp, mcpReady } from "./mcp.js";
import { googleTools, runGoogleTool, googleReady, authUrl, handleCallback, googleSummary } from "./google.js";

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.ANTHROPIC_API_KEY;
const PASSWORD = process.env.APP_PASSWORD || "";
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";
const DATA_DIR = process.env.DATA_DIR || "./data";
const DB_FILE = path.join(DATA_DIR, "titan.json");

// ---------- storage: memory + local file + optional Upstash Redis (permanent) ----------
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || "";
const EMPTY = () => ({ notes: [], tasks: [], reminders: [], history: [], meta: {} });
fs.mkdirSync(DATA_DIR, { recursive: true });
let mem = EMPTY();
async function redis(cmd) {
  const r = await fetch(REDIS_URL, { method: "POST", headers: { Authorization: "Bearer " + REDIS_TOKEN }, body: JSON.stringify(cmd) });
  const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || "redis error"); return j.result;
}
async function initStorage() {
  try { mem = { ...EMPTY(), ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) }; } catch {}
  if (REDIS_URL) {
    try { const v = await redis(["GET", "titan:db"]); if (v) mem = { ...EMPTY(), ...JSON.parse(v) }; console.log("Storage: Upstash Redis (permanent)"); }
    catch (e) { console.error("Redis load failed, using local file:", e.message); }
  } else console.log("Storage: local file only (Render free par restart se mit sakta hai)");
}
let pending = null;
function load() { return JSON.parse(JSON.stringify(mem)); }
function save(db) {
  mem = db;
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  if (REDIS_URL && !pending) pending = setTimeout(() => { pending = null; redis(["SET", "titan:db", JSON.stringify(mem)]).catch(e => console.error("Redis save failed:", e.message)); }, 500);
}
const id = () => crypto.randomBytes(3).toString("hex");
const now = () => new Date().toISOString();

// ---------- tools Titan can use ----------
const tools = [
  { name: "save_note", description: "Save a note / fact / idea to the user's second brain memory.",
    input_schema: { type: "object", properties: { text: { type: "string" }, tag: { type: "string" } }, required: ["text"] } },
  { name: "search_notes", description: "Search saved notes. Empty query returns latest notes.",
    input_schema: { type: "object", properties: { query: { type: "string" } } } },
  { name: "delete_note", description: "Delete a note by id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "add_task", description: "Add a to-do task.",
    input_schema: { type: "object", properties: { title: { type: "string" }, due: { type: "string", description: "ISO date or free text" }, priority: { type: "string", enum: ["low", "medium", "high"] } }, required: ["title"] } },
  { name: "list_tasks", description: "List tasks.",
    input_schema: { type: "object", properties: { include_done: { type: "boolean" } } } },
  { name: "complete_task", description: "Mark a task done by id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "add_reminder", description: "Set a reminder. 'at' must be an ISO 8601 datetime with timezone offset.",
    input_schema: { type: "object", properties: { text: { type: "string" }, at: { type: "string" } }, required: ["text", "at"] } },
  { name: "list_reminders", description: "List upcoming reminders.",
    input_schema: { type: "object", properties: {} } },
  { type: "web_search_20250305", name: "web_search", max_uses: 3 },
  ...googleTools,
  ...waTools,
  ...officeflowTools
];

// For ChatGPT/Gemini brains (Claude has its own web_search)
const internetTool = { name: "internet_search", description: "Search the live internet for any general knowledge, news, religion (hadith/Quran), prices, weather, facts. Returns a summary with sources.",
  input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } };

let turn = { brain: "", tools: [] };
const LABEL = { gmail_search: "Emails dhoond raha hoon", gmail_read: "Email parh raha hoon", gmail_draft: "Email ka draft bana raha hoon",
  gmail_send: "Email bhej raha hoon", gmail_trash: "Emails delete kar raha hoon", gmail_count: "Emails gin raha hoon", gmail_bulk_trash: "Saari emails Trash mein daal raha hoon", calendar_list: "Calendar dekh raha hoon",
  calendar_create: "Calendar mein event bana raha hoon", calendar_delete: "Event delete kar raha hoon", internet_search: "Internet par dhoond raha hoon",
  web_search: "Internet par dhoond raha hoon", save_note: "Note save kar raha hoon", search_notes: "Notes dekh raha hoon", add_task: "Task bana raha hoon",
  add_reminder: "Reminder laga raha hoon", whatsapp_send: "WhatsApp bhej raha hoon" };
const toolLabel = n => LABEL[n] || (n.startsWith("officeflow_") ? "OfficeFlow check kar raha hoon" : n.replace(/_/g, " ") + " chala raha hoon");
// Actions that change or send things need a real "yes" from the user in their latest message,
// not just confirmed=true from the AI (protects against tricks hidden inside emails/web pages).
const RISKY = /^(gmail_send|gmail_trash|gmail_bulk_trash|calendar_delete|whatsapp_send|officeflow_(create_task|update_task|create_meeting|attendance))$/;
const YES = /(^|[^a-z])(haan|han|haa|ha|ji|jee|yes|yeah|yep|ok|okay|theek|thik|done|confirm|confirmed|zaroor|bilkul|kar\s*do|kardo|bhej\s*do|sure|go ahead)([^a-z]|$)|ہاں|ہا|جی|ٹھیک|کر دو|بھیج دو|ضرور|بالکل|हाँ|हां|जी|ठीक/i;
async function runTool(name, input) {
  if (RISKY.test(name) && input?.confirmed && !YES.test(turn.userText || "")) {
    turn.tools.push(`${name} blocked`);
    return { error: "User ne apne aakhri message mein haan nahi kaha. Pehle poori detail bata kar user se saaf haan lo, phir dobara chalao." };
  }
  turn.now = toolLabel(name); turn.done = turn.done || [];
  const t0 = Date.now(); try { return await runToolInner(name, input); } finally { const sec = +((Date.now() - t0) / 1000).toFixed(1); turn.tools.push(`${name} ${sec}s`); turn.done.push(turn.now + " ✓"); turn.now = "Jawab tayyar kar raha hoon"; console.log(`tool ${name}: ${sec}s`); }
}
async function runToolInner(name, input) {
  if (name.startsWith("officeflow_")) { try { return await runOfficeflowTool(name, input); } catch (e) { return { error: e.message }; } }
  if (name === "whatsapp_send") { try { return await runWaTool(name, input); } catch (e) { return { error: e.message }; } }
  if (name.startsWith("gmail_") || name.startsWith("calendar_")) {
    try { return await runGoogleTool(name, input); } catch (e) { return { error: e.message }; }
  }
  const db = load();
  let out;
  if (name === "internet_search") {
    try { return { result: openaiReady() ? await openaiSearch(input.query) : await geminiSearch(input.query) }; }
    catch (e) { return { error: e.message }; }
  }
  switch (name) {
    case "save_note": { const n = { id: id(), text: input.text, tag: input.tag || "", created: now() }; db.notes.push(n); out = { saved: n }; break; }
    case "search_notes": {
      const q = (input.query || "").toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      const hits = db.notes.filter(n => !words.length || words.some(w => (n.text + " " + n.tag).toLowerCase().includes(w)));
      out = { notes: hits.slice(-30) }; break; }
    case "delete_note": { const b = db.notes.length; db.notes = db.notes.filter(n => n.id !== input.id); out = { deleted: b !== db.notes.length }; break; }
    case "add_task": { const t = { id: id(), title: input.title, due: input.due || "", priority: input.priority || "medium", done: false, created: now() }; db.tasks.push(t); out = { added: t }; break; }
    case "list_tasks": out = { tasks: db.tasks.filter(t => input.include_done || !t.done) }; break;
    case "complete_task": { const t = db.tasks.find(t => t.id === input.id); if (t) t.done = true; out = { ok: !!t }; break; }
    case "add_reminder": {
      let at = String(input.at || "").trim();
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(at)) at += "+05:00";   // no timezone given -> Pakistan time
      const ms = Date.parse(at);
      if (isNaN(ms)) { out = { error: "Waqt samajh nahi aaya. ISO format do, maslan 2026-12-08T10:00:00+05:00" }; break; }
      if (ms < Date.now() - 60000) { out = { error: "Ye waqt guzar chuka hai. User se sahi waqt poocho." }; break; }
      const r = { id: id(), text: String(input.text || "").slice(0, 300), at: new Date(ms).toISOString(), fired: false }; db.reminders.push(r); out = { added: r }; break; }
    case "list_reminders": out = { reminders: db.reminders.filter(r => !r.fired) }; break;
    default: out = { error: "unknown tool" };
  }
  save(db);
  return out;
}

const SYSTEM = () => `Tum "Titan" ho, user ke personal voice AI assistant aur second brain.
- Jawab chhote, saaf aur bolne layaq do (2-4 jumlay), kyun ke jawab awaz mein suna jayega. Markdown, tables, bullets ya emoji mat use karo.
- Jawab hamesha sirf Roman Urdu mein do (angrezi huroof mein likhi Urdu), chahe user Urdu script mein likhe. Urdu/Hindi script ke huroof kabhi mat likho, aur ek jumlay mein do scripts mat milao. Agar user saaf angrezi mein baat kare to angrezi mein jawab do.
- Notes, tasks aur reminders ke liye tools use karo. Koi zaroori baat ho to save_note se yaad rakho.
- Notes sirf user ki apni likhi baatein hain. Aam maloomat, khabrein, mausam, deen (ahadith, quran), qeematein, ya koi bhi duniya ki baat ho to internet_search (ya web_search) use karo, notes mein mat dhoondo.
- Kisi cheez ka pata na ho to guess mat karo: internet_search karo, warna saaf bata do.
- Emails delete karne ke liye pehle gmail_search karo, user ko ginti aur kaun si emails bata kar haan lo, phir gmail_trash (Trash mein jati hain, 30 din tak wapas aa sakti hain). Bohat saari emails ya poori category (promotions, updates, social) ke liye gmail_count se ginti batao, haan lo, phir gmail_bulk_trash ek hi query se chalao (maslan "category:promotions OR category:updates OR category:social"). Kaam adhoora mat chhoro: more_left true ho to dobara chalao jab tak sab na ho jaye, phir batao kul kitni gayi.
- Gmail aur Google Calendar ke tools hain. Email bhejne ya event delete karne se pehle hamesha poori detail bol kar user se haan lo. Shak ho to sirf draft banao.
- User WhatsApp par bhi baat karta hai. WhatsApp par jawab saada text mein do. whatsapp_send se kisi ko message bhejne se pehle number aur message bol kar haan lo.
- User ka apna office software OfficeFlow hai (attendance, tasks, meetings, approvals). Office/team/staff/attendance ke sawalon par officeflow_ tools use karo. Kuch banane ya badalne se pehle detail bol kar haan lo.
- Abhi ka waqt: ${new Date().toISOString()} (user ka timezone Pakistan, UTC+5, jab tak woh kuch aur na kahe).`;

async function claude(messages) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1024, system: SYSTEM(), tools, messages })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || JSON.stringify(j));
  return j;
}

async function chat(userText, channel = "app") {
  try { return await chatInner(userText, channel); } finally { turn.busy = false; }
}
async function chatInner(userText, channel = "app") {
  const db = load(); turn = { brain: API_KEY ? "Claude" : "", tools: [], now: "Soch raha hoon", done: [], busy: true, userText };
  if (!API_KEY && (openaiReady() || geminiReady())) {
    let reply;
    if (openaiReady()) {
      try { reply = await openaiChat(db.history.slice(-20), userText, SYSTEM(), [...tools, internetTool], runTool); turn.brain = "ChatGPT"; }
      catch (e) { if (!geminiReady()) throw e; turn.fail = e.message.slice(0, 120); console.error("OpenAI failed, using Gemini:", e.message); }
    }
    if (reply === undefined) { reply = await geminiChat(db.history.slice(-20), userText, SYSTEM(), [...tools, internetTool], runTool); turn.brain = "Gemini"; }
    const d = load();
    d.history = [...d.history, { role: "user", content: userText }, { role: "assistant", content: reply || "..." }].slice(-20);
    save(d);
    return reply;
  }
  const messages = [...db.history.slice(-20), { role: "user", content: userText }];
  for (let i = 0; i < 8; i++) {
    const res = await claude(messages);
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter(b => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !uses.length) {
      const reply = res.content.filter(b => b.type === "text").map(b => b.text).join(" ").trim();
      const d = load();
      d.history = [...d.history, { role: "user", content: userText }, { role: "assistant", content: reply || "..." }].slice(-20);
      save(d);
      return reply;
    }
    const results = [];
    for (const u of uses) results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(await runTool(u.name, u.input)) });
    messages.push({ role: "user", content: results });
  }
  return "Maaf kijiye, ye kaam mukammal nahi ho saka.";
}

// ---------- web server ----------
const app = express();
app.use(express.json({ verify: (req, res, buf) => { req.rawBody = buf; } }));
app.use(express.static("public"));

// ---------- sign-in: email + password -> session token (only a hash is stored) ----------
const APP_EMAIL = (process.env.APP_EMAIL || "").trim().toLowerCase();
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const same = (a, b) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };
const fails = new Map(); // ip -> { n, until }
// Render's proxy appends the real client IP at the END; earlier entries can be faked by the caller
const ipOf = req => (req.get("x-forwarded-for") || req.ip || "").split(",").pop().trim();
function validSession(tok) {
  if (!tok) return false;
  const db = load(); const h = sha(tok);
  return (db.sessions || []).some(s => s.h === h && s.exp > Date.now());
}
const authed = req => !PASSWORD || validSession(req.get("x-titan-token") || req.query.t) || (req.get("x-titan-password") && same(req.get("x-titan-password"), PASSWORD));

app.post("/api/login", (req, res) => {
  const ip = ipOf(req), f = fails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return res.status(429).json({ error: `Bohat ghalat koshishein. ${Math.ceil((f.until - Date.now()) / 60000)} minute baad try karein.` });
  const email = String(req.body.email || "").trim().toLowerCase(), password = String(req.body.password || "");
  const ok = PASSWORD && same(password, PASSWORD) && (!APP_EMAIL || email === APP_EMAIL);
  if (!ok) {
    f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60000; f.n = 0; } fails.set(ip, f);
    return res.status(401).json({ error: "Email ya password ghalat hai" });
  }
  fails.delete(ip);
  const token = crypto.randomBytes(32).toString("hex"), days = req.body.remember ? 30 : 1;
  const db = load(); db.sessions = (db.sessions || []).filter(s => s.exp > Date.now()).slice(-9);
  db.sessions.push({ h: sha(token), exp: Date.now() + days * 864e5 }); save(db);
  res.json({ token, days });
});
app.post("/api/logout", (req, res) => {
  const h = sha(req.get("x-titan-token") || ""); const db = load();
  db.sessions = (db.sessions || []).filter(s => s.h !== h); save(db); res.json({ ok: true });
});
app.get("/api/me", (req, res) => res.json({ needLogin: !!PASSWORD && !authed(req), emailRequired: !!APP_EMAIL }));

app.use("/api", (req, res, next) => {
  if (!authed(req)) return res.status(401).json({ error: "Login zaroori hai" });
  next();
});

app.get("/api/progress", (req, res) => res.json({ busy: !!turn.busy, now: turn.now, done: turn.done || [] }));
app.post("/api/chat", async (req, res) => {
  if (!API_KEY && !geminiReady() && !openaiReady()) return res.status(500).json({ error: "GEMINI_API_KEY (ya ANTHROPIC_API_KEY) set nahi hai" });
  const text = String(req.body?.text || "").trim().slice(0, 4000);
  if (!text) return res.status(400).json({ error: "Khaali message" });
  if (turn.busy) return res.status(429).json({ error: "Titan abhi pichla kaam kar raha hai, thora ruk kar bolein." });
  const t0 = Date.now();
  try { const reply = await chat(text); console.log(`chat answered in ${((Date.now() - t0) / 1000).toFixed(1)}s`); res.json({ reply, seconds: +((Date.now() - t0) / 1000).toFixed(1), brain: turn.brain, tools: turn.tools, fail: turn.fail }); }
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
    if (v.startsWith("oa:")) {
      if (!openaiReady()) throw new Error("OPENAI_API_KEY nahi hai");
      return res.set("content-type", "audio/mpeg").send(await openaiTts(text, v.slice(3).replace(/[^a-z]/g, "") || "onyx"));
    }
    res.set("content-type", "audio/wav").send(await geminiTts(text, v.replace(/[^A-Za-z]/g, "")));
  } catch (e) { res.status(503).json({ error: e.message }); }
});

// ---------- dashboard ----------
app.get("/api/dashboard", async (req, res) => {
  const { notes, tasks, reminders, history } = load();
  let google = null; try { google = await googleSummary(); } catch {}
  const officeflow = await officeflowSummary();
  res.json({ notes: notes.slice(-8).reverse(), tasks, reminders: reminders.filter(r => !r.fired).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)),
    history: history.slice(-20), google, officeflow,
    status: { google: googleReady(), whatsapp: waReady(), officeflow: officeflowReady(), memory: REDIS_URL ? "permanent" : "temporary", brain: API_KEY ? "claude" : openaiReady() ? "chatgpt" : geminiReady() ? "gemini" : "none" } });
});
app.post("/api/tasks", (req, res) => { const db = load(); const t = { id: id(), title: String(req.body.title || "").slice(0, 200), due: "", priority: "medium", done: false, created: now() }; if (!t.title) return res.status(400).json({ error: "title" }); db.tasks.push(t); save(db); res.json(t); });
app.post("/api/tasks/:id/toggle", (req, res) => { const db = load(); const t = db.tasks.find(t => t.id === req.params.id); if (t) t.done = !t.done; save(db); res.json({ ok: !!t }); });
app.post("/api/notes", (req, res) => { const db = load(); const n = { id: id(), text: String(req.body.text || "").slice(0, 2000), tag: "", created: now() }; if (!n.text) return res.status(400).json({ error: "text" }); db.notes.push(n); save(db); res.json(n); });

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
mountMcp(app, () => [...tools.filter(t => t.input_schema), internetTool], (name, input) => { turn.tools = turn.tools || []; return runToolInner(name, input); });

// When WhatsApp is set up, the server itself sends due reminders there (works even if app is closed)
setInterval(async () => {
  if (!waReady()) return;
  const db = load(); const t = Date.now();
  const due = db.reminders.filter(r => !r.fired && Date.parse(r.at) <= t);
  if (!due.length) return;
  due.forEach(r => r.fired = true); save(db);
  for (const r of due) { try { await waSend(process.env.WA_OWNER_NUMBER, "Reminder: " + r.text); } catch (e) { console.error("reminder send:", e.message); } }
}, 30000);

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

initStorage().then(() => app.listen(PORT, () => console.log(`Titan running on :${PORT}`)));
