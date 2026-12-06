const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../events/city-cards/model');
const A=require('../../events/city-cards/assignments/policy');
require('../../murim-skills');require('../../murim-background');
const {CityBattleEngine}=require('../../events/city-cards/battles/feature');
require('../../events/city-cards/buildings/feature');
require('../../events/city-cards/expeditions/feature');
const {CityEngine,confirm}=require('../../events/city-cards/worker');
const F=globalThis.SailorCityFeatures;
const card=(id,extra={})=>({id,is_awakened:true,is_broken:false,is_locked:false,assignment:'free',rank:'rank_f',potential:1,enhancement:0,final_power:100,skill:{code:'meridian_strike'},skill_star:1,...extra});
const snapshot=cards=>({joined:true,cards,squad:{slot_ids:[]},archive:{level:1,slots:[{position:1,state:'available',inventory_card_id:null,hourly_yield:0}]},laboratory:{workers:[{position:1,state:'available',inventory_card_id:null,bonus_pp:0}]},expeditions:{slots:[]},errors:{}});

test('archive chooses yield, laboratory chooses rank bonus rather than combat power',()=>{
  const s=snapshot([card(1,{final_power:9000,rank:'rank_a',archive_yield:20}),card(2,{final_power:50,archive_yield:80}),card(3,{rank:'rank_s',final_power:200,archive_yield:30})]);
  assert.equal(A.chooseWorker(s,'archive',s.archive.slots[0]).card.id,2);
  assert.equal(A.chooseWorker(s,'laboratory',s.laboratory.workers[0]).card.id,3);
  assert.equal(A.labBonus(card(1,{rank:'rank_s'})),8);
});
test('archive formula matches native rank, potential, enhancement and building multipliers',()=>{
  assert.equal(A.archiveYield(card(1,{rank:'rank_a',potential:4,enhancement:1,archive_yield:0}),1),60);
  assert.equal(A.archiveYield(card(1,{rank:'rank_s',potential:4,enhancement:8}),3),90);
  assert.equal(A.archiveYield(card(1,{rank:'rank_ev',potential:5})),0);
  assert.equal(A.archiveYield(card(1,{archive_yield:123})),123);
});
test('advanced laboratory recipe favors the native S/potential/enhancement crew requirements',()=>{
  const s=snapshot([card(1,{rank:'rank_s',potential:2,enhancement:10}),card(2,{rank:'rank_s',potential:3,enhancement:5,final_power:200}),card(3,{rank:'rank_a',potential:5,enhancement:20})]);
  assert.equal(A.chooseWorker(s,'laboratory',s.laboratory.workers[0],{laboratoryRecipe:'forge_advanced_rune'}).card.id,2);
});
test('occupied workplaces improve only when the actual workplace metric increases',()=>{
  const s=snapshot([card(1,{assignment:'archive',archive_yield:0,rank:'rank_a',potential:4}),card(2,{archive_yield:50}),card(3,{archive_yield:60})]);
  s.archive.slots[0]={position:1,state:'available',inventory_card_id:1,hourly_yield:60};
  assert.equal(A.chooseWorker(s,'archive',s.archive.slots[0]),null,'zeroed embedded card yield must not replace a 60/h worker with 50/h');
  s.cards.push(card(4,{archive_yield:80}));
  assert.equal(A.chooseWorker(s,'archive',s.archive.slots[0]).card.id,4);
});
test('all authoritative placements are reserved even if a card is incorrectly marked free',()=>{
  const s=snapshot(Array.from({length:8},(_,i)=>card(i+1)));
  s.squad.slot_ids=['1'];s.archive.slots[0].inventory_card_id=2;s.laboratory.workers[0].card={id:3};s.expeditions.slots=[{run:{inventory_card_ids:[4]}}];
  s.cards[4].is_broken=true;s.cards[5].is_locked=true;s.cards[6].assignment='market';
  assert.deepEqual(A.availableCards(s).map(c=>c.id),[8]);
});
test('missing or failed authority blocks selection, while an explicitly empty squad reserves no imaginary top five',()=>{
  const s=snapshot([card(1)]);assert.equal(A.availableCards(s).length,1);
  s.errors.squad='timeout';assert.throws(()=>A.assertReady(s),/squad/);
  delete s.errors.squad;const good=s.archive;s.archive={};assert.throws(()=>A.assertReady(s),/формат рабочих мест/);s.archive=good;
  delete s.errors.squad;delete s.cards;assert.throws(()=>A.assertReady(s),/cards/);
});
test('squad skill optimizer cannot pull locked cards or cards working in other activities',()=>{
  const engine=new CityBattleEngine({request:async()=>({}),storage:{get:async()=>({}),set:async()=>{}}});
  const cards=[card(1,{final_power:999999,assignment:'archive'}),card(2,{final_power:999998,assignment:'laboratory'}),card(3,{final_power:999997,assignment:'expedition'}),card(4,{final_power:999996,is_locked:true}),card(99,{final_power:1,power:9999999}),...Array.from({length:5},(_,i)=>card(i+10,{final_power:500-i}))];
  assert.deepEqual(engine.arrangeSquad(cards).map(c=>c.id).sort((a,b)=>a-b),[10,11,12,13,14]);
  cards[0].assignment='free';engine.placementReserved=new Set(['1']);
  assert.deepEqual(engine.arrangeSquad(cards).map(c=>c.id).sort((a,b)=>a-b),[10,11,12,13,14]);
});
test('worker confirmation supports string positions and embedded card ids',async()=>{
  assert.equal(await confirm({kind:'worker',position:1,cardId:5},async()=>({workers:[{position:'1',card:{id:5}}]})),true);
  assert.equal(await confirm({kind:'worker',position:1,cardId:5},async()=>({workers:[{position:'1',inventory_card_id:6}]})),false);
});

