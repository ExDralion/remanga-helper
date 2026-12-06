const test=require('node:test');
const assert=require('node:assert/strict');
require('../model.js');
require('../../../murim-background.js');
require('../calendar/feature.js');
const {CityBattleEngine}=require('../battles/feature.js');
const {CityEngine,api}=require('../worker.js');
const M=globalThis.SailorCityModel;
function memory(){const data={};return {data,get:async key=>({[key]:structuredClone(data[key])}),set:async patch=>Object.assign(data,structuredClone(patch))};}
function engine(owner,request,storage=memory(),who=async()=>({id:owner})) {return new CityEngine(owner,{request,storage,who});}

test('account state and configuration never migrate to another session',async()=>{
  const storage=memory(),a=engine(10,async()=>({}),storage),b=engine(20,async()=>({}),storage);
  await a.patch({config:M.config({enabled:true,raids:true}),pending:{kind:'example'},calendarDoneDay:'2026-10-28'});
  assert.equal((await b.read()).config.enabled,false);
  assert.equal((await b.read()).pending,null);
  assert.equal((await b.read()).calendarDoneDay,'');
});

test('account switch before a mutation sends no POST and leaves no false pending action',async()=>{
  let posts=0;
  const e=engine(10,async(_p,o)=>{if(o.method==='POST')posts++;return {};},memory(),async()=>({id:20}));
  await assert.rejects(e.action({kind:'archive',path:'city/archive/claim/',probe:{path:'city/archive/',kind:'less',field:'stored',before:100}}),/Аккаунт изменился/);
  assert.equal(posts,0);assert.equal((await e.read()).pending,null);
});

test('ambiguous POST is not repeated when its effect cannot be confirmed',async()=>{
  let posts=0;const e=engine(10,async(_p,o)=>{if(o.method==='POST'){posts++;throw new Error('connection closed');}return {stored:100};});
  const op={kind:'archive',path:'city/archive/claim/',probe:{path:'city/archive/',kind:'less',field:'stored',before:100}};
  await assert.rejects(e.action(op),/connection closed/);
  await assert.rejects(e.action(op),/не подтверждён/);
  assert.equal(posts,1);
});

test('lost response is reconciled once without repeating the same claim',async()=>{
  let posts=0;const e=engine(10,async(_p,o)=>{if(o.method==='POST'){posts++;throw new Error('connection closed');}return {stored:0};});
  const op={kind:'archive',path:'city/archive/claim/',label:'Archive',probe:{path:'city/archive/',kind:'less',field:'stored',before:100}};
  await assert.rejects(e.action(op));
  assert.deepEqual(await e.action(op),{reconciled:true});assert.equal(posts,1);assert.equal((await e.read()).pending,null);
});

test('a successful empty mutation response is verified by its caller rather than treated as failure',async()=>{
  globalThis.ReMangaApi={fetch:async()=>new Response(null,{status:204})};
  assert.deepEqual(await api('city/archive/claim/',{method:'POST',body:{}}),{});
  await assert.rejects(api('city/archive/',{method:'GET'}),/без данных/);
  delete globalThis.ReMangaApi;
});

test('new catacomb schema reads per-star costs without multiplying them',()=>{
  const b=new CityBattleEngine({request:async()=>({}),storage:{get:async()=>({}),set:async()=>{}}});
  const levels=[{level:1,energy_cost:{1:10,2:12,3:14,4:14,5:14},awakening_energy_cost:{1:1,2:2,3:3,4:4,5:5},full_reroll_energy_cost:{1:0,2:0,3:0,4:1,5:2}}];
  const result=b.chooseCatacomb(levels,{unlocked:true,cleared_stars:{}},{energy_current:14,awakening_energy:5,full_reroll_energy:2},{catacombStars:5,minEnergyReserve:0});
  assert.equal(result.stars,5);
  assert.equal(b.chooseCatacomb(levels,{unlocked:false},{energy_current:100},{catacombStars:1,minEnergyReserve:0}),null);
});

test('mini-game skip uses the exact new server result and retains attempt id',async()=>{
  const b=new CityBattleEngine({request:async()=>({}),storage:{get:async()=>({}),set:async()=>{}}});let sent;
  b.action=async value=>{sent=value;return {status:'won'};};
  const attempt=b.pendingMiniGame({active_attempt:{id:45,subtype:'puzzle'},active_attempt_id:45});
  await b.resolveMiniGame(attempt,'resolve-win',3);
  assert.equal(sent.path,'catacombs/mini-game/45/resolve/');assert.deepEqual(sent.body,{outcome:'won',proof:{}});
});

