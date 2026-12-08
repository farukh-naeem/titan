const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const orb = $("#orb"), statusEl = $("#status"), log = $("#log");
let tok = localStorage.getItem("titan_tok") || sessionStorage.getItem("titan_tok") || "";
localStorage.removeItem("titan_pass");
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
// No \b: it doesn't work with Urdu/Hindi letters
const WAKE = /(?:tit[ae]n|taitan|tighten|tyton|titl[e]?|ٹائی?ٹ\S*|ٹیٹ\S*|طائی?ٹ\S*|تائی?ت\S*|टाइ?ट\S*|टायट\S*)/i;
let busy = false, rec = null, wakeOn = false, speaking = false, histFull = false, chat = [];
const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const status = t => statusEl.textContent = t;

// ---------- settings ----------
const S = k => localStorage.getItem("titan_" + k) || "";
const setS = (k, v) => localStorage.setItem("titan_" + k, v);
$("#lang").value = S("lang") || "ur-PK"; $("#lang").onchange = e => setS("lang", e.target.value);
$("#nameIn").value = S("name"); $("#nameIn").onchange = e => { setS("name", e.target.value.trim()); greet(); };
$("#cityIn").value = S("city") || "Lahore"; $("#cityIn").onchange = e => { setS("city", e.target.value.trim()); weather(); };
function theme(t) { document.body.dataset.theme = t; setS("theme", t); $$(".themes button").forEach(b => b.classList.toggle("sel", b.dataset.t === t)); }
theme(S("theme") || "blue"); $$(".themes button").forEach(b => b.onclick = () => theme(b.dataset.t));
if (S("avatar")) $("#avatarImg").src = S("avatar");
$("#avatarIn").onchange = e => { const f = e.target.files[0]; if (!f) return; const img = new Image(); img.onload = () => {
  const c = document.createElement("canvas"); c.width = c.height = 160; const x = c.getContext("2d"); const m = Math.min(img.width, img.height);
  x.drawImage(img, (img.width - m) / 2, (img.height - m) / 2, m, m, 0, 0, 160, 160); const d = c.toDataURL("image/jpeg", .85); setS("avatar", d); $("#avatarImg").src = d; }; img.src = URL.createObjectURL(f); };

