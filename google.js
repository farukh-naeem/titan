// Google (Gmail + Calendar) integration using plain REST + OAuth2
import crypto from "crypto";

const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const BASE_URL = (process.env.BASE_URL || "").replace(/\/$/, "");
const SCOPES = [
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.compose",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/gmail.modify",
  "https://www.googleapis.com/auth/calendar.events"
].join(" ");
const TZ = process.env.TIMEZONE || "Asia/Karachi";

let refreshToken = process.env.GOOGLE_REFRESH_TOKEN || "";
let access = { token: "", exp: 0 };
const states = new Set();

export const googleReady = () => !!(CLIENT_ID && CLIENT_SECRET && refreshToken);
const redirectUri = () => `${BASE_URL}/auth/google/callback`;

export function authUrl() {
  const state = crypto.randomBytes(16).toString("hex");
  states.add(state);
  const p = new URLSearchParams({ client_id: CLIENT_ID, redirect_uri: redirectUri(), response_type: "code",
    scope: SCOPES, access_type: "offline", prompt: "consent", state });
  return "https://accounts.google.com/o/oauth2/v2/auth?" + p;
}

export async function handleCallback(code, state) {
  if (!states.delete(state)) throw new Error("Invalid state");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
    body: new URLSearchParams({ code, client_id: CLIENT_ID, client_secret: CLIENT_SECRET, redirect_uri: redirectUri(), grant_type: "authorization_code" }) });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error_description || j.error);
  if (j.refresh_token) refreshToken = j.refresh_token;
  access = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return refreshToken;
}

async function token() {
  if (access.token && Date.now() < access.exp) return access.token;
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST",
    body: new URLSearchParams({ client_id: CLIENT_ID, client_secret: CLIENT_SECRET, refresh_token: refreshToken, grant_type: "refresh_token" }) });
  const j = await r.json();
  if (!r.ok) throw new Error("Google login expire ho gaya, dobara /auth/google karein (" + (j.error || "") + ")");
  access = { token: j.access_token, exp: Date.now() + (j.expires_in - 60) * 1000 };
  return access.token;
}

async function g(url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: "Bearer " + await token(), "content-type": "application/json", ...(opts.headers || {}) } });
  const text = await r.text(); const j = text ? JSON.parse(text) : {};
  if (!r.ok) throw new Error(j.error?.message || r.statusText);
  return j;
}

const GM = "https://gmail.googleapis.com/gmail/v1/users/me";
const hdr = (m, n) => (m.payload?.headers || []).find(h => h.name.toLowerCase() === n)?.value || "";

