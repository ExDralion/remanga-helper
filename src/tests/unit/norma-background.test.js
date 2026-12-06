const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../../background.js','utf8');
function functions(start,end){return source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));}
test('norm reset alarm targets the next Moscow midnight across month and year boundaries', () => {
  for (const [now, expected] of [
    ['2026-11-06T20:59:59.999Z', '2026-11-06T21:00:00.000Z'],
    ['2026-11-06T21:00:00.000Z', '2026-11-07T21:00:00.000Z'],
    ['2026-11-06T22:00:00.000Z', '2026-11-07T21:00:00.000Z'],
    ['2026-11-30T20:59:59.999Z', '2026-11-30T21:00:00.000Z'],
    ['2026-12-31T21:00:00.000Z', '2027-01-01T21:00:00.000Z']
  ]) {
    const ctx = vm.createContext({ Date: class extends Date { static now() { return Date.parse(now); } } });
    vm.runInContext(functions('  function nextNormaAutoStartMs()', '  async function isNormaAutoBgOn()')
      + ';this.reset = nextNormaDayBoundaryMs;', ctx);
    assert.equal(new Date(ctx.reset()).toISOString(), expected, now);
  }
});
test('Moscow midnight clears yesterday completion and progress but preserves automation settings', () => {
  let now = Date.parse('2026-11-06T20:59:59.999Z');
  const ctx = vm.createContext({ Date: class extends Date { static now() { return now; } } });
  vm.runInContext(functions('  function lightningTodayKey()', '  function mskCalendarDayKey()')
    + functions('  function ensureLightningDay(state)', '  function effectiveReadingTarget(')
    + ';this.ensure = ensureLightningDay;', ctx);
  const settings = { normaAuto: true, normaAutoBg: true };
  const state = { settings, lightning: { day: '2026-11-06', commentsDone: 10, chapterIdsToday: [1, 2],
    lockedManual: true, readingPlateau: true, normaAutoBgDoneDay: '2026-11-06' } };
  assert.equal(ctx.ensure(state).lockedManual, true);
  now += 1;
  const fresh = ctx.ensure(state);
  assert.equal(fresh.day, '2026-11-07');
  assert.equal(fresh.commentsDone, 0);
  assert.equal(fresh.chapterIdsToday.length, 0);
  assert.equal(fresh.lockedManual, false);
  assert.equal(fresh.readingPlateau, false);
  assert.equal(fresh.normaAutoBgDoneDay, undefined);
  assert.equal(state.settings, settings);
});
function eligibility(settings,tabs){let queries=0;const state={settings};const ctx=vm.createContext({URL,getState:async()=>state,chrome:{tabs:{query:async options=>{assert.deepEqual(Object.keys(options),[]);queries++;return tabs;}}}});vm.runInContext(functions('  async function isNormaAutoBgOn()','  async function scheduleNormaAlarm()')+functions('  function isRemangaPageUrl(','  function waitForTabComplete(')+';this.allowed=isNormaAutoBgOn;',ctx);return{ctx,state,queries:()=>queries};}
test('foreground auto norm works in an inactive/discarded site tab without enabling its other switch',async()=>{const x=eligibility({normaAuto:true,normaAutoBg:false},[{url:'https://remanga.org/',active:false,discarded:true}]);assert.equal(await x.ctx.allowed(),true);assert.equal(x.state.settings.normaAutoBg,false);assert.equal(x.queries(),1);});
test('foreground auto requires a site tab in any window, while background auto works without one',async()=>{for(const url of ['https://example.com/','chrome://newtab/']){const x=eligibility({normaAuto:true},[{url,active:true}]);assert.equal(await x.ctx.allowed(),false);}for(const settings of [{normaAuto:false,normaAutoBg:false},{normaAutoBg:true}]){const x=eligibility(settings,[]);assert.equal(await x.ctx.allowed(),!!settings.normaAutoBg);assert.equal(x.queries(),0);}});
test('pending mirror tabs also count without activating or reloading a page',async()=>{const x=eligibility({normaAuto:true},[{pendingUrl:'https://xn--80aaig9ahr.xn--c1avg/user/7/about',active:false}]);assert.equal(await x.ctx.allowed(),true);});
test('unfinished norm is scheduled in three minutes and repeated tab events do not move the deadline',async()=>{const alarms=new Map(),ctx=vm.createContext({NORMA_ALARM:'auto',NORMA_PERIOD_MIN:3,chrome:{alarms:{get:async name=>alarms.get(name),create:async(name,spec)=>alarms.set(name,{...spec})}}});vm.runInContext(functions('  async function scheduleNormaAlarm()','  function scheduleNormaResetAlarm()')+';this.schedule=scheduleNormaAlarm;',ctx);const before=Date.now();await ctx.schedule();const first=alarms.get('auto');assert.ok(first.when>=before+180000&&first.when<Date.now()+180001);first.scheduledTime=first.when;await ctx.schedule();assert.equal(alarms.get('auto'),first);});
function watchdog(state){const calls=[],alarms=new Map();const ctx=vm.createContext({state,activeLightningRunId:'',runnerReady:Promise.resolve(),LIGHTNING_RUN_ALARM:'watchdog',LIGHTNING_COMMENT_ALARM:'comments',getState:async()=>structuredClone(state),chrome:{alarms:{get:async n=>alarms.get(n),create:async(n,s)=>alarms.set(n,s),clear:async n=>alarms.delete(n)}},recoverStaleRunner:async()=>{calls.push('recover');state.resumeRun=state.running;state.running=null;},resumeInterruptedRun:async()=>{calls.push('resume');state.resumeRun=null;}});vm.runInContext(functions('  function hasResumableNorma(','  chrome.alarms.onAlarm.addListener(alarm => {\n    if (alarm.name === LIGHTNING_RUN_ALARM)')+';this.wake=wakeLightningRunner;this.sync=syncLightningRunnerAlarm;',ctx);return{ctx,calls,alarms};}

