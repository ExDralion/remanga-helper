const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../background.js`,'utf8');
function fixture({fail=false,stop=false,busy=false,login=true}={}){
 const state={settings:{},stats:{chaptersRead:0},lightning:{day:'2026-11-29',userId:7,nativeCheckpointMs:3200,chapterIdsToday:[],readingPlateau:false},running:busy?{type:'other'}:null};
 const calls=[],accepted=[];let snapshotCount=0;
 const c=vm.createContext({structuredClone,crypto:{randomUUID:()=> 'probe'},runnerReady:Promise.resolve(),activeLightningRunId:'',
  getState:async()=>state,updateState:async fn=>{fn(state);return state;},ensureLightningDay:s=>s.lightning,
  lightningTodayKey:()=> '2026-11-29',normalizeSettings:s=>s,effectiveReadingTarget:()=>250,lightningChaptersToday:async()=>0,
  lightningProbeSnapshot:async()=>({userId:7,ledger:{day:'2026-11-29',ok:true,giftByType:{28:login?47:0},readingEvents:20},sequence:++snapshotCount}),
  collectLightningChapters:async count=>Array.from({length:count},(_,i)=>({id:i+1})),
  submitChapterViewLight:async(ch,s)=>{calls.push({id:ch.id,pace:s.lightning.nativeCheckpointMs});if(fail)throw Error('unknown view result');if(stop)state.stopRequested=true;},
  sequentialReading:{accepted:async id=>accepted.push(id)},pushLog(){}});
 const a=source.indexOf('  async function runLightningPaceProbe('),b=source.indexOf('  async function assertPostNormProbeSafe(',a);
 vm.runInContext(source.slice(a,b)+';globalThis.run=runLightningPaceProbe;',c);
 return {c,state,calls,accepted};
}
test('pace experiment bypasses only fallback, saves accepted reads, and never declares reward completion',async()=>{
 const x=fixture(),r=await x.c.run(2);assert.equal(r.submitted,2);assert.deepEqual(x.calls,[{id:1,pace:1600},{id:2,pace:1600}]);
 assert.equal(x.state.lightning.nativeCheckpointMs,3200);assert.equal(x.state.lightning.readingPlateau,false);assert.equal(x.state.lightning.nativeFastPaceConfirmed,undefined);
 assert.equal(x.state.lightning.chapterIdsToday.length,2);assert.equal(x.state.stats.chaptersRead,2);assert.equal(x.state.running,null);assert.equal(x.c.activeLightningRunId,'');
});
test('probe is bounded to ten chapters and obeys Stop after the accepted in-flight read',async()=>{
 assert.equal((await fixture().c.run(999)).submitted,10);
 const x=fixture({stop:true});assert.equal((await x.c.run(5)).submitted,1);assert.equal(x.state.running,null);
});
test('uncertain reading result is never replayed or counted, and releases the runner',async()=>{
 const x=fixture({fail:true});await assert.rejects(x.c.run(5),/unknown view result/);assert.equal(x.calls.length,1);assert.equal(x.accepted.length,0);assert.equal(x.state.stats.chaptersRead,0);assert.equal(x.state.running,null);
});
test('a busy runner or missing login reward prevents the live experiment',async()=>{
 for(const options of [{busy:true},{login:false}]){const x=fixture(options);await assert.rejects(x.c.run(5));assert.equal(x.calls.length,0);}
});

test('fast norm mode requires actual reading rewards on the same account and day',async()=>{
 const x=fixture();x.state.lightning.lastPaceProbe={accountId:7,day:'2026-11-29',checkpointIntervalMs:0,completionDelayMs:0,submitted:10,
   before:{chaptersReadTotal:100,ledger:{readingEvents:20,readingSum:60}},after:{chaptersReadTotal:110}};
 let owner=7,events=21;
 x.c.lightningProbeSnapshot=async()=>({userId:owner,ledger:{day:'2026-11-29',ok:true,readingEvents:events,readingSum:events*3}});
 vm.runInContext('globalThis.confirm=confirmLightningFastPace;',x.c);
 await assert.rejects(x.c.confirm(),/Начисления/);assert.equal(x.state.lightning.nativeZeroWaitEvidence,undefined);
 owner=8;events=22;await assert.rejects(x.c.confirm(),/аккаунта/);assert.equal(x.state.lightning.nativeZeroWaitEvidence,undefined);
 owner=7;await x.c.confirm();assert.equal(x.state.lightning.nativeZeroWaitEvidence.accountId,7);assert.equal(x.state.lightning.nativeZeroWaitEvidence.readingEventsGained,2);
 assert.equal(x.state.lightning.readingPlateau,false);
});
