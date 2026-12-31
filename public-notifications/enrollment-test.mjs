import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {DatabaseSync} from "node:sqlite";
import worker, {enrollmentBinding} from "./enrollment.mjs";

const db = new DatabaseSync(":memory:");
db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
const DB = {prepare(sql) {
  const st = db.prepare(sql); let args = [];
  return {bind(...a) {args = a; return this;}, async first() {return st.get(...args) ?? null;},
    async run() {return {meta: {changes: Number(st.run(...args).changes)}};}};
}};
const origin = "https://calendar.example", token = n => Buffer.alloc(32, n).toString("base64url");
const enc = b => Buffer.from(b).toString("base64url");
const pair = await crypto.subtle.generateKey({name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]);
const p256dh = enc(await crypto.subtle.exportKey("raw", pair.publicKey));
const auth = enc(Buffer.alloc(16, 9));
const sub = n => ({endpoint: "https://web.push.apple.com/device-"+n, keys: {p256dh, auth}});
const env = {DB, PUBLIC_SITE_ORIGIN: origin, PUBLIC_API_ORIGIN:"https://worker.example", TURNSTILE_SITE_KEY:"synthetic-site-key", PUBLIC_ENROLLMENT_ENABLED: "true",
  TURNSTILE_SECRET: "synthetic-test-only", VAPID_PUBLIC_KEY: p256dh};
