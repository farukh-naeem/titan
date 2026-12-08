// P6 Intelligence: tasks v2 (priorities, overdue, repeat, dependencies, projects; old tasks still OK), briefing, weekly, conflicts, email thread/follow-ups, opportunities.
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 500)); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const tok = (await j("/api/login", { password: "secret123" })).j.token;
const mcp = async (name, args = {}) => { const r = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result; return { err: r.isError, d: JSON.parse(r.content[0].text) }; };
const pk = ms => new Date(ms + 5 * 3600e3).toISOString().slice(0, 10);
const today = pk(Date.now()), yest = pk(Date.now() - 864e5), tom = pk(Date.now() + 864e5);

// old style task (UI quick add) + old priority values still work
await j("/api/tasks", { title: "Purana UI task" }, tok);
const old = (await mcp("add_task", { title: "Purana high task", priority: "high" })).d.added;
ok("old priority 'high' kept", old.priority === "high");
ok("unknown priority -> medium", (await mcp("add_task", { title: "x", priority: "zabardast" })).d.added.priority === "medium");
const late = (await mcp("add_task", { title: "Bill jama karna", due: yest, priority: "low" })).d.added;
const crit = (await mcp("add_task", { title: "Tender file submit", due: today, priority: "critical" })).d.added;
const rep = (await mcp("add_task", { title: "Weekly report bhejna", due: today, priority: "medium", repeat: "weekly" })).d.added;
const dep = (await mcp("add_task", { title: "Bid bhejna", depends_on: [crit.id], priority: "high" })).d.added;
ok("dependency stored", dep.dependsOn?.[0] === crit.id);
let lt = (await mcp("list_tasks")).d;
ok("overdue flagged", lt.tasks.find(t => t.id === late.id)?.overdue === true && lt.overdue >= 1, lt);
ok("overdue first in sort", lt.tasks[0].id === late.id, lt.tasks.map(t => t.title));
ok("critical before high/medium", lt.tasks.findIndex(t => t.id === crit.id) < lt.tasks.findIndex(t => t.id === old.id));
ok("due_today flagged", lt.tasks.find(t => t.id === crit.id).due_today === true);
ok("blocked_by shown", lt.tasks.find(t => t.id === dep.id).blocked_by[0]?.id === crit.id);
ok("overdue_only filter", (await mcp("list_tasks", { overdue_only: true })).d.tasks.every(t => t.overdue));
const blocked = await mcp("complete_task", { id: dep.id });
ok("blocked task cannot be completed", blocked.d.ok === false && /Pehle/.test(blocked.d.error), blocked.d);
ok("complete dependency", (await mcp("complete_task", { id: crit.id })).d.ok === true);
ok("now blocked task completes", (await mcp("complete_task", { id: dep.id })).d.ok === true);
const rc = (await mcp("complete_task", { id: rep.id })).d;
ok("repeating task -> next copy 7 days later", rc.next_repeat?.due === pk(Date.parse(today + "T12:00:00+05:00") + 7 * 864e5), rc);
ok("old complete_task output shape kept", typeof rc.ok === "boolean");
// UI checkbox on repeating task also creates next copy
const rep2 = (await mcp("add_task", { title: "Roz paani", due: today, repeat: "daily" })).d.added;
await j(`/api/tasks/${rep2.id}/toggle`, {}, tok);
ok("UI toggle on daily task -> tomorrow's copy", (await j("/api/data", null, tok)).j.tasks.some(t => t.title === "Roz paani" && !t.done && t.due === tom));
ok("UI toggle undo still works", (await j(`/api/tasks/${old.id}/toggle`, {}, tok)).j.ok && (await j(`/api/tasks/${old.id}/toggle`, {}, tok)).j.ok);

// calendar conflicts (mock calendar)
const D = today;
await mcp("calendar_create", { title: "Client meeting", start: `${D}T15:00:00+05:00`, end: `${D}T16:00:00+05:00` });
await mcp("calendar_create", { title: "Office review", start: `${D}T15:30:00+05:00`, end: `${D}T16:30:00+05:00` });
await mcp("calendar_create", { title: "Dinner", start: `${D}T20:00:00+05:00`, end: `${D}T21:00:00+05:00` });
const cc = (await mcp("check_calendar_conflicts", { days: 3 })).d;
ok("conflict found (30 min overlap)", cc.conflicts.length === 1 && cc.conflicts[0].overlap_min === 30 && /Client meeting/.test(cc.conflicts[0].a), cc);

// email thread + follow-ups
const th = (await mcp("summarize_email_thread", { thread_id: "th1" })).d;
ok("thread messages oldest->newest with text", th.count === 2 && /quotation/i.test(th.messages[0].text) && th.last_from_me === true, th);
const fu = (await mcp("summarize_email_thread", { follow_ups: true })).d;
ok("follow-ups: only threads where my message is last", fu.waiting_for_reply.length === 1 && fu.waiting_for_reply[0].thread_id === "th1", fu);

// opportunities from research
const rj = (await j("/api/research", { name: "Opp", topic: "tenders" }, tok)).j.created;
await j(`/api/research/${rj.id}/run`, { wait: true }, tok);
const op = (await mcp("analyze_business_opportunities", { within_days: 3650 })).d;
ok("opportunities: verified first, expired excluded", op.count >= 1 && op.opportunities[0].status === "verified" && !op.opportunities.some(o => o.deadline < today), op);
{ const kf = (await mcp("analyze_business_opportunities", { query: "road", within_days: 3650 })).d.opportunities; ok("opportunities keyword filter", kf.length >= 1 && kf.every(o => /Road/i.test(o.title)), kf); }

// daily briefing
const br = (await mcp("generate_daily_briefing")).d;
ok("briefing: overdue task listed", br.tasks.overdue.some(t => t.title === "Bill jama karna"), br.tasks);
ok("briefing: calendar + conflict", br.calendar.events?.length >= 3 && br.calendar.conflicts.length === 1);
ok("briefing: follow-ups", br.follow_ups?.length === 1);
ok("briefing: email unread", typeof br.email.unread_total === "number");
ok("briefing: OfficeFlow mine vs team separate", "office_mine" in br && "office_team" in br);
ok("briefing text has sections", /Overdue/.test(br.text) && /Takrao/.test(br.text) && /Jawab ka intezar/.test(br.text), br.text);
ok("REST /api/briefing-data", (await j("/api/briefing-data", null, tok)).j.date === today);

// weekly
const wk = (await mcp("generate_weekly_summary")).d;
ok("weekly: completed tasks counted", wk.tasks.completed.includes("Tender file submit") && wk.tasks.completed.includes("Bid bhejna"), wk.tasks);
ok("weekly: research counted", wk.research.reports >= 1);
ok("weekly text", /Mukammal kaam/.test(wk.text));
const tl = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools;
ok("5 intel tools, read-only", ["generate_daily_briefing", "generate_weekly_summary", "check_calendar_conflicts", "summarize_email_thread", "analyze_business_opportunities"].every(n => tl.find(t => t.name === n)?.annotations.readOnlyHint));
ok("chat still works", (await j("/api/chat", { text: "kaise ho" }, tok)).s === 200);
console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
