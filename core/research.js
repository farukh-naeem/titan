// P4 Research engine: saved research jobs -> web search with sources -> structured items -> dedupe against history
// -> verify each item on its own page -> report -> saved (reports + Second Brain note) -> owner notified.
// Honesty rules:
//  - An item is "Verified" ONLY if its page was opened and its deadline/date (and title words) were found on that page.
//  - Otherwise it is an "Unverified lead" (page opened, facts not found) or "Manual check" (page could not be opened).
//  - Nothing is invented: items come only from the search result; empty search = empty report that says so.
// Cost: one web-search call per run (+ page fetches, which are free). Free mode uses Gemini. Daily cap RESEARCH_DAILY_MAX (default 10).
import crypto from "crypto";
import dns from "dns/promises";
import net from "net";
import { load, save, id, now } from "./store.js";
import { audit } from "./audit.js";
import { freeMode } from "./mode.js";
import { openaiReady, openaiSearchSources } from "../openai.js";
import { geminiReady, geminiSearchSources } from "../gemini.js";
import { notify } from "./notify.js";
import { createJob } from "./scheduler.js";

const DAILY_MAX = +process.env.RESEARCH_DAILY_MAX || 10;
const MAX_VERIFY = 12, PAGE_BYTES = 400_000, PAGE_MS = 9000;

export const TEMPLATES = {
  pk_tenders: {
    label: "Pakistan government tenders",
    hint: "Pakistan public procurement / government tenders. Look on official portals such as PPRA (ppra.org.pk), e-PAD (eprocure.gov.pk), PPRA Punjab (eproc.punjab.gov.pk), SPPRA Sindh (sppra.gov.pk), KPPRA (kppra.gov.pk), BPPRA (bppra.gov.pk) and department websites. Only tenders that are still open (closing date in the future).",
  },
  general: { label: "General research", hint: "" },
};

