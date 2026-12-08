// MCP connector: lets ChatGPT (or any MCP client) use Titan's tools.
// URL: <BASE_URL>/mcp/<MCP_SECRET>  — the secret in the path is the password; keep it private.
import crypto from "crypto";

const SECRET = process.env.MCP_SECRET || "";
const READ_ONLY = /^(search_notes|list_tasks|list_reminders|gmail_search|gmail_read|gmail_count|calendar_list|internet_search|automation_list|automation_history|notifications_list|notify_settings_get|get_research_report|search_research_history|search_project_memory|get_project_memory|generate_daily_briefing|generate_weekly_summary|check_calendar_conflicts|summarize_email_thread|analyze_business_opportunities|officeflow_(overview|tasks|my_day|meetings))$/;
const DESTRUCTIVE = /^(gmail_trash|gmail_bulk_trash|calendar_delete|delete_note|automation_cancel)$/;

export function mountMcp(app, getTools, runTool) {
  const ok = p => SECRET.length >= 16 && p.length === SECRET.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(SECRET));
  app.get("/mcp/:secret", (req, res) => res.status(ok(req.params.secret) ? 405 : 404).end());
  app.delete("/mcp/:secret", (req, res) => res.status(ok(req.params.secret) ? 200 : 404).end());
  app.post("/mcp/:secret", async (req, res) => {
    if (!ok(req.params.secret)) return res.status(404).json({ error: "not found" });
    const handle = async m => {
      if (!m || m.jsonrpc !== "2.0" || typeof m.method !== "string") return { jsonrpc: "2.0", id: m?.id ?? null, error: { code: -32600, message: "Invalid request" } };
      if (m.id === undefined) return null;                       // notification (e.g. notifications/initialized)
      const reply = result => ({ jsonrpc: "2.0", id: m.id, result });
      switch (m.method) {
        case "initialize":
          return reply({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "titan", version: "1.0.0" },
            instructions: "Titan is the user's personal assistant: notes, tasks, reminders, Gmail, Google Calendar, OfficeFlow. Before sending/deleting anything, show the user the details and get a clear yes, then call with confirmed=true. Times are Pakistan (UTC+5)." });
        case "ping": return reply({});
        case "tools/list":
          return reply({ tools: getTools().map(t => ({ name: t.name, description: t.description, inputSchema: t.input_schema,
            annotations: { readOnlyHint: READ_ONLY.test(t.name), destructiveHint: DESTRUCTIVE.test(t.name), openWorldHint: /^(gmail_send|whatsapp_send|internet_search)$/.test(t.name) } })) });
        case "tools/call": {
          const name = m.params?.name, args = m.params?.arguments || {};
          if (!getTools().some(t => t.name === name)) return { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "Unknown tool: " + name } };
          let out; try { out = await runTool(name, args); } catch (e) { out = { error: e.message }; }
          return reply({ content: [{ type: "text", text: JSON.stringify(out) }], isError: !!out?.error });
        }
        default: return { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "Method not found: " + m.method } };
      }
    };
    const body = req.body;
    if (Array.isArray(body)) { const out = (await Promise.all(body.map(handle))).filter(Boolean); return out.length ? res.json(out) : res.status(202).end(); }
    const out = await handle(body);
    return out ? res.json(out) : res.status(202).end();
  });
}
export const mcpReady = () => SECRET.length >= 16;
