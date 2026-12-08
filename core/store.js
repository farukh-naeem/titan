// Storage v2: in-memory object + local file + Upstash Redis.
//
// v1 (old): the whole database was ONE JSON string in Redis key "titan:db"; every save re-sent everything.
// v2 (new): every list of records (notes, tasks, reminders, ... and future lists) is a Redis HASH
//           "titan:v2:c:<name>" with one field per record id; other values (history, meta, sessions)
//           are separate keys "titan:v2:k:<name>". A save sends ONLY the records that changed.
//
// Safety:
//  - First start with v2: the old "titan:db" is copied to "titan:db:backup:<time>" and to v2. It is never deleted.
//  - Dual-write (default ON): the old "titan:db" is still kept up to date, so going back is instant:
//    set STORE_V2=0 in Render and restart. Turn dual-write off later with STORE_V2_DUAL=0.
//  - The rest of the app still uses load()/save() exactly as before.
import fs from "fs";
import path from "path";
import crypto from "crypto";

const DATA_DIR = process.env.DATA_DIR || "./data";
const DB_FILE = path.join(DATA_DIR, "titan.json");
const REDIS_URL = (process.env.UPSTASH_REDIS_REST_URL || "").replace(/\/$/, "");
const REDIS_TOKEN = process.env.UPSTASH_REDIS_REST_TOKEN || "";
let V2 = process.env.STORE_V2 !== "0";      // turned off at runtime if v2 fails to start (safe fallback to v1)
const DUAL = process.env.STORE_V2_DUAL !== "0";
const P = "titan:v2:";
const EMPTY = () => ({ notes: [], tasks: [], reminders: [], history: [], meta: {} });
fs.mkdirSync(DATA_DIR, { recursive: true });

let mem = EMPTY();
let saved = {};            // what Redis has now: { name: Map(id -> json) | json-string }
let storeInfo = { mode: "file", migratedAt: null, lastFlush: null, lastError: null };

async function redis(cmd) {
  const r = await fetch(REDIS_URL, { method: "POST", headers: { Authorization: "Bearer " + REDIS_TOKEN }, body: JSON.stringify(cmd) });
  const j = await r.json(); if (!r.ok || j.error) throw new Error(j.error || "redis error"); return j.result;
}
async function pipeline(cmds) {
  if (!cmds.length) return [];
  const r = await fetch(REDIS_URL + "/pipeline", { method: "POST", headers: { Authorization: "Bearer " + REDIS_TOKEN }, body: JSON.stringify(cmds) });
  const j = await r.json(); if (!r.ok) throw new Error(j.error || "redis pipeline error");
  const bad = (Array.isArray(j) ? j : []).find(x => x && x.error); if (bad) throw new Error(bad.error);
  return j.map(x => x.result);
}

// A "collection" = array whose items all have a string id (notes, tasks, reminders, future: projects, jobs...)
const isColl = v => Array.isArray(v) && v.length > 0 && v.every(x => x && typeof x === "object" && typeof x.id === "string");
const isCollName = (name, v) => isColl(v) || (Array.isArray(v) && ["notes", "tasks", "reminders", "jobs", "executions", "notifications", "pushSubs", "rjobs", "reports", "rsources", "projects", "embs", "approvals"].includes(name));

function snapshot(db) {
  const s = {};
  for (const [k, v] of Object.entries(db)) s[k] = isCollName(k, v) ? new Map(v.map(x => [x.id, JSON.stringify(x)])) : JSON.stringify(v);
  return s;
}
// Commands that turn what Redis has (prev) into db, touching only what changed
function diff(prev, db) {
  const cmds = [], kinds = { c: [], k: [] };
  for (const [k, v] of Object.entries(db)) {
    if (isCollName(k, v)) {
      kinds.c.push(k);
      const before = prev[k] instanceof Map ? prev[k] : new Map(), now = new Map(v.map(x => [x.id, JSON.stringify(x)]));
      const set = []; for (const [id, j] of now) if (before.get(id) !== j) set.push(id, j);
      const del = [...before.keys()].filter(id => !now.has(id));
      if (set.length) cmds.push(["HSET", P + "c:" + k, ...set]);
      if (del.length) cmds.push(["HDEL", P + "c:" + k, ...del]);
      if (typeof prev[k] === "string") cmds.push(["DEL", P + "k:" + k]);       // was a plain key before
    } else {
      kinds.k.push(k);
      const j = JSON.stringify(v); if (prev[k] !== j) cmds.push(["SET", P + "k:" + k, j]);
      if (prev[k] instanceof Map) cmds.push(["DEL", P + "c:" + k]);
    }
  }
  const idx = JSON.stringify(kinds); if (prev.__index !== idx) cmds.push(["SET", P + "index", idx]);
  return { cmds, idx };
}

