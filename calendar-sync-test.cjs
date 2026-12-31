const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
process.env.TZ='America/New_York';
const html=fs.readFileSync(__dirname+'/index.html','utf8');
const src=html.split('<script>')[1].split('</script>')[0].split('for(const [id,symbol,label] of pages)')[0];
const storage=new Map(),fields=new Map(),calls=[];
const $=id=>{if(!fields.has(id))fields.set(id,{});return fields.get(id)};
const token=Buffer.alloc(32,7).toString('base64url');
storage.set('digitalkontacts_pilot_device_v1',token);storage.set('digitalkontacts_pilot_registered_v1','yes');
let fail=false,pending=0;
const sandbox={console,TextEncoder,URLSearchParams,crypto:require('node:crypto').webcrypto,Uint8Array,btoa,atob,
 localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},
 document:{getElementById:$},window:{location:{origin:'https://digitalkontacts-2-private-review.diligentjuice256.chatgpt.site'},isSecureContext:true,matchMedia:()=>({matches:false}),confirm:()=>true},
 navigator:{userAgent:'iPhone',standalone:true,serviceWorker:{}},Notification:{permission:'granted'},PushManager:function(){},setTimeout,clearTimeout,
 fetch:async(url,opts)=>{const body=JSON.parse(opts.body);calls.push({url,body,headers:opts.headers});if(fail)throw Error('offline');pending=body.jobs.length;return {ok:true,status:200,json:async()=>({ok:true,count:pending})}}
};
const ctx=vm.createContext(sandbox);vm.runInContext(src,ctx);const run=s=>vm.runInContext(s,ctx);
(async()=>{
 await run('requestCalendarSync()');assert.equal(calls.length,0);
 const d=run('plus(today(),2)');run('state.entries["'+d+'"]=[{id:"personal-id-a",type:"family",hours:0,note:"Private appointment details",status:"planned",reminder:{days:0,time:"09:00"}},{id:"denied",type:"family",hours:0,note:"secret",status:"denied",reminder:{days:0,time:"09:00"}},{id:"completed",type:"family",hours:0,note:"secret",status:"completed",reminder:{days:0,time:"09:00"}},{id:"no-opt-in",type:"family",hours:0,note:"secret",status:"planned"}]');
 assert.equal(run('normalize(JSON.parse(JSON.stringify(state))).entries["'+d+'"][0].reminder.time'),'09:00');
 assert.throws(()=>run('let bad=JSON.parse(JSON.stringify(state));bad.entries["'+d+'"][0].reminder.time="99:99";normalize(bad)'));
 await run('enableCalendarSync()');assert.equal(storage.get('digitalkontacts_pilot_calendar_sync_v1'),'on');assert.equal(calls.length,1);
 let c=calls.at(-1);assert.ok(c.url.endsWith('/v1/schedule'));assert.equal(c.headers.Authorization,'Bearer '+token);assert.equal(c.body.jobs.length,1);assert.deepEqual(Object.keys(c.body.jobs[0]).sort(),['due','id']);
 assert.match(c.body.jobs[0].id,/^[\w-]{43}$/);assert.ok(!JSON.stringify(c.body).includes('Private'));assert.notEqual(c.body.jobs[0].id,'personal-id-a');assert.equal(new Date(c.body.jobs[0].due).getHours(),9);
 const id=c.body.jobs[0].id,due=c.body.jobs[0].due;
 run('state.entries["'+d+'"][0].reminder.time="10:00"');await run('requestCalendarSync()');assert.equal(calls.at(-1).body.jobs[0].id,id);assert.equal(calls.at(-1).body.jobs[0].due-due,3600000);
 // Move event, remove, then restore the opted-in event.
 const d2=run('plus("'+d+'",1)');run('state.entries["'+d2+'"]=[state.entries["'+d+'"].shift()]');await run('requestCalendarSync()');assert.equal(calls.at(-1).body.jobs[0].id,id);assert.equal(new Date(calls.at(-1).body.jobs[0].due).getDate(),Number(d2.slice(-2)));
 run('let saved=state.entries["'+d2+'"].pop()');await run('requestCalendarSync()');assert.equal(calls.at(-1).body.jobs.length,0);
 run('state.entries["'+d2+'"].push(saved)');await run('requestCalendarSync()');assert.equal(calls.at(-1).body.jobs[0].id,id);
 // Future horizon and limit, local DST conversion, storage failure.
 const test=await run('calendarJobs({[plus(today(),3)]:Array.from({length:63},(_,i)=>({id:String(i),status:"approved",reminder:{days:0,time:"09:00"}}))},localPilotToken())');assert.equal(test.jobs.length,60);assert.equal(test.omitted,3);
 assert.equal(run('new Date(reminderDue("2027-03-15",{days:1,time:"09:00"})).getHours()'),9);
 run('storageIssue="corrupt"');const before=calls.length;await run('requestCalendarSync()');assert.equal(calls.length,before);assert.match($('calendarSyncWarning').textContent,/storage/);run('storageIssue=""');
 fail=true;await run('disableCalendarSync()');assert.equal(storage.get('digitalkontacts_pilot_calendar_sync_v1'),'off-pending');assert.match($('calendarSyncWarning').textContent,/not confirmed/);
 fail=false;await run('requestCalendarSync()');assert.equal(storage.get('digitalkontacts_pilot_calendar_sync_v1'),'off');assert.deepEqual(calls.at(-1).body.jobs,[]);assert.equal($('calendarSyncWarning').hidden,true);
 await run('requestCalendarSync()');const off=calls.length;sandbox.window.location.origin='https://example.com';await run('enableCalendarSync()');assert.equal(calls.length,off);
 console.log('PASS: explicit device opt-in, optional backup fields, local time, opaque IDs, create/edit/move/delete/restore, cap, storage safety, offline cancellation and origin gate');
})().catch(e=>{console.error(e);process.exitCode=1});
