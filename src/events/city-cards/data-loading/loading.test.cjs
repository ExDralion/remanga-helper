const test=require('node:test'),assert=require('node:assert/strict');
require('../model.js');require('../../../murim-background.js');require('../battles/feature.js');
const {CityEngine}=require('../worker.js');
const {parallel,ReadQueue,Record}=require('./loader.js');
const M=globalThis.SailorCityModel;
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
function memory(onWrite=()=>{}){const data={};return {data,get:async key=>({[key]:structuredClone(data[key])}),set:async patch=>{Object.assign(data,structuredClone(patch));onWrite(data);}};}
function engine(request,storage=memory(),who=async()=>({id:10})){const e=new CityEngine(10,{request,storage,who});e.battle.fetchCards=async()=>[{id:456}];return e;}

test('partial background read failures become persistent health errors only after repeated attempts and recover per section',async()=>{
  const storage=memory();let failing=true;
  const request=async path=>{if(failing&&path==='city/')throw Error('HTTP 503');return {};};
  const e=engine(request,storage),H=require('./health.js');
  for(let attempt=1;attempt<=3;attempt++){
    await e.refreshInner(false,e.dataRevision,['city']);
    const state=await e.read();assert.equal(state.dataHealth.checks.city.failures,attempt);
    assert.equal(H.status(state).state,attempt<3?'warning':'error');
  }
  assert.equal((await e.read()).journal.filter(r=>r.level==='error').length,1);
  const restarted=engine(request,storage);
  assert.equal(H.status(await restarted.read()).state,'error','worker restart must retain the failure streak');
  failing=false;await restarted.refreshInner(false,restarted.dataRevision,['city']);
  assert.equal(H.status(await restarted.read()).state,'ok');
  assert.equal((await restarted.read()).dataHealth.checks.city.failures,0);
});

test('loading flags and partial read warnings never create an extra banner or rebuild navigation',async()=>{
  require('../panel.js');let changed,paints=0;
  globalThis.chrome={storage:{onChanged:{addListener:fn=>{changed=fn;}}}};
  try{
    const model={owner:10,config:{},status:'idle',snapshot:{owner:10,joined:true,sectionsAt:{},errors:{}}};
    const panel=SailorCityPanel.create({onChange:()=>{paints++;},call:async()=>structuredClone(model)});
    await panel.load();const before=panel.render();paints=0;
    changed({[M.stateKey(10)]:{newValue:{...model,dataLoading:true,dataError:'HTTP 503',lastError:'HTTP 503',snapshot:{...model.snapshot,errors:{city:'HTTP 503'}}}}},'local');
    const after=panel.render();assert.equal(paints,0);
    assert.doesNotMatch(before+after,/data-cc-loading|Обновление с сервера|Часть данных пока не обновилась|<div class="cc-alert">HTTP 503/);
  }finally{delete globalThis.chrome;}
});

test('cached view returns while server data is still blocked, then updates from the background job',{timeout:2000},async()=>{
  const gate=deferred();const e=engine(async path=>{if(path==='card-battle/profile/')await gate.promise;return {};});
  await e.patch({snapshot:{owner:10,at:0,joined:true,cards:[{id:123}],errors:{}}});
  const view=await e.command('view');
  assert.equal(view.snapshot.cards[0].id,123);assert.equal(view.dataLoading,true);
  gate.resolve();await e.viewJob;
  assert.equal((await e.read()).snapshot.cards[0].id,456);assert.equal((await e.read()).dataLoading,false);
});

test('overlapping full refreshes share their request wave instead of downloading the collection again',async()=>{
  let profiles=0,cards=0;
  const e=engine(async path=>{if(path==='card-battle/profile/')profiles++;await new Promise(setImmediate);return {};});
  e.battle.fetchCards=async()=>{cards++;return [];};
  await Promise.all([e.refresh(true),e.refresh(true),e.refresh(true)]);
  assert.equal(profiles,1);assert.equal(cards,1);
});

