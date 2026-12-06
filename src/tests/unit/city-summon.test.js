const test=require('node:test'),assert=require('node:assert/strict');
const P=require('../../events/city-cards/summon/policy');
const M=require('../../events/city-cards/model');
require('../../events/city-cards/assignments/policy');require('../../events/city-cards/summon/service');
const S=globalThis.SailorCityFeatures.summon;
const deck={id:6,name:'Banner',is_active:true,cover:{high:'awakened_decks/x.webp'},guarantor:{potential_weights:{1:6000,2:2500,3:1200,4:250,5:50}}};
function setup({coins=1223,have=0,config={},afterOpen=()=>{}}={}){
  let serial=100;const state={config:M.config(config),snapshot:{owner:1},summonCount:0},items=Array.from({length:have},()=>({id:serial++,awakened_deck:deck,is_opened:false,deck_type:'free'})),cards=new Map(),calls=[],logs=[];
  const shop={id:606,awakened_deck:deck,cost_event_points:50,is_sold_out:false};
  let balance=coins,dust=0,stop=false;
  const ctx={owner:1,config:state.config,stopped:async()=>stop,log:async m=>logs.push(m),assertOwner:async()=>{},patch:async patch=>{Object.assign(state,structuredClone(typeof patch==='function'?patch(state):patch));return structuredClone(state);},get:async(path,q={})=>{
    if(path==='city/summon/')return {results:[{groups:[{banner_kind:'deck',banners:[deck]}]}]};
    if(path==='/api/v2/shop/decks/awakened/')return {next:null,results:[structuredClone(shop)]};
    if(path==='/api/v2/inventory/decks/awakened/')return {next:null,count:items.length,results:structuredClone(items)};
    if(path==='/api/v2/shop/decks/awakened/6/')return {...deck,cards:[],current_guarantor:{pulls_total:cards.size}};
    if(path==='eventpoint-balance/')return {balance};
    if(path==='card-battle/profile/')return {reroll_dust:dust};
    if(path==='card-battle/squad/')return {slot_ids:[]};
    if(path==='city/archive/')return {slots:[]};
    if(path==='city/laboratory/')return {workers:[]};
    if(path==='city/expeditions/')return {slots:[]};
    const m=path.match(/^\/api\/v2\/inventory\/cards\/(\d+)\/$/);if(m&&cards.has(Number(m[1])))return structuredClone(cards.get(Number(m[1])));
    throw Error('Unexpected read '+path);
  },action:async op=>{
    calls.push(structuredClone(op));
    if(op.kind==='summon-buy'){assert.ok(op.body.count<=10);assert.equal(op.body.currency,'event_points');balance-=op.body.count*shop.cost_event_points;for(let i=0;i<op.body.count;i++)items.push({id:serial++,awakened_deck:deck,is_opened:false});return {};}
    if(op.kind==='summon-open'){
      assert.ok(op.body.count<=10);assert.ok(items.length>=op.body.count);items.splice(0,op.body.count);
      const out=Array.from({length:op.body.count},(_,i)=>({id:serial++,card_id:500+i,rank:i===0?'rank_s':'rank_f',potential:i===0?5:1,skill_star:1,final_power:100,is_awakened:true,is_broken:false,is_locked:false,assignment:'free',dust_value:5}));out.forEach(c=>cards.set(c.id,c));afterOpen({calls,state,shop,cards,stop:()=>{stop=true;},spend:n=>{balance-=n;}});return out;
    }
    if(op.kind==='summon-dust'){const ids=op.body.inventory_card_ids;ids.forEach(id=>{assert.ok(cards.has(id));cards.delete(id);});dust+=ids.length*5;return {dusted_ids:ids,dusted_count:ids.length,dust_gained:ids.length*5};}
    throw Error('Unexpected action '+op.kind);
  }};
  return {ctx,state,items,cards,calls,logs,shop,balance:()=>balance};
}
test('catalog unites event, shop and owned-only banners with separate stock and prices',()=>{
  const out=P.catalog([{groups:[{banner_kind:'deck',banners:[deck,{id:8,name:'Event only',is_active:true}]}]}],[{id:606,awakened_deck:deck,cost_event_points:50}],[{id:1,awakened_deck:{id:2,name:'Owned only'},deck_type:'free'}],{balance:200});
  assert.equal(out.banners.length,3);assert.equal(out.banners.find(b=>b.id===6).price,50);assert.equal(out.banners.find(b=>b.id===2).owned,1);assert.equal(out.banners.find(b=>b.id===2).gifted,1);assert.equal(out.banners.find(b=>b.id===2).buyable,false);
});
test('all-silver plan counts owned decks first and manual/automatic reserves remain independent',()=>{
  const b={active:true,owned:3,buyable:true,price:50};
  assert.deepEqual(P.plan(b,'all',1223),{count:27,owned:3,buy:24,cost:1200,available:27});
  assert.equal(P.plan(b,'all',1223,100).count,25);
  assert.throws(()=>P.plan(b,28,1223),/Доступно/);assert.throws(()=>P.plan(b,1.5,1223),/Нет доступных/);
});
test('weighted potential chances add to 100 and dust policies are isolated by deck and exact rank/potential pair',()=>{
  assert.deepEqual(P.rates(deck.guarantor.potential_weights).map(x=>x.percent),[60,25,12,2.5,.5]);
  const policies=P.policies({6:{enabled:true,matrix:{F:{1:true,2:'true'}}},7:{enabled:false,matrix:{S:{5:true}}}});
  assert.equal(P.matches({rank:'rank_f',potential:1},policies[6]),true);assert.equal(P.matches({rank:'rank_f',potential:2},policies[6]),false);assert.equal(P.matches({rank:'rank_s',potential:5},policies[6]),false);assert.equal(policies[7].enabled,false);
});
test('twenty-one summons are purchased and opened as 10 + 10 + 1, with a complete receipt',async()=>{
  const f=setup();const receipt=await S.open(f.ctx,{id:6,count:21,maxPrice:50});
  assert.deepEqual(f.calls.filter(x=>x.kind==='summon-open').map(x=>x.body.count),[10,10,1]);assert.equal(receipt.cards.length,21);assert.equal(receipt.cost,1050);assert.equal(f.balance(),173);assert.equal(receipt.phase,'complete');assert.equal(f.state.summonReceipt.done,21);
});
test('open all stops at the frozen affordable count, never spends other currencies or auto reserve',async()=>{
  const f=setup();const r=await S.open(f.ctx,{id:6,count:'all',maxPrice:50});
  assert.equal(r.done,24);assert.equal(r.cost,1200);assert.equal(f.balance(),23);assert.equal(f.state.config.silverReserve,100);assert.ok(f.calls.every(c=>!c.body.currency||c.body.currency==='event_points'));
});
test('owned decks open without a purchase, even when the banner is no longer sold',async()=>{
  const f=setup({coins:0,have:3});f.shop.is_sold_out=true;const r=await S.open(f.ctx,{id:6,count:'all'});
  assert.equal(r.done,3);assert.equal(r.cost,0);assert.equal(f.calls.filter(x=>x.kind==='summon-buy').length,0);
});
test('automatic daily quota and reserve apply while manual opening does not change automatic quota',async()=>{
  const f=setup({config:{summonBatch:10,maxSummonsPerDay:2,silverReserve:100}});
  const r=await S.run(f.ctx);assert.equal(r.done,2);assert.equal(f.state.summonCount,2);assert.equal(await S.run(f.ctx),null);
  await S.open(f.ctx,{id:6,count:1,maxPrice:50});assert.equal(f.state.summonCount,2);
});
test('price change stops a multi-batch job while preserving already received cards',async()=>{
  const f=setup({afterOpen:({shop})=>{shop.cost_event_points=100;}});
  await assert.rejects(S.open(f.ctx,{id:6,count:20,maxPrice:50}),/по выбранной цене/);
  assert.equal(f.state.summonReceipt.done,10);assert.equal(f.state.summonReceipt.cards.length,10);assert.equal(f.state.summonReceipt.cost,500);assert.equal(f.state.summonReceipt.phase,'error');
});
test('stop after a confirmed batch preserves results and sends no further purchase',async()=>{
  const f=setup({afterOpen:({stop})=>stop()});const r=await S.open(f.ctx,{id:6,count:20,maxPrice:50});
  assert.equal(r.done,10);assert.equal(r.phase,'stopped');assert.equal(f.calls.length,2);
});
test('automatic dust only affects matching new drops, never pre-existing cards or another deck policy',async()=>{
  const f=setup({config:{summonDustPolicies:{6:{enabled:true,matrix:{F:{1:true}}},7:{enabled:true,matrix:{S:{5:true}}}}}});
  f.cards.set(7,{id:7,rank:'rank_f',potential:1,assignment:'free'});
  const r=await S.open(f.ctx,{id:6,count:3,maxPrice:50});
  assert.equal(r.dustedIds.length,2);assert.equal(r.dustGained,10);assert.ok(f.cards.has(7));assert.ok(f.cards.has(r.cards[0].id));assert.equal(r.cards[0].potential,5);
});
test('deck pages never silently truncate inventory and reject duplicate pages',async()=>{
  const q=[];const rows=await S.pages({get:async(_p,params)=>{q.push(params.page);return params.page===1?{results:[{id:1}],next:'next'}:{results:[{id:2}],next:null};}},'inventory');assert.deepEqual(rows.map(x=>x.id),[1,2]);assert.deepEqual(q,[1,2]);
  await assert.rejects(S.pages({get:async()=>({results:[{id:1}],next:'next'})},'inventory'),/изменился/);
});
test('post-save catalog failure does not turn a successful opening into an opening failure',async()=>{
  const f=setup({afterOpen:()=>{f.ctx.assertOwner=async()=>{throw Error('temporary read failure')};}});
  const r=await S.open(f.ctx,{id:6,count:1,maxPrice:50});assert.equal(r.phase,'complete');assert.equal(r.done,1);assert.match(f.logs.at(-1),/данные призыва пока не обновлены/);
});

