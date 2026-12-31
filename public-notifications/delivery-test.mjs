import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createHash, hkdfSync, createDecipheriv, createECDH, randomBytes} from "node:crypto";
import worker from "./worker.mjs";
import {encode,digest} from "./enrollment.mjs";
import {pushEndpoint,deliveryKeys} from "./web-push.mjs";
const db=new DatabaseSync(":memory:");
for(const f of ["schema.sql","delivery.sql"])db.exec(readFileSync(new URL(f,import.meta.url),"utf8"));
db.exec("PRAGMA foreign_keys=ON");
const wrap=(st,args)=>({
  async run(){return {meta:{changes:Number(st.run(...args).changes)}}},
  async first(){return st.get(...args)??null},
  async all(){return {results:st.all(...args)}},
  _execute(){if(st.columns().length)return {results:st.all(...args),meta:{changes:0}};return {meta:{changes:Number(st.run(...args).changes)}}}
});
const DB={prepare(q){return{bind(...args){return wrap(db.prepare(q),args)}}},async batch(ops){
  db.exec("BEGIN");try{const result=ops.map(x=>x._execute());db.exec("COMMIT");return result}catch(e){db.exec("ROLLBACK");throw e;}
}};
const t=n=>Buffer.alloc(32,n).toString("base64url");
const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const privateJwk=await crypto.subtle.exportKey("jwk",pair.privateKey);
const publicKey=encode(await crypto.subtle.exportKey("raw",pair.publicKey));
const env={DB,PUBLIC_SITE_ORIGIN:"https://calendar.example",PUBLIC_DELIVERY_ENABLED:"true",VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_JWK:JSON.stringify(privateJwk)};
const closed={...env,PUBLIC_DELIVERY_ENABLED:"false"};
const mismatched={...env,VAPID_PRIVATE_JWK:JSON.stringify({...privateJwk,d:t(9)})};
assert.equal(await deliveryKeys(mismatched),null);
assert.equal(await deliveryKeys(closed),null);
const receiver=createECDH("prime256v1");receiver.generateKeys();
const auth=randomBytes(16), pub=receiver.getPublicKey();
const endpoint=n=>"https://web.push.apple.com/device-"+n;
const add=async n=>db.prepare("INSERT INTO enrollment_devices VALUES(?,?,?,?,?,?,?)").run("device-"+n,await digest(t(n)),endpoint(n),encode(pub),encode(auth),t(n+100),Date.now());
await add(1);await add(2);await add(3);
const request=(path,n,data={},config=env,origin=env.PUBLIC_SITE_ORIGIN)=>worker.fetch(new Request("https://worker.example"+path,{method:"POST",headers:{Origin:origin,"Content-Type":"application/json",...(n?{Authorization:"Bearer "+t(n)}:{})},body:JSON.stringify(data)}),config);
const response=async(...args)=>{const r=await request(...args);return {status:r.status,data:await r.json()}};
const originalFetch=globalThis.fetch, sent=[];let pushStatus=201, hook=null;
const b64decode=s=>Buffer.from(s,"base64url");
function decrypt(body){
  const b=Buffer.from(body),salt=b.subarray(0,16),len=b[20],serverPub=b.subarray(21,21+len),encrypted=b.subarray(21+len);
  assert.equal(b.readUInt32BE(16),4096);
  const shared=receiver.computeSecret(serverPub);
  const hkdf=(ikm,salt,info,len)=>Buffer.from(hkdfSync("sha256",ikm,salt,info,len));
  const ikm=hkdf(shared,auth,Buffer.concat([Buffer.from("WebPush: info\0"),pub,serverPub]),32);
  const key=hkdf(ikm,salt,Buffer.from("Content-Encoding: aes128gcm\0"),16);
  const nonce=hkdf(ikm,salt,Buffer.from("Content-Encoding: nonce\0"),12);
  const dec=createDecipheriv("aes-128-gcm",key,nonce);
  dec.setAuthTag(encrypted.subarray(-16));const plain=Buffer.concat([dec.update(encrypted.subarray(0,-16)),dec.final()]);
  assert.equal(plain.at(-1),2);return JSON.parse(plain.subarray(0,-1));
}
globalThis.fetch=async(url,opts)=>{
  assert.ok(url.startsWith("https://web.push.apple.com/device-"));
  assert.equal(opts.redirect,"error");assert.equal(opts.method,"POST");assert.equal(opts.headers["Content-Encoding"],"aes128gcm");
  const m=opts.headers.Authorization.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(m[2],publicKey);
  const [h,p,s]=m[1].split(".");
  assert.equal(JSON.parse(b64decode(p)).aud,"https://web.push.apple.com");
  assert.equal(JSON.parse(b64decode(p)).sub,env.PUBLIC_SITE_ORIGIN);
  assert.ok(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},pair.publicKey,b64decode(s),Buffer.from(h+"."+p)));
  const payload=decrypt(opts.body);sent.push({url,payload});if(hook)await hook();return new Response(null,{status:pushStatus});
};
const state=n=>db.prepare("SELECT * FROM device_delivery WHERE device_id=?").get("device-"+n);
const job=(n,id)=>db.prepare("SELECT * FROM public_reminders WHERE device_id=? AND id=?").get("device-"+n,id);
const tick=async(config=env)=>{let work;await worker.scheduled({},config,{waitUntil(p){work=p}});await work;};
const future=()=>Date.now()+120000;
const unlock=n=>db.prepare("UPDATE device_delivery SET schedule_after=0 WHERE device_id=?").run("device-"+n);
const due=(n,id)=>db.prepare("UPDATE public_reminders SET due_at=?,next_attempt_at=? WHERE device_id=? AND id=?").run(Date.now()-1000,Date.now()-1000,"device-"+n,id);
const schedule=async(n,revision,jobs,config=env)=>response("/v2/schedule",n,{revision,jobs},config);
try{
  for(const bad of ["http://web.push.apple.com/a","https://web.push.apple.com.evil.test/a","https://web.push.apple.com/a?redirect=x","https://web.push.apple.com/a/b","https://fcm.googleapis.com/other/a","https://updates.push.services.mozilla.com/a","https://user@web.push.apple.com/a"])assert.throws(()=>pushEndpoint(bad));
  for(const good of [endpoint(1),"https://fcm.googleapis.com/fcm/send/Abc:123","https://updates.push.services.mozilla.com/wpush/v2/abc"])assert.equal(pushEndpoint(good).href,good);
  assert.equal((await request("/v2/proof/start",1,{},closed)).status,503);
  assert.equal((await request("/v2/proof/start",1,{},mismatched)).status,503);
  assert.equal((await request("/v2/proof/start",null)).status,401);
  assert.equal((await request("/v2/proof/start",99)).status,401);
  assert.equal((await request("/v2/proof/start",1,{},env,"https://else.example")).status,403);
  assert.equal((await schedule(1,0,[{id:t(20),due:future()}])).status,403);
  assert.equal(sent.length,0);
  const started=await Promise.all([response("/v2/proof/start",1),response("/v2/proof/start",1)]);
  assert.deepEqual(started.map(x=>x.status).sort(),[202,429]);
  assert.equal(sent.length,1);
  assert.equal(sent[0].payload.kind,"proof");
  const code=sent[0].payload.proof;assert.deepEqual(started.find(x=>x.status===202).data,{verificationRequested:true});
  assert.notEqual(state(1).proof_hash,code);
  assert.equal((await request("/v2/proof/confirm",2,{proof:code})).status,403);
  assert.equal((await request("/v2/proof/confirm",1,{proof:t(23)})).status,403);
  assert.equal((await request("/v2/proof/confirm",1,{proof:code})).status,200);
  assert.equal((await request("/v2/proof/confirm",1,{proof:code})).status,403);
  assert.deepEqual((await response("/v2/device",1)).data,{registered:true,verified:true,deliveryAvailable:true,revision:0});
  await request("/v2/proof/start",2);
  const code2=sent.at(-1).payload.proof;
  db.prepare("UPDATE device_delivery SET proof_expires=0,proof_after=0 WHERE device_id='device-2'").run();
  assert.equal((await request("/v2/proof/confirm",2,{proof:code2})).status,403);
  await request("/v2/proof/start",2);
  assert.equal((await request("/v2/proof/confirm",2,{proof:sent.at(-1).payload.proof})).status,200);
  assert.equal((await schedule(1,0,[{id:t(24),due:future(),title:"private"}])).status,400);
  assert.deepEqual((await response("/v2/snapshot",1)).data,{registered:true,verified:true,deliveryAvailable:true,revision:0,jobs:[]});
  assert.deepEqual((await response("/v2/snapshot",99)).data,{registered:false,verified:false,deliveryAvailable:false,revision:0,jobs:[]});
  const ids=[t(20),t(21)],jobs=ids.map(id=>({id,due:future()}));
  assert.equal((await schedule(1,0,jobs)).status,200);
  const snap=(await response("/v2/snapshot",1)).data;
  assert.equal(snap.revision,1);assert.deepEqual(snap.jobs.sort((a,b)=>a.id.localeCompare(b.id)),jobs.map(j=>({...j,state:"queued"})).sort((a,b)=>a.id.localeCompare(b.id)));
  assert.equal((await schedule(1,1,jobs)).status,429);unlock(1);
  assert.equal((await schedule(1,0,[])).status,409);
  assert.equal((await schedule(2,0,[jobs[0]])).status,200);
  const race=await Promise.all([schedule(1,1,[jobs[0]]),schedule(1,1,[jobs[1]])]);
  assert.deepEqual(race.map(x=>x.status).sort(),[200,409]);
  unlock(1);assert.equal((await schedule(1,2,jobs)).status,200);
  assert.equal((await schedule(1,3,[{id:t(22),due:Date.now()+31*86400000}])).status,400);
  due(1,ids[0]);await tick(closed);
  assert.equal(job(1,ids[0]).attempt_count,0);
  const prior=sent.length;await Promise.all([tick(),tick()]);
  assert.equal(sent.length,prior+1);assert.deepEqual(sent.at(-1).payload,{kind:"reminder",id:ids[0]});
  assert.equal(job(1,ids[0]).state,"sent");await tick();assert.equal(sent.length,prior+1);
  // Retry transient failures, capped; no duplicate on success.
  due(1,ids[1]);pushStatus=503;await tick();
  assert.equal(job(1,ids[1]).state,"queued");assert.equal(job(1,ids[1]).attempt_count,1);
  assert.ok(job(1,ids[1]).next_attempt_at>Date.now());
  db.prepare("UPDATE public_reminders SET next_attempt_at=0 WHERE device_id='device-1' AND id=?").run(ids[1]);pushStatus=201;await tick();
  assert.equal(job(1,ids[1]).state,"sent");
  // Pausing does not prevent cancellation, and another device's identical ID remains.
  assert.equal((await schedule(1,3,[],closed)).status,200);assert.equal(job(1,ids[0]),undefined);assert.ok(job(2,ids[0]));
  assert.deepEqual(await schedule(1,4,[],closed),{status:200,data:{revision:4,jobs:[]}});
  // Provider 410 revokes exact subscription and removes jobs.
  due(2,ids[0]);pushStatus=410;await tick();
  assert.equal((await response("/v2/device",2)).data.registered,false);assert.equal(job(2,ids[0]),undefined);
  // Revocation and listener cancellation while delivery paused.
  assert.equal((await request("/v2/disable",1,{},closed)).status,200);assert.equal(state(1),undefined);
  assert.equal((await response("/v2/device",1)).data.registered,false);
  console.log("PASS: authenticated possession proof, actual Web Push decryption/VAPID verification, isolation, revision CAS, cooldown, retries, cancellation, revocation");
  // A replaced schedule is never overwritten by the completion of an older send.
  await add(4);pushStatus=201;await request("/v2/proof/start",4);
  await request("/v2/proof/confirm",4,{proof:sent.at(-1).payload.proof});
  const id4=t(30);await schedule(4,0,[{id:id4,due:future()}]);due(4,id4);unlock(4);
  const editedDue=future();
  hook=async()=>{hook=null;assert.equal((await schedule(4,1,[{id:id4,due:editedDue}])).status,200);};
  await tick();assert.equal(job(4,id4).due_at,editedDue);assert.equal(job(4,id4).state,"queued");assert.equal(job(4,id4).attempt_count,0);
  due(4,id4);pushStatus=429;await tick();assert.equal(job(4,id4).attempt_count,1);
  assert.ok(job(4,id4).next_attempt_at>=Date.now()+295000);
  for(let i=0;i<2;i++){db.prepare("UPDATE public_reminders SET next_attempt_at=0 WHERE device_id='device-4' AND id=?").run(id4);await tick();}
  assert.equal(job(4,id4).state,"failed");assert.equal(job(4,id4).attempt_count,3);
  const before=sent.length;await tick();assert.equal(sent.length,before);
  db.prepare("UPDATE device_delivery SET schedule_count=30,schedule_window=?,schedule_after=0 WHERE device_id='device-4'").run(Date.now());
  assert.equal((await schedule(4,2,[{id:id4,due:future()}])).status,429);
  assert.equal((await schedule(4,2,[],closed)).status,200);
  // Proof budget follows endpoint across revocation, not a newly issued device credential.
  await add(5);pushStatus=503;await request("/v2/proof/start",5);
  db.prepare("UPDATE device_delivery SET proof_after=0 WHERE device_id='device-5'").run();
  await request("/v2/proof/start",5);
  db.prepare("UPDATE device_delivery SET proof_after=0 WHERE device_id='device-5'").run();
  const proofCount=sent.length;assert.equal((await request("/v2/proof/start",5)).status,429);assert.equal(sent.length,proofCount);
  console.log("PASS: edit during send, 429 backoff, retry exhaustion, schedule quota and proof quota");
  // Exhaust global send capacity and prove no network transfer.
  for(let i=0;i<120;i++)db.prepare("INSERT INTO push_attempts VALUES(?,?,?,?)").run("quota-"+i,t(44),"reminder",Date.now());
  const count=sent.length;assert.equal((await request("/v2/proof/start",3)).status,429);assert.equal(sent.length,count);
  console.log("PASS: global budget fails closed before outbound delivery");
}finally{globalThis.fetch=originalFetch;db.close();}
