const { chromium, devices } = require('playwright');
const SHOTS = require('os').tmpdir() + '/titan-ui-'; const path = n => SHOTS + n;
(async () => {
  const b = await chromium.launch(); const issues = [];
  const runs = [["desktop", { viewport: { width: 1440, height: 900 } }], ["iphone", devices["iPhone 13"]], ["android", devices["Pixel 7"]], ["small", { viewport: { width: 360, height: 640 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 }]];
  for (const [name, opt] of runs) {
    const ctx = await b.newContext(opt); const p = await ctx.newPage();
    p.on("pageerror", e => issues.push(`${name} JS error: ${e.message}`));
    p.on("console", m => { if (m.type() === "error" && !/favicon/.test(m.text())) issues.push(`${name} console: ${m.text()}`); });
    p.on("dialog", d => { issues.push(`${name}: native popup: ${d.message()}`); d.dismiss(); });
    const ov = async tag => { const v = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth); if (v > 2) issues.push(`${name}: ${tag} page wider than screen by ${v}px`); };
    await p.goto("http://localhost:3999/"); await p.waitForTimeout(600);
    if (!await p.isVisible("#login")) issues.push(name + ": login not shown");
    await ov("login"); await p.screenshot({ path: path(`${name}-1login.png`) });
    await p.fill("#lgPass", "wrong"); await p.click("#lgBtn"); await p.waitForTimeout(500);
    if (!(await p.textContent("#lgMsg")).trim()) issues.push(name + ": no error for wrong password");
    await p.fill("#lgPass", "secret123"); await p.check("#lgRemember").catch(() => {}); await p.click("#lgBtn"); await p.waitForTimeout(1000);
    if (await p.isVisible("#login")) issues.push(name + ": login did not close");
    await ov("home"); await p.screenshot({ path: path(`${name}-2home.png`) });
    await p.fill("#txt", "kaise ho"); await p.press("#txt", "Enter"); await p.waitForTimeout(1500);
    if (!/Main theek hoon/.test(await p.textContent("#log"))) issues.push(name + ": chat reply missing");
    if (!/ChatGPT/.test(await p.textContent("#status"))) issues.push(name + ": status lacks brain: " + await p.textContent("#status"));
    await p.fill("#txt", "slow jawab"); await p.press("#txt", "Enter"); await p.waitForTimeout(1300);
    if (!await p.$(".msg.live")) issues.push(name + ": no live progress bubble");
    await p.screenshot({ path: path(`${name}-3progress.png`) });
    await p.waitForTimeout(2500); if (await p.$(".msg.live")) issues.push(name + ": progress bubble stuck");
    await p.fill("#txt", "task bana do"); await p.press("#txt", "Enter"); await p.waitForTimeout(1800);
    if (!/Report/.test(await p.textContent("#taskList").catch(() => ""))) issues.push(name + ": new task not shown in task list");
    await p.fill("#txt", "note kar lo"); await p.press("#txt", "Enter"); await p.waitForTimeout(1800);
    if (!/Ali/.test((await p.textContent("#noteList").catch(() => "")) + (await p.textContent("#noteList2").catch(() => "")))) issues.push(name + ": new note not shown in notes");
    for (const btn of ["#addTask", "#addNote", "#addNote2"]) { const e = await p.$(btn); if (e && await e.isVisible()) { await e.click(); await p.waitForTimeout(300); if (!await p.isVisible("#dlg")) issues.push(`${name}: ${btn} dialog not open`); else { await p.fill("#dlgIn", "UI " + btn); await p.press("#dlgIn", "Enter"); await p.waitForTimeout(800); } } }
    const off = await p.evaluate(() => [...document.querySelectorAll("button,a,input,select")].filter(e => e.offsetParent && getComputedStyle(e).visibility !== "hidden").map(e => { const r = e.getBoundingClientRect(); return { t: (e.textContent || e.id || e.name).trim().slice(0, 20), right: Math.round(r.right), left: Math.round(r.left) }; }).filter(x => x.right > innerWidth + 1 || x.left < -1));
    if (off.length) issues.push(`${name}: off-screen: ${JSON.stringify(off.slice(0, 8))}`);
    await p.screenshot({ path: path(`${name}-4full.png`), fullPage: true });
    if (name !== "desktop") {
      if (!await p.isVisible("#mMenu")) issues.push(name + ": menu button hidden");
      await p.click("#mMenu"); await p.waitForTimeout(400); await p.screenshot({ path: path(`${name}-5drawer.png`) });
      const dOpen = await p.evaluate(() => { const r = document.querySelector("#drawer").getBoundingClientRect(); return r.right > 50 && r.left < innerWidth; }); if (!dOpen) issues.push(name + ": drawer did not open");
      await p.click("#dClose").catch(() => issues.push(name + ": drawer close not clickable")); await p.waitForTimeout(400);
      const nav = await p.$$(".bnav > *"); if (!nav.length) issues.push(name + ": no bottom nav");
      for (const n of nav) { const t = (await n.textContent()).trim() || "icon"; try { await n.click({ timeout: 2000 }); } catch { issues.push(`${name}: bottom '${t}' not clickable`); }
        await p.waitForTimeout(400); await ov("nav " + t); await p.screenshot({ path: path(`${name}-6nav-${t.replace(/\W/g, "")}.png`) });
        if (await p.isVisible("#dlg")) await p.click("#dlgNo"); const dc = await p.$("#dClose"); if (dc && await dc.isVisible()) await dc.click(); }
      const tb = await p.evaluate(() => { const i = document.querySelector("#txt").getBoundingClientRect(), n = document.querySelector(".bnav")?.getBoundingClientRect(); return n ? i.bottom > n.top && i.top < n.bottom : false; }); if (tb) issues.push(name + ": input bar hidden behind bottom nav");
    }
    await p.reload(); await p.waitForTimeout(800); if (await p.isVisible("#login")) issues.push(name + ": login lost after reload");
    await ctx.close();
  }
  console.log(issues.length ? [...new Set(issues)].join("\n") : "NO UI ISSUES"); await b.close();
})();