test('a slow optional section cannot hold back cards and squad; failed stale fields remain visible but cannot drive actions',{timeout:2000},async()=>{
  const slow=deferred(),published=deferred();
  const storage=memory(data=>{const s=data[M.stateKey(10)];if(s?.dataLoading&&s.snapshot?.cards?.[0]?.id===456&&s.snapshot?.squad?.squad_power===999)published.resolve();});
  const e=engine(async path=>path==='city/market/rules/'?slow.promise:path==='card-battle/squad/'?{squad_power:999}:{} ,storage);
  await e.patch({snapshot:{owner:10,at:0,joined:true,cards:[{id:123}],marketRules:{old:true},errors:{}}});
  const job=e.refresh(true);await published.promise;
  assert.equal((await e.read()).dataLoading,true);
  slow.reject(new Error('market temporarily unavailable'));
  const usable=await job,visible=await e.read();
  assert.deepEqual(visible.snapshot.marketRules,{old:true});assert.match(visible.snapshot.errors.marketRules,/unavailable/);
  assert.equal(usable.marketRules,undefined);assert.equal((await e.refresh()).marketRules,undefined);
  assert.equal(visible.dataLoading,false);
});

test('an account switch during partial loading never publishes the other account data',{timeout:2000},async()=>{
  let owner=10;const e=engine(async path=>{if(path==='card-battle/profile/')owner=20;return {foreign:true};},memory(),async()=>({id:owner}));
  await e.patch({snapshot:{owner:10,at:0,joined:true,cards:[{id:123}],errors:{}}});
  await assert.rejects(e.refresh(true),/Аккаунт изменился/);
  const s=await e.read();assert.equal(s.snapshot.cards[0].id,123);assert.equal(s.snapshot.foreign,undefined);assert.equal(s.dataLoading,false);
});

test('a mutation invalidates an earlier refresh and forces a fresh pass instead of committing pre-action data',{timeout:2000},async()=>{
  const gate=deferred(),entered=deferred();let round=0;
  const e=engine(async(path,options)=>{
    if(options.method==='POST')return {};
    if(path==='card-battle/profile/'){round++;if(round===1){entered.resolve();await gate.promise;}return {energy_current:round};}
    return {};
  });
  const job=e.refresh(true);await entered.promise;
  await e.call('city/archive/claim/',{method:'POST'});gate.resolve();
  const result=await job;assert.equal(round,2);assert.equal(result.profile.energy_current,2);assert.equal((await e.read()).snapshot.profile.energy_current,2);
});

test('rolling reads free slots independently and enforce the global concurrency cap',{timeout:2000},async()=>{
  const slow=deferred(),third=deferred();const order=[];
  const job=parallel([1,2,3],2,async item=>{if(item===1)await slow.promise;order.push(item);if(item===3)third.resolve();});
  await third.promise;assert.deepEqual(order,[2,3]);slow.resolve();await job;
  const queue=new ReadQueue(3);let active=0,max=0;
  await Promise.all(Array.from({length:20},()=>queue.run(async()=>{active++;max=Math.max(active,max);await new Promise(setImmediate);active--;})));
  assert.equal(max,3);assert.equal(active,0);
});

test('manual refresh keeps visible data while the view response is pending',async()=>{
  require('../panel.js');const gate=deferred();let calls=0;
  const panel=SailorCityPanel.create({onChange:()=>{},call:async(command,payload)=>{
    assert.equal(command,'view');calls++;if(calls===2){assert.equal(payload.refresh,true);return gate.promise;}
    assert.equal(payload.refresh,false);return {owner:10,config:{},snapshot:{owner:10,joined:true,balances:{balance:9876},errors:{}}};
  }});
  await panel.load();const job=panel.load(true),html=panel.render();
  assert.match(html,/9\D?876/);assert.doesNotMatch(html,/<h3>Подключение<\/h3>/);
  gate.resolve({owner:10,config:{},snapshot:{owner:10,joined:true,balances:{balance:10000},errors:{}}});await job;
});

