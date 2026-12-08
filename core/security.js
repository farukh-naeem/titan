// P7: rate limits + security headers. In-memory (one server); limits reset on restart.
const hits = new Map(); // key -> [timestamps]
export const ipOf = req => (req.get("x-forwarded-for") || req.ip || "").split(",").pop().trim();
export function limit(name, max, windowMs = 60e3) {
  return (req, res, next) => {
    const k = name + ":" + ipOf(req), t = Date.now();
    const arr = (hits.get(k) || []).filter(x => x > t - windowMs); arr.push(t); hits.set(k, arr);
    if (hits.size > 5000) for (const [kk, v] of hits) if (!v.some(x => x > t - windowMs)) hits.delete(kk);
    if (arr.length > max) { res.set("Retry-After", String(Math.ceil(windowMs / 1000))); return res.status(429).json({ error: "Bohat zyada requests. Thori der baad koshish karein." }); }
    next();
  };
}
export function headers(req, res, next) {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer", "X-Frame-Options": "DENY",
    "Content-Security-Policy": "frame-ancestors 'none'; base-uri 'self'; object-src 'none'", "Permissions-Policy": "camera=(), geolocation=(self), microphone=(self)" });
  if (req.secure || req.get("x-forwarded-proto") === "https") res.set("Strict-Transport-Security", "max-age=15552000");
  next();
}
