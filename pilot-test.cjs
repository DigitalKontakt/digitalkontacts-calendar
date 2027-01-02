const fs=require('node:fs'),vm=require('node:vm'),assert=require('node:assert/strict');
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const src=html.slice(html.indexOf('function pushSupport()'),html.indexOf('function openShare(rows)'));
const els=new Map(),store=new Map(),calls=[];const $=id=>{if(!els.has(id))els.set(id,{value:""});return els.get(id)};
const key=Buffer.concat([Buffer.from([4]),Buffer.alloc(64,1)]).toString('base64url');
let sub=null,unsubscribed=false,serverStatus=200;
const registration={pushManager:{getSubscription:async()=>sub,subscribe:async opts=>{assert.equal(opts.userVisibleOnly,true);assert.equal(opts.applicationServerKey.length,65);return sub={options:{applicationServerKey:opts.applicationServerKey},toJSON:()=>({endpoint:'https://web.push.apple.com/example',keys:{p256dh:'p',auth:'a'}}),unsubscribe:async()=>{unsubscribed=true;sub=null;return true}}}}};
const window={location:{origin:'https://example.com'},isSecureContext:true,matchMedia:()=>({matches:false}),confirm:()=>true};
const navigator={userAgent:'iPhone',standalone:true,serviceWorker:{register:async()=>{},ready:Promise.resolve(registration)}};
const Notification={permission:'granted'};
const mockFetch=async(url,options)=>{calls.push({url,options,body:JSON.parse(options.body)});return {ok:serverStatus===200,status:serverStatus,json:async()=>url.endsWith('/v1/key')?{publicKey:key}:url.endsWith('/v1/test/schedule')?{ok:true,due:Date.now()+120000}:{ok:true}}};
const ctx=vm.createContext({$,window,navigator,Notification,PushManager:function(){},crypto:require('node:crypto').webcrypto,Uint8Array,atob,btoa,fetch:mockFetch,localStorage:{getItem:k=>store.get(k)??null,setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},state:{entries:{}},selected:'2027-01-01',setTimeout,clearTimeout});
vm.runInContext(src,ctx);const run=s=>vm.runInContext(s,ctx);
(async()=>{
 $("pilotInput").value="mock-enrollment-key-not-real-123456";
 await run("verifyPilot()");assert.equal(calls.length,0); // outside private review
 window.location.origin='https://digitalkontacts-2-private-review.diligentjuice256.chatgpt.site';
 run("initialPilot()");assert.equal($("pilotPanel").hidden,false);
 $("pilotInput").value="short";await run("verifyPilot()");assert.equal(calls.length,0);
 $("pilotInput").value="mock-enrollment-key-not-real-123456";serverStatus=401;await run("verifyPilot()");assert.match($("pilotStatus").textContent,/rejected/);assert.equal($("pilotRegister").disabled,true);assert.equal(store.size,0);
 serverStatus=200;$("pilotInput").value="mock-enrollment-key-not-real-123456";await run("verifyPilot()");assert.match($("pilotStatus").textContent,/database reached/);assert.equal($("pilotInput").value,"");assert.equal($("pilotRegister").disabled,false);
 await run("registerPilot()");assert.match($("pilotStatus").textContent,/registered successfully/);let c=calls.at(-1);assert.ok(c.url.endsWith('/v1/register'));assert.deepEqual(Object.keys(c.body).sort(),['pilot','subscription','token']);assert.match(c.body.token,/^[A-Za-z0-9_-]{43}$/);assert.ok([...store.values()].every(v=>!v.includes('mock-enrollment')));
 assert.equal($("pilotServerTest").disabled,false);await run("testPilotServer()");assert.match($("pilotStatus").textContent,/Server accepted/);assert.ok(calls.at(-1).url.endsWith('/v1/test'));assert.deepEqual(calls.at(-1).body,{});assert.match(calls.at(-1).options.headers.Authorization,/^Bearer /);
 serverStatus=429;await run("testPilotServer()");assert.match($("pilotStatus").textContent,/one minute/);serverStatus=200;
 assert.equal($("pilotScheduleTest").disabled,false);await run("schedulePilotTest()");assert.match($("pilotStatus").textContent,/Test queued/);assert.ok(calls.at(-1).url.endsWith('/v1/test/schedule'));assert.deepEqual(calls.at(-1).body,{});assert.match(calls.at(-1).options.headers.Authorization,/^Bearer /);
 await run("cancelPilotTest()");assert.match($("pilotStatus").textContent,/Pending test canceled/);assert.ok(calls.at(-1).url.endsWith('/v1/test/cancel'));
 await run("disablePilot()");assert.ok(calls.at(-1).url.endsWith('/v1/disable'));assert.match(calls.at(-1).options.headers.Authorization,/^Bearer /);assert.ok(unsubscribed);assert.equal(store.size,0);assert.ok(calls.every(x=>!x.url.endsWith('/v1/schedule')));
 console.log('PASS: private-origin gate, short/rejected key, live database handshake flow, registration payload, secret non-persistence, authenticated removal, scheduled-test controls, no calendar synchronization');
})().catch(e=>{console.error(e);process.exitCode=1});
