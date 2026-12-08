// Free mode: when ON, Titan uses only free services (Gemini brain/search/voice, browser voice), never OpenAI.
// ON if env FREE_MODE=1, or if the owner switched it on in Settings (stored in db.meta.freeMode).
import { load, save } from "./store.js";
export const freeMode = () => process.env.FREE_MODE === "1" || !!load().meta?.freeMode;
export function setFreeMode(on) { const db = load(); db.meta = db.meta || {}; db.meta.freeMode = !!on; save(db); }