// ---------- helpers ----------
const norm = s => String(s || "").toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, " ").trim();
const urlKey = u => { try { const x = new URL(u); x.hash = ""; for (const k of [...x.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/.test(k)) x.searchParams.delete(k); return (x.host.replace(/^www\./, "") + x.pathname.replace(/\/$/, "") + (x.search || "")).toLowerCase(); } catch { return ""; } };
export const itemKey = it => crypto.createHash("sha1").update(urlKey(it.url) || norm(it.title)).digest("hex").slice(0, 16);
const similar = (a, b) => { const A = new Set(norm(a).split(" ").filter(w => w.length > 2)), B = new Set(norm(b).split(" ").filter(w => w.length > 2)); if (!A.size || !B.size) return 0; let n = 0; for (const w of A) if (B.has(w)) n++; return n / Math.min(A.size, B.size); };

function privateIp(ip) {
  if (net.isIPv4(ip)) { const [a, b] = ip.split(".").map(Number); return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224; }
  if (net.isIPv6(ip)) { const x = ip.toLowerCase(); return x === "::1" || x === "::" || x.startsWith("fc") || x.startsWith("fd") || x.startsWith("fe80") || x.startsWith("::ffff:") && privateIp(x.slice(7)); }
  return true;
}
// Only public https/http pages; never the server's own network (SSRF protection), re-checked on every redirect.
async function safeUrl(u) {
  let x; try { x = new URL(u); } catch { return false; }
  if (!/^https?:$/.test(x.protocol) || x.username || x.password) return false;
  const h = x.hostname.replace(/^\[|\]$/g, "");
  if (/^(localhost|.*\.local|.*\.internal)$/i.test(h)) return false;
  if (net.isIP(h)) return !privateIp(h);
  if (process.env.MOCK_DNS === "1") return true;           // tests only
  try { const all = await dns.lookup(h, { all: true }); return all.length > 0 && all.every(a => !privateIp(a.address)); } catch { return false; }
}
export async function fetchPage(u) {
  let url = u;
  for (let hop = 0; hop < 4; hop++) {
    if (!(await safeUrl(url))) return { error: "blocked or bad url" };
    const ac = new AbortController(); const t = setTimeout(() => ac.abort(), PAGE_MS);
    try {
      const r = await fetch(url, { redirect: "manual", signal: ac.signal, headers: { "user-agent": "Mozilla/5.0 (compatible; TitanResearch/1.0)", accept: "text/html,text/plain,*/*" } });
      if (r.status >= 300 && r.status < 400 && r.headers.get("location")) { url = new URL(r.headers.get("location"), url).href; continue; }
      if (!r.ok) return { error: "HTTP " + r.status, url };
      const type = r.headers.get("content-type") || "";
      if (!/text|html|json|xml/i.test(type) && type) return { error: "not a text page (" + type.split(";")[0] + ")", url };
      const buf = new Uint8Array(await r.arrayBuffer()).slice(0, PAGE_BYTES);
      const html = new TextDecoder().decode(buf);
      const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
      return { text, url };
    } catch (e) { return { error: e.name === "AbortError" ? "timeout" : String(e.message).slice(0, 80), url }; }
    finally { clearTimeout(t); }
  }
  return { error: "too many redirects" };
}

// Date forms a page might use for one ISO date: 2026-12-20, 20-12-2026, 20/12/2026, 20.12.2026, 20 Dec 2026, December 20, 2026 ...
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONF = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
export function dateForms(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || "")); if (!m) return [];
  const [, y, mo, d] = m, D = String(+d), M = +mo - 1;
  return [`${y}-${mo}-${d}`, `${d}-${mo}-${y}`, `${d}/${mo}/${y}`, `${d}.${mo}.${y}`, `${D}/${+mo}/${y}`, `${D}-${+mo}-${y}`,
    `${D} ${MON[M]} ${y}`, `${d} ${MON[M]} ${y}`, `${D} ${MONF[M]} ${y}`, `${d} ${MONF[M]} ${y}`, `${D}-${MON[M]}-${y}`, `${d}-${MON[M]}-${y}`,
    `${MON[M]} ${D}, ${y}`, `${MONF[M]} ${D}, ${y}`, `${MONF[M]} ${D} ${y}`, `${D}th ${MONF[M]} ${y}`, `${D}st ${MONF[M]} ${y}`, `${D}nd ${MONF[M]} ${y}`, `${D}rd ${MONF[M]} ${y}`];
}
export function verifyOnPage(item, text) {
  const t = " " + String(text || "").toLowerCase().replace(/\s+/g, " ") + " ";
  const date = item.deadline || item.published;
  const dateFound = !!date && dateForms(date).some(f => t.includes(f.toLowerCase()));
  const titleFound = similar(item.title, t) >= 0.6;
  return { dateFound, titleFound };
}

function parseItems(text) {
  const s = String(text || ""); const a = s.indexOf("["), b = s.lastIndexOf("]");
  if (a < 0 || b <= a) return null;
  try {
    const arr = JSON.parse(s.slice(a, b + 1));
    if (!Array.isArray(arr)) return null;
    return arr.filter(x => x && typeof x === "object" && x.title).slice(0, 30).map(x => ({
      title: String(x.title).slice(0, 300), org: String(x.org || x.organization || "").slice(0, 200), url: String(x.url || "").slice(0, 1000),
      published: /^\d{4}-\d{2}-\d{2}/.test(x.published || "") ? String(x.published).slice(0, 10) : "",
      deadline: /^\d{4}-\d{2}-\d{2}/.test(x.deadline || "") ? String(x.deadline).slice(0, 10) : "",
      summary: String(x.summary || "").slice(0, 500) }));
  } catch { return null; }
}

