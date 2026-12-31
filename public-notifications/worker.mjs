// Isolated Phase 7B candidate. No config or deployed trigger accompanies this file.
import enrollment, {canonical, encode, digest, exactKeys, configuredOrigin, json, readBody, bearer} from "./enrollment.mjs";
import {deliveryKeys, pushEndpoint, sendPush} from "./web-push.mjs";
const DAY=86400000, HOUR=3600000, LIMIT=20, HORIZON=30*DAY, MAX_ATTEMPTS=3;
const ROUTES=new Set(["/v2/device","/v2/proof/start","/v2/proof/confirm","/v2/schedule","/v2/snapshot"]);
const sql=(db,q,...args)=>db.prepare(q).bind(...args);
const activeDevice=(db,hash)=>sql(db,`SELECT e.id,e.endpoint,e.p256dh,e.auth,e.token_hash,d.verified_at,d.revision
  FROM enrollment_devices e LEFT JOIN device_delivery d ON e.id=d.device_id WHERE e.token_hash=?`,hash).first();
const changed=r=>Number(r.meta?.changes)>0;
const secret=()=>encode(crypto.getRandomValues(new Uint8Array(32)));

async function reserve(db,row,kind,t) {
  // One SQLite write, with both quotas checked in the same statement. Revoking
  // or re-registering an endpoint cannot refund a previously reserved attempt.
  const hash=await digest(row.endpoint);
  const r=await sql(db,`INSERT INTO push_attempts(id,endpoint_hash,kind,at) SELECT ?,?,?,?
    WHERE (SELECT COUNT(*) FROM push_attempts WHERE at>=?)<120
    AND (SELECT COUNT(*) FROM push_attempts WHERE endpoint_hash=? AND at>=?)<8
    AND (?<>'proof' OR (SELECT COUNT(*) FROM push_attempts WHERE endpoint_hash=? AND kind='proof' AND at>=?)<2)`,
    crypto.randomUUID(),hash,kind,t,t-DAY,hash,t-DAY,kind,hash,t-DAY).run();
  return changed(r);
}
async function revoke(db,row) {
  // The revocation trigger atomically clears verification and queued jobs.
  await sql(db,`UPDATE enrollment_devices SET token_hash=NULL,endpoint=NULL,p256dh=NULL,auth=NULL
    WHERE id=? AND token_hash IS NOT NULL AND endpoint=? AND p256dh=? AND auth=?`,row.id,row.endpoint,row.p256dh,row.auth).run();
}
async function startProof(db,row,keys,reply) {
  if(row.verified_at!==null && row.verified_at!==undefined)return reply(200,{verified:true});
  try{pushEndpoint(row.endpoint);}catch{return reply(400,{error:"Unsupported push provider"});}
  const t=Date.now(),proof=secret(),hash=await digest(proof);
  const claim=await sql(db,`INSERT INTO device_delivery(device_id,proof_hash,proof_expires,proof_after)
    SELECT id,?,?,? FROM enrollment_devices WHERE id=? AND token_hash=?
    ON CONFLICT(device_id) DO UPDATE SET proof_hash=excluded.proof_hash,proof_expires=excluded.proof_expires,proof_after=excluded.proof_after
    WHERE device_delivery.verified_at IS NULL AND device_delivery.proof_after<=?`,hash,t+300000,t+300000,row.id,row.token_hash,t).run();
  if(!changed(claim))return reply(429,{error:"Verification already requested or unavailable"});
  if(!await reserve(db,row,"proof",t))return reply(429,{error:"Daily delivery limit reached"});
  const live=await sql(db,`SELECT e.id FROM enrollment_devices e JOIN device_delivery d ON e.id=d.device_id
    WHERE e.id=? AND e.token_hash=? AND e.endpoint=? AND d.proof_hash=? AND d.proof_expires>? AND d.verified_at IS NULL`,row.id,row.token_hash,row.endpoint,hash,Date.now()).first();
  if(!live)return reply(409,{error:"Registration changed"});
  let status=0;
  try{status=await sendPush(row,keys,"proof",proof);}catch{}
  if(status===404||status===410){await revoke(db,row);return reply(410,{error:"Subscription expired"});}
  // The proof is NEVER returned by HTTP; it exists only inside encrypted push.
  // A network error can still mean the provider received the request.
  return status>=200&&status<300?reply(202,{verificationRequested:true}):reply(503,{error:"Verification delivery not confirmed"});
}
async function confirm(db,row,data,reply) {
  if(!exactKeys(data,["proof"])||!canonical(data.proof,32))return reply(400,{error:"Invalid proof"});
  const t=Date.now();
  const r=await sql(db,`UPDATE device_delivery SET verified_at=?,proof_hash=NULL,proof_expires=0
    WHERE device_id=? AND verified_at IS NULL AND proof_hash=? AND proof_expires>?
    AND EXISTS(SELECT 1 FROM enrollment_devices WHERE id=? AND token_hash=?)`,
    t,row.id,await digest(data.proof),t,row.id,row.token_hash).run();
  return changed(r)?reply(200,{verified:true}):reply(403,{error:"Verification rejected"});
}
function validSchedule(data,t) {
  return exactKeys(data,["revision","jobs"])&&Number.isSafeInteger(data.revision)&&data.revision>=0&&data.revision<Number.MAX_SAFE_INTEGER&&
    Array.isArray(data.jobs)&&data.jobs.length<=LIMIT&&new Set(data.jobs.map(j=>j?.id)).size===data.jobs.length&&
    data.jobs.every(j=>exactKeys(j,["id","due"])&&canonical(j.id,32)&&Number.isSafeInteger(j.due)&&j.due>=t-DAY&&j.due<=t+HORIZON);
}
async function schedule(db,row,data,reply) {
  const t=Date.now();
  if(!validSchedule(data,t))return reply(400,{error:"Invalid schedule"});
  if(row.verified_at===null||row.verified_at===undefined)return reply(403,{error:"Verify this device first"});
  const mutation=crypto.randomUUID(), desired=JSON.stringify(data.jobs), nonempty=data.jobs.length?1:0;
  // All statements commit together. Only the matching revision earns a unique
  // mutation ID; stale parallel requests cannot cancel or overwrite newer jobs.
  const gate="EXISTS(SELECT 1 FROM device_delivery WHERE device_id=? AND mutation_id=?)";
  const result=await db.batch([
    sql(db,`UPDATE device_delivery SET revision=revision+1,mutation_id=?,
      schedule_count=CASE WHEN schedule_window<=? THEN ? ELSE schedule_count+? END,
      schedule_window=CASE WHEN schedule_window<=? THEN ? ELSE schedule_window END,
      schedule_after=CASE WHEN ?=1 THEN ? ELSE schedule_after END
      WHERE device_id=? AND revision=? AND verified_at IS NOT NULL
      AND (?=0 OR (schedule_after<=? AND (schedule_window<=? OR schedule_count<30)))
      AND (?=1 OR EXISTS(SELECT 1 FROM public_reminders WHERE device_id=?))
      AND EXISTS(SELECT 1 FROM enrollment_devices WHERE id=? AND token_hash=?)`,
      mutation,t-DAY,nonempty,nonempty,t-DAY,t,nonempty,t+5000,
      row.id,data.revision,nonempty,t,t-DAY,nonempty,row.id,row.id,row.token_hash),
    sql(db,`DELETE FROM public_reminders WHERE device_id=? AND ${gate} AND NOT EXISTS
      (SELECT 1 FROM json_each(?) j WHERE json_extract(j.value,'$.id')=public_reminders.id
      AND (json_extract(j.value,'$.due')=public_reminders.due_at OR json_extract(j.value,'$.due')>=?))`,
      row.id,row.id,mutation,desired,t+30000),
    sql(db,`INSERT INTO public_reminders(device_id,id,due_at,next_attempt_at)
      SELECT ?,json_extract(j.value,'$.id'),json_extract(j.value,'$.due'),json_extract(j.value,'$.due')
      FROM json_each(?) j WHERE ${gate} AND json_extract(j.value,'$.due')>=?
      ON CONFLICT(device_id,id) DO UPDATE SET due_at=excluded.due_at,next_attempt_at=excluded.next_attempt_at,
      attempt_count=0,lease=NULL,lease_until=0,state='queued' WHERE public_reminders.due_at<>excluded.due_at`,
      row.id,desired,row.id,mutation,t+30000),
    sql(db,"SELECT id,due_at,state FROM public_reminders WHERE device_id=? ORDER BY id",row.id)
  ]);
  if(!changed(result[0])){
    const current=await sql(db,"SELECT revision FROM device_delivery WHERE device_id=?",row.id).first();
    if(current?.revision===data.revision && !nonempty && result[3].results.length===0)
      return reply(200,{revision:data.revision,jobs:[]});
    return current?.revision===data.revision?reply(429,{error:"Schedule update limit reached; retry later"}):reply(409,{error:"Schedule changed; refresh status"});
  }
  return reply(200,{revision:data.revision+1,jobs:result[3].results.map(j=>({id:j.id,due:j.due_at,state:j.state}))});
}
async function dispatch(env) {
  const keys=await deliveryKeys(env);if(!keys)return;
  const db=env.DB,t=Date.now();
  await sql(db,`UPDATE public_reminders SET state='failed',lease=NULL,lease_until=0
    WHERE state='queued' AND lease_until<=? AND (due_at<? OR attempt_count>=?)`,t,t-DAY,MAX_ATTEMPTS).run();
  // One due job per invocation minimizes CPU and subrequest use.
  const job=await sql(db,`SELECT r.device_id,r.id,r.due_at FROM public_reminders r
    JOIN enrollment_devices e ON e.id=r.device_id JOIN device_delivery d ON d.device_id=r.device_id
    WHERE r.state='queued' AND r.next_attempt_at<=? AND r.lease_until<=? AND r.due_at<=?
    AND r.due_at>=? AND r.attempt_count<? AND e.token_hash IS NOT NULL AND d.verified_at IS NOT NULL
    ORDER BY r.next_attempt_at,r.device_id,r.id LIMIT 1`,t,t,t,t-DAY,MAX_ATTEMPTS).first();
  if(!job)return;
  const lease=crypto.randomUUID();
  const claim=await sql(db,`UPDATE public_reminders SET lease=?,lease_until=?,attempt_count=attempt_count+1
    WHERE device_id=? AND id=? AND due_at=? AND state='queued' AND lease_until<=? AND next_attempt_at<=? AND attempt_count<?`,
    lease,t+60000,job.device_id,job.id,job.due_at,t,t,MAX_ATTEMPTS).run();
  if(!changed(claim))return;
  const read=()=>sql(db,`SELECT e.id,e.endpoint,e.p256dh,e.auth,r.attempt_count FROM enrollment_devices e
    JOIN device_delivery d ON d.device_id=e.id JOIN public_reminders r ON r.device_id=e.id
    WHERE e.id=? AND e.token_hash IS NOT NULL AND d.verified_at IS NOT NULL AND r.id=? AND r.lease=? AND r.state='queued'`,job.device_id,job.id,lease).first();
  const row=await read();if(!row)return;
  const finish=(state,next)=>sql(db,`UPDATE public_reminders SET state=?,next_attempt_at=?,lease=NULL,lease_until=0
    WHERE device_id=? AND id=? AND lease=?`,state,next,job.device_id,job.id,lease).run();
  try{pushEndpoint(row.endpoint);}catch{await finish("failed",t);return;}
  if(!await reserve(db,row,"reminder",Date.now())){
    await sql(db,`UPDATE public_reminders SET attempt_count=attempt_count-1,lease=NULL,lease_until=0,next_attempt_at=?
      WHERE device_id=? AND id=? AND lease=?`,Date.now()+HOUR,job.device_id,job.id,lease).run();return;
  }
  // Recheck lease immediately before making the irreversible provider request.
  const live=await read();if(!live)return;
  let status=0;
  try{status=await sendPush(live,keys,"reminder",job.id);}catch{}
  if(status===404||status===410){await revoke(db,live);return;}
  if(status>=200&&status<300){await finish("sent",t);return;}
  if(live.attempt_count>=MAX_ATTEMPTS||(status>=400&&status<500&&status!==429)){await finish("failed",t);return;}
  await finish("queued",Date.now()+(status===429?300000:60000*2**(live.attempt_count-1)));
}
const worker={
  async fetch(req,env){
    const route=new URL(req.url).pathname;
    if(!ROUTES.has(route))return enrollment.fetch(req,env);
    const site=configuredOrigin(env);
    if(!site||req.headers.get("Origin")!==site.origin)return json(403,{error:"Origin not allowed"});
    const reply=(status,value)=>json(status,value,site.origin);
    if(req.method==="OPTIONS")return reply(204,null);
    if(req.method!=="POST")return reply(405,{error:"Method not allowed"});
    if(!env.DB)return reply(503,{error:"Service unavailable"});
    const token=bearer(req);if(!token)return reply(401,{error:"Device credential required"});
    let data;try{data=await readBody(req);}catch{return reply(400,{error:"Invalid request"});}
    try{
      const row=await activeDevice(env.DB,await digest(token));
      if(route==="/v2/device"){
        if(!exactKeys(data,[]))return reply(400,{error:"Invalid request"});
        return reply(200,{registered:!!row,verified:!!row?.verified_at,deliveryAvailable:!!row?.verified_at&&!!await deliveryKeys(env),revision:row?.revision??0});
      }
      if(route==="/v2/snapshot"){
        if(!exactKeys(data,[]))return reply(400,{error:"Invalid request"});
        // One SQL snapshot binds revision and accepted jobs, including delivery
        // state; a lost response or stale CAS can be reconciled without guessing.
        const snapshot=await sql(env.DB,`SELECT d.verified_at,COALESCE(d.revision,0) AS revision,
          (SELECT json_group_array(json_object('id',r.id,'due',r.due_at,'state',r.state))
           FROM public_reminders r WHERE r.device_id=e.id) AS jobs
          FROM enrollment_devices e LEFT JOIN device_delivery d ON e.id=d.device_id
          WHERE e.token_hash=?`,await digest(token)).first();
        return reply(200,{registered:!!snapshot,verified:!!snapshot?.verified_at,
          deliveryAvailable:!!snapshot?.verified_at&&!!await deliveryKeys(env),revision:snapshot?.revision??0,
          jobs:snapshot?JSON.parse(snapshot.jobs):[]});
      }
      if(!row)return reply(401,{error:"Device not registered"});
      // Cancellation remains available during a delivery pause.
      if(route==="/v2/schedule"&&validSchedule(data,Date.now())&&data.jobs.length===0)return await schedule(env.DB,row,data,reply);
      const keys=await deliveryKeys(env);if(!keys)return reply(503,{error:"Delivery unavailable"});
      if(route==="/v2/proof/start"){
        if(!exactKeys(data,[]))return reply(400,{error:"Invalid request"});
        return await startProof(env.DB,row,keys,reply);
      }
      if(route==="/v2/proof/confirm")return await confirm(env.DB,row,data,reply);
      return await schedule(env.DB,row,data,reply);
    }catch{return reply(503,{error:"Service temporarily unavailable"});}
  },
  async scheduled(_controller,env,ctx){ctx.waitUntil(dispatch(env));}
};
export default worker;
