// Orchestration: system prompt, AI loop (Claude / ChatGPT / Gemini), risky-action guard, live progress.
import { openaiChat, openaiReady } from "../openai.js";
import { geminiChat, geminiReady } from "../gemini.js";
import { load, save } from "./store.js";
import { tools, internetTool, runToolInner } from "./tools.js";
import { freeMode } from "./mode.js";
import { audit } from "./audit.js";

const API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.CLAUDE_MODEL || "claude-sonnet-5-5";

let turn = { brain: "", tools: [] };
const LABEL = { gmail_search: "Emails dhoond raha hoon", gmail_read: "Email parh raha hoon", gmail_draft: "Email ka draft bana raha hoon",
  gmail_send: "Email bhej raha hoon", gmail_trash: "Emails delete kar raha hoon", gmail_count: "Emails gin raha hoon", gmail_bulk_trash: "Saari emails Trash mein daal raha hoon", calendar_list: "Calendar dekh raha hoon",
  calendar_create: "Calendar mein event bana raha hoon", calendar_delete: "Event delete kar raha hoon", internet_search: "Internet par dhoond raha hoon",
  web_search: "Internet par dhoond raha hoon", save_note: "Note save kar raha hoon", search_notes: "Notes dekh raha hoon", add_task: "Task bana raha hoon",
  add_reminder: "Reminder laga raha hoon", whatsapp_send: "WhatsApp bhej raha hoon" };
const toolLabel = n => LABEL[n] || (n.startsWith("officeflow_") ? "OfficeFlow check kar raha hoon" : n.replace(/_/g, " ") + " chala raha hoon");
// Actions that change or send things need a real "yes" from the user in their latest message,
// not just confirmed=true from the AI (protects against tricks hidden inside emails/web pages).
const RISKY = /^(gmail_send|gmail_trash|gmail_bulk_trash|calendar_delete|whatsapp_send|notify_settings_set|officeflow_(create_task|update_task|create_meeting|attendance))$/;
const YES = /(^|[^a-z])(haan|han|haa|ha|ji|jee|yes|yeah|yep|ok|okay|theek|thik|done|confirm|confirmed|zaroor|bilkul|kar\s*do|kardo|bhej\s*do|sure|go ahead)([^a-z]|$)|ہاں|ہا|جی|ٹھیک|کر دو|بھیج دو|ضرور|بالکل|हाँ|हां|जी|ठीक/i;
import { createApproval } from "./approvals.js";
async function runTool(name, input) {
  if (turn.channel === "scheduler" && (RISKY.test(name) || name.startsWith("automation_") || name === "create_research_job")) {
    turn.tools.push(`${name} blocked`); audit({ type: "tool", name, source: "scheduler", ok: false, error: "blocked in automation" });
    return { error: "Automation ke andar ye kaam mana hai (bhejna/mitana/nayi automation). Sirf maloomat jama karo aur khulasa do." };
  }
  // P7: in the app, a risky action without a spoken/typed "haan" becomes an Approve/Reject card with the exact details
  if (RISKY.test(name) && input?.confirmed && !YES.test(turn.userText || "") && turn.channel === "app") {
    const a = createApproval(name, input, "app"); (turn.approvals = turn.approvals || []).push(a); turn.tools.push(`${name} approval`);
    return { approval_required: true, approval_id: a.id, note: "User ki screen par is kaam ki poori detail ke saath Approve/Reject button aa gaya hai. User ko bolo detail check kar ke Approve dabayein (ya 'haan' kahein). Khud dobara mat chalao." };
  }
  if (RISKY.test(name) && input?.confirmed && !YES.test(turn.userText || "")) {
    turn.tools.push(`${name} blocked`); audit({ type: "tool", name, source: turn.channel, ok: false, error: "blocked: no user yes" });
    return { error: "User ne apne aakhri message mein haan nahi kaha. Pehle poori detail bata kar user se saaf haan lo, phir dobara chalao." };
  }
  turn.now = toolLabel(name); turn.done = turn.done || [];
  const t0 = Date.now(); let out; try { out = await runToolInner(name, input); return out; } finally { audit({ type: "tool", name, source: turn.channel, ok: !out?.error, ms: Date.now() - t0, error: out?.error }); const sec = +((Date.now() - t0) / 1000).toFixed(1); turn.tools.push(`${name} ${sec}s`); turn.done.push(turn.now + " ✓"); turn.now = "Jawab tayyar kar raha hoon"; console.log(`tool ${name}: ${sec}s`); }
}