test('dust preflight failure preserves a completed opening and stops further purchases in a larger plan',async()=>{
  for(const count of [10,20]){
    const f=setup({config:{summonDustPolicies:{6:{enabled:true,matrix:{F:{1:true}}}}}}),get=f.ctx.get;
    f.ctx.get=async(path,q)=>{if(path.startsWith('/api/v2/inventory/cards/')){const error=Error('HTTP 404');error.status=404;throw error;}return get(path,q);};
    const result=await S.open(f.ctx,{id:6,count,maxPrice:50});
    assert.equal(result.done,10);assert.equal(result.cards.length,10);assert.equal(result.cost,500);
    assert.equal(result.phase,count===10?'complete':'stopped');assert.equal(result.dustPhase,'error');assert.match(result.dustError,/404/);assert.equal(result.error,undefined);
    assert.equal(f.calls.filter(c=>c.kind==='summon-buy').length,1);assert.equal(f.calls.filter(c=>c.kind==='summon-open').length,1);
  }
});

test('card receipts retain the name returned by the native inventory endpoint',()=>{
  assert.equal(P.card({id:1,card_id:99,name:'Вестия Зета'}).name,'Вестия Зета');
  assert.equal(P.card({id:1,card_id:99,name:'<p><br></p>'}).name,'Карта #99');
});
