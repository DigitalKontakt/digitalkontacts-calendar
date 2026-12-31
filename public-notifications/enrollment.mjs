// Staged account-free enrollment only. No dispatch, cron, or live configuration.
import {pushEndpoint} from './endpoint.mjs';
import {challengeConfig,challengePage} from './challenge.mjs';
const enc = new TextEncoder();
const MAX_BODY = 8192;
const DAY = 86400000;
const ACTIVE_LIMIT = 20;
const DAILY_LIMIT = 20;
const ACTION = "dk_enroll";
const VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
const encode = data => btoa(String.fromCharCode(...new Uint8Array(data))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const decode = str => Uint8Array.from(atob(str.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(str.length / 4) * 4, "=")), c => c.charCodeAt(0));
const digest = async value => encode(await crypto.subtle.digest("SHA-256", enc.encode(value)));
function canonical(value, length) {
  if (typeof value !== "string" || value.length !== Math.ceil(length * 8 / 6) || !/^[A-Za-z0-9_-]+$/.test(value)) return false;
  try { const b = decode(value); return b.length === length && encode(b) === value; } catch { return false; }
}
function exactKeys(value, names) {
  return value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(k => Object.hasOwn(value, k));
}
function normalizeSubscription(s) {
  if (!exactKeys(s, ["endpoint", "keys"]) || !exactKeys(s.keys, ["p256dh", "auth"]) ||
      typeof s.endpoint !== "string" || s.endpoint.length > 2048 ||
      !canonical(s.keys.p256dh, 65) || !canonical(s.keys.auth, 16)) throw Error("Invalid subscription");
  const url = pushEndpoint(s.endpoint);
  return {endpoint: url.href, keys: {p256dh: s.keys.p256dh, auth: s.keys.auth}};
}
// Shared browser/server contract: supply the digest as Turnstile cData, never the raw token.
export async function enrollmentBinding(token, subscription) {
  if (!canonical(token, 32)) throw Error("Invalid credential");
  const s = normalizeSubscription(subscription);
  return digest(JSON.stringify([ACTION, await digest(token), s.endpoint, s.keys.p256dh, s.keys.auth]));
}
function configuredOrigin(env) {
  try {
    const u = new URL(env.PUBLIC_SITE_ORIGIN);
    return u.protocol === "https:" && u.origin === env.PUBLIC_SITE_ORIGIN ? u : null;
  } catch { return null; }
}
function json(status, value, origin) {
  const headers = {"Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "Vary": "Origin"};
  if (origin) Object.assign(headers, {"Access-Control-Allow-Origin": origin, "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization"});
  return new Response(status === 204 ? null : JSON.stringify(value), {status, headers});
}
async function readBody(req) {
  if (req.headers.get("Content-Type")?.split(";")[0].trim().toLowerCase() !== "application/json") throw Error("Expected JSON");
  if (Number(req.headers.get("Content-Length")) > MAX_BODY) throw Error("Too large");
  const reader = req.body?.getReader();
  if (!reader) throw Error("Missing body");
  const data = new Uint8Array(MAX_BODY); let size = 0;
  try {
    while (true) {
      const {done, value} = await reader.read(); if (done) break;
      if (size + value.length > MAX_BODY) { await reader.cancel(); throw Error("Too large"); }
      data.set(value, size); size += value.length;
    }
  } finally { reader.releaseLock(); }
  return JSON.parse(new TextDecoder("utf-8", {fatal: true}).decode(data.subarray(0, size)));
}
async function verifyChallenge(env, challenge, origin, binding) {
  // Never log or persist raw challenge or secret; never forward a raw IP address.
  const res = await fetch(VERIFY_URL, {method: "POST", redirect: "error",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({secret: env.TURNSTILE_SECRET, response: challenge}),
    signal: AbortSignal.timeout(5000)});
  if (!res.ok) { await res.body?.cancel(); throw Error("Verification unavailable"); }
  const result = await res.json();
  return result.success === true && result.hostname === origin.hostname && result.action === ACTION && result.cdata === binding;
}
function bearer(req) {
  const token = req.headers.get("Authorization")?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  return canonical(token, 32) ? token : null;
}
const worker = {
  async fetch(req, env) {
    const site = configuredOrigin(env);
    const url = new URL(req.url);
    const challenge=challengeConfig(env,url,site);
    // An iframe navigation has no CORS Origin header. Its frame-ancestors
    // policy and strict message origin constrain embedding; no data access.
    if(url.pathname==="/v2/challenge"){
      if(req.method!=="GET"||!challenge||env.PUBLIC_ENROLLMENT_ENABLED!=="true")return json(503,{error:"Verification unavailable"});
      return challengePage(challenge);
    }
    // Fail closed even for non-browser requests. Origin is NOT authentication;
    // the challenge and the device credential are required independently.
    if (!site || req.headers.get("Origin") !== site.origin) return json(403, {error: "Origin not allowed"});
    const reply = (status, value) => json(status, value, site.origin);
    const routes = new Set(["/v2/key", "/v2/register", "/v2/device", "/v2/disable"]);
    if (!routes.has(url.pathname)) return reply(404, {error: "Not found"});
    if (req.method === "OPTIONS") return reply(204, null);
    const open = !!challenge && env.PUBLIC_ENROLLMENT_ENABLED === "true" && typeof env.TURNSTILE_SECRET === "string" &&
      env.TURNSTILE_SECRET.length > 0 && canonical(env.VAPID_PUBLIC_KEY, 65) && decode(env.VAPID_PUBLIC_KEY)[0] === 4 && !!env.DB;
    if (url.pathname === "/v2/key" && req.method === "GET")
      return open ? reply(200, {publicKey: env.VAPID_PUBLIC_KEY, action: ACTION}) : reply(503, {error: "Enrollment unavailable"});
    if (req.method !== "POST" || url.pathname === "/v2/key") return reply(405, {error: "Method not allowed"});
    if (!env.DB || (url.pathname === "/v2/register" && !open)) return reply(503, {error: "Enrollment unavailable"});
    const token = bearer(req);
    if (!token) return reply(401, {error: "Device credential required"});
    let data;
    try { data = await readBody(req); } catch { return reply(400, {error: "Invalid request"}); }
    const tokenHash = await digest(token);
    if (url.pathname === "/v2/register") {
      let s, binding;
      try {
        if (!exactKeys(data, ["challenge", "subscription"]) || typeof data.challenge !== "string" ||
            !data.challenge.length || data.challenge.length > 2048) throw Error("Invalid request");
        s = normalizeSubscription(data.subscription);
        await crypto.subtle.importKey("raw", decode(s.keys.p256dh), {name: "ECDH", namedCurve: "P-256"}, false, []);
        binding = await enrollmentBinding(token, s);
      } catch { return reply(400, {error: "Invalid registration"}); }
      try {
        if (!await verifyChallenge(env, data.challenge, challenge.api, binding)) return reply(403, {error: "Verification rejected"});
        const t = Date.now(), proof = await digest(data.challenge);
        // One serialized SQLite write enforces unique credentials and endpoint,
        // a replay fence and both caps. Revocation does not refund the daily cap.
        const result = await env.DB.prepare(`INSERT INTO enrollment_devices
          (id,token_hash,endpoint,p256dh,auth,proof_hash,created_at)
          SELECT ?,?,?,?,?,?,?
          WHERE (SELECT COUNT(*) FROM enrollment_devices WHERE token_hash IS NOT NULL) < ?
          AND (SELECT COUNT(*) FROM enrollment_devices WHERE created_at >= ?) < ?
          ON CONFLICT DO NOTHING`).bind(crypto.randomUUID(), tokenHash, s.endpoint, s.keys.p256dh, s.keys.auth, proof, t,
            ACTIVE_LIMIT, t - DAY, DAILY_LIMIT).run();
        if (!result.meta.changes) return reply(409, {error: "Enrollment limit or registration conflict"});
        return reply(201, {registered: true, deliveryAvailable: false});
      } catch { return reply(503, {error: "Enrollment temporarily unavailable"}); }
    }
    if (!exactKeys(data, [])) return reply(400, {error: "Invalid request"});
    try {
      if (url.pathname === "/v2/device") {
        const row = await env.DB.prepare("SELECT id FROM enrollment_devices WHERE token_hash=?").bind(tokenHash).first();
        return reply(200, {registered: !!row, deliveryAvailable: false});
      }
      // Idempotent; wipe subscription and credential but retain the short-lived
      // anonymous quota receipt. Available even when enrollment is closed.
      await env.DB.prepare("UPDATE enrollment_devices SET token_hash=NULL,endpoint=NULL,p256dh=NULL,auth=NULL WHERE token_hash=?").bind(tokenHash).run();
      return reply(200, {registered: false, deliveryAvailable: false});
    } catch { return reply(503, {error: "Enrollment temporarily unavailable"}); }
  }
};
export { canonical, decode, encode, digest, exactKeys, configuredOrigin, json, readBody, bearer };
export default worker;
