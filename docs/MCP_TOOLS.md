# Titan MCP Tools

Generated from the code. **28 tools.** Endpoint: `POST /mcp/<MCP_SECRET>` (JSON-RPC 2.0: `initialize`, `tools/list`, `tools/call`, `ping`).

Permission: **read** = no changes. **write** = creates/changes data. **sensitive** = needs explicit approval (`confirmed=true`; in the app the user's latest message must also contain a yes; over MCP, ChatGPT asks the user).

Output: one text item containing JSON. On failure the JSON has `error` and MCP sets `isError: true`. Typical errors: service not connected, `Pehle user se confirm karo.` (approval missing), upstream API message.

| Tool | Permission | Description | Inputs (* = required) |
|---|---|---|---|
| `save_note` | write | Save a note / fact / idea to the user's second brain memory. | `text*`: string, `tag`: string |
| `search_notes` | read | Search saved notes. Empty query returns latest notes. | `query`: string |
| `delete_note` | write (destructive, permanent) | Delete a note by id. | `id*`: string |
| `add_task` | write | Add a to-do task. | `title*`: string, `due`: string, `priority`: low/medium/high |
| `list_tasks` | read | List tasks. | `include_done`: boolean |
| `complete_task` | write | Mark a task done by id. | `id*`: string |
| `add_reminder` | write | Set a reminder. 'at' must be an ISO 8601 datetime with timezone offset. | `text*`: string, `at*`: string |
| `list_reminders` | read | List upcoming reminders. | — |
| `gmail_search` | read | Search the user's Gmail. Uses Gmail search syntax (e.g. 'is:unread', 'from:ali newer_than:2d'). Returns id, from, subject, date, snippet. | `query`: string, `max`: integer |
| `gmail_read` | read | Read the full text of one email by id. | `id*`: string |
| `gmail_draft` | write | Create an email draft (not sent). | `to*`: string, `subject*`: string, `body*`: string |
| `gmail_send` | sensitive | Send an email. ONLY call after reading the exact to/subject/body back to the user and getting a clear yes in their latest message. Set confirmed=true only then. | `to*`: string, `subject*`: string, `body*`: string, `confirmed*`: boolean |
| `gmail_trash` | sensitive (destructive, Gmail Trash: recoverable 30 days) | Move emails to Trash (recoverable for 30 days). First search, tell the user how many and which emails, get a clear yes, then call with confirmed=true. | `ids*`: array, `confirmed*`: boolean |
| `gmail_count` | read | Count emails matching a Gmail query, e.g. 'category:promotions', 'category:updates', 'category:social', 'older_than:30d'. Use before bulk delete to tell the user the number. | `query*`: string |
| `gmail_bulk_trash` | sensitive (destructive, Gmail Trash: recoverable 30 days) | Move ALL emails matching a Gmail query to Trash (e.g. 'category:promotions', or 'category:promotions OR category:updates OR category:social'). First gmail_count, tell the user the number and the query, get a clear yes, then call with confirmed=true. Recoverable from Trash for 30 days. | `query*`: string, `confirmed*`: boolean |
| `calendar_list` | read | List Google Calendar events between two ISO datetimes (defaults: now to +7 days). | `from`: string, `to`: string, `query`: string |
| `calendar_create` | write | Create a calendar event. start/end are ISO datetimes with offset (e.g. 2026-12-08T10:00:00+05:00). | `title*`: string, `start*`: string, `end*`: string, `description`: string, `location`: string, `attendees`: array |
| `calendar_delete` | sensitive (destructive, permanent) | Delete a calendar event by id. Only after the user clearly confirms. | `id*`: string, `confirmed*`: boolean |
| `whatsapp_send` | sensitive | Send a WhatsApp text message from Titan's number. Number with country code (e.g. 923001234567). WhatsApp only delivers free-form messages to people who messaged Titan's number in the last 24 hours. ONLY call after reading the exact number and message back to the user and getting a clear yes; then set confirmed=true. | `to*`: string, `text*`: string, `confirmed*`: boolean |
| `officeflow_overview` | read | OfficeFlow (user's office software) summary: today's attendance stats (present/absent/late/on leave), my attendance today, my pending tasks, pending approvals (expenses/leaves), leave balances. | — |
| `officeflow_tasks` | read | List OfficeFlow team tasks. Filter by person name, status (To Do, In Progress, Completed...), or text. Default: not completed. | `person`: string, `status`: string, `query`: string, `include_completed`: boolean |
| `officeflow_create_task` | sensitive | Create a task in OfficeFlow. Ask the user to confirm title, person and deadline first, then set confirmed=true. deadline = YYYY-MM-DD. priority: Low, Medium, High, Urgent. | `title*`: string, `description`: string, `person`: string, `deadline`: string, `priority`: string, `confirmed*`: boolean |
| `officeflow_update_task` | sensitive | Change an OfficeFlow task's status (e.g. To Do, In Progress, Completed) by task id (get ids from officeflow_tasks). Confirm with the user first. | `id*`: string, `status*`: string, `confirmed*`: boolean |
| `officeflow_my_day` | read | OfficeFlow 'My Day': my plan items for today, my overdue/due tasks and upcoming items. | — |
| `officeflow_meetings` | read | List OfficeFlow meetings from today onwards (or a given date YYYY-MM-DD). | `from`: string |
| `officeflow_create_meeting` | sensitive | Schedule an OfficeFlow meeting. date YYYY-MM-DD, startTime HH:MM (24h). Confirm details with the user first, then confirmed=true. | `title*`: string, `date*`: string, `startTime`: string, `durationMinutes`: integer, `people`: array, `agenda`: string, `confirmed*`: boolean |
| `officeflow_attendance` | sensitive | Check me in or out in OfficeFlow attendance. action: check-in or check-out. Confirm first. | `action*`: check-in/check-out, `confirmed*`: boolean |
| `internet_search` | read | Search the live internet for any general knowledge, news, religion (hadith/Quran), prices, weather, facts. Returns a summary with sources. | `query*`: string |

## P2 automation tools (6)
| Tool | Class | Notes |
|---|---|---|
| automation_create | write | Creates a scheduled job (once / every N≥5 min / daily / weekly, Pakistan time). Risky tools (send/delete/WhatsApp/OfficeFlow changes) and automation_* cannot be scheduled. |
| automation_list | read-only | Jobs with status and next run |
| automation_pause | write | |
| automation_resume | write | |
| automation_cancel | destructive (hint) | Stops for good; history kept |
| automation_history | read-only | Last runs: ok/fail, time, output (first 1500 chars) |

## P4 research tools (4)
| Tool | Class | Notes |
|---|---|---|
| create_research_job | write | Topic + template (`general`, `pk_tenders`) + optional schedule (creates an automation running execute_research). Cannot be called from inside an automation. |
| execute_research | write (costs 1 web search) | Background by default; `wait` for scheduler. One at a time; daily cap RESEARCH_DAILY_MAX (default 10). |
| get_research_report | read-only | Latest or by id |
| search_research_history | read-only | Past findings + job list |

Item status: verified = item page opened by the server and its date + title found on it; unverified = page opened, not confirmed; manual = page not opened (blocked, error, private address, no link, or over 12 per run). Expired deadlines listed separately. Page fetches refuse private/internal addresses (re-checked on each redirect).

## P5 Second Brain tools (4)
| Tool | Class | Notes |
|---|---|---|
| create_project | write | Name must be unique |
| search_project_memory | read-only | Meaning + word search (optionally in one project); `note_id` = related notes |
| get_project_memory | read-only | Project notes, tasks, linked research reports; no project = list |
| update_project_memory | write | New note (duplicate warning unless allow_duplicate) or edit/move by note_id |

`search_notes` keeps its old output `{notes}` but now ranks by meaning when embeddings work. Embeddings: OpenAI text-embedding-3-small (256 dims) or Gemini embeddings in free mode; `EMBEDDINGS=off` disables them; any failure falls back to word search.

## P6 intelligence tools (5, all read-only) + task upgrades
| Tool | Notes |
|---|---|
| generate_daily_briefing | Tasks (overdue / today / important), today's reminders, calendar + conflicts, important unread, follow-ups, OfficeFlow mine vs team, tender deadlines in 14 days. Unconnected sources reported as errors. |
| generate_weekly_summary | Last 7 days: tasks done/added/overdue, notes, automation runs/fails, research; next 7 days meetings + deadlines |
| check_calendar_conflicts | Overlapping timed events in next N days (1–30) |
| summarize_email_thread | Full thread (by thread_id or message_id) or `follow_ups=true` (my sent emails with no reply, 2–14 days old) |
| analyze_business_opportunities | Open research items with deadlines, verified first then nearest deadline |

Existing task tools keep names and output shapes, with additive fields: add_task (priority critical/high/medium/low/someday, due, repeat, depends_on, project), list_tasks (sorted; overdue/due_today/blocked_by; filters), complete_task (dependency check, `force`, repeating copy).
