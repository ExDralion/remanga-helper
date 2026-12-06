const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const backgroundSource = fs.readFileSync(path.join(__dirname, '..', '..', 'background.js'), 'utf8');
const contentSource = fs.readFileSync(path.join(__dirname, '..', '..', 'content.js'), 'utf8');

function renderNormaProgress({plateau=false, comments=0, localDay='2026-10-31', ledgerDay='2026-10-31', login=true, credits=[]}={}) {
  const day='2026-10-31';
  const context=vm.createContext({
    Date:class extends Date {static now(){return Date.parse('2026-10-31T12:00:00Z');}},
    escapeHtml:value=>String(value??''), lightningCheckBusy:false, ReMangaNormaRewards:require('../../norma-rewards'),
    state:{settings:{dailyChaptersTarget:250,commentsCount:10},running:{type:'lightning',status:'running'},
      lightning:{day:localDay,chapterIdsToday:Array.from({length:46},(_,i)=>String(i)),readingPlateau:plateau}},
    lightningStatus:{day:ledgerDay,chaptersToday:40,balance:7700,serverCheckOk:true,
      today:{day,ok:true,giftByType:login?{'28':20}:{},readingEvents:12,readingSum:96,commentEvents:comments,commentSum:comments*15,total:96+comments*15,credits}}
  });
  vm.runInContext(contentSource.slice(contentSource.indexOf('  function normaStatBox('),contentSource.indexOf('  function likesTab()'))+';this.html=chaptersTab();',context);
  return context.html;
}

test('reading progress shows live chapters and billing receipts instead of a misleading zero percentage',()=>{
  const html=renderNormaProgress();
  assert.match(html,/Чтение: 46 гл\. · 12 начисл\. · комментарии 0\/10/);
  assert.match(html,/>В процессе<\/span>/);
  assert.doesNotMatch(html,/Готовность: 0%/);
  assert.match(html,/Ежедневка ещё не выполнена/);
});

test('progress copy cannot complete an unverified reading day or reuse yesterday receipts',()=>{
  assert.match(renderNormaProgress({comments:10}),/Ежедневка ещё не выполнена/);
  assert.match(renderNormaProgress({plateau:true,comments:10}),/✓ Ежедневка выполнена/);
  const fresh=renderNormaProgress({localDay:'2026-10-30',ledgerDay:'2026-10-30',comments:10,plateau:true});
  assert.match(fresh,/Ожидаю награду за вход/);
  assert.match(fresh,/Ежедневка ещё не выполнена/);
  assert.doesNotMatch(fresh,/Чтение: 46/);
});

test('manual norm button can run past the daily lock while both auto runners still stop at completion', () => {
  const manualHandler = contentSource.slice(
    contentSource.indexOf('  async function runLightningAction(mode, options = {})'),
    contentSource.indexOf('\n\n  async function extendNormaReadingAction')
  );
  const runner = backgroundSource.slice(
    backgroundSource.indexOf('  async function runLightning(options = {})'),
    backgroundSource.indexOf('\n\n  function hasRecentReaderDrop')
  );
  const autoRunner = backgroundSource.slice(
    backgroundSource.indexOf('  async function runNormaAutoNow()'),
    backgroundSource.indexOf('  chrome.runtime.onInstalled.addListener(() => { ensureNormaAlarm(); })')
  );

  assert.match(contentSource, /data-action="run-lightning" \$\{busy \|\| !loginRewardConfirmed \? 'disabled' : ''\}/);
  assert.match(manualHandler, /automatic: options\.automatic === true/);
  assert.match(contentSource, /send\('rh_norma_auto_tick'\)/);
  assert.match(runner, /options\.automatic && \(norma\.lockedManual \|\| norma\.normaDone\)/);
  assert.match(autoRunner, /if \(norma\.lockedManual \|\| norma\.normaDone\)/);
});

