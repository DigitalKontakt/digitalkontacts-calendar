const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict');
const html=fs.readFileSync(__dirname+'/index.html','utf8');const src=html.split('<script>')[1].split('</script>')[0].split('for(const [id,symbol,label] of pages)')[0];
const storage=new Map(), fields=new Map();const legacy={settings:{ptoAllowance:160,sickAllowance:56,shiftHours:10,leadDays:7},entries:{'2026-12-30':[{id:'old',type:'pto',hours:80,note:'<img src=x>'}],'2027-01-04':[{id:'new',type:'pto',hours:10,note:'Trip'}]}};
storage.set('digitalkontacts_multi_year_v2',JSON.stringify(legacy));
const c=vm.createContext({console,TextEncoder,URLSearchParams,crypto:globalThis.crypto,localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},document:{getElementById:id=>fields.get(id)},setTimeout,clearTimeout});vm.runInContext(src,c);const run=s=>vm.runInContext(s,c);
assert.equal(run('totals(2026).remainPto'),80);assert.equal(run('totals(2027).remainPto'),150);assert.deepEqual(JSON.parse(storage.get('digitalkontacts_multi_year_v2')),legacy);assert.equal(JSON.parse(storage.get('digitalkontacts_worklife_v3')).entries['2026-12-30'][0].note,'<img src=x>');
run('state.years[2027]={pto:200,sick:56,carry:10,sickCarry:0}');assert.equal(run('totals(2027).remainPto'),200);
run('state.settings.pattern="rotation";state.settings.anchor="2027-01-04";state.settings.on=2;state.settings.off=2');assert.equal(run('work("2027-01-06")'),false);assert.equal(run('work("2027-01-08")'),true);assert.equal(run('work("2027-01-02")'),false);
run('state.settings.pattern="weekly"');for(const [k,v] of Object.entries({planstart:'2027-01-04',planend:'2027-01-08',planhours:'10',plantype:'pto'}))fields.set(k,{value:v});assert.equal(run('plan().dates.length'),4);
assert.throws(()=>run('normalize({settings:{},entries:{"2027-02-30":[]}})'));assert.throws(()=>run('normalize({settings:{},entries:{"2027-02-01":[{id:"bad",type:"<x>",hours:1,note:""}]}})'));assert.equal(run('normalize(JSON.parse(JSON.stringify(state))).entries["2027-01-04"][0].hours'),10);
const ics=run('buildIcs([{date:"2027-01-04",id:"abc",type:"pto",hours:10,status:"planned",note:"a,b;z\\nnext"}])');assert.match(ics,/DTSTAMP:/);assert.match(ics,/DTEND;VALUE=DATE:20270105/);assert.match(ics,/TRIGGER:-P7D/);assert.ok(ics.includes('a\\,b\\;z\\nnext'));assert.equal(run('fold("X:"+ "é".repeat(100)).split("\\r\\n").every(l=>new TextEncoder().encode(l).length<=75)'),true);console.log('PASS: migration and original retention, year isolation, carryover, rotation, weekly planning, invalid backup rejection, v3 round-trip, ICS escaping, alarm and line folding');

// Release/rollback regression tests: simulate browser storage without accessing real user data.
const LEGACY_KEY='digitalkontacts_multi_year_v2', NEW_KEY='digitalkontacts_worklife_v3';
function boot(initial, {failRead=false,failWrite=false}={}){
  const data=new Map(Object.entries(initial));
  const nodes=new Map();
  const ctx=vm.createContext({console,TextEncoder,URLSearchParams,crypto:globalThis.crypto,localStorage:{
    getItem:k=>{if(failRead)throw Error('Storage unavailable');return data.get(k)??null},
    setItem:(k,v)=>{if(failWrite)throw Error('Storage full');data.set(k,v)}
  },document:{getElementById:id=>{if(!nodes.has(id))nodes.set(id,{});return nodes.get(id)}},setTimeout,clearTimeout});
  vm.runInContext(src,ctx);
  return {data,run:s=>vm.runInContext(s,ctx),nodes};
}
const original=JSON.stringify(legacy), migrated=boot({[LEGACY_KEY]:original});
assert.equal(migrated.data.get(LEGACY_KEY),original);
migrated.run('state.entries["2027-01-05"]=[{id:"v2-only",type:"pto",hours:5,note:"review",status:"planned"}];persist()');
assert.equal(migrated.data.get(LEGACY_KEY),original);
const v2Backup=migrated.data.get(NEW_KEY);
assert.equal(JSON.parse(v2Backup).entries['2027-01-05'][0].id,'v2-only');
// Simulate reverting code to v1: original data remains readable and v2 data remains stored.
assert.equal(JSON.parse(migrated.data.get(LEGACY_KEY)).entries['2027-01-05'],undefined);
const reupgrade=boot({[LEGACY_KEY]:original,[NEW_KEY]:v2Backup});
assert.equal(reupgrade.run('totals(2027).remainPto'),145);
assert.equal(reupgrade.data.get(LEGACY_KEY),original);
// Valid v3 backup loads independently of v1, including reserved/denied statuses.
reupgrade.run('state.entries["2027-01-06"]=[{id:"denied",type:"pto",hours:20,note:"",status:"denied"}];persist()');
assert.equal(reupgrade.run('totals(2027).remainPto'),145);
assert.equal(boot({[NEW_KEY]:v2Backup}).run('totals(2027).remainPto'),145);
// Invalid backups do not replace existing data.
const corrupt='{"settings":{},"entries":{"2027-02-30":[{}]}}';
const broken=boot({[NEW_KEY]:corrupt,[LEGACY_KEY]:original});
assert.equal(broken.run('blockSave'),true);
broken.run('persist()');
assert.equal(broken.data.get(NEW_KEY),corrupt);
assert.equal(broken.data.get(LEGACY_KEY),original);
const invalidLegacy=boot({[LEGACY_KEY]:corrupt});
assert.equal(invalidLegacy.run('blockSave'),true);
invalidLegacy.run('persist()');
assert.equal(invalidLegacy.data.has(NEW_KEY),false);
assert.equal(invalidLegacy.data.get(LEGACY_KEY),corrupt);
const full=boot({[LEGACY_KEY]:original},{failWrite:true});
assert.match(full.run('storageIssue'),/memory only/i);
assert.equal(full.data.get(LEGACY_KEY),original);
full.run('persist()');
assert.match(full.run('storageIssue'),/not saved/i);
const unavailable=boot({[LEGACY_KEY]:original},{failRead:true});
assert.equal(unavailable.run('blockSave'),true);
unavailable.run('persist()');
assert.equal(unavailable.data.get(LEGACY_KEY),original);
console.log('PASS: rollback key isolation, v2-only event retention after re-upgrade, fresh-device backup, denied-event exclusion, corrupted data preservation, storage write/read failure warnings');
assert.match(run('eventTitle({type:"personal",hours:0,note:"Calendar Test"})'),/Calendar Test/);
const url=new URL(run('googleLink({date:"2027-01-04",type:"personal",hours:0,note:"Calendar Test & family"})'));
assert.equal(url.origin,'https://calendar.google.com');assert.equal(url.searchParams.get('dates'),'20270104/20270105');assert.match(url.searchParams.get('text'),/Calendar Test & family/);
assert.match(run('reminderText([{date:"2027-01-04",type:"personal",hours:0,note:"Calendar Test"}])'),/Calendar Test/);
console.log('PASS: calendar export titles, Google Calendar date range and escaping, share reminder text');