// ---------- jobs ----------
export function createResearchJob(i = {}) {
  const name = String(i.name || "").trim().slice(0, 100), topic = String(i.topic || "").trim().slice(0, 1000);
  const template = TEMPLATES[i.template] ? i.template : "general";
  if (!name || !topic) return { error: "name aur topic chahiye" };
  const db = load(); db.rjobs = db.rjobs || [];
  if (db.rjobs.length >= 30) return { error: "30 se zyada research jobs nahi" };
  const pr = i.project ? (db.projects || []).find(p => p.id === i.project || p.name.toLowerCase() === String(i.project).toLowerCase()) : null;
  if (i.project && !pr) return { error: "Project nahi mila" };
  const j = { id: id(), name, topic, template, ...(pr && { project: pr.id }), sources: Array.isArray(i.sources) ? i.sources.map(String).slice(0, 10) : [], created: now(), runs: 0 };
  db.rjobs.push(j); save(db); audit({ type: "research", name: "create", ok: true });
  let schedule;
  if (i.schedule) { const r = createJob({ name: "Research: " + name, tool: "execute_research", args: { id: j.id, wait: true }, schedule: i.schedule, deliver: "none" });
    if (r.error) schedule = { error: r.error }; else { schedule = r.created; const d = load(); const x = d.rjobs.find(z => z.id === j.id); x.automationId = r.created.id; save(d); } }
  return { created: j, schedule };
}

let running = null;
export async function executeResearch(jobId, { source = "manual" } = {}) {
  const db0 = load(); const job = (db0.rjobs || []).find(j => j.id === jobId);
  if (!job) return { error: "Research job nahi mili" };
  if (running) return { error: "Ek research pehle se chal rahi hai, thori der baad" };
  const today = new Date().toISOString().slice(0, 10);
  const used = (db0.meta?.researchDay === today ? db0.meta.researchCount : 0) || 0;
  if (used >= DAILY_MAX) return { error: `Aaj ki research hadd (${DAILY_MAX}) poori ho gayi` };
  if (!openaiReady() && !geminiReady()) return { error: "Koi search engine set nahi (OpenAI/Gemini key)" };
  running = job.id; const t0 = Date.now();
  try {
    { const d = load(); d.meta = d.meta || {}; d.meta.researchDay = today; d.meta.researchCount = used + 1; save(d); }
    const tpl = TEMPLATES[job.template] || TEMPLATES.general;
    const q = `Research task: ${job.topic}\n${tpl.hint}${job.sources.length ? "\nPreferred sources: " + job.sources.join(", ") : ""}\nToday is ${today}.
Search the web. Then answer with ONLY a JSON array (no other text) of up to 15 items, each: {"title":"","org":"","url":"direct link to the item's own page","published":"YYYY-MM-DD or empty","deadline":"YYYY-MM-DD or empty","summary":"one line"}.
Use only facts you found on the pages; leave a field empty if not found. Do not invent items. If nothing is found return [].`;
    let res, engineErr;
    if (openaiReady() && !freeMode()) { try { res = await openaiSearchSources(q); } catch (e) { engineErr = e.message; } }
    if (!res && geminiReady()) res = await geminiSearchSources(q);
    if (!res) throw new Error(engineErr || "search failed");
    let items = parseItems(res.text);
    const parsed = !!items;
    if (!items) items = res.sources.slice(0, 15).map(s => ({ title: s.title || s.url, org: "", url: s.url, published: "", deadline: "", summary: "" }));
    // dedupe inside this run
    const seenRun = new Set(); items = items.filter(it => { const k = itemKey(it); if (seenRun.has(k)) return false; seenRun.add(k); return true; });
    // dedupe against history of this job (url hash, or very similar title)
    const db1 = load(); const hist = (db1.rsources || []).filter(s => s.jobId === job.id);
    for (const it of items) { it.key = itemKey(it); it.isNew = !hist.some(h => h.id === job.id + ":" + it.key || similar(h.title, it.title) >= 0.9); }
    // verify on the item's own page
    let checked = 0;
    for (const it of items) {
      if (!it.url || checked >= MAX_VERIFY) { it.status = "manual"; it.why = it.url ? "verify limit" : "no link"; continue; }
      checked++;
      const p = await fetchPage(it.url);
      if (p.error) { it.status = "manual"; it.why = "page not opened: " + p.error; continue; }
      const v = verifyOnPage(it, p.text);
      const needsDate = !!(it.deadline || it.published);
      if (needsDate && v.dateFound && v.titleFound) { it.status = "verified"; it.why = "date + title found on page"; }
      else { it.status = "unverified"; it.why = !needsDate ? "no date given" : !v.dateFound ? "date not found on page" : "title not found on page"; }
    }
    // past deadlines are not "open"
    for (const it of items) if (it.deadline && it.deadline < today) { it.expired = true; }
    const report = buildReport(job, items, res, { parsed, today, ms: Date.now() - t0 });
    const db = load();
    db.reports = [...(db.reports || []), report].slice(-50);
    const newSrc = items.filter(it => it.isNew).map(it => ({ id: job.id + ":" + it.key, jobId: job.id, url: it.url, title: it.title, firstSeen: now() }));
    db.rsources = [...(db.rsources || []).filter(s => !newSrc.some(n => n.id === s.id)), ...newSrc].slice(-2000);
    const j = db.rjobs.find(x => x.id === job.id); if (j) { j.runs++; j.lastRun = now(); j.lastReport = report.id; }
    db.notes.push({ id: id(), text: `Research report "${job.name}" (${report.created.slice(0, 10)}): ${report.counts.new} new, ${report.counts.verified} verified, ${report.counts.unverified} unverified, ${report.counts.manual} manual check. Report id ${report.id}`, tag: "research", created: now(), ...(job.project && { project: job.project }) });
    save(db);
    audit({ type: "research", name: "run", source, ok: true, ms: Date.now() - t0 });
    try { await notify({ title: `📑 Research: ${job.name}`, body: report.summary, source: "research" }); } catch {}
    return { report_id: report.id, counts: report.counts, summary: report.summary };
  } catch (e) {
    audit({ type: "research", name: "run", source, ok: false, ms: Date.now() - t0, error: String(e.message).slice(0, 120) });
    return { error: "Research fail: " + String(e.message).slice(0, 200) };
  } finally { running = null; }
}

