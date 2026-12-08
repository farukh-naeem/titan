# Titan: security model

Single owner. Everything below is tested in `tests/` against fake services (see TESTING.md); live behaviour on Render is not tested from the build machine.

## Access
- App/API: email + password → random session token (only its SHA-256 is stored), 1 or 30 days. 5 wrong passwords → 5 min lock per client IP (Render's real IP = last X-Forwarded-For hop).
- ChatGPT connector: `/mcp/<MCP_SECRET>`; wrong secret = 404; timing-safe compare. The URL is a password: keep it private, change MCP_SECRET to revoke.
- Cron: `/cron/tick/<CRON_SECRET or MCP_SECRET>`; it can only run already-saved automations.
- WhatsApp webhook: refused unless WA_APP_SECRET is set and the signature matches.

## Risky actions (send email, trash email, delete event, WhatsApp send, OfficeFlow changes, notification settings)
- In the app: run only if the owner's own latest message says yes ("haan", "ok", ...) **or** the owner presses **Approve** on a card showing the exact details. Cards are single-use, expire in 10 minutes, and the details cannot change after they are shown.
- WhatsApp: only with the owner's "haan" in the latest message.
- ChatGPT connector: ChatGPT asks the owner itself (tools carry destructive/read-only hints).
- Automations and research can never run risky actions or create new automations.
- Email deletion is always Trash (recoverable 30 days), never permanent.
- Email-to-self notifications go only to the owner's own Gmail address and are OFF until the owner switches them on.
- Text found in emails/web pages cannot approve anything: approval comes only from the owner's message or button.

## Limits (per client IP, per minute)
chat 20 · all /api 300 · login 20 (+ lockout) · /mcp 120 · /cron 12. One chat at a time; one research at a time; research per day capped.

## Web safety
- Headers: nosniff, X-Frame-Options DENY + CSP frame-ancestors 'none', no-referrer, HSTS on https, no X-Powered-By.
- All user/AI text is HTML-escaped in the app.
- Errors return a short message, never a stack trace.
- Research page fetches: only public http(s) addresses; private/internal/metadata IPs, localhost and redirects to them are refused; size and time limits.
- Email headers: newlines removed from To/Subject (no hidden Bcc).

## Data
- Secrets live only in Render environment variables. They are never returned by any API and never written to logs.
- Audit log keeps type, tool name, source, ok, duration, short error — never message text, email content or arguments.
- Push keys (if auto-made) and session hashes are stored in the owner's Upstash database.

## Known gaps
- Rate limits are in memory (reset on restart). Fine for one server.
- MCP uses a secret URL, not OAuth. ChatGPT "No authentication" mode was what the owner's plan offered.
- Google OAuth app in Testing mode: the token may expire about every 7 days (reconnect from Settings) until the app is published.
