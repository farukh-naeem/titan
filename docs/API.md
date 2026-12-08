# Titan HTTP API

All `/api/*` need header `x-titan-token: <session token>` (from `POST /api/login`), except `/api/login` and `/api/me`. JSON in, JSON out. Errors: `{error}` with 400/401/404/409/410/429/500.

| Method | Path | Purpose |
|---|---|---|
| POST | /api/login `{email,password,remember}` → `{token,days}` · /api/logout · GET /api/me | Session |
| POST | /api/chat `{text}` → `{reply,seconds,brain,tools,fail,approvals}` | Talk to Titan (one at a time: 429 if busy) |
| GET | /api/progress | Live step while chatting |
| GET | /api/data · /api/dashboard · /api/status · /api/system · /api/audit?limit= | Read data / status |
| GET | /api/due | Due reminders (marks them shown) |
| POST | /api/tasks `{title}` · /api/tasks/:id/toggle · /api/notes `{text}` · /api/reset-chat | Quick edits |
| POST | /api/tts `{text,voice}` | Speech audio |
| POST | /api/settings `{freeMode}` · GET /api/mcp-url | Settings |
| GET/POST | /api/automations · POST /api/automations/:id/(pause\|resume\|cancel) · /api/automations-tick | Automations |
| GET | /api/notifications?unread=1 · POST /api/notifications/read `{all\|ids}` | Bell |
| GET/POST | /api/notify-settings · POST /api/notify-test | Channels |
| GET | /api/push/key · POST /api/push/subscribe · /api/push/unsubscribe | Web Push |
| GET/POST | /api/research · GET /api/research/report/:id · POST /api/research/:id/run `{wait}` | Research |
| GET/POST | /api/projects · GET /api/memory/search?q=&project=&related= | Second Brain |
| GET | /api/briefing-data[?week=1] | Briefing / weekly data |
| GET | /api/approvals · POST /api/approvals/:id/(approve\|reject) | Approval cards |
| POST | /api/briefing | Send WhatsApp briefing now |
| GET | /auth/google · /auth/google/callback | Google connect |
| ALL | /cron/tick/:key | Run due automations (external cron) |
| GET/POST | /webhook/whatsapp | WhatsApp (signed) |
| POST | /mcp/:secret | ChatGPT connector (JSON-RPC MCP) |
| GET | /health | `ok` |
