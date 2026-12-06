const test=require('node:test');
const assert=require('node:assert/strict');
require('../model.js');require('../../../murim-background.js');
const {CityBattleEngine}=require('./feature.js');
const store={get:async()=>({}),set:async()=>{}};
test('large card inventory is complete across every page',async()=>{
  let calls=0;const rows=Array.from({length:848},(_,i)=>({id:i+1}));
  const engine=new CityBattleEngine({storage:store,request:async(_p,o)=>{calls++;return {count:848,results:rows.slice((o.query.page-1)*100,o.query.page*100),next:o.query.page<9?'next':null};}});
  const cards=await engine.fetchCards();assert.equal(cards.length,848);assert.equal(new Set(cards.map(c=>c.id)).size,848);assert.equal(calls,9);
});
test('a moving page is re-read once and persistent overlap never becomes a partial successful inventory',async()=>{
  let mutations=0,calls=0;const rows=Array.from({length:100},(_,i)=>({id:i+1}));
  const engine=new CityBattleEngine({storage:store,request:async(_p,o)=>{if(o.method!=='GET')mutations++;calls++;return {count:200,results:rows,next:o.query.page===1?'next':null};}});
  await assert.rejects(engine.fetchCards(),/изменился/);assert.equal(calls,4);assert.equal(mutations,0);
});

test('known inventory pages load three at a time while retaining deterministic page order',async()=>{
  let active=0,max=0;
  const rows=Array.from({length:848},(_,i)=>({id:i+1}));
  const engine=new CityBattleEngine({storage:store,request:async(_p,o)=>{
    active++;max=Math.max(max,active);await new Promise(setImmediate);active--;
    return {count:848,results:rows.slice((o.query.page-1)*100,o.query.page*100),next:o.query.page<9?'next':null};
  }});
  assert.deepEqual((await engine.fetchCards()).map(c=>c.id),rows.map(c=>c.id));assert.equal(max,3);
});
