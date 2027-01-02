// This page is served on the isolated API origin, never the calendar origin.
// Turnstile receives only an opaque binding, not a device credential or event.
export function httpsOrigin(value){
 try{const u=new URL(value);return u.protocol==="https:"&&u.origin===value?u:null}catch{return null}
}
export function challengeConfig(env,url,site){
 const api=httpsOrigin(env.PUBLIC_API_ORIGIN);
 const key=env.TURNSTILE_SITE_KEY;
 return api&&site&&api.origin===url.origin&&api.origin!==site.origin&&typeof key==="string"&&/^[A-Za-z0-9_-]{10,100}$/.test(key)?{api,key,site}:null;
}
export function challengePage(config){
 const nonce=crypto.randomUUID().replace(/-/g,"");
 const {site,key}=config;
 const origin=JSON.stringify(site.origin),sitekey=JSON.stringify(key);
 const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Device verification</title><style nonce="${nonce}">body{margin:8px;font:16px system-ui;color:#172230;background:#fff}#widget{min-height:75px}</style></head><body><div id="widget" aria-label="Verification challenge"></div><p id="status" role="status">Loading verification…</p><script nonce="${nonce}">
 const parentOrigin=${origin},key=${sitekey};let request=null,loaded=false,rendered=false;
 function send(msg){parent.postMessage(msg,parentOrigin)}
 function start(){if(!loaded||!request||rendered)return;rendered=true;document.getElementById("status").textContent="Complete the verification if prompted.";
 try{turnstile.render("#widget",{sitekey:key,action:"dk_enroll",cData:request.binding,size:"flexible",theme:"light",retry:"never","refresh-expired":"never",callback:token=>send({kind:"dk-challenge-result",id:request.id,token}),"error-callback":()=>send({kind:"dk-challenge-error",id:request.id}),"expired-callback":()=>send({kind:"dk-challenge-error",id:request.id})})}catch{send({kind:"dk-challenge-error",id:request.id})}}
 addEventListener("message",event=>{const d=event.data;if(event.origin!==parentOrigin||event.source!==parent||request||d?.kind!=="dk-challenge-start"||typeof d.id!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(d.id)||typeof d.binding!=="string"||!/^[A-Za-z0-9_-]{43}$/.test(d.binding))return;request={id:d.id,binding:d.binding};start()});
 window.dkChallengeReady=()=>{loaded=true;start()};
 send({kind:"dk-challenge-ready"});
 </script><script nonce="${nonce}" src="https://challenges.cloudflare.com/turnstile/v0/api.js?onload=dkChallengeReady&amp;render=explicit" async defer></script></body></html>`;
 return new Response(html,{headers:{"Content-Type":"text/html; charset=utf-8","Cache-Control":"no-store","Referrer-Policy":"no-referrer","X-Content-Type-Options":"nosniff","Content-Security-Policy":`default-src 'none'; script-src 'nonce-${nonce}' https://challenges.cloudflare.com; style-src 'nonce-${nonce}'; frame-src https://challenges.cloudflare.com; connect-src https://challenges.cloudflare.com; frame-ancestors ${site.origin}; base-uri 'none'; form-action 'none'`}});
}
