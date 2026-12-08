// Google Gemini (free tier) as Titan's brain, with function calling
const KEY = process.env.GEMINI_API_KEY;
let model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const BASE = "https://generativelanguage.googleapis.com/v1beta";

export const geminiReady = () => !!KEY;

function toDecl(t) {
  const d = { name: t.name, description: t.description };
  const props = t.input_schema?.properties || {};
  if (Object.keys(props).length) d.parameters = { type: "object", properties: props, required: t.input_schema.required || [] };
  return d;
}

// If the chosen model is gone, pick an available "flash" model automatically
async function pickModel(skip = new Set()) {
  const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": KEY } });
  const j = await r.json();
  const ok = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => m.name.replace("models/", ""));
  const ver = n => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
  const clean = ok.filter(n => /flash/.test(n) && !/image|tts|live|audio|exp|embedding/.test(n) && n !== model && !skip.has(n))
                  .sort((a, b) => ver(b) - ver(a) || (/preview/.test(a) ? 1 : 0) - (/preview/.test(b) ? 1 : 0));
  const best = clean[0] || ok.find(n => n !== model && !skip.has(n));
  if (!best) throw new Error("Koi Gemini model nahi mila: " + (j.error?.message || ""));
  console.log("Gemini model:", best); return best;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));
const busyErr = (st, m) => st === 503 || st === 500 || /high demand|overloaded|unavailable|try again/i.test(m);

async function call(contents, system, tools) {
  const tried = new Set();
  for (let attempt = 0; attempt < 5; attempt++) {
    const r = await fetch(`${BASE}/models/${model}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents,
        tools: [{ functionDeclarations: tools.filter(t => t.input_schema).map(toDecl) }] })
    });
    const j = await r.json().catch(() => ({}));
    if (r.ok) return j;
    const msg = j.error?.message || "";
    if (r.status === 404 || /no longer available|not found|not supported|deprecated/i.test(msg)) { tried.add(model); model = await pickModel(tried); continue; }
    if (busyErr(r.status, msg)) {
      if (attempt < 1) { await sleep(1000); continue; }   // same model, wait and retry
      tried.add(model); try { model = await pickModel(tried); continue; } catch {} // then try another model
      throw new Error("Google ka AI is waqt busy hai, 1 minute baad dobara poochein.");
    }
    if (r.status === 429) throw new Error("Gemini ki free hadd poori ho gayi, thori der baad koshish karein.");
    throw new Error(msg || "Gemini error");
  }
  throw new Error("Google ka AI is waqt busy hai, 1 minute baad dobara poochein.");
}

// history: [{role:"user"|"assistant", content:string}] -> reply text
export async function geminiChat(history, userText, system, tools, runTool) {
  const contents = history.map(m => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: String(m.content) }] }));
  contents.push({ role: "user", parts: [{ text: userText }] });
  for (let i = 0; i < 8; i++) {
    const j = await call(contents, system, tools);
    const content = j.candidates?.[0]?.content;
    if (!content?.parts) return "Maaf kijiye, jawab nahi mil saka.";
    contents.push(content); // keep as-is (includes thought signatures)
    const calls = content.parts.filter(p => p.functionCall);
    if (!calls.length) return content.parts.filter(p => p.text && !p.thought).map(p => p.text).join(" ").trim();
    const parts = [];
    for (const c of calls) parts.push({ functionResponse: { name: c.functionCall.name, response: { result: await runTool(c.functionCall.name, c.functionCall.args || {}) } } });
    contents.push({ role: "user", parts });
  }
  return "Maaf kijiye, ye kaam mukammal nahi ho saka.";
}

// ---------- Gemini text-to-speech (natural voice) ----------
let ttsModel = process.env.GEMINI_TTS_MODEL || "";
async function pickTts() {
  const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": KEY } });
  const j = await r.json();
  const names = (j.models || []).map(m => m.name.replace("models/", "")).filter(n => /tts/.test(n));
  const ver = n => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
  names.sort((a, b) => (/flash/.test(b) - /flash/.test(a)) || ver(b) - ver(a));
  if (!names.length) throw new Error("Koi Gemini TTS model nahi mila");
  console.log("Gemini TTS model:", names[0]); return names[0];
}
function wav(pcm, rate = 24000) {
  const h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVE", 8); h.write("fmt ", 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
export async function geminiTts(text, voice = "Kore") {
  if (!KEY) throw new Error("GEMINI_API_KEY nahi hai");
  if (!ttsModel) ttsModel = await pickTts();
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(`${BASE}/models/${ttsModel}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ contents: [{ parts: [{ text: "Say this naturally and warmly: " + text }] }],
        generationConfig: { responseModalities: ["AUDIO"], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } } })
    });
    const j = await r.json();
    if (r.ok) {
      const part = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData?.data);
      if (!part) throw new Error("Awaz nahi mili");
      const rate = +((part.inlineData.mimeType || "").match(/rate=(\d+)/) || [])[1] || 24000;
      return wav(Buffer.from(part.inlineData.data, "base64"), rate);
    }
    if (attempt === 0 && (r.status === 404 || /no longer available|not found|not supported/i.test(j.error?.message || ""))) { ttsModel = await pickTts(); continue; }
    throw new Error(r.status === 429 ? "Awaz ki free hadd poori" : (j.error?.message || "TTS error"));
  }
}

// Live internet search via Gemini's Google Search grounding
export async function geminiSearch(query) {
  const r = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: query }] }], tools: [{ google_search: {} }] })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Gemini search error ${r.status}`);
  return (j.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("").trim() || "Internet par kuch nahi mila.";
}

// P4: Google-grounded search that also returns the source links.
export async function geminiSearchSources(query) {
  const r = await fetch(`${BASE}/models/${model}:generateContent`, {
    method: "POST", headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
    body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: query }] }], tools: [{ google_search: {} }] })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `Gemini search error ${r.status}`);
  const c = j.candidates?.[0] || {};
  const sources = (c.groundingMetadata?.groundingChunks || []).map(x => x.web).filter(w => w?.uri).map(w => ({ url: w.uri, title: w.title || "" }));
  return { text: (c.content?.parts || []).map(p => p.text || "").join("").trim(), sources, engine: "gemini" };
}
