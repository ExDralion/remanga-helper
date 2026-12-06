const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const tasks=fs.readFileSync(`${__dirname}/../../tasks.js`,'utf8'),ui=fs.readFileSync(`${__dirname}/../../ui.js`,'utf8');
function deckFixture(auto=true,premium=false,changeAccount=false){
  const calls=[];let profiles=0;
  const cards=[{id:1,rank:'rank_e',score:999},{id:2,rank:'rank_s',score:20},{id:3,rank:'rank_s',score:30},{id:4,rank:'rank_ev',score:5}];
  const ctx=vm.createContext({smb:{loadSettings:async()=>({battlepassAutoPickCard:auto}),toast:()=>{},showDeckChoiceModal:async()=>{calls.push('modal');return{id:1,label:'manual'};}},
    getCurrentUserProfile:async()=>({id:changeAccount&&++profiles>1?8:7,is_premium:premium}),getDeckIdCandidatesFromValue:async()=>[10],
    getDeckMeta:async()=>({name:'Deck'}),listUnopenedDecks:async()=>({results:[{id:100}]}),openInventoryDeck:async()=>cards,
    getInventoryCardDetails:async()=>({}),toAbsoluteMediaUrl:s=>s,buildDeckCardLabel:()=> 'Card',buildDeckCardSubtitle:()=>'',
    chooseInventoryDeckCard:async(_deck,id)=>calls.push(id)});
  vm.runInContext(tasks.slice(tasks.indexOf('  function formatDeckRank('),tasks.indexOf('  function parseDeckIdList('))+
    tasks.slice(tasks.indexOf('  function selectHighestRankTaskCard('),tasks.indexOf('  function buildDeckCardLabel('))+';this.open=openConfiguredDeck;this.select=selectHighestRankTaskCard;',ctx);
  return{ctx,calls,open:(opts={task:true})=>ctx.open('10',()=>{},opts)};
}
test('task auto choice prioritizes rank, then strength; locked premium is never selected',async()=>{
  const x=deckFixture();await x.open();assert.deepEqual(x.calls,[3]);
  const premium=deckFixture(true,true);await premium.open();assert.deepEqual(premium.calls,[4]);
  assert.equal(x.ctx.select([{id:5,rank:'unknown',canChoose:true}]),null);
});
test('turning auto choice off keeps the manual dialog; standalone deck tests remain manual',async()=>{
  const off=deckFixture(false);await off.open();assert.deepEqual(off.calls,['modal',1]);
  const standalone=deckFixture(true);await standalone.open({});assert.deepEqual(standalone.calls,['modal',1]);
});
test('switching account while a deck is open prevents choosing its card',async()=>{
  const x=deckFixture(true,false,true);await assert.rejects(x.open(),/Аккаунт изменился/);assert.deepEqual(x.calls,[]);
});
function purchaseFixture({on=true,tickets=2,goal=5,disableAfter=Infinity,story=false,storyOn=false,storyDisableAfter=Infinity}={}){
  let count=0,progress=0;const task={id:77,name:story?'Коллекционер историй':'Another purchase task',progress:0,goal};
  const ctx=vm.createContext({assertTaskAutomatable:()=>{},isTicketSpendTask:()=>true,isStoryCollectorTask:t=>t.name==='Коллекционер историй',loadState:async()=>({tasks:[{...task,progress}]}),
    getCurrentUserProfile:async()=>({id:7,tickets}),getTicketBalanceFromUser:u=>u.tickets,
    smb:{loadSettings:async()=>({battlepassAutoBuyChapters:on&&count<disableAfter,battlepassAutoStoryCollector:storyOn&&count<storyDisableAfter})},
    runTicketSpendSingleStep:async()=>{count++;progress++;return{before:task,after:{...task,progress},claimed:progress>=goal};}});
  vm.runInContext(tasks.slice(tasks.indexOf('  async function runTicketSpendTask('),tasks.indexOf('  async function runTicketSpendSingleStep('))+';this.run=runTicketSpendTask;',ctx);
  return{run:(automatic=true)=>ctx.run(task,()=>{},{automatic}),count:()=>count};
}
test('automatic chapter purchases respect the switch, remaining task goal and ticket balance',async()=>{
  const off=purchaseFixture({on:false});await off.run();assert.equal(off.count(),0);
  const budget=purchaseFixture({tickets:2,goal:25});assert.equal((await budget.run()).after.progress,2);assert.equal(budget.count(),2);
  const goal=purchaseFixture({tickets:10,goal:1});assert.equal((await goal.run()).claimed,true);assert.equal(goal.count(),1);
});
test('disabling chapter automation during a batch stops the next purchase',async()=>{
  const x=purchaseFixture({tickets:10,disableAfter:1});await x.run();assert.equal(x.count(),1);
});
test('automatic queue excludes purchase tasks when the account switch is off; manual task nodes stay available',()=>{
  const task={id:77,buy:true},read={id:108},ctx=vm.createContext({smb:{tasks:{isTicketSpendTask:t=>!!t.buy,isStoryCollectorTask:t=>t.name==='Коллекционер историй'}},isRunnableAutomationTask:()=>true,getAutomationTaskPriority:()=>0});
  vm.runInContext(ui.slice(ui.indexOf('  function getRunnableAutomationTasks('),ui.indexOf('  function withTaskTimeout('))+';this.queue=getRunnableAutomationTasks;this.fresh=findFreshRunnableTask;',ctx);
  const state={automatableTasks:[task,read],automationSettings:{battlepassAutoBuyChapters:false}};
  assert.deepEqual(Array.from(ctx.queue(state),t=>t.id),[108]);assert.equal(ctx.fresh(state,task),null);
  state.automationSettings.battlepassAutoBuyChapters=true;assert.deepEqual(Array.from(ctx.queue(state),t=>t.id),[77,108]);
});
test('automation preferences are independent per account and never inherit another account global permission',async()=>{
  const source=fs.readFileSync(`${__dirname}/../../shared.js`,'utf8');
  const raw={battlepassAutoBuyChapters:true,accountProfiles:{'7':{battlepassAutoBuyChapters:true,battlepassAutoPickCard:false},'8':{battlepassAutoBuyChapters:false,battlepassAutoPickCard:true}}};
  const ctx=vm.createContext({window:{},location:{href:'https://remanga.org/'},URL,chrome:{storage:{local:{get:(_keys,cb)=>cb({'smbp-settings':structuredClone(raw)})}}}});
  vm.runInContext(source,ctx);ctx.window.SMBP.activeAccountId=7;assert.equal((await ctx.window.SMBP.loadSettings()).battlepassAutoBuyChapters,true);
  ctx.window.SMBP.activeAccountId=8;const b=await ctx.window.SMBP.loadSettings();assert.equal(b.battlepassAutoBuyChapters,false);assert.equal(b.battlepassAutoPickCard,true);
  ctx.window.SMBP.activeAccountId=9;const fresh=await ctx.window.SMBP.loadSettings();assert.equal(fresh.battlepassAutoBuyChapters,false);assert.equal(fresh.battlepassAutoPickCard,false);
});