function bodyText(p) {
  if (!p) return "";
  if (p.mimeType === "text/plain" && p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8");
  for (const part of p.parts || []) { const t = bodyText(part); if (t) return t; }
  if (p.body?.data) return Buffer.from(p.body.data, "base64url").toString("utf8").replace(/<[^>]+>/g, " ");
  return "";
}

const oneLine = s => String(s || "").replace(/[\r\n]+/g, " ").trim();   // stop header injection (hidden Bcc etc.)
function rawEmail({ to, subject, body }) {
  to = oneLine(to); subject = oneLine(subject);
  const subj = "=?UTF-8?B?" + Buffer.from(subject || "").toString("base64") + "?=";
  const msg = `To: ${to}\r\nSubject: ${subj}\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\n${body || ""}`;
  return Buffer.from(msg).toString("base64url");
}

export const googleTools = [
  { name: "gmail_search", description: "Search the user's Gmail. Uses Gmail search syntax (e.g. 'is:unread', 'from:ali newer_than:2d'). Returns id, from, subject, date, snippet.",
    input_schema: { type: "object", properties: { query: { type: "string" }, max: { type: "integer" } } } },
  { name: "gmail_read", description: "Read the full text of one email by id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "gmail_draft", description: "Create an email draft (not sent).",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } }, required: ["to", "subject", "body"] } },
  { name: "gmail_send", description: "Send an email. ONLY call after reading the exact to/subject/body back to the user and getting a clear yes in their latest message. Set confirmed=true only then.",
    input_schema: { type: "object", properties: { to: { type: "string" }, subject: { type: "string" }, body: { type: "string" }, confirmed: { type: "boolean" } }, required: ["to", "subject", "body", "confirmed"] } },
  { name: "gmail_trash", description: "Move emails to Trash (recoverable for 30 days). First search, tell the user how many and which emails, get a clear yes, then call with confirmed=true.",
    input_schema: { type: "object", properties: { ids: { type: "array", items: { type: "string" } }, confirmed: { type: "boolean" } }, required: ["ids", "confirmed"] } },
  { name: "gmail_count", description: "Count emails matching a Gmail query, e.g. 'category:promotions', 'category:updates', 'category:social', 'older_than:30d'. Use before bulk delete to tell the user the number.",
    input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } },
  { name: "gmail_bulk_trash", description: "Move ALL emails matching a Gmail query to Trash (e.g. 'category:promotions', or 'category:promotions OR category:updates OR category:social'). First gmail_count, tell the user the number and the query, get a clear yes, then call with confirmed=true. Recoverable from Trash for 30 days.",
    input_schema: { type: "object", properties: { query: { type: "string" }, confirmed: { type: "boolean" } }, required: ["query", "confirmed"] } },
  { name: "calendar_list", description: "List Google Calendar events between two ISO datetimes (defaults: now to +7 days).",
    input_schema: { type: "object", properties: { from: { type: "string" }, to: { type: "string" }, query: { type: "string" } } } },
  { name: "calendar_create", description: "Create a calendar event. start/end are ISO datetimes with offset (e.g. 2026-12-08T10:00:00+05:00).",
    input_schema: { type: "object", properties: { title: { type: "string" }, start: { type: "string" }, end: { type: "string" }, description: { type: "string" }, location: { type: "string" }, attendees: { type: "array", items: { type: "string" } } }, required: ["title", "start", "end"] } },
  { name: "calendar_delete", description: "Delete a calendar event by id. Only after the user clearly confirms.",
    input_schema: { type: "object", properties: { id: { type: "string" }, confirmed: { type: "boolean" } }, required: ["id", "confirmed"] } }
];

export async function runGoogleTool(name, i) {
  if (!googleReady()) return { error: "Google connected nahi hai. User ko bolo app mein 'Connect Google' dabaye." };
  switch (name) {
    case "gmail_search": {
      const list = await g(`${GM}/messages?` + new URLSearchParams({ q: i.query || "in:inbox", maxResults: String(Math.min(i.max || 10, 20)) }));
      const out = await Promise.all((list.messages || []).map(async m => {
        const d = await g(`${GM}/messages/${m.id}?format=metadata&metadataHeaders=From&metadataHeaders=Subject&metadataHeaders=Date`);
        return { id: m.id, from: hdr(d, "from"), subject: hdr(d, "subject"), date: hdr(d, "date"), snippet: d.snippet, unread: (d.labelIds || []).includes("UNREAD") };
      }));
      return { emails: out };
    }
    case "gmail_read": {
      const d = await g(`${GM}/messages/${encodeURIComponent(i.id)}?format=full`);
      return { threadId: d.threadId, from: hdr(d, "from"), to: hdr(d, "to"), subject: hdr(d, "subject"), date: hdr(d, "date"), body: bodyText(d.payload).slice(0, 6000) };
    }
    case "gmail_draft": {
      const d = await g(`${GM}/drafts`, { method: "POST", body: JSON.stringify({ message: { raw: rawEmail(i) } }) });
      return { draft_id: d.id, note: "Draft Gmail mein save ho gaya, bheja nahi gaya." };
    }
    case "gmail_send": {
      if (!i.confirmed) return { error: "Pehle user se confirm karo." };
      const d = await g(`${GM}/messages/send`, { method: "POST", body: JSON.stringify({ raw: rawEmail(i) }) });
      return { sent: true, id: d.id };
    }
    case "gmail_trash": {
      if (!i.confirmed) return { error: "Pehle user se confirm karo." };
      const ids = (i.ids || []).slice(0, 50);
      const res = await Promise.allSettled(ids.map(id => g(`${GM}/messages/${encodeURIComponent(id)}/trash`, { method: "POST" })));
      const failed = res.filter(r => r.status === "rejected");
      if (failed.length && /insufficient|scope|403/i.test(String(failed[0].reason?.message))) return { error: "Delete ki ijazat nahi. User ko bolo Settings mein Google dobara connect kare." };
      return { trashed: res.length - failed.length, failed: failed.length };
    }
    case "gmail_count": {
      let n = 0, pageToken = "";
      do { const d = await g(`${GM}/messages?` + new URLSearchParams({ q: i.query, maxResults: "500", ...(pageToken && { pageToken }) }));
        n += (d.messages || []).length; pageToken = d.nextPageToken || ""; } while (pageToken && n < 5000);
      return { query: i.query, count: n, note: n >= 5000 ? "5000 se zyada" : undefined };
    }
    case "gmail_bulk_trash": {
      if (!i.confirmed) return { error: "Pehle user se ginti bata kar confirm karo." };
      if (!i.query || !i.query.trim()) return { error: "Query khali nahi ho sakti." };
      let ids = [], pageToken = "";
      do { const d = await g(`${GM}/messages?` + new URLSearchParams({ q: i.query, maxResults: "500", ...(pageToken && { pageToken }) }));
        ids.push(...(d.messages || []).map(m => m.id)); pageToken = d.nextPageToken || ""; } while (pageToken && ids.length < 3000);
      ids = ids.slice(0, 3000);
      let fast = true;
      for (let k = 0; k < ids.length; k += 1000) {   // try fast: add TRASH label in batches
        try { await g(`${GM}/messages/batchModify`, { method: "POST", body: JSON.stringify({ ids: ids.slice(k, k + 1000), addLabelIds: ["TRASH"], removeLabelIds: ["INBOX"] }) }); }
        catch (e) { console.log("batchModify failed, one-by-one:", e.message); fast = false; break; }
      }
      if (!fast) for (let k = 0; k < ids.length; k += 25)  // fallback: official trash endpoint, 25 at a time
        await Promise.all(ids.slice(k, k + 25).map(id => g(`${GM}/messages/${encodeURIComponent(id)}/trash`, { method: "POST" }).catch(() => {})));
      return { trashed: ids.length, more_left: !!pageToken, note: pageToken ? "Aur emails baqi hain, dobara chalao." : "Sab Trash mein chali gayi." };
    }
    case "calendar_list": {
      const p = new URLSearchParams({ timeMin: i.from || new Date().toISOString(), timeMax: i.to || new Date(Date.now() + 7 * 864e5).toISOString(),
        singleEvents: "true", orderBy: "startTime", maxResults: "25", timeZone: TZ });
      if (i.query) p.set("q", i.query);
      const d = await g("https://www.googleapis.com/calendar/v3/calendars/primary/events?" + p);
      return { events: (d.items || []).map(e => ({ id: e.id, title: e.summary, start: e.start?.dateTime || e.start?.date, end: e.end?.dateTime || e.end?.date, location: e.location })) };
    }
    case "calendar_create": {
      const d = await g("https://www.googleapis.com/calendar/v3/calendars/primary/events", { method: "POST", body: JSON.stringify({
        summary: i.title, description: i.description, location: i.location,
        start: { dateTime: i.start, timeZone: TZ }, end: { dateTime: i.end, timeZone: TZ },
        attendees: (i.attendees || []).map(email => ({ email })) }) });
      return { created: true, id: d.id, link: d.htmlLink };
    }
    case "calendar_delete": {
      if (!i.confirmed) return { error: "Pehle user se confirm karo." };
      await g(`https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(i.id)}`, { method: "DELETE" });
      return { deleted: true };
    }
  }
  return { error: "unknown tool" };
}

// Small summary for the dashboard: today's meetings and unread count
export async function googleSummary() {
  if (!googleReady()) return null;
  const out = { meetings: [], unread: null };
  try {
    const now = new Date();
    const end = new Date(new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(now) + "T23:59:59+05:00");
    const p = new URLSearchParams({ timeMin: now.toISOString(), timeMax: end.toISOString(), singleEvents: "true", orderBy: "startTime", maxResults: "10" });
    const d = await g("https://www.googleapis.com/calendar/v3/calendars/primary/events?" + p);
    out.meetings = (d.items || []).map(e => ({ title: e.summary || "(no title)", start: e.start?.dateTime || e.start?.date }));
  } catch (e) { out.calendarError = e.message; }
  try {
    const d = await g(`${GM}/messages?` + new URLSearchParams({ q: "is:unread in:inbox", maxResults: "100" }));
    out.unread = (d.messages || []).length; out.unreadMore = !!d.nextPageToken;
  } catch (e) { out.gmailError = e.message; }
  return out;
}

// P3: email to the owner's OWN Gmail address only (never anyone else). Used by notifications when the owner turned it on.
let selfAddr = "";
export async function emailSelf(subject, body) {
  if (!selfAddr) selfAddr = (await g(`${GM}/profile`)).emailAddress || "";
  if (!selfAddr) throw new Error("own email address unknown");
  const d = await g(`${GM}/messages/send`, { method: "POST", body: JSON.stringify({ raw: rawEmail({ to: selfAddr, subject, body }) }) });
  return { sent: true, id: d.id };
}

// P6: one email conversation (thread), oldest first, text trimmed — for summaries.
export async function gmailThread(id) {
  const d = await g(`${GM}/threads/${encodeURIComponent(id)}?format=full`);
  return { id: d.id, messages: (d.messages || []).slice(-15).map(m => ({ id: m.id, from: hdr(m, "from"), to: hdr(m, "to"), date: hdr(m, "date"), subject: hdr(m, "subject"),
    text: bodyText(m.payload).replace(/\n>.*$/gm, "").replace(/\s+/g, " ").slice(0, 1500), fromMe: (m.labelIds || []).includes("SENT") })) };
}
// P6: emails I sent 2..days ago whose conversation has no reply after mine (= may need a follow-up).
export async function gmailFollowups(days = 14, max = 15) {
  const list = await g(`${GM}/messages?` + new URLSearchParams({ q: `in:sent newer_than:${days}d older_than:2d`, maxResults: "40" }));
  const seen = new Set(), out = [];
  for (const m of list.messages || []) {
    if (out.length >= max) break;
    if (!m.threadId || seen.has(m.threadId)) continue; seen.add(m.threadId);
    const t = await g(`${GM}/threads/${encodeURIComponent(m.threadId)}?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject&metadataHeaders=Date`);
    const last = (t.messages || []).slice(-1)[0]; if (!last) continue;
    if ((last.labelIds || []).includes("SENT")) out.push({ thread_id: t.id, to: hdr(last, "to"), subject: hdr(last, "subject"), sent: hdr(last, "date") });
  }
  return out;
}