test('missing storage snapshots never qualify as resumable norms', () => {
  const x = watchdog({});
  for (const state of [undefined, null, {}, { running: null }, { running: { type: 'reading' } }]) {
    x.ctx.snapshot = state;
    assert.equal(vm.runInContext('hasResumableNorma(snapshot)', x.ctx), false);
  }
});

test('storage insertion and removal synchronize the recovery alarm without starting a norm', async () => {
  const x = watchdog({});
  let listener, syncs = 0;
  x.ctx.STORE_KEY = 'state';
  x.ctx.chrome.storage = { onChanged: { addListener: fn => { listener = fn; } } };
  x.ctx.syncLightningRunnerAlarm = async () => { syncs++; };
  const start = source.indexOf('  chrome.storage.onChanged.addListener', source.indexOf('  function hasResumableNorma('));
  vm.runInContext(source.slice(start, source.indexOf('  clearMurimAlarm();', start)), x.ctx);
  const active = { running: { type: 'lightning', resumable: true } };
  const saved = { resumeRun: { type: 'lightning' } };
  for (const change of [{ newValue: active }, { oldValue: active }, { newValue: saved }, { oldValue: saved }]) {
    assert.doesNotThrow(() => listener({ state: change }, 'local'));
  }
  assert.equal(syncs, 4);
  for (const change of [{}, { newValue: {} }, { oldValue: {} }, { oldValue: active, newValue: saved }]) {
    listener({ state: change }, 'local');
  }
  listener({ state: { newValue: active } }, 'sync');
  listener({}, 'local');
  await new Promise(setImmediate);
  assert.equal(syncs, 4);
  assert.deepEqual(x.calls, []);
});
test('manual run installs a 30-second recovery alarm even with both automation switches off',async()=>{const x=watchdog({settings:{normaAuto:false,normaAutoBg:false},running:{type:'lightning',resumable:true}});await x.ctx.sync();assert.equal(x.alarms.get('watchdog').periodInMinutes,.5);await x.ctx.wake();assert.deepEqual(x.calls,['recover','resume']);assert.equal(x.alarms.size,0);});
test('watchdog never launches a second copy of a live reader or bypasses a comment cooldown',async()=>{const x=watchdog({running:{type:'lightning',resumable:true}});x.ctx.activeLightningRunId='live';await x.ctx.wake();assert.deepEqual(x.calls,[]);x.ctx.activeLightningRunId='';x.ctx.state.running.nextActionAt=Date.now()+60000;await x.ctx.wake();assert.deepEqual(x.calls,[]);assert.equal(x.alarms.size,1);});
test('Stop and completed states remove recovery alarms and never restart actions',async()=>{for(const state of [{running:{type:'lightning',resumable:true},stopRequested:true},{running:null,resumeRun:null}]){const x=watchdog(state);x.alarms.set('watchdog',{});await x.ctx.wake();assert.equal(x.alarms.size,0);assert.deepEqual(x.calls,[]);}});
test('simultaneous wakeups coalesce while restoration is in flight',async()=>{const x=watchdog({resumeRun:{type:'lightning'}});let release;x.ctx.resumeInterruptedRun=async()=>{x.calls.push('resume');await new Promise(r=>release=r);x.ctx.state.resumeRun=null;};const one=x.ctx.wake();while(!release)await new Promise(r=>setImmediate(r));await x.ctx.wake();assert.deepEqual(x.calls,['resume']);release();await one;});
test('resume alarm and watchdog share a single account check and runner',async()=>{const state={resumeRun:{type:'lightning',accountId:7,runId:'saved',day:'today'}},calls=[];let release;const ctx=vm.createContext({runnerReady:Promise.resolve(),getState:async()=>state,apiGet:async()=>{calls.push('account');return{id:7};},lightningTodayKey:()=> 'today',runLightning:async()=>{calls.push('run');await new Promise(r=>release=r);}});vm.runInContext(functions('  let resumeInterruptedPromise = null;','  function extractApiMessage(')+';this.resume=resumeInterruptedRun;',ctx);const one=ctx.resume(),two=ctx.resume();assert.equal(one,two);while(!release)await new Promise(r=>setImmediate(r));assert.deepEqual(calls,['account','run']);release();await one;});
test('a changed account cancels the old persisted resume instead of retrying it every thirty seconds',async()=>{const state={resumeRun:{type:'lightning',accountId:7,runId:'saved',day:'today'}};let launched=0;const ctx=vm.createContext({runnerReady:Promise.resolve(),getState:async()=>state,apiGet:async()=>({id:8}),updateState:async fn=>fn(state),runLightning:async()=>{launched++;}});vm.runInContext(functions('  let resumeInterruptedPromise = null;','  function extractApiMessage(')+';this.resume=resumeInterruptedRun;',ctx);await assert.rejects(ctx.resume(),/Аккаунт изменился/);assert.equal(state.resumeRun,null);assert.equal(launched,0);});