// ---------- clock, greeting, weather ----------
function greet() {
  const h = new Date().getHours(), n = S("name");
  const g = h < 12 ? "Subah Bakhair" : h < 17 ? "Dopehar Bakhair" : h < 21 ? "Shaam Bakhair" : "Shab Bakhair";
  $("#greet").textContent = n ? `${g}, ${n}` : g; $("#avatarTxt").textContent = (n || "T")[0].toUpperCase();
}
function clock() {
  const d = new Date();
  $("#time").textContent = d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit" });
  $("#date").textContent = "📅 " + d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
}
const WX = c => c === 0 ? ["☀️", "Saaf"] : c <= 3 ? ["⛅", "Kuch badal"] : c <= 48 ? ["🌫️", "Dhund"] : c <= 67 ? ["🌧️", "Barish"] : c <= 77 ? ["❄️", "Barf"] : c <= 82 ? ["🌦️", "Bauchhar"] : ["⛈️", "Toofan"];
async function weather() {
  const city = S("city") || "Lahore"; $("#city").textContent = city;
  try {
    const g = await (await fetch("https://geocoding-api.open-meteo.com/v1/search?count=1&name=" + encodeURIComponent(city))).json();
    const p = g.results?.[0]; if (!p) { $("#wxTxt").textContent = "Shehar nahi mila"; return; }
    const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${p.latitude}&longitude=${p.longitude}&current=temperature_2m,weather_code`)).json();
    const [ic, tx] = WX(w.current.weather_code); $("#wxIcon").textContent = ic; $("#wxTxt").textContent = tx; $("#temp").textContent = Math.round(w.current.temperature_2m) + "°C";
  } catch { document.querySelector(".wx").style.display = "none"; }
}
greet(); clock(); weather(); setInterval(clock, 10000); setInterval(greet, 600000); setInterval(weather, 1800000);

// ---------- API ----------
async function api(path, body) {
  const r = await fetch(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": tok }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { showLogin(); throw new Error("Login zaroori hai"); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error || "Error"); return j;
}

// ---------- login screen ----------
function showLogin(msg) {
  const wasHidden = $("#login").hidden; $("#login").hidden = false; if (msg) $("#lgMsg").textContent = msg;
  // focus only the first time, and never steal the cursor while the user is typing
  if (wasHidden) setTimeout(() => { if (!$("#login").contains(document.activeElement)) ($("#lgEmail").value ? $("#lgPass") : $("#lgEmail")).focus(); }, 50);
}
$("#lgEmail").value = S("email");
$("#lgEye").onclick = () => { const p = $("#lgPass"); p.type = p.type === "password" ? "text" : "password"; };
$("#lgForgot").onclick = e => { e.preventDefault(); $("#lgMsg").className = "lg-msg info"; $("#lgMsg").textContent = "Password Render mein titan → Environment → APP_PASSWORD mein hai."; };
$("#lgForm").onsubmit = async e => {
  e.preventDefault(); const btn = $("#lgBtn"); btn.disabled = true; $("#lgMsg").className = "lg-msg"; $("#lgMsg").textContent = "";
  try {
    const r = await fetch("/api/login", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: $("#lgEmail").value, password: $("#lgPass").value, remember: $("#lgRemember").checked }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error || "Login nahi hua");
    tok = j.token; setS("email", $("#lgEmail").value.trim());
    (($("#lgRemember").checked) ? localStorage : sessionStorage).setItem("titan_tok", tok);
    $("#lgPass").value = ""; $("#login").hidden = true; refresh();
  } catch (err) { $("#lgMsg").textContent = err.message; }
  btn.disabled = false;
};
$("#logout").onclick = async () => { try { await api("/api/logout", {}); } catch {} localStorage.removeItem("titan_tok"); sessionStorage.removeItem("titan_tok"); tok = ""; chat = []; drawChat(); showLogin(); };
fetch("/api/me", { headers: { "x-titan-token": tok } }).then(r => r.json()).then(m => { if (m.needLogin) showLogin(); }).catch(() => {});

// ---------- small input dialog (replaces browser prompt) ----------
function askText(title, value = "") {
  return new Promise(res => {
    $("#dlgTitle").textContent = title; $("#dlgIn").value = value; $("#dlg").hidden = false; setTimeout(() => { $("#dlgIn").focus(); $("#dlgIn").select(); }, 30);
    const done = v => { $("#dlg").hidden = true; $("#dlgForm").onsubmit = $("#dlgNo").onclick = null; res(v); };
    $("#dlgForm").onsubmit = e => { e.preventDefault(); done($("#dlgIn").value); };
    $("#dlgNo").onclick = () => done(null);
  });
}

const fmtT = iso => { const d = new Date(iso); return isNaN(d) ? iso : d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }); };
const fmtDT = iso => { const d = new Date(iso); if (isNaN(d)) return iso; const today = d.toDateString() === new Date().toDateString(); return (today ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short" }) + " ") + fmtT(iso); };

// ---------- automations (P2) ----------
const AST = { active: "chalu", paused: "ruki hui", done: "mukammal", cancelled: "khatam" };
async function loadAutos() {
  const el = $("#autoList"); if (!el) return;
  let d; try { d = await api("/api/automations?limit=50"); } catch { el.innerHTML = '<li class="empty">Load nahi hua</li>'; return; }
  const last = id => d.runs.find(r => r.jobId === id);
  el.innerHTML = d.automations.length ? d.automations.map(a => { const r = last(a.id);
    return '<li style="display:block"><b>' + esc(a.name) + '</b> <small>(' + esc(AST[a.status] || a.status) + ')</small><br>' +
      '<small>Agla: ' + esc(a.next_run) + (r ? ' · Pichla: ' + (r.ok ? "✓" : "✗") : '') + '</small><br>' +
      (a.status === "active" ? '<button class="small" data-a="pause" data-id="' + esc(a.id) + '">Rokein</button> ' : '') +
      (a.status === "paused" ? '<button class="small" data-a="resume" data-id="' + esc(a.id) + '">Chalayein</button> ' : '') +
      (a.status !== "done" ? '<button class="small" data-a="cancel" data-id="' + esc(a.id) + '">Khatam</button>' : '') + '</li>'; }).join("")
    : '<li class="empty">Abhi koi automation nahi</li>';
  $$("#autoList [data-a]").forEach(b => b.onclick = async () => {
    if (b.dataset.a === "cancel" && !confirm("Ye automation hamesha ke liye band karein?")) return;
    await api("/api/automations/" + b.dataset.id + "/" + b.dataset.a, {}); loadAutos(); });
}
if ($("#autoRefresh")) $("#autoRefresh").onclick = loadAutos;
// ---------- research reports (P4) ----------
async function loadReports() {
  const el = $("#repList"); if (!el) return;
  let d; try { d = await api("/api/research"); } catch { el.innerHTML = '<li class="empty">Load nahi hua</li>'; return; }
  el.innerHTML = d.reports.length ? d.reports.slice(0, 10).map(r => '<li style="display:block;cursor:pointer" data-rep="' + esc(r.id) + '"><b>' + esc(r.job) + '</b> <small>' + esc(r.created.slice(0, 10)) +
    '</small><br><small>✅ ' + r.counts.verified + ' verified · ❔ ' + r.counts.unverified + ' unverified · 🔎 ' + r.counts.manual + ' manual · 🆕 ' + r.counts.new + ' naye</small></li>').join("")
    : '<li class="empty">Abhi koi report nahi</li>';
  $$("#repList [data-rep]").forEach(li => li.onclick = async () => {
    const r = await api("/api/research/report/" + li.dataset.rep);
    $("#nc").hidden = false; $("#ncList").innerHTML = '<li style="display:block"><div class="nb" style="max-height:none">' + esc(r.report || r.error) + '</div></li>'; });
}

// ---------- dashboard ----------
async function refresh() {
  let d; try { d = await api("/api/dashboard"); } catch { return; }
  loadAutos(); loadReports();
  const pend = d.tasks.filter(t => !t.done);
  $("#sTask").innerHTML = pend.length + " <em>Tasks</em>"; $("#taskCount").textContent = `(${pend.length})`;
  $("#taskList").innerHTML = d.tasks.length ? [...pend, ...d.tasks.filter(t => t.done).slice(-3)].slice(0, 8).map(t =>
    `<li><input type="checkbox" data-id="${t.id}" ${t.done ? "checked" : ""}><span class="${t.done ? "done" : ""}">${esc(t.title)}</span></li>`).join("") : `<li class="empty">Koi kaam nahi. + dabayein</li>`;
  $$("#taskList input").forEach(c => c.onchange = async () => { await api(`/api/tasks/${c.dataset.id}/toggle`, {}); refresh(); });
  $("#remList").innerHTML = d.reminders.length ? d.reminders.slice(0, 6).map(r => `<li><span class="dot"></span><b class="warn">${esc(fmtDT(r.at))}</b> ${esc(r.text)}</li>`).join("") : `<li class="empty">Koi reminder nahi</li>`;
  const nr = d.reminders[0]; $("#sRem").innerHTML = (nr ? esc(fmtT(nr.at)) : "--") + " <em>Reminder</em>"; $("#mBellDot").hidden = !d.reminders.length && !nUnread; $("#sRemTxt").textContent = nr ? nr.text.slice(0, 22) : "Koi nahi";
  $("#noteList").innerHTML = $("#noteList2").innerHTML = d.notes.length ? d.notes.slice(0, 6).map(n => `<li title="${esc(n.text)}">📄 ${esc(n.text.slice(0, 32))}</li>`).join("") : `<li class="empty">Koi note nahi</li>`;
  const g = d.google;
  if (g) {
    $("#sMeet").innerHTML = g.meetings.length + " <em>Meetings</em>"; $("#sMeetNext").textContent = g.meetings[0] ? "Agli: " + fmtT(g.meetings[0].start) : "Aaj aur koi nahi";
    $("#sMail").innerHTML = (g.unread == null ? "--" : g.unread + (g.unreadMore ? "+" : "")) + " <em>Emails</em>";
  } else { $("#sMeet").innerHTML = "-- <em>Meetings</em>"; $("#sMeetNext").textContent = "Connect Google"; $("#sMail").innerHTML = "-- <em>Emails</em>"; }
  const st = d.status, set = (el, ok, a, b) => { for (const e of [$(el), $(el.replace("#c", "#d"))]) if (e) { e.textContent = ok ? a : b; e.className = ok ? "ok" : "bad"; } };
  set("#cGoogle", st.google, "● Connected", "● Not connected"); set("#cWa", st.whatsapp, "● Connected", "● Not connected");
  if (d.officeflow?.error) { for (const e of [$("#cOf"), $("#dOf")]) { e.textContent = "● Error"; e.className = "bad"; e.title = d.officeflow.error; } } else set("#cOf", st.officeflow, "● Connected", "● Not connected");
  $("#cMem").textContent = st.memory === "permanent" ? "● Permanent" : "● Temporary"; $("#cMem").className = st.memory === "permanent" ? "ok" : "warn";
  $("#freeMode").checked = !!st.freeMode;
  for (const e of [$("#cBrain"), $("#dBrain")]) { e.textContent = "● " + st.brain[0].toUpperCase() + st.brain.slice(1); e.className = st.brain === "none" ? "bad" : "ok"; }
  $("#gbtn").style.display = ""; $("#gbtn").textContent = st.google ? "Google dobara connect" : "Connect Google"; $("#dGbtn").onclick = $("#gbtn").onclick = () => location.href = "/auth/google?t=" + encodeURIComponent(tok);
  if (!chat.length && d.history.length) { chat = d.history.map(m => ({ who: m.role === "user" ? "me" : "ai", text: String(m.content) })); drawChat(); }
}
refresh(); setInterval(refresh, 60000);

// ---------- chat ----------
function drawChat() {
  const list = histFull ? chat : chat.slice(-30);
  log.innerHTML = list.length ? list.map(m => m.ap ? `<div class="msg ai apcard"><b>🛡️ Aap ki ijazat chahiye</b><span>${esc(m.ap.summary)}</span>${m.ap.done ? `<em>${esc(m.ap.done)}</em>` : `<div class="apbtns"><button class="small" data-apr="approve" data-id="${esc(m.ap.id)}">✅ Approve</button> <button class="small" data-apr="reject" data-id="${esc(m.ap.id)}">❌ Reject</button></div>`}</div>` : `<div class="msg ${m.who}"><b>${m.who === "me" ? "Aap" : "Titan"}</b><span>${esc(m.text)}</span></div>`).join("") : `<div class="msg ai"><b>Titan</b><span>Salam! Main hazir hoon. Neeche likhein, ya mic dabayein aur bolein.</span></div>`;
  log.scrollTop = log.scrollHeight;
}
function add(text, who) { chat.push({ who, text }); drawChat(); }
// P7 approval cards: exact details + Approve / Reject; the action runs only after Approve
function addApproval(a) { chat.push({ who: "ai", text: "", ap: a }); drawChat(); }
log.addEventListener("click", async e => {
  const b = e.target.closest("[data-apr]"); if (!b) return;
  const card = b.closest(".apcard"); card.querySelectorAll("button").forEach(x => x.disabled = true);
  const m = chat.find(x => x.ap && x.ap.id === b.dataset.id);
  try { const r = await api("/api/approvals/" + b.dataset.id + "/" + b.dataset.apr, {});
    if (m) m.ap.done = b.dataset.apr === "approve" ? (r.ok ? "✅ Ho gaya" : "⚠️ Approve hua lekin kaam fail: " + (r.result?.error || "")) : "❌ Radd kar diya";
  } catch (err) { if (m) m.ap.done = "⚠️ " + err.message; }
  drawChat(); if (m && m.ap.done) speak(m.ap.done.replace(/^[^\w]+/, ""));
});
drawChat();
$("#histBtn").onclick = () => { histFull = !histFull; log.classList.toggle("full", histFull); $("#histBtn").textContent = histFull ? "✕ Band karein" : "🕘 Poori history"; drawChat(); };

// ---------- voice ----------
const OA_VOICES = [["onyx", "ChatGPT Mard (gehri)"], ["ash", "ChatGPT Mard (saaf)"], ["echo", "ChatGPT Mard (narm)"], ["coral", "ChatGPT Aurat (garam)"], ["nova", "ChatGPT Aurat (josh)"], ["shimmer", "ChatGPT Aurat (narm)"]];
if (!S("voice_v2")) { setS("voice", "oa:onyx"); setS("voice_v2", "1"); }   // one-time switch to ChatGPT voice
const AI_VOICES = [["Charon", "AI Mard (gehri awaz)"], ["Puck", "AI Mard (josh wali)"], ["Kore", "AI Aurat (saaf)"], ["Aoede", "AI Aurat (narm)"]];
let aiFailed = false, audioEl = null;
function bestBrowserVoice(lang) {
  const vs = speechSynthesis.getVoices(), code = lang.split("-")[0];
  const score = v => (v.lang.startsWith(code) ? 10 : v.lang.startsWith("hi") || v.lang.startsWith("en") ? 3 : 0) + (/natural|neural|online/i.test(v.name) ? 4 : 0) + (/google/i.test(v.name) ? 2 : 0);
  return vs.slice().sort((a, b) => score(b) - score(a))[0];
}
function fillVoices() {
  const sel = $("#voice"), cur = S("voice") || "oa:onyx";
  const bv = window.speechSynthesis ? speechSynthesis.getVoices() : [];
  sel.innerHTML = `<optgroup label="ChatGPT awaz (sab se natural)">${OA_VOICES.map(([v, t]) => `<option value="oa:${v}">${t}</option>`).join("")}</optgroup>
    <optgroup label="AI awaz (Gemini, muft)">${AI_VOICES.map(([v, t]) => `<option value="ai:${v}">${t}</option>`).join("")}</optgroup>
    <optgroup label="Browser awaz"><option value="auto">Auto (sab se achi)</option>${bv.map(v => `<option value="b:${esc(v.voiceURI)}">${esc(v.name)} (${v.lang})</option>`).join("")}</optgroup>`;
  sel.value = cur; if (!sel.value) sel.value = "oa:onyx";
}
fillVoices(); if (window.speechSynthesis) speechSynthesis.onvoiceschanged = fillVoices;
$("#voice").onchange = e => { setS("voice", e.target.value); aiFailed = false; };
$("#testVoice").onclick = () => speak("Assalamu Alaikum! Main Titan hoon, aap ka personal assistant.");

function browserSpeak(text, uri) {
  return new Promise(res => {
    if (!window.speechSynthesis) return res();
    speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(text); const lang = $("#lang").value;
    const v = (uri && speechSynthesis.getVoices().find(v => v.voiceURI === uri)) || bestBrowserVoice(lang);
    if (v) { u.voice = v; u.lang = v.lang; } else u.lang = lang;
    speaking = true; u.onend = u.onerror = () => { speaking = false; res(); }; speechSynthesis.speak(u);
  });
}
async function aiSpeak(text, voice) {
  const r = await fetch("/api/tts", { method: "POST", headers: { "content-type": "application/json", "x-titan-token": tok }, body: JSON.stringify({ text, voice }) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "TTS failed");
  const url = URL.createObjectURL(await r.blob());
  if (audioEl) audioEl.pause();
  audioEl = new Audio(url); speaking = true;
  await new Promise(res => { stopAudio = res; audioEl.onended = audioEl.onerror = res; audioEl.play().catch(res); });
  speaking = false; URL.revokeObjectURL(url);
}
// Barge-in: while Titan speaks, keep listening. "Titan"/"ruko"/"bas"/"stop" cuts it off.
let stopAudio = null, barge = null, bargeRec = null;
// Decide if what the mic heard while Titan speaks is the USER interrupting (not Titan's own voice echo).
// Each stop word in Urdu/Hindi script and its Roman form, so we can check whether Titan itself is saying it.
const STOP_WORDS = [[/(?:bas|بس|बस)/i, "bas"], [/(?:ruko|rukko|رکو|रुको)/i, "ruko"], [/(?:stop|سٹاپ|اسٹاپ|स्टॉप)/i, "stop"], [/(?:chup|چپ|चुप)/i, "chup"]];
function bargeDecision(t, spoken, isFinal) {
  if (!t) return null;
  const said = spoken.toLowerCase(), words = t.split(/\s+/).filter(Boolean);
  if (said.includes(t.toLowerCase())) return null;              // exact echo
  if (WAKE.test(t)) {
    if (/titan/i.test(said) && words.length > 3) return null;   // Titan saying its own name inside a sentence
    let rest = t.split(WAKE).pop().trim();
    if (rest.split(/\s+/).length <= 2 && STOP_WORDS.some(([re]) => re.test(rest))) rest = "";   // "Titan ruko" = just stop
    return { rest: isFinal ? rest : "" };
  }
  if (words.length > 4) return null;                             // a stop command is short; long text = echo
  for (const [re, roman] of STOP_WORDS) if (re.test(t)) {
    if (new RegExp("\\b" + roman + "\\b", "i").test(said)) return null;  // Titan's own reply has this word -> echo
    return { rest: "" };
  }
  return null;
}
function startBarge(spoken) {
  if (!SR) return; barge = null;
  try { bargeRec = new SR(); } catch { return; }
  bargeRec.lang = $("#lang").value; bargeRec.continuous = true; bargeRec.interimResults = true;
  bargeRec.onresult = e => {
    const res = e.results[e.results.length - 1], t = res[0].transcript.trim(); console.log("barge heard:", t);
    const d = bargeDecision(t, spoken, res.isFinal);
    if (d) { barge = { rest: d.rest }; stopBarge(); stopSpeaking(); status("Ji, boliye..."); }
  };
  bargeRec.onend = () => { if (bargeRec && speaking) try { bargeRec.start(); } catch {} };
  try { bargeRec.start(); } catch {}
}
function stopBarge() { const r = bargeRec; bargeRec = null; if (r) { r.onend = null; try { r.abort(); } catch {} } }
async function speak(text) {
  startBarge(text);
  try { return await speakInner(text); } finally { stopBarge(); }
}
async function speakInner(text) {
  const mode = S("voice") || "oa:onyx";
  if (mode.startsWith("oa:") && !aiFailed) {
    try { return await aiSpeak(text, mode); }
    catch (e) { console.warn("ChatGPT awaz nahi chali:", e.message); try { return await aiSpeak(text, "Charon"); } catch {} aiFailed = true; speaking = false; }
  }
  if (mode.startsWith("ai:") && !aiFailed) {
    try { return await aiSpeak(text, mode.slice(3)); }
    catch (e) { aiFailed = true; speaking = false; console.warn("AI awaz nahi chali:", e.message); statusEl.title = "AI awaz nahi chali, browser awaz use ho rahi hai"; }
  }
  return browserSpeak(text, mode.startsWith("b:") ? mode.slice(2) : "");
}
function stopSpeaking() { if (audioEl) audioEl.pause(); if (stopAudio) { stopAudio(); stopAudio = null; } if (window.speechSynthesis) speechSynthesis.cancel(); speaking = false; }
function setOrb(c) { orb.className = c; $("#mic").classList.toggle("on", c === "listening"); const l = $("#orb .label"); l.textContent = c === "listening" ? "LISTENING" : c === "thinking" ? "PROCESSING" : "ONLINE"; }

function beep() { try { const c = new (window.AudioContext || window.webkitAudioContext)(), o = c.createOscillator(), g = c.createGain();
  o.frequency.value = 880; g.gain.setValueAtTime(0.08, c.currentTime); g.gain.exponentialRampToValueAtTime(0.001, c.currentTime + 0.15);
  o.connect(g); g.connect(c.destination); o.start(); o.stop(c.currentTime + 0.15); } catch {} }
async function ask(text) {
  text = text.trim(); if (!text || busy) return;
  busy = true; stopRec(); add(text, "me"); setOrb("thinking"); status("Titan soch raha hai...");
  const t0 = Date.now(); beep();
  const live = document.createElement("div"); live.className = "msg ai live"; $("#log")?.appendChild(live);
  const showLive = (p) => { const secs = Math.round((Date.now() - t0) / 1000);
    live.innerHTML = `<b>Titan</b><span>${(p.done || []).map(esc).join("<br>")}${p.done?.length ? "<br>" : ""}⏳ ${esc(p.now || "Soch raha hoon")}... (${secs}s)</span>`;
    status(`${p.now || "Soch raha hoon"}... ${secs}s`); const l = $("#log"); if (l) l.scrollTop = l.scrollHeight; };
  showLive({});
  const poll = setInterval(async () => { try { showLive(await api("/api/progress")); } catch {} }, 1000);
  const endLive = () => { clearInterval(poll); live.remove(); };
  try { const res = await api("/api/chat", { text }); endLive(); const { reply, seconds, brain, tools, fail } = res; add(reply, "ai"); (res.approvals || []).forEach(addApproval); setOrb(""); const total = ((Date.now() - t0) / 1000).toFixed(1); console.log(`Titan: AI ${seconds}s, total ${total}s`); status(`${brain || "AI"} · ${total}s (server ${seconds ?? "?"}s)${tools?.length ? " · " + tools.join(", ") : ""}${fail ? " · ChatGPT fail: " + fail : ""}`); await speak(reply); refresh(); }
  catch (e) { endLive(); add("Error: " + e.message, "ai"); }
  busy = false; setOrb("");
  if (barge) { const b = barge; barge = null; return b.rest.length > 3 ? ask(b.rest) : listenOnce(); }
  if (wakeOn) { followUntil = Date.now() + FOLLOW_MS; status("Ab seedha bolein (Titan kahe baghair)..."); startWake();
    setTimeout(() => { if (wakeOn && !busy && Date.now() >= followUntil) status('Sun raha hai... "Titan" bolein'); }, FOLLOW_MS + 200); }
}
function stopRec() { if (rec) { rec.onend = null; try { rec.abort(); } catch {} rec = null; } }
function listenOnce() { barge = null;
  if (!SR) return alert("Is browser mein voice nahi chalti. Chrome use karein.");
  if (orb.className === "listening") { stopRec(); setOrb(""); return; }
  stopRec(); stopSpeaking();
  rec = new SR(); rec.lang = $("#lang").value; rec.interimResults = true; let final = "";
  setOrb("listening"); status("Boliye...");
  rec.onresult = e => { final = [...e.results].map(r => r[0].transcript).join(" "); status(final); };
  rec.onend = () => { rec = null; setOrb(""); if (final) ask(final.replace(WAKE, "").trim() || final); else { status("Kuch suna nahi"); if (wakeOn) startWake(); } };
  rec.start();
}
let followUntil = 0; const FOLLOW_MS = 12000;
function startWake() {
  if (!SR || busy) return; stopRec();
  rec = new SR(); rec.lang = $("#lang").value; rec.continuous = true;
  rec.onresult = e => { const t = e.results[e.results.length - 1][0].transcript; console.log("heard:", t);
    // conversation mode: right after Titan answers, a follow-up works without saying "Titan"
    if (!WAKE.test(t) && Date.now() < followUntil && t.trim().length > 3) { followUntil = 0; return ask(t.trim()); }
    if (WAKE.test(t)) { const parts = t.split(WAKE), rest = parts.pop().trim(), before = parts.join(" ");
      if (rest.length > 3) return ask(rest);
      const greet = /kaise|kai?se|ksy|kesy|کیسے|کیسا|कैसे|how are/i.test(before) ? "Main bilkul theek hoon, shukriya. Bataiye kya kaam hai?"
                  : /hello|hi|hey|salam|ہیلو|ہائے|سلام|हेलो|हैलो/i.test(before) ? "Ji, hello! Hukam karein." : "Ji? Bataiye.";
      stopRec(); speak(greet).then(listenOnce); } };
  rec.onend = () => { if (wakeOn && !busy) setTimeout(startWake, 300); };
  try { rec.start(); } catch {}
}
orb.onclick = listenOnce; $("#mic").onclick = listenOnce;
$("#wake").onchange = e => { wakeOn = e.target.checked; if (wakeOn) { startWake(); status('Sun raha hai... "Titan" bolein'); } else { stopRec(); status("Mic dabayein ya likhein"); } };
$("#f").onsubmit = e => { e.preventDefault(); const t = $("#txt").value; $("#txt").value = ""; ask(t); };
$("#freeMode").onchange = async e => { try { const r = await api("/api/settings", { freeMode: e.target.checked }); status(r.freeMode ? "Free mode ON: ab sirf muft Gemini chalega" : "Free mode OFF: ab ChatGPT chalega"); refresh(); } catch (err) { status(err.message); } };
$("#mcpBtn").onclick = async () => {
  try { const { url } = await api("/api/mcp-url");
    try { await navigator.clipboard.writeText(url); status("ChatGPT connector URL copy ho gaya. Ab ChatGPT form ke Connection mein paste karein."); }
    catch { await askText("Ye URL copy karein (kisi ko na dikhayein)", url); }
  } catch (e) { status("Connector URL nahi mila: " + e.message); }
};
$("#clear").onclick = async () => { await api("/api/reset-chat", {}); chat = []; drawChat(); };

// quick actions
$$("[data-cmd]").forEach(b => b.onclick = () => ask(b.dataset.cmd));
$$("[data-fill]").forEach(b => b.onclick = () => { $("#txt").value = b.dataset.fill; $("#txt").focus(); });
const closeDrawer = () => $("#drawer").hidden = true;
$$("[data-go]").forEach(b => b.onclick = () => {
  const go = b.dataset.go; $$("[data-go]").forEach(a => a.classList.toggle("on", a.dataset.go === go)); closeDrawer();
  if (go === "home") return window.scrollTo({ top: 0, behavior: "smooth" });
  const el = document.getElementById(go); if (el) el.scrollIntoView({ behavior: "smooth", block: "start" });
});
$$(".drawer [data-cmd], .bnav [data-cmd]").forEach(b => b.addEventListener("click", closeDrawer));
$("#mMenu").onclick = $("#mMore").onclick = () => $("#drawer").hidden = false;
$("#dClose").onclick = closeDrawer; $("#drawer").onclick = e => { if (e.target.id === "drawer") closeDrawer(); };
// ---------- P3 notification center ----------
var nUnread = 0;
async function loadNotifs(render) {
  let d; try { d = await api("/api/notifications?limit=50"); } catch { return; }
  nUnread = d.unread; const bc = $("#bellCount"); if (bc) { bc.hidden = !nUnread; bc.textContent = nUnread; }
  $("#mBellDot").hidden = !nUnread && $("#mBellDot").hidden;
  if (nUnread) $("#mBellDot").hidden = false;
  if (!render) return;
  $("#ncList").innerHTML = d.notifications.length ? d.notifications.map(n => '<li class="' + (n.read ? "" : "unread") + '"><b>' + esc(n.title) + '</b> <small>' +
    esc(new Date(n.created).toLocaleString()) + '</small>' + (n.body ? '<div class="nb">' + esc(n.body) + '</div>' : '') + '</li>').join("") : '<li class="empty">Koi notification nahi</li>';
}
async function openNC() { $("#nc").hidden = false; await loadNotifs(true); if (nUnread) { await api("/api/notifications/read", { all: true }); loadNotifs(false); } }
$("#mBell").onclick = openNC; if ($("#bellNav")) $("#bellNav").onclick = openNC;
$("#ncClose").onclick = () => $("#nc").hidden = true; $("#nc").onclick = e => { if (e.target.id === "nc") $("#nc").hidden = true; };
$("#ncAll").onclick = async () => { await api("/api/notifications/read", { all: true }); loadNotifs(true); };
setInterval(() => loadNotifs(!$("#nc").hidden), 30000);
if (/bell=1/.test(location.search)) setTimeout(openNC, 800);

// settings: channels + push on this device
async function loadNSet() { try { const s = await api("/api/notify-settings"); $("#nEmail").checked = s.email; $("#nWa").checked = s.whatsapp;
  $("#nEmail").disabled = !s.available.email; $("#nWa").disabled = !s.available.whatsapp; } catch {} }
$("#nEmail").onchange = async () => { if ($("#nEmail").checked && !confirm("Titan notifications aap ke APNE Gmail par bhi bhejega (kisi aur ko nahi). ON karein?")) { $("#nEmail").checked = false; return; } await api("/api/notify-settings", { email: $("#nEmail").checked }); };
$("#nWa").onchange = () => api("/api/notify-settings", { whatsapp: $("#nWa").checked });
$("#nTest").onclick = async () => { const r = await api("/api/notify-test", {}); toastMsg("Bheji gayi: " + r.sent.join(", ")); loadNotifs(false); };
function toastMsg(t) { if (typeof add === "function") add(t, "ai"); else alert(t); }
const b64u = s => { const p = "=".repeat((4 - s.length % 4) % 4), b = atob((s + p).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(b, c => c.charCodeAt(0)); };
let swReg = null;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").then(r => { swReg = r; return r.pushManager?.getSubscription(); }).then(s => { if (s) $("#pushBtn").textContent = "📱 Push is device par ON ✓"; }).catch(() => {});
$("#pushBtn").onclick = async () => {
  try {
    if (!swReg || !("PushManager" in window)) return toastMsg("Ye browser push support nahi karta. iPhone par pehle Titan ko 'Add to Home Screen' karein, phir wahan se kholein.");
    if (await Notification.requestPermission() !== "granted") return toastMsg("Notification ki ijazat nahi mili. Browser settings mein allow karein.");
    const { publicKey } = await api("/api/push/key");
    const sub = (await swReg.pushManager.getSubscription()) || await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(publicKey) });
    await api("/api/push/subscribe", sub.toJSON()); $("#pushBtn").textContent = "📱 Push is device par ON ✓"; toastMsg("Push ON ho gaya. Ab 'Test notification' dabayein.");
  } catch (e) { toastMsg("Push ON nahi hua: " + e.message); }
};
loadNSet(); loadNotifs(false);
async function quickNote() { const t = await askText("📝 Note likhein"); if (t?.trim()) { await api("/api/notes", { text: t.trim() }); refresh(); } }
$("#qNote").onclick = quickNote; $("#addNote").onclick = quickNote; $("#addNote2").onclick = quickNote;
$("#addTask").onclick = async () => { const t = await askText("✅ Naya kaam"); if (t?.trim()) { await api("/api/tasks", { title: t.trim() }); refresh(); } };

// ---------- sound wave animation ----------
const cv = $("#wave"), cx = cv.getContext("2d"); let ph = 0;
function wave() {
  const w = cv.width = cv.clientWidth * devicePixelRatio, h = cv.height = cv.clientHeight * devicePixelRatio;
  const col = getComputedStyle(document.body).getPropertyValue("--cy").trim();
  const act = orb.className === "listening" ? 1 : speaking ? .85 : orb.className === "thinking" ? .45 : .12;
  ph += .08; cx.clearRect(0, 0, w, h); cx.fillStyle = col; const mid = h / 2, gap = h * .55, bars = 26, bw = Math.max(2, w / 260);
  for (const side of [-1, 1]) for (let i = 0; i < bars; i++) {
    const x = w / 2 + side * (gap + i * bw * 3.2); if (x < 0 || x > w) continue;
    const fall = 1 - i / bars, amp = (Math.sin(ph * 1.7 + i * .9) * .5 + .5) * (Math.sin(ph * .6 + i * .35) * .5 + .5);
    const bh = Math.max(2, h * .42 * fall * (act * amp + .04));
    cx.globalAlpha = .25 + .75 * fall; cx.fillRect(x - bw / 2, mid - bh, bw, bh * 2);
  }
  requestAnimationFrame(wave);
}
wave();

// reminders in app (when WhatsApp is not set up)
if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
setInterval(async () => { try { const { due } = await api("/api/due"); for (const r of due) { add("⏰ Reminder: " + r.text, "ai"); speak("Reminder: " + r.text); if (Notification.permission === "granted") new Notification("Titan", { body: r.text }); refresh(); } } catch {} }, 30000);
