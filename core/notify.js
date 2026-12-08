// P3 Notifications: one place that tells the owner something.
// Channels:
//  - in-app (always): db.notifications, newest 200 kept; bell in the app shows unread.
//  - Web Push (phone/desktop lock-screen): when the owner pressed "Push ON" in a browser. VAPID keys come from
//    env VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY, or are made once and kept in the database.
//  - Email to self: ONLY to the owner's own Gmail address, and only when the owner turned it on (default OFF).
//  - WhatsApp: when WhatsApp is set up (default ON there, can be turned off).
// Logs (audit) never contain the notification text.
import * as webpush from "web-push";
import { load, save, id, now } from "./store.js";
import { audit } from "./audit.js";

let ext = { googleReady: () => false, emailSelf: null, waReady: () => false, waSend: null };
export function configureNotify(c) { ext = { ...ext, ...c }; }

export function vapid() {
  if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) return { publicKey: process.env.VAPID_PUBLIC_KEY, privateKey: process.env.VAPID_PRIVATE_KEY };
  const db = load(); db.meta = db.meta || {};
  if (!db.meta.vapid) { db.meta.vapid = webpush.generateVAPIDKeys(); save(db); }
  return db.meta.vapid;
}
export function settings() {
  const m = load().meta || {}; const s = m.notify || {};
  return { email: !!s.email, whatsapp: s.whatsapp !== false, push: s.push !== false,
    available: { email: ext.googleReady(), whatsapp: ext.waReady(), pushDevices: (load().pushSubs || []).length } };
}
export function setSettings(input = {}) {
  const db = load(); db.meta = db.meta || {}; const s = db.meta.notify = db.meta.notify || {};
  for (const k of ["email", "whatsapp", "push"]) if (typeof input[k] === "boolean") s[k] = input[k];
  save(db); audit({ type: "notify", name: "settings", ok: true }); return settings();
}

export function subscribe(sub) {
  if (!sub || typeof sub.endpoint !== "string" || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) return { error: "Ghalat subscription" };
  const db = load(); db.pushSubs = (db.pushSubs || []).filter(s => s.endpoint !== sub.endpoint).slice(-9);
  db.pushSubs.push({ id: id(), endpoint: sub.endpoint.slice(0, 1000), keys: { p256dh: String(sub.keys.p256dh).slice(0, 200), auth: String(sub.keys.auth).slice(0, 100) }, created: now() });
  save(db); return { ok: true, devices: db.pushSubs.length };
}
export function unsubscribe(endpoint) { const db = load(); db.pushSubs = (db.pushSubs || []).filter(s => s.endpoint !== endpoint); save(db); return { ok: true }; }

async function pushAll(title, body) {
  const subs = load().pushSubs || []; if (!subs.length) return { sent: 0 };
  const v = vapid(), payload = JSON.stringify({ title, body: body.slice(0, 300) });
  let sent = 0; const gone = [];
  for (const s of subs) {
    try {
      // generateRequestDetails encrypts + signs; we send with fetch ourselves
      const d = webpush.generateRequestDetails({ endpoint: s.endpoint, keys: s.keys }, payload,
        { vapidDetails: { subject: process.env.VAPID_SUBJECT || "mailto:titan@example.com", publicKey: v.publicKey, privateKey: v.privateKey }, TTL: 86400 });
      const r = await fetch(d.endpoint, { method: d.method, headers: d.headers, body: d.body });
      if (r.status === 404 || r.status === 410) gone.push(s.endpoint); else if (r.ok) sent++;
    } catch (e) { console.error("push:", e.message); }
  }
  if (gone.length) { const db = load(); db.pushSubs = (db.pushSubs || []).filter(s => !gone.includes(s.endpoint)); save(db); }
  return { sent, removed: gone.length };
}