test('progress from another section does not rebuild the visible inventory and its media',async()=>{
  require('../panel.js');let changed,paints=0;
  globalThis.chrome={storage:{onChanged:{addListener:fn=>{changed=fn;}}}};
  try{
    const initial={owner:10,config:{},dataLoading:true,snapshot:{owner:10,joined:true,cards:[{id:1}],errors:{},sectionsAt:{cards:1,city:1}}};
    const panel=SailorCityPanel.create({onChange:()=>{paints++;},call:async()=>structuredClone(initial)});
    await panel.load();const listeners={};
    const host={addEventListener:(event,fn)=>{listeners[event]=fn;},querySelector:()=>null,querySelectorAll:()=>[]};
    panel.bind({querySelector:()=>host});
    listeners.click({target:{hasAttribute:()=>false,closest:()=>({dataset:{ccTab:'inventory'},hasAttribute:()=>false})}});paints=0;
    changed({[M.stateKey(10)]:{newValue:{...initial,snapshot:{...initial.snapshot,sectionsAt:{cards:1,city:2}}}}},'local');
    assert.equal(paints,0);
    changed({[M.stateKey(10)]:{newValue:{...initial,snapshot:{...initial.snapshot,cards:[{id:2}],sectionsAt:{cards:2,city:2}}}}},'local');
    assert.equal(paints,1);
  }finally{delete globalThis.chrome;}
});

test('journal performs no event reads; a market view does not load cards or mark a full snapshot fresh',async()=>{
 const paths=[];const e=engine(async path=>{paths.push(path);return {};});let cards=0;e.battle.fetchCards=async()=>{cards++;return [];};
 await e.patch({snapshot:{owner:10,joined:true,at:0,errors:{}}});
 await e.command('view',{section:'journal'});assert.equal(paths.length,0);
 await e.command('view',{section:'market',refresh:true});await e.viewJobs.get('market');
 assert.deepEqual(paths.sort(),['city/market/lots/my/','city/market/rules/']);assert.equal(cards,0);
 await e.refresh();assert.equal(cards,1);
});

test('a slow market refresh does not block loading another view or clear its loading status prematurely',{timeout:2000},async()=>{
 const gate=deferred(),e=engine(async path=>path==='city/market/rules/'?gate.promise:{});
 await e.patch({snapshot:{owner:10,joined:true,at:0,errors:{}}});
 await e.command('view',{section:'market',refresh:true});const market=e.viewJobs.get('market');
 await e.command('view',{section:'city',refresh:true});await e.viewJobs.get('city');
 assert.ok((await e.read()).snapshot.sectionsAt.city);assert.equal((await e.read()).dataLoading,true);
 gate.resolve({});await market;assert.equal((await e.read()).dataLoading,false);
});

test('large records share one storage read, copy returned data, and accept external updates',async()=>{
 let gets=0,change;const data={key:{config:{enabled:false}}};
 const storage={get:async key=>{gets++;return {[key]:structuredClone(data[key])};},set:async patch=>Object.assign(data,structuredClone(patch))};
 const record=new Record(storage,'key',{addListener:fn=>{change=fn;}});
 const [a]=await Promise.all([record.read(),record.read()]);a.config.enabled=true;
 assert.equal((await record.read()).config.enabled,false);assert.equal(gets,1);
 await record.write({config:{enabled:true}});assert.equal((await record.read()).config.enabled,true);
 change({key:{newValue:{config:{enabled:false}}}},'local');assert.equal((await record.read()).config.enabled,false);
 const original=storage.set;storage.set=async()=>{throw Error('quota');};
 await assert.rejects(record.write({config:{enabled:true}}),/quota/);assert.equal((await record.read()).config.enabled,false);storage.set=original;
});
