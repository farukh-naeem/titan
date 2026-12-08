# TITAN AI 2.0 — Technical Audit & Implementation Plan

Status: **PROPOSAL — waiting for owner approval. No code has been changed for 2.0.**
Audited commit: `5fa8b5f` (main). Date: 2026-12-08.

Certainty labels: **[Verified]** = checked in code or by a test run in this session. **[Likely]** = strong inference. **[Unverified]** = needs a check I could not do from here.

---

## 1. What exists today (Stage 1 audit)

### 1.1 Stack and size [Verified]
| Item | Value |
|---|---|
| Language / runtime | JavaScript, Node.js ≥ 18 (ES modules) |
| Framework | Express 4 (only dependency) |
| Frontend | Plain HTML/CSS/JS PWA in `public/` (no build step) |
| Size | ~1,690 lines across 7 server files + 3 frontend files |
| Hosting | Render **free** web service (`render.yaml`), kept awake by cron-job.org pinging `/health` every 10 min |
| Repo | `farukh-naeem/titan`, 36 commits, no CI, no test files in repo |

### 1.2 Files and responsibilities [Verified]
| File | Role |
|---|---|
| `server.js` | Storage, built-in tools (notes/tasks/reminders), AI loop, auth, all HTTP routes, reminder + briefing timers |
| `openai.js` | ChatGPT brain (chat/completions + tools), web search (Responses API), ChatGPT voice (TTS) |
| `gemini.js` | Gemini brain (fallback), Google Search grounding, Gemini TTS |
| `google.js` | Gmail + Calendar over REST/OAuth2 (refresh token in env) |
| `officeflow.js` | OfficeFlow API client (Bearer login, lockout-safe) |
| `whatsapp.js` | Meta WhatsApp Cloud API (webhook + send) — **not configured** |
| `mcp.js` | MCP connector (`/mcp/<MCP_SECRET>`), JSON-RPC over HTTP |

### 1.3 Data / database [Verified]
- **No database.** All data is ONE JSON object `{notes, tasks, reminders, history, meta, sessions}` held in memory, written to `data/titan.json` and to **Upstash Redis key `titan:db`** (debounced 500 ms).
- Every request deep-copies the whole object (`load()`), and each save rewrites the whole object.
- Consequences: fine at current size; **will not scale** to research reports, embeddings, execution logs or notification history (blob grows, every write re-sends everything). [Likely] Upstash free tier has per-request size and monthly command limits; exact current limits [Unverified].

### 1.4 The 28 MCP tools [Verified via `tools/list` in a local test]
| Group | Tools | Writes? |
|---|---|---|
| Memory | `save_note`, `search_notes`, `delete_note` | save/delete |
| Tasks | `add_task`, `list_tasks`, `complete_task` | add/complete |
| Reminders | `add_reminder`, `list_reminders` | add |
| Gmail | `gmail_search`, `gmail_read`, `gmail_count`, `gmail_draft`, `gmail_send`, `gmail_trash`, `gmail_bulk_trash` | draft/send/trash |
| Calendar | `calendar_list`, `calendar_create`, `calendar_delete` | create/delete |
| WhatsApp | `whatsapp_send` | send |
| OfficeFlow | `officeflow_overview`, `officeflow_tasks`, `officeflow_my_day`, `officeflow_meetings`, `officeflow_create_task`, `officeflow_update_task`, `officeflow_create_meeting`, `officeflow_attendance` | 4 write tools |
| Research | `internet_search` | — |

