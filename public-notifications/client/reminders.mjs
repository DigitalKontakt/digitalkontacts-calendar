// Client-only alert presentation and opaque schedule mapping. No network calls.
const DAY=86400000;
export const modes=["private","category","details"];
export const isId=value=>typeof value==="string"&&/^[A-Za-z0-9_-]{43}$/.test(value);
const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export const randomSecret=()=>encode(crypto.getRandomValues(new Uint8Array(32)));
const digest=async value=>encode(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
export const opaqueId=(secret,eventId,due)=>digest(JSON.stringify([secret,eventId,due]));
const labels={pto:"PTO",sick:"Sick leave",unpaid:"Unpaid time off",holiday:"Paid holiday",unpaid_holiday:"Unpaid holiday",school_holiday:"School holiday",family:"Family event",appointment:"Appointment",personal:"Personal event",overtime:"Overtime",shift:"Work shift"};
function clean(value,max){return typeof value==="string"?value.replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g," ").replace(/\s+/g," ").trim().slice(0,max):"";}
const validDate=value=>typeof value==="string"&&/^\d{4}-\d{2}-\d{2}$/.test(value)&&Number.isFinite(Date.parse(value+"T12:00:00Z"))&&new Date(value+"T12:00:00Z").toISOString().slice(0,10)===value;
export function localRecord(event,due,mode){
 if(!event||!Object.hasOwn(labels,event.type)||!validDate(event.date)||typeof event.id!=="string"||!event.id||!Number.isSafeInteger(due)||!["planned","requested","approved"].includes(event.status))return null;
 const record={eventId:event.id,due,date:event.date};
 if(mode==="category"||mode==="details")record.label=labels[event.type];
 if(mode==="details")record.note=clean(event.note,100);
 return record;
}
export function alertText(record,mode,locale){
 // A privacy mode is checked at display time; never trust arbitrary push text.
 if(!record||mode==="private"||!modes.includes(mode)||!Object.values(labels).includes(record.label)||!validDate(record.date))return {title:"Calendar reminder",body:"Open your calendar to see the upcoming event."};
 const date=new Intl.DateTimeFormat(locale,{weekday:"short",month:"short",day:"numeric",year:"numeric"}).format(new Date(record.date+"T12:00:00"));
 const note=mode==="details"?clean(record.note,100):"";
 return {title:record.label+" reminder",body:(note?note+" · ":"")+"Event: "+date+". Tap to view."};
}
export async function scheduleCandidate(events,secret,mode,now=Date.now()){
 if(!isId(secret)||!modes.includes(mode))throw Error("Invalid local notification preferences");
 const eligible=[],recent=[];
 let outside=0,tooSoon=0;
 for(const event of events){
  const record=localRecord(event,event.due,mode);
  if(!record)continue;
  if(record.due<now){if(record.due>=now-DAY)recent.push(record);continue;}
  if(record.due>now+30*DAY){outside++;continue;}
  if(record.due<now+30000){tooSoon++;continue;}
  eligible.push(record);
 }
 eligible.sort((a,b)=>a.due-b.due||a.eventId.localeCompare(b.eventId));
 const selected=eligible.slice(0,20), records={}, jobs=[];
 // Include due in the hash so rescheduled events never display stale details.
 for(const record of selected){
  const id=await opaqueId(secret,record.eventId,record.due);
  jobs.push({id,due:record.due});records[id]=record;
 }
 return {jobs,records,omitted:outside+Math.max(0,eligible.length-20),tooSoon,recent:recent.length};
}
export function notificationFor(payload,snapshot,now=Date.now()){
 if(payload?.kind==="proof"&&isId(payload.proof))return {title:"Verify this device",body:"Open the app to finish device verification.",tag:"dk-public-proof",data:{kind:"proof"}};
 const id=payload?.kind==="reminder"&&isId(payload.id)?payload.id:null;
 const record=id&&Object.hasOwn(snapshot?.records||{},id)?snapshot.records[id]:null;
 // A delayed or unknown message must not reveal stale details or open an unrelated event.
 const matched=record&&Number.isSafeInteger(record.due)&&record.due>=now-DAY&&record.due<=now+60000?record:null;
 const text=alertText(matched,snapshot?.mode);
 return {...text,tag:id?"dk-public-reminder-"+id:"dk-public-reminder",data:matched?{kind:"reminder",id}:{kind:"calendar"}};
}
