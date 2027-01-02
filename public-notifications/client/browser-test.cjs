// Requires optional Playwright and Chromium locally; no network calls.
const assert=require("node:assert/strict"),{chromium}=require("playwright"),http=require("node:http"),fs=require("node:fs"),path=require("node:path");
(async()=>{
 const build=process.argv[2];if(!build)throw Error("Pass generated review build directory");
 const types={"index.html":"text/html","sw.js":"text/javascript","reminders.mjs":"text/javascript","store.mjs":"text/javascript","review.mjs":"text/javascript","icon.svg":"image/svg+xml","manifest.webmanifest":"application/manifest+json"};
 const server=http.createServer((req,res)=>{const name=req.url==="/"?"index.html":req.url.slice(1);if(!Object.hasOwn(types,name)){res.writeHead(404).end();return}res.writeHead(200,{"Content-Type":types[name]});res.end(fs.readFileSync(path.join(build,name)))});
 await new Promise(r=>server.listen(0,"127.0.0.1",r));
 const origin="http://127.0.0.1:"+server.address().port;
 let browser;try{
 browser=await chromium.launch({executablePath:process.env.CHROMIUM_PATH||"/usr/bin/chromium",headless:true,args:["--no-sandbox"]});
 const context=await browser.newContext({viewport:{width:390,height:844},isMobile:true,hasTouch:true,permissions:["notifications"]});
 const page=await context.newPage(),errors=[],external=[];
 page.on("pageerror",e=>errors.push(String(e)));page.on("request",r=>{if(!r.url().startsWith(origin))external.push(r.url())});
 await page.goto(origin);await page.locator("#calendar .day").first().waitFor();
 await page.locator("#nav-settings").click();await page.locator("#settingspush").click();
 await page.locator("#dkReviewSchedule").filter({hasText:"None submitted"}).waitFor();
 assert.equal(await page.locator("#pilotPanel").isVisible(),false);
 assert.equal(await page.locator("#dkAlertMode").inputValue(),"private");
 assert.match(await page.locator("#dkReview").innerText(),/Calendar reminder/);
 await page.locator("#dkAlertMode").selectOption("details");await page.getByText("Privacy preference saved on this device.").waitFor();
 assert.match(await page.locator("#dkReview").innerText(),/Dentist appointment/);
 await page.locator("#dkPreviewPush").click();await page.getByText(/Preview requested/).waitFor();
 const notification=await page.evaluate(async()=>{const reg=await navigator.serviceWorker.ready;return (await reg.getNotifications({tag:"dk-public-preview"})).map(n=>({title:n.title,body:n.body,data:n.data}))});
 assert.equal(notification[0].title,"Appointment reminder");assert.match(notification[0].body,/Dentist appointment/);assert.ok(!JSON.stringify(notification[0].data).includes("Dentist"));
 await page.locator("#closePush").click();await page.locator("#nav-home").click();await page.locator("#add").click();
 await page.locator("#date").fill(new Date(Date.now()+3*86400000).toISOString().slice(0,10));await page.locator("#type").selectOption("family");await page.locator("#note").fill("Synthetic family event");
 assert.equal(await page.locator("#eventReminderPanel").isVisible(),true);
 await page.locator("#eventReminderEnabled").check();await page.locator("#eventReminderDays").fill("0");await page.locator("#eventReminderTime").fill("09:00");
 await page.locator("#entryform button[type=submit],#entryform button.primary").last().click();
 await page.locator("#daypush").click();await page.locator("#dkPreviewEvent option").filter({hasText:"Family event"}).waitFor({state:"attached"});
 const value=await page.locator("#dkPreviewEvent option").filter({hasText:"Family event"}).getAttribute("value");
 await page.locator("#dkPreviewEvent").selectOption(value);await page.locator("#dkPreviewPush").click();await page.getByText(/Preview requested/).waitFor();
 const sw=context.serviceWorkers()[0];assert.ok(sw);
 const info=await sw.evaluate(async()=>{const notifications=await self.registration.getNotifications({tag:"dk-public-preview"});const n=notifications[0];const detail={title:n.title,body:n.body};let done;const event=new Event("notificationclick");Object.defineProperties(event,{notification:{value:n},waitUntil:{value:p=>{done=p}}});self.dispatchEvent(event);await done;return detail});
 assert.equal(info.title,"Family event reminder");assert.match(info.body,/Synthetic family event/);
 await page.locator("#edit").waitFor({state:"visible"});assert.equal(await page.locator("#note").inputValue(),"Synthetic family event");
 await page.locator("#closeedit").click();
 await page.locator("#daypush").click();await page.locator("#dkAlertMode").selectOption("private");await page.getByText("Privacy preference saved on this device.").waitFor();
 await page.reload();await page.locator("#daypush").click();await page.locator("#dkReviewSchedule").filter({hasText:"None submitted"}).waitFor();
 assert.equal(await page.locator("#dkAlertMode").inputValue(),"private");
 assert.equal(await page.evaluate(()=>localStorage.getItem("digitalkontacts_worklife_v3")),null);
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=document.documentElement.clientWidth+1),true);
 assert.deepEqual(errors,[]);assert.deepEqual(external,[]);
 await context.close();console.log("PASS: phone-sized calendar, opt-in detail preview, real local notification, event-tap routing, private default and persistence, no pilot access or external requests");
 }finally{await browser?.close();server.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
