const test=require('node:test'),assert=require('node:assert/strict');
require('../../events/city-cards/model');require('../../events/city-cards/assignments/policy');require('../../murim-skills');require('../../murim-background');require('../../events/city-cards/battles/feature');
const {CityEngine}=require('../../events/city-cards/worker');
const card=(id,power,extra={})=>({id,final_power:power,power,is_awakened:true,is_broken:false,is_locked:false,assignment:'free',skill:{code:'meridian_strike'},health:power,defense:1,...extra});
function fixture(failArchive=false){
  const records={},paths=[],posts=[],cards=[card(1,500),card(2,450),card(3,400),card(4,350),card(5,300),card(6,1000),card(98,90000),card(99,95000,{is_locked:true})];let slots=[1,2,3,4,5],fetches=0;
  const storage={get:async k=>({[k]:structuredClone(records[k])}),set:async patch=>Object.assign(records,structuredClone(patch))};
  const e=new CityEngine(1,{storage,who:async()=>({id:1}),request:async(path,options={})=>{
    path=path.replace(/^\/api\/v2\/events\//,'');paths.push(path);
    if(options.method==='POST'){assert.equal(path,'card-battle/squad/slot/');posts.push(options.body);slots[options.body.position-1]=options.body.inventory_card_id;return {};}
    if(path==='card-battle/profile/')return {};
    if(path==='card-battle/squad/')return {slot_ids:[...slots],squad_power:slots.reduce((sum,id)=>sum+cards.find(c=>c.id===id).final_power,0)};
    if(path==='city/archive/'){if(failArchive)throw Error('archive unavailable');return {slots:[{inventory_card_id:98}]};}
    if(path==='city/laboratory/')return {workers:[]};
    if(path==='city/expeditions/')return {slots:[]};
    throw Error('Unrelated read: '+path);
  }});
  e.battle.fetchCards=async()=>{fetches++;return structuredClone(cards);};e.battle.sleep=async()=>{};
  return {e,posts,paths,get fetches(){return fetches;}};
}
test('manual squad selection reads one verified inventory, reserves workers, applies changes and verifies the server result',async()=>{
  globalThis.chrome={alarms:{clear:async()=>{}}};
  try{
    const f=fixture();await f.e.run('squad');let s=await f.e.read();
    assert.equal(s.status,'idle',s.lastError);assert.equal(s.squadRun.status,'complete');assert.equal(f.fetches,1);
    assert.ok(s.squadRun.result.complete);assert.ok(f.posts.length>0);assert.ok(!s.squadRun.result.selected.includes(98));assert.ok(!s.squadRun.result.selected.includes(99));
    assert.deepEqual(s.squadRun.result.selected,s.snapshot.squad.slot_ids);assert.equal(s.squadRun.result.power,2700);
    const firstPosts=f.posts.length;await f.e.run('squad');s=await f.e.read();
    assert.equal(s.squadRun.result.changed,0);assert.equal(f.posts.length,firstPosts,'repeat must not rewrite an already matching squad');assert.match(s.squadRun.message,/изменения не требуются/);assert.equal(f.fetches,2);
  }finally{delete globalThis.chrome;}
});
test('failed authoritative placements prevent squad writes and produce a recoverable visible result',async()=>{
  globalThis.chrome={alarms:{clear:async()=>{}}};
  try{const f=fixture(true);await f.e.run('squad');const s=await f.e.read();assert.equal(s.status,'error');assert.equal(s.squadRun.status,'error');assert.equal(f.posts.length,0);assert.match(s.squadRun.message,/archive/);}finally{delete globalThis.chrome;}
});
test('worker restart releases interrupted squad UI without clearing pending operation records',async()=>{
  const f=fixture();await f.e.patch({status:'running',runMode:'squad',squadRun:{workerSession:'old',status:'loading'},pending:{label:'Unconfirmed action'}});
  const state=await f.e.command('view',{section:'journal'},1);assert.equal(state.status,'error');assert.equal(state.squadRun.status,'interrupted');assert.ok(state.pending);assert.equal(f.posts.length,0);
});

test('a busy background cycle queues one manual selection and repeated clicks cannot create parallel jobs',async()=>{
  globalThis.chrome={alarms:{clear:async()=>{}}};
  try{
    const f=fixture();let release,releaseCards,enteredCards;
    const backgroundGate=new Promise(resolve=>{release=resolve;}),cardsGate=new Promise(resolve=>{releaseCards=resolve;}),cardsEntered=new Promise(resolve=>{enteredCards=resolve;});
    const run=f.e.runInner.bind(f.e),fetch=f.e.battle.fetchCards;
    f.e.runInner=mode=>mode==='configured'?backgroundGate:run(mode);
    f.e.battle.fetchCards=async()=>{enteredCards();await cardsGate;return fetch();};
    await f.e.patch({status:'running',runMode:'configured'});const background=f.e.run('configured');
    await Promise.all([f.e.command('run',{mode:'squad'},1),f.e.command('run',{mode:'squad'},1)]);
    assert.equal((await f.e.read()).squadRun.status,'queued');assert.equal(f.fetches,0);assert.equal(f.posts.length,0);
    const job=f.e.running;release();await background;await cardsEntered;assert.equal(f.e.running,job,'the old cycle finalizer must not clear the queued selection lock');releaseCards();await job;assert.equal(f.fetches,1);assert.equal((await f.e.read()).squadRun.status,'complete');assert.equal(f.e.running,null);
  }finally{delete globalThis.chrome;}
});

test('simultaneous idle squad requests start only one selection',async()=>{
  globalThis.chrome={alarms:{clear:async()=>{}}};
  try{const f=fixture();await Promise.all([f.e.command('run',{mode:'squad'},1),f.e.command('run',{mode:'squad'},1)]);if(f.e.running)await f.e.running;assert.equal(f.fetches,1);assert.equal((await f.e.read()).squadRun.status,'complete');}finally{delete globalThis.chrome;}
});

test('Stop cancels a queued selection before any new squad writes',async()=>{
  const f=fixture();let release;f.e.running=new Promise(resolve=>{release=resolve;});await f.e.patch({status:'running',runMode:'configured'});
  await f.e.command('run',{mode:'squad'},1);const job=f.e.running;await f.e.patch({stopRequested:true});release();await job;
  assert.equal(f.fetches,0);assert.equal(f.posts.length,0);assert.equal((await f.e.read()).squadRun.status,'stopped');
});
