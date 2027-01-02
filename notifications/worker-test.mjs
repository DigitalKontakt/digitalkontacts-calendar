import assert from 'node:assert/strict';
import fs from 'node:fs';
const source=fs.readFileSync(new URL('./worker.mjs',import.meta.url),'utf8')+'\nexport { encryptPush,vapid,endpoint,hkdf,b64,un64 };';
const {default:worker,encryptPush,vapid,endpoint,hkdf,b64,un64}=await import('data:text/javascript;base64,'+Buffer.from(source).toString('base64'));
const enc=new TextEncoder();
const concat=(...a)=>Buffer.concat(a.map(x=>Buffer.from(x)));
const ua=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
const pub=new Uint8Array(await crypto.subtle.exportKey('raw',ua.publicKey));
const auth=crypto.getRandomValues(new Uint8Array(16));
const encrypted=await encryptPush(b64(pub),b64(auth),'hello');
const salt=encrypted.slice(0,16),size=new DataView(encrypted.buffer).getUint32(16);
assert.equal(size,4096);const len=encrypted[20],server=encrypted.slice(21,21+len);
assert.equal(len,65);
const serverKey=await crypto.subtle.importKey('raw',server,{name:'ECDH',namedCurve:'P-256'},false,[]);
const shared=await crypto.subtle.deriveBits({name:'ECDH',public:serverKey},ua.privateKey,256);
const ikm=await hkdf(shared,auth,concat(enc.encode('WebPush: info'),[0],pub,server),32);
const cek=await hkdf(ikm,salt,enc.encode('Content-Encoding: aes128gcm\0'),16);
const nonce=await hkdf(ikm,salt,enc.encode('Content-Encoding: nonce\0'),12);
const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['decrypt']);
const plaintext=new Uint8Array(await crypto.subtle.decrypt({name:'AES-GCM',iv:nonce},key,encrypted.slice(21+len)));
assert.equal(new TextDecoder().decode(plaintext.slice(0,-1)),'hello');assert.equal(plaintext.at(-1),2);
const es=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const jwk=await crypto.subtle.exportKey('jwk',es.privateKey);
const raw=new Uint8Array(await crypto.subtle.exportKey('raw',es.publicKey));
const authHeader=await vapid('https://web.push.apple.com/example',{jwk,publicKey:b64(raw)});
const jwt=authHeader.match(/t=([^,]+),/)[1], parts=jwt.split('.');
assert.equal(JSON.parse(new TextDecoder().decode(un64(parts[1]))).aud,'https://web.push.apple.com');
assert.ok(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},es.publicKey,un64(parts[2]),enc.encode(parts.slice(0,2).join('.'))));
for(const u of ['https://localhost','http://web.push.apple.com/a','https://web.push.apple.com.evil.test/a','https://web.push.apple.com:444/a','https://user@web.push.apple.com/a'])assert.throws(()=>endpoint(u));
assert.equal(endpoint('https://web.push.apple.com/a'),'https://web.push.apple.com/a');
const root=await worker.fetch(new Request('https://worker.example/'),{});assert.equal(root.status,200);assert.equal((await root.json()).configured,false);
const pre=await worker.fetch(new Request('https://worker.example/v1/register',{method:'OPTIONS',headers:{Origin:'https://digitalkontacts-2-private-review.diligentjuice256.chatgpt.site'}}),{});assert.equal(pre.status,204);
const denied=await worker.fetch(new Request('https://worker.example/',{headers:{Origin:'https://evil.example'}}),{});assert.equal(denied.status,403);
const unconfigured=await worker.fetch(new Request('https://worker.example/v1/register',{method:'POST',body:'{}',headers:{'content-type':'application/json'}}),{});assert.equal(unconfigured.status,503);
console.log('PASS: encrypted push round-trip, VAPID signature, strict endpoint validation, CORS, setup gating');

const testToken=b64(crypto.getRandomValues(new Uint8Array(32)));
const testDevice={id:"mock-device",endpoint:"https://web.push.apple.com/mock",p256dh:b64(pub),auth:b64(auth)};
let lastActivity=0,networkCount=0,pushStatus=201;
const sqlSeen=[];
const testEnv={PILOT_KEY:"synthetic-test-key-not-a-real-secret",DB:{prepare(sql){sqlSeen.push(sql);let args=[];return {bind(...a){args=a;return this},async first(){if(sql.startsWith("SELECT id,endpoint"))return testDevice;if(sql.startsWith("SELECT private_jwk"))return {private_jwk:JSON.stringify(jwk)};throw Error("unexpected query")},async run(){if(sql.startsWith("CREATE TABLE"))return {};if(sql.startsWith("UPDATE devices SET updated_at")){if(lastActivity>args[2])return {meta:{changes:0}};lastActivity=args[0];return {meta:{changes:1}}}throw Error("unexpected write")}}}}};
const origFetch=globalThis.fetch;
globalThis.fetch=async (url,opts)=>{assert.equal(url,testDevice.endpoint);assert.equal(opts.method,"POST");assert.equal(opts.redirect,"error");assert.ok(opts.body instanceof Uint8Array);networkCount++;return new Response(null,{status:pushStatus})};
const req=(authToken)=>new Request("https://worker.example/v1/test",{method:"POST",headers:{"Content-Type":"application/json",...(authToken?{Authorization:"Bearer "+authToken}:{})},body:"{}"});
try{
 const unauthorized=await worker.fetch(req(),testEnv);assert.equal(unauthorized.status,401);assert.equal(networkCount,0);
 const accepted=await worker.fetch(req(testToken),testEnv);assert.equal(accepted.status,200);assert.equal((await accepted.json()).ok,true);assert.equal(networkCount,1);
 const limited=await worker.fetch(req(testToken),testEnv);assert.equal(limited.status,429);assert.equal(networkCount,1);
 lastActivity=0;pushStatus=410;const expired=await worker.fetch(req(testToken),testEnv);assert.equal(expired.status,410);
 assert.equal(networkCount,2);assert.ok(sqlSeen.every(s=>!s.includes("reminders")));
 console.log("PASS: authenticated one-device server test, atomic cooldown, subscription expiry, no scheduled reminder writes");
}finally{globalThis.fetch=origFetch}