test('finished collections sleep until the server reset rather than polling every three minutes',async()=>{
  let alarm;globalThis.chrome={alarms:{create:(_n,v)=>{alarm=v;},clear:async()=>{}}};
  const e=engine(10,async()=>({}));const now=Date.now();
  const reset=new Date(now+3600000).toISOString();
  await e.patch({config:M.config({enabled:true}),calendarDoneDay:M.day(now),snapshot:{joined:true,daily:[{is_claimed:true,reset_at:reset}],city:{},archive:{hourly_yield:0},squad:{squad_power:0}}});
  await e.schedule();assert.ok(alarm.when>now+180000);assert.ok(alarm.when<=M.boundary(now)+1500);
  delete globalThis.chrome;
});

test('calendar awaiting confirmation and collection errors retry in three minutes, then sleep after confirmation',async(t)=>{
  t.mock.method(Date,'now',()=>Date.parse('2026-11-06T09:00:00Z'));
  let alarm;globalThis.chrome={alarms:{create:(_n,v)=>{alarm=v;},clear:async()=>{}}};
  try{
    const e=engine(10,async()=>({})),now=Date.now();
    await e.patch({config:M.config({enabled:true}),snapshot:{daily:[],errors:{},archive:{hourly_yield:0}}});
    await e.schedule();assert.ok(alarm.when<=now+181000);
    await e.patch({calendarDoneDay:M.day(now),status:'error'});await e.schedule();assert.ok(alarm.when<=now+181000);
    await e.patch({status:'idle',snapshot:{daily:[],errors:{archive:'timeout'}}});await e.schedule();assert.ok(alarm.when<=now+181000);
    await e.patch({snapshot:{daily:[],errors:{}}});await e.schedule();assert.ok(alarm.when>now+180000);
  }finally{delete globalThis.chrome;}
});

test('completed daily tasks are not fetched by other automation until reset; explicit refresh still audits them',async()=>{
  let reads=0;const reset=new Date(Date.now()+3600000).toISOString();
  const tasks=[{id:1,is_claimed:true,reset_at:reset,progress:10,target_value:10}];
  const e=engine(10,async path=>{if(path==='card-battle/daily/'){reads++;return tasks;}return {};});
  e.battle.fetchCards=async()=>[];
  await e.patch({snapshot:{daily:tasks},dailyDoneUntil:Date.now()+3600000});
  await e.refresh(true);assert.equal(reads,0);
  await e.refresh(true,true);assert.equal(reads,1);
});

test('card reads coalesce and a card-affecting operation invalidates only its account cache',async()=>{
  const e=engine(10,async()=>({}));let calls=0;
  e.battle.fetchCards=async()=>{calls++;await new Promise(r=>setTimeout(r,2));return [{id:123}];};
  await Promise.all([e.loadCards(),e.loadCards()]);await e.loadCards();assert.equal(calls,1);
  await e.call('city/expeditions/send/',{method:'POST',body:{}});await e.loadCards();assert.equal(calls,2);
  const other=engine(20,async()=>({}));other.battle.fetchCards=async()=>[{id:456}];assert.equal((await other.loadCards())[0].id,456);
});

test('old UTC-derived scheduling receipts are discarded during the Moscow clock migration',()=>{
  const {initial}=require('../worker.js');
  const old=initial(10,{nextAt:123,dailyDoneUntil:456,pending:{kind:'example'}});
  assert.equal(old.nextAt,0);assert.equal(old.dailyDoneUntil,0);assert.equal(old.pending.kind,'example');
  const current=initial(10,{clockVersion:2,nextAt:123,dailyDoneUntil:456});assert.equal(current.nextAt,123);assert.equal(current.dailyDoneUntil,456);
});

test('a new manual command waits for final cleanup instead of being silently skipped after an idle status',async()=>{
  const e=engine(10,async()=>({}));let released=false,started=false;
  e.running=new Promise(r=>setTimeout(()=>{released=true;e.running=null;r();},5));
  e.run=async()=>{assert.equal(released,true);started=true;};
  await e.command('run',{mode:'collect'});assert.equal(started,true);
});