test('real worker context upgrades occupied slots, verifies assignments and becomes a no-op on repeat',async()=>{
  const s=snapshot([card(1,{assignment:'archive',rank:'rank_a',potential:4}),card(2,{assignment:'laboratory',rank:'rank_a'}),card(3,{archive_yield:80,final_power:300}),card(4,{rank:'rank_s',final_power:400}),card(5,{assignment:'squad',final_power:5000})]);
  s.squad.slot_ids=[5];s.archive.slots[0]={position:1,state:'available',inventory_card_id:1,hourly_yield:60};s.laboratory.workers[0]={position:1,state:'available',inventory_card_id:2,bonus_pp:7};
  const data={},writes=[],logs=[];
  const storage={get:async key=>({[key]:structuredClone(data[key])}),set:async patch=>Object.assign(data,structuredClone(patch))};
  const engine=new CityEngine(10,{storage,who:async()=>({id:10}),request:async(path,options)=>{
    if(options.method==='PUT'){
      const match=path.match(/city\/buildings\/(6|8)\/slots\/(\d+)\//);assert.ok(match);
      const source=match[1]==='6'?'archive':'laboratory',slot=A.slots(s,source).find(slot=>slot.position===Number(match[2]));
      const old=s.cards.find(c=>c.id===slot.inventory_card_id);if(old)old.assignment='free';
      const selected=s.cards.find(c=>c.id===options.body.inventory_card_id);assert.equal(selected.assignment,'free');selected.assignment=source;slot.inventory_card_id=selected.id;
      if(source==='archive')slot.hourly_yield=A.archiveYield(selected);else slot.bonus_pp=A.labBonus(selected);
      writes.push({source,id:selected.id});return {};
    }
    const key={'city/archive/':'archive','city/laboratory/':'laboratory','city/expeditions/':'expeditions','card-battle/squad/':'squad'}[path];
    assert.ok(key,'unexpected unrelated read: '+path);return structuredClone(s[key]);
  }});
  engine.battle.fetchCards=async()=>structuredClone(s.cards);
  await engine.patch({snapshot:{...s,owner:10,sectionsAt:{}},config:M.config({})});
  const ctx=engine.context(M.config({}));ctx.log=async msg=>logs.push(msg);
  await F.buildings.run(ctx,new Set(['workers']));
  assert.deepEqual(writes,[{source:'archive',id:3},{source:'laboratory',id:4}]);assert.equal((await engine.read()).pending,null);
  await F.buildings.run(ctx,new Set(['workers']));assert.equal(writes.length,2);
  assert.match(logs.at(-1),/проверены/);assert.deepEqual(s.squad.slot_ids,[5]);
});
test('failed workplace data sends no assignments and reports the missing section',async()=>{
  const s=snapshot([card(1)]);s.errors.laboratory='502';let sent=0;
  await assert.rejects(F.buildings.run({placements:async()=>s,action:async()=>sent++,config:{}},new Set(['workers'])),/laboratory/);
  assert.equal(sent,0);
});
test('running laboratory operation keeps its crew unchanged',async()=>{
  const s=snapshot([card(1,{rank:'rank_s'})]);s.archive.slots=[];s.laboratory.current_operation={id:10,is_claimed:false};let sent=0;
  await F.buildings.run({placements:async()=>s,action:async()=>sent++,config:{},stopped:async()=>false,log:async()=>{}},new Set(['workers']));assert.equal(sent,0);
});
test('expedition selects strongest final power cards and excludes all workplace and squad reservations',async()=>{
  const s=snapshot([card(1,{final_power:9999}),card(2,{final_power:700}),card(3,{final_power:100,power:99999}),card(4,{final_power:600}),card(5,{final_power:500})]);
  s.archive.slots[0].inventory_card_id=1;s.expeditions={is_unlocked:true,slots:[{position:1,is_unlocked:true}]};s.city={dust:{stored:1000}};s.expeditionLocations=[{code:'x',tier:1,name:'Test',is_unlocked:true,max_hours:24}];
  let sent;const config=M.config({expeditionCards:3});
  await F.expeditions.run({placements:async()=>structuredClone(s),config,stopped:async()=>false,log:async()=>{},get:async(_path,q)=>{assert.deepEqual(q.inventory_card_ids,[2,4,5]);return {success_chance_pct:100,dust_per_hour:1};},action:async op=>{sent=op;}});
  assert.deepEqual(sent.body.inventory_card_ids,[2,4,5]);assert.equal(sent.probe.kind,'exp-run');
});

test('expedition preserves the configured chance and records the exact reason without spamming repeat checks',async()=>{
  const s=snapshot([card(1,{final_power:947}),card(2,{final_power:914}),card(3,{final_power:898})]),state={},logs=[];
  s.expeditions={is_unlocked:true,slots:[{position:1,is_unlocked:true}]};s.city={dust:{stored:1000}};s.expeditionLocations={results:[{code:'one',name:'Секта',tier:1,is_unlocked:true}]};
  let sends=0;const ctx={placements:async()=>structuredClone(s),config:M.config({minExpeditionChance:90}),stopped:async()=>false,log:async message=>logs.push(message),get:async()=>({success_chance_pct:18,dust_per_hour:17}),action:async()=>sends++,patch:async patch=>{Object.assign(state,typeof patch==='function'?patch(state):patch);return state;}};
  await F.expeditions.run(ctx);await F.expeditions.run(ctx);
  assert.equal(sends,0);assert.equal(logs.length,1);assert.match(logs[0],/18%/);assert.match(logs[0],/90%/);assert.equal(state.expeditionDiagnostic.power,2759);
});

test('expedition tries a cheaper qualified location instead of stopping at the first dust shortage',async()=>{
  const s=snapshot([card(1)]);s.expeditions={is_unlocked:true,slots:[{position:1,is_unlocked:true}]};s.city={dust:{stored:20}};s.expeditionLocations=[{code:'expensive',tier:2,is_unlocked:true},{code:'cheap',tier:1,is_unlocked:true}];
  let sent;await F.expeditions.run({placements:async()=>structuredClone(s),config:M.config({minExpeditionChance:90}),stopped:async()=>false,log:async()=>{},get:async(_path,query)=>({success_chance_pct:100,dust_per_hour:query.location_code==='expensive'?50:10}),action:async op=>{sent=op;}});
  assert.equal(sent.body.location_code,'cheap');
});

test('library explains energy waiting and keeps the safe strength requirement',()=>{
  const engine=new CityBattleEngine({request:async()=>({}),storage:{get:async()=>({}),set:async()=>{}}}),config={raidMode:'safe',minEnergyReserve:0};
  const locations=[{id:4,order:4,name:'Пройденная',unlocked:true,cleared:true,energy_cost:8,boss_power:4069,event_points_reward_repeat:7},{id:5,order:5,name:'Следующая',unlocked:true,cleared:false,energy_cost:9,boss_power:6921,forecast:'need_more'}];
  assert.equal(engine.chooseRaidTarget(locations,1,config,6243),null);assert.equal(engine.lastRaidBlock.reason,'energy');assert.equal(engine.lastRaidBlock.required,8);assert.equal(engine.lastRaidBlock.nextAllowed,false);
  assert.equal(engine.chooseRaidTarget(locations,100,config,6243).id,4,'safe mode must not spend energy on an unsafe next boss');
  assert.equal(engine.chooseRaidTarget(locations,100,{...config,raidMode:'max'},6243).id,5);
});
