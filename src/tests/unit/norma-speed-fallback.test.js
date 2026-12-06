const test=require('node:test'),assert=require('node:assert/strict'),fs=require('fs'),vm=require('vm');
const source=fs.readFileSync(__dirname+'/../../background.js','utf8');
async function run({rewardFast=false,target=30,interleave=false,accepted=[]}={}){
  let reads=0,id=100;const pace=[],logs=[],readIds=[];
  const state={settings:{},lightning:{userId:1,day:'2026-10-30',chapterIdsToday:[...accepted]},stats:{chaptersRead:0},running:{type:'lightning'},stopRequested:false};
  const context=vm.createContext({READING_BATCH:10,READING_MIN_BEFORE_STOP:10,READING_CONFIRM_MS:30000,
    normalizeSettings:s=>s,effectiveReadingTarget:()=>target,ensureLightningDay:s=>s.lightning,
    getState:async()=>state,updateState:async fn=>{fn(state);return state;},pushLog:(_s,type,message)=>logs.push({type,message}),
    lightningChaptersToday:async()=>reads,fetchLightningToday:async()=>({ok:true,readingEvents:rewardFast&&reads>=5?2:1,readingSum:rewardFast&&reads>=5?16:8}),hasTodayReadingReward:e=>e.ok&&e.readingEvents>0,
    fetchLightningBalance:async()=>100+(interleave?reads*15:0),lightningSleepInterruptible:async()=>true,sleep:async()=>{},
    collectLightningChapters:async count=>Array.from({length:count},()=>({id:++id,title:'Fixture',chapter:id})),
    submitChapterViewLight:async(_chapter,s)=>{pace.push(s.lightning.nativeCheckpointMs||1600);readIds.push(_chapter.id);reads++;},sequentialReading:{accepted:async()=>{}},
    pauseReadingForCredit:async()=>{throw Error('unexpected credit pause');}
  });
  const start=source.indexOf('  async function runLightningChapters('),end=source.indexOf('  // ---- Like farming:',start);
  vm.runInContext(source.slice(start,end)+';globalThis.run=runLightningChapters;',context);await context.run(state,false,interleave?async()=>{}:null);
  return {state,pace,logs,reads,readIds};
}
test('fast native pace is retained only after actual reading credits, then a later plateau stops reading',async()=>{
  const result=await run({rewardFast:true});assert.equal(result.reads,20);assert.ok(result.pace.every(p=>p===1600));assert.equal(result.state.lightning.nativeFastPaceConfirmed,true);assert.equal(result.state.lightning.readingPlateau,true);
});
test('no new fast credits triggers a conservative batch before declaring a daily plateau',async()=>{
  const result=await run();assert.deepEqual(result.pace,[...Array(10).fill(1600),...Array(10).fill(3200)]);assert.equal(result.state.lightning.nativeCheckpointMs,3200);assert.equal(result.state.lightning.readingPlateau,true);
});
test('a partial conservative probe cannot falsely confirm completion when the safety target is reached',async()=>{
  const result=await run({target:15});assert.equal(result.reads,15);assert.equal(result.state.lightning.readingPlateau,false);assert.equal(result.state.lightning.readingSafetyReached,true);
});

test('interleaved comment rewards cannot masquerade as further reading credits',async()=>{
  const result=await run({rewardFast:true,interleave:true});assert.equal(result.reads,20);
  assert.equal(result.state.lightning.readingPlateau,true);
});


test('restored accepted chapter IDs are excluded even when a stale server pool returns them again',async()=>{const result=await run({rewardFast:true,accepted:['101']});assert.ok(result.readIds.length>0);assert.ok(!result.readIds.includes(101));assert.equal(new Set(result.readIds).size,result.readIds.length);});
