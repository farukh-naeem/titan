// P2 scheduler: create/validate, run by itself, history, retries, pause/resume/cancel, safety blocks, cron URL, MCP tools
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 300)); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tok = (await j("/api/login", { password: "secret123" })).j.token;
const soon = s => new Date(Date.now() + s * 1000).toISOString();

// --- schedule maths (pure) ---
process.env.DATA_DIR = (await import("os")).tmpdir() + "/titan-sched-unit";
const { nextRun } = await import("../core/scheduler.js");
const base = Date.parse("2026-12-08T10:00:00+05:00");
ok("daily 08:30 after 10:00 -> tomorrow 08:30 PKT", nextRun({ type: "daily", time: "08:30" }, base) === Date.parse("2026-12-09T08:30:00+05:00"));
ok("daily 23:59 same day", nextRun({ type: "daily", time: "23:59" }, base) === Date.parse("2026-12-08T23:59:00+05:00"));
ok("weekly mon 09:00 from Tue -> next Mon", nextRun({ type: "weekly", day: "mon", time: "09:00" }, base) === Date.parse("2026-12-14T09:00:00+05:00"));
ok("once in past -> no next", nextRun({ type: "once", at: "2026-12-08T09:00:00+05:00" }, base) === null);
ok("every 60 -> +60 min", nextRun({ type: "every", minutes: 60 }, base) === base + 3600e3);

// --- validation ---
ok("needs login", (await j("/api/automations")).s === 401);
ok("past time rejected", (await j("/api/automations", { name: "x", prompt: "p", schedule: { type: "once", at: "2020-01-01T00:00:00+05:00" } }, tok)).s === 400);
ok("every < 5 min rejected", (await j("/api/automations", { name: "x", prompt: "p", schedule: { type: "every", minutes: 1 } }, tok)).s === 400);
ok("bad daily time rejected", (await j("/api/automations", { name: "x", prompt: "p", schedule: { type: "daily", time: "25:00" } }, tok)).s === 400);
ok("risky tool rejected (gmail_send)", /khud-ba-khud/.test((await j("/api/automations", { name: "x", tool: "gmail_send", schedule: { type: "daily", time: "09:00" } }, tok)).j.error));
ok("bulk trash rejected", (await j("/api/automations", { name: "x", tool: "gmail_bulk_trash", schedule: { type: "daily", time: "09:00" } }, tok)).s === 400);
ok("missing prompt rejected", (await j("/api/automations", { name: "x", schedule: { type: "daily", time: "09:00" } }, tok)).s === 400);
const daily = (await j("/api/automations", { name: "Subah tasks", prompt: "pending tasks batao", schedule: { type: "daily", time: "08:30" } }, tok)).j.created;
ok("daily created with next run 08:30 PKT", daily && /08:30 PKT$/.test(daily.next_run), daily);

// --- runs by itself ---
await j("/api/tasks", { title: "sched wala task" }, tok);
const hist0 = (await j("/api/data", null, tok)).j;
const tjob = (await j("/api/automations", { name: "Task list", tool: "list_tasks", schedule: { type: "once", at: soon(1) } }, tok)).j.created;
const pjob = (await j("/api/automations", { name: "Khulasa", prompt: "kaise ho", schedule: { type: "once", at: soon(1) } }, tok)).j.created;
const bjob = (await j("/api/automations", { name: "Kharab", tool: "no_such_tool", max_retries: 1, schedule: { type: "once", at: soon(1) } }, tok)).j.created;
await wait(6000);
let a = (await j("/api/automations?all=1&limit=50", null, tok)).j;
const run = id => a.runs.filter(r => r.jobId === id);
ok("tool job ran by itself, ok", run(tjob.id).length === 1 && run(tjob.id)[0].ok && /sched wala task/.test(run(tjob.id)[0].output), run(tjob.id));
ok("prompt job ran through the brain", run(pjob.id).length === 1 && run(pjob.id)[0].ok && run(pjob.id)[0].output.length > 0, run(pjob.id));
ok("once job -> done", a.automations.find(x => x.id === tjob.id).status === "done");
ok("ran exactly once (idempotent)", run(tjob.id).length === 1 && run(pjob.id).length === 1);
ok("failing job recorded + will retry", run(bjob.id).length === 1 && !run(bjob.id)[0].ok && run(bjob.id)[0].willRetry, run(bjob.id));
const bj = a.automations.find(x => x.id === bjob.id);
ok("retry scheduled ~2 min later, still active", bj.status === "active" && bj.fails === 1, bj);
if (process.env.SCHED_DATA) { const fs = await import("fs"); const db = JSON.parse(fs.readFileSync(process.env.SCHED_DATA + "/titan.json", "utf8"));
  ok("scheduler did not write into chat history", !(db.history || []).length, db.history); } else console.log("SKIP history check (no SCHED_DATA)");
