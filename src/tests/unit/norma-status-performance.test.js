const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(`${__dirname}/../../background.js`, 'utf8');

function cacheFixture() {
  let clock = 1000, session = 'A', day = '2026-11-27', calls = 0;
  const state = {siteOrigin:'https://remanga.org',settings:{commentsCount:10},lightning:{userId:1,chapterIdsToday:[]}};
  const ctx = vm.createContext({structuredClone,Date:class extends Date{static now(){return clock;}},JSON,
    getState:async()=>structuredClone(state),lightningTodayKey:()=>day,
    ReMangaApi:{extensionToken:async()=>session},
    buildLightningStatus:async()=>{calls++;return {day,today:{ok:true},balance:123};}});
  const a=source.indexOf('  let lightningStatusInFlight = null;'),b=source.indexOf('  async function buildLightningStatus(',a);
  vm.runInContext(source.slice(a,b)+';globalThis.status=lightningStatus;',ctx);
  return {ctx,state,calls:()=>calls,advance:ms=>{clock+=ms;},account:value=>{session=value;},day:value=>{day=value;}};
}

test('norm status coalesces simultaneous checks and reuses a verified ten-second snapshot',async()=>{
  const f=cacheFixture();
  const [one,two]=await Promise.all([f.ctx.status(),f.ctx.status()]);
  assert.equal(f.calls(),1);one.balance=999;assert.equal(two.balance,123);
  assert.equal((await f.ctx.status()).balance,123);assert.equal(f.calls(),1);
  f.advance(10001);await f.ctx.status();assert.equal(f.calls(),2);
});

test('manual refresh, new account/day and changed accepted receipts cannot use an old status',async()=>{
  const f=cacheFixture();await f.ctx.status();
  await f.ctx.status({force:true});assert.equal(f.calls(),2);
  f.account('B');await f.ctx.status();assert.equal(f.calls(),3);
  f.day('2026-11-28');await f.ctx.status();assert.equal(f.calls(),4);
  f.state.lightning.chapterIdsToday=['1'];await f.ctx.status();assert.equal(f.calls(),5);
  f.state.lightning.chapterIdsToday=['2'];await f.ctx.status();assert.equal(f.calls(),6);
});

test('failed billing and failed requests are never cached as a verified norm',async()=>{
  const f=cacheFixture();let calls=0;
  f.ctx.buildLightningStatus=async()=>{calls++;return {day:'2026-11-27',today:{ok:false}};};
  await f.ctx.status();await f.ctx.status();assert.equal(calls,2);
  f.ctx.buildLightningStatus=async()=>{throw Error('offline');};
  await assert.rejects(f.ctx.status(),/offline/);
  f.ctx.buildLightningStatus=async()=>({day:'2026-11-27',today:{ok:true}});
  assert.equal((await f.ctx.status()).today.ok,true);
});

test('account switch during a slow response rejects its result',async()=>{
  const f=cacheFixture();let release;
  f.ctx.buildLightningStatus=()=>new Promise(resolve=>{release=resolve;});
  const pending=f.ctx.status();
  while(!release)await Promise.resolve();
  f.account('B');release({day:'2026-11-27',today:{ok:true}});
  await assert.rejects(pending,/изменился/);
});

test('status starts profile, balance, ledger and multiplier together with one profile request',async()=>{
  let profileCalls=0,saves=0;const starts=[],releases={};
  const state={settings:{commentsCount:10},lightning:{userId:1,commentsDone:10},running:null};
  const delayed=name=>new Promise(resolve=>{starts.push(name);releases[name]=resolve;});
  const ctx=vm.createContext({structuredClone,Date,JSON,ReMangaNormaRewards:require('../../norma-rewards'),
    getState:async()=>{assert.fail('Builder should use its supplied state');},normalizeSettings:s=>s,
    getCurrentUserProfile:async()=>{profileCalls++;return {id:1};},
    lightningChaptersToday:async(s,options)=>{assert.equal(options.persist,false);assert.equal(options.profile.id,1);return delayed('chapters');},
    fetchLightningBalance:()=>delayed('balance'),fetchLightningToday:()=>delayed('ledger'),
    getLightningMultiplier:async(s,user)=>{assert.equal(user.id,1);return delayed('multiplier');},
    ensureLightningDay:s=>s.lightning,accrueLightningEarned(){},reconcileLightningLedger(){},syncNormaCompletionProof:async()=>{},
    normaFlags:()=>({commentsOk:true,chaptersOk:true}),saveState:async()=>{saves++;},lightningEstimate:()=>100,lightningTodayKey:()=> '2026-11-27'});
  const a=source.indexOf('  async function buildLightningStatus('),b=source.indexOf('  async function beginLightningRun(',a);
  vm.runInContext(source.slice(a,b)+';globalThis.build=buildLightningStatus;',ctx);
  const result=ctx.build(state);
  while(starts.length<4)await Promise.resolve();
  assert.equal(profileCalls,1);
  assert.deepEqual(new Set(starts),new Set(['chapters','balance','ledger','multiplier']));
  releases.chapters(10);releases.balance(123);releases.ledger({ok:true,commentEvents:10});releases.multiplier({total:1});
  assert.equal((await result).balance,123);assert.equal(saves,1);
});

test('status-only chapter reconciliation avoids a second storage write and clears old-account receipts',async()=>{
  const state={lightning:{userId:9,chaptersBaseline:10,chapterIdsToday:['old']}};
  const ctx=vm.createContext({Number,Set,structuredClone,
    getProfileChaptersRead:async()=>({userId:1,total:100}),ensureLightningDay:s=>s.lightning||(s.lightning={day:'2026-11-27',chaptersBaseline:null,chapterIdsToday:[]}),
    updateState:async()=>assert.fail('Status must merge once with its final snapshot')});
  const a=source.indexOf('  async function lightningChaptersToday('),b=source.indexOf('  async function submitComment(',a);
  vm.runInContext(source.slice(a,b)+';globalThis.count=lightningChaptersToday;',ctx);
  assert.equal(await ctx.count(state,{persist:false}),0);
  assert.equal(state.lightning.userId,1);assert.equal(state.lightning.chapterIdsToday.length,0);
});

test('a fast cached status arriving during a navigation click renders after the gesture instead of waiting for another poll',()=>{
  const content=fs.readFileSync(`${__dirname}/../../content.js`,'utf8');
  let now=1000,callback,rendered=0,delay;
  const ctx=vm.createContext({Date:class extends Date{static now(){return now;}},Math,
    lightningStatusRenderTimer:null,interfaceRenderPending:false,contextLost:false,localTab:'chapters',pointerHoldUntil:1400,
    isInteracting:()=>now<1400,render:()=>{rendered++;},
    setTimeout:(fn,ms)=>{callback=fn;delay=ms;return 1;},clearTimeout:()=>{}});
  const a=content.indexOf('  function renderLightningStatusWhenIdle('),b=content.indexOf('  async function refreshLightningStatus(',a);
  vm.runInContext(content.slice(a,b)+';globalThis.flush=renderLightningStatusWhenIdle;',ctx);
  ctx.flush();assert.equal(rendered,0);assert.equal(ctx.interfaceRenderPending,true);
  assert.equal(delay,420);now+=delay;callback();assert.equal(rendered,1);
  ctx.localTab='settings';ctx.flush();assert.equal(rendered,1,'late norm response never changes the selected tab');
});
