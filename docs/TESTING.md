# Titan: testing

Run everything: `npm test` (= `bash tests/run-all.sh`). Needs port 3999 free. Takes about 2–3 minutes.

`tests/mock.mjs` is loaded into the server with `node --import` and replaces **all** outside services with fakes: OpenAI (chat, search, voice, embeddings), Gemini, Google (Gmail, Calendar, profile), OfficeFlow, Upstash Redis (optionally saved to a file so restarts can be tested), push services and test web pages. No real account, key or website is touched. Results therefore prove Titan's own logic, **not** that the real services behave the same.

| File | Covers |
|---|---|
| api.test.mjs | Login, chat, notes/tasks/reminders, Gmail/Calendar/OfficeFlow tools, yes-check |
| abuse.test.mjs | Bad input, injection, path tricks, huge bodies, parallel chats, speed |
| mcp.test.mjs | ChatGPT connector protocol (official MCP client), tool list (52), secret |
| free.test.mjs | Free mode: Gemini brain/voice/search/embeddings, no OpenAI |
| store.test.mjs ×5 | Storage v2 migration, restart, rollback (STORE_V2=0), broken v2, Redis down |
| sched.test.mjs | Automations: schedule maths, run once, retries, pause/resume/cancel, cron URL, safety |
| notify.test.mjs | Bell, Web Push (encrypted), email-to-self (off by default, own address only), reminder/automation notices |
| research.test.mjs | Research: verified/unverified/manual, dedupe, SSRF blocks, daily cap, report sections |
| memory.test.mjs ×2 | Projects, meaning search, related, duplicates; again with embeddings failing |
| intel.test.mjs | Task priorities/overdue/repeat/dependencies, briefing, weekly, conflicts, follow-ups, opportunities |
| security.test.mjs | Approval cards (single use, reject), headers, no secrets in output, rate limits |
| fallback.test.mjs | OpenAI failing → Gemini; login lockout |
| ui.test.cjs | Real browser (Playwright) on desktop, iPhone, Android, 360px: layout, no JS errors |

## What only the owner can check (live)
Real Render deploy, Upstash migration, Gmail/Calendar/OfficeFlow answers, phone push (iPhone needs Add to Home Screen), microphone/voice, ChatGPT connector, government websites for research, real embedding quality, and costs.
