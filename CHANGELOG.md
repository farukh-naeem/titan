# Changelog

## 2.0-P0 (branch `titan-2.0`, not yet on production)
No change to how Titan works for the user except the new Free mode switch.
- Code split into modules: `core/store.js` (storage), `core/tools.js` (built-in tools + tool list), `core/brain.js` (AI loop, approval guard, progress), `core/auth.js` (login/sessions), `core/mode.js` (free mode). All routes, tool names, schemas and data format unchanged.
- **Free mode** (Settings checkbox, or env `FREE_MODE=1`): brain, internet search and voice use only free Gemini/browser; no OpenAI spend. Stored in `meta.freeMode`. New route `POST /api/settings`.
- Automated tests in repo: `npm test` runs API (35), abuse/speed (42), MCP (7), free mode (7), fallback (4) and browser UI tests (desktop, iPhone, Android, 360px) against fake services — no real account is touched.
- `docs/MCP_TOOLS.md`: all 28 tools with permission class and inputs. `docs/TITAN_2_AUDIT_AND_PLAN.md`: audit + plan.
- Fixed: empty `public/icon.svg` (PWA icon).

## 1.x (main, live)
Voice assistant with ChatGPT/Gemini brain, Gmail, Calendar, OfficeFlow, WhatsApp (not configured), MCP connector, security fixes from the 3 test rounds.
