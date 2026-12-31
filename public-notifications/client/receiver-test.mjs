// Simulated service worker and asynchronous IndexedDB; not a device delivery test.
import assert from "node:assert/strict";
import {randomSecret,localRecord} from "./reminders.mjs";
const data=new Map(),handlers={},shown=[],opened=[],messages=[];
let fail=false,windowClient=null;
globalThis.indexedDB={open(){
 const req={};queueMicrotask(()=>{
  if(fail){req.onerror();return}
  req.result={close(){},transaction(){
   const tx={objectStore(){const wrap=fn=>{const r={};queueMicrotask(()=>{r.result=fn();r.onsuccess();tx.oncomplete()});return r};return {
    get:k=>wrap(()=>structuredClone(data.get(k))),put:(v,k)=>wrap(()=>data.set(k,structuredClone(v))),delete:k=>wrap(()=>data.delete(k))
   }}};
   return tx;
  }};req.onsuccess();
 });return req
}};
globalThis.self={addEventListener:(name,fn)=>handlers[name]=fn,registration:{scope:"https://review.example/",showNotification:async(title,options)=>shown.push({title,...options})},clients:{matchAll:async()=>windowClient?[windowClient]:[],openWindow:async url=>opened.push(url)}};
await import("./sw.js");
async function trigger(name,event){let result;handlers[name]({...event,waitUntil:p=>{result=p}});await result}
const id=randomSecret(),proof=randomSecret(),record=localRecord({id:"local-event",date:"2027-01-02",type:"appointment",note:"Dentist",status:"planned"},Date.now(),"details");
data.set("snapshot",{mode:"details",records:{[id]:record}});
await trigger("push",{data:{json:()=>({kind:"reminder",id,body:"malicious"})}});
assert.equal(shown.at(-1).title,"Appointment reminder");assert.match(shown.at(-1).body,/Dentist/);assert.deepEqual(shown.at(-1).data,{kind:"reminder",id});
data.set("snapshot",{mode:"private",records:{[id]:record}});
await trigger("push",{data:{json:()=>({kind:"reminder",id})}});assert.equal(shown.at(-1).title,"Calendar reminder");assert.doesNotMatch(shown.at(-1).body,/Dentist/);
await trigger("push",{data:{json:()=>({kind:"proof",proof})}});
assert.ok(!JSON.stringify(shown.at(-1)).includes(proof));assert.equal(data.get("proof").value,proof);
await trigger("notificationclick",{notification:{close(){},data:{kind:"proof",proof}}});
assert.deepEqual(opened,["https://review.example/"]);assert.equal(data.get("target").kind,"proof");assert.ok(!JSON.stringify(data.get("target")).includes(proof));
windowClient={url:"https://review.example/index.html",focus:async()=>{},postMessage:m=>messages.push(m)};
await trigger("notificationclick",{notification:{close(){},data:{kind:"reminder",id}}});
assert.deepEqual(messages,[{kind:"dk-public-open"}]);assert.equal(data.get("target").id,id);
fail=true;await trigger("push",{data:{json:()=>({kind:"reminder",id})}});assert.equal(shown.at(-1).title,"Calendar reminder");
await trigger("push",{data:{json:()=>{throw Error("invalid")}}});assert.equal(shown.at(-1).title,"Calendar reminder");
console.log("PASS: simulated worker receives real payload shape, detailed/private/generic fallback, proof kept out of notification data and URLs, click handoff, storage failure fallback");