const SYSTEM = () => `Tum "Titan" ho, user ke personal voice AI assistant aur second brain.
- Jawab chhote, saaf aur bolne layaq do (2-4 jumlay), kyun ke jawab awaz mein suna jayega. Markdown, tables, bullets ya emoji mat use karo.
- Jawab hamesha sirf Roman Urdu mein do (angrezi huroof mein likhi Urdu), chahe user Urdu script mein likhe. Urdu/Hindi script ke huroof kabhi mat likho, aur ek jumlay mein do scripts mat milao. Agar user saaf angrezi mein baat kare to angrezi mein jawab do.
- Notes, tasks aur reminders ke liye tools use karo. Koi zaroori baat ho to save_note se yaad rakho.
- Notes sirf user ki apni likhi baatein hain. Aam maloomat, khabrein, mausam, deen (ahadith, quran), qeematein, ya koi bhi duniya ki baat ho to internet_search (ya web_search) use karo, notes mein mat dhoondo.
- Kisi cheez ka pata na ho to guess mat karo: internet_search karo, warna saaf bata do.
- Emails delete karne ke liye pehle gmail_search karo, user ko ginti aur kaun si emails bata kar haan lo, phir gmail_trash (Trash mein jati hain, 30 din tak wapas aa sakti hain). Bohat saari emails ya poori category (promotions, updates, social) ke liye gmail_count se ginti batao, haan lo, phir gmail_bulk_trash ek hi query se chalao (maslan "category:promotions OR category:updates OR category:social"). Kaam adhoora mat chhoro: more_left true ho to dobara chalao jab tak sab na ho jaye, phir batao kul kitni gayi.
- Gmail aur Google Calendar ke tools hain. Email bhejne ya event delete karne se pehle hamesha poori detail bol kar user se haan lo. Shak ho to sirf draft banao.
- User WhatsApp par bhi baat karta hai. WhatsApp par jawab saada text mein do. whatsapp_send se kisi ko message bhejne se pehle number aur message bol kar haan lo.
- User ka apna office software OfficeFlow hai (attendance, tasks, meetings, approvals). Office/team/staff/attendance ke sawalon par officeflow_ tools use karo. Kuch banane ya badalne se pehle detail bol kar haan lo.
- Abhi ka waqt: ${new Date().toISOString()} (user ka timezone Pakistan, UTC+5, jab tak woh kuch aur na kahe).`;

async function claude(messages) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, max_tokens: 1024, system: SYSTEM(), tools, messages })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || JSON.stringify(j));
  return j;
}

async function chat(userText, channel = "app") {
  try { return await chatInner(userText, channel); } finally { turn.busy = false; }
}
async function chatInner(userText, channel = "app") {
  const db = load(); turn = { brain: API_KEY ? "Claude" : "", tools: [], now: "Soch raha hoon", done: [], busy: true, userText, channel, approvals: [] };
  if ((!API_KEY || freeMode()) && (openaiReady() || geminiReady())) {
    let reply;
    if (openaiReady() && !freeMode()) {
      try { reply = await openaiChat(db.history.slice(-20), userText, SYSTEM(), [...tools, internetTool], runTool); turn.brain = "ChatGPT"; }
      catch (e) { if (!geminiReady()) throw e; turn.fail = e.message.slice(0, 120); console.error("OpenAI failed, using Gemini:", e.message); }
    }
    if (reply === undefined) { reply = await geminiChat(db.history.slice(-20), userText, SYSTEM(), [...tools, internetTool], runTool); turn.brain = "Gemini"; }
    if (channel === "scheduler") return reply;
    const d = load();
    d.history = [...d.history, { role: "user", content: userText }, { role: "assistant", content: reply || "..." }].slice(-20);
    save(d);
    return reply;
  }
  const messages = [...db.history.slice(-20), { role: "user", content: userText }];
  for (let i = 0; i < 8; i++) {
    const res = await claude(messages);
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter(b => b.type === "tool_use");
    if (res.stop_reason !== "tool_use" || !uses.length) {
      const reply = res.content.filter(b => b.type === "text").map(b => b.text).join(" ").trim();
      if (channel === "scheduler") return reply;
      const d = load();
      d.history = [...d.history, { role: "user", content: userText }, { role: "assistant", content: reply || "..." }].slice(-20);
      save(d);
      return reply;
    }
    const results = [];
    for (const u of uses) results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(await runTool(u.name, u.input)) });
    messages.push({ role: "user", content: results });
  }
  return "Maaf kijiye, ye kaam mukammal nahi ho saka.";
}

export { chat, turn, runTool, API_KEY };
