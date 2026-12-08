// P5 Second Brain v2: projects, meaning search, related notes, duplicates, research->project link, old search_notes contract, fallback.
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : JSON.stringify(i).slice(0, 400)); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const wait = ms => new Promise(r => setTimeout(r, ms));
const tok = (await j("/api/login", { password: "secret123" })).j.token;
const mcp = async (name, args) => { const r = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) })).json()).result; return { err: r.isError, d: JSON.parse(r.content[0].text) }; };
const FAILMODE = process.env.MOCK_EMBED_FAIL === "1";

ok("needs login", (await j("/api/projects")).s === 401);
const p = (await mcp("create_project", { name: "Gari khareedna", description: "nayi car" })).d.created;
ok("project created", p?.id);
ok("duplicate project name refused", (await mcp("create_project", { name: "gari khareedna" })).err);

// old-style notes (no project) still work
await mcp("save_note", { text: "Doctor ka appointment Monday ko hai" });
await mcp("save_note", { text: "Bijli ka bill 5000 rupees" });
const a = await mcp("update_project_memory", { project: p.id, text: "Honda City vehicle budget 60 lakh" });
ok("note saved into project", a.d.saved?.project === p.id, a.d);
await mcp("update_project_memory", { project: "Gari khareedna", text: "Toyota dealer Lahore Gulberg" });
ok("unknown project refused", (await mcp("update_project_memory", { project: "nahi hai", text: "x" })).err);
await wait(300);

// meaning search: "car" finds the note that says "vehicle" (no shared word)
const s1 = (await mcp("search_project_memory", { query: "car" })).d;
if (!FAILMODE) {
  ok("semantic mode used", s1.mode === "semantic+keyword", s1.mode);
  ok("'car' finds 'vehicle' note (meaning, not words)", s1.notes[0]?.text.includes("vehicle"), s1.notes.map(n => n.text));
  const s2 = (await mcp("search_project_memory", { query: "physician" })).d;
  ok("'physician' finds 'Doctor' note", s2.notes[0]?.text.includes("Doctor"), s2.notes.map(n => n.text));
  const dup = await mcp("update_project_memory", { text: "Honda City vehicle budget 60 lakh" });
  ok("duplicate warned, not saved", dup.d.duplicate && dup.d.saved === false, dup.d);
  const dup2 = await mcp("update_project_memory", { text: "Honda City vehicle budget 60 lakh", allow_duplicate: true });
  ok("duplicate saved when allowed", !!dup2.d.saved);
  const rel = (await mcp("search_project_memory", { note_id: a.d.saved.id })).d;
  ok("related notes found", rel.related?.some(n => /Honda City/.test(n.text)), rel);
} else {
  ok("embeddings failing -> word search fallback", s1.mode === "keyword", s1);
  const s3 = (await mcp("search_project_memory", { query: "bijli bill" })).d;
  ok("word search still finds 'Bijli ka bill'", s3.notes[0]?.text.includes("Bijli"), s3);
  ok("exact duplicate still warned without embeddings", (await mcp("update_project_memory", { text: "Bijli ka bill 5000 rupees" })).d.duplicate);
}

// project scope
const inP = (await mcp("search_project_memory", { query: "dealer", project: "Gari khareedna" })).d;
ok("project search only returns project notes", inP.notes.length >= 1 && inP.notes.every(n => n.project === p.id), inP);
const gp = (await mcp("get_project_memory", { project: p.id })).d;
ok("get_project_memory lists project notes", gp.notes.length >= 2 && gp.project.name === "Gari khareedna");
const all = (await mcp("get_project_memory", {})).d;
ok("project list with counts", all.projects.some(x => x.id === p.id && x.notes >= 2));

// edit / move
const bill = (await j("/api/data", null, tok)).j.notes.find(n => n.text.startsWith("Bijli"));
ok("move note into project", (await mcp("update_project_memory", { note_id: bill.id, project: p.id })).d.updated?.project === p.id);
ok("edit note text", (await mcp("update_project_memory", { note_id: bill.id, text: "Bijli ka bill 6000 rupees" })).d.updated?.text.includes("6000"));

// old contract: search_notes still returns {notes:[...]} and delete still works
const sn = (await mcp("search_notes", { query: "appointment" })).d;
ok("search_notes keeps old shape", Array.isArray(sn.notes) && sn.notes.some(n => /appointment/.test(n.text)), sn);
ok("search_notes empty query -> latest", (await mcp("search_notes", {})).d.notes.length >= 4);
ok("delete_note still works", (await mcp("delete_note", { id: bill.id })).d.deleted === true);
ok("deleted note not found again", !(await mcp("search_project_memory", { query: "bijli" })).d.notes.some(n => n.id === bill.id));

// research job linked to project -> report note lands in the project
const rj = (await j("/api/research", { name: "Car prices", topic: "car prices", project: "Gari khareedna" }, tok)).j.created;
ok("research job with project", rj?.project === p.id, rj);
await j(`/api/research/${rj.id}/run`, { wait: true }, tok);
ok("research note saved inside the project", (await mcp("get_project_memory", { project: p.id })).d.notes.some(n => n.tag === "research"));
ok("REST /api/memory/search", (await j("/api/memory/search?q=dealer", null, tok)).j.notes?.length >= 1);
const tl = (await (await fetch(`${B}/mcp/${process.env.MCP_SECRET}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }) })).json()).result.tools;
ok("4 memory tools in MCP", ["create_project", "search_project_memory", "get_project_memory", "update_project_memory"].every(n => tl.some(t => t.name === n)));
ok("chat still works", (await j("/api/chat", { text: "kaise ho" }, tok)).s === 200);

console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
