// Explicit-action orchestration. All mutations run under the caller's origin
// lock. Transport and persistence are injected for reproducible integration tests.
import {randomSecret,isId,modes,localRecord,opaqueId} from "./reminders.mjs";
import {binding,subscriptionJSON,readKey,readSnapshot,readJobs,decode} from "./trial-api.mjs";
const DAY=86400000;
export async function reconcile(events,accepted,secret,mode,now=Date.now()){
 const known=new Map(accepted.map(j=>[j.id,j])), eligible=[],near=[],records={},seen=new Set();
 for(const event of events){
  const record=localRecord(event,event.due,mode);if(!record||record.due<now-DAY||record.due>now+30*DAY)continue;
  const id=await opaqueId(secret,record.eventId,record.due);
  if(seen.has(id))continue;seen.add(id);
  const old=known.get(id),already=old?.due===record.due;
  if(already)records[id]=record;
  if(record.due<now+30000){if(already)near.push({id,due:record.due});continue}
  eligible.push({id,due:record.due});
 }
 near.sort((a,b)=>a.due-b.due||a.id.localeCompare(b.id));eligible.sort((a,b)=>a.due-b.due||a.id.localeCompare(b.id));
 const jobs=[...near,...eligible].slice(0,20);
 return {jobs,records,omitted:Math.max(0,near.length+eligible.length-20)};
}
function sameJobs(a,b){return a.length===b.length&&a.every(j=>b.some(k=>k.id===j.id&&k.due===j.due))}
export class TrialController{
 constructor({api,store,worker,challenge,events,mode,valid=()=>true,permission=()=>Notification.permission,clock=Date.now,scope}){
  Object.assign(this,{api,store,worker,challenge,events,mode,valid,permission,clock,scope});
 }
 async device(){
  const d=await this.store.get("trial-device");if(!d)return null;
  if(d.scope!==this.scope||!isId(d.token)||!isId(d.secret)||!["pending","active","disable-pending"].includes(d.phase))throw Error("Local enrollment data is invalid; contact the trial operator.");
  return d;
 }
 async clearMap(){return this.store.clearSnapshot()}
 async snapshot(d){return readSnapshot(await this.api("snapshot",d.token))}
 async requireDevice(){const d=await this.device();if(!d||d.phase!=="active")throw Error("Enroll this device first.");return d}
 async matches(d){
  if(this.permission()!=="granted"||!d.binding)return false;
  const reg=await this.worker(),sub=await reg.pushManager.getSubscription();
  return !!sub&&await binding(d.token,subscriptionJSON(sub))===d.binding;
 }
 async prepareRegistration(){
  if(!this.valid()||this.permission()!=="granted")throw Error("Allow notifications on this installed device first.");
  let d=await this.device();
  if(d?.phase==="disable-pending")throw Error("Finish removing this device first.");
  if(d){
   const old=await this.snapshot(d);
   if(old.registered){
    if(!await this.matches(d))throw Error("Subscription changed. Remove this registration before enrolling again.");
    d.phase="active";await this.store.set("trial-device",d);return {already:old};
   }
   if(d.phase==="active")throw Error("Registration expired. Remove it before enrolling again.");
  }else{
   const existing=await this.worker();
   if(await existing.pushManager.getSubscription())throw Error("Device credential missing; operator removal required.");
   d={scope:this.scope,token:randomSecret(),secret:randomSecret(),phase:"pending",binding:null};
   // Save credential before subscribing or sending a request; recover a lost response.
   await this.store.set("trial-device",d);
  }
  const key=readKey(await this.api("key")),reg=await this.worker();
  const sub=await reg.pushManager.getSubscription();
  return {d,key,reg,sub};
 }
 async register(prepared){
  if(!prepared?.d||!this.valid()||this.permission()!=="granted")throw Error("Prepare registration before subscribing.");
  const {key,reg}=prepared;
  // The UI invokes this immediately on the second tap, under a non-waiting
  // origin lock. No network request precedes the PushManager user gesture.
  const sub=prepared.sub||await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:decode(key)});
  const d=await this.device();
  if(!d||d.phase!=="pending"||d.token!==prepared.d.token)throw Error("Registration changed. Prepare again or remove this device.");
  if(!this.valid())throw Error("Calendar changed. Reload before continuing.");
  const s=subscriptionJSON(sub),b=await binding(d.token,s);
  const live=await reg.pushManager.getSubscription();
  if(!live||await binding(d.token,subscriptionJSON(live))!==b)throw Error("Push subscription changed.");
  const applicationKey=sub.options?.applicationServerKey;
  if(applicationKey&&String(new Uint8Array(applicationKey))!==String(decode(key)))throw Error("Subscription belongs to another key. Remove it first.");
  if(d.binding&&d.binding!==b)throw Error("Subscription changed. Remove the pending registration first.");
  d.binding=b;await this.store.set("trial-device",d);
  const challenge=await this.challenge(b);
  if(!this.valid())throw Error("Calendar changed. Reload before continuing.");
  const result=await this.api("register",d.token,{challenge,subscription:s});
  if(result?.registered!==true)throw Error("Registration not confirmed.");
  d.phase="active";await this.store.set("trial-device",d);
  return this.snapshot(d);
 }
 async refresh(){
  const d=await this.device();if(!d)return null;
  const status=await this.snapshot(d);
  if(d.phase==="pending"&&status.registered&&await this.matches(d)){
   d.phase="active";await this.store.set("trial-device",d);
  }
  if(status.verified)await this.store.delete("proof");
  await this.updateMap(d,status);
  return status;
 }
 async updateMap(d,status){
  const generation=await this.clearMap();
  if(!this.valid()||d.phase!=="active"||!status.registered||!status.verified||!await this.matches(d))return;
  const mode=await this.mode();if(!modes.includes(mode))return;
  const local=await reconcile(this.events(),status.jobs,d.secret,mode,this.clock());
  if(this.valid())await this.store.guardedSnapshot(generation,{mode,records:local.records});
 }
 async startProof(){
  const d=await this.requireDevice();
  if(!this.valid()||!await this.matches(d))throw Error("Notification permission or subscription changed.");
  await this.store.delete("proof");
  const result=await this.api("proof/start",d.token);
  if(result?.verificationRequested!==true&&result?.verified!==true)throw Error("Verification request not confirmed.");
  return result;
 }
 async confirm(){
  const d=await this.requireDevice();
  if(!this.valid()||!await this.matches(d))throw Error("Notification permission or subscription changed.");
  const proof=await this.store.get("proof");
  if(!isId(proof?.value)||!Number.isFinite(proof.receivedAt)||this.clock()-proof.receivedAt>=300000||this.clock()<proof.receivedAt){await this.store.delete("proof");throw Error("No recent verification alert. Request a new one.")}
  const result=await this.api("proof/confirm",d.token,{proof:proof.value});
  if(result?.verified!==true)throw Error("Verification not confirmed.");
  await this.store.delete("proof");
  return this.refresh();
 }
 async sync(cancel=false){
  const d=await this.requireDevice();
  await this.clearMap();
  const before=await this.snapshot(d);
  if(!before.registered||!before.verified)throw Error("Verify this device first.");
  if(!cancel&&(!this.valid()||!before.deliveryAvailable||!await this.matches(d)))throw Error("Delivery unavailable or subscription changed.");
  const mode=await this.mode();
  const candidate=cancel?{jobs:[]}:await reconcile(this.events(),before.jobs,d.secret,mode,this.clock());
  if(!cancel&&!this.valid())throw Error("Calendar changed. Reload before syncing.");
  if(sameJobs(candidate.jobs,before.jobs)){await this.updateMap(d,before);return before}
  // Do not blindly retry a CAS conflict or ambiguous network failure; refresh
  // separately to inspect accepted jobs, then require another explicit action.
  const response=await this.api("schedule",d.token,{revision:before.revision,jobs:candidate.jobs});
  const jobs=readJobs(response?.jobs);
  if(!Number.isSafeInteger(response.revision)||response.revision<before.revision||response.revision>before.revision+1||jobs.some(j=>!candidate.jobs.some(k=>k.id===j.id&&k.due===j.due)))throw Error("Invalid schedule confirmation.");
  const status={...before,revision:response.revision,jobs};
  await this.updateMap(d,status);return status;
 }
 async disable(){
  let d=await this.device();
  await this.clearMap();await this.store.delete("proof");
  if(!d){
   const reg=await this.worker();
   if(await reg.pushManager.getSubscription())throw Error("Device credential missing; operator removal required.");
   return "none";
  }
  if(d){
   d.phase="disable-pending";await this.store.set("trial-device",d);
   const result=await this.api("disable",d.token);
   if(result?.registered!==false)throw Error("Server removal not confirmed.");
  }
  // Never unsubscribe before verified server removal. Keep credential if
  // network or local unsubscribe fails so a later explicit retry is possible.
  const reg=await this.worker(),sub=await reg.pushManager.getSubscription();
  if(sub&&!await sub.unsubscribe()&&await reg.pushManager.getSubscription())throw Error("Local unsubscribe not confirmed. Retry removal.");
  await this.store.delete("trial-device");await this.store.delete("target");return "removed";
 }
}
