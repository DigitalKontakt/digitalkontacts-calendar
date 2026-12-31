// DigitalKontacts private notification pilot. No external packages or paid APIs.
const ORIGIN = "https://digitalkontacts-2-private-review.diligentjuice256.chatgpt.site";
const SCHEDULED_TEST_ID = "pilot-scheduled-test";
const enc = new TextEncoder();
const bytes = s => enc.encode(s);
const b64 = a => btoa(String.fromCharCode(...new Uint8Array(a))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
const un64 = s => Uint8Array.from(atob(s.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(s.length/4)*4,"=")), c=>c.charCodeAt(0));
const join = (...a) => {const r=new Uint8Array(a.reduce((n,v)=>n+v.length,0));let o=0;for(const v of a){r.set(v,o);o+=v.length}return r};
const hash = async s => b64(await crypto.subtle.digest("SHA-256",bytes(s)));
const now = ()=>Date.now();
const validToken = s => typeof s==="string"&&/^[A-Za-z0-9_-]{43}$/.test(s);
function endpoint(value) {
  if(typeof value!=="string"||value.length>2048)throw Error("Invalid endpoint");
  const u=new URL(value), host=u.hostname;
  if(u.protocol!=="https:"||u.username||u.password||u.port||u.hash||
    !(host==="web.push.apple.com"||host.endsWith(".push.apple.com")||host==="fcm.googleapis.com"||host==="updates.push.services.mozilla.com"))throw Error("Unsupported push provider");
  return u.href;
}
function reply(status,data,origin=ORIGIN) {
  return new Response(status===204?null:JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","Access-Control-Allow-Origin":origin,"Vary":"Origin","Access-Control-Allow-Methods":"GET, POST, OPTIONS","Access-Control-Allow-Headers":"Content-Type, Authorization"}});
}
async function body(req) {
  if(!req.headers.get("content-type")?.startsWith("application/json"))throw Error("Expected JSON");
  const reader=req.body?.getReader();if(!reader) throw Error("Missing body");
  let chunks=[],size=0;
  try {while(true){const {value,done}=await reader.read();if(done)break;size+=value.length;if(size>32768){await reader.cancel();throw Error("Body too large")}chunks.push(value)}}finally{reader.releaseLock()}
  const obj=JSON.parse(new TextDecoder().decode(join(...chunks)));
  if(!obj||typeof obj!=="object"||Array.isArray(obj))throw Error("Expected object");
  return obj;
}
async function pilotOk(env,value) {
  if(typeof env.PILOT_KEY!=="string"||env.PILOT_KEY.length<24||typeof value!=="string"||value.length>256)return false;
  const a=await hash(env.PILOT_KEY),b=await hash(value);let diff=0;for(let i=0;i<a.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
async function keys(env) {
  await env.DB.prepare("CREATE TABLE IF NOT EXISTS push_config (id TEXT PRIMARY KEY, private_jwk TEXT NOT NULL)").run();
  let row=await env.DB.prepare("SELECT private_jwk FROM push_config WHERE id='vapid'").first();
  if(!row){
    const pair=await crypto.subtle.generateKey({name:"ECDSA",namedCurve:"P-256"},true,["sign","verify"]);
    const jwk=await crypto.subtle.exportKey("jwk",pair.privateKey);
    await env.DB.prepare("INSERT OR IGNORE INTO push_config VALUES ('vapid',?)").bind(JSON.stringify(jwk)).run();
    row=await env.DB.prepare("SELECT private_jwk FROM push_config WHERE id='vapid'").first();
  }
  const jwk=JSON.parse(row.private_jwk);
  return {jwk,publicKey:b64(join(Uint8Array.of(4),un64(jwk.x),un64(jwk.y)))};
}
async function device(req,env) {
  const token=req.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if(!token)return null;
  return env.DB.prepare("SELECT id,endpoint,p256dh,auth FROM devices WHERE token_hash=?").bind(await hash(token)).first();
}
async function hkdf(ikm,salt,info,len) {
  const key=await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,len*8));
}
async function encryptPush(p256dh,auth,payload) {
  const ua=un64(p256dh),authSecret=un64(auth);
  const receiver=await crypto.subtle.importKey("raw",ua,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const sender=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const pub=new Uint8Array(await crypto.subtle.exportKey("raw",sender.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiver},sender.privateKey,256));
  const ikm=await hkdf(shared,authSecret,join(bytes("WebPush: info"),Uint8Array.of(0),ua,pub),32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await hkdf(ikm,salt,bytes("Content-Encoding: aes128gcm\0"),16);
  const nonce=await hkdf(ikm,salt,bytes("Content-Encoding: nonce\0"),12);
  const cipher=await crypto.subtle.importKey("raw",cek,"AES-GCM",false,["encrypt"]);
  const data=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},cipher,join(bytes(payload),Uint8Array.of(2))));
  return join(salt,Uint8Array.of(0,0,16,0,pub.length),pub,data);
}
async function vapid(endpointUrl,keyInfo) {
  const jwt=b64(bytes(JSON.stringify({typ:"JWT",alg:"ES256"})))+"."+b64(bytes(JSON.stringify({aud:new URL(endpointUrl).origin,exp:Math.floor(now()/1000)+3600,sub:ORIGIN})));
  const key=await crypto.subtle.importKey("jwk",keyInfo.jwk,{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
  const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},key,bytes(jwt));
  return "vapid t="+jwt+"."+b64(sig)+", k="+keyInfo.publicKey;
}
async function send(row,keyInfo,kind="reminder",reminderId) {
  const payload=kind==="reminder"&&validToken(reminderId)?{kind,id:reminderId}:{kind};
  const url=endpoint(row.endpoint),data=await encryptPush(row.p256dh,row.auth,JSON.stringify(payload));
  const res=await fetch(url,{method:"POST",redirect:"error",headers:{Authorization:await vapid(url,keyInfo),TTL:kind==="scheduled-test"?"300":"3600",Urgency:"normal","Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm"},body:data,signal:AbortSignal.timeout(10000)});
  const status=res.status;await res.body?.cancel();return status;
}
async function dispatch(env) {
  if(!env.PILOT_KEY||env.PILOT_KEY.length<24)return;
  const time=now();
  // Keep each invocation small for the free plan; expired jobs are removed.
  await env.DB.prepare("DELETE FROM reminders WHERE (due_at<? OR (id=? AND due_at<?)) AND lease_until<?").bind(time-86400000,SCHEDULED_TEST_ID,time-600000,time).run();
  const {results}=await env.DB.prepare("SELECT device_id,id,due_at,attempt_count FROM reminders WHERE next_attempt_at<=? AND lease_until<=? ORDER BY next_attempt_at LIMIT 3").bind(time,time).all();
  if(!results.length)return;
  const keyInfo=await keys(env);
  for(const r of results){
    const lease=now()+60000;
    const claimed=await env.DB.prepare("UPDATE reminders SET lease_until=? WHERE device_id=? AND id=? AND due_at=? AND lease_until<=? AND next_attempt_at<=?").bind(lease,r.device_id,r.id,r.due_at,time,time).run();
    if(!claimed.meta.changes)continue;
    const row=await env.DB.prepare("SELECT endpoint,p256dh,auth FROM devices WHERE id=?").bind(r.device_id).first();
    if(!row)continue;
    // Check again before sending; edits and cancellation can remove the lease.
    const active=await env.DB.prepare("SELECT id FROM reminders WHERE device_id=? AND id=? AND lease_until=?").bind(r.device_id,r.id,lease).first();
    if(!active)continue;
    let status=0;try{status=await send(row,keyInfo,r.id===SCHEDULED_TEST_ID?"scheduled-test":"reminder",r.id)}catch{}
    if(status===404||status===410){
      // Only remove the exact expired subscription; a concurrent renewal may
      // already have replaced its endpoint or encryption keys. D1 cascades
      // the delete to reminders only when the device row actually matches.
      await env.DB.prepare("DELETE FROM devices WHERE id=? AND endpoint=? AND p256dh=? AND auth=?").bind(r.device_id,row.endpoint,row.p256dh,row.auth).run();
      // If the subscription was renewed during delivery, release this job
      // for the new subscription without touching an edited/cancelled job.
      await env.DB.prepare("UPDATE reminders SET lease_until=0 WHERE device_id=? AND id=? AND lease_until=?").bind(r.device_id,r.id,lease).run();continue;
    }
    if((status>=200&&status<300)||r.attempt_count>=4||(status>=400&&status<500&&status!==429)){
      await env.DB.prepare("DELETE FROM reminders WHERE device_id=? AND id=? AND lease_until=?").bind(r.device_id,r.id,lease).run();
    }else{
      await env.DB.prepare("UPDATE reminders SET attempt_count=attempt_count+1,lease_until=0,next_attempt_at=? WHERE device_id=? AND id=? AND lease_until=?").bind(now()+Math.min(3600000,60000*2**r.attempt_count),r.device_id,r.id,lease).run();
    }
  }
}
const worker={
  async fetch(req,env) {
    const url=new URL(req.url),origin=req.headers.get("Origin");
    if(origin&&origin!==ORIGIN)return new Response("Forbidden",{status:403});
    if(req.method==="OPTIONS")return reply(204,null);
    if(req.method==="GET"&&url.pathname==="/")return reply(200,{service:"DigitalKontacts notification pilot",configured:typeof env.PILOT_KEY==="string"&&env.PILOT_KEY.length>=24});
    if(req.method!=="POST")return reply(404,{error:"Not found"});
    if(!env.DB||!env.PILOT_KEY||env.PILOT_KEY.length<24)return reply(503,{error:"Pilot not configured"});
    try{
      const data=await body(req);
      if(url.pathname==="/v1/key"){
        if(!await pilotOk(env,data.pilot))return reply(401,{error:"Invalid pilot access"});
        return reply(200,{publicKey:(await keys(env)).publicKey});
      }
      if(url.pathname==="/v1/register"){
        if(!await pilotOk(env,data.pilot))return reply(401,{error:"Invalid pilot access"});
        const s=data.subscription,token=data.token;
        if(!validToken(token)||!s||typeof s.keys?.p256dh!=="string"||typeof s.keys?.auth!=="string"||!/^[A-Za-z0-9_-]{87}$/.test(s.keys.p256dh)||!/^[A-Za-z0-9_-]{22}$/.test(s.keys.auth))return reply(400,{error:"Invalid subscription"});
        const ep=endpoint(s.endpoint),p=un64(s.keys.p256dh),a=un64(s.keys.auth);
        if(p.length!==65||a.length!==16)return reply(400,{error:"Invalid subscription keys"});
        await crypto.subtle.importKey("raw",p,{name:"ECDH",namedCurve:"P-256"},false,[]);
        const h=await hash(token),t=now(),id=crypto.randomUUID();
        const existing=await env.DB.prepare("SELECT id FROM devices WHERE token_hash=?").bind(h).first();
        if(existing){
          await env.DB.prepare("UPDATE devices SET endpoint=?,p256dh=?,auth=?,updated_at=? WHERE id=?").bind(ep,s.keys.p256dh,s.keys.auth,t,existing.id).run();
        }else{
          const result=await env.DB.prepare("INSERT OR IGNORE INTO devices (id,token_hash,endpoint,p256dh,auth,created_at,updated_at) SELECT ?,?,?,?,?,?,? WHERE (SELECT COUNT(*) FROM devices)<20").bind(id,h,ep,s.keys.p256dh,s.keys.auth,t,t).run();
          if(!result.meta.changes)return reply(409,{error:"Device already enrolled or pilot full"});
        }
        return reply(200,{ok:true});
      }
      const d=await device(req,env);if(!d)return reply(401,{error:"Device not registered"});
      if(url.pathname==="/v1/test"){
        // A user-requested test is restricted to their authenticated device.
        // Reuse the device activity timestamp as an atomic 60-second cooldown.
        // No reminder row or scheduled invocation is created.
        const t=now();
        const claimed=await env.DB.prepare("UPDATE devices SET updated_at=? WHERE id=? AND updated_at<=?").bind(t,d.id,t-60000).run();
        if(!claimed.meta.changes)return reply(429,{error:"Wait one minute between server tests"});
        let status=0;try{status=await send(d,await keys(env),"test")}catch{}
        if(status>=200&&status<300)return reply(200,{ok:true});
        if(status===404||status===410)return reply(410,{error:"Push subscription expired"});
        return reply(502,{error:"Push provider did not accept test",providerStatus:status});
      }
      if(url.pathname==="/v1/test/schedule"){
        // One pending test per authenticated device, using server time.
        // Repeated taps return the same due time rather than adding duplicates.
        const due=now()+120000;
        await env.DB.prepare("INSERT INTO reminders(device_id,id,due_at,next_attempt_at) VALUES (?,?,?,?) ON CONFLICT(device_id,id) DO NOTHING").bind(d.id,SCHEDULED_TEST_ID,due,due).run();
        const test=await env.DB.prepare("SELECT due_at FROM reminders WHERE device_id=? AND id=?").bind(d.id,SCHEDULED_TEST_ID).first();
        if(!test)return reply(409,{error:"Test changed; try again"});
        return reply(200,{ok:true,due:test.due_at});
      }
      if(url.pathname==="/v1/test/cancel"){
        await env.DB.prepare("DELETE FROM reminders WHERE device_id=? AND id=?").bind(d.id,SCHEDULED_TEST_ID).run();
        return reply(200,{ok:true});
      }
      if(url.pathname==="/v1/schedule"){
        const t=now(),jobs=data.jobs;
        if(!Array.isArray(jobs)||jobs.length>60||jobs.some(j=>!j||!validToken(j.id)||!Number.isSafeInteger(j.due)||j.due<t-86400000||j.due>t+366*86400000)||new Set(jobs.map(j=>j.id)).size!==jobs.length)return reply(400,{error:"Invalid reminder schedule"});
        // A full replacement is atomic and uses just two set-based D1
        // statements regardless of schedule size. Only opaque IDs are accepted.
        const schedule=JSON.stringify(jobs.map(({id,due})=>({id,due})));
        const ops=[
          env.DB.prepare("DELETE FROM reminders WHERE device_id=? AND id<>? AND NOT EXISTS (SELECT 1 FROM json_each(?) AS j WHERE json_extract(j.value,'$.id')=reminders.id AND (json_extract(j.value,'$.due')=reminders.due_at OR json_extract(j.value,'$.due')>?))").bind(d.id,SCHEDULED_TEST_ID,schedule,t+10000),
          env.DB.prepare("INSERT INTO reminders(device_id,id,due_at,next_attempt_at) SELECT ?,json_extract(value,'$.id'),json_extract(value,'$.due'),json_extract(value,'$.due') FROM json_each(?) WHERE json_extract(value,'$.due')>? ON CONFLICT(device_id,id) DO UPDATE SET due_at=excluded.due_at,next_attempt_at=excluded.next_attempt_at,attempt_count=0,lease_until=0 WHERE reminders.due_at<>excluded.due_at").bind(d.id,schedule,t+10000)
        ];
        await env.DB.batch(ops);
        const pending=await env.DB.prepare("SELECT COUNT(*) AS count FROM reminders WHERE device_id=? AND id<>?").bind(d.id,SCHEDULED_TEST_ID).first();
        return reply(200,{ok:true,count:pending.count});
      }
      if(url.pathname==="/v1/disable"){
        await env.DB.batch([env.DB.prepare("DELETE FROM reminders WHERE device_id=?").bind(d.id),env.DB.prepare("DELETE FROM devices WHERE id=?").bind(d.id)]);return reply(200,{ok:true});
      }
      return reply(404,{error:"Not found"});
    }catch(e){return reply(400,{error:"Request failed or database unavailable"})}
  },
  async scheduled(controller,env,ctx){ctx.waitUntil(dispatch(env));}
};
export default worker;