(The Claude brain additionally has Anthropic's server-side `web_search`; not exposed over MCP.)
Schemas live inline in each module as JSON Schema `input_schema`. **No output schemas** are documented.

### 1.5 Auth & security [Verified]
- App: password (+ optional email) → random session token; only SHA-256 hash stored; 30-day/1-day expiry; 5 failures → 5-min IP block (uses last `X-Forwarded-For` hop).
- Risky tools need `confirmed=true` **and** (in-app/WhatsApp) the user's latest message must contain a "yes" word — server-side check.
- MCP: secret-in-URL (≥16 chars, timing-safe compare). ChatGPT asks the user before write tools (tools carry `readOnlyHint`/`destructiveHint`). **The in-app "yes" check is NOT applied on MCP** — approval relies on ChatGPT's confirmation UI.
- WhatsApp webhook rejects unsigned requests. Error handler hides stack traces. Inputs length-capped.
- Secrets only in Render env vars; none in repo (`.gitignore` covers `.env`, `data`).
- **Single user only. No roles.** No audit log. No rate limit on chat/MCP besides "one chat at a time".

### 1.6 Background work [Verified]
Two `setInterval` loops in `server.js`: WhatsApp reminder sender (30 s) and morning briefing (60 s, `BRIEFING_TIME`, Asia/Karachi). Both are inactive because WhatsApp is not configured. Reminder delivery otherwise depends on the **browser tab being open** (client polls `/api/due`).

### 1.7 Known bugs, limits and technical debt
| # | Finding | Severity | Status |
|---|---|---|---|
| 1 | No real scheduler: timers are in-memory, no job store, no retry, no history | High (blocks Modules 3/4) | open |
| 2 | Single JSON blob storage (no per-entity keys, no indexes) | High (blocks Modules 2/5/12) | open |
| 3 | Reminders only fire while a browser tab is open (no push, WhatsApp off) | High | open |
| 4 | Google refresh token expires ~7 days while the OAuth app is in **Testing** mode [Likely] | Medium | owner action: publish app |
| 5 | `turn` (progress/brain info) is a global — WhatsApp + app at the same time can show wrong status | Low | open |
| 6 | `server.js` mixes storage, routing, AI loop, timers (~330 lines) | Medium (maintainability) | open |
| 7 | No automated tests in repo (all tests so far lived in a scratch folder) | Medium | open |
| 8 | `public/icon.svg` is an empty file (0 bytes) → PWA icon missing | Low | open |
| 9 | MCP has no OAuth; secret is in the URL (can leak via logs/screenshots) | Medium | open |
| 10 | Render free: 512 MB RAM, sleeps without pings, local disk is wiped on deploy [Likely] | Medium | infra |
| 11 | `titan.zip` present in working folder (ignored by git) | Info | — |

Already fixed in this session (for the record): wake word for Urdu script, barge-in echo, login focus bug, prompt-injection "yes" check, Bcc header injection, spoofable IP lockout, unsigned WhatsApp webhook, reminder timezone, stack-trace leak, empty/parallel chats, bulk Gmail limits.

---

## 2. Gap analysis vs. the 2.0 requirement

| Module | Exists | Needs improvement | Build from scratch |
|---|---|---|---|
| M1 Orchestration | Tool-calling loop (8 steps), ChatGPT→Gemini fallback, progress API | Execution records, retries, approval objects instead of "yes" text, context beyond last 20 turns | Execution history store, approval-request workflow |
| M2 Research | `internet_search` (one-shot summary) | — | Research jobs, source capture, dedupe, history compare, report format, storage |
| M3 Scheduler | 2 ad-hoc timers | — | Persistent job store, recurrence, idempotency, retries, pause/resume/cancel, history |
| M4 Notifications | Browser polling for due reminders | — | Notification store, channels (in-app, Web Push, WhatsApp, Gmail), delivery status, retries, preferences |
| M5 Second Brain | Flat notes + keyword search | Projects, tags | Embeddings/semantic search, project memory, report linking, duplicate detection |
| M6 Tasks | Flat tasks (low/medium/high) | 5 priority levels, overdue, recurrence | Dependencies, projects, weekly report |
| M7 Gmail | Search/read/count/draft/send/trash/bulk | Summaries, categorisation | Thread summary, follow-up detection, attachment analysis |
| M8 Calendar | List/create/delete | Briefing exists (WhatsApp only) | Conflict detection, meeting prep |
| M9 OfficeFlow | 8 tools | Separate personal vs team views | Analytics/insights reports |
| M10 New tools | — | — | ~25 proposed tools (see §4) |
| M11 Security | Session auth, yes-check, secret MCP | Rate limits, audit log | RBAC (only if more users), MCP OAuth, encrypted fields |
| M12 Observability | Console logs, progress line | — | Execution/notification dashboard |

---

## 3. Target architecture (Stage 2 proposal)

**Principle: keep Node + Express + Upstash Redis. Add no new paid infrastructure.**

### 3.1 Why not Celery / PostgreSQL / pgvector
- Celery is Python; the backend is Node — would mean a second runtime. ❌
- PostgreSQL + pgvector: Render's free Postgres is time-limited [Likely: expires after ~30 days — verify on Render pricing before deciding]; a paid DB is a new monthly cost. Data volume for one user (thousands of notes/reports) fits Redis + in-process vector search comfortably. ❌ for now; revisit if data > ~50k items.
- **Chosen:** Upstash Redis (already connected, already permanent) as the store **and** the job/lock backend; a small in-process scheduler; embeddings from OpenAI stored per item; cosine search in memory.

### 3.2 Module layout (no rewrite — move code into modules, same routes and tool names)
```
server.js            -> thin: routes + wiring (existing routes unchanged)
core/store.js        -> Redis per-entity keys + migration from titan:db blob
core/orchestrator.js -> existing AI loop + execution records + approvals
core/approvals.js    -> approval requests (pending/approved/rejected/expired)
core/audit.js        -> append-only activity log (no secrets, no message bodies)
engines/scheduler.js -> persistent jobs, recurrence (RRULE-lite), idempotent runs
engines/research.js  -> research jobs, sources, dedupe, reports
engines/notify.js    -> notification center + channel adapters
memory/brain.js      -> projects, notes, embeddings, related items
integrations/*.js    -> existing google.js, officeflow.js, whatsapp.js, openai.js, gemini.js (moved, unchanged APIs)
mcp.js               -> existing 28 tools + new tools
```

### 3.3 Data model (Redis keys; old blob kept as read-only backup)
| Entity | Key pattern | Notes |
|---|---|---|
| notes / tasks / reminders | `t:note:<id>`, `t:task:<id>`, … + index sets | **IDs preserved** from current blob |
| projects | `t:project:<id>` | name, description, tags |
| project_memory | `t:mem:<id>` (+ embedding) | linked to project |
| research_jobs / reports / sources | `t:rjob:<id>`, `t:report:<id>`, `t:src:<urlhash>` | url hash = dedupe key |
| automation_schedules / executions | `t:job:<id>`, `t:run:<jobId>:<slot>` | `SET NX` on run key = idempotency |
| notifications / preferences | `t:notif:<id>`, `t:prefs` | per-channel delivery status |
| approval_requests | `t:approval:<id>` | expires after 24 h |
| activity_logs | Redis stream `t:audit` (capped, e.g. 5,000 entries) | retention policy |

Migration: one-time, **non-destructive** copy of `titan:db` into per-entity keys; blob left untouched for rollback; a feature flag `STORE_V2=1` switches reads. Rollback = unset flag.

### 3.4 Scheduler design
- Every 30 s a tick reads due jobs (sorted set `t:jobs:due` by next-run time).
- For each due slot: `SET t:run:<job>:<slot> NX EX 86400` → only one execution even after restarts/duplicate ticks.
- After run: compute next slot (daily/weekly/monthly/custom, Asia/Karachi), store execution record, retry failed runs with backoff (max 3).
- Survives restarts because jobs live in Redis. **Caveat [Likely]:** on Render free the process sleeps if pings stop; cron-job.org also calls a protected `/api/cron/tick` so missed slots are caught up on wake.
- Long research runs are executed off the chat path (async), so chat is never blocked.

### 3.5 Research engine design
1. Job = topic + source hints (e.g. PPRA, e-PAD, provincial procurement portals) + schedule.
2. Search via OpenAI Responses `web_search` (returns cited URLs) with Gemini grounding as fallback.
3. Extract structured items `{title, org, url, published, deadline}`; dedupe by URL hash + title similarity against history.
4. Mark each item **Verified** only if the deadline/date was found on the cited original page; otherwise **Unverified lead**.
5. Report sections exactly as required (Executive Summary … Recommended Next Actions), English by default, saved to Second Brain under its project, then handed to the notification service.
- [Unverified] Some government portals may block automated access or need JS; those become "manual check" leads, never fabricated.

### 3.6 Notification design
Separate service with its own status per channel: `in_app` (dashboard bell + history), `web_push` (PWA + VAPID keys; iPhone requires "Add to Home Screen" [Likely]), `whatsapp` (when configured), `email` (Gmail send to self — allowed without per-message approval because recipient is the owner; owner must approve this policy). Research success ≠ delivery success: each channel records `queued/sent/failed` + retries.

### 3.7 Security additions
Audit log of every tool call (name, status, duration, approval id — no bodies/tokens); rate limit on `/api/chat`, `/api/login`, `/mcp`; approval objects replace free-text "yes" detection (shown as Approve/Reject buttons in the app, and as ChatGPT confirmation on MCP); optional MCP OAuth later. RBAC deferred until a second user exists (single-user today — adding RBAC now is unused complexity).

---

## 4. New MCP tools (additive; none of the 28 renamed)
Research: `create_research_job`, `execute_research`, `get_research_report`, `search_research_history`
Automation: `schedule_recurring_task`, `get_automation_status`, `pause_automation`, `resume_automation`, `cancel_automation`, `get_execution_history`
Notifications: `send_notification` (in-app/push/WhatsApp/email), `get_notification_history`, `mark_notification_read`, `get_notification_preferences`, `set_notification_preferences`
Memory: `create_project`, `search_project_memory`, `get_project_memory`, `update_project_memory`
Intelligence: `generate_daily_briefing`, `generate_weekly_summary`, `analyze_business_opportunities`, `check_calendar_conflicts`, `summarize_email_thread`

Merged/dropped vs. the brief to avoid duplicates: `generate_research_report` + `save_research_report` are steps inside `execute_research`; `monitor_tender_updates` / `monitor_competitors` = `create_research_job` with a schedule; `retrieve_related_documents` folded into `search_project_memory`. Each tool will get input schema, output schema, permission class (read / write / sensitive) and error codes in `MCP_TOOLS.md`.

---

## 5. Phased plan (each phase = one approval)

| Phase | Scope | Risk | Owner action needed |
|---|---|---|---|
| **P0 Foundation** | Move code into modules (no behaviour change), add test suite to repo (the 35 API + abuse + UI tests), `MCP_TOOLS.md`, fix empty icon | Low | Approve |
| **P1 Storage v2** | Per-entity Redis keys, non-destructive migration behind `STORE_V2`, audit log | Medium (data) | Approve + I back up `titan:db` first |
| **P2 Scheduler + Executions** | Persistent jobs, idempotency, retries, history, `/api/cron/tick`, 6 automation tools, dashboard "Automations" panel | Medium | Add `/api/cron/tick` to cron-job.org |
| **P3 Notifications** | Notification center, in-app bell, Web Push, email-to-self, WhatsApp adapter, 5 tools | Medium | Approve email-to-self policy; add VAPID keys in Render |
| **P4 Research engine** | Jobs, sources, dedupe, verification, reports, PK tenders template, 4 tools | Medium (cost) | Set OpenAI monthly limit; confirm source list |
| **P5 Second Brain v2** | Projects, embeddings, semantic + related search, 4 tools | Low | — |
| **P6 Intelligence** | Tasks (5 priorities, overdue, recurring, dependencies), Gmail summaries/follow-ups, calendar conflicts/briefing, OfficeFlow personal-vs-team insights, weekly summary | Low–Medium | — |
| **P7 Security/QA/Docs** | Approval objects, rate limits, full regression + security tests, 12 docs, staging deploy | Low | Approve production deploy |

Deployment rule: work happens on branch `titan-2.0`; **Render deploys `main` automatically**, so nothing reaches production until the owner approves a merge. [Likely] A second free Render service on the branch can act as staging.

---

## 6. Risks & dependencies
- **Cost:** research + embeddings + ChatGPT voice use OpenAI credit. Estimate before P4 [Unverified numbers]; keep the $5 hard limit.
- **Render free tier:** sleep/RAM limits; a paid instance (~$7/month [Unverified]) would make scheduling more reliable.
- **Google Testing mode:** token expiry breaks scheduled Gmail/Calendar jobs every ~7 days until the OAuth app is published.
- **Government sites:** availability/anti-bot behaviour unknown; must never present unverified leads as facts.
- **Upstash free limits:** command count may rise with scheduler ticks; measure in P2 [Unverified].
- **Cannot be tested from this container:** real Render, Gmail, OfficeFlow, ChatGPT, mic/push on phones. Those checks need the owner's screenshots; tests here use mocks and say so.

## 7. Decisions needed from the owner
1. Approve the architecture (Node + Upstash Redis, no Postgres/Celery)?
2. Start with **P0** (safe refactor + tests, zero behaviour change)?
3. Work on branch `titan-2.0` with merge only after your approval?
4. Email-to-self notifications allowed without per-message approval?
5. Budget: keep OpenAI at $5/month hard limit, or raise for research?
