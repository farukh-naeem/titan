# Changelog

## 2.0-P1 (branch `titan-2.0`, not yet on production)
- **Storage v2**: each note/task/reminder is its own Redis hash field; a save sends only changed records. One-time non-destructive migration from `titan:db` (+ backup copy). Dual-write keeps `titan:db` current, so `STORE_V2=0` is an instant rollback. Automatic fallback to v1 if v2 cannot be read. See `docs/DATABASE_SCHEMA.md`.
- **Audit log** (`core/audit.js`): every tool call (app, WhatsApp, MCP), blocked action and login is recorded with source, status and duration — never arguments, message text or secrets. `GET /api/audit?limit=50` (login required).
- `GET /api/system`: storage mode, last write, last error, free mode, uptime.
- Tests: `tests/store.test.mjs` (migration, restart survival, rollback, v2-broken fallback, Redis down) with a fake Upstash that persists across restarts.

## 2.0-P0 (branch `titan-2.0`, not yet on production)
No change to how Titan works for the user except the new Free mode switch.
- Code split into modules: `core/store.js` (storage), `core/tools.js` (built-in tools + tool list), `core/brain.js` (AI loop, approval guard, progress), `core/auth.js` (login/sessions), `core/mode.js` (free mode). All routes, tool names, schemas and data format unchanged.
- **Free mode** (Settings checkbox, or env `FREE_MODE=1`): brain, internet search and voice use only free Gemini/browser; no OpenAI spend. Stored in `meta.freeMode`. New route `POST /api/settings`.
- Automated tests in repo: `npm test` runs API (35), abuse/speed (42), MCP (7), free mode (7), fallback (4) and browser UI tests (desktop, iPhone, Android, 360px) against fake services — no real account is touched.
- `docs/MCP_TOOLS.md`: all 28 tools with permission class and inputs. `docs/TITAN_2_AUDIT_AND_PLAN.md`: audit + plan.
- Fixed: empty `public/icon.svg` (PWA icon).

## 1.x (main, live)
Voice assistant with ChatGPT/Gemini brain, Gmail, Calendar, OfficeFlow, WhatsApp (not configured), MCP connector, security fixes from the 3 test rounds.

## 2.0-P2 Scheduler
- core/scheduler.js: persistent jobs (db.jobs) + run history (db.executions, last 300), once/every/daily/weekly in PKT.
- Idempotent runs (Redis SET NX lock per job slot, memory fallback), retries with 2/4/8 min backoff, pause/resume/cancel.
- Jobs never run risky actions; prompt jobs run with channel "scheduler" which blocks risky + automation_* tools and does not write chat history.
- Runs every 60 s inside the server, plus external `/cron/tick/<CRON_SECRET or MCP_SECRET>` for cron-job.org.
- API: GET/POST /api/automations, POST /api/automations/:id/(pause|resume|cancel). Settings panel shows automations.
- 6 MCP/AI tools. Tests: tests/sched.test.mjs (38 checks).

## 2.0-P3 Notifications
- core/notify.js: in-app center (bell), Web Push (VAPID, auto keys), email to own Gmail only (OFF by default), WhatsApp; reminders + automation results/failures notify; 5 tools; tests/notify.test.mjs.

## 2.0-P4 Research engine
- core/research.js: research jobs, web search with cited sources (OpenAI; Gemini in free mode), structured items, dedupe (URL hash + title similarity, per-job history),
  page verification (Verified / Unverified lead / Manual check), expired split, report with fixed sections, saved to reports + Second Brain note, notification.
- PK tenders template (portal names are search hints only). SSRF-safe page fetch. One run at a time, daily cap. 4 tools; Settings "Research reports" list. tests/research.test.mjs.

## 2.0-P5 Second Brain v2
- core/memory.js: projects, embeddings per note (db.embs, model-tagged, re-made when text changes), hybrid meaning+word search, related notes, duplicate warning,
  research jobs can belong to a project. search_notes unchanged in shape. 4 tools. tests/memory.test.mjs (with and without embeddings) + free-mode Gemini check.

## 2.0-P6 Intelligence
- core/intel.js: 5 priorities (old values still valid), overdue/due-today, repeating tasks (also from the UI checkbox), dependencies, task projects.
- Daily briefing, weekly summary, calendar conflicts, email thread + follow-up detection, business opportunities from research. No extra AI cost (facts only).
- /api/briefing-data. google.js: gmailThread, gmailFollowups, gmail_read returns threadId. tests/intel.test.mjs.

## 2.0-P7 Security / QA / Docs
- Approval cards (core/approvals.js): risky actions asked in the app without a "haan" show exact details with Approve/Reject; single use, 10 min expiry, frozen args, audited.
- Rate limits per IP (chat 20/min, api 300, login 20, mcp 120, cron 12) and security headers (core/security.js); X-Powered-By off.
- Fixed during testing: approval endpoint crashed the server (status text used as HTTP code); card now shows To/Subject exactly as sent (newlines removed).
- tests/security.test.mjs; docs: ARCHITECTURE, API, OPERATIONS (env vars, rollback, staging), SECURITY, TESTING, USER_GUIDE.
