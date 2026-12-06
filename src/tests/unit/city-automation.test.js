const test=require('node:test'),assert=require('node:assert/strict');
const Automation=require('../../events/city-cards/automation/policy');
const M=require('../../events/city-cards/model');require('../../events/city-cards/collection/feature');
const collection=globalThis.SailorCityFeatures.collection;
const hour=3600000,now=Date.parse('2026-10-29T09:00:00Z');
function state(extra={}){return {config:M.config({collect:false,archiveAuto:true,archiveIntervalHours:2,archiveOnFull:false}),archiveLastCollectedAt:now-hour,snapshot:{archive:{stored:60,hourly_yield:60,storage_cap:2000}},...extra};}
test('archive schedule honors selected hours across unrelated automation wakeups',()=>{
  const s=state();assert.equal(Automation.archiveAt(s,now),now+hour);assert.equal(Automation.archiveDue(s,now),false);assert.equal(Automation.archiveDue(s,now+hour),true);
});
test('full-archive option can collect before the interval, and disabling it retains the exact interval',()=>{
  const s=state();s.config.archiveIntervalHours=24;s.config.archiveOnFull=true;s.snapshot.archive={stored:1900,hourly_yield:100,storage_cap:2000};assert.equal(Automation.archiveAt(s,now),now+hour);
  s.config.archiveOnFull=false;assert.equal(Automation.archiveAt(s,now),now+23*hour);
});
test('initial schedule derives elapsed production without restarting the timer every time',()=>{
  const s=state({archiveLastCollectedAt:0});s.snapshot.archive.stored=30;assert.equal(Automation.archiveAt(s,now),now+1.5*hour);s.snapshot.archive.stored=60;assert.equal(Automation.archiveAt(s,now+.5*hour),now+1.5*hour);
  s.snapshot.archive.stored=30;s.snapshot.sectionsAt={archive:now};assert.equal(Automation.archiveAt(s,now+.5*hour),now+1.5*hour,'an unchanged cached snapshot must not push the deadline back');
});
test('disabled archive has no scheduled action; stored rewards can still be collected with no worker production',()=>{
  const s=state();s.config.archiveAuto=false;assert.equal(Automation.archiveAt(s,now),null);s.config.archiveAuto=true;s.archiveLastCollectedAt=0;s.snapshot.archive.hourly_yield=0;assert.equal(Automation.archiveAt(s,now),now);s.snapshot.archive.stored=0;assert.equal(Automation.archiveAt(s,now),null);
});
test('archive receipt is saved only after confirmed collection; manual collect bypasses the auto interval',async()=>{
  const s=state({archiveLastCollectedAt:Date.now()}),calls=[];const ctx={config:s.config,refresh:async()=>s.snapshot,patch:async p=>{Object.assign(s,typeof p==='function'?p(s):p);return s;},action:async op=>calls.push(op)};
  await collection.archive(ctx);assert.equal(calls.length,0);ctx.manualCollection=true;await collection.archive(ctx);assert.equal(calls.length,1);assert.ok(s.archiveLastCollectedAt>=Date.now()-1000);
  const before=s.archiveLastCollectedAt;ctx.action=async()=>{throw Error('not confirmed')};await assert.rejects(collection.archive(ctx),/not confirmed/);assert.equal(s.archiveLastCollectedAt,before);
});
test('expedition return collection is independent of the daily-reward toggle',async()=>{
  const calls=[];await collection.expeditions({refresh:async()=>({expeditions:{slots:[{position:2,run:{phase:'arrived',started_at:'start'}}]}}),stopped:async()=>false,action:async op=>calls.push(op)});
  assert.equal(calls[0].kind,'exp-collect');assert.equal(calls[0].probe.position,2);
});
test('configuration clamps slider and batch sizes and preserves per-banner dust policy',()=>{
  const cfg=M.config({archiveIntervalHours:30,summonBatch:200,summonDustPolicies:{9:{enabled:true,matrix:{F:{1:true}}}}});assert.equal(cfg.archiveIntervalHours,24);assert.equal(cfg.summonBatch,10);assert.equal(cfg.summonDustPolicies[9].matrix.F[1],true);assert.equal(M.config({collect:false}).archiveAuto,false);
});
