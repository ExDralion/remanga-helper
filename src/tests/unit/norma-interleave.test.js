const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../../background.js','utf8');
function fixture(){
 let clock=Date.parse('2026-11-01T12:00:00Z');const posted=[],alarms=[],logs=[];
 const state={settings:{commentsCount:3},lightning:{userId:7,day:'2026-11-01',commentsDone:0,commentIdsToday:[]},
  running:{type:'lightning',runId:'run',day:'2026-11-01',phase:'reading',status:'running',done:0,total:20,current:'Reading'},stopRequested:false};
 const ctx=vm.createContext({Date:class extends Date{static now(){return clock;}},
  getState:async()=>structuredClone(state),updateState:async fn=>{fn(state);return structuredClone(state);},
  normalizeSettings:s=>s,ensureLightningDay:s=>s.lightning,lightningTodayKey:()=> '2026-11-01',
  fetchLightningToday:async()=>({ok:true,commentEvents:posted.length}),
  discoverOwnNormComments:async()=>posted.map(p=>({id:p.id,createdAt:p.at})),commentTextPool:()=>['Interesting chapter'],
  submitComment:async()=>{const post={id:posted.length+1,at:clock};posted.push(post);return {id:post.id};},
  pushLog:(_s,_type,text)=>logs.push(text),LIGHTNING_COMMENT_ALARM:'comments',
  chrome:{alarms:{create:async(name,options)=>alarms.push({name,...options})}}
 });
 const start=source.indexOf('  function boundedNormCommentProgress('),end=source.indexOf('  // Дозачёт-сверка:',start);
 vm.runInContext(source.slice(start,end)+source.slice(source.indexOf('  async function advanceNormCommentDuringReading('),source.indexOf('  async function runLightning(options = {})'))+';this.tick=advanceNormCommentDuringReading;this.comments=runLightningComments;',ctx);
 return {ctx,state,posted,alarms,logs,advance:ms=>{clock+=ms;},now:()=>clock};
}
test('comment cooldown overlaps reading while actions stay sequential and the reader retains ownership',async()=>{
 const x=fixture();
 for(let chapter=1;chapter<=20;chapter++){x.advance(10000);x.state.running.done=chapter;await x.ctx.tick('run');assert.equal(x.state.running.phase,'reading');assert.equal(x.state.running.status,'running');assert.equal(x.state.running.done,chapter);}
 assert.equal(x.posted.length,3);assert.deepEqual(x.posted.slice(1).map((p,i)=>p.at-x.posted[i].at),[60000,60000]);
 assert.equal(x.alarms.length,0,'No second alarm may resume a reader already owned by the reading loop');
 assert.equal(x.state.lightning.commentsDone,3);assert.equal(x.state.lightning.commentIdsToday.length,3);
});
test('after reading only the outstanding cooldown is scheduled, including after worker restart',async()=>{
 const x=fixture();await x.ctx.tick('run');x.advance(20000);
 const expected=x.state.lightning.commentNextAt;
 const deferred=await x.ctx.comments(structuredClone(x.state));
 assert.equal(x.posted.length,1);assert.equal(deferred.nextActionAt,expected);
 assert.equal(x.alarms.at(-1).when,expected);assert.equal(x.state.running.done,1);assert.equal(x.state.running.total,3);
 x.advance(40000);await x.ctx.comments(structuredClone(x.state));assert.equal(x.posted.length,2);
});
test('a stopped, replaced, completed or previous-day runner cannot post a comment between chapters',async()=>{
 for(const change of [x=>x.state.stopRequested=true,x=>x.state.running.runId='other',x=>x.state.lightning.commentsDone=3,x=>x.state.running.day='2026-10-31']){
  const x=fixture();change(x);await x.ctx.tick('run');assert.equal(x.posted.length,0);assert.equal(x.alarms.length,0);
 }
});
test('a failed comment defers its retry without interrupting chapter reading or hammering the server',async()=>{
 const x=fixture();let calls=0;x.ctx.submitComment=async()=>{calls++;throw Error('HTTP 503');};
 await x.ctx.tick('run');await x.ctx.tick('run');assert.equal(calls,1);
 assert.equal(x.state.running.phase,'reading');assert.equal(x.state.lightning.commentsDone,0);
 assert.equal(x.state.lightning.commentNextAt,x.now()+60000);assert.equal(x.logs.length,2);
 assert.equal(x.alarms.length,0);
});

test('saving deletion receipts does not extend the server cooldown after an accepted comment',async()=>{
 const x=fixture(),acceptedAt=x.now();x.state.settings.deleteComments=true;
 x.ctx.enqueueCommentDeletes=async()=>{x.advance(15000);};
 await x.ctx.comments(structuredClone(x.state));
 assert.equal(x.state.lightning.commentNextAt,acceptedAt+60000);
 assert.equal(x.alarms.at(-1).when,acceptedAt+60000);
});
