// P7 Approval objects: a risky action (send email, delete, WhatsApp, OfficeFlow change...) asked for in the app becomes a
// pending approval with exact details. It runs ONLY when the owner presses Approve (or says "haan", as before).
// - Single use: once approved/rejected it can never run again. Expires after 10 minutes.
// - Exact arguments are frozen at creation; the AI cannot change them after the owner sees them.
// - Audit log records approve/reject/expire without the message content.
import { load, save, id, now } from "./store.js";
import { audit } from "./audit.js";

const TTL = 10 * 60e3;
let runner = null;
export function configureApprovals(run) { runner = run; }

const one = s => String(s ?? "").replace(/[\r\n]+/g, " ").trim();
const short = (s, n = 300) => { s = String(s ?? ""); return s.length > n ? s.slice(0, n) + "…" : s; };
export function describe(tool, a = {}) {
  switch (tool) {
    case "gmail_send": return `Email bhejni hai\nKisko: ${short(one(a.to), 200)}\nSubject: ${short(one(a.subject), 200)}\n\n${short(a.body, 600)}`;
    case "gmail_trash": return `${(a.ids || []).length} email(s) Trash mein (30 din tak wapas aa sakti hain)`;
    case "gmail_bulk_trash": return `Is query ki SAARI emails Trash mein: "${short(a.query, 200)}" (30 din tak wapas aa sakti hain)`;
    case "calendar_delete": return `Calendar event delete: ${short(a.id, 100)}`;
    case "whatsapp_send": return `WhatsApp bhejna hai\nKisko: ${short(a.to, 40)}\n\n${short(a.text, 600)}`;
    case "notify_settings_set": return `Notification settings badalni hain: ${short(JSON.stringify({ push: a.push, email: a.email, whatsapp: a.whatsapp }), 200)}`;
    default: return `${tool}: ${short(JSON.stringify(Object.fromEntries(Object.entries(a).filter(([k]) => k !== "confirmed"))), 600)}`;
  }
}
export function createApproval(tool, args, source = "app") {
  const db = load(); const t = Date.now();
  db.approvals = (db.approvals || []).filter(x => x.status === "pending" ? x.expires > t - 864e5 : true).slice(-49);
  const a = { id: id() + id(), tool, args: JSON.parse(JSON.stringify(args || {})), summary: describe(tool, args), source, status: "pending", created: now(), expires: t + TTL };
  db.approvals.push(a); save(db); audit({ type: "approval", name: tool, source, ok: true, error: "created" });
  return { id: a.id, tool, summary: a.summary, expires: new Date(a.expires).toISOString() };
}
export function listApprovals() {
  const t = Date.now();
  return (load().approvals || []).filter(a => a.status === "pending" && a.expires > t).map(a => ({ id: a.id, tool: a.tool, summary: a.summary, expires: new Date(a.expires).toISOString() }));
}
export async function decide(aid, approve) {
  const db = load(); const a = (db.approvals || []).find(x => x.id === aid);
  if (!a) return { error: "Approval nahi mili", code: 404 };
  if (a.status !== "pending") return { error: `Ye pehle hi ${a.status} ho chuki hai`, code: 409 };
  if (a.expires < Date.now()) { a.status = "expired"; save(db); audit({ type: "approval", name: a.tool, ok: false, error: "expired" }); return { error: "Waqt khatam (10 minute). Titan se dobara kahein.", code: 410 }; }
  a.status = approve ? "approved" : "rejected"; a.decided = now(); save(db);          // marked BEFORE running: can never run twice
  audit({ type: "approval", name: a.tool, ok: true, error: a.status });
  if (!approve) return { ok: true, status: "rejected" };
  const t0 = Date.now(); let out;
  try { out = await runner(a.tool, { ...a.args, confirmed: true }); }
  catch (e) { out = { error: e.message }; }
  finally { audit({ type: "tool", name: a.tool, source: "approval", ok: !out?.error, ms: Date.now() - t0, error: out?.error }); }
  const d = load(); const x = (d.approvals || []).find(y => y.id === aid); if (x) { x.result = out?.error ? "error" : "done"; save(d); }
  return { ok: !out?.error, status: "approved", result: out };
}
