import {notificationFor,isId} from "./reminders.mjs";
import {getLocal,setLocal} from "./store.mjs";
self.addEventListener("install",event=>event.waitUntil(self.skipWaiting()));
self.addEventListener("activate",event=>event.waitUntil(self.clients.claim()));
self.addEventListener("push",event=>event.waitUntil((async()=>{
 let payload;try{payload=event.data?.json()}catch{}
 // Never put proof, credentials, or event details in notification data/URLs.
 if(payload?.kind==="proof"&&isId(payload.proof)){
  try{await setLocal("proof",{value:payload.proof,receivedAt:Date.now()})}catch{}
 }
 let snapshot;try{snapshot=await getLocal("snapshot")}catch{}
 const {title,...options}=notificationFor(payload,snapshot);
 await self.registration.showNotification(title,{...options,icon:new URL("icon.svg",self.registration.scope).href});
})()));
self.addEventListener("notificationclick",event=>{
 event.notification.close();
 event.waitUntil((async()=>{
  const scope=new URL(self.registration.scope),data=event.notification.data;
  // Keep the destination in local storage; never include private text or proof in a URL.
  const target=data?.kind==="reminder"&&isId(data.id)?{kind:"reminder",id:data.id}:data?.kind==="preview"&&isId(data.id)?{kind:"preview",id:data.id}:data?.kind==="proof"?{kind:"proof"}:{kind:"calendar"};
  try{await setLocal("target",{...target,at:Date.now()})}catch{}
  const windows=await self.clients.matchAll({type:"window",includeUncontrolled:true});
  const current=windows.find(c=>{const url=new URL(c.url);return url.origin===scope.origin&&url.pathname.startsWith(scope.pathname);});
  if(current){await current.focus();current.postMessage({kind:"dk-public-open"});return}
  await self.clients.openWindow(scope.href);
 })());
});
