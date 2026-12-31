// Generate a local isolated review build, never overwrite the live calendar.
import {readFile,writeFile,mkdir,copyFile,realpath} from "node:fs/promises";
import {resolve,dirname,join,relative,isAbsolute} from "node:path";
import {fileURLToPath} from "node:url";
const here=dirname(fileURLToPath(import.meta.url));
const [sourceArg,outArg]=process.argv.slice(2);
if(!sourceArg||!outArg)throw Error("Usage: node build.mjs REPOSITORY_ROOT NEW_OUTPUT_DIRECTORY");
const source=await realpath(resolve(sourceArg)),out=resolve(outArg);
const rel=relative(source,out);
if(!rel||(rel!==".."&&!rel.startsWith("../")&&!isAbsolute(rel)))throw Error("Output must be outside the source repository");
await mkdir(out,{recursive:false}); // refuse existing directories
let html=await readFile(join(source,"index.html"),"utf8");
function replaceOnce(before,after){
 if(html.split(before).length!==2)throw Error("Calendar source changed; review integration: "+before.slice(0,70));
 html=html.replace(before,after);
}
// This stage is exclusively local; a future HTTPS review requires its own
// explicit origin gate and separate hosting, before any deployment.
replaceOnce('"use strict";','"use strict";\nif(!["localhost","127.0.0.1","[::1]"].includes(location.hostname))throw Error("Notification review is localhost-only; do not publish this build.");');
// Isolate storage and disable all private-pilot operations. Never reuse its origin.
replaceOnce('KEY="digitalkontacts_worklife_v3", OLD="digitalkontacts_multi_year_v2"','KEY="dk_public_review_calendar_v1", OLD="dk_public_review_no_legacy"');
replaceOnce('function pilotAllowed(){return typeof window!=="undefined"&&window.location?.origin===PILOT_ORIGIN}','function pilotAllowed(){return false}');
html=html.replace(/const PILOT_(ORIGIN|API)="[^"]+";/g,'const PILOT_$1="";');
replaceOnce('if(e.reminder&&pilotAllowed())','if(e.reminder)');
replaceOnce('$("eventReminderPanel").hidden=!pilotAllowed()','$("eventReminderPanel").hidden=false');
replaceOnce('const active=pilotAllowed()&&$("eventReminderEnabled").checked','const active=$("eventReminderEnabled").checked');
replaceOnce('if(pilotAllowed()&&$("eventReminderEnabled").checked)','if($("eventReminderEnabled").checked)');
replaceOnce('else if(!pilotAllowed()&&editing)reminder=(state.entries[editing.date]||[]).find(x=>x.id===editing.id)?.reminder;','');
replaceOnce('Reminders are saved locally. Enable calendar sync in Manage notifications to activate them.','Reminders are saved locally for this review. Background delivery is not connected.');
replaceOnce('when<=Date.now()+10000','when<=Date.now()+30000');
replaceOnce('function save(msg){persist();render();if(msg)toast(msg);requestCalendarSync()}','function save(msg){persist();render();if(msg)toast(msg);window.dkReview?.calendarChanged()}');
replaceOnce('navigator.serviceWorker.register("./sw.js",{scope:"./"})','navigator.serviceWorker.register("./sw.js",{scope:"./",type:"module"})');
replaceOnce('await worker.showNotification("DigitalKontacts",{body:"Test alert — notifications are working on this device.",tag:"dk-test",icon:"./icon.svg"})','await worker.showNotification("Test notification",{body:"Notifications are working on this device.",tag:"dk-test",icon:"./icon.svg"})');
replaceOnce('Automatic push reminders are not available here";','Background delivery is not connected in this review";');
replaceOnce('Local test notifications remain available on supported devices.";','Preview alert wording below. Apple and Google Calendar alerts remain available.";');
replaceOnce('<div id="pilotPanel"','<section id="dkReview" class="stack"></section><div id="pilotPanel"');
replaceOnce('</script></body></html>',`window.dkCalendarBridge={events:()=>all().filter(e=>validReminder(e.reminder)).map(e=>({...e,due:reminderDue(e.date,e.reminder)})),openEvent:(id,due)=>{const event=all().find(e=>e.id===id&&validReminder(e.reminder)&&reminderDue(e.date,e.reminder)===due&&!["denied","completed"].includes(e.status));if(!event){nav("home");return false}if($("pushDialog").open)$("pushDialog").close();selected=event.date;month=event.date.slice(0,7);nav("home");if($("edit").open)$("edit").close();openEdit(event.date,event);return true},openCalendar:()=>{if($("pushDialog").open)$("pushDialog").close();nav("home")},notify:message=>toast(message),worker:notificationWorker};\n</script><script type="module" src="./review.mjs"></script></body></html>`);
await writeFile(join(out,"index.html"),html);
for(const file of ["icon.svg"])await copyFile(join(source,file),join(out,file));
const manifest=JSON.parse(await readFile(join(source,"manifest.webmanifest"),"utf8"));
Object.assign(manifest,{name:"DigitalKontacts Notification Review",short_name:"DigitalKontacts Review",id:"./notification-review"});
await writeFile(join(out,"manifest.webmanifest"),JSON.stringify(manifest));
for(const file of ["sw.js","reminders.mjs","store.mjs","review.mjs"])await copyFile(join(here,file),join(out,file));
console.log("Isolated review generated in "+out+". Serve on localhost only.");