function loadDayKeys(nowIso) {
  const lightningStart = backgroundSource.indexOf('  function lightningTodayKey()');
  const calendarStart = backgroundSource.indexOf('  function mskCalendarDayKey()', lightningStart);
  const estimateStart = backgroundSource.indexOf('\n\n  //', calendarStart);
  const eventStart = backgroundSource.indexOf('  function mskDayKey(iso)', calendarStart);
  const eventEnd = backgroundSource.indexOf('\n  async function fetchLightningToday', eventStart);
  assert.ok(lightningStart >= 0 && calendarStart > lightningStart && estimateStart > calendarStart);
  assert.ok(eventStart > calendarStart && eventEnd > eventStart);
  const context = { Date: class extends Date { static now() { return Date.parse(nowIso); } } };
  vm.createContext(context);
  vm.runInContext(`
    ${backgroundSource.slice(lightningStart, estimateStart)}
    ${backgroundSource.slice(eventStart, eventEnd)}
    this.keys = { norm: lightningTodayKey, calendar: mskCalendarDayKey, event: mskDayKey };
  `, context);
  return context.keys;
}

test('daily norm date changes exactly at Moscow midnight', () => {
  assert.equal(loadDayKeys('2026-10-01T20:59:59.000Z').norm(), '2026-10-01');
  assert.equal(loadDayKeys('2026-10-01T21:00:00.000Z').norm(), '2026-10-02');
  assert.equal(loadDayKeys('2026-10-02T21:03:00.000Z').norm(), '2026-10-03');
  assert.equal(loadDayKeys('2026-10-02T22:59:59.000Z').norm(), '2026-10-03');
  assert.equal(loadDayKeys('2026-10-02T23:00:00.000Z').norm(), '2026-10-03');
  assert.equal(loadDayKeys('2026-10-01T22:59:59.000Z').calendar(), '2026-10-02');
  assert.equal(loadDayKeys('2026-10-01T22:59:59.000Z').event('2026-10-01T22:59:59Z'), '2026-10-02');
  assert.equal(loadDayKeys('2026-10-01T23:00:00.000Z').event('2026-10-01T23:00:00Z'), '2026-10-02');
  const start = contentSource.indexOf('  function normaDisplayDay(');
  const end = contentSource.indexOf('  function chaptersTab()', start);
  const uiContext = vm.createContext({ Date });
  vm.runInContext(contentSource.slice(start, end) + ';this.day = normaDisplayDay;', uiContext);
  for (const timestamp of ['2026-10-01T20:59:59Z', '2026-10-01T21:00:00Z', '2026-10-01T22:59:59Z', '2026-10-01T23:00:00Z']) {
    assert.equal(uiContext.day(Date.parse(timestamp)), loadDayKeys(timestamp).norm());
  }
  assert.match(contentSource, /const mskToday = normaDisplayDay\(\)/);
});

