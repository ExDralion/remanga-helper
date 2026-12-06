const test = require('node:test');
const assert = require('node:assert/strict');
const policy = require('../../deck-sniper-policy');

const baseItem = { id: 244, shopItemId: 6428, name: 'Future', cost: 1500, amount: 5000,
  canBeSold: true, soldOut: false, notStarted: false, expired: false,
  eventPoints: 0, tickets: 0, rub: 0, membersOnly: false };
const target = { deckId: 244, shopItemId: 6428, name: 'Future', quantity: 20,
  maxUnitCost: 1500, startAt: Date.parse('2026-09-28T16:00:00Z'), status: 'armed' };

test('naive shop timestamp is interpreted as Moscow time', () => {
  assert.equal(policy.serverTime('2026-09-28T19:00:00'), Date.parse('2026-09-28T16:00:00Z'));
  assert.equal(policy.serverTime('2026-09-28T19:00:00+03:00'), Date.parse('2026-09-28T16:00:00Z'));
  assert.equal(policy.serverTime('bad'), 0);
});

test('nearest enabled target defines one-shot wake time', () => {
  const now = target.startAt - 100000;
  const profiles = { 1: { enabled: true, targets: {
    a: target, b: { ...target, shopItemId: 2, startAt: target.startAt + 5000 },
    c: { ...target, shopItemId: 3, startAt: now - 1000, retryAt: now + 9000 },
    d: { ...target, shopItemId: 4, status: 'completed' }
  } } };
  assert.equal(policy.nextWake(profiles, now), now + 9000);
  assert.equal(policy.nextWake({ 1: { ...profiles[1], enabled: false } }, now), 0);
});

test('purchase requires exact item, due time, stock and protected price', () => {
  const now = target.startAt + 1000;
  assert.deepEqual(policy.check(baseItem, target, now), { ok: true, quantity: 20, unitCost: 1500, total: 30000 });
  assert.equal(policy.check({ ...baseItem, shopItemId: 9 }, target, now).final, true);
  assert.equal(policy.check(baseItem, target, target.startAt - 1).retryAt, target.startAt);
  assert.equal(policy.check({ ...baseItem, notStarted: true }, target, now).final, false);
  assert.equal(policy.check({ ...baseItem, amount: 19 }, target, now).final, true);
  assert.equal(policy.check({ ...baseItem, endAt: now }, target, now).final, true);
  assert.match(policy.check({ ...baseItem, cost: 1501 }, target, now).reason, /Цена изменилась/);
});

test('unsupported currencies and missing premium stop automatic purchase', () => {
  const now = target.startAt + 1;
  for (const change of [{ rub: 1 }, { tickets: 1 }, { eventPoints: 1 }, { paidLightnings: 1 }]) {
    assert.equal(policy.check({ ...baseItem, ...change }, target, now).ok, false);
  }
  assert.equal(policy.check({ ...baseItem, membersOnly: true }, target, now, false).ok, false);
  assert.equal(policy.check({ ...baseItem, membersOnly: true }, target, now, true).ok, true);
});

test('withdrawn future releases are rejected before waiting for their start; unknown data cannot enter the catalogue',()=>{
  const now=target.startAt-10000,item={...baseItem,startAt:target.startAt,notStarted:true};
  assert.equal(policy.upcoming(item,now),true);
  for(const flags of [{canBeSold:false},{canBeSold:undefined},{cancelled:true},{soldOut:true},{expired:true},{amount:0},{cost:null},{cost:NaN},{tickets:1}]){
    assert.equal(policy.upcoming({...item,...flags},now),false);
    assert.equal(policy.check({...item,...flags},target,now).final,true);
  }
});

test('view never resurrects cancelled targets from history or completed purchases in the plan',()=>{
  const now=target.startAt-1000,item={...baseItem,startAt:target.startAt};
  const profile={catalog:[item,{...item,id:99,shopItemId:99,canBeSold:false}],targets:{6428:{...target,status:'completed',purchased:20},3:{...target,shopItemId:3,status:'failed'},4:{...target,shopItemId:4,status:'disabled'},5:{...target,shopItemId:5,status:'uncertain'}}};
  const view=policy.view(profile,now);assert.equal(view.catalog.length,0);assert.equal(view.purchased.length,1);assert.equal(view.attention.length,1);assert.equal(view.attention[0].shopItemId,5);
});

test('a limited release stays discoverable across its start without being armed',()=>{
  const item={...baseItem,startAt:target.startAt,notStarted:false};
  assert.equal(policy.catalogItem(item,target.startAt-1),true);
  assert.equal(policy.catalogItem(item,target.startAt+1),true);
  const view=policy.view({catalog:[item],targets:{}},target.startAt+1);
  assert.equal(view.catalog.length,1);
  assert.equal(view.purchased.length,0);
  assert.equal(policy.catalogItem({...item,amount:null,startAt:0},target.startAt+1),false,'unlimited permanent packs are not sniper releases');
});

test('expired stock and unsupported currencies stay excluded from current limited releases',()=>{
  const now=target.startAt+1;
  for(const flags of [{soldOut:true},{amount:0},{amount:NaN},{canBeSold:false},{cancelled:true},{endAt:now},{tickets:1}]){
    assert.equal(policy.catalogItem({...baseItem,startAt:target.startAt,...flags},now),false);
  }
});

test('an active time or per-account limited release does not require a global stock count',()=>{
  const now=target.startAt+1;
  for(const flags of [{endAt:now+60000},{amountPerUser:2},{purchaseLimit:1}]){
    assert.equal(policy.catalogItem({...baseItem,amount:null,startAt:0,...flags},now),true);
  }
});