async function readV2() {
  const idx = JSON.parse((await redis(["GET", P + "index"])) || '{"c":[],"k":[]}');
  const cmds = [...idx.c.map(n => ["HGETALL", P + "c:" + n]), ...idx.k.map(n => ["GET", P + "k:" + n])];
  const res = await pipeline(cmds); const db = EMPTY();
  idx.c.forEach((n, i) => { const flat = res[i] || []; const out = []; for (let j = 0; j < flat.length; j += 2) out.push(JSON.parse(flat[j + 1])); db[n] = out; });
  idx.k.forEach((n, i) => { const v = res[idx.c.length + i]; if (v != null) db[n] = JSON.parse(v); });
  // keep a stable order (by created time if present) so lists look the same as in v1
  for (const n of idx.c) db[n].sort((a, b) => String(a.created || a.at || "").localeCompare(String(b.created || b.at || "")));
  return { db, idx: JSON.stringify(idx) };
}

async function initStorage() {
  try { mem = { ...EMPTY(), ...JSON.parse(fs.readFileSync(DB_FILE, "utf8")) }; } catch {}
  if (!REDIS_URL) { console.log("Storage: local file only (Render free par restart se mit sakta hai)"); return; }
  try {
    if (!V2) {
      const v = await redis(["GET", "titan:db"]); if (v) mem = { ...EMPTY(), ...JSON.parse(v) };
      storeInfo.mode = "redis-v1"; console.log("Storage: Upstash Redis v1 (single key)"); return;
    }
    const migratedAt = await redis(["GET", P + "migrated"]);
    if (migratedAt) {
      const { db, idx } = await readV2(); mem = { ...EMPTY(), ...db };
      saved = snapshot(mem); saved.__index = idx; storeInfo.migratedAt = migratedAt;
    } else {
      // one-time, non-destructive migration from the v1 blob
      const blob = await redis(["GET", "titan:db"]);
      if (blob) { mem = { ...EMPTY(), ...JSON.parse(blob) }; await redis(["SET", "titan:db:backup:" + new Date().toISOString().slice(0, 19), blob]); }
      const { cmds, idx } = diff({}, mem); await pipeline(cmds);
      const t = new Date().toISOString(); await redis(["SET", P + "migrated", t]);
      saved = snapshot(mem); saved.__index = idx; storeInfo.migratedAt = t;
      console.log(`Storage: migrated v1 -> v2 (${cmds.length} writes); old titan:db kept + backup copy`);
    }
    storeInfo.mode = "redis-v2" + (DUAL ? "+v1-backup" : ""); console.log("Storage: Upstash Redis v2 (per-record)" + (DUAL ? ", v1 key kept up to date" : ""));
  } catch (e) {
    storeInfo.lastError = e.message; console.error("Storage v2 failed:", e.message);
    if (V2) {   // never show an empty Titan: fall back to the old single key, which dual-write keeps current
      V2 = false;
      try { const v = await redis(["GET", "titan:db"]); if (v) mem = { ...EMPTY(), ...JSON.parse(v) }; storeInfo.mode = "redis-v1 (v2 fallback)"; console.error("Storage: fell back to v1 key"); return; }
      catch (e2) { storeInfo.lastError += " | v1: " + e2.message; }
    }
    console.error("Redis unreachable, using local file");
  }
}

let pending = null, flushing = Promise.resolve();
function load() { return JSON.parse(JSON.stringify(mem)); }
function save(db) {
  mem = db;
  fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2));
  if (REDIS_URL && !pending) pending = setTimeout(() => { pending = null; flushing = flushing.then(flush); }, 500);
}
async function flush() {
  const db = mem;
  try {
    if (!V2) { await redis(["SET", "titan:db", JSON.stringify(db)]); storeInfo.lastFlush = new Date().toISOString(); return; }
    const { cmds, idx } = diff(saved, db);
    if (DUAL) cmds.push(["SET", "titan:db", JSON.stringify(db)]);
    await pipeline(cmds);
    saved = snapshot(db); saved.__index = idx; storeInfo.lastFlush = new Date().toISOString(); storeInfo.lastError = null;
  } catch (e) { storeInfo.lastError = e.message; console.error("Redis save failed (will retry on next save):", e.message); }
}
// for tests / shutdown: wait until everything is written
async function flushNow() { if (pending) { clearTimeout(pending); pending = null; flushing = flushing.then(flush); } await flushing; }
const storeStatus = () => ({ ...storeInfo, v2: V2, dualWrite: V2 && DUAL });

const id = () => crypto.randomBytes(3).toString("hex");
const now = () => new Date().toISOString();

export { initStorage, load, save, id, now, REDIS_URL, redis, pipeline, flushNow, storeStatus };
