const test=require('node:test'),assert=require('node:assert/strict');
const M=require('../../events/city-cards/model');
const Calendar=require('../../events/city-cards/calendar/feature');
require('../../events/city-cards/automation/policy');require('../../events/city-cards/assignments/policy');require('../../murim-background');require('../../events/city-cards/battles/feature');require('../../events/city-cards/collection/feature');
const {CityEngine}=require('../../events/city-cards/worker');
const before=Date.parse('2026-10-29T22:30:00Z'),boundary=Date.parse('2026-10-29T23:00:00Z');
test('calendar waits for 02:00 Moscow and sleeps until the next day once confirmed',()=>{
  const s={config:M.config({collect:false,calendarAuto:true})};
  assert.equal(Calendar.nextCheck(s,before),boundary);assert.equal(Calendar.nextCheck(s,boundary),boundary);
  s.calendarDoneDay='2026-10-30';assert.equal(Calendar.nextCheck(s,boundary),boundary+86400000);assert.equal(Calendar.nextCheck(s,before),boundary+86400000,'manual receipt before 02:00 must not be collected twice');
  s.config.calendarAuto=false;assert.equal(Calendar.nextCheck(s,boundary),null);
});
test('calendar retains legacy opt-outs and can be enabled separately from general collection',()=>{
  assert.equal(M.config({collect:false}).calendarAuto,false);assert.equal(M.config({collect:true}).calendarAuto,true);assert.equal(M.config({collect:false,calendarAuto:true}).calendarAuto,true);
});
test('completed automatic calendar checks do not reread or collect again on unrelated wakeups',async()=>{
  const s={config:M.config({calendarAuto:true}),calendarDoneDay:M.day(Date.now())};
  const result=await Calendar.run({patch:async fn=>fn(s),stopped:async()=>false,battle:{claimGiftCalendar:async()=>{throw Error('duplicate check');}}});
  assert.equal(result.skipped,true);
});
test('unconfirmed calendar checks retry after three minutes, without marking the day complete',async()=>{
  const data={config:M.config({collect:false,calendarAuto:true})},logs=[];
  const ctx={patch:async p=>{Object.assign(data,typeof p==='function'?p(data):p);return data;},stopped:async()=>false,log:async message=>logs.push(message),battle:{mutate:async()=>{},claimGiftCalendar:async()=>({claimed:0,confirmed:false})}};
  await Calendar.run(ctx,true);assert.equal(data.calendarDoneDay,undefined);assert.ok(data.calendarAttemptAt>0);assert.match(logs[0],/не подтверждено/);
  const now=boundary+1;data.calendarAttemptDay='2026-10-30';data.calendarAttemptAt=now;assert.equal(Calendar.nextCheck(data,now+1000),now+180000);
  ctx.battle.claimGiftCalendar=async()=>({claimed:2,confirmed:true,day:'2026-10-30'});await Calendar.run(ctx,true);assert.equal(data.calendarDoneDay,'2026-10-30');assert.ok(logs.some(message=>message.includes('получено наград — 2')));
});
test('calendar alone claims through the worker without loading the City inventory or starting other mechanics',async()=>{
  const storageData={},requests=[];globalThis.chrome={alarms:{clear:async()=>{},create:()=>{}}};
  try{
    const e=new CityEngine(1,{storage:{get:async key=>({[key]:storageData[key]}),set:async patch=>Object.assign(storageData,structuredClone(patch))},who:async()=>({id:1}),request:async(path)=>{requests.push(path);throw Error('Unexpected City read');}});
    let claims=0;e.battle.recoverInterruptedWorker=async()=>{};e.battle.recoverPending=async()=>{};e.battle.mutate=async()=>{};e.battle.claimGiftCalendar=async()=>{claims++;return {claimed:1,confirmed:true,day:M.day(Date.now())};};
    await e.patch({config:M.config({enabled:false,collect:false,calendarAuto:false})});await e.run('calendar');
    const s=await e.read();assert.equal(s.status,'idle',s.lastError);assert.equal(claims,1);assert.equal(s.calendarDoneDay,M.day(Date.now()));assert.equal(requests.length,0);assert.ok(s.journal.some(row=>row.message.includes('Календарь наград: получено')));
  }finally{delete globalThis.chrome;}
});