test('story collector never enters the available queue, including legacy opt-in and previously queued tasks',()=>{
  const story={id:12,name:'Коллекционер историй',buy:true},other={id:14,name:'Потрать тикеты',buy:true},read={id:4};
  const ctx=vm.createContext({smb:{tasks:{isTicketSpendTask:t=>!!t.buy,isStoryCollectorTask:t=>t.name==='Коллекционер историй'}},isRunnableAutomationTask:()=>true,getAutomationTaskPriority:()=>0});
  vm.runInContext(ui.slice(ui.indexOf('  function getRunnableAutomationTasks('),ui.indexOf('  function withTaskTimeout('))+';this.queue=getRunnableAutomationTasks;this.fresh=findFreshRunnableTask;',ctx);
  const state={automatableTasks:[story,other,read],automationSettings:{battlepassAutoBuyChapters:true}};
  assert.deepEqual(Array.from(ctx.queue(state),t=>t.id),[14,4]);assert.equal(ctx.fresh(state,story),null);
  state.automationSettings.battlepassAutoStoryCollector=true;assert.deepEqual(Array.from(ctx.queue(state),t=>t.id),[14,4]);assert.equal(ctx.fresh(state,story),null);
  state.automationSettings.battlepassAutoStoryCollector=false;assert.equal(ctx.fresh(state,story),null);
  state.automationSettings={battlepassAutoStoryCollector:true,battlepassAutoBuyChapters:false};assert.deepEqual(Array.from(ctx.queue(state),t=>t.id),[4]);
});

