# Titan 2.0 architecture

One Node.js (Express, ES modules) server on Render free + Upstash Redis (REST). Plain PWA frontend in `public/`.

```
browser PWA (public/)  ── /api/* (session token) ──┐
ChatGPT (MCP)          ── /mcp/<secret> ───────────┤
cron-job.org           ── /health, /cron/tick/<k> ─┤
WhatsApp Cloud API     ── /webhook/whatsapp ───────┤
                                                    ▼
server.js (routes, wiring, intervals)
 ├─ core/brain.js      chat loop: Claude → ChatGPT → Gemini; yes-check; approvals; scheduler channel limits
 ├─ core/tools.js      tool list (52) + dispatcher (runToolInner)
 │   ├─ google.js (Gmail/Calendar)  officeflow.js  whatsapp.js  openai.js  gemini.js
 │   ├─ core/scheduler.js  automations (jobs, executions, locks, retries)
 │   ├─ core/notify.js     bell, Web Push, email-to-self, WhatsApp
 │   ├─ core/research.js   research jobs, verify, reports
 │   ├─ core/memory.js     projects, embeddings, meaning search
 │   └─ core/intel.js      tasks v2, briefing, weekly, conflicts, follow-ups, opportunities
 ├─ core/approvals.js  single-use approval cards for risky actions
 ├─ core/auth.js  core/security.js (rate limits, headers)  core/audit.js  core/mode.js (free mode)
 ├─ mcp.js             JSON-RPC MCP server (tools/list with hints, tools/call)
 └─ core/store.js      load()/save() over memory + file + Redis v2 (hash per record, dual-write v1)
```

- Data model and Redis keys: `DATABASE_SCHEMA.md`. Collections: notes, tasks, reminders, jobs, executions, notifications, pushSubs, rjobs, reports, rsources, projects, embs, approvals.
- Every tool call goes through one dispatcher and is audited (no content).
- Background: scheduler tick (60 s), reminder notifier (30 s), WhatsApp briefing (60 s). Render sleeping pauses them; cron-job.org pings keep it awake.
- Plan, phases and decisions: `TITAN_2_AUDIT_AND_PLAN.md`. Tools: `MCP_TOOLS.md`. Ops: `OPERATIONS.md`. Security: `SECURITY.md`. Tests: `TESTING.md`. User guide: `USER_GUIDE.md`. API: `API.md`.