test('non-reading billing separates gifts from debits and keeps transaction direction', () => {
  const start = backgroundSource.indexOf('  function addLightningPaymentCategory(out, row, amount, category)');
  const end = backgroundSource.indexOf('\n\n  // A reading cap', start);
  assert.ok(start >= 0 && end > start, 'other-payment attribution helper must exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${backgroundSource.slice(start, end)}\nthis.add = addLightningPaymentCategory; this.delta = lightningPaymentDelta;`, context);
  const totals = { giftEvents: 0, giftSum: 0, giftByType: {}, debitEvents: 0, debitSum: 0, debitByType: {} };
  context.add(totals, { type: 4 }, context.delta({ amount: 2000, transaction_type: 2 }), 'debit');
  context.add(totals, { type: 34 }, context.delta({ amount: 200, transaction_type: 1 }), 'gift');
  assert.equal(totals.debitSum, -2000);
  assert.equal(totals.giftSum, 200);
  assert.deepEqual({ ...totals.debitByType }, { 4: -2000 });
  assert.deepEqual({ ...totals.giftByType }, { 34: 200 });
  assert.equal(context.delta({ amount: 2000, transaction_type: 2 }), -2000);
  assert.equal(context.delta({ amount: -50, transaction_type: 1 }), -50);
  assert.equal(context.delta({ amount: 200, transaction_type: 1 }), 200);
  assert.match(contentSource, /giftSum/);
  assert.doesNotMatch(renderNormaProgress({credits:[{t:'2026-10-31T01:00:00Z',ty:2,am:-500}]}), /-500|➖/);
  assert.match(contentSource, /today\.day/);
});

test('daily billing audit filters the current 00:00 MSK norm date and excludes gifts/debits from norm rewards', async () => {
  const day = '2026-10-03';
  const mskDayStart = backgroundSource.indexOf('  function mskDayKey(iso)');
  const fetchStart = backgroundSource.indexOf('  async function fetchLightningToday(state)', mskDayStart);
  const categoryStart = backgroundSource.indexOf('  function addLightningPaymentCategory', fetchStart);
  const capStart = backgroundSource.indexOf('\n\n  // A reading cap', categoryStart);
  assert.ok(mskDayStart >= 0 && fetchStart > mskDayStart && categoryStart > fetchStart && capStart > categoryStart);
  const fixtures = [
    { created_at: '2026-10-02T21:01:00Z', type: 27, amount: 28, transaction_type: 1 },
    { created_at: '2026-10-02T22:02:00Z', type: 26, amount: 15, transaction_type: 1 },
    { created_at: '2026-10-02T23:03:00Z', type: 34, amount: 100, transaction_type: 1 },
    { created_at: '2026-10-02T23:04:00Z', type: 4, amount: 2000, transaction_type: 2 },
    { created_at: '2026-10-02T20:59:59Z', type: 27, amount: 56, transaction_type: 1 },
    { created_at: '2026-10-03T23:00:00Z', type: 26, amount: 15, transaction_type: 1 }
  ];
  const context = {
    LIGHTNING_TYPE_READING: 27,
    LIGHTNING_TYPE_COMMENTS: 26,
    lightningTodayKey: () => day,
    apiGet: async () => ({ content: { results: fixtures, next: null } })
  };
  vm.createContext(context);
  vm.runInContext(`${backgroundSource.slice(mskDayStart, fetchStart)}\n${backgroundSource.slice(fetchStart, categoryStart)}\n${backgroundSource.slice(categoryStart, capStart)}\nthis.fetchToday = fetchLightningToday;`, context);
  const today = await context.fetchToday({});
  assert.equal(today.ok, true);
  assert.equal(today.day, day);
  assert.equal(today.readingEvents, 1);
  assert.equal(today.readingSum, 28);
  assert.equal(today.commentEvents, 1);
  assert.equal(today.commentSum, 15);
  assert.equal(today.giftEvents, 1);
  assert.equal(today.giftSum, 100);
  assert.equal(today.debitEvents, 1);
  assert.equal(today.debitSum, -2000);
  assert.equal(today.creditedTotal, 143);
  assert.equal(today.total, -1857);
});

test('daily billing audit keeps paging through full pages when the API omits its next link', async () => {
  const mskDayStart = backgroundSource.indexOf('  function mskDayKey(iso)');
  const fetchStart = backgroundSource.indexOf('  async function fetchLightningToday(state)', mskDayStart);
  const categoryStart = backgroundSource.indexOf('  function addLightningPaymentCategory', fetchStart);
  const capStart = backgroundSource.indexOf('\n\n  // A reading cap', categoryStart);
  const current = { created_at: '2026-10-02T23:10:00Z', type: 27, amount: 2, transaction_type: 1 };
  const previous = { created_at: '2026-10-02T20:59:00Z', type: 27, amount: 2, transaction_type: 1 };
  const pages = [Array.from({ length: 50 }, () => current), [current, previous]];
  let calls = 0;
  const context = {
    LIGHTNING_TYPE_READING: 27,
    LIGHTNING_TYPE_COMMENTS: 26,
    lightningTodayKey: () => '2026-10-03',
    apiGet: async url => ({ content: { results: pages[Number(url.match(/page=(\d+)/)?.[1]) - 1] || [] } })
  };
  vm.createContext(context);
  const originalApiGet = context.apiGet;
  context.apiGet = async (...args) => { calls += 1; return originalApiGet(...args); };
  vm.runInContext(`${backgroundSource.slice(mskDayStart, fetchStart)}\n${backgroundSource.slice(fetchStart, categoryStart)}\n${backgroundSource.slice(categoryStart, capStart)}\nthis.fetchToday = fetchLightningToday;`, context);
  const today = await context.fetchToday({});
  assert.equal(today.ok, true);
  assert.equal(calls, 2);
  assert.equal(today.readingEvents, 51);
  assert.equal(today.readingSum, 102);
});

function loadLedgerReconciler() {
  const start = backgroundSource.indexOf('  function reconcileLightningLedger(state, today)');
  const end = backgroundSource.indexOf('\n  let lightningMultCache', start);
  assert.ok(start >= 0 && end > start, 'ledger reconciler must exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`
    function ensureLightningDay(state) { return state.lightning; }
    function normalizeSettings(settings) { return { commentsCount: 10, ...(settings || {}) }; }
    function clearUnconfirmedReadingPlateau() { return false; }
    ${backgroundSource.slice(start, end)}
    this.reconcile = reconcileLightningLedger;
  `, context);
  return context.reconcile;
}

function loadCompletionProofSync(syncedProof = null) {
  const start = backgroundSource.indexOf('  async function syncNormaCompletionProof(state, today)');
  const end = backgroundSource.indexOf('\n  let lightningMultCache', start);
  assert.ok(start >= 0 && end > start, 'completion proof sync must exist');
  const context = {
    NORMA_PROOF_SYNC_KEY: 'rh-norma-completion-proof-v1',
    chrome: { storage: { sync: {
      async get() { return { 'rh-norma-completion-proof-v1': syncedProof }; },
      async set() {}
    } } }
  };
  vm.createContext(context);
  vm.runInContext(`
    function ensureLightningDay(state) { return state.lightning; }
    function lightningTodayKey() { return '2026-09-02'; }
    function hasTodayReadingReward(today) { return Boolean(today?.ok) && Number(today.readingEvents || 0) > 0; }
    ${backgroundSource.slice(start, end)}
    this.syncProof = syncNormaCompletionProof;
  `, context);
  return context.syncProof;
}

function loadNormaFlags() {
  const start = backgroundSource.indexOf('  function normaFlags(settings, lt, chaptersToday, today = null)');
  const end = backgroundSource.indexOf('\n\n  async function getNormaStatus()', start);
  assert.ok(start >= 0 && end > start, 'norma flag policy must exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`
    const READING_HARD_LIMIT = 400;
    function effectiveReadingTarget(settings, lt) {
      const base = Math.max(0, Math.min(Number(settings.dailyChaptersTarget || 0), READING_HARD_LIMIT));
      const extended = Number(lt?.readingSafetyTarget || 0);
      return Math.max(base, Math.min(READING_HARD_LIMIT, extended || base));
    }
    function hasTodayReadingReward(today) {
      return Boolean(today?.ok) && Number(today.readingEvents || 0) > 0;
    }
    ${backgroundSource.slice(start, end)}
    this.normaFlags = normaFlags;
  `, context);
  return context.normaFlags;
}

test('only a verified positive login reward for this norm day unlocks execution',()=>{
  const flags=loadNormaFlags(),lt={day:'2026-11-13'};
  const ledger={day:lt.day,ok:true,giftByType:{'28':47}};
  const unlocked=()=>flags({dailyChaptersTarget:250,commentsCount:10},lt,0,ledger).loginRewardConfirmed;
  assert.equal(unlocked(),true);
  ledger.day='2026-11-12';assert.equal(unlocked(),false);
  ledger.day=lt.day;ledger.ok=false;assert.equal(unlocked(),false);
  ledger.ok=true;ledger.giftByType={'34':100,'28':0};assert.equal(unlocked(),false);
  ledger.giftByType={'28':-20};assert.equal(unlocked(),false);
  assert.equal(flags({},lt,0,null).loginRewardConfirmed,false);
});

test('norm UI waits for login and all execution buttons unlock on its receipt',()=>{
  const waiting=renderNormaProgress({login:false});
  assert.match(waiting,/Ожидаю награду за вход/);
  for(const action of ['run-lightning','run-comments','run-chapters']){
    assert.match(waiting,new RegExp(`data-action="${action}" disabled`));
  }
  // This fixture has an active run; stop remains available while starts are disabled.
  assert.match(waiting,/data-action="stop" >Стоп/);
});

test('auto norm keeps polling without a login receipt and starts after confirmation',async()=>{
  let confirmed=false,launched=0,marked=0;
  const context=vm.createContext({runnerReady:Promise.resolve(),normaAutoBgRunning:false,
    isNormaAutoBgOn:async()=>true,getState:async()=>({}),clearNormaAlarm(){throw Error('must keep checking');},
    getNormaStatus:async()=>({loginRewardConfirmed:confirmed}),
    runLightning:async()=>{launched++;},markNormaBackgroundDone:async()=>{marked++;},
    updateState:async()=>{throw Error('unexpected failure');}});
  const start=backgroundSource.indexOf('  async function runNormaAutoNow()');
  const end=backgroundSource.indexOf('  chrome.runtime.onInstalled.addListener',start);
  vm.runInContext(backgroundSource.slice(start,end)+';this.tick=runNormaAutoNow;',context);
  await context.tick();await context.tick();assert.equal(launched,0);assert.equal(marked,0);
  confirmed=true;await context.tick();assert.equal(launched,1);assert.equal(marked,0);
});

test('manual and resumed runs stop before chapters or comments without a current login receipt',async()=>{
  for(const confirmed of [false,true]) {
    const state={lightning:{readingProtocolVersion:3,userId:7},running:{runId:'test'}};
    let enteredExecution=false;
    const context=vm.createContext({activeLightningRunId:'',getState:async()=>state,
      ensureLightningDay:s=>s.lightning,lightningTodayKey:()=> '2026-11-13',
      getNormaStatus:async()=>({loginRewardConfirmed:confirmed,today:{day:confirmed?'2026-11-12':'2026-11-13'}}),
      updateState:async fn=>fn(state),pushLog:(_s,_type,text)=>{state.message=text;},
      runLightningChapters:async()=>{enteredExecution=true;},runLightningComments:async()=>{enteredExecution=true;}});
    const start=backgroundSource.indexOf('  async function runLightning(options = {})');
    const end=backgroundSource.indexOf('  function hasRecentReaderDrop',start);
    vm.runInContext(backgroundSource.slice(start,end)+';this.run=runLightning;',context);
    await context.run({claimed:true,runId:'test'});
    assert.equal(enteredExecution,false);assert.equal(state.running,null);
    assert.match(state.message,/Ожидаю награду за вход/);
  }
});

test('daily status restores accepted comments from the durable server ledger', () => {
  const reconcile = loadLedgerReconciler();
  const state = {
    lightning: { commentsDone: 11 },
    running: { type: 'lightning', phase: 'comments', done: 8, total: 10 }
  };
  const result = reconcile(state, { ok: true, readingEvents: 19, commentEvents: 10 });

  assert.equal(result.commentsDone, 10);
  assert.equal(result.serverReadingEvents, 19);
  assert.equal(result.serverCommentEvents, 10);
  assert.equal(result.serverCheckOk, true);
  assert.ok(result.serverVerifiedAt > 0);
  assert.equal(state.running.done, 10);
});

test('a failed server check is shown as unverified instead of a false completion', () => {
  const reconcile = loadLedgerReconciler();
  const state = { lightning: { commentsDone: 10, serverVerifiedAt: 123 } };
  const result = reconcile(state, { ok: false });

  assert.equal(result.serverCheckOk, false);
  assert.equal(result.serverVerifiedAt, 0);
  assert.equal(result.commentsDone, 10);
});

test('comment receipts are idempotent when billing refresh races the local acknowledgement', () => {
  const start = backgroundSource.indexOf('  function boundedNormCommentProgress(');
  const end = backgroundSource.indexOf('\n\n  async function runLightningComments', start);
  assert.ok(start >= 0 && end > start, 'bounded comment progress helper must exist');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${backgroundSource.slice(start, end)}\nthis.count = boundedNormCommentProgress;`, context);

  assert.equal(context.count(9, 9, 10, 10), 10);
  assert.equal(context.count(10, 10, 10, 10), 10);
  assert.equal(context.count(8, 9, 10, 8), 9);
  assert.equal(context.count(11, 12, 10, 10), 10);
});

