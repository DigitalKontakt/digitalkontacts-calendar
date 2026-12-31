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