// Main entry. channels: optional list to limit (e.g. ["inapp"]).
export async function notify({ title, body = "", source = "system", level = "info", channels } = {}) {
  title = String(title || "Titan").slice(0, 120); body = String(body || "").slice(0, 4000);
  const n = { id: id(), title, body, source: String(source).slice(0, 30), level: ["info", "warn", "error"].includes(level) ? level : "info", created: now(), read: false, sent: [] };
  const db = load(); db.notifications = [...(db.notifications || []), n].slice(-200); save(db);
  const s = settings(), want = c => !channels || channels.includes(c);
  const tasks = [];
  if (want("push") && s.push) tasks.push(["push", () => pushAll(title, body).then(r => r.sent > 0)]);
  if (want("email") && s.email && ext.googleReady() && ext.emailSelf) tasks.push(["email", () => ext.emailSelf("Titan: " + title, body || title).then(() => true)]);
  if (want("whatsapp") && s.whatsapp && ext.waReady() && ext.waSend) tasks.push(["whatsapp", () => ext.waSend(process.env.WA_OWNER_NUMBER, `🔔 ${title}\n${body}`.slice(0, 4000)).then(() => true)]);
  const sent = ["inapp"];
  for (const [ch, fn] of tasks) {
    try { if (await fn()) sent.push(ch); audit({ type: "notify", name: ch, source: n.source, ok: true }); }
    catch (e) { audit({ type: "notify", name: ch, source: n.source, ok: false, error: String(e.message).slice(0, 120) }); }
  }
  const d2 = load(); const m = (d2.notifications || []).find(x => x.id === n.id); if (m) { m.sent = sent; save(d2); }
  return { id: n.id, sent };
}
export function list(unreadOnly, limit = 30) {
  const all = (load().notifications || []).slice().reverse();
  return { unread: all.filter(n => !n.read).length, notifications: all.filter(n => !unreadOnly || !n.read).slice(0, Math.min(100, +limit || 30)) };
}
export function markRead(ids) {
  const db = load(); let n = 0;
  for (const x of db.notifications || []) if (!x.read && (ids === "all" || (Array.isArray(ids) && ids.includes(x.id)))) { x.read = true; n++; }
  save(db); return { marked: n };
}

// ---- AI / MCP tools (5) ----
export const notifyTools = [
  { name: "notify_me", description: "Send the owner a notification (in-app bell + phone push, and their own email/WhatsApp if they turned that on). Only to the owner, never to anyone else.",
    input_schema: { type: "object", properties: { title: { type: "string" }, body: { type: "string" } }, required: ["title"] } },
  { name: "notifications_list", description: "List the owner's recent notifications.", input_schema: { type: "object", properties: { unread_only: { type: "boolean" }, limit: { type: "number" } } } },
  { name: "notifications_mark_read", description: "Mark notifications read: ids list, or all=true.", input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, all: { type: "boolean" } } } },
  { name: "notify_settings_get", description: "Show which notification channels are on (push, email-to-self, WhatsApp).", input_schema: { type: "object", properties: {} } },
  { name: "notify_settings_set", description: "Turn notification channels on/off. Email goes only to the owner's own address. Confirm with the user first.",
    input_schema: { type: "object", properties: { push: { type: "boolean" }, email: { type: "boolean" }, whatsapp: { type: "boolean" }, confirmed: { type: "boolean" } } } },
];
export async function runNotifyTool(name, i = {}) {
  switch (name) {
    case "notify_me": if (!String(i.title || "").trim()) return { error: "title chahiye" }; return notify({ title: i.title, body: i.body, source: "ai" });
    case "notifications_list": return list(i.unread_only, i.limit);
    case "notifications_mark_read": return markRead(i.all ? "all" : i.ids || []);
    case "notify_settings_get": return settings();
    case "notify_settings_set": if (!i.confirmed) return { error: "Pehle user se confirm karo, phir confirmed=true ke saath chalao." }; return setSettings(i);
  }
  return { error: "unknown tool" };
}
