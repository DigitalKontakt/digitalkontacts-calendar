// IndexedDB is shared only with this isolated origin's service worker.
const DB="dk-public-notifications-review-v1", STORE="local";
function database(){
 return new Promise((resolve,reject)=>{
  const req=indexedDB.open(DB,1);
  req.onupgradeneeded=()=>req.result.createObjectStore(STORE);
  req.onsuccess=()=>resolve(req.result);
  req.onerror=()=>reject(Error("Local notification storage unavailable"));
  req.onblocked=()=>reject(Error("Local notification storage blocked"));
 });
}
async function transaction(mode,operation){
 const db=await database();
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,mode),req=operation(tx.objectStore(STORE));
  let result;
  req.onsuccess=()=>{result=req.result};
  tx.oncomplete=()=>resolve(result);
  tx.onerror=tx.onabort=()=>reject(Error("Local notification storage failed"));
 });}finally{db.close()}
}
export const getLocal=key=>transaction("readonly",store=>store.get(key));
export const setLocal=(key,value)=>transaction("readwrite",store=>store.put(value,key));
export const deleteLocal=key=>transaction("readwrite",store=>store.delete(key));
// The trial uses a generation fence so a slow network result cannot overwrite
// a newer calendar/privacy invalidation from this or another window.
export async function clearSnapshot(){
 const generation=crypto.randomUUID();
 await setLocal("snapshot",{mode:"private",records:{},generation});
 return generation;
}
export async function guardedSnapshot(generation,value){
 const db=await database();
 try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,"readwrite"),store=tx.objectStore(STORE),req=store.get("snapshot");
  let written=false;
  req.onsuccess=()=>{if(req.result?.generation===generation){store.put({...value,generation},"snapshot");written=true}};
  tx.oncomplete=()=>resolve(written);
  tx.onerror=tx.onabort=()=>reject(Error("Local notification storage failed"));
 });}finally{db.close()}
}
