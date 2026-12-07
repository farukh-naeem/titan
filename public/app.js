const $ = s => document.querySelector(s);
const orb = $("#orb"), status = $("#status"), log = $("#log");
let pass = localStorage.getItem("titan_pass") || "";
const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
const WAKE = /\b(titan|ٹائٹن|टाइटन|taitan|tighten)\b/i;
let busy = false, rec = null, wakeOn = false;
const lbl = () => document.querySelector("#orb .label");
new MutationObserver(() => { const c = orb.className; if (lbl()) lbl().textContent = c === "listening" ? "LISTENING" : c === "thinking" ? "PROCESSING" : "ONLINE"; }).observe(orb, { attributes: true, attributeFilter: ["class"] });

$("#lang").value = localStorage.getItem("titan_lang") || "ur-PK";
$("#lang").onchange = e => localStorage.setItem("titan_lang", e.target.value);

function add(text, who) { const d = document.createElement("div"); d.className = "msg " + who; d.textContent = text; log.appendChild(d); d.scrollIntoView({ behavior: "smooth" }); }

async function api(path, body) {
  const r = await fetch(path, { method: body ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-password": pass }, body: body ? JSON.stringify(body) : undefined });
  if (r.status === 401) { pass = prompt("Titan password:") || ""; localStorage.setItem("titan_pass", pass); return api(path, body); }
  const j = await r.json(); if (!r.ok) throw new Error(j.error || "Error"); return j;
}

function speak(text) {
  return new Promise(res => {
    if (!window.speechSynthesis) return res();
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const lang = $("#lang").value;
    const v = speechSynthesis.getVoices().find(v => v.lang.startsWith(lang.split("-")[0]));
    if (v) u.voice = v; u.lang = v ? v.lang : lang;
    u.onend = u.onerror = res; speechSynthesis.speak(u);
  });
}

async function ask(text) {
  text = text.trim(); if (!text || busy) return;
  busy = true; stopRec(); add(text, "me");
  orb.className = "thinking"; status.textContent = "Titan soch raha hai...";
  try { const { reply } = await api("/api/chat", { text }); add(reply, "ai"); status.textContent = "Bol raha hai..."; await speak(reply); }
  catch (e) { add("Error: " + e.message, "ai"); }
  busy = false; orb.className = ""; status.textContent = wakeOn ? 'Sun raha hai... "Titan" bolein' : "Orb dabayein ya likhein";
  if (wakeOn) startWake();
}

function stopRec() { if (rec) { rec.onend = null; try { rec.abort(); } catch {} rec = null; } }

function listenOnce() {
  if (!SR) return alert("Is browser mein voice nahi chalti. Chrome use karein.");
  stopRec(); speechSynthesis.cancel();
  rec = new SR(); rec.lang = $("#lang").value; rec.interimResults = true;
  let final = "";
  orb.className = "listening"; status.textContent = "Boliye...";
  rec.onresult = e => { final = [...e.results].map(r => r[0].transcript).join(" "); status.textContent = final; };
  rec.onend = () => { rec = null; orb.className = ""; if (final) ask(final.replace(WAKE, "").trim() || final); else { status.textContent = "Kuch suna nahi"; if (wakeOn) startWake(); } };
  rec.start();
}

function startWake() {
  if (!SR || busy) return; stopRec();
  rec = new SR(); rec.lang = $("#lang").value; rec.continuous = true; rec.interimResults = false;
  rec.onresult = e => {
    const t = e.results[e.results.length - 1][0].transcript;
    if (WAKE.test(t)) {
      const rest = t.split(WAKE).pop().trim();
      if (rest.length > 3) ask(rest);
      else { stopRec(); speak("Ji?").then(listenOnce); }
    }
  };
  rec.onend = () => { if (wakeOn && !busy) setTimeout(startWake, 300); };
  try { rec.start(); } catch {}
}

orb.onclick = listenOnce;
$("#wake").onchange = e => { wakeOn = e.target.checked; if (wakeOn) { startWake(); status.textContent = 'Sun raha hai... "Titan" bolein'; } else { stopRec(); status.textContent = "Orb dabayein ya likhein"; } };
$("#f").onsubmit = e => { e.preventDefault(); const t = $("#txt").value; $("#txt").value = ""; ask(t); };
$("#clear").onclick = async () => { await api("/api/reset-chat", {}); log.innerHTML = ""; };

if ("Notification" in window && Notification.permission === "default") Notification.requestPermission();
setInterval(async () => {
  try { const { due } = await api("/api/due"); for (const r of due) { add("Reminder: " + r.text, "ai"); speak("Reminder: " + r.text); if (Notification.permission === "granted") new Notification("Titan", { body: r.text }); } } catch {}
}, 30000);

// Google connect button
api("/api/status").then(s => {
  const b = $("#gbtn");
  if (!s.google) { b.style.display = ""; b.onclick = () => location.href = "/auth/google?p=" + encodeURIComponent(pass); }
}).catch(() => {});
