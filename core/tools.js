// Built-in tools (notes, tasks, reminders) + the full tool list given to the AI and to MCP.
import { googleTools, runGoogleTool } from "../google.js";
import { waTools, runWaTool } from "../whatsapp.js";
import { officeflowTools, runOfficeflowTool } from "../officeflow.js";
import { openaiReady, openaiSearch } from "../openai.js";
import { geminiSearch } from "../gemini.js";
import { load, save, id, now } from "./store.js";
import { freeMode } from "./mode.js";
import { automationTools, runAutomationTool } from "./scheduler.js";
import { notifyTools, runNotifyTool } from "./notify.js";
import { researchTools, runResearchTool } from "./research.js";
import { memoryTools, runMemoryTool, searchMemory, indexNotes } from "./memory.js";
import { intelTools, runIntelTool, addTask, listTasks, completeTask, PRIORITIES } from "./intel.js";

// ---------- tools Titan can use ----------
const tools = [
  { name: "save_note", description: "Save a note / fact / idea to the user's second brain memory.",
    input_schema: { type: "object", properties: { text: { type: "string" }, tag: { type: "string" } }, required: ["text"] } },
  { name: "search_notes", description: "Search saved notes. Empty query returns latest notes.",
    input_schema: { type: "object", properties: { query: { type: "string" } } } },
  { name: "delete_note", description: "Delete a note by id.",
    input_schema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "add_task", description: "Add a to-do task. Optional: due (YYYY-MM-DD or ISO datetime), priority (critical/high/medium/low/someday), repeat (daily/weekly/monthly/weekdays), depends_on (task ids that must be done first), project (Second Brain project).",
    input_schema: { type: "object", properties: { title: { type: "string" }, due: { type: "string", description: "YYYY-MM-DD or ISO datetime (Pakistan time)" }, priority: { type: "string", enum: PRIORITIES },
      repeat: { type: "string", enum: ["daily", "weekly", "monthly", "weekdays"] }, depends_on: { type: "array", items: { type: "string" } }, project: { type: "string" } }, required: ["title"] } },
  { name: "list_tasks", description: "List tasks, sorted: overdue first, then priority, then due date. Each task shows overdue / due_today / blocked_by.",
    input_schema: { type: "object", properties: { include_done: { type: "boolean" }, overdue_only: { type: "boolean" }, priority: { type: "string", enum: PRIORITIES }, project: { type: "string" } } } },
  { name: "complete_task", description: "Mark a task done by id. Repeating tasks get their next copy automatically. Refused if tasks it depends on are still open (force=true to override, only if the user says so).",
    input_schema: { type: "object", properties: { id: { type: "string" }, force: { type: "boolean" } }, required: ["id"] } },
  { name: "add_reminder", description: "Set a reminder. 'at' must be an ISO 8601 datetime with timezone offset.",
    input_schema: { type: "object", properties: { text: { type: "string" }, at: { type: "string" } }, required: ["text", "at"] } },
  { name: "list_reminders", description: "List upcoming reminders.",
    input_schema: { type: "object", properties: {} } },
  { type: "web_search_20250305", name: "web_search", max_uses: 3 },
  ...googleTools,
  ...waTools,
  ...officeflowTools,
  ...automationTools,
  ...notifyTools,
  ...researchTools,
  ...memoryTools,
  ...intelTools
];

// For ChatGPT/Gemini brains (Claude has its own web_search)
const internetTool = { name: "internet_search", description: "Search the live internet for any general knowledge, news, religion (hadith/Quran), prices, weather, facts. Returns a summary with sources.",
  input_schema: { type: "object", properties: { query: { type: "string" } }, required: ["query"] } };

async function runToolInner(name, input) {
  if (name.startsWith("officeflow_")) { try { return await runOfficeflowTool(name, input); } catch (e) { return { error: e.message }; } }
  if (name === "whatsapp_send") { try { return await runWaTool(name, input); } catch (e) { return { error: e.message }; } }
  if (name.startsWith("gmail_") || name.startsWith("calendar_")) {
    try { return await runGoogleTool(name, input); } catch (e) { return { error: e.message }; }
  }
  if (/^(generate_daily_briefing|generate_weekly_summary|check_calendar_conflicts|summarize_email_thread|analyze_business_opportunities)$/.test(name)) { try { return await runIntelTool(name, input); } catch (e) { return { error: e.message }; } }
  if (/^(create_project|search_project_memory|get_project_memory|update_project_memory)$/.test(name)) { try { return await runMemoryTool(name, input); } catch (e) { return { error: e.message }; } }
  // P5: search_notes now also understands meaning (same output shape as before; falls back to word search)
  if (name === "search_notes" && String(input.query || "").trim()) { try { const r = await searchMemory(input.query, { limit: 30 }); if (!r.error && r.notes.length) return { notes: r.notes }; } catch {} }
  if (/^(create_research_job|execute_research|get_research_report|search_research_history)$/.test(name)) { try { return await runResearchTool(name, input); } catch (e) { return { error: e.message }; } }
  if (/^notif(y|ications)_/.test(name)) { try { return await runNotifyTool(name, input); } catch (e) { return { error: e.message }; } }
  if (name.startsWith("automation_")) { try { return runAutomationTool(name, input); } catch (e) { return { error: e.message }; } }
  const db = load();
  let out;
  if (name === "internet_search") {
    try { return { result: openaiReady() && !freeMode() ? await openaiSearch(input.query) : await geminiSearch(input.query) }; }
    catch (e) { return { error: e.message }; }
  }
  switch (name) {
    case "save_note": { const n = { id: id(), text: input.text, tag: input.tag || "", created: now() }; db.notes.push(n); out = { saved: n }; setTimeout(() => indexNotes().catch(() => {}), 50); break; }
    case "search_notes": {
      const q = (input.query || "").toLowerCase();
      const words = q.split(/\s+/).filter(Boolean);
      const hits = db.notes.filter(n => !words.length || words.some(w => (n.text + " " + n.tag).toLowerCase().includes(w)));
      out = { notes: hits.slice(-30) }; break; }
    case "delete_note": { const b = db.notes.length; db.notes = db.notes.filter(n => n.id !== input.id); out = { deleted: b !== db.notes.length }; break; }
    case "add_task": out = addTask(db, input); break;
    case "list_tasks": out = listTasks(db, input); break;
    case "complete_task": out = completeTask(db, input); break;
    case "add_reminder": {
      let at = String(input.at || "").trim();
      if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(at)) at += "+05:00";   // no timezone given -> Pakistan time
      const ms = Date.parse(at);
      if (isNaN(ms)) { out = { error: "Waqt samajh nahi aaya. ISO format do, maslan 2026-12-08T10:00:00+05:00" }; break; }
      if (ms < Date.now() - 60000) { out = { error: "Ye waqt guzar chuka hai. User se sahi waqt poocho." }; break; }
      const r = { id: id(), text: String(input.text || "").slice(0, 300), at: new Date(ms).toISOString(), fired: false }; db.reminders.push(r); out = { added: r }; break; }
    case "list_reminders": out = { reminders: db.reminders.filter(r => !r.fired) }; break;
    default: out = { error: "unknown tool" };
  }
  save(db);
  return out;
}

export { tools, internetTool, runToolInner };
