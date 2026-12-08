// MCP connector protocol test (plain JSON-RPC over HTTP, like ChatGPT)
const B = "http://localhost:3999/mcp/" + process.env.MCP_SECRET; let fail = 0;
const call = async b => (await fetch(B, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) }));
const ok = (n, c) => { console.log(c ? "PASS" : "FAIL", n); if (!c) fail++; };
ok("initialize", (await (await call({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })).json()).result?.serverInfo?.name === "titan");
ok("notification -> 202", (await call({ jsonrpc: "2.0", method: "notifications/initialized" })).status === 202);
const tl = (await (await call({ jsonrpc: "2.0", id: 2, method: "tools/list" })).json()).result.tools;
ok(`52 tools listed (${tl.length})`, tl.length === 52);
ok("every tool has inputSchema + annotations", tl.every(t => t.inputSchema && t.annotations));
const r = await (await call({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "list_tasks", arguments: {} } })).json();
ok("tools/call works", Array.isArray(r.result?.content));
ok("unknown tool -> error", !!(await (await call({ jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "x" } })).json()).error);
ok("wrong secret -> 404", (await fetch("http://localhost:3999/mcp/wrongwrongwrong1234", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status === 404);
console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
