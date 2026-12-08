// Append-only activity log. Records WHAT happened (tool, source, status, duration) — never arguments,
// message text, tokens or passwords. Kept in memory (last 500) and in Redis list "titan:v2:audit" (last 5000).
import crypto from "crypto";
import { REDIS_URL, redis, storeStatus } from "./store.js";

const KEY = "titan:v2:audit", MAX = 5000, recent = [];
export function audit(event) {
  const e = { id: crypto.randomBytes(4).toString("hex"), t: new Date().toISOString(),
    type: String(event.type || "event"), name: event.name ? String(event.name).slice(0, 60) : undefined,
    source: event.source || undefined, ok: event.ok !== false, ms: event.ms, error: event.error ? String(event.error).slice(0, 160) : undefined };
  recent.unshift(e); if (recent.length > 500) recent.length = 500;
  if (REDIS_URL && storeStatus().v2)
    redis(["LPUSH", KEY, JSON.stringify(e)]).then(() => redis(["LTRIM", KEY, 0, MAX - 1])).catch(() => {});
  return e;
}
export async function auditList(limit = 50) {
  limit = Math.max(1, Math.min(500, +limit || 50));
  if (REDIS_URL && storeStatus().v2) {
    try { return (await redis(["LRANGE", KEY, 0, limit - 1])).map(x => JSON.parse(x)); } catch {}
  }
  return recent.slice(0, limit);
}
