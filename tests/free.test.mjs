// Free mode: brain, search and voice must avoid OpenAI when ON
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : i); if (!c) fail++; };
const j = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => ({})) }; };
const tok = (await j("/api/login", { password: "secret123" })).j.token;
ok("default brain ChatGPT", (await j("/api/chat", { text: "kaise ho" }, tok)).j.brain === "ChatGPT");
ok("settings requires login", (await j("/api/settings", { freeMode: true })).s === 401);
ok("free mode ON", (await j("/api/settings", { freeMode: true }, tok)).j.freeMode === true);
ok("free chat uses Gemini", (await j("/api/chat", { text: "kaise ho" }, tok)).j.brain === "Gemini");
ok("dashboard shows free mode", /free mode/.test((await j("/api/dashboard", null, tok)).j.status.brain));
const t = await fetch(B + "/api/tts", { method: "POST", headers: { "content-type": "application/json", "x-titan-token": tok }, body: JSON.stringify({ text: "salam", voice: "oa:onyx" }) });
ok("free voice does not return OpenAI mp3", t.headers.get("content-type") !== "audio/mpeg");
const fj = (await j("/api/research", { name: "Free job", topic: "road tenders" }, tok)).j.created;
const fr = (await j(`/api/research/${fj.id}/run`, { wait: true }, tok)).j;
const frep = (await j(`/api/research/report/${fr.report_id}`, null, tok)).j.report || "";
ok("free research uses Gemini, not OpenAI", /Engine: gemini/.test(frep) && /tenders\.test\/t2/.test(frep), fr);
ok("free mode OFF -> ChatGPT again", (await j("/api/settings", { freeMode: false }, tok)).j.freeMode === false && (await j("/api/chat", { text: "kaise ho" }, tok)).j.brain === "ChatGPT");
console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
