// P3 notifications: in-app center, Web Push (encrypted, sent to a fake push service), email-to-self (OFF by default, own address only),
// reminders -> notification, automation result -> notification, 5 tools via MCP, safety.
import crypto from "crypto"; import fs from "fs";
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 300)); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const readF = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return []; } };
const tok = (await j("/api/login", { password: "secret123" })).j.token;

ok("needs login", (await j("/api/notifications")).s === 401);
let s = (await j("/api/notify-settings", null, tok)).j;
ok("email-to-self OFF by default", s.email === false, s);
ok("push ON by default", s.push === true);

// in-app
let t = (await j("/api/notify-test", {}, tok)).j;
ok("test notification -> in-app only (no push device, email off)", JSON.stringify(t.sent) === '["inapp"]', t);
let l = (await j("/api/notifications", null, tok)).j;
ok("listed + unread 1", l.unread === 1 && l.notifications[0].title === "Test notification", l);
ok("mark all read", (await j("/api/notifications/read", { all: true }, tok)).j.marked === 1 && (await j("/api/notifications", null, tok)).j.unread === 0);
ok("no email was sent while OFF", readF(process.env.MOCK_SENT_FILE).length === 0);

// push
const key = (await j("/api/push/key", null, tok)).j.publicKey;
ok("VAPID public key (65 bytes)", Buffer.from(key, "base64url").length === 65);
ok("same key on 2nd call", (await j("/api/push/key", null, tok)).j.publicKey === key);
const ec = crypto.createECDH("prime256v1"); ec.generateKeys();
const keys = { p256dh: ec.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") };
ok("bad subscription rejected", (await j("/api/push/subscribe", { endpoint: "http://insecure", keys }, tok)).s === 400);
ok("subscribe", (await j("/api/push/subscribe", { endpoint: "https://push.test/dev1", keys }, tok)).j.devices === 1);
ok("subscribe gone device", (await j("/api/push/subscribe", { endpoint: "https://push.test/gone", keys }, tok)).j.devices === 2);
t = (await j("/api/notify-test", {}, tok)).j;
ok("push sent", t.sent.includes("push"), t);
const pushes = readF(process.env.MOCK_PUSH_FILE);
const p1 = pushes.find(p => p.url.endsWith("/dev1"));
ok("push is encrypted + VAPID signed", p1 && p1.headers["Content-Encoding"] === "aes128gcm" && /^vapid t=/.test(p1.headers.Authorization) && p1.len > 0, p1);
ok("410 device removed", (await j("/api/notify-settings", null, tok)).j.available.pushDevices === 1);

// email to self
ok("email ON", (await j("/api/notify-settings", { email: true }, tok)).j.email === true);
t = (await j("/api/notify-test", {}, tok)).j;
ok("email sent", t.sent.includes("email"), t);
const mails = readF(process.env.MOCK_SENT_FILE);
ok("email went ONLY to owner's own address", mails.length === 1 && /^To: owner@test\.local\r?$/m.test(mails[0]) && !/Bcc|Cc:/i.test(mails[0]), mails);
await j("/api/notify-settings", { email: false }, tok);

// reminder -> notification (server side, app closed)
await j("/api/chat", { text: "x" }, tok); // warm
const at = new Date(Date.now() + 1500).toISOString();
const mcp = async (name, args) => { const r = await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json(); return r.result; };
await mcp("add_reminder", { text: "Dawai lo", at });
await wait(3500);
l = (await j("/api/notifications", null, tok)).j;
ok("due reminder -> notification", l.notifications.some(n => n.source === "reminder" && n.body === "Dawai lo"), l.notifications.slice(0, 3));
const due = (await j("/api/due", null, tok)).j.due || [];
ok("open app still gets the reminder (fired separate from notified)", due.some(r => r.text === "Dawai lo"), due);

// automation -> notification
await j("/api/automations", { name: "Auto khulasa", prompt: "kaise ho", schedule: { type: "once", at: new Date(Date.now() + 1000).toISOString() } }, tok);
await wait(3500);
l = (await j("/api/notifications", null, tok)).j;
ok("automation result -> notification", l.notifications.some(n => n.source === "automation" && /Auto khulasa/.test(n.title)), l.notifications.slice(0, 3));
await j("/api/automations", { name: "Toota", tool: "no_such", max_retries: 0, schedule: { type: "once", at: new Date(Date.now() + 1000).toISOString() } }, tok);
await wait(3500);
l = (await j("/api/notifications", null, tok)).j;
ok("failed automation -> warning notification", l.notifications.some(n => /fail: Toota/.test(n.title)));

// MCP tools
const list = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools;
ok("5 notify tools in MCP", ["notify_me", "notifications_list", "notifications_mark_read", "notify_settings_get", "notify_settings_set"].every(n => list.some(t => t.name === n)));
ok("notifications_list read-only hint", list.find(t => t.name === "notifications_list").annotations.readOnlyHint === true);
let r = await mcp("notify_me", { title: "ChatGPT se", body: "hello" });
ok("notify_me via MCP", !r.isError && /inapp/.test(r.content[0].text));
r = await mcp("notify_settings_set", { email: true });
ok("settings change needs confirmed", r.isError && (await j("/api/notify-settings", null, tok)).j.email === false);
r = await mcp("notifications_mark_read", { all: true }); ok("mark read via MCP", !r.isError);
// scheduler cannot change notify settings
ok("automation cannot use notify_settings_set", (await j("/api/automations", { name: "x", tool: "notify_settings_set", schedule: { type: "daily", time: "09:00" } }, tok)).s === 400);
// no notification text in audit log
const au = JSON.stringify((await j("/api/audit?limit=200", null, tok)).j);
ok("audit log has no notification text", !/Dawai lo|ChatGPT se|hello/.test(au));
// xss: title is escaped in UI (checked in ui test); here: very long title trimmed
r = await mcp("notify_me", { title: "x".repeat(5000) });
l = (await j("/api/notifications?limit=1", null, tok)).j; ok("long title trimmed to 120", l.notifications[0].title.length === 120);

console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
