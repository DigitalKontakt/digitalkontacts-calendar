import {alertText,localRecord,modes,randomSecret,scheduleCandidate,isId} from "./reminders.mjs";
import {getLocal,setLocal,deleteLocal} from "./store.mjs";
const bridge=window.dkCalendarBridge, root=document.getElementById("dkReview");
if(!bridge||!root)throw Error("Review calendar integration missing");
const clock=()=>Date.now(), DAY=86400000;
const make=(tag,text,cls)=>{const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node};
const heading=make("h3","Alert details");
const copy=make("p","Choose what appears on this device's lock screen. Event details stay on this device.","muted");
const label=make("label","Notification privacy");
const modeSelect=make("select");modeSelect.id="dkAlertMode";
for(const [value,name] of [["private","Private — hide event details"],["category","Category and event date"],["details","Category, event date and event note"]]){
 const option=make("option",name);option.value=value;modeSelect.append(option);
}
label.append(modeSelect);
const warning=make("p","Detailed alerts may be visible to anyone who can see your lock screen. Previously displayed alerts cannot be recalled.","muted");
const eventLabel=make("label","Preview event");
const eventSelect=make("select");eventSelect.id="dkPreviewEvent";eventLabel.append(eventSelect);
const preview=make("div",null,"notice"),appName=make("small","DigitalKontacts","muted"),title=make("strong"),body=make("p");
preview.append(appName,title,body);
const send=make("button","Send preview notification","primary");send.type="button";send.id="dkPreviewPush";
const status=make("p","Preview only — no background reminders are scheduled.","notice");status.id="dkReviewStatus";status.setAttribute("role","status");
const scheduleStatus=make("p",null,"muted");scheduleStatus.id="dkReviewSchedule";
root.append(heading,copy,label,warning,eventLabel,preview,send,status,scheduleStatus);
let mode="private",secret="",events=[],queue=Promise.resolve(),stale=false;
modeSelect.disabled=true;
const tomorrow=new Date(clock());tomorrow.setDate(tomorrow.getDate()+1);
const sample={id:"sample",type:"appointment",status:"planned",date:[tomorrow.getFullYear(),String(tomorrow.getMonth()+1).padStart(2,"0"),String(tomorrow.getDate()).padStart(2,"0")].join("-"),note:"Dentist appointment",due:tomorrow.getTime()};
function message(text){status.textContent=text}
function selected(){return events.find(e=>e.id===eventSelect.value)||sample}
function fillEvents(){
 const old=eventSelect.value;
 events=bridge.events().filter(e=>localRecord(e,e.due,"private")).sort((a,b)=>a.due-b.due);
 eventSelect.replaceChildren();
 const first=make("option","Example: dentist appointment");first.value="";eventSelect.append(first);
 // Do not include notes in option labels when lock-screen details are private.
 for(const e of events.slice(0,100)){
  const caption=alertText(localRecord(e,e.due,"category"),"category");
  const option=make("option",caption.title.replace(/ reminder$/,"")+" · "+e.date);option.value=e.id;eventSelect.append(option);
 }
 if([...eventSelect.options].some(option=>option.value===old))eventSelect.value=old;
}
function draw(){
 const e=selected();
 const result=alertText(localRecord(e,e.due,mode),mode);
 title.textContent=result.title;body.textContent=result.body;
 send.disabled=stale||typeof Notification==="undefined"||Notification.permission!=="granted"||!navigator.serviceWorker;
}
function enqueue(fn){
 const running=queue.then(fn);
 queue=running.catch(()=>{});
 return running;
}
// Store only an event pointer in private mode. Review is deliberately disconnected:
// no server requests, enrollments, credentials, or actual background schedule.
async function rebuild(){
 if(stale)return;
 // Fail closed while replacing the local mapping.
 await setLocal("snapshot",{mode:"private",records:{}});
 await deleteLocal("preview");
 const candidate=await scheduleCandidate(bridge.events(),secret,mode,clock());
 await setLocal("snapshot",{mode,records:candidate.records});
 scheduleStatus.textContent=candidate.jobs.length+" eligible upcoming reminder"+(candidate.jobs.length===1?"":"s")+" in the next 30 days; "+candidate.omitted+" beyond the trial limit, "+candidate.tooSoon+" too soon. None submitted to a server.";
 fillEvents();draw();
}
function unavailable(){stale=true;mode="private";modeSelect.value=mode;draw();message("Local notification storage unavailable. Reopen the review to retry; background delivery remains off.")}
window.dkReview={calendarChanged:()=>{enqueue(rebuild).catch(unavailable)}};
modeSelect.addEventListener("change",()=>{
 const next=modeSelect.value;
 if(!modes.includes(next)||stale)return;
 modeSelect.disabled=true;
 enqueue(async()=>{
  // Replace map first so changing from detailed mode does not leave an old detailed snapshot.
  await setLocal("snapshot",{mode:"private",records:{}});
  mode=next;
  await setLocal("mode",mode);
  // Notify other open review tabs to discard stale privacy state.
  try{localStorage.setItem("dk_public_review_privacy_changed",randomSecret())}catch{}
  await rebuild();
  message("Privacy preference saved on this device.");
 }).catch(unavailable).finally(()=>{modeSelect.disabled=stale;draw()});
});
eventSelect.addEventListener("change",draw);
send.addEventListener("click",()=>{
 send.disabled=true;
 enqueue(async()=>{
  if(stale||Notification.permission!=="granted")return;
  const event=selected(),record=localRecord(event,event.due,mode),id=randomSecret();
  // A preview uses its own tag and local click pointer; no event note in notification data.
  await setLocal("preview",{id,record:record&&event!==sample?{eventId:record.eventId,due:record.due}:null,at:clock()});
  const {title,body}=alertText(record,mode);
  const worker=await bridge.worker();
  await worker.showNotification(title,{body,tag:"dk-public-preview",data:{kind:"preview",id},icon:new URL("icon.svg",worker.scope).href});
  message("Preview requested. Check your device's notification banner or Notification Center.");
 }).catch(()=>message("Could not show the preview notification. Check device permission and try again.")).finally(draw);
});
async function openTarget(){
 const target=await getLocal("target");
 if(!target)return;
 await deleteLocal("target");
 if(!Number.isFinite(target.at)||clock()-target.at>300000||clock()<target.at)return;
 let record;
 if(target.kind==="proof"){
  // The separate service is not configured in this build; never upload the proof.
  await deleteLocal("proof");bridge.openCalendar();bridge.notify("Device verification is not connected in this review.");return;
 }
 if(target.kind==="preview"&&isId(target.id)){
  const saved=await getLocal("preview");
  if(saved?.id===target.id&&clock()-saved.at<=DAY)record=saved.record;
 }else if(target.kind==="reminder"&&isId(target.id)){
  const snapshot=await getLocal("snapshot");
  if(Object.hasOwn(snapshot?.records||{},target.id))record=snapshot.records[target.id];
 }
 if(!record||!bridge.openEvent(record.eventId,record.due)){bridge.openCalendar();if(record)bridge.notify("Event changed or is no longer available.");}
}
function checkTarget(){enqueue(openTarget).catch(()=>{})}
navigator.serviceWorker?.addEventListener("message",e=>{if(e.data?.kind==="dk-public-open")checkTarget()});
window.addEventListener("focus",checkTarget);
window.addEventListener("storage",e=>{
 if(e.key!=="dk_public_review_calendar_v1"&&e.key!=="dk_public_review_privacy_changed"&&e.key!==null)return;
 stale=true;mode="private";modeSelect.value=mode;modeSelect.disabled=true;draw();
 enqueue(async()=>{await setLocal("snapshot",{mode:"private",records:{}});await deleteLocal("preview")}).catch(()=>{});
 message("Calendar changed in another window. Reload before using alert previews.");
});
new MutationObserver(()=>{if(document.getElementById("pushDialog").open){fillEvents();draw()}}).observe(document.getElementById("pushDialog"),{attributes:true,attributeFilter:["open"]});
enqueue(async()=>{
 const saved=await getLocal("mode");mode=modes.includes(saved)?saved:"private";modeSelect.value=mode;
 secret=await getLocal("review-secret");if(!isId(secret)){secret=randomSecret();await setLocal("review-secret",secret)}
 const proof=await getLocal("proof");if(proof&&(!Number.isFinite(proof.receivedAt)||clock()-proof.receivedAt>=300000))await deleteLocal("proof");
 await openTarget();
 await rebuild();
 modeSelect.disabled=stale;
}).catch(unavailable);
fillEvents();draw();