const scheduledId="pilot-scheduled-test",testJobs=new Map();let scheduledSends=0;
const testKey=(deviceId,id)=>deviceId+"|"+id;
const scheduledEnv={PILOT_KEY:"synthetic-test-key-not-a-real-secret",DB:{prepare(sql){let a=[];return {
 bind(...args){a=args;return this},
 async first(){
  if(sql.startsWith("SELECT id,endpoint"))return testDevice;
  if(sql.startsWith("SELECT private_jwk"))return {private_jwk:JSON.stringify(jwk)};
  if(sql.startsWith("SELECT due_at"))return testJobs.get(testKey(a[0],a[1]))||null;
  if(sql.startsWith("SELECT endpoint,p256dh"))return testDevice;
  if(sql.startsWith("SELECT id FROM reminders")){const j=testJobs.get(testKey(a[0],a[1]));return j&&j.lease_until===a[2]?j:null}
  throw Error("Unexpected SELECT "+sql);
 },
 async all(){if(sql.startsWith("SELECT device_id,id,due_at"))return {results:[...testJobs.values()].filter(j=>j.next_attempt_at<=a[0]&&j.lease_until<=a[1]).slice(0,3)};throw Error("Unexpected all "+sql)},
 async run(){
  if(sql.startsWith("CREATE TABLE"))return {};
  if(sql.startsWith("INSERT INTO reminders")&&sql.includes("DO NOTHING")){const k=testKey(a[0],a[1]);if(testJobs.has(k))return {meta:{changes:0}};testJobs.set(k,{device_id:a[0],id:a[1],due_at:a[2],next_attempt_at:a[3],attempt_count:0,lease_until:0});return {meta:{changes:1}}}
  if(sql.startsWith("DELETE FROM reminders WHERE (due_at")){for(const [k,j] of testJobs)if((j.due_at<a[0]||(j.id===a[1]&&j.due_at<a[2]))&&j.lease_until<a[3])testJobs.delete(k);return {}}
  if(sql.startsWith("UPDATE reminders SET lease_until")){const j=testJobs.get(testKey(a[1],a[2]));if(!j||j.due_at!==a[3]||j.lease_until>a[4]||j.next_attempt_at>a[5])return {meta:{changes:0}};j.lease_until=a[0];return {meta:{changes:1}}}
  if(sql.startsWith("DELETE FROM reminders WHERE device_id=? AND id=?")){const k=testKey(a[0],a[1]);const j=testJobs.get(k);if(j&&(a.length===2||j.lease_until===a[2]))testJobs.delete(k);return {}}
  throw Error("Unexpected write "+sql)
 }
}}}};
const scheduledReq=(path,token=testToken,body={})=>new Request("https://worker.example"+path,{method:"POST",headers:{"Content-Type":"application/json",...(token?{Authorization:"Bearer "+token}:{})},body:JSON.stringify(body)});
const tick=async()=>{let work;await worker.scheduled({},scheduledEnv,{waitUntil(p){work=p}});await work};
globalThis.fetch=async(url,opts)=>{assert.equal(url,testDevice.endpoint);assert.equal(opts.headers.TTL,"300");scheduledSends++;return new Response(null,{status:201})};
try{
 assert.equal((await worker.fetch(scheduledReq("/v1/test/schedule",null),scheduledEnv)).status,401);
 const first=await worker.fetch(scheduledReq("/v1/test/schedule"),scheduledEnv);assert.equal(first.status,200);const data=await first.json();assert.ok(data.due>=Date.now()+119000&&data.due<=Date.now()+120000);assert.equal(testJobs.size,1);
 const repeat=await (await worker.fetch(scheduledReq("/v1/test/schedule"),scheduledEnv)).json();assert.equal(repeat.due,data.due);assert.equal(testJobs.size,1);
 await tick();assert.equal(scheduledSends,0);
 assert.equal((await worker.fetch(scheduledReq("/v1/schedule",testToken,{jobs:[{id:scheduledId,due:Date.now()+180000}]}),scheduledEnv)).status,400);
 assert.equal((await worker.fetch(scheduledReq("/v1/test/cancel"),scheduledEnv)).status,200);assert.equal(testJobs.size,0);
 await tick();assert.equal(scheduledSends,0);
 await worker.fetch(scheduledReq("/v1/test/schedule"),scheduledEnv);
 const job=testJobs.get(testKey(testDevice.id,scheduledId));job.due_at=job.next_attempt_at=Date.now()-1000;
 await tick();assert.equal(scheduledSends,1);assert.equal(testJobs.size,0);
 await tick();assert.equal(scheduledSends,1);
 await worker.fetch(scheduledReq("/v1/test/schedule"),scheduledEnv);const stale=testJobs.get(testKey(testDevice.id,scheduledId));stale.due_at=stale.next_attempt_at=Date.now()-700000;await tick();assert.equal(scheduledSends,1);assert.equal(testJobs.size,0);
 console.log("PASS: authorized scheduled test, deduplication, future due time, cancellation, due dispatch, test expiry and reserved ID");
}finally{globalThis.fetch=origFetch}
