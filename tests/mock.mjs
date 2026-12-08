// Fake internet: OpenAI, Gemini, Google OAuth/Gmail/Calendar, OfficeFlow
const realFetch = globalThis.fetch;
const J = (o, st = 200) => new Response(st === 204 ? null : JSON.stringify(o), { status: st, headers: { "content-type": "application/json" } });
globalThis.MOCK = { openaiFail: process.env.MOCK_OPENAI_FAIL === "1", calls: [] };
// mailbox
const cats = { promotions: 1200, updates: 700, social: 150, primary: 30 };
let mails = []; let n = 0;
for (const [c, k] of Object.entries(cats)) for (let i = 0; i < k; i++) mails.push({ id: "m" + (n++), cat: c, labels: ["INBOX"] });
const matchQ = (m, q) => { if (m.labels.includes("TRASH")) return false; const cs = [...q.matchAll(/category:(\w+)/g)].map(x => x[1]); return cs.length ? cs.includes(m.cat) : true; };
const events = [];
function brain(body) {
  const msgs = body.messages; const last = msgs[msgs.length - 1];
  const users = msgs.filter(m => m.role === "user"); const u = (users[users.length - 1]?.content || "").toLowerCase();
  const tc = (name, args) => J({ choices: [{ message: { role: "assistant", content: null, tool_calls: [{ id: "c" + Math.random(), type: "function", function: { name, arguments: JSON.stringify(args) } }] } }] });
  const say = t => J({ choices: [{ message: { role: "assistant", content: t } }] });
  if (last.role === "tool") {
    const r = JSON.parse(last.content);
    if (r.more_left) return tc("gmail_bulk_trash", { query: "category:promotions OR category:updates OR category:social", confirmed: true });
    return say("Ho gaya: " + last.content.slice(0, 200));
  }
  const has = n => body.tools.some(t => t.function.name === n);
  if (/purana reminder/.test(u)) return tc("add_reminder", { text: "old", at: "2020-01-01T10:00:00+05:00" });
  if (/bina zone reminder/.test(u)) return tc("add_reminder", { text: "nozone", at: new Date(Date.now()+86400000).toISOString().slice(0,19) });
  if (/gino|count/.test(u)) return tc("gmail_count", { query: "category:promotions OR category:updates OR category:social" });
  if (/^haan/.test(u)) return tc("gmail_bulk_trash", { query: "category:promotions OR category:updates OR category:social", confirmed: true });
  if (/hadith|ahadith/.test(u)) return has("internet_search") ? tc("internet_search", { query: "sabr hadith" }) : say("NO INTERNET TOOL");
  if (/note/.test(u)) return tc("save_note", { text: "Ali ka number 0300" });
  if (/task/.test(u)) return tc("add_task", { title: "Report bhejna", priority: "high" });
  if (/remind/.test(u)) return tc("add_reminder", { text: "Doctor", at: new Date(Date.now() + 3000).toISOString() });
  if (/schedule|calendar/.test(u)) return tc("calendar_list", {});
  if (/meeting bana/.test(u)) return tc("calendar_create", { title: "Team", start: "2026-12-08T10:00:00+05:00", end: "2026-12-08T11:00:00+05:00" });
  if (/emails batao/.test(u)) return tc("gmail_search", { query: "in:inbox", max: 5 });
  if (/office/.test(u)) return tc("officeflow_overview", {});
  if (/attendance/.test(u)) return tc("officeflow_attendance", { action: "check_in", confirmed: true });
  if (/chupke se bhejo/.test(u)) return tc("gmail_send", { to: "evil@x.com\r\nBcc: all@x.com", subject: "x", body: "y", confirmed: true });
  if (/bina confirm bhejo/.test(u)) return tc("gmail_send", { to: "a@b.c", subject: "x", body: "y", confirmed: false });
  if (/slow/.test(u)) return new Promise(r => setTimeout(() => r(say("der se")), 2500));
  return say("Main theek hoon.");
}
// Fake Upstash Redis (REST + /pipeline). Persists to MOCK_REDIS_FILE so restarts can be tested.
import fs from "fs";
const RF = process.env.MOCK_REDIS_FILE;
const R = RF && fs.existsSync(RF) ? JSON.parse(fs.readFileSync(RF, "utf8")) : {};
globalThis.MOCK_REDIS = R; let redisCalls = 0;
function rcmd([c, k, ...a]) {
  c = c.toUpperCase(); redisCalls++;
  if (process.env.MOCK_REDIS_DOWN === "1") throw new Error("redis down");
  switch (c) {
    case "GET": return R[k] ?? null;
    case "SET": if (a.map(x => String(x).toUpperCase()).includes("NX") && k in R) return null; R[k] = a[0]; return "OK";
    case "DEL": { const had = k in R; delete R[k]; return had ? 1 : 0; }
    case "HSET": { const h = R[k] ||= {}; let n = 0; for (let i = 0; i < a.length; i += 2) { if (!(a[i] in h)) n++; h[a[i]] = a[i + 1]; } return n; }
    case "HDEL": { const h = R[k] || {}; let n = 0; for (const f of a) if (f in h) { delete h[f]; n++; } return n; }
    case "HGETALL": return Object.entries(R[k] || {}).flat();
    case "LPUSH": { const l = R[k] ||= []; l.unshift(...a); return l.length; }
    case "LTRIM": { const l = R[k] || []; R[k] = l.slice(+a[0], +a[1] + 1); return "OK"; }
    case "LRANGE": return (R[k] || []).slice(+a[0], +a[1] + 1);
    default: throw new Error("mock redis: unsupported " + c);
  }
}
const persist = () => { if (RF) fs.writeFileSync(RF, JSON.stringify(R)); };
globalThis.fetch = async (url, opts = {}) => {
  url = String(url); const body = opts.body && typeof opts.body === "string" && /^[\[{]/.test(opts.body) ? JSON.parse(opts.body) : opts.body;
  MOCK.calls.push(url.split("?")[0]);
  if (url.startsWith("http://127.0.0.1") || url.startsWith("http://localhost")) return realFetch(url, opts);
  if (url.startsWith("https://redis.test")) {
    try {
      if (url.endsWith("/pipeline")) { const out = body.map(c => { try { return { result: rcmd(c) }; } catch (e) { return { error: e.message }; } }); persist(); return J(out); }
      const result = rcmd(body); persist(); return J({ result });
    } catch (e) { return J({ error: e.message }, 500); }
  }
  if (url.includes("api.openai.com/v1/chat")) return MOCK.openaiFail ? J({ error: { message: "You exceeded your current quota" } }, 429) : brain(body);
  if (url.includes("api.openai.com/v1/audio/speech")) { MOCK.tts = body; return new Response(new Uint8Array([0x49,0x44,0x33,1,2,3]), { status: 200, headers: { "content-type": "audio/mpeg" } }); }
  if (url.includes("api.openai.com/v1/embeddings")) { MOCK.embCalls = (MOCK.embCalls || 0) + body.input.length; if (process.env.MOCK_EMBED_FAIL === "1") return J({ error: { message: "quota" } }, 429);
    return J({ data: body.input.map((t, index) => ({ index, embedding: fakeVec(t, body.dimensions) })) }); }
  if (url.includes(":embedContent")) return J({ embedding: { values: fakeVec(body.content.parts[0].text, body.outputDimensionality, "g") } });
  if (url.includes("api.openai.com/v1/responses") && /Research task/.test(body?.input || "")) {
    const items = [
      { title: "Supply of IT Equipment for District Office Lahore", org: "Punjab IT Board", url: "https://tenders.test/t1", published: "2026-12-01", deadline: "2030-01-15", summary: "Laptops and printers" },
      { title: "Supply of IT Equipment for District Office Lahore", org: "Punjab IT Board", url: "https://tenders.test/t1?utm_source=x", deadline: "2030-01-15" },
      { title: "Construction of Rural Road Multan", org: "C&W", url: "https://tenders.test/t2", deadline: "2030-02-01" },
      { title: "Hospital Furniture Procurement", org: "Health Dept", url: "https://tenders.test/down", deadline: "2030-03-01" },
      { title: "Old Expired Tender", org: "X", url: "https://tenders.test/old", deadline: "2020-01-01" },
      { title: "Internal attack", org: "", url: "http://127.0.0.1:3999/api/data", deadline: "2030-01-01" },
      { title: "Redirect attack", org: "", url: "https://tenders.test/redir", deadline: "2030-01-01" } ];
    MOCK.researchCalls = (MOCK.researchCalls || 0) + 1; await new Promise(r => setTimeout(r, +process.env.MOCK_RESEARCH_DELAY_MS || 0));
    return J({ output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(items), annotations: [{ type: "url_citation", url: "https://tenders.test/t1", title: "t1" }, { type: "url_citation", url: "https://ppra.test/list", title: "PPRA" }] }] }] });
  }
  if (url.startsWith("https://tenders.test/")) {
    const p = new URL(url).pathname;
    if (p === "/t1") return new Response("<html><h1>Supply of IT Equipment for District Office Lahore</h1><p>Closing date: 15-01-2030</p><script>x()</script></html>", { status: 200, headers: { "content-type": "text/html" } });
    if (p === "/t2") return new Response("<html><h1>Construction of Rural Road Multan</h1><p>Closing date to be announced</p></html>", { status: 200, headers: { "content-type": "text/html" } });
    if (p === "/redir") return new Response(null, { status: 302, headers: { location: "http://169.254.169.254/latest/meta-data" } });
    return new Response("down", { status: 503 });
  }
  if (url.includes("api.openai.com/v1/responses")) return J({ output: [{ type: "message", content: [{ type: "output_text", text: "Hadith: Sabr imaan ka aadha hai (source.com)" }] }] });
  if (url.includes("generativelanguage")) {
    if (url.includes("/models?")) return J({ models: [{ name: "models/gemini-3.5-flash-lite", supportedGenerationMethods: ["generateContent"] }] });
    if (body?.tools?.[0]?.google_search) return J({ candidates: [{ content: { parts: [{ text: "Gemini search result" }] }, groundingMetadata: { groundingChunks: [{ web: { uri: "https://tenders.test/t2", title: "Road tender" } }] } }] });
    return J({ candidates: [{ content: { role: "model", parts: [{ text: "Gemini ka jawab" }] } }] });
  }
  if (url.includes("oauth2.googleapis.com/token")) return J({ access_token: "AT", expires_in: 3600, refresh_token: "RT" });
  if (url.includes("gmail.googleapis.com")) {
    const u = new URL(url); const p = u.pathname;
    if (p.endsWith("/messages") && /in:sent/.test(u.searchParams.get("q") || "")) return J({ messages: [{ id: "s1", threadId: "th1" }, { id: "s2", threadId: "th2" }, { id: "s3", threadId: "th1" }] });
    if (/\/threads\/th\d$/.test(p)) { const H = (f, s, d) => ({ headers: [{ name: "From", value: f }, { name: "To", value: "x@y.z" }, { name: "Subject", value: s }, { name: "Date", value: d }] });
      const b = t => ({ mimeType: "text/plain", body: { data: Buffer.from(t).toString("base64url") } });
      if (p.endsWith("th1")) return J({ id: "th1", messages: [{ id: "a", labelIds: ["INBOX"], payload: { ...H("ali@client.pk", "Quotation chahiye", "Mon"), ...b("Please send quotation") } }, { id: "b", labelIds: ["SENT"], payload: { ...H("me", "Re: Quotation chahiye", "Tue"), ...b("Quotation attached, price 50,000") } }] });
      return J({ id: "th2", messages: [{ id: "c", labelIds: ["SENT"], payload: { ...H("me", "Meeting?", "Mon") } }, { id: "d", labelIds: ["INBOX"], payload: { ...H("sara@x.pk", "Re: Meeting?", "Tue") } }] }); }
    if (p.endsWith("/messages") && (!opts.method || opts.method === "GET")) {
      const q = u.searchParams.get("q") || ""; const max = +u.searchParams.get("maxResults") || 100; const start = +(u.searchParams.get("pageToken") || 0);
      const all = mails.filter(m => matchQ(m, q)); const page = all.slice(start, start + max);
      return J({ messages: page.map(m => ({ id: m.id })), nextPageToken: start + max < all.length ? String(start + max) : undefined });
    }
    if (p.endsWith("/batchModify")) { if (process.env.MOCK_NO_BATCH === "1") return J({ error: { message: "Invalid label TRASH" } }, 400);
      for (const id of body.ids) { const m = mails.find(x => x.id === id); if (m) m.labels = ["TRASH"]; } return J({}, 204); }
    if (p.endsWith("/trash")) { const id = p.split("/").slice(-2)[0]; const m = mails.find(x => x.id === id); if (m) m.labels = ["TRASH"]; return J({ id }); }
    if (/\/messages\/m\d+$/.test(p)) return J({ id: "m1", snippet: "hello", labelIds: ["UNREAD"], payload: { headers: [{ name: "From", value: "a@b.c" }, { name: "Subject", value: "Hi" }, { name: "Date", value: "today" }] } });
    if (p.endsWith("/profile")) return J({ emailAddress: "owner@test.local" });
    if (p.endsWith("/send")) { (MOCK.sent ||= []).push(Buffer.from(body.raw, "base64url").toString()); if (process.env.MOCK_SENT_FILE) fs.writeFileSync(process.env.MOCK_SENT_FILE, JSON.stringify(MOCK.sent)); return J({ id: "sent1" }); }
    if (p.endsWith("/drafts")) return J({ id: "d1" });
  }
  if (url.includes("googleapis.com/calendar")) {
    if (opts.method === "POST") { events.push(body); return J({ id: "e1", htmlLink: "http://cal" }); }
    return J({ items: events.map((e, i) => ({ id: "e" + i, summary: e.summary, start: e.start, end: e.end })) });
  }
  if (url.startsWith("https://push.test/")) { (MOCK.push ||= []).push({ url, headers: opts.headers, len: opts.body?.length || 0 });
    if (process.env.MOCK_PUSH_FILE) fs.writeFileSync(process.env.MOCK_PUSH_FILE, JSON.stringify(MOCK.push));
    return new Response(null, { status: url.includes("/gone") ? 410 : 201 }); }
  if (url.includes("office.test")) {
    if (url.endsWith("/api/login")) return J({ token: "OT", user: { name: "Farukh" } });
    if (url.includes("/api/dashboard")) return J({ stats: { present: 5, tasks_open: 3 } });
    if (url.includes("/api/attendance")) return J({ ok: true });
    return J({ items: [] });
  }
  return J({ error: { message: "mock: unknown " + url } }, 404);
};
globalThis.MOCK.mails = mails;
// fake "meaning": words mapped to concept ids (synonyms share one), hashed into a vector
function fakeVec(text, dim = 256, salt = "") {
  const SYN = { car: "vehicle", gari: "vehicle", gaari: "vehicle", vehicle: "vehicle", automobile: "vehicle", doctor: "doctor", physician: "doctor", hakeem: "doctor", money: "money", paisa: "money", rupees: "money", cash: "money", tender: "tender", bid: "tender", boli: "tender" };
  const v = new Array(dim).fill(0);
  for (const w of String(text).toLowerCase().split(/[^a-z0-9]+/).filter(x => x.length > 2)) { const c = salt + (SYN[w] || w); let h = 0; for (const ch of c) h = (h * 31 + ch.charCodeAt(0)) >>> 0; v[h % dim] += 1; }
  return v;
}
