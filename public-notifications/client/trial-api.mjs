// Account-free, origin-pinned client transport. No calendar content in requests.
import {isId} from "./reminders.mjs";
const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,"-").replace(/\//g,"_").replace(/=+$/,"");
export const decode=value=>Uint8Array.from(atob(value.replace(/-/g,"+").replace(/_/g,"/").padEnd(Math.ceil(value.length/4)*4,"=")),c=>c.charCodeAt(0));
const canonical=(value,length)=>{try{return typeof value==="string"&&decode(value).length===length&&encode(decode(value))===value}catch{return false}};
const digest=async value=>encode(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(value)));
export function exactOrigin(value){try{const u=new URL(value);return u.protocol==="https:"&&u.origin===value?u.origin:null}catch{return null}}
export function subscriptionJSON(subscription){
 const s=subscription?.toJSON();
 if(!s||typeof s.endpoint!=="string"||s.endpoint.length>2048||!canonical(s.keys?.p256dh,65)||!canonical(s.keys?.auth,16))throw Error("Push subscription unavailable");
 return {endpoint:s.endpoint,keys:{p256dh:s.keys.p256dh,auth:s.keys.auth}};
}
export async function binding(token,subscription){
 if(!canonical(token,32))throw Error("Invalid device credential");
 return digest(JSON.stringify(["dk_enroll",await digest(token),subscription.endpoint,subscription.keys.p256dh,subscription.keys.auth]));
}
const routes=new Set(["key","register","snapshot","proof/start","proof/confirm","schedule","disable"]);
export class ApiError extends Error{constructor(status){super("Notification service request failed");this.status=status}}
export function createApi(site,api,fetcher=fetch){
 if(!exactOrigin(site)||!exactOrigin(api)||site===api)throw Error("Separate HTTPS origins required");
 return async (route,token,data={})=>{
  if(!routes.has(route)||route!=="key"&&!canonical(token,32))throw Error("Invalid notification operation");
  const options={method:route==="key"?"GET":"POST",mode:"cors",credentials:"omit",redirect:"error",cache:"no-store",referrerPolicy:"no-referrer",signal:AbortSignal.timeout(15000)};
  if(route!=="key"){options.headers={"Content-Type":"application/json",Authorization:"Bearer "+token};options.body=JSON.stringify(data)}
  const result=await fetcher(api+"/v2/"+route,options);
  if(!result.ok){await result.body?.cancel();throw new ApiError(result.status)}
  return result.json();
 };
}
export function readKey(value){
 if(value?.action!=="dk_enroll"||!canonical(value.publicKey,65)||decode(value.publicKey)[0]!==4)throw Error("Invalid notification public key");
 return value.publicKey;
}
export function readJobs(jobs){
 if(!Array.isArray(jobs)||jobs.length>20||new Set(jobs.map(j=>j?.id)).size!==jobs.length||jobs.some(j=>!isId(j?.id)||!Number.isSafeInteger(j.due)||!["queued","sent","failed"].includes(j.state)))throw Error("Invalid schedule response");
 return jobs.map(({id,due,state})=>({id,due,state}));
}
export function readSnapshot(value){
 if(typeof value?.registered!=="boolean"||typeof value.verified!=="boolean"||typeof value.deliveryAvailable!=="boolean"||!Number.isSafeInteger(value.revision)||value.revision<0||(!value.registered&&(value.verified||value.deliveryAvailable))||(!value.verified&&value.deliveryAvailable))throw Error("Invalid device status");
 const jobs=readJobs(value.jobs);if(!value.verified&&jobs.length)throw Error("Invalid unverified schedule");
 return {...value,jobs};
}
