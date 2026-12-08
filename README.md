# TITAN - Personal Voice AI Assistant

"Titan" bolein, sawal poochein, kaam karwayein. Phone, laptop, kahin se bhi.

## Kya kar sakta hai
- Awaz se baat (Urdu / English), jawab bol kar deta hai
- "Titan" wake word (hands-free mode, Chrome mein)
- Notes yaad rakhna (second brain)
- Tasks (to-do list) aur reminders
- Internet search
- Password se protected

## Cloud par lagana (Render, free)
1. https://aistudio.google.com se **Gemini API key** banayein (free). Render mein naam: GEMINI_API_KEY
   (Chahein to Gemini ki jagah ANTHROPIC_API_KEY bhi daal sakte hain, wo paid hai.)
2. https://render.com par GitHub se login karein
3. New -> Blueprint -> ye repo chunein (render.yaml khud setup kar dega)
4. Ye 2 cheezein bharein:
   - GEMINI_API_KEY = aap ki Gemini key
   - APP_PASSWORD = koi mazboot password
5. Deploy. Jo link mile (jaise https://titan-xxxx.onrender.com) woh phone par Chrome mein kholein
6. Chrome menu -> "Add to Home screen" -> ab ye app ki tarah chalega

## Zaroori baatein
- Render free plan 15 minute khali rehne par so jata hai, pehli baat par ~30 second lagte hain.
- Free plan par notes server restart par mit sakte hain. Hamesha ke liye: Render ka paid disk lagayein aur DATA_DIR=/var/data set karein.

## Gmail + Google Calendar jorna
1. https://console.cloud.google.com par naya project banayein ("titan").
2. APIs & Services -> Library: **Gmail API** aur **Google Calendar API** dono Enable karein.
3. OAuth consent screen (Google Auth Platform): User type **External**, app name "Titan", apna email. Audience mein apna Gmail **Test user** add karein. Phir **Publish app** (In production) karein, warna login har 7 din baad expire hoga.
4. Credentials -> Create credentials -> **OAuth client ID** -> Web application.
   Authorized redirect URI: `https://AAP-KA-RENDER-LINK/auth/google/callback`
5. Render -> titan -> Environment mein daalein:
   - GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET (step 4 se)
   - BASE_URL = `https://AAP-KA-RENDER-LINK` (aakhir mein / nahi)
6. Titan kholein -> **Connect Google** -> apna account chunein. "Google hasn't verified this app" aaye to Advanced -> Go to Titan.
7. Jo GOOGLE_REFRESH_TOKEN dikhe, usay Render Environment mein save karein (warna restart par connection chala jayega).

Titan email bhejne aur event delete karne se pehle hamesha aap se haan poochega.

## Yaadasht hamesha ke liye (Upstash, free)
1. https://upstash.com par account banayein -> Create Database (Redis), region kisi qareeb wala.
2. Database page par **REST API** section se copy karein:
   - UPSTASH_REDIS_REST_URL
   - UPSTASH_REDIS_REST_TOKEN
3. Dono Render -> titan -> Environment mein daalein. Ab notes/tasks/reminders restart par nahi mitenge.

## Titan ko jagaye rakhna (cron-job.org, free)
Render free plan 15 minute baad so jata hai, phir reminders aur briefing nahi jate.
1. https://cron-job.org par free account banayein.
2. Create cronjob -> URL: `https://aap-ka-render-link/health` -> Every 10 minutes -> Save.
Ab Titan hamesha jaagta rahega. (Render free plan mahine ke 750 ghante deta hai, ek service ke liye kaafi.)

## Subah ki briefing (WhatsApp)
Har roz BRIEFING_TIME (default 08:00, Pakistan time) par WhatsApp par aaj ki meetings, ahem emails aur tasks aayenge.
Waqt badalna ho to Render mein BRIEFING_TIME badlein (jaise 07:30). Band karna ho to `off` likhein.

## OfficeFlow (apna office software) jorna
Render -> titan -> Environment mein:
- OFFICEFLOW_URL = aap ke OfficeFlow ka link (aakhir mein / nahi)
- OFFICEFLOW_EMAIL = OfficeFlow login email
- OFFICEFLOW_PASSWORD = OfficeFlow password
Titan isi account ki taraf se kaam karega (tasks, meetings, attendance, approvals).
Ghalat password par Titan sirf 1 dafa koshish karke 10 minute ruk jata hai, taake OfficeFlow account lock na ho.

## ChatGPT connector (MCP)
1. Render → titan → Environment: `MCP_SECRET` = koi bhi 32+ huroof ka random lafz (kisi ko na dikhayein).
2. Connector URL: `https://<aap-ka-titan>.onrender.com/mcp/<MCP_SECRET>`
3. ChatGPT → Settings → Apps/Connectors (ya Plugins) → Create/Add → URL paste → Authentication: None.
Note: custom connector sirf un ChatGPT plans par milta hai jin mein ye option ho (Go par shayad nahi).