test('story collector stops before spending when disabled, stops the next purchase when changed, and retains manual execution',async()=>{
  const off=purchaseFixture({story:true});await off.run();assert.equal(off.count(),0);
  const changed=purchaseFixture({story:true,storyOn:true,storyDisableAfter:1,tickets:10});await changed.run();assert.equal(changed.count(),1);
  const on=purchaseFixture({story:true,storyOn:true,goal:2,tickets:5});assert.equal((await on.run()).claimed,true);assert.equal(on.count(),2);
  const manual=purchaseFixture({story:true,on:false});await manual.run(false);assert.equal(manual.count(),1);
});

test('a stale batch cannot dispatch collector even with both old purchase switches enabled',async()=>{
  const task={id:77,name:'Коллекционер историй',progress:11,goal:25},locks=new Set();let messages=0;
  const ctx=vm.createContext({activeRunnerLocks:locks,t:{},smb:{isTaskReady:()=>false,
    loadSettings:async()=>({battlepassAutoBuyChapters:true,battlepassAutoStoryCollector:true}),
    tasks:{getCurrentUserProfile:async()=>({id:7}),loadState:async()=>({tasks:[task]}),isTicketSpendTask:()=>true,isStoryCollectorTask:()=>true}},
    chrome:{runtime:{sendMessage:async()=>{messages++;return{ok:true};}}}});
  vm.runInContext(ui.slice(ui.indexOf('  async function runTaskAutomation('),ui.indexOf('  function taskWaitingMessage('))+';this.run=runTaskAutomation;',ctx);
  await assert.rejects(ctx.run(task,()=>{},false),error=>error.code==='TASK_AUTO_DISABLED');
  assert.equal(messages,0);assert.equal(locks.size,0);
});

test('collector opt-in is account scoped and does not inherit a legacy global value',async()=>{
  const raw={battlepassAutoStoryCollector:true,accountProfiles:{'7':{battlepassAutoStoryCollector:true},'8':{}}};
  const ctx=vm.createContext({window:{},location:{href:'https://remanga.org/'},URL,chrome:{storage:{local:{get:(_keys,cb)=>cb({'smbp-settings':structuredClone(raw)})}}}});
  vm.runInContext(fs.readFileSync(`${__dirname}/../../shared.js`,'utf8'),ctx);
  ctx.window.SMBP.activeAccountId=7;assert.equal((await ctx.window.SMBP.loadSettings()).battlepassAutoStoryCollector,true);
  for(const id of [8,9,0]){ctx.window.SMBP.activeAccountId=id;assert.equal((await ctx.window.SMBP.loadSettings()).battlepassAutoStoryCollector,false);}
  await assert.rejects(ctx.window.SMBP.saveSettings({battlepassAutoStoryCollector:true}),/Аккаунт не подтверждён/);
});

test('collector detection tolerates case and whitespace without excluding other ticket tasks',()=>{
  const ctx=vm.createContext({smb:{normalizeText:s=>s.toLowerCase().replace(/\s+/g,' ').trim()}});
  vm.runInContext(tasks.slice(tasks.indexOf('  function isStoryCollectorTask('),tasks.indexOf('  function isTicketSpendTask(')),ctx);
  assert.equal(ctx.isStoryCollectorTask({name:'КОЛЛЕКЦИОНЕР  ИСТОРИЙ'}),true);
  assert.equal(ctx.isStoryCollectorTask({name:'Потрать тикеты',event:14}),false);
});
