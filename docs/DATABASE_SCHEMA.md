# Titan data storage (v2)

Store: Upstash Redis (REST API) + local file `data/titan.json` (cache only; wiped on Render deploys).

## Keys
| Key | Type | Contents |
|---|---|---|
| `titan:v2:c:notes` | hash | field = note id, value = note JSON `{id,text,tag,created}` |
| `titan:v2:c:tasks` | hash | field = task id, value = `{id,title,due,priority,done,created}` (IDs preserved from v1) |
| `titan:v2:c:reminders` | hash | field = reminder id, value = `{id,text,at,fired}` |
| `titan:v2:c:<name>` | hash | any future list whose items have a string `id` (projects, jobs, reports, notifications...) |
| `titan:v2:k:history` / `meta` / `sessions` | string | JSON (chat history last 20, settings, session hashes) |
| `titan:v2:index` | string | `{c:[collections], k:[keys]}` — what to load at start |
| `titan:v2:migrated` | string | time of the one-time v1 → v2 copy |
| `titan:v2:audit` | list | activity log, newest first, max 5000 (`{id,t,type,name,source,ok,ms,error}`; no message text/secrets) |
| `titan:db` | string | **v1 single JSON (kept, still updated while dual-write is ON)** |
| `titan:db:backup:<time>` | string | copy of `titan:db` taken at migration time |

## Switches (Render → Environment)
| Variable | Default | Effect |
|---|---|---|
| `STORE_V2` | on | `0` = go back to v1 (single key) — instant rollback, no data loss while dual-write was on |
| `STORE_V2_DUAL` | on | `0` = stop updating `titan:db` (do this only after v2 has run fine for a while) |

## Safety
- Migration never deletes or edits `titan:db`; it makes a backup copy first.
- If v2 cannot be read at start, Titan falls back to `titan:db` automatically (`/api/system` shows `redis-v1 (v2 fallback)`).
- If Redis is unreachable, Titan keeps working from memory/local file and retries writes on the next save.
- Retention: audit log capped at 5000 entries; chat history 20 turns.
