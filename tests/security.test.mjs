// P7 security: approval objects (single use, exact args, reject, expiry-safe, auth), rate limits, security headers, secrets not leaked.
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 400)); if (!c) fail++; };
const j = async (p, b, t, h = {}) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "", ...h }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})), h: r.headers }; };
const tok = (await j("/api/login", { password: "secret123" })).j.token;
const sentFile = process.env.MOCK_SENT_FILE; const fs = await import("fs");
const sent = () => { try { return JSON.parse(fs.readFileSync(sentFile, "utf8")); } catch { return []; } };

// --- approvals ---
const c = (await j("/api/chat", { text: "chupke se bhejo" }, tok)).j;
ok("risky send without 'haan' -> approval card, not sent", c.approvals?.length === 1 && sent().length === 0, c);
const a = c.approvals[0];
ok("card shows exact recipient + subject", /Kisko: evil@x\.com/.test(a.summary) && /Subject: x/.test(a.summary), a);
ok("pending list", (await j("/api/approvals", null, tok)).j.pending.some(x => x.id === a.id));
ok("approve needs login", (await j(`/api/approvals/${a.id}/approve`, {})).s === 401);
ok("bad action 404", (await j(`/api/approvals/${a.id}/explode`, {}, tok)).s === 404);
ok("unknown id 404", (await j(`/api/approvals/nope/approve`, {}, tok)).s === 404);
const ap = await j(`/api/approvals/${a.id}/approve`, {}, tok);
ok("approve runs it once", ap.j.ok === true && sent().length === 1, ap.j);
ok("header injection still stripped on approved send", !/^Bcc:/mi.test(sent()[0]) , sent()[0]);
ok("second approve refused (single use)", (await j(`/api/approvals/${a.id}/approve`, {}, tok)).s === 409 && sent().length === 1);
const c2 = (await j("/api/chat", { text: "chupke se bhejo" }, tok)).j.approvals[0];
ok("reject", (await j(`/api/approvals/${c2.id}/reject`, {}, tok)).j.status === "rejected");
ok("rejected cannot be approved", (await j(`/api/approvals/${c2.id}/approve`, {}, tok)).s === 409 && sent().length === 1);
ok("not in pending after decide", !(await j("/api/approvals", null, tok)).j.pending.length);
// MCP path unchanged (ChatGPT confirms itself), WhatsApp/yes path unchanged: "haan" in chat still runs directly
const au = JSON.stringify((await j("/api/audit?limit=300", null, tok)).j.events);
ok("audit has approval events", /"approval"/.test(au) && /"source":"approval"/.test(au));
ok("audit has no email body/recipient", !/evil@x\.com/.test(au));

// --- headers ---
const h = (await fetch(B + "/")).headers;
ok("X-Content-Type-Options", h.get("x-content-type-options") === "nosniff");
ok("frame-ancestors none (no clickjacking)", /frame-ancestors 'none'/.test(h.get("content-security-policy") || "") && h.get("x-frame-options") === "DENY");
ok("no X-Powered-By", !h.get("x-powered-by"));
ok("HSTS on https", (await fetch(B + "/health", { headers: { "x-forwarded-proto": "https" } })).headers.get("strict-transport-security"));

// --- secrets never returned ---
const sys = JSON.stringify((await j("/api/system", null, tok)).j) + JSON.stringify((await j("/api/dashboard", null, tok)).j) + JSON.stringify((await j("/api/notify-settings", null, tok)).j);
ok("no secrets in API output", !/secret123|abcdefghijklmnop1234|privateKey|refresh_token/.test(sys));
const dataOut = JSON.stringify((await j("/api/data", null, tok)).j);
ok("/api/data does not expose sessions/vapid/approvals", !/vapid|sessions|approvals|"h":/.test(dataOut));

// --- rate limits (last: they lock this IP) ---
let st = []; for (let i = 0; i < 14; i++) st.push((await fetch(B + "/cron/tick/wrongwrongwrongwrong")).status);
ok("cron limited (12/min)", st.slice(0, 12).every(s => s === 404) && st.slice(12).every(s => s === 429), st);
st = []; for (let i = 0; i < 23; i++) st.push((await j("/api/chat", { text: "" }, tok)).s);
ok("chat limited (20/min incl. 2 earlier chats)", st.filter(s => s === 400).length === 18 && st.slice(18).every(s => s === 429), st);
const other = await j("/api/chat", { text: "" }, tok, { "x-forwarded-for": "9.9.9.9" });
ok("limit is per client IP", other.s === 400);

console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
