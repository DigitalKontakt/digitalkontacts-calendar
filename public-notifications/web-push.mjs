// RFC 8291 encrypted Web Push and RFC 8292 VAPID, using runtime WebCrypto only.
import {canonical, decode, encode, configuredOrigin} from "./enrollment.mjs";
import {pushEndpoint} from "./endpoint.mjs";
export {pushEndpoint} from "./endpoint.mjs";
const bytes = s => new TextEncoder().encode(s);
const join = (...parts) => { const out = new Uint8Array(parts.reduce((n,b)=>n+b.length,0)); let off=0; for(const b of parts){out.set(b,off);off+=b.length;}return out; };
const point = (x,y) => join(Uint8Array.of(4),decode(x),decode(y));
export async function deliveryKeys(env) {
  if(env.PUBLIC_DELIVERY_ENABLED!=="true" || !env.DB || !configuredOrigin(env) || !canonical(env.VAPID_PUBLIC_KEY,65)) return null;
  try {
    const j=JSON.parse(env.VAPID_PRIVATE_JWK);
    if(j.kty!=="EC"||j.crv!=="P-256"||![j.x,j.y,j.d].every(v=>canonical(v,32))||
       encode(point(j.x,j.y))!==env.VAPID_PUBLIC_KEY) return null;
    const pub=await crypto.subtle.importKey("raw",point(j.x,j.y),{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const priv=await crypto.subtle.importKey("jwk",{kty:"EC",crv:"P-256",x:j.x,y:j.y,d:j.d},{name:"ECDSA",namedCurve:"P-256"},false,["sign"]);
    const sample=bytes("DigitalKontacts key validation");
    const sig=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},priv,sample);
    if(!await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},pub,sig,sample)) return null;
    return {priv,publicKey:env.VAPID_PUBLIC_KEY,subject:env.PUBLIC_SITE_ORIGIN};
  } catch {return null;}
}
async function hkdf(ikm,salt,info,len) {
  const key=await crypto.subtle.importKey("raw",ikm,"HKDF",false,["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name:"HKDF",hash:"SHA-256",salt,info},key,len*8));
}
export async function encryptPush(row,payload) {
  if(!canonical(row.p256dh,65)||!canonical(row.auth,16)) throw Error("Invalid subscription");
  const ua=decode(row.p256dh), auth=decode(row.auth);
  const receiver=await crypto.subtle.importKey("raw",ua,{name:"ECDH",namedCurve:"P-256"},false,[]);
  const sender=await crypto.subtle.generateKey({name:"ECDH",namedCurve:"P-256"},true,["deriveBits"]);
  const pub=new Uint8Array(await crypto.subtle.exportKey("raw",sender.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:"ECDH",public:receiver},sender.privateKey,256));
  const ikm=await hkdf(shared,auth,join(bytes("WebPush: info"),Uint8Array.of(0),ua,pub),32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await hkdf(ikm,salt,bytes("Content-Encoding: aes128gcm\0"),16);
  const nonce=await hkdf(ikm,salt,bytes("Content-Encoding: nonce\0"),12);
  const key=await crypto.subtle.importKey("raw",cek,"AES-GCM",false,["encrypt"]);
  const data=bytes(JSON.stringify(payload));
  if(data.length>512)throw Error("Payload too large");
  const encrypted=new Uint8Array(await crypto.subtle.encrypt({name:"AES-GCM",iv:nonce},key,join(data,Uint8Array.of(2))));
  return join(salt,Uint8Array.of(0,0,16,0,pub.length),pub,encrypted);
}
export async function sendPush(row,keys,kind,value) {
  const u=pushEndpoint(row.endpoint);
  if(!canonical(value,32) || !["proof","reminder"].includes(kind)) throw Error("Invalid payload");
  const payload=kind==="proof"?{kind,proof:value}:{kind,id:value};
  const body=await encryptPush(row,payload);
  const header=encode(bytes(JSON.stringify({typ:"JWT",alg:"ES256"})))+"."+encode(bytes(JSON.stringify({aud:u.origin,exp:Math.floor(Date.now()/1000)+3600,sub:keys.subject})));
  const signature=await crypto.subtle.sign({name:"ECDSA",hash:"SHA-256"},keys.priv,bytes(header));
  const res=await fetch(u.href,{method:"POST",redirect:"error",headers:{Authorization:"vapid t="+header+"."+encode(signature)+", k="+keys.publicKey,
    TTL:kind==="proof"?"300":"3600",Urgency:"normal","Content-Type":"application/octet-stream","Content-Encoding":"aes128gcm"},body,signal:AbortSignal.timeout(10000)});
  const status=res.status; await res.body?.cancel();return status;
}
