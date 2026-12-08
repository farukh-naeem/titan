// P4 research engine: job -> search -> items -> dedupe -> verify on page -> report -> note + notification; SSRF; daily cap; free mode; tools.
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 400)); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tok = (await j("/api/login", { password: "secret123" })).j.token;
const mcp = async (name, args) => (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result;

// pure helpers
process.env.DATA_DIR = (await import("os")).tmpdir() + "/titan-research-unit";
const R = await import("../core/research.js");
ok("date forms include 15-01-2030 / 15 jan 2030 / January 15, 2030", ["15-01-2030", "15 jan 2030", "january 15, 2030"].every(f => R.dateForms("2030-01-15").includes(f)));
ok("verify: date+title on page", JSON.stringify(R.verifyOnPage({ title: "Supply of IT Equipment", deadline: "2030-01-15" }, "Tender: supply of IT equipment. Closing 15/01/2030")) === '{"dateFound":true,"titleFound":true}');
ok("verify: wrong date not found", !R.verifyOnPage({ title: "Supply of IT Equipment", deadline: "2030-01-16" }, "supply of it equipment closing 15/01/2030").dateFound);
ok("dedupe key ignores utm + www", R.itemKey({ url: "https://www.a.test/x?utm_source=1" }) === R.itemKey({ url: "https://a.test/x" }));
for (const u of ["http://127.0.0.1/", "http://localhost:3999/", "http://169.254.169.254/", "http://[::1]/", "file:///etc/passwd", "http://10.0.0.5/", "https://user:pw@tenders.test/"])
  ok("blocked url " + u, !!(await R.fetchPage(u)).error);

// validation
ok("needs login", (await j("/api/research")).s === 401);
ok("missing topic -> 400", (await j("/api/research", { name: "x" }, tok)).s === 400);
const job = (await j("/api/research", { name: "Punjab IT tenders", topic: "IT equipment tenders in Punjab", template: "pk_tenders" }, tok)).j.created;
ok("job created", job && job.template === "pk_tenders", job);

// run (wait)
const r1 = (await j(`/api/research/${job.id}/run`, { wait: true }, tok)).j;
ok("run ok", r1.report_id && r1.counts, r1);
const rep = (await j(`/api/research/report/${r1.report_id}`, null, tok)).j;
const items = (await j("/api/research?q=", null, tok)).j.results;
const st = t => items.find(i => i.title === t)?.status;
ok("duplicate (utm) removed", items.filter(i => i.title === "Supply of IT Equipment for District Office Lahore").length === 1, items);
ok("page with date+title -> Verified", st("Supply of IT Equipment for District Office Lahore") === "verified");
ok("page without the date -> Unverified lead", st("Construction of Rural Road Multan") === "unverified");
ok("page down -> Manual check", st("Hospital Furniture Procurement") === "manual");
ok("internal URL never fetched -> manual (SSRF blocked)", st("Internal attack") === "manual");
ok("redirect to metadata IP blocked -> manual", st("Redirect attack") === "manual");
ok("expired deadline listed separately", rep.counts.expired === 1 && /## Expired/.test(rep.report));
for (const h of ["Executive Summary", "New Findings", "Verified", "Unverified Leads", "Needs Manual Check", "Sources", "Recommended Next Actions"]) ok("report has " + h, rep.report.includes("## " + h));
ok("sources listed", /ppra\.test\/list/.test(rep.report));
ok("first run: all new", rep.counts.new === rep.counts.total - 0 || rep.counts.new >= 5, rep.counts);
const notes = (await j("/api/data", null, tok)).j.notes;
ok("saved to Second Brain (note tag research)", notes.some(n => n.tag === "research" && n.text.includes(r1.report_id)));
const nl = (await j("/api/notifications", null, tok)).j.notifications;
ok("owner notified", nl.some(n => n.source === "research" && /Punjab IT tenders/.test(n.title)));

// second run: dedupe against history
const r2 = (await j(`/api/research/${job.id}/run`, { wait: true }, tok)).j;
ok("2nd run: nothing new", r2.counts && r2.counts.new === 0, r2);
ok("history search finds item", (await j("/api/research?q=rural road", null, tok)).j.results.some(i => /Rural Road/.test(i.title)));

// background run via MCP + concurrency
const bg = await mcp("execute_research", { id: job.id });
ok("MCP execute_research starts in background", /started/.test(bg.content[0].text));
const bg2 = await mcp("execute_research", { id: job.id });
ok("second run while running -> refused", bg2.isError);
await wait(1500);
const lr = await mcp("get_research_report", {});
ok("MCP get_research_report (latest)", !lr.isError && /Research report/.test(lr.content[0].text));
const sh = await mcp("search_research_history", { query: "IT equipment" });
ok("MCP search_research_history", /Supply of IT/.test(sh.content[0].text));
const list = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools;
ok("4 research tools in MCP", ["create_research_job", "execute_research", "get_research_report", "search_research_history"].every(n => list.some(t => t.name === n)));

// scheduled research job
const sj = (await j("/api/research", { name: "Daily", topic: "x tenders", schedule: { type: "daily", time: "09:00" } }, tok)).j;
ok("job with schedule -> automation created", sj.schedule?.id && sj.schedule.tool === "execute_research", sj);
ok("automations cannot create research jobs", (await j("/api/automations", { name: "x", tool: "create_research_job", schedule: { type: "daily", time: "09:00" } }, tok)).s === 400);

// daily cap (RESEARCH_DAILY_MAX=4 in run-all): runs so far 3 -> 4th ok, 5th refused
await j(`/api/research/${job.id}/run`, { wait: true }, tok);
const capped = await j(`/api/research/${job.id}/run`, { wait: true }, tok);
ok("daily cap enforced", capped.s === 400 && /hadd/.test(capped.j.error), capped.j);
ok("audit has no report text", !/Rural Road|IT Equipment/.test(JSON.stringify((await j("/api/audit?limit=300", null, tok)).j)));
ok("chat still works", (await j("/api/chat", { text: "kaise ho" }, tok)).s === 200);

console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