test('daily tab exposes a manual server check and its latest verification time', () => {
  assert.match(contentSource, /data-action="norma-check"/);
  assert.match(contentSource, /serverVerifiedAt/);
  assert.match(contentSource, /Ежедневка выполнена/);
  assert.match(contentSource, /refreshLightningStatus\(true\)/);
});

test('live status computes server flags before checking whether a waiting comment run is complete', () => {
  const start = backgroundSource.indexOf('  async function buildLightningStatus(');
  const end = backgroundSource.indexOf('\n\n  async function beginLightningRun', start);
  const source = backgroundSource.slice(start, end);
  const flags = source.indexOf('const flags = normaFlags(settings, lt, chaptersToday, today);');
  const waiting = source.indexOf('const waitingRun = state.running;');
  assert.ok(start >= 0 && end > start, 'status builder must exist');
  assert.ok(flags >= 0 && waiting > flags, 'server flags must exist before the completion check');
});

test('the reading safety ceiling never masquerades as a completed daily norm', () => {
  const normaFlags = loadNormaFlags();
  const flags = normaFlags(
    { dailyChaptersTarget: 250, commentsCount: 10 },
    { commentsDone: 10, readingSafetyReached: true, readingPlateau: false, lightningCapReached: false },
    250,
    { ok: true, readingEvents: 0, readingSum: 0 }
  );

  assert.equal(flags.readingSafetyReached, true);
  assert.equal(flags.chaptersOk, false);
  assert.equal(flags.commentsOk, false);
  assert.equal(flags.normaDone, false);
  assert.match(backgroundSource, /const chaptersOk = capReached \|\| chaptersTarget <= 0;/);
});