test('watchdog repairs the comment alarm without taking over its waiting run',async()=>{const x=watchdog({running:{type:'lightning',resumable:true,status:'waiting',nextActionAt:Date.now()+60000}});await x.ctx.wake();assert.deepEqual(x.calls,[]);assert.ok(x.alarms.get('comments').when>Date.now()+50000);await x.ctx.wake();assert.deepEqual(x.calls,[]);});
test('simultaneous comment alarms claim the waiting runner before awaiting storage',async()=>{const state={running:{type:'lightning',resumable:true,status:'waiting',runId:'R'}};let release,writes=0,starts=0;const ctx=vm.createContext({runnerReady:Promise.resolve(),activeLightningRunId:'',getState:async()=>structuredClone(state),updateState:async fn=>{writes++;await new Promise(r=>release=r);fn(state);return structuredClone(state);},runLightning:async()=>{starts++;},checkCommentSettleFollowup:async()=>{},logError(){}});vm.runInContext(functions('  async function resumeWaitingLightningComments()','  const shopItemCache = {};')+';this.resume=resumeWaitingLightningComments;',ctx);const first=ctx.resume();while(!release)await new Promise(r=>setImmediate(r));await ctx.resume();assert.equal(writes,1);assert.equal(ctx.activeLightningRunId,'R');release();await first;assert.equal(starts,1);assert.equal(ctx.activeLightningRunId,'');});
test('Stop or replacement during comment ownership acquisition cannot launch the saved run',async()=>{for(const change of [s=>s.stopRequested=true,s=>s.running.runId='replacement']){const state={running:{type:'lightning',status:'waiting',runId:'R'}};let starts=0;const ctx=vm.createContext({runnerReady:Promise.resolve(),activeLightningRunId:'',getState:async()=>structuredClone(state),updateState:async fn=>{change(state);fn(state);return structuredClone(state);},runLightning:async()=>{starts++;},checkCommentSettleFollowup:async()=>{},logError(){}});vm.runInContext(functions('  async function resumeWaitingLightningComments()','  const shopItemCache = {};')+';this.resume=resumeWaitingLightningComments;',ctx);await ctx.resume();assert.equal(starts,0);assert.equal(ctx.activeLightningRunId,'');}});
