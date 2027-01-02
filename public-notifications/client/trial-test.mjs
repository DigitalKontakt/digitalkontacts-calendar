// Full staged client -> real Worker/D1-style SQLite -> simulated provider.
// Does not require any account, deployment, credentials or real notification.
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {createECDH, hkdfSync,createDecipheriv,randomBytes} from "node:crypto";
import worker from "../worker.mjs";
import {enrollmentBinding,encode} from "../enrollment.mjs";
import {createApi,binding,ApiError} from "./trial-api.mjs";
import {TrialController,reconcile} from "./trial-controller.mjs";
import {notificationFor,randomSecret,opaqueId} from "./reminders.mjs";
const db=new DatabaseSync(":memory:");
for(const f of ["schema.sql","delivery.sql"])db.exec(readFileSync(new URL("../"+f,import.meta.url),"utf8"));
db.exec("PRAGMA foreign_keys=ON");
const wrap=(st,args)=>({
 async run(){return {meta:{changes:Number(st.run(...args).changes)}}},async first(){return st.get(...args)??null},async all(){return {results:st.all(...args)}},
 execute(){return st.columns().length?{results:st.all(...args),meta:{changes:0}}:{meta:{changes:Number(st.run(...args).changes)}}}
});
const DB={prepare(q){return{bind(...args){return wrap(db.prepare(q),args)}}},async batch(ops){db.exec("BEGIN");try{const rows=ops.map(x=>x.execute());db.exec("COMMIT");return rows}catch(e){db.exec("ROLLBACK");throw e}}};
const site="https://calendar.example",apiOrigin="https://worker.example";
const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
const publicKey=encode(await crypto.subtle.exportKey("raw",pair.publicKey));
const env={DB,PUBLIC_SITE_ORIGIN:site,PUBLIC_API_ORIGIN:apiOrigin,TURNSTILE_SITE_KEY:"synthetic-site-key",TURNSTILE_SECRET:"synthetic-only",PUBLIC_ENROLLMENT_ENABLED:"true",PUBLIC_DELIVERY_ENABLED:"true",VAPID_PUBLIC_KEY:publicKey,VAPID_PRIVATE_JWK:JSON.stringify(await crypto.subtle.exportKey("jwk",pair.privateKey))};
const receiver=createECDH("prime256v1");receiver.generateKeys();const auth=randomBytes(16),pub=receiver.getPublicKey();
const jsonSub={endpoint:"https://web.push.apple.com/synthetic-device",keys:{p256dh:encode(pub),auth:encode(auth)}};
let subscription=null,unsubscribed=0;
const manager={async getSubscription(){return subscription},async subscribe(options){assert.equal(options.userVisibleOnly,true);assert.equal(encode(options.applicationServerKey),publicKey);subscription={options:{applicationServerKey:options.applicationServerKey},toJSON:()=>jsonSub,async unsubscribe(){unsubscribed++;subscription=null;return true}};return subscription}};
const values=new Map(),store={async get(k){return structuredClone(values.get(k))},async set(k,v){values.set(k,structuredClone(v))},async delete(k){values.delete(k)},async clearSnapshot(){const generation=randomSecret();values.set("snapshot",{mode:"private",records:{},generation});return generation},async guardedSnapshot(generation,value){if(values.get("snapshot")?.generation!==generation)return false;values.set("snapshot",{...value,generation});return true}};
const challengeMap=new Map(),requests=[],pushes=[];
let lost=null,failBefore=null,conflict=false,permission="granted",valid=true,privacy="details",events=[];
const originalFetch=globalThis.fetch;
globalThis.fetch=async(url,opts)=>{
 if(url.includes("siteverify")){
  const body=JSON.parse(opts.body);assert.equal(body.secret,env.TURNSTILE_SECRET);
  const b=challengeMap.get(body.response);return Response.json(b?{success:true,hostname:"worker.example",action:"dk_enroll",cdata:b}:{success:false});
 }
 assert.equal(url,jsonSub.endpoint);
 // Decrypt the same RFC 8291 payload a real browser would receive.
 const b=Buffer.from(opts.body),salt=b.subarray(0,16),len=b[20],serverPub=b.subarray(21,21+len),encrypted=b.subarray(21+len);
 const hkdf=(ikm,salt,info,len)=>Buffer.from(hkdfSync("sha256",ikm,salt,info,len));
 const ikm=hkdf(receiver.computeSecret(serverPub),auth,Buffer.concat([Buffer.from("WebPush: info\0"),pub,serverPub]),32);
 const key=hkdf(ikm,salt,Buffer.from("Content-Encoding: aes128gcm\0"),16),nonce=hkdf(ikm,salt,Buffer.from("Content-Encoding: nonce\0"),12);
 const decipher=createDecipheriv("aes-128-gcm",key,nonce);decipher.setAuthTag(encrypted.subarray(-16));
 const plain=Buffer.concat([decipher.update(encrypted.subarray(0,-16)),decipher.final()]);assert.equal(plain.at(-1),2);
 const payload=JSON.parse(plain.subarray(0,-1));pushes.push(payload);
 if(payload.kind==="proof")await store.set("proof",{value:payload.proof,receivedAt:Date.now()});
 return new Response(null,{status:201});
};
const fetcher=async(url,options)=>{
 assert.ok(url.startsWith(apiOrigin+"/v2/"));assert.equal(options.redirect,"error");assert.equal(options.credentials,"omit");
 const route=url.slice(apiOrigin.length+4),body=options.body?JSON.parse(options.body):null;
 requests.push({route,body});
 if(failBefore===route){failBefore=null;throw Error("network offline")}
 const req=new Request(url,{...options,headers:{...options.headers,Origin:site}});
 if(conflict&&route==="schedule"){conflict=false;db.prepare("UPDATE device_delivery SET revision=revision+1").run()}
 const result=await worker.fetch(req,env);
 if(lost===route){lost=null;throw Error("network response lost")}
 return result;
};
const client=createApi(site,apiOrigin,fetcher);
const controller=new TrialController({api:client,store,worker:async()=>({pushManager:manager}),challenge:async b=>{const token=randomSecret();challengeMap.set(token,b);return token},events:()=>events,mode:async()=>privacy,permission:()=>permission,valid:()=>valid,scope:site+"|"+apiOrigin});
const event=(id,due,note="Private synthetic dentist note")=>({id,type:"appointment",date:"2027-01-02",status:"planned",due,note});
try{
 assert.throws(()=>createApi(site,site,fetcher));
 assert.equal(await controller.refresh(),null);
 const gen=await store.clearSnapshot();await store.clearSnapshot();assert.equal(await store.guardedSnapshot(gen,{mode:"details",records:{}}),false);
 subscription={toJSON:()=>jsonSub};await assert.rejects(controller.prepareRegistration());await assert.rejects(controller.disable());assert.equal(unsubscribed,0);subscription=null;
 assert.equal(await controller.disable(),"none");
 permission="denied";await assert.rejects(controller.prepareRegistration());permission="granted";
 let prep=await controller.prepareRegistration();assert.equal((await controller.device()).phase,"pending");
 lost="register";await assert.rejects(controller.register(prep));
 let d=await controller.device();assert.equal(d.phase,"pending");assert.ok(d.binding);
 assert.equal(await binding(d.token,jsonSub),await enrollmentBinding(d.token,jsonSub));
 assert.equal((await controller.refresh()).registered,true);assert.equal((await controller.device()).phase,"active");
 await assert.rejects(controller.sync());await controller.startProof();assert.equal(pushes[0].kind,"proof");
 assert.deepEqual(Object.keys(pushes[0]).sort(),["kind","proof"]);
 lost="proof/confirm";await assert.rejects(controller.confirm());assert.equal((await controller.refresh()).verified,true);
 const due=Date.now()+120000;events=[event("event-local-1",due)];
 lost="schedule";await assert.rejects(controller.sync());
 const after=await controller.refresh();assert.equal(after.jobs.length,1);assert.equal(after.revision,1);
 const job=after.jobs[0];assert.equal(job.id,await opaqueId(d.secret,events[0].id,due));
 assert.equal(notificationFor({kind:"reminder",id:job.id},await store.get("snapshot"),due).title,"Appointment reminder");
 assert.match(notificationFor({kind:"reminder",id:job.id},await store.get("snapshot"),due).body,/Private synthetic dentist note/);
 for(const r of requests.filter(r=>r.route==="schedule")){assert.deepEqual(Object.keys(r.body).sort(),["jobs","revision"]);assert.ok(!JSON.stringify(r.body).includes("Private synthetic"));assert.ok(!JSON.stringify(r.body).includes("event-local"))}
 const calls=requests.filter(r=>r.route==="schedule").length;await controller.sync();assert.equal(requests.filter(r=>r.route==="schedule").length,calls); // unchanged no quota spent
 const near=await reconcile([event("event-local-1",due)],after.jobs,d.secret,"details",due+1000);
 assert.equal(near.jobs[0].id,job.id); // retain accepted due/retrying state
 assert.equal((await reconcile([event("new",due)],after.jobs,d.secret,"details",due+1000)).jobs.length,0); // no expired new job
 privacy="private";await controller.refresh();assert.equal(notificationFor({kind:"reminder",id:job.id},await store.get("snapshot"),due).title,"Calendar reminder");
 events=[event("event-local-1",due+60000)];conflict=true;
 await assert.rejects(controller.sync(),e=>e instanceof ApiError&&e.status===409);
 assert.equal((await store.get("snapshot")).mode,"private");
 assert.equal((await controller.refresh()).jobs[0].id,job.id);assert.deepEqual((await store.get("snapshot")).records,{});
 db.prepare("UPDATE device_delivery SET schedule_after=0").run();
 const moved=await controller.sync();assert.notEqual(moved.jobs[0].id,job.id);
 valid=false;await assert.rejects(controller.sync());valid=true;
 env.PUBLIC_DELIVERY_ENABLED="false";assert.equal((await controller.sync(true)).jobs.length,0);
 failBefore="disable";await assert.rejects(controller.disable());assert.equal(unsubscribed,0);assert.equal((await controller.device()).phase,"disable-pending");
 lost="disable";await assert.rejects(controller.disable());assert.equal(unsubscribed,0);assert.equal((await controller.refresh()).registered,false);
 await controller.disable();assert.equal(unsubscribed,1);assert.equal(await controller.device(),null);
 assert.equal(db.prepare("SELECT count(*) AS n FROM public_reminders").get().n,0);
 console.log("PASS: trial client + Worker + SQLite, credential recovery, encrypted proof, lost registration/verification/schedule responses, opaque-only payloads, stale CAS, near-due retention, privacy, paused cancellation, verified removal before unsubscribe");
}finally{globalThis.fetch=originalFetch;db.close()}
