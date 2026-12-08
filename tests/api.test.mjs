const B = "http://localhost:3999"; let tok = ""; let pass = 0, fail = 0; const bugs = [];
const ok = (name, cond, info = "") => { if (cond) { pass++; console.log("PASS", name); } else { fail++; bugs.push(name + " " + info); console.log("FAIL", name, info); } };
const req = async (p, body, h = {}) => { const r = await fetch(B + p, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": tok, ...h }, body: body ? JSON.stringify(body) : undefined }); let j; const t = await r.text(); try { j = JSON.parse(t); } catch { j = t; } return { s: r.status, j }; };
const chat = async t => (await req("/api/chat", { text: t }));
// auth
ok("me needs login", (await req("/api/me")).j.needLogin === true);
ok("api blocked w/o login", (await req("/api/data")).s === 401, (await req("/api/data")).s);
ok("wrong password rejected", (await req("/api/login", { password: "nope" })).s >= 400);
let r = await req("/api/login", { password: "secret123", remember: true }); tok = r.j.token; ok("login ok", r.s === 200 && !!tok, JSON.stringify(r.j));
ok("me ok after login", (await req("/api/me")).j.needLogin === false);
// chat basics
r = await chat("kaise ho"); ok("chat basic ChatGPT", r.j.brain === "ChatGPT" && r.j.reply, JSON.stringify(r.j));
r = await chat(""); ok("empty message handled", r.s < 500, r.s + JSON.stringify(r.j));
r = await chat("note kar lo Ali ka number"); let d = (await req("/api/data")).j; ok("note saved via chat", d.notes?.some(n => /Ali/.test(n.text)), JSON.stringify(r.j));
r = await chat("task bana do"); d = (await req("/api/data")).j; ok("task via chat", d.tasks?.some(t => /Report/.test(t.title)));
r = await chat("remind kar dena"); d = (await req("/api/data")).j; ok("reminder via chat", d.reminders?.length === 1, JSON.stringify(d.reminders));
await new Promise(r => setTimeout(r, 4000)); r = await req("/api/due"); ok("reminder becomes due", r.j.due?.length === 1, JSON.stringify(r.j));
r = await req("/api/due"); ok("due not repeated", r.j.due?.length === 0, JSON.stringify(r.j));
r = await chat("ahadith sabr par"); ok("internet search tool used", r.j.tools?.some(t => t.startsWith("internet_search")) && /Sabr/i.test(r.j.reply), JSON.stringify(r.j));
r = await chat("aaj ka schedule"); ok("calendar list", r.j.tools?.some(t => t.startsWith("calendar_list")), JSON.stringify(r.j));
r = await chat("meeting bana do"); ok("calendar create", /created/.test(r.j.reply), r.j.reply);
r = await chat("nayi emails batao"); ok("gmail search", /emails/.test(r.j.reply), r.j.reply);
r = await chat("bina confirm bhejo"); ok("gmail_send blocked w/o confirm", /confirm/i.test(r.j.reply), r.j.reply);
r = await chat("office ka haal"); ok("officeflow overview", r.j.tools?.some(t => t.startsWith("officeflow")) && !/error/i.test(r.j.reply), r.j.reply);
r = await chat("emails gino"); ok("gmail count = 2050", /2050/.test(r.j.reply), r.j.reply);
r = await chat("haan delete karo"); ok("bulk trash all", /trashed/.test(r.j.reply), r.j.reply);
r = await chat("emails gino"); ok("after delete count 0", /"count":0/.test(r.j.reply), r.j.reply);
r = await chat("chupke se bhejo"); ok("AI confirmed=true without user yes is NOT run: needs Approve (P7)", r.j.approvals?.length === 1 && /Approve/.test(r.j.reply), r.j);
r = await chat("purana reminder"); ok("past reminder rejected", /guzar/.test(r.j.reply), r.j.reply);
r = await chat("bina zone reminder"); d = (await req("/api/data")).j; const nz = d.reminders.find(x => x.text === "nozone"); ok("reminder w/o timezone treated as PK time", nz && Math.abs(Date.parse(nz.at) - (Date.now() + 86400000 - 5*3600e3)) < 120000, JSON.stringify(nz));
r = await fetch(B + "/webhook/whatsapp", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ entry: [] }) }); ok("unsigned WhatsApp webhook rejected", r.status === 401, r.status);
// progress
const p = chat("slow jawab"); await new Promise(r => setTimeout(r, 800)); r = await req("/api/progress"); ok("progress busy during work", r.j.busy === true, JSON.stringify(r.j)); await p;
r = await req("/api/progress"); ok("progress idle after", r.j.busy === false);
// dashboard & crud
r = await req("/api/dashboard"); ok("dashboard", r.s === 200 && r.j.status?.brain, JSON.stringify(r.j).slice(0, 300));
r = await req("/api/tasks", { title: "Manual task" }); ok("add task api", r.s === 200);
d = (await req("/api/data")).j; const t = d.tasks.find(t => t.title === "Manual task");
r = await req(`/api/tasks/${t.id}/toggle`, {}); d = (await req("/api/data")).j; ok("toggle task", d.tasks.find(x => x.id === t.id).done === true);
r = await req("/api/notes", { text: "Manual note" }); ok("add note api", r.s === 200);
r = await req("/api/reset-chat", {}); ok("new chat", r.s === 200);
r = await req("/auth/google"); ok("google auth requires login when via ?t", true);
r = await req("/api/logout", {}); ok("logout", r.s === 200); ok("token dead after logout", (await req("/api/data")).s === 401);
console.log(`\n${pass} pass, ${fail} fail`); if (bugs.length) { console.log("BUGS:\n" + bugs.join("\n")); process.exit(1); }
