// P5 Second Brain v2: projects, meaning-based (semantic) search, related notes, duplicate warning.
// - Notes stay in db.notes exactly as before; a note may now also have "project" (project id).
// - Embeddings (numbers that describe a note's meaning) are kept in db.embs {id: noteId, m: model, v: [256 numbers], h: text hash}.
//   OpenAI text-embedding-3-small (256 dims) normally; Gemini embeddings in free mode. Vectors from different models are never mixed.
// - If embeddings are not available (no key, error, limit), search falls back to word search, so nothing breaks.
import crypto from "crypto";
import { load, save, id, now } from "./store.js";
import { freeMode } from "./mode.js";
import { audit } from "./audit.js";

const DIM = 256;
const OA = process.env.OPENAI_API_KEY, GK = process.env.GEMINI_API_KEY;
const OA_MODEL = process.env.OPENAI_EMBED_MODEL || "text-embedding-3-small";
const G_MODEL = process.env.GEMINI_EMBED_MODEL || "gemini-embedding-001";
const engine = () => process.env.EMBEDDINGS === "off" ? null : OA && !freeMode() ? "oa:" + OA_MODEL : GK ? "g:" + G_MODEL : null;
const hash = s => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 12);
const words = s => String(s || "").toLowerCase().replace(/[^a-z0-9؀-ۿ]+/g, " ").split(" ").filter(w => w.length > 1);
const unit = v => { const n = Math.hypot(...v) || 1; return v.map(x => +(x / n).toFixed(4)); };
const cos = (a, b) => { let s = 0; for (let i = 0; i < a.length && i < b.length; i++) s += a[i] * b[i]; return s; };
const noteText = n => `${n.text} ${n.tag || ""}`.trim();

