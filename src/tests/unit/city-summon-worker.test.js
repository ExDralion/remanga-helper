const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../events/city-cards/model');require('../../events/city-cards/automation/policy');require('../../events/city-cards/assignments/policy');require('../../murim-background');require('../../events/city-cards/battles/feature');require('../../events/city-cards/summon/service');
const {CityEngine,confirm}=require('../../events/city-cards/worker');
function memory(){const data={};return {get:async k=>({[k]:structuredClone(data[k])}),set:async p=>Object.assign(data,structuredClone(p))};}
function engine(request=async()=>({})){return new CityEngine(1,{storage:memory(),who:async()=>({id:1}),request});}

test('dust reconciliation checks actual inventory existence instead of the nonexistent event detail route',async()=>{
  let exists=true;
  const get=async path=>{
    if(path==='card-battle/profile/')return {reroll_dust:20};
    assert.equal(path,'/api/v2/inventory/cards/42/');
    if(exists)return {id:42};const error=Error('not found');error.status=404;throw error;
  };
  const probe={kind:'summon-dust',ids:[42],path:'card-battle/profile/',before:0,gain:10};
  assert.equal(await confirm(probe,get),false,'an unrelated dust credit must not confirm destruction of a card that still exists');
  exists=false;assert.equal(await confirm(probe,get),true);
});

test('retrying only dust on a confirmed receipt never buys or opens another deck',async()=>{
  globalThis.chrome={alarms:{clear:async()=>{}}};
  const posts=[];
  try{
    const e=engine(async(path,options={})=>{
      if(options.method==='POST'){posts.push(path);assert.equal(path,'/api/v2/inventory/cards/dust/');return {dusted_ids:[42],dust_gained:100};}
      if(path==='/api/v2/inventory/cards/42/')return {id:42,rank:'rank_f',potential:2,assignment:'free',dust_value:100};
      if(path==='card-battle/profile/')return {reroll_dust:0};
      if(path==='card-battle/squad/')return {slot_ids:[]};
      if(path==='city/archive/')return {slots:[]};
      if(path==='city/laboratory/')return {workers:[]};
      if(path==='city/expeditions/')return {slots:[]};
      if(path.includes('/decks/awakened/'))return {results:[],next:null};
      return {};
    });
    await e.patch({config:{enabled:false,summonDustPolicies:{6:{enabled:true,matrix:{F:{2:true}}}}},summonReceipt:{id:'receipt',owner:1,bannerId:6,requested:1,done:1,phase:'error',error:'HTTP 404',cards:[{id:42,rank:'F',potential:2}],dustedIds:[],dustGained:0}});
    await e.summonInner({receiptId:'receipt'},true);
    const receipt=(await e.read()).summonReceipt;
    assert.equal(receipt.phase,'complete');assert.equal(receipt.dustPhase,'complete');assert.equal(receipt.error,undefined);assert.deepEqual(receipt.dustedIds,[42]);
    assert.deepEqual(posts,['/api/v2/inventory/cards/dust/']);
  }finally{delete globalThis.chrome;}
});
test('worker restart exposes an interrupted receipt without retrying or discarding confirmed drops',async()=>{
  let requests=0;const e=engine(async()=>{requests++;return {}});
  await e.patch({status:'running',summonReceipt:{id:'old',workerSession:'previous-worker',owner:1,phase:'opening',done:10,requested:20,cards:[{id:42}]}});
  const s=await e.command('status',{},1);assert.equal(s.status,'error');assert.equal(s.summonReceipt.phase,'interrupted');assert.equal(s.summonReceipt.done,10);assert.equal(requests,0);
});
test('wrong batch cardinality preserves an unresolved action instead of accepting a false complete result',async()=>{
  let posts=0;const e=engine(async(_p,o)=>{if(o.method==='POST'){posts++;return [{id:1},{id:2}]}return {};});
  const op={kind:'summon-open',path:'/api/v2/inventory/decks/awakened/6/open/',body:{count:10},ack:'cards',expectedCount:10};
  await assert.rejects(e.action(op),/неполный результат/);assert.ok((await e.read()).pending);await assert.rejects(e.action(op),/не подтверждён/);assert.equal(posts,1);
});
test('lost purchase response is reconciled by the selected banner stock without a duplicate buy',async()=>{
  let posts=0,stock=0;const e=engine(async(path,o)=>{
    if(o.method==='POST'){posts++;stock+=10;throw Error('response lost');}
    assert.equal(path,'/api/v2/inventory/decks/awakened/');assert.equal(o.query.user_id,1);
    return {results:Array.from({length:stock},(_,i)=>({id:i+1,awakened_deck:{id:6},is_opened:false})),next:null};
  });
  const op={kind:'summon-buy',path:'/api/v2/shop/buy/606/',body:{count:10,currency:'event_points'},probe:{kind:'summon-stock',owner:1,bannerId:6,target:10,direction:'more'}};
  await assert.rejects(e.action(op),/response lost/);assert.deepEqual(await e.action(op),{reconciled:true});assert.equal(posts,1);assert.equal((await e.read()).pending,null);
});
test('automatic building/expedition checks repeat while unfinished and sleep when the configured target is reached',async()=>{
  let when;globalThis.chrome={alarms:{create:(_name,value)=>{when=value.when;},clear:async()=>{}}};
  try{
    const e=engine(),now=Date.now();await e.patch({config:M.config({enabled:true,collect:false,archiveAuto:false,squad:false,upgrades:true,automationIntervalMinutes:4}),snapshot:{city:{buildings:[{is_unlocked:true,next_level:{level:2}}]}}});
    await e.schedule();assert.ok(when<=now+241000);
    await e.patch({snapshot:{city:{buildings:[{is_unlocked:true,next_level:{level:3}}]}}});await e.schedule();assert.ok(when>=Math.min(M.boundary(now),now+240000));
  }finally{delete globalThis.chrome;}
});

