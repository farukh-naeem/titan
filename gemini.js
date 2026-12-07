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
async function pickModel() {
  const r = await fetch(`${BASE}/models?pageSize=200`, { headers: { "x-goog-api-key": KEY } });
  const j = await r.json();
  const ok = (j.models || []).filter(m => (m.supportedGenerationMethods || []).includes("generateContent")).map(m => m.name.replace("models/", ""));
  const ver = n => parseFloat((n.match(/gemini-([\d.]+)/) || [])[1] || 0);
  const clean = ok.filter(n => /flash/.test(n) && !/image|tts|live|audio|exp|embedding/.test(n) && n !== model)
                  .sort((a, b) => ver(b) - ver(a) || (/preview/.test(a) ? 1 : 0) - (/preview/.test(b) ? 1 : 0));
  const best = clean[0] || ok.find(n => n !== model);
  if (!best) throw new Error("Koi Gemini model nahi mila: " + (j.error?.message || ""));
  console.log("Gemini model:", best); return best;
}

async function call(contents, system, tools) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const r = await fetch(`${BASE}/models/${model}:generateContent`, {
      method: "POST", headers: { "x-goog-api-key": KEY, "content-type": "application/json" },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents,
        tools: [{ functionDeclarations: tools.filter(t => t.input_schema).map(toDecl) }] })
    });
    const j = await r.json();
    if (r.ok) return j;
    if (attempt === 0 && (r.status === 404 || /no longer available|not found|not supported|deprecated/i.test(j.error?.message || ""))) { model = await pickModel(); continue; }
    if (r.status === 429) throw new Error("Gemini ki free hadd poori ho gayi, thori der baad koshish karein.");
    throw new Error(j.error?.message || "Gemini error");
  }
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