// manual ticks don't double-run
await j("/api/automations-tick", {}, tok); await j("/api/automations-tick", {}, tok);
a = (await j("/api/automations?all=1&limit=50", null, tok)).j;
ok("extra ticks: no double run", run(tjob.id).length === 1 && run(bjob.id).length === 1);

// --- pause / resume / cancel ---
ok("pause", (await j(`/api/automations/${daily.id}/pause`, {}, tok)).j.job?.status === "paused");
ok("resume", (await j(`/api/automations/${daily.id}/resume`, {}, tok)).j.job?.status === "active");
ok("cancel", (await j(`/api/automations/${daily.id}/cancel`, {}, tok)).j.job?.status === "cancelled");
ok("cancelled cannot resume", (await j(`/api/automations/${daily.id}/resume`, {}, tok)).s === 400);
ok("cancelled hidden from default list", !(await j("/api/automations", null, tok)).j.automations.some(x => x.id === daily.id));
ok("unknown id -> 400", (await j(`/api/automations/nope/pause`, {}, tok)).s === 400);
ok("bad action -> 404", (await j(`/api/automations/${daily.id}/explode`, {}, tok)).s === 404);

// paused job does not run
const pz = (await j("/api/automations", { name: "Paused", tool: "list_tasks", schedule: { type: "once", at: soon(1) } }, tok)).j.created;
await j(`/api/automations/${pz.id}/pause`, {}, tok); await wait(2500); await j("/api/automations-tick", {}, tok);
ok("paused job did not run", !(await j("/api/automations?all=1&limit=100", null, tok)).j.runs.some(r => r.jobId === pz.id));

// --- cron URL ---
const S = process.env.MCP_SECRET;
ok("cron wrong key -> 404", (await fetch(B + "/cron/tick/wrongwrongwrongwrong")).status === 404);
const c = await fetch(B + "/cron/tick/" + S); ok("cron right key -> runs tick", c.status === 200 && Array.isArray((await c.json()).ran));

// --- AI chat + MCP ---
const mcp = async (method, params) => (await (await fetch(`${B}/mcp/${S}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) })).json()).result;
const names = (await mcp("tools/list")).tools.map(t => t.name);
ok("MCP has 6 automation tools", ["create", "list", "pause", "resume", "cancel", "history"].every(x => names.includes("automation_" + x)));
const mc = await mcp("tools/call", { name: "automation_create", arguments: { name: "MCP job", prompt: "x", schedule: { type: "weekly", day: "fri", time: "17:00" } } });
ok("MCP automation_create works", /created/.test(mc.content[0].text) && !mc.isError, mc);
const ml = await mcp("tools/call", { name: "automation_list", arguments: {} });
ok("MCP automation_list shows it", /MCP job/.test(ml.content[0].text));
const mh = await mcp("tools/call", { name: "automation_history", arguments: { limit: 5 } });
ok("MCP automation_history works", /runs/.test(mh.content[0].text));
const mr = await mcp("tools/call", { name: "automation_create", arguments: { name: "bad", tool: "whatsapp_send", schedule: { type: "daily", time: "09:00" } } });
ok("MCP cannot schedule risky tool", mr.isError);
ok("chat still works after scheduler", (await j("/api/chat", { text: "kaise ho" }, tok)).s === 200);
const sys = (await j("/api/system", null, tok)).j; ok("system ok", !!sys.store);

console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
