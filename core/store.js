// Storage: in-memory object + local file + optional Upstash Redis (permanent). Behaviour unchanged from v1.
import fs from "fs";
import path from "path";
import crypto from "crypto";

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

export { initStorage, load, save, id, now, REDIS_URL };