test('manual safety extension reopens reading below the raised cap without marking it complete', () => {
  const normaFlags = loadNormaFlags();
  const flags = normaFlags(
    { dailyChaptersTarget: 250, commentsCount: 10 },
    { commentsDone: 8, readingSafetyTarget: 350, readingSafetyReached: false,
      readingPlateau: false, lightningCapReached: false },
    250,
    { ok: true, readingEvents: 32, readingSum: 32, commentEvents: 8 }
  );

  assert.equal(flags.chaptersTarget, 350);
  assert.equal(flags.readingSafetyReached, false);
  assert.equal(flags.chaptersOk, false);
  assert.equal(flags.normaDone, false);
  assert.match(contentSource, /data-action="norma-reading-extend"/);
});

test('an uncredited final comment stays in verification until billing confirms it', () => {
  const start = backgroundSource.indexOf('  async function runLightning(options = {})');
  const end = backgroundSource.indexOf('\n\n  function hasRecentReaderDrop', start);
  const source = backgroundSource.slice(start, end);
  assert.ok(start >= 0 && end > start, 'daily norm runner must exist');
  assert.match(source, /Number\(norma\.commentsDone \|\| 0\) < Number\(norma\.commentsTarget \|\| 0\)/);
  assert.match(source, /waitForCommentSettlement\(settledState, expectedSettlement\)/);
  assert.match(source, /phase = 'comments-settlement'/);
  assert.match(source, /Жду серверное начисление комментариев/);
  // Прогон обязан иметь cap ожидания и не зависать, когда сервер не подтверждает.
  assert.match(source, /SETTLEMENT_MAX_WAIT_MS/);
  assert.match(source, /Наступил новый день/);
  assert.match(source, /Сервер не подтвердил начисления комментариев за/);
  // Фоновая дозачёт-сверка: закрытый прогон не оставляет день «недобитым».
  assert.match(source, /scheduleCommentSettleFollowup\(fLocal, fServer\)/);
  assert.match(backgroundSource, /commentSettleFollowup/);
  assert.match(backgroundSource, /Сверка догнала сервер/);
  assert.match(backgroundSource, /COMMENT_SETTLE_FOLLOWUP_MAX_MS/);
  assert.match(backgroundSource, /async function checkCommentSettleFollowup/);
  assert.match(backgroundSource, /norma\.readingSafetyReached && \(norma\.commentsOk\s*\|\|\s*Number\(norma\.commentsDone/);
});

test('reading completes only when today billing and a real plateau agree', () => {
  const normaFlags = loadNormaFlags();
  const confirmed = normaFlags(
    { dailyChaptersTarget: 250, commentsCount: 10 },
    { commentsDone: 10, readingSafetyReached: false, readingPlateau: true, lightningCapReached: true },
    83,
    { ok: true, readingEvents: 20, readingSum: 280, commentEvents: 10 }
  );
  const staleLocalPlateau = normaFlags(
    { dailyChaptersTarget: 250, commentsCount: 10 },
    { commentsDone: 10, readingSafetyReached: false, readingPlateau: true, lightningCapReached: true },
    83,
    { ok: true, readingEvents: 0, readingSum: 0, commentEvents: 10 }
  );

  assert.equal(confirmed.chaptersOk, true);
  assert.equal(confirmed.normaDone, true);
  assert.equal(staleLocalPlateau.chaptersOk, false);
  assert.equal(staleLocalPlateau.normaDone, false);
});

test('live partial billing (32 reading lightning and 9 of 10 comments) is explicitly incomplete', () => {
  const normaFlags = loadNormaFlags();
  const flags = normaFlags(
    { dailyChaptersTarget: 250, commentsCount: 10 },
    { commentsDone: 9, readingSafetyReached: false, readingPlateau: false, lightningCapReached: false },
    0,
    { ok: true, readingEvents: 4, readingSum: 32, commentEvents: 9, commentSum: 135 }
  );

  assert.equal(flags.chaptersOk, false);
  assert.equal(flags.commentsOk, false);
  assert.equal(flags.normaDone, false);
  assert.match(contentSource, /чтение — \$\{readingCompletionText\}/);
});

test('a completion proof synchronizes only after matching the same account, day and billing totals', async () => {
  const proof = { userId: 1001, day: '2026-09-02', readingEvents: 40, readingSum: 560, verifiedAt: 50 };
  const syncProof = loadCompletionProofSync(proof);
  const state = { lightning: { userId: 1001, readingPlateau: false, lightningCapReached: false } };
  await syncProof(state, { ok: true, readingEvents: 40, readingSum: 560 });
  assert.equal(state.lightning.readingPlateau, true);
  assert.equal(state.lightning.lightningCapReached, true);
  assert.equal(state.lightning.completionProofSource, 'profile-sync');

  const wrongAccount = { lightning: { userId: 999, readingPlateau: false, lightningCapReached: false } };
  await syncProof(wrongAccount, { ok: true, readingEvents: 80, readingSum: 1000 });
  assert.equal(wrongAccount.lightning.readingPlateau, false);
});
