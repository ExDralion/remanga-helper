const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../ui.js'), 'utf8');

test('delayed server-ready tasks receive their rewards without running actions again', async () => {
  const calls = [];
  const ready = [{ id: 110, name: 'Categories', progress: 3, goal: 3 }, { id: 116, name: 'Categories 2', progress: 3, goal: 3 }];
  const context = vm.createContext({
    smb: { tasks: { claimReadyTasks: async () => { calls.push('claim'); return { ready, claimed: 2 }; } } },
    ui: { status() {}, pushLog() {} }, queueUi: { update: id => calls.push(`done:${id}`) },
    recordDailyTaskExp: async tasks => calls.push(`exp:${tasks.length}`), updateDailyExpNode: async () => {},
    recordExecution: async (task, status) => calls.push(`${status}:${task.id}`)
  });
  const start = source.indexOf('    async function claimQueueReady(');
  const end = source.indexOf("    runAvailableButton.addEventListener('click'", start);
  vm.runInContext(source.slice(start, end) + ';globalThis.collect=claimQueueReady;', context);
  assert.equal(await context.collect({ readyTasks: ready }), 2);
  assert.deepEqual(calls, ['claim', 'exp:2', 'done:110', 'claimed:110', 'done:116', 'claimed:116']);
  calls.length = 0;
  assert.equal(await context.collect({ readyTasks: [] }), 0);
  assert.deepEqual(calls, []);
});

test('a protected task owned by another runner is waiting, never a failed action or an automatic paid retry',async()=>{
  const events=[],statuses=[];let execute,attempts=0;const task={id:87,name:'Tickets'};
  const ctx=vm.createContext({Date, ReMangaApi:{documentToken:()=> 'account-a'}, busy:false,disposed:false,runningTaskId:null,errorTaskId:null,
    runAvailableButton:{addEventListener:(_event,fn)=>{execute=fn;}},setBusyState:()=>{},
    ui:{status:(message,tone)=>statuses.push({message,tone}),pushLog:()=>{},setCurrentTask:()=>{}},
    t:{runAvailableStart:'Starting',runningTask:name=>name,autoRunDone:(done,failed)=>`done ${done}; failed ${failed}`},
    loadBattlepassState:async()=>({}),claimQueueReady:async()=>0,getRunnableAutomationTasks:()=>[task],findFreshRunnableTask:()=>task,
    queueUi:{set:()=>{},update:(_id,status)=>events.push(status)},updateOverview:()=>{},refresh:async()=>{},
    recordExecution:async(_task,status)=>events.push(`history:${status}`),
    runTaskAutomation:async()=>{attempts++;const error=Error('Already running');error.code='TASK_LEASE_ACTIVE';error.retryAt=Date.now()+60000;throw error;}
  });
  const h=source.indexOf('  function taskWaitingMessage('),he=source.indexOf('  async function finalizeTaskResult(',h);
  const start=source.indexOf("    runAvailableButton.addEventListener('click'"),end=source.indexOf('    syncActionButtons();',start);
  const selector=source.slice(source.indexOf('  function takeNextAutomationTask('),source.indexOf('  function findFreshRunnableTask('));
  vm.runInContext(selector+source.slice(h,he)+source.slice(start,end),ctx);await execute();
  assert.equal(attempts,1);assert.ok(events.includes('history:partial'));assert.ok(!events.includes('error'));
  assert.ok(statuses.some(x=>/failed 0/.test(x.message)));assert.equal(statuses.at(-1).tone,'idle');
});

test('ready tasks run before delayed checks, and all-delayed queues select the nearest deadline',()=>{
  const ctx=vm.createContext({Date});
  vm.runInContext(source.slice(source.indexOf('  function takeNextAutomationTask('),source.indexOf('  function findFreshRunnableTask(')),ctx);
  const queue=[{id:1,retryAt:3000},{id:2},{id:3,retryAt:2000}];
  assert.equal(ctx.takeNextAutomationTask(queue,1000).id,2);
  assert.equal(ctx.takeNextAutomationTask(queue,1000).id,3);
  assert.equal(ctx.takeNextAutomationTask(queue,1000).id,1);
});

