// OpenAI out of credit -> Gemini answers; login lockout; empty message
const B = "http://localhost:3999"; let fail = 0; const ok = (n, c, i = "") => { console.log(c ? "PASS" : "FAIL", n, c ? "" : i); if (!c) fail++; };
const req = async (p, b, t) => { const r = await fetch(B + p, { method: b ? "POST" : "GET", headers: { "content-type": "application/json", "x-titan-token": t || "" }, body: b ? JSON.stringify(b) : undefined }); return { s: r.status, j: await r.json().catch(() => null) }; };
const tok = (await req("/api/login", { password: "secret123" })).j.token;
const r = await req("/api/chat", { text: "kaise ho" }, tok);
ok("OpenAI 429 -> Gemini answers", r.j.brain === "Gemini" && /credit/.test(r.j.fail), JSON.stringify(r.j));
ok("empty message -> 400", (await req("/api/chat", { text: "  " }, tok)).s === 400);
let s; for (let i = 0; i < 6; i++) s = (await req("/api/login", { password: "x" + i })).s;
ok("6 wrong passwords -> locked (429)", s === 429, s);
ok("correct password while locked -> still 429", (await req("/api/login", { password: "secret123" })).s === 429);
console.log(`\n${fail ? fail + " FAIL" : "all pass"}`); process.exit(fail ? 1 : 0);
