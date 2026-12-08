// Sign-in: email + password -> session token (only a SHA-256 hash is stored). Behaviour unchanged from v1.
import crypto from "crypto";
import { load, save } from "./store.js";
import { audit } from "./audit.js";

const PASSWORD = process.env.APP_PASSWORD || "";
const APP_EMAIL = (process.env.APP_EMAIL || "").trim().toLowerCase();
const sha = s => crypto.createHash("sha256").update(String(s)).digest("hex");
const same = (a, b) => { const x = Buffer.from(sha(a)), y = Buffer.from(sha(b)); return crypto.timingSafeEqual(x, y); };
const fails = new Map(); // ip -> { n, until }
// Render's proxy appends the real client IP at the END; earlier entries can be faked by the caller
const ipOf = req => (req.get("x-forwarded-for") || req.ip || "").split(",").pop().trim();
function validSession(tok) {
  if (!tok) return false;
  const db = load(); const h = sha(tok);
  return (db.sessions || []).some(s => s.h === h && s.exp > Date.now());
}
const authed = req => !PASSWORD || validSession(req.get("x-titan-token") || req.query.t) || (req.get("x-titan-password") && same(req.get("x-titan-password"), PASSWORD));

export function mountAuth(app) {
app.post("/api/login", (req, res) => {
  const ip = ipOf(req), f = fails.get(ip) || { n: 0, until: 0 };
  if (f.until > Date.now()) return res.status(429).json({ error: `Bohat ghalat koshishein. ${Math.ceil((f.until - Date.now()) / 60000)} minute baad try karein.` });
  const email = String(req.body.email || "").trim().toLowerCase(), password = String(req.body.password || "");
  const ok = PASSWORD && same(password, PASSWORD) && (!APP_EMAIL || email === APP_EMAIL);
  if (!ok) {
    f.n++; if (f.n >= 5) { f.until = Date.now() + 5 * 60000; f.n = 0; } fails.set(ip, f);
    audit({ type: "login", ok: false, error: "wrong password" + (f.until > Date.now() ? " (locked)" : "") });
    return res.status(401).json({ error: "Email ya password ghalat hai" });
  }
  fails.delete(ip); audit({ type: "login", ok: true });
  const token = crypto.randomBytes(32).toString("hex"), days = req.body.remember ? 30 : 1;
  const db = load(); db.sessions = (db.sessions || []).filter(s => s.exp > Date.now()).slice(-9);
  db.sessions.push({ h: sha(token), exp: Date.now() + days * 864e5 }); save(db);
  res.json({ token, days });
});
app.post("/api/logout", (req, res) => {
  const h = sha(req.get("x-titan-token") || ""); const db = load();
  db.sessions = (db.sessions || []).filter(s => s.h !== h); save(db); res.json({ ok: true });
});
app.get("/api/me", (req, res) => res.json({ needLogin: !!PASSWORD && !authed(req), emailRequired: !!APP_EMAIL }));

app.use("/api", (req, res, next) => {
  if (!authed(req)) return res.status(401).json({ error: "Login zaroori hai" });
  next();
});
}
export { authed, PASSWORD };
