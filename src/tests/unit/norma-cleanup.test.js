const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(`${__dirname}/../../background.js`,'utf8');
function fixture(queue, errors={}) {
  let now=Date.parse('2026-10-31T15:00:00Z');
  const data={pendingCommentDeletes:queue,running:{type:'lightning',accountId:7},lightning:{userId:7}};
  const calls=[],logs=[],phases=[];
  const ctx=vm.createContext({Date:class extends Date{static now(){return now;}},
    getState:async()=>structuredClone(data),updateState:async fn=>{fn(data);phases.push(data.running?.phase);return structuredClone(data);},
    pushLog:(_s,type,message)=>logs.push({type,message}),sleep:async ms=>{now+=ms;},
    deleteComment:async id=>{calls.push(id);if(errors[id]?.length){const status=errors[id].shift();if(status)throw Error(`Denied (HTTP ${status})`);}},
    discoverOwnNormComments:async()=>[]
  });
  vm.runInContext(src.slice(src.indexOf('  function retireExpiredCommentDeletes('),src.indexOf('  async function enqueueCommentDeletes('))+
    src.slice(src.indexOf('  async function flushPendingCommentDeletes('),src.indexOf('  async function getNormReaderDevice('))+
    ';this.flush=flushPendingCommentDeletes;',ctx);
  return {data,calls,logs,phases,flush:()=>ctx.flush(data),now};
}
test('expired comment receipts never generate DELETEs; another account and blocked entries are left alone',async()=>{
  const now=Date.parse('2026-10-31T15:00:00Z');
  const x=fixture([{id:1,createdAt:now-8*86400000},{id:2,createdAt:now-1000,accountId:8},{id:3,createdAt:now-1000,blockedAt:now},{id:4,createdAt:now-1000,accountId:7}]);
  const out=await x.flush();assert.deepEqual(x.calls,[4]);assert.equal(out.deleted,1);
  assert.deepEqual(x.data.pendingCommentDeletes.map(x=>x.id),[2,3]);assert.ok(x.logs.some(x=>/старше 48 часов/.test(x.message)));
  assert.ok(x.phases.includes('comments-cleanup'));
});
test('a 403 gets one attempt and retains a blocked receipt without retrying the next cleanup',async()=>{
  const now=Date.parse('2026-10-31T15:00:00Z'),x=fixture([{id:1,createdAt:now-1000}],{1:[403,403,403,403]});
  await x.flush();await x.flush();assert.deepEqual(x.calls,[1]);assert.ok(x.data.pendingCommentDeletes[0].blockedAt);
  assert.equal(x.data.pendingCommentDeletes[0].blockedReason,'permission');
});
test('transient failures can recover while 404 retires an already deleted receipt',async()=>{
  const now=Date.parse('2026-10-31T15:00:00Z'),x=fixture([{id:1,createdAt:now},{id:2,createdAt:now}],{1:[503,0],2:[404]});
  const out=await x.flush();assert.deepEqual(x.calls,[1,1,2]);assert.equal(out.deleted,2);assert.equal(out.pending,0);
});
test('an authentication failure stays retryable but does not make four immediate requests',async()=>{
  const now=Date.parse('2026-10-31T15:00:00Z'),x=fixture([{id:1,createdAt:now}],{1:[401,401,401,401]});
  await x.flush();assert.deepEqual(x.calls,[1]);assert.equal(x.data.pendingCommentDeletes.length,1);assert.equal(x.data.pendingCommentDeletes[0].blockedAt,undefined);
});
test('cleanup leaves retryable work queued after its time budget instead of blocking norm completion',async()=>{
  const now=Date.parse('2026-10-31T15:00:00Z'),queue=Array.from({length:30},(_,i)=>({id:i+1,createdAt:now}));
  const x=fixture(queue,Object.fromEntries(queue.map(x=>[x.id,[503,503,503,503]])));
  const out=await x.flush();assert.equal(out.deleted,0);assert.equal(out.pending,30);assert.ok(x.calls.length<120);
});
