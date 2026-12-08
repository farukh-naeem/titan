// OpenAI (ChatGPT API) as Titan's brain, with function calling. Gemini stays as backup.
const KEY = process.env.OPENAI_API_KEY;
const MODEL = process.env.OPENAI_MODEL || "gpt-5.4-nano";
export const openaiReady = () => !!KEY;

const toTool = t => ({ type: "function", function: { name: t.name, description: t.description,
  parameters: Object.keys(t.input_schema?.properties || {}).length ? t.input_schema : { type: "object", properties: {} } } });

export async function openaiChat(history, userText, system, tools, runTool) {
  const messages = [{ role: "system", content: system },
    ...history.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content) })),
    { role: "user", content: userText }];
  const fns = tools.filter(t => t.input_schema).map(toTool);
  for (let i = 0; i < 8; i++) {
    const r = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST", headers: { Authorization: "Bearer " + KEY, "content-type": "application/json" },
      body: JSON.stringify({ model: MODEL, messages, tools: fns })
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) {
      const msg = j.error?.message || `OpenAI error ${r.status}`;
      const e = new Error(r.status === 429 ? "OpenAI ki hadd ya credit khatam: " + msg : msg); e.status = r.status; throw e;
    }
    const m = j.choices?.[0]?.message; if (!m) throw new Error("OpenAI se jawab nahi aaya");
    messages.push(m);
    if (!m.tool_calls?.length) return (m.content || "").trim();
    for (const c of m.tool_calls) {
      let args = {}; try { args = JSON.parse(c.function.arguments || "{}"); } catch {}
      messages.push({ role: "tool", tool_call_id: c.id, content: JSON.stringify(await runTool(c.function.name, args)) });
    }
  }
  return "Maaf kijiye, ye kaam mukammal nahi ho saka.";
}

// ChatGPT voice (OpenAI text-to-speech) -> mp3 bytes
export async function openaiTts(text, voice = "onyx") {
  const r = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST", headers: { Authorization: "Bearer " + KEY, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts", voice, input: text, response_format: "mp3",
      instructions: "Speak in natural, warm Pakistani Urdu (the text is Roman Urdu). Friendly, clear, medium pace, like a helpful personal assistant." })
  });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message || `OpenAI voice error ${r.status}`); }
  return Buffer.from(await r.arrayBuffer());
}

// Live internet search via OpenAI Responses API (built-in web_search tool)
export async function openaiSearch(query) {
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", headers: { Authorization: "Bearer " + KEY, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.OPENAI_SEARCH_MODEL || "gpt-5.4-mini", tools: [{ type: "web_search" }], input: query })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `OpenAI search error ${r.status}`);
  const text = (j.output || []).filter(o => o.type === "message").flatMap(o => o.content || [])
    .filter(c => c.type === "output_text").map(c => c.text).join("\n").trim();
  return text || "Internet par kuch nahi mila.";
}

// P4: same web search, but also returns the cited sources (url + title) for the research engine.
export async function openaiSearchSources(query) {
  const r = await fetch("https://api.openai.com/v1/responses", {
    method: "POST", headers: { Authorization: "Bearer " + KEY, "content-type": "application/json" },
    body: JSON.stringify({ model: process.env.OPENAI_SEARCH_MODEL || "gpt-5.4-mini", tools: [{ type: "web_search" }], input: query })
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error?.message || `OpenAI search error ${r.status}`);
  const parts = (j.output || []).filter(o => o.type === "message").flatMap(o => o.content || []).filter(c => c.type === "output_text");
  const sources = parts.flatMap(c => c.annotations || []).filter(a => a.type === "url_citation" && a.url).map(a => ({ url: a.url, title: a.title || "" }));
  return { text: parts.map(c => c.text).join("\n").trim(), sources, engine: "openai" };
}