for(const mode of ['pending','switch','partial'])test(mode==='switch'?'account switching cancels deferred checks before another account can be used':mode==='partial'?'a short batch is topped up only after all accepted actions are confirmed':'bulk run moves on immediately and only verifies an accepted pending task without replaying its actions',async()=>{
  const changeAccount=mode==='switch',partial=mode==='partial';
  let execute,now=1000,token='account-a';const calls=[],sleeps=[],logs=[];
  const pending={id:81,name:'Likes',progress:0,goal:10},ready={id:91,name:'Opinion',progress:0,goal:1};
  const tasks=[pending,ready];let initial=true;
  const ctx=vm.createContext({Date:{now:()=>now},ReMangaApi:{documentToken:()=>token},busy:false,disposed:false,runningTaskId:null,errorTaskId:null,
    runAvailableButton:{addEventListener:(_event,fn)=>{execute=fn;}},setBusyState:()=>{},
    ui:{status:()=>{},pushLog:m=>logs.push(m),setCurrentTask:()=>{}},
    t:{runAvailableStart:'Starting',runningTask:n=>n,autoRunDone:(d,f)=>`${d}/${f}`,loaded:(n,p,g)=>`${n}:${p}/${g}`},
    smb:{sleep:async ms=>{sleeps.push(ms);now+=ms;if(changeAccount)token='account-b';if(partial&&pending.progress===0)pending.progress=4;},isTaskDone:t=>t.claimed,
      tasks:{isChapterReadTask:()=>false,isLikeTask:t=>t.id===81,isWorldTravelTask:()=>false,isAutoSearchTask:()=>false}},
    loadBattlepassState:async()=>({tasks}),claimQueueReady:async()=>0,
    getRunnableAutomationTasks:()=>{if(initial){initial=false;return tasks.slice();}return tasks.filter(t=>!t.claimed);},
    findFreshRunnableTask:(_state,t)=>tasks.find(row=>row.id===t.id),
    queueUi:{set:()=>{},update:()=>{}},updateOverview:()=>{},refresh:async()=>{},recordExecution:async()=>{},
    recordDailyTaskExp:async()=>{},updateDailyExpNode:async()=>{},getTaskRewardExp:()=>100,
    runTaskAutomation:async(task,_cb,_interactive,options)=>{
      calls.push({id:task.id,at:now,deferred:options.deferConfirmation});
      if(task.id===81&&calls.length===1)return{before:task,after:task,pendingConfirmation:true,expectedProgress:partial?4:10};
      if(task.id===81)assert.equal(task.progress,4,'Never replay an uncredited batch');
      task.progress=task.goal;task.claimed=true;return{before:task,after:task,claimed:true};
    },
    finalizeTaskResult:async(task,result,_cb,options)=>{
      assert.equal(options.deferConfirmation,true);result.after=task;result.claimed=!!task.claimed;
    }
  });
  const selector=source.slice(source.indexOf('  function takeNextAutomationTask('),source.indexOf('  function findFreshRunnableTask('));
  const start=source.indexOf("    runAvailableButton.addEventListener('click'"),end=source.indexOf('    syncActionButtons();',start);
  vm.runInContext(selector+source.slice(start,end),ctx);await execute();
  assert.deepEqual(calls,[{id:81,at:1000,deferred:true},{id:91,at:1000,deferred:true},...(partial?[{id:81,at:136000,deferred:true}]:[])]);
  assert.ok(sleeps.length>0);assert.ok(sleeps.every(ms=>ms<=30000));
  assert.equal(logs.filter(m=>/без повторной отправки/.test(m)).length,changeAccount||partial?1:8);
  if(changeAccount)assert.ok(logs.some(m=>/Аккаунт сменился/.test(m)));
});
