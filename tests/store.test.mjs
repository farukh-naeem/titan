// Storage v2: migration from v1 blob, per-record writes, restart survival, rollback, audit log.
// Run by run-all.sh with a fake Upstash (MOCK_REDIS_FILE) that persists across server restarts.
import fs from "fs";
const B = "http://localhost:3999", RF = process.env.MOCK_REDIS_FILE, STAGE = process.env.STAGE; let fail = 0;
const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : i); if (!c) fail++; };
const req = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; };
const R = () => JSON.parse(fs.readFileSync(RF, "utf8"));
const wait = ms => new Promise(r => setTimeout(r, ms));
const tok = (await req("/api/login", { password: "secret123" })).j.token;

if (STAGE === "migrate") {          // server started on a Redis that only has the OLD v1 blob
  const d = (await req("/api/data", null, tok)).j;
  ok("old notes visible after migration", d.notes.some(n => n.text === "purana note v1") && d.notes.length === 2, JSON.stringify(d.notes));
  ok("old task IDs preserved", d.tasks.some(t => t.id === "old111" && t.title === "purana task"));
  ok("old reminder kept", d.reminders.some(r => r.id === "rem001"));
  const r = R();
  ok("v2 hash created per record", r["titan:v2:c:notes"] && Object.keys(r["titan:v2:c:notes"]).length === 2);
  ok("v1 blob NOT deleted", typeof r["titan:db"] === "string" && r["titan:db"].includes("purana note v1"));
  ok("backup copy made", Object.keys(r).some(k => k.startsWith("titan:db:backup:")));
  ok("migration marker set", !!r["titan:v2:migrated"]);
  const sys = (await req("/api/system", null, tok)).j; ok("system shows redis-v2", /redis-v2/.test(sys.store.mode), JSON.stringify(sys));
  // a new note -> only that record is written
  await req("/api/notes", { text: "naya note v2" }, tok); await wait(900);
  const r2 = R(); ok("new note stored as its own field", Object.values(r2["titan:v2:c:notes"]).some(v => v.includes("naya note v2")));
  ok("dual-write keeps v1 blob current", r2["titan:db"].includes("naya note v2"));
  await req("/api/chat", { text: "note kar lo" }, tok); await wait(900);
  const a = (await req("/api/audit?limit=20", null, tok)).j.events;
  ok("audit log has tool call", a.some(e => e.type === "tool" && e.name === "save_note" && e.ok), JSON.stringify(a.slice(0, 3)));
  ok("audit log has login", a.some(e => e.type === "login" && e.ok));
  ok("audit log has no note text", !JSON.stringify(a).includes("Ali ka number"));
  ok("audit stored in redis", (R()["titan:v2:audit"] || []).length > 0);
  ok("audit needs login", (await req("/api/audit")).s === 401);
}
if (STAGE === "restart") {          // same Redis, server restarted (local file wiped)
  const d = (await req("/api/data", null, tok)).j;
  ok("after restart: all 4 notes still there", d.notes.length === 4 && d.notes.some(n => n.text === "naya note v2"), JSON.stringify(d.notes.map(n => n.text)));
  ok("after restart: no second migration/backup", Object.keys(R()).filter(k => k.startsWith("titan:db:backup:")).length === 1);
  // delete via toggle/complete + check HDEL path using a task toggle and note delete through chat tools is covered in api tests
  await req("/api/tasks", { title: "restart task" }, tok); await wait(900);
  ok("task saved after restart", Object.values(R()["titan:v2:c:tasks"]).some(v => v.includes("restart task")));
}
if (STAGE === "rollback") {         // STORE_V2=0: reads old blob, which dual-write kept current
  const d = (await req("/api/data", null, tok)).j;
  ok("rollback to v1 shows all data", d.notes.some(n => n.text === "naya note v2") && d.tasks.some(t => t.title === "restart task"), JSON.stringify(d.notes.map(n => n.text)));
  ok("system shows redis-v1", (await req("/api/system", null, tok)).j.store.mode === "redis-v1");
}
if (STAGE === "down") {             // Redis unreachable: app must still work from local file
  ok("chat works while Redis is down", (await req("/api/chat", { text: "kaise ho" }, tok)).s === 200);
  ok("notes API works while Redis is down", (await req("/api/notes", { text: "offline note" }, tok)).s === 200);
}
if (STAGE === "v2broken") {         // v2 data unreadable -> must fall back to v1 blob, never empty
  const d = (await req("/api/data", null, tok)).j;
  ok("v2 broken -> falls back to v1 data (not empty)", d.notes.length >= 3, JSON.stringify(d.notes.length));
  ok("system shows fallback", /fallback/.test((await req("/api/system", null, tok)).j.store.mode));
}
console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
