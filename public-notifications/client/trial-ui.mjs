import {createApi,exactOrigin,ApiError} from "./trial-api.mjs";
import {TrialController} from "./trial-controller.mjs";
import {alertText,localRecord,modes,isId,randomSecret} from "./reminders.mjs";
import {getLocal,setLocal,deleteLocal,clearSnapshot,guardedSnapshot} from "./store.mjs";
import config from "./trial-config.mjs";
const bridge=window.dkCalendarBridge,root=document.getElementById("dkReview");
if(!bridge||!root||location.origin!==config.site||!exactOrigin(config.api)||config.api===config.site)throw Error("Isolated notification trial origin mismatch");
const make=(tag,text,cls)=>{const node=document.createElement(tag);if(text)node.textContent=text;if(cls)node.className=cls;return node};
const button=(text,id,action)=>{const b=make("button",text);b.id=id;b.type="button";b.addEventListener("click",action);return b};
const status=make("p","Separate development trial. No calendar details are sent to the service.","notice");
status.id="dkTrialStatus";status.setAttribute("role","status");
const state=make("p","Not enrolled.","muted");state.id="dkTrialState";
const list=make("ul",null,"stack");list.id="dkTrialJobs";
const challengeRoot=make("div");challengeRoot.hidden=true;
const label=make("label","Lock-screen privacy"),modeSelect=make("select");modeSelect.id="dkTrialMode";
for(const [value,name] of [["private","Private — hide event details"],["category","Category and event date"],["details","Category, date and event note"]]){
 const option=make("option",name);option.value=value;modeSelect.append(option);
}
label.append(modeSelect);
const example=make("div",null,"notice"),title=make("strong"),body=make("p");example.append(title,body);
let busy=false,stale=false,initialized=false,prepared=null,mode="private",current=null,changed=false,needsRefresh=false;
function message(text){status.textContent=text}
function errorText(error){
 if(error instanceof ApiError)return ({401:"Device not registered. Refresh status or remove and enroll again.",403:"Verification rejected or delivery is not authorized.",409:"Registration or schedule changed. Refresh status before trying again.",429:"Trial limit or cooldown reached. Try again later.",503:"Notification service paused or unavailable."})[error.status]||"Notification service rejected the request.";
 if(error?.message==="Device credential missing; operator removal required.")return "Device credential is missing. Do not unsubscribe or re-enroll; ask the trial operator to remove the old server registration.";
 // Deliberately never print arbitrary exception content: it could include an endpoint or token.
 return "Operation could not be confirmed. Check connection and permission, refresh status, then retry explicitly.";
}
function draw(){
 for(const b of controls)b.disabled=!initialized||busy||!navigator.locks;
 modeSelect.disabled=!initialized||busy||stale||!navigator.locks;
 const allowed=typeof Notification!=="undefined"&&Notification.permission==="granted"&&!!navigator.serviceWorker&&!document.getElementById("testPush")?.disabled;
 prepare.disabled||=stale||!allowed||current?.registered===true;
 register.disabled||=stale||!allowed||!prepared;
 verify.disabled||=stale||!allowed||!current?.registered||current.verified;
 confirm.disabled||=stale||!allowed||!current?.registered||current.verified;
 sync.disabled||=stale||!allowed||needsRefresh||!current?.verified||!current.deliveryAvailable;
 cancel.disabled||=needsRefresh||!current?.verified;
 const event=bridge.events().find(e=>localRecord(e,e.due,mode));
 const demo=event||{id:"example",type:"appointment",status:"planned",date:"2027-01-02",note:"Dentist appointment",due:Date.now()};
 const text=alertText(localRecord(demo,demo.due,mode),mode);title.textContent=text.title;body.textContent=text.body;
}
function render(value){
 current=value;list.replaceChildren();
 if(!value){state.textContent="Not enrolled on this device.";return}
 const jobs=value.jobs||[],queued=jobs.filter(j=>j.state==="queued").length,sent=jobs.filter(j=>j.state==="sent").length,failed=jobs.filter(j=>j.state==="failed").length;
 state.textContent=!value.registered?"Not registered on the server.":!value.verified?"Registered — verification pending.":(value.deliveryAvailable?"Verified":"Verified — delivery paused")+". Accepted: "+queued+" queued, "+sent+" provider accepted, "+failed+" failed.";
 // Local details only; a row the device cannot match must remain generic.
 getLocal("snapshot").then(snapshot=>{
  if(current!==value)return;
  for(const job of jobs){
   const record=Object.hasOwn(snapshot?.records||{},job.id)?snapshot.records[job.id]:null;
   const caption=alertText(record,mode);
   const row=make("li",caption.title+" · "+new Date(job.due).toLocaleString()+" · "+(job.state==="sent"?"Provider accepted (delivery not confirmed)":job.state==="failed"?"Failed":"Queued"));list.append(row);
  }
 }).catch(()=>{});
}
function challenge(binding){
 return new Promise((resolve,reject)=>{
  const id=randomSecret(),frame=make("iframe");
  frame.title="Cloudflare device verification";frame.setAttribute("sandbox","allow-scripts allow-same-origin");frame.referrerPolicy="no-referrer";
  frame.style.cssText="width:100%;min-height:190px;border:0;border-radius:10px;background:white";
  let timer;
  const finish=(err,token)=>{clearTimeout(timer);window.removeEventListener("message",receive);challengeRoot.replaceChildren();challengeRoot.hidden=true;err?reject(err):resolve(token)};
  let started=false;
  const receive=event=>{
   if(event.origin!==config.api||event.source!==frame.contentWindow)return;
   const d=event.data;
   if(d?.kind==="dk-challenge-ready"&&!started){started=true;frame.contentWindow.postMessage({kind:"dk-challenge-start",id,binding},config.api);return}
   if(!started||d?.id!==id)return;
   if(d.kind==="dk-challenge-result"&&typeof d.token==="string"&&d.token.length>0&&d.token.length<=2048)finish(null,d.token);
   else if(d.kind==="dk-challenge-error")finish(Error("Verification not completed"));
  };
  window.addEventListener("message",receive);timer=setTimeout(()=>finish(Error("Verification timed out")),240000);
  frame.src=config.api+"/v2/challenge";challengeRoot.replaceChildren(frame);challengeRoot.hidden=false;
 });
}
const store={get:getLocal,set:setLocal,delete:deleteLocal,clearSnapshot,guardedSnapshot};
const controller=new TrialController({api:createApi(config.site,config.api),store,worker:bridge.worker,challenge,events:bridge.events,mode:async()=>await getLocal("mode")||"private",valid:()=>!stale&&!changed,scope:config.site+"|"+config.api});
// A calendar edit during a request invalidates the display map. No background
// network requests and no automatic CAS retries. The next explicit sync reads
// the actual server snapshot. A stale tab cannot register or sync.
async function invalidate(){
 changed=true;prepared=null;
 try{await controller.clearMap()}catch{}
 draw();message("Calendar changed. Sync explicitly to update server reminders. Previously accepted alerts may still arrive.");
}
window.dkReview={calendarChanged:invalidate};
function run(action,{mutation=false,allowStale=false}={}){
 if(busy||!initialized||!navigator.locks||stale&&!allowStale)return;
 busy=true;draw();message("Working…");
 // No waiting on another tab, particularly for the subscription user gesture.
 navigator.locks.request("dk-public-trial-device",{ifAvailable:true},async lock=>{
  if(!lock)throw Error("Another window is working.");
  return action();
 }).catch(error=>{
  if(mutation)needsRefresh=true;
  prepared=null;message(errorText(error)+(mutation?" Server state may have changed; use Refresh status.":""));
 }).finally(()=>{busy=false;draw()});
}
const prepare=button("Prepare enrollment","dkTrialPrepare",()=>run(async()=>{
 // Consent is explicit; no challenge or subscription created until second tap.
 changed=false;
 prepared=await controller.prepareRegistration();
 if(prepared.already){render(prepared.already);prepared=null;message("This device is already registered.")}
 else message("Ready. Tap Subscribe & register to enroll this device.");
},{mutation:true}));
const register=button("Subscribe & register","dkTrialRegister",()=>run(async()=>{
 const value=await controller.register(prepared);prepared=null;render(value);needsRefresh=false;message("Registered. Request a verification notification next.");
},{mutation:true}));
const verify=button("Request verification alert","dkTrialVerify",()=>run(async()=>{
 changed=false;
 const result=await controller.startProof();message(result.verified?"Already verified. Refresh status.":"Verification requested. Tap the alert, then Confirm verification.");
},{mutation:true}));
const confirm=button("Confirm verification","dkTrialConfirm",()=>run(async()=>{
 changed=false;render(await controller.confirm());needsRefresh=false;message("Device verified. Choose reminder privacy and sync only when ready.");
},{mutation:true}));
const refresh=button("Refresh status","dkTrialRefresh",()=>run(async()=>{
 prepared=null;changed=false;mode=await getLocal("mode")||"private";modeSelect.value=modes.includes(mode)?mode:"private";
 render(await controller.refresh());needsRefresh=false;message("Server state refreshed. No reminder changes were submitted.");
},{allowStale:true}));
const sync=button("Sync calendar reminders","dkTrialSync",()=>run(async()=>{
 changed=false;const value=await controller.sync();render(value);message(changed?"Server accepted a schedule, but your calendar changed during the request. Sync again when ready.":"Schedule confirmed. Only accepted jobs appear below; reminders beyond trial limits remain local.");
},{mutation:true}));
const cancel=button("Cancel all server reminders","dkTrialCancel",()=>{if(window.confirm("Cancel every queued server reminder for this device? An in-flight alert cannot be recalled."))run(async()=>{render(await controller.sync(true));message("Server schedule cleared. Calendar events are unchanged.")},{mutation:true,allowStale:true})});
const remove=button("Remove this device","dkTrialRemove",()=>{if(window.confirm("Remove this device from the separate reminder service? Your calendar stays on this device."))run(async()=>{const result=await controller.disable();prepared=null;needsRefresh=false;render(null);message(result==="removed"?"Server removal and local unsubscribe confirmed.":"No local registration found. If credentials were lost, contact the trial operator to confirm server removal.")},{mutation:true,allowStale:true})});
const controls=[prepare,register,verify,confirm,refresh,sync,cancel,remove];
root.append(make("h3","Notification trial"),make("p","Opt in to account-free Web Push. The service receives a device credential, push subscription, random reminder IDs and due times only. A separate verification widget screens bots. No event titles or notes leave this calendar. Trial: up to 20 reminders, 30 days ahead; missed or delayed alerts are possible. Apple/Google Calendar remains an alternative.","muted"),label,make("p","Notes may be visible on your lock screen. Previously shown notifications cannot be recalled.","muted"),example,prepare,register,challengeRoot,verify,confirm,refresh,sync,cancel,remove,status,state,list);
modeSelect.addEventListener("change",()=>{
 const next=modeSelect.value;if(!modes.includes(next))return;
 run(async()=>{await controller.clearMap();mode=next;await setLocal("mode",next);try{localStorage.setItem("dk_public_trial_privacy_changed",randomSecret())}catch{};changed=false;try{const v=await controller.refresh();render(v);message("Privacy choice saved locally. No reminders were submitted.")}catch{message("Privacy choice saved locally; server status unavailable. Alert details stay hidden until status can be refreshed.")}});
});
async function openTarget(){
 const t=await getLocal("target");if(!t)return;await deleteLocal("target");
 if(!Number.isFinite(t.at)||Date.now()-t.at>300000||Date.now()<t.at)return;
 if(t.kind==="proof"){bridge.openCalendar();bridge.notify("Open Manage notifications and tap Confirm verification.");return}
 const snapshot=await getLocal("snapshot"),record=t.kind==="reminder"&&isId(t.id)&&Object.hasOwn(snapshot?.records||{},t.id)?snapshot.records[t.id]:null;
 if(!record||!bridge.openEvent(record.eventId,record.due))bridge.openCalendar();
}
navigator.serviceWorker?.addEventListener("message",e=>{if(e.data?.kind==="dk-public-open")openTarget().catch(()=>{})});
window.addEventListener("focus",()=>{openTarget().catch(()=>{});draw()});
window.addEventListener("storage",e=>{
 if(e.key!==null&&e.key!=="dk_public_trial_calendar_v1"&&e.key!=="dk_public_trial_privacy_changed")return;
 stale=true;prepared=null;mode="private";modeSelect.value=mode;controller.clearMap().catch(()=>{});draw();message("Another window changed the calendar or privacy. Reload before enrolling or syncing.");
});
new MutationObserver(draw).observe(document.getElementById("pushDialog"),{attributes:true,attributeFilter:["open"]});
new MutationObserver(draw).observe(document.getElementById("pushStatus"),{childList:true,subtree:true});
document.addEventListener("visibilitychange",draw);
(async()=>{try{
 mode=await getLocal("mode")||"private";if(!modes.includes(mode))mode="private";modeSelect.value=mode;
 await openTarget();initialized=true;
 if(!navigator.locks)message("This browser does not support safe device locking. Use the calendar export instead.");
 else message("Allow notifications first, then prepare enrollment. If already registered, tap Refresh status.");
 }catch{message("Local notification storage is unavailable.")}finally{draw()}})();
draw();
