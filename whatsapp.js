// WhatsApp via official Meta WhatsApp Cloud API
import crypto from "crypto";

const TOKEN = process.env.WA_TOKEN;                 // Meta access token
const PHONE_ID = process.env.WA_PHONE_NUMBER_ID;    // Titan's WhatsApp number id
const VERIFY = process.env.WA_VERIFY_TOKEN;         // any secret word you choose
const APP_SECRET = process.env.WA_APP_SECRET;       // Meta app secret (signature check)
const OWNER = (process.env.WA_OWNER_NUMBER || "").replace(/\D/g, ""); // your number, e.g. 923001234567
const VER = process.env.WA_API_VERSION || "v21.0";

export const waReady = () => !!(TOKEN && PHONE_ID && OWNER);
const digits = s => String(s || "").replace(/\D/g, "");

export async function waSend(to, text) {
  const r = await fetch(`https://graph.facebook.com/${VER}/${PHONE_ID}/messages`, {
    method: "POST", headers: { Authorization: "Bearer " + TOKEN, "content-type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", to: digits(to), type: "text", text: { body: String(text).slice(0, 4000) } })
  });
  const j = await r.json();
  if (!r.ok) throw new Error(j.error?.message || "WhatsApp send failed");
  return j;
}

export const waTools = [
  { name: "whatsapp_send", description: "Send a WhatsApp text message from Titan's number. Number with country code (e.g. 923001234567). WhatsApp only delivers free-form messages to people who messaged Titan's number in the last 24 hours. ONLY call after reading the exact number and message back to the user and getting a clear yes; then set confirmed=true.",
    input_schema: { type: "object", properties: { to: { type: "string" }, text: { type: "string" }, confirmed: { type: "boolean" } }, required: ["to", "text", "confirmed"] } }
];

export async function runWaTool(name, i) {
  if (!waReady()) return { error: "WhatsApp setup nahi hua." };
  if (!i.confirmed) return { error: "Pehle user se confirm karo." };
  const j = await waSend(i.to, i.text);
  return { sent: true, id: j.messages?.[0]?.id };
}

export function mountWhatsApp(app, chat) {
  // Meta webhook verification
  app.get("/webhook/whatsapp", (req, res) => {
    if (VERIFY && req.query["hub.mode"] === "subscribe" && req.query["hub.verify_token"] === VERIFY) return res.send(req.query["hub.challenge"]);
    res.sendStatus(403);
  });

  const seen = new Set();
  app.post("/webhook/whatsapp", (req, res) => {
    if (!APP_SECRET) { console.error("WhatsApp: WA_APP_SECRET set nahi, message rad kiya (security)"); return res.sendStatus(401); }
    {
      const sig = req.get("x-hub-signature-256") || "";
      const exp = "sha256=" + crypto.createHmac("sha256", APP_SECRET).update(req.rawBody || "").digest("hex");
      if (sig.length !== exp.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(exp))) return res.sendStatus(401);
    }
    res.sendStatus(200); // answer Meta fast, work after
    const msgs = (req.body.entry || []).flatMap(e => e.changes || []).flatMap(c => c.value?.messages || []);
    for (const m of msgs) {
      if (seen.has(m.id)) continue; seen.add(m.id); if (seen.size > 500) seen.clear();
      if (digits(m.from) !== OWNER) { console.log("WhatsApp: ignored message from non-owner"); continue; }
      (async () => {
        try {
          if (m.type !== "text") return waSend(OWNER, "Abhi sirf text message samajh sakta hoon. Likh kar bhejein.");
          const reply = await chat(m.text.body, "whatsapp");
          await waSend(OWNER, reply);
        } catch (e) { console.error("WhatsApp error:", e.message); try { await waSend(OWNER, "Error: " + e.message); } catch {} }
      })();
    }
  });
}