function buildReport(job, items, res, { parsed, today, ms }) {
  const open = items.filter(i => !i.expired);
  const ver = open.filter(i => i.status === "verified"), unv = open.filter(i => i.status === "unverified"), man = open.filter(i => i.status === "manual");
  const nw = open.filter(i => i.isNew), exp = items.filter(i => i.expired);
  const line = i => `- ${i.isNew ? "🆕 " : ""}**${i.title}**${i.org ? " — " + i.org : ""}${i.deadline ? " · deadline " + i.deadline : ""}${i.published ? " · published " + i.published : ""}\n  ${i.url || "(no link)"}${i.summary ? "\n  " + i.summary : ""}\n  _${i.why}_`;
  const counts = { total: items.length, new: nw.length, verified: ver.length, unverified: unv.length, manual: man.length, expired: exp.length };
  const summary = items.length
    ? `${items.length} items mile: ${nw.length} naye, ${ver.length} verified, ${unv.length} unverified leads, ${man.length} manual check${exp.length ? `, ${exp.length} ki deadline guzar chuki` : ""}.`
    : "Is dafa koi item nahi mila (search ne kuch wapas nahi diya). Kuch ghar ke nahi banaya gaya.";
  const actions = [];
  if (ver.length) actions.push(`Verified items ke documents download karein aur deadline se pehle bid tayyar karein (sab se qareeb: ${ver.filter(i => i.deadline).sort((a, b) => a.deadline.localeCompare(b.deadline))[0]?.deadline || "-"}).`);
  if (unv.length) actions.push("Unverified leads ko unke link par khud khol kar date/tafseel confirm karein.");
  if (man.length) actions.push("Manual check wale links browser mein kholein (site ne automatic access nahi diya).");
  if (!items.length) actions.push("Topic ya sources thore badal kar dobara chalayein.");
  const text = `# Research report: ${job.name}
Date: ${today} · Engine: ${res.engine} · Time: ${(ms / 1000).toFixed(1)}s${parsed ? "" : " · (structured list nahi mili; sirf source links)"}
Topic: ${job.topic}

## Executive Summary
${summary}

## New Findings
${nw.length ? nw.map(line).join("\n") : "Koi naya item nahi (pichli reports se milta julta)."}

## Verified (date + title original page par mile)
${ver.length ? ver.map(line).join("\n") : "Koi nahi."}

## Unverified Leads (page khula, lekin tafseel confirm nahi hui)
${unv.length ? unv.map(line).join("\n") : "Koi nahi."}

## Needs Manual Check (page nahi khula)
${man.length ? man.map(line).join("\n") : "Koi nahi."}
${exp.length ? `\n## Expired (deadline guzar chuki)\n${exp.map(line).join("\n")}\n` : ""}
## Sources
${res.sources.length ? [...new Set(res.sources.map(s => s.url))].slice(0, 30).map(u => "- " + u).join("\n") : "- (search ne alag source list nahi di)"}

## Recommended Next Actions
${actions.map((a, k) => `${k + 1}. ${a}`).join("\n")}
`;
  return { id: id(), jobId: job.id, job: job.name, created: now(), counts, summary, items: items.map(({ key, ...x }) => x), text };
}

export function getReport(rid) {
  const db = load(); const r = rid ? (db.reports || []).find(x => x.id === rid) : (db.reports || []).slice(-1)[0];
  return r ? { id: r.id, job: r.job, created: r.created, counts: r.counts, report: r.text } : { error: "Report nahi mili" };
}
export function searchHistory(query = "", limit = 20) {
  const db = load(); const q = norm(query); const words = q.split(" ").filter(Boolean);
  const hits = [];
  for (const r of (db.reports || []).slice().reverse()) for (const it of r.items || []) {
    const hay = norm(`${it.title} ${it.org} ${it.summary} ${r.job}`);
    if (!words.length || words.every(w => hay.includes(w))) hits.push({ title: it.title, org: it.org, url: it.url, deadline: it.deadline, status: it.status, report_id: r.id, date: r.created.slice(0, 10) });
  }
  return { jobs: (db.rjobs || []).map(j => ({ id: j.id, name: j.name, template: j.template, runs: j.runs, last_run: j.lastRun, automation: j.automationId })), results: hits.slice(0, Math.min(100, +limit || 20)) };
}

// ---------- AI / MCP tools (4) ----------
export const researchTools = [
  { name: "create_research_job", description: "Save a research job (topic to research, e.g. 'IT equipment tenders in Punjab'). template 'pk_tenders' for Pakistan government tenders. Optional schedule (same as automation_create) to run it automatically, e.g. {type:'daily', time:'09:00'}. Each run uses one web search (costs OpenAI credit unless free mode). Confirm with the user first.",
    input_schema: { type: "object", properties: { name: { type: "string" }, topic: { type: "string" }, project: { type: "string", description: "Second Brain project id or name" }, template: { type: "string", enum: Object.keys(TEMPLATES) }, sources: { type: "array", items: { type: "string" } },
      schedule: { type: "object", properties: { type: { type: "string", enum: ["once", "every", "daily", "weekly"] }, at: { type: "string" }, minutes: { type: "number" }, time: { type: "string" }, day: { type: "string" } } } }, required: ["name", "topic"] } },
  { name: "execute_research", description: "Run a saved research job now. It runs in the background (about 1 minute); the owner is notified when the report is ready. Use get_research_report afterwards.",
    input_schema: { type: "object", properties: { id: { type: "string" }, wait: { type: "boolean", description: "wait for the report instead of background" } }, required: ["id"] } },
  { name: "get_research_report", description: "Get a research report by id (empty = latest), with Verified / Unverified / Manual-check sections and sources.",
    input_schema: { type: "object", properties: { id: { type: "string" } } } },
  { name: "search_research_history", description: "Search past research findings (titles, orgs, deadlines) and list research jobs.",
    input_schema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } } } },
];
export async function runResearchTool(name, i = {}) {
  switch (name) {
    case "create_research_job": return createResearchJob(i);
    case "execute_research": {
      if (i.wait) return executeResearch(i.id, { source: "scheduler" });
      const db = load(); if (!(db.rjobs || []).some(j => j.id === i.id)) return { error: "Research job nahi mili" };
      if (running) return { error: "Ek research pehle se chal rahi hai" };
      executeResearch(i.id).catch(e => console.error("research:", e.message));
      return { started: true, note: "Research shuru ho gayi. Tayyar hone par notification aayegi (taqreeban 1 minute)." };
    }
    case "get_research_report": return getReport(i.id);
    case "search_research_history": return searchHistory(i.query, i.limit);
  }
  return { error: "unknown tool" };
}
export const researchRunning = () => running;
