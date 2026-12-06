const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const rewards=require('../../norma-rewards');
const profile={id:1,main_club:{dir:'main',name:'Main'},is_premium:false};
const club={level_info:{bonuses:{coins_chance_multiplier:1.5}},regression:{bonuses:{coins_boost:25}},
  perks:Array.from({length:5},(_,i)=>({id:i+1,level:i+1,bonuses:{coins_boost:5}}))};
const multiplier=rewards.multiplier(profile,club),day='2026-12-02';
const today={day,ok:true,readingEvents:20,readingSum:160,commentEvents:10,commentSum:150,giftByType:{28:47,34:100,36:5},
  giftSum:152,debitSum:-800,total:-338,credits:[{ty:27,am:8},{ty:26,am:15}]};

test('guild multiplier matches the native level × regression × each purchased perk formula',()=>{
  assert.equal(multiplier.guild,1.5*1.25*1.05**5);
  assert.ok(Math.abs(multiplier.total-2.3930279296875)<1e-12);
  assert.equal(multiplier.guildLevel,5);
  assert.equal(rewards.multiplier({...profile,is_premium:true},club).total,multiplier.guild*2);
  assert.equal(rewards.multiplier({},null).total,1);
  assert.equal(rewards.multiplier(profile,null).ok,false);
});
test('perks with no lightning boost do not alter the multiplier and no ×1.5 cap truncates it',()=>{
  const altered=structuredClone(club);altered.perks.push({level:99,bonuses:{drop_card_chance:100}});
  assert.equal(rewards.multiplier(profile,altered).total,multiplier.total);
  assert.equal(rewards.multiplier(profile,altered).guildLevel,5);
});
test('completed norm uses exact login, reading and comment credits without reapplying buffs',()=>{
  const f=rewards.forecast({today,day,multiplier,readingDone:true,balance:1000});
  assert.equal(f.total,357);assert.equal(f.earned,357);assert.equal(f.remaining,0);
  assert.equal(f.balanceAfter,1000);assert.equal(f.approximate,false);
  assert.equal(rewards.forecast({today,day,multiplier:{total:6},readingDone:true}).total,357);
});
test('initial forecast rounds estimated per-event awards and remains approximate before confirmation',()=>{
  const f=rewards.forecast({today:{day,ok:true},day,multiplier,balance:100});
  assert.equal(f.reading,160);assert.equal(f.comments,150);assert.equal(f.login,47);
  assert.equal(f.total,357);assert.equal(f.balanceAfter,457);assert.equal(f.approximate,true);
});
test('partial progress adds only the unearned remainder to the current balance',()=>{
  const f=rewards.forecast({today:{...today,readingEvents:10,readingSum:80,commentEvents:3,commentSum:45},day,multiplier,balance:1000});
  assert.equal(f.total,357);assert.equal(f.earned,172);assert.equal(f.remaining,185);assert.equal(f.balanceAfter,1185);
});
test('reading plateau keeps actual earnings even above or below the twenty-event estimate',()=>{
  for(const count of [12,31]){
    const f=rewards.forecast({today:{...today,readingEvents:count,readingSum:count*8},day,multiplier,readingDone:true});
    assert.equal(f.reading,count*8);assert.equal(f.total,count*8+150+47);
    assert.equal(f.approximate,false);
  }
});
test('old and incomplete ledgers cannot supply rates, confirmed earnings or an ending balance',()=>{
  for(const ledger of [{...today,day:'2026-12-01'},{...today,ok:false}]){
    const f=rewards.forecast({today:ledger,day,multiplier,readingDone:true,balance:100});
    assert.equal(f.verified,false);assert.equal(f.complete,false);assert.equal(f.earned,0);assert.equal(f.balanceAfter,null);
  }
});
test('a saved plateau flag without any reading credit cannot turn a forecast into an exact reward',()=>{
  const f=rewards.forecast({today:{...today,readingEvents:0,readingSum:0,credits:[]},day,multiplier,readingDone:true});
  assert.equal(f.complete,false);assert.equal(f.approximate,true);assert.equal(f.reading,160);
});
test('disabled activities have no prospective reward and verified excess comments are retained',()=>{
  const f=rewards.forecast({today:{day,ok:true,giftByType:{28:20}},day,readingEnabled:false,commentsTarget:0});
  assert.equal(f.total,20);assert.equal(f.complete,true);
  assert.equal(rewards.forecast({today,day,readingEnabled:false,commentsTarget:0}).comments,150);
});
test('fresh billing rates are used once, independently of multiplier and unrelated bonuses or purchases',()=>{
  const f=rewards.forecast({today:{...today,readingEvents:1,readingSum:8,commentEvents:1,commentSum:15},day,multiplier:{total:3}});
  assert.equal(f.total,357);assert.equal(f.earned,70);assert.equal(f.remaining,287);
});
test('multiplier cache tracks account, main guild and subscription and manual checks bypass it',async()=>{
  const source=fs.readFileSync(`${__dirname}/../../background.js`,'utf8');
  let calls=0,time=1000;
  const c=vm.createContext({ReMangaNormaRewards:rewards,Date:class extends Date{static now(){return time;}},
    ReMangaApi:{extensionToken:async()=> 'same-session'},apiGet:async()=>{calls++;return club;}});
  const a=source.indexOf('  let lightningMultCache = null;'),b=source.indexOf('  async function getProfileChaptersRead(',a);
  vm.runInContext(source.slice(a,b)+';this.mult=getLightningMultiplier;',c);
  const p=structuredClone(profile);
  await c.mult({},p);await c.mult({},p);assert.equal(calls,1);
  await c.mult({},p,undefined,true);assert.equal(calls,2);
  p.is_premium=true;assert.equal((await c.mult({},p)).sub,2);assert.equal(calls,3);
  p.main_club.dir='new';await c.mult({},p);assert.equal(calls,4);
  p.id=2;await c.mult({},p);assert.equal(calls,5);
  time+=60001;await c.mult({},p);assert.equal(calls,6);
});