async function embed(texts) {
  const e = engine(); if (!e || !texts.length) return null;
  try {
    if (e.startsWith("oa:")) {
      const r = await fetch("https://api.openai.com/v1/embeddings", { method: "POST", headers: { Authorization: "Bearer " + OA, "content-type": "application/json" },
        body: JSON.stringify({ model: OA_MODEL, input: texts.map(t => t.slice(0, 8000)), dimensions: DIM }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || "embeddings " + r.status);
      return { m: e, vs: j.data.sort((a, b) => a.index - b.index).map(d => unit(d.embedding)) };
    }
    const vs = [];
    for (const t of texts) {
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${G_MODEL}:embedContent`, { method: "POST", headers: { "x-goog-api-key": GK, "content-type": "application/json" },
        body: JSON.stringify({ content: { parts: [{ text: t.slice(0, 8000) }] }, outputDimensionality: DIM }) });
      const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || "embeddings " + r.status);
      vs.push(unit(j.embedding.values));
    }
    return { m: e, vs };
  } catch (err) { audit({ type: "embed", name: e, ok: false, error: String(err.message).slice(0, 120) }); return null; }
}

// Make sure notes have embeddings for the current model (at most `max` new ones per call, to limit cost).
export async function indexNotes(max = 40) {
  const m = engine(); if (!m) return 0;
  const db = load(); const have = new Map((db.embs || []).filter(e => e.m === m).map(e => [e.id, e.h]));
  const todo = db.notes.filter(n => have.get(n.id) !== hash(noteText(n))).slice(-max);
  if (!todo.length) return 0;
  const r = await embed(todo.map(noteText)); if (!r) return 0;
  const d = load(); const ids = new Set(d.notes.map(n => n.id));
  const keep = (d.embs || []).filter(e => ids.has(e.id) && !(e.m === r.m && todo.some(t => t.id === e.id)));
  d.embs = [...keep, ...todo.map((n, i) => ({ id: n.id, m: r.m, v: r.vs[i], h: hash(noteText(n)) }))];
  save(d); return todo.length;
}

function projectOf(db, p) { if (!p) return null; const q = String(p).toLowerCase(); return (db.projects || []).find(x => x.id === p || x.name.toLowerCase() === q) || null; }

// Hybrid search: meaning (when available) + words. Returns notes with a score, best first.
export async function searchMemory(query = "", { project, limit = 15 } = {}) {
  await indexNotes();
  const db = load(); const pr = project ? projectOf(db, project) : null;
  if (project && !pr) return { error: "Project nahi mila" };
  let notes = db.notes.filter(n => !pr || n.project === pr.id);
  const q = String(query || "").trim();
  if (!q) return { mode: "latest", project: pr?.name, notes: notes.slice(-limit).reverse() };
  const qw = words(q);
  const kw = n => { const w = new Set(words(noteText(n))); return qw.length ? qw.filter(x => w.has(x) || [...w].some(y => y.startsWith(x) && x.length > 3)).length / qw.length : 0; };
  const m = engine(); let qv = null;
  if (m && (db.embs || []).some(e => e.m === m)) { const r = await embed([q]); qv = r?.vs[0]; }
  const ev = new Map((db.embs || []).filter(e => e.m === m).map(e => [e.id, e.v]));
  const scored = notes.map(n => { const s = qv && ev.has(n.id) ? cos(qv, ev.get(n.id)) : 0, k = kw(n); return { n, score: +(qv ? 0.75 * s + 0.25 * k : k).toFixed(3), sem: +s.toFixed(3), kw: +k.toFixed(2) }; })
    .filter(x => qv ? x.sem >= 0.3 || x.kw > 0 : x.kw > 0).sort((a, b) => b.score - a.score).slice(0, Math.min(50, limit));
  return { mode: qv ? "semantic+keyword" : "keyword", project: pr?.name, notes: scored.map(x => ({ ...x.n, score: x.score })) };
}

export async function related(noteId, limit = 5) {
  await indexNotes();
  const db = load(); const m = engine(); const ev = new Map((db.embs || []).filter(e => e.m === m).map(e => [e.id, e.v]));
  const n = db.notes.find(x => x.id === noteId); if (!n) return { error: "Note nahi mila" };
  const v = ev.get(noteId);
  const kwv = new Set(words(noteText(n)));
  const out = db.notes.filter(x => x.id !== noteId).map(x => { const s = v && ev.has(x.id) ? cos(v, ev.get(x.id)) : 0; const w = words(noteText(x)); const k = w.length ? w.filter(y => kwv.has(y)).length / Math.max(w.length, kwv.size) : 0; return { x, s: v ? s : k }; })
    .filter(r => r.s >= (v ? 0.45 : 0.2)).sort((a, b) => b.s - a.s).slice(0, limit);
  return { note: n, related: out.map(r => ({ ...r.x, score: +r.s.toFixed(3) })) };
}

// Before saving: is there already a (nearly) same note?
export async function findDuplicate(text) {
  const t = words(text).join(" "); const db = load();
  const exact = db.notes.find(n => words(n.text).join(" ") === t); if (exact) return { id: exact.id, text: exact.text, how: "same text" };
  const m = engine(); if (!m || !(db.embs || []).some(e => e.m === m)) return null;
  const r = await embed([text]); if (!r) return null;
  let best = null; for (const e of db.embs) if (e.m === m) { const s = cos(r.vs[0], e.v); if (s >= 0.93 && (!best || s > best.s)) best = { id: e.id, s }; }
  if (!best) return null; const n = db.notes.find(x => x.id === best.id); return n ? { id: n.id, text: n.text, how: "very similar (" + best.s.toFixed(2) + ")" } : null;
}

// ---------- projects ----------
export function createProject(i = {}) {
  const name = String(i.name || "").trim().slice(0, 80); if (!name) return { error: "name chahiye" };
  const db = load(); db.projects = db.projects || [];
  if (projectOf(db, name)) return { error: "Is naam ka project pehle se hai", project: projectOf(db, name) };
  const p = { id: id(), name, description: String(i.description || "").slice(0, 500), tags: Array.isArray(i.tags) ? i.tags.map(String).slice(0, 10) : [], created: now() };
  db.projects.push(p); save(db); return { created: p };
}
export function getProject(p) {
  const db = load(); const pr = projectOf(db, p);
  if (!p) return { projects: (db.projects || []).map(x => ({ ...x, notes: db.notes.filter(n => n.project === x.id).length })) };
  if (!pr) return { error: "Project nahi mila" };
  const notes = db.notes.filter(n => n.project === pr.id);
  const reports = (db.reports || []).filter(r => (db.rjobs || []).find(j => j.id === r.jobId)?.project === pr.id).map(r => ({ id: r.id, job: r.job, created: r.created, summary: r.summary }));
  const tasks = (db.tasks || []).filter(t => t.project === pr.id);
  return { project: pr, notes: notes.slice(-50).reverse(), tasks, reports };
}
export async function updateMemory(i = {}) {
  const db = load();
  const pr = i.project ? projectOf(db, i.project) : null;
  if (i.project && !pr) return { error: "Project nahi mila" };
  if (i.note_id) {                                   // edit / move an existing note
    const n = db.notes.find(x => x.id === i.note_id); if (!n) return { error: "Note nahi mila" };
    if (typeof i.text === "string" && i.text.trim()) n.text = i.text.slice(0, 4000);
    if (typeof i.tag === "string") n.tag = i.tag.slice(0, 50);
    if (i.project !== undefined) n.project = pr ? pr.id : undefined;
    n.updated = now(); save(db); indexNotes().catch(() => {}); return { updated: n };
  }
  const text = String(i.text || "").trim(); if (!text) return { error: "text ya note_id chahiye" };
  const dup = await findDuplicate(text);
  if (dup && !i.allow_duplicate) return { duplicate: dup, saved: false, note: "Ye baat pehle se save hai. Phir bhi save karna ho to allow_duplicate=true." };
  const d = load(); const n = { id: id(), text: text.slice(0, 4000), tag: String(i.tag || "").slice(0, 50), created: now(), ...(pr && { project: pr.id }) };
  d.notes.push(n); save(d); indexNotes().catch(() => {}); return { saved: n };
}

// ---------- AI / MCP tools (4) ----------
export const memoryTools = [
  { name: "create_project", description: "Create a project in the Second Brain (e.g. 'Lahore office tender', 'Ghar ki renovation') to group notes, tasks and research.",
    input_schema: { type: "object", properties: { name: { type: "string" }, description: { type: "string" }, tags: { type: "array", items: { type: "string" } } }, required: ["name"] } },
  { name: "search_project_memory", description: "Search the Second Brain by MEANING (not only exact words), optionally inside one project. Also: give note_id to get related notes.",
    input_schema: { type: "object", properties: { query: { type: "string" }, project: { type: "string", description: "project id or name" }, note_id: { type: "string" }, limit: { type: "number" } } } },
  { name: "get_project_memory", description: "Get a project's notes, tasks and research reports. Without project: list all projects.",
    input_schema: { type: "object", properties: { project: { type: "string" } } } },
  { name: "update_project_memory", description: "Save a new note into a project (warns about duplicates), or edit/move an existing note (note_id).",
    input_schema: { type: "object", properties: { text: { type: "string" }, project: { type: "string" }, tag: { type: "string" }, note_id: { type: "string" }, allow_duplicate: { type: "boolean" } } } },
];
export async function runMemoryTool(name, i = {}) {
  switch (name) {
    case "create_project": return createProject(i);
    case "search_project_memory": return i.note_id ? related(i.note_id, i.limit || 5) : searchMemory(i.query, { project: i.project, limit: i.limit || 15 });
    case "get_project_memory": return getProject(i.project);
    case "update_project_memory": return updateMemory(i);
  }
  return { error: "unknown tool" };
}