test('schedule changes are journaled once, archive collection is recorded, and hiding controls preserves the alarm',async()=>{
  let alarms=0;globalThis.chrome={alarms:{create:()=>{alarms++;},clear:async()=>{}}};
  try{
    const e=engine(async(path,options)=>path==='city/archive/'?{stored:0}:{}),now=Date.now();
    await e.patch({config:M.config({enabled:true,collect:false,archiveAuto:true,archiveOnFull:false,squad:false}),archiveLastCollectedAt:now,snapshot:{sectionsAt:{archive:now},archive:{stored:10,hourly_yield:60,storage_cap:2000}}});
    await e.schedule();const initial=await e.read();
    assert.ok(initial.journal.some(row=>row.message.includes('Следующая автоматическая проверка:')));
    assert.ok(initial.journal.some(row=>row.message.includes('Архив: сбор запланирован на')));
    await e.schedule();assert.equal((await e.read()).journal.length,initial.journal.length,'identical schedules must not spam the journal');
    const count=alarms,nextAt=(await e.read()).nextAt;
    await e.command('configure',{accountId:1,automationCollapsed:['archive','invalid','archive']},1);
    const collapsed=await e.read();assert.deepEqual(collapsed.config.automationCollapsed,['archive']);assert.equal(alarms,count);assert.equal(collapsed.nextAt,nextAt);assert.equal(collapsed.journal.length,initial.journal.length);
    await e.action({kind:'archive',path:'city/archive/claim/',probe:{kind:'less',path:'city/archive/',field:'stored',before:10},label:'Собран архив: 10'});
    assert.ok((await e.read()).journal.some(row=>row.message==='Собран архив: 10'));
    await e.patch(s=>({...s,config:{...s.config,archiveIntervalHours:2}}));await e.schedule();
    assert.equal((await e.read()).journal.filter(row=>row.message.includes('Архив: сбор запланирован на')).length,2);
    await e.patch(s=>({...s,config:{...s.config,enabled:false}}));await e.schedule();
    const stopped=await e.read();assert.equal(stopped.nextAt,0);assert.ok(stopped.journal.some(row=>row.message.includes('проверки отменены')));assert.ok(stopped.journal.some(row=>row.message.includes('сбор отменён')));
  }finally{delete globalThis.chrome;}
});
