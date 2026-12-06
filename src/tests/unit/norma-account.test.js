const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../background.js`,'utf8');
test('changing accounts resets every daily norm flag and restores only that account on return',async()=>{
 let owner=2,total=300,day='2026-11-29';
 const state={lightning:{day,userId:1,chaptersBaseline:100,chapterIdsToday:['11'],commentsDone:10,readingPlateau:true,nativeCheckpointMs:3200,readingCreditPending:{accountId:1}}};
 const c=vm.createContext({structuredClone,lightningTodayKey:()=>day,getProfileChaptersRead:async()=>({userId:owner,total}),updateState:async fn=>{fn(state);return state;}});
 const a=source.indexOf('  function ensureLightningDay('),b=source.indexOf('  function effectiveReadingTarget(',a);
 const x=source.indexOf('  async function lightningChaptersToday('),y=source.indexOf('  async function submitComment(',x);
 vm.runInContext(source.slice(a,b)+source.slice(x,y)+';globalThis.count=lightningChaptersToday;',c);
 assert.equal(await c.count(structuredClone(state)),0);
 assert.equal(state.lightning.userId,2);assert.equal(state.lightning.commentsDone,0);assert.equal(state.lightning.readingPlateau,false);
 assert.equal(state.lightning.nativeCheckpointMs,undefined);assert.equal(state.lightning.readingCreditPending,undefined);assert.equal(state.lightningAccounts['1'].commentsDone,10);
 total=303;assert.equal(await c.count(structuredClone(state)),3);
 owner=1;total=115;assert.equal(await c.count(structuredClone(state)),15);assert.equal(state.lightning.commentsDone,10);assert.equal(state.lightning.nativeCheckpointMs,3200);
 day='2026-11-30';owner=2;assert.equal(await c.count(structuredClone(state)),0);assert.equal(state.lightning.day,day);assert.equal(state.lightning.commentsDone,0);
});
