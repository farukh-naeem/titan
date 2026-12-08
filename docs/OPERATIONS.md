# Titan: operations (deploy, settings, rollback, staging)

## Deploy
- Render (free plan) deploys the `main` branch automatically. Work happens on `titan-2.0`; it reaches users only when merged into `main`.
- After a deploy: open Titan, press Ctrl+Shift+R (desktop) or reload (phone) so the browser takes the new app files.
- `/health` returns `ok`. cron-job.org pings it so the free server does not sleep.
- Optional: also point cron-job.org at `/cron/tick/<CRON_SECRET or MCP_SECRET>` every 5–10 min, so automations still run when the server would otherwise have been asleep. Paste the secret in cron-job.org yourself; never in chat.

## Environment variables (Render → Environment)
| Name | Needed | What |
|---|---|---|
| APP_PASSWORD, APP_EMAIL | yes | Login |
| UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN | yes | Permanent storage (without them data lives in a file that Render may wipe) |
| OPENAI_API_KEY | optional | ChatGPT brain, ChatGPT voice, web search, embeddings |
| GEMINI_API_KEY | optional | Free brain/voice/search/embeddings and fallback |
| ANTHROPIC_API_KEY | optional | Claude brain (used first if set) |
| GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GOOGLE_REFRESH_TOKEN, BASE_URL | for Gmail/Calendar | Google connection |
| OFFICEFLOW_URL, OFFICEFLOW_EMAIL, OFFICEFLOW_PASSWORD | for OfficeFlow | |
| WA_TOKEN, WA_PHONE_NUMBER_ID, WA_OWNER_NUMBER, WA_VERIFY_TOKEN, WA_APP_SECRET | for WhatsApp | Webhooks are refused without WA_APP_SECRET |
| MCP_SECRET (≥16 chars) | for ChatGPT connector | Also the default cron key |
| CRON_SECRET | optional | Separate key for `/cron/tick/...` |
| FREE_MODE=1 | optional | Gemini only, no OpenAI spend (also a checkbox in Settings) |
| STORE_V2=0 | rollback | Use the old single-key storage |
| STORE_V2_DUAL=0 | later | Stop also writing the old key (saves Redis writes; only after v2 is trusted) |
| RESEARCH_DAILY_MAX | optional | Research runs per day (default 10) |
| EMBEDDINGS=off | optional | Turn off meaning search (word search only) |
| VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY, VAPID_SUBJECT | optional | Push keys; made automatically if not set |
| OPENAI_MODEL, OPENAI_SEARCH_MODEL, OPENAI_TTS_MODEL, OPENAI_EMBED_MODEL, GEMINI_MODEL, GEMINI_TTS_MODEL, GEMINI_EMBED_MODEL, CLAUDE_MODEL | optional | Model overrides |
| BRIEFING_TIME (HH:MM or off), TIMEZONE | optional | WhatsApp morning briefing |
| SCHEDULER_TICK_MS, REMINDER_TICK_MS, MOCK_DNS | tests only | Do not set in production (MOCK_DNS weakens the research link safety check) |

## Rollback
1. **Code**: in Render → the service → Deploys, pick the previous deploy → "Rollback". Or revert the merge on `main`.
2. **Storage**: set `STORE_V2=0` and restart. The old key `titan:db` is kept up to date (dual-write), so nothing is lost. A backup `titan:db:backup:<time>` was made at the first v2 start.
3. New data types (jobs, notifications, research, projects, approvals) are extra fields; older code ignores them.

## Staging (optional, free)
A second free Render web service on branch `titan-2.0` can be used to try changes before `main`:
- Create it in Render from the same repo, branch `titan-2.0`.
- **Do NOT give it the production Upstash keys** (it would read and write the real data). Leave Upstash empty (file storage) or use a second free Upstash database.
- Give it its own APP_PASSWORD and MCP_SECRET. Google/OfficeFlow keys only if you accept that staging can act on the real accounts.

## Logs and checks
- `/api/system` (login needed): storage mode, last flush, errors, free mode.
- `/api/audit?limit=100`: what tools/logins/automations/approvals happened (never message text or arguments).
- Render → Logs for server errors.
