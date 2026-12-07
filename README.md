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
1. https://console.anthropic.com se API key banayein (thora credit dalna hoga)
2. https://render.com par GitHub se login karein
3. New -> Blueprint -> ye repo chunein (render.yaml khud setup kar dega)
4. Ye 2 cheezein bharein:
   - ANTHROPIC_API_KEY = aap ki key
   - APP_PASSWORD = koi mazboot password
5. Deploy. Jo link mile (jaise https://titan-xxxx.onrender.com) woh phone par Chrome mein kholein
6. Chrome menu -> "Add to Home screen" -> ab ye app ki tarah chalega

## Zaroori baatein
- Render free plan 15 minute khali rehne par so jata hai, pehli baat par ~30 second lagte hain.
- Free plan par notes server restart par mit sakte hain. Hamesha ke liye: Render ka paid disk lagayein aur DATA_DIR=/var/data set karein.