const make = (path, t, data={}, o=origin, method="POST") => new Request("https://worker.example"+path, {
  method, headers: {...(o?{Origin:o}:{}), ...(t?{Authorization:"Bearer "+t}:{}), "Content-Type":"application/json"},
  ...(method === "POST" ? {body:JSON.stringify(data)} : {})
});
const request = (path, t, data, config=env, o=origin, method="POST") => worker.fetch(make(path,t,data,o,method), config);
const rows = () => db.prepare("SELECT * FROM enrollment_devices ORDER BY created_at,id").all();
const active = () => rows().filter(r => r.token_hash !== null);
const proof = new Map();
let verificationCalls = 0, fail = false;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, opts) => {
  assert.equal(url, "https://challenges.cloudflare.com/turnstile/v0/siteverify");
  assert.equal(opts.redirect, "error");
  const body=JSON.parse(opts.body); assert.equal(body.secret, env.TURNSTILE_SECRET);
  assert.deepEqual(Object.keys(body).sort(), ["response","secret"]);
  verificationCalls++;
  if (fail) throw Error("simulated verification outage");
  // Deliberately allow repeat successful verification to simulate convergence;
  // local SQL must fence all replays independently.
  return Response.json(proof.get(body.response) ?? {success:false});
};
async function register(n, t=token(n), s=sub(n), c="challenge-"+n, overrides={}) {
  proof.set(c,{success:true, hostname:"worker.example", action:"dk_enroll", cdata:await enrollmentBinding(t,s), ...overrides});
  return request("/v2/register",t,{challenge:c,subscription:s});
}
try {
  const closed = {...env, PUBLIC_ENROLLMENT_ENABLED:"false"};
  assert.equal((await request("/v2/key",null,{},closed,origin,"GET")).status,503);
  assert.equal((await request("/v2/key",null,{}, {...env,PUBLIC_API_ORIGIN:origin},origin,"GET")).status,503);
  const frame=await request("/v2/challenge",null,{},env,null,"GET");
  assert.equal(frame.status,200);assert.match(frame.headers.get("Content-Security-Policy"),/frame-ancestors https:\/\/calendar\.example/);
  const markup=await frame.text();assert.match(markup,/synthetic-site-key/);assert.ok(!markup.includes(env.TURNSTILE_SECRET));
  assert.equal((await request("/v2/challenge",null,{},closed,null,"GET")).status,503);
  assert.equal((await request("/v2/key",null,{},env,origin,"GET")).status,200);
  assert.equal((await request("/v2/key",null,{},env,null,"GET")).status,403);
  assert.equal((await request("/v2/register",token(1),{},env,"https://evil.example")).status,403);
  assert.equal((await request("/v2/register",token(1),{},closed)).status,503);
  assert.equal((await request("/v2/register",null,{})).status,401);
  assert.equal((await request("/v2/register",token(1),{challenge:"x",subscription:{...sub(1),endpoint:"https://localhost/a"}})).status,400);
  assert.equal((await request("/v2/register",token(1),{challenge:"x",subscription:{...sub(1),endpoint:"https://web.push.apple.com.evil.test/a"}})).status,400);
  assert.equal((await request("/v2/register",token(1),{challenge:"x",subscription:sub(1),calendarTitle:"private"})).status,400);
  assert.equal((await request("/v2/register",token(1),{challenge:"x".repeat(9000),subscription:sub(1)})).status,400);
  assert.equal((await request("/v2/register",token(1),{challenge:"x",subscription:{...sub(1),keys:{p256dh:enc(Buffer.alloc(65)),auth}}})).status,400);
  assert.equal(verificationCalls,0);
  assert.equal((await request("/v2/register",token(1),{challenge:"unknown",subscription:sub(1)})).status,403);
  assert.equal((await register(1,token(1),sub(1),"wrong-host",{hostname:"evil.example"})).status,403);
  assert.equal((await register(1,token(1),sub(1),"wrong-action",{action:"other"})).status,403);
  assert.equal((await register(1,token(1),sub(1),"wrong-binding",{cdata:"bad"})).status,403);
  fail=true; assert.equal((await register(1)).status,503); fail=false;
  assert.equal(rows().length,0);
  let response = await register(1);
  assert.equal(response.status,201); assert.deepEqual(await response.json(),{registered:true,deliveryAvailable:false});
  assert.equal(response.headers.get("Access-Control-Allow-Origin"),origin);
  assert.equal(active().length,1);
  assert.notEqual(rows()[0].token_hash,token(1)); assert.notEqual(rows()[0].proof_hash,"challenge-1");
  assert.equal((await register(1)).status,409);
  assert.equal((await register(2,token(2),sub(1))).status,409); // no endpoint takeover
  assert.equal((await register(2,token(1),sub(2))).status,409); // no credential replacement
  assert.equal((await request("/v2/register",token(2),{challenge:"challenge-1",subscription:sub(2)})).status,403);
  assert.deepEqual(await (await request("/v2/device",token(2))).json(),{registered:false,deliveryAvailable:false});
  assert.deepEqual(await (await request("/v2/device",token(1))).json(),{registered:true,deliveryAvailable:false});
  await request("/v2/disable",token(2)); assert.equal(active().length,1);
  await request("/v2/disable",token(1),{},closed); assert.equal(active().length,0);
  assert.equal(rows()[0].endpoint,null); assert.equal(rows()[0].auth,null); assert.equal(rows()[0].p256dh,null); assert.equal(rows()[0].token_hash,null);
  assert.equal((await register(1)).status,409); // receipt still blocks replay
  assert.equal((await register(1,token(1),sub(1),"fresh-1")).status,201);
  assert.equal((await request("/v2/schedule",token(1),{jobs:[]})).status,404);
  assert.equal((await request("/v2/test",token(1))).status,404);
  console.log("PASS: configuration, CORS, credential and input validation, server challenge, replay, ownership, revocation, no send routes");
  // 18 more accepted registrations = 20 in rolling day, including revoked one.
  const results=await Promise.all(Array.from({length:19},(_,i)=>register(i+3)));
  assert.equal(results.filter(r=>r.status===201).length,18);
  assert.equal(results.filter(r=>r.status===409).length,1);
  assert.equal(rows().length,20); assert.equal(active().length,19);
  await request("/v2/disable",token(1));
  assert.equal((await register(50)).status,409); // revoke does not refund
  db.prepare("UPDATE enrollment_devices SET created_at=?").run(Date.now()-86400001);
  assert.equal((await register(51)).status,201);
  assert.equal(rows().filter(r=>r.token_hash===null).length,0); // expired quota receipts pruned
  assert.equal((await register(52)).status,201);
  assert.equal(active().length,20);
  assert.equal((await register(53)).status,409); // active cap even on fresh day
  console.log("PASS: rolling daily cap, concurrent enrollment attempts, active-device cap and receipt cleanup");
} finally {globalThis.fetch=originalFetch;db.close();}
