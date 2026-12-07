// OfficeFlow (user's own office software) integration via its Bearer-token API
const BASE = (process.env.OFFICEFLOW_URL || "").replace(/\/$/, "");
const EMAIL = process.env.OFFICEFLOW_EMAIL || "";
const PASS = process.env.OFFICEFLOW_PASSWORD || "";
let token = "", loginBlockedUntil = 0;

export const officeflowReady = () => !!(BASE && EMAIL && PASS);

async function login() {
  if (Date.now() < loginBlockedUntil) throw new Error("OfficeFlow login abhi ruka hua hai (pichli koshish fail hui). Thori der baad.");
  const r = await fetch(BASE + "/api/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: EMAIL, password: PASS }) });
  const j = await r.json().catch(() => ({}));
  // Never retry a failed login in a loop: OfficeFlow locks the account after 8 failures.
  if (!r.ok || !j.token) { loginBlockedUntil = Date.now() + 10 * 60000; throw new Error("OfficeFlow login fail: " + (j.error || r.status)); }
  token = j.token;
}

async function of(path, opts = {}) {
  if (!token) await login();
  const go = () => fetch(BASE + path, { ...opts, headers: { Authorization: "Bearer " + token, "content-type": "application/json", ...(opts.headers || {}) } });
  let r = await go();
  if (r.status === 401) { token = ""; await login(); r = await go(); }
  const text = await r.text(); let j = {}; try { j = text ? JSON.parse(text) : {}; } catch { j = { raw: text.slice(0, 200) }; }
  if (!r.ok) throw new Error(j.error || `OfficeFlow error ${r.status}`);
  return j;
}

// Find an employee id by (part of) a name, from the dashboard's team list
async function personId(name, team) {
  if (!name) return undefined;
  team ||= (await of("/api/dashboard")).team || [];
  const n = name.toLowerCase().trim();
  const hits = team.filter(p => String(p.name).toLowerCase().includes(n));
  if (hits.length === 1) return hits[0].id;
  if (!hits.length) throw new Error(`"${name}" naam ka koi employee nahi mila`);
  throw new Error(`"${name}" se kai log milte hain: ${hits.map(h => h.name).join(", ")}. Poora naam batao.`);
}

export const officeflowTools = [
  { name: "officeflow_overview", description: "OfficeFlow (user's office software) summary: today's attendance stats (present/absent/late/on leave), my attendance today, my pending tasks, pending approvals (expenses/leaves), leave balances.",
    input_schema: { type: "object", properties: {} } },
  { name: "officeflow_tasks", description: "List OfficeFlow team tasks. Filter by person name, status (To Do, In Progress, Completed...), or text. Default: not completed.",
    input_schema: { type: "object", properties: { person: { type: "string" }, status: { type: "string" }, query: { type: "string" }, include_completed: { type: "boolean" } } } },
  { name: "officeflow_create_task", description: "Create a task in OfficeFlow. Ask the user to confirm title, person and deadline first, then set confirmed=true. deadline = YYYY-MM-DD. priority: Low, Medium, High, Urgent.",
    input_schema: { type: "object", properties: { title: { type: "string" }, description: { type: "string" }, person: { type: "string", description: "assignee name; empty = me" }, deadline: { type: "string" }, priority: { type: "string" }, confirmed: { type: "boolean" } }, required: ["title", "confirmed"] } },
  { name: "officeflow_update_task", description: "Change an OfficeFlow task's status (e.g. To Do, In Progress, Completed) by task id (get ids from officeflow_tasks). Confirm with the user first.",
    input_schema: { type: "object", properties: { id: { type: "string" }, status: { type: "string" }, confirmed: { type: "boolean" } }, required: ["id", "status", "confirmed"] } },
  { name: "officeflow_my_day", description: "OfficeFlow 'My Day': my plan items for today, my overdue/due tasks and upcoming items.",
    input_schema: { type: "object", properties: {} } },
  { name: "officeflow_meetings", description: "List OfficeFlow meetings from today onwards (or a given date YYYY-MM-DD).",
    input_schema: { type: "object", properties: { from: { type: "string" } } } },
  { name: "officeflow_create_meeting", description: "Schedule an OfficeFlow meeting. date YYYY-MM-DD, startTime HH:MM (24h). Confirm details with the user first, then confirmed=true.",
    input_schema: { type: "object", properties: { title: { type: "string" }, date: { type: "string" }, startTime: { type: "string" }, durationMinutes: { type: "integer" }, people: { type: "array", items: { type: "string" } }, agenda: { type: "string" }, confirmed: { type: "boolean" } }, required: ["title", "date", "confirmed"] } },
  { name: "officeflow_attendance", description: "Check me in or out in OfficeFlow attendance. action: check-in or check-out. Confirm first.",
    input_schema: { type: "object", properties: { action: { type: "string", enum: ["check-in", "check-out"] }, confirmed: { type: "boolean" } }, required: ["action", "confirmed"] } }
];

export async function runOfficeflowTool(name, i) {
  if (!officeflowReady()) return { error: "OfficeFlow connect nahi hai (OFFICEFLOW_URL / EMAIL / PASSWORD Render mein set karein)." };
  const needConfirm = ["officeflow_create_task", "officeflow_update_task", "officeflow_create_meeting", "officeflow_attendance"];
  if (needConfirm.includes(name) && !i.confirmed) return { error: "Pehle user se confirm karo." };
  switch (name) {
    case "officeflow_overview": {
      const d = await of("/api/dashboard"); const dir = d.directory || {};
      const mine = (d.tasks || []).filter(t => t.status !== "Completed");
      return {
        me: d.user?.name, today: d.stats?.day, stats: d.stats && { employees: d.stats.employees, present: d.stats.present, absent: d.stats.absent, late: d.stats.late, onLeave: d.stats.onLeave, notInYet: d.stats.notInYet, attendancePercent: d.stats.attendancePercent, pendingApprovals: d.stats.pendingApprovals },
        myAttendanceToday: d.attendance ? { state: d.attendance.state, checkIn: d.attendance.checkIn, checkOut: d.attendance.checkOut, status: d.attendance.status } : "not checked in",
        myPendingTasks: mine.slice(0, 15).map(t => ({ id: t.id, title: t.title, deadline: t.deadline, priority: t.priority, status: t.status })),
        approvalsWaitingOnMe: [...(d.expenses || []).filter(x => x.canDecide).map(x => ({ type: "expense", who: dir[x.employeeId], amount: x.amount, currency: x.currency, title: x.title || x.category })),
                               ...(d.leaves || []).filter(x => x.canDecide).map(x => ({ type: "leave", who: dir[x.employeeId], from: x.startDate, to: x.endDate, days: x.days }))].slice(0, 15),
        leaveBalances: d.leaveBalances, unreadNotifications: d.unreadNotifications
      };
    }
    case "officeflow_tasks": {
      const d = await of("/api/dashboard"); const dir = d.directory || {};
      let list = d.teamTasks || [];
      if (!i.include_completed && !/complet/i.test(i.status || "")) list = list.filter(t => t.status !== "Completed");
      if (i.status) list = list.filter(t => t.status.toLowerCase() === i.status.toLowerCase());
      if (i.person) { const pid = await personId(i.person, d.team); list = list.filter(t => t.assigneeId === pid || (t.coAssigneeIds || []).includes(pid)); }
      if (i.query) { const q = i.query.toLowerCase(); list = list.filter(t => (t.title + " " + t.description).toLowerCase().includes(q)); }
      return { count: list.length, tasks: list.slice(0, 25).map(t => ({ id: t.id, title: t.title, person: dir[t.assigneeId], status: t.status, priority: t.priority, deadline: t.deadline })) };
    }
    case "officeflow_create_task": {
      const body = { title: i.title, description: i.description || "", deadline: i.deadline || undefined, priority: i.priority || undefined };
      if (i.person) body.assigneeId = await personId(i.person);
      const t = await of("/api/tasks", { method: "POST", body: JSON.stringify(body) });
      return { created: true, id: t.id, title: t.title, deadline: t.deadline, priority: t.priority };
    }
    case "officeflow_update_task": {
      const t = await of("/api/tasks/" + encodeURIComponent(i.id), { method: "PATCH", body: JSON.stringify({ status: i.status }) });
      return { updated: true, id: t.id || i.id, status: t.status || i.status };
    }
    case "officeflow_my_day": {
      const d = await of("/api/my-day");
      return { date: d.date, items: d.items, dueTasks: d.tasks, upcoming: (d.upcoming || []).slice(0, 10) };
    }
    case "officeflow_meetings": {
      const from = i.from || new Date(Date.now() + 5 * 3600e3).toISOString().slice(0, 10);
      const rows = (await of("/api/meetings")).filter(m => m.date >= from).sort((a, b) => (a.date + a.startTime).localeCompare(b.date + b.startTime));
      return { meetings: rows.slice(0, 20).map(m => ({ title: m.title, date: m.date, time: m.startTime, minutes: m.durationMinutes, people: m.attendeeNames, location: m.location })) };
    }
    case "officeflow_create_meeting": {
      const team = (await of("/api/dashboard")).team || [];
      const attendees = []; for (const p of i.people || []) attendees.push(await personId(p, team));
      const m = await of("/api/meetings", { method: "POST", body: JSON.stringify({ title: i.title, date: i.date, startTime: i.startTime, durationMinutes: i.durationMinutes, attendees, agenda: i.agenda }) });
      return { created: true, title: m.title, date: m.date, time: m.startTime };
    }
    case "officeflow_attendance": {
      const r = await of("/api/attendance/" + (i.action === "check-out" ? "check-out" : "check-in"), { method: "POST", body: "{}" });
      return { ok: true, action: i.action, status: r.status, checkIn: r.checkIn, checkOut: r.checkOut };
    }
  }
  return { error: "unknown tool" };
}

export async function officeflowSummary() {
  if (!officeflowReady()) return null;
  try { const d = await of("/api/dashboard"); return { pendingTasks: d.stats?.pendingTasks, present: d.stats?.present, employees: d.stats?.employees, approvals: d.stats?.pendingApprovals }; }
  catch (e) { return { error: e.message }; }
}
