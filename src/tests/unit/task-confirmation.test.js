const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const runtime = require('../../runtime-core');
function setup() {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'ui.js'), 'utf8');
  const a = source.indexOf('  function withTaskTimeout(');
  const b = source.indexOf('  function pushDryRunPlan(', a);
  assert.ok(a > 0 && b > a);
  const events = []; let task = { id: 1, progress: 0, goal: 5, name: 'Read', claimed: false };
  let complete; const runner = new Promise(resolve => { complete = resolve; });
  const locks = new Set();
  const context = vm.createContext({
    activeRunnerLocks: locks, TASK_RUN_TIMEOUT_MS: 10, t: { duplicateRun: 'duplicate' },
    window: { setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {} },
    ReMangaRuntime: runtime,
    ReMangaApi:{documentToken:()=> 'account-a'},
    chrome: { runtime: { async sendMessage(message) { events.push(message.operation); return { ok: true }; } } },
    smb: { loadSettings:async()=>({battlepassAutoStoryCollector:false}),isTaskReady: t => t.progress >= t.goal && !t.claimed,
      sleep: async () => {}, claimTask: async () => { task.claimed = true; },
      tasks: { getCurrentUserProfile: async () => ({id:1}), loadState: async () => ({ tasks: [structuredClone(task)] }),
        isStoryCollectorTask:t=>t.name==='Коллекционер историй',isTicketSpendTask: () => false, isWorldTravelTask: () => false, isChapterReadTask: () => true, runChapterReadTask: () => runner } }
  });
  vm.runInContext(source.slice(a, b), context);
  return { task, context, events, locks, complete };
}
test('task timeout keeps the lock until the original runner actually settles', async () => {
  const x = setup();
  await assert.rejects(x.context.runTaskAutomation(x.task), /Таймаут/);
  assert.ok(x.locks.has('1'));
  await assert.rejects(x.context.runTaskAutomation(x.task), /duplicate/);
  assert.deepEqual(x.events, ['begin']);
  x.complete({ after: x.task });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(x.locks.size, 0);
  assert.deepEqual(x.events, ['begin', 'finish']);
});
test('local completed result is replaced by fresh server progress instead of falsely claiming completion', async () => {
  const x = setup();
  const result = await x.context.finalizeTaskResult(x.task, { after: { ...x.task, progress: 5 }, claimed: true });
  assert.equal(result.after.progress, 0);
  assert.equal(result.claimed, false); assert.equal(result.pendingConfirmation, true);
});
test('server-ready tasks claim their reward without rerunning task actions', async () => {
  const x = setup(); x.task.progress = 5;
  const result = await x.context.runTaskAutomation(x.task);
  assert.equal(result.skippedReady, true); assert.equal(x.events.length, 0);
  const finalized = await x.context.finalizeTaskResult(x.task, result);
  assert.equal(finalized.after.claimed, true);
});

test('bulk deferral survives replacement by the authoritative server task',async()=>{
  const x=setup();let received;
  x.context.smb.tasks.runChapterReadTask=async task=>{received=task;return{after:task};};
  await x.context.runTaskAutomation(x.task,()=>{},false,{deferConfirmation:true});
  assert.equal(received.deferTaskCredit,true);
  assert.equal(x.task.deferTaskCredit,undefined);
});

test('bulk finalization checks credit once without blocking other tasks or inventing completion',async()=>{
  const x=setup();let reads=0,sleeps=0;
  x.context.smb.tasks.loadState=async()=>{reads++;return{tasks:[structuredClone(x.task)]};};
  x.context.smb.sleep=async()=>{sleeps++;};
  const result=await x.context.finalizeTaskResult(x.task,{},()=>{},{deferConfirmation:true});
  assert.equal(reads,1);assert.equal(sleeps,0);assert.equal(result.pendingConfirmation,true);assert.equal(result.claimed,false);
});

test('an account switch during credit verification cannot claim the new account reward',async()=>{
  const x=setup();let token='a',claims=0;
  x.context.ReMangaApi.documentToken=()=>token;
  x.context.smb.tasks.loadState=async()=>{token='b';return{tasks:[{...x.task,progress:5}]};};
  x.context.smb.claimTask=async()=>{claims++;};
  await assert.rejects(x.context.finalizeTaskResult(x.task,{},()=>{},{deferConfirmation:true}),/Аккаунт сменился/);
  assert.equal(claims,0);
});


test('a stale queued collector is blocked by the latest setting before acquiring a lease; a direct run is still available', async () => {
  const x=setup();x.task.name='Коллекционер историй';
  await assert.rejects(x.context.runTaskAutomation(x.task), e=>e.code==='TASK_AUTO_DISABLED');
  assert.deepEqual(x.events,[]);
  x.complete({after:x.task});
  await x.context.runTaskAutomation(x.task,()=>{},true);
  assert.deepEqual(x.events,['begin','finish']);
});
