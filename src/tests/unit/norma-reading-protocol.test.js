const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../background.js'), 'utf8');

test('Stop retains a live old runner until it acknowledges cancellation', () => {
  const start = source.indexOf('  function normalizeRunningState(');
  const end = source.indexOf('  function trimArray(', start);
  const context = vm.createContext({ activeLightningRunId: 'live', readingActive: false });
  vm.runInContext(source.slice(start, end) + ';globalThis.normalise=normalizeRunningState;', context);
  const running = { type: 'lightning', runId: 'live', startedAt: Date.now() - 600000, status: 'stopping', stoppingAt: Date.now() };
  assert.equal(context.normalise(running, {}), running);
  const stale = { ...running, runId: 'old', stoppingAt: Date.now() - 60000 };
  assert.equal(context.normalise(stale, {}), null);
});

test('daily read delegates the resolved chapter and account to the native contract', async () => {
  const calls = [];
  const start = source.indexOf('  async function submitChapterViewLight(');
  const end = source.indexOf('  async function lightningSleepInterruptible(', start);
  const context = vm.createContext({ getNormReaderDevice: async () => 'device123', ensureLightningDay: s => s.lightning,
    normaNative: { read: async (body) => { calls.push(JSON.stringify(body)); return { ok: true }; } } });
  vm.runInContext(source.slice(start, end) + ';globalThis.read=submitChapterViewLight;', context);
  await context.read({ id: 15, titleId: 20 }, { lightning: { userId: 3 } });
  assert.deepEqual(calls, ['{"chapterId":15,"titleId":20,"device":"device123","accountId":3,"checkpointIntervalMs":1600}']);
  await context.read({id:15,titleId:20},{lightning:{userId:3,nativeCheckpointMs:3200}});
  assert.equal(JSON.parse(calls[1]).checkpointIntervalMs,3200,'a fallback stored for this account must reach the reader');
  await context.read({id:15,titleId:20},{lightning:{day:'today',userId:3,nativeZeroWaitEvidence:{day:'today',accountId:3,readingEventsGained:2}}});
  assert.equal(JSON.parse(calls[2]).checkpointIntervalMs,0);assert.equal(JSON.parse(calls[2]).completionDelayMs,0);
  await context.read({id:15,titleId:20},{lightning:{day:'today',userId:4,nativeZeroWaitEvidence:{day:'today',accountId:3,readingEventsGained:2}}});
  assert.equal(JSON.parse(calls[3]).checkpointIntervalMs,1600,'another account cannot inherit confirmed fast mode');
  const calibration={protocol:3,accountId:3,day:'yesterday',readingEventsGained:2};
  await context.read({id:15,titleId:20},{lightning:{day:'tomorrow',userId:3},normaReadingPaces:{'3':calibration}});
  assert.equal(JSON.parse(calls[4]).checkpointIntervalMs,0,'confirmed account calibration survives a new norm day');
  await context.read({id:15,titleId:20},{lightning:{day:'tomorrow',userId:3,nativeCheckpointMs:3200},normaReadingPaces:{'3':calibration}});
  assert.equal(JSON.parse(calls[5]).checkpointIntervalMs,3200,'server-credit fallback overrides the saved fast calibration');
});

test('protocol upgrade archives unconfirmed view-only receipts and preserves comment progress', () => {
  const start = source.indexOf('  function upgradeLightningReadingProtocol(');
  const end = source.indexOf('  function reconcileLightningLedger(', start);
  const context = vm.createContext({ ensureLightningDay: state => state.lightning, hasTodayReadingReward: today => today.readingEvents > 0, pushLog() {} });
  vm.runInContext(source.slice(start, end) + ';globalThis.upgrade=upgradeLightningReadingProtocol;', context);
  const state = { lightning: { chapterIdsToday: ['1', '2'], chaptersBaseline: 100, readingSafetyReached: true, commentsDone: 1 } };
  assert.equal(context.upgrade(state, { ok: false }), false);
  assert.equal(state.lightning.readingProtocolVersion, undefined);
  assert.equal(context.upgrade(state, { ok: true, readingEvents: 0 }), true);
  assert.equal(state.lightning.readingProtocolVersion, 3);
  assert.deepEqual(Array.from(state.lightning.legacyViewedChapterIdsToday), ['1', '2']);
  assert.equal(state.lightning.chapterIdsToday.length, 0);
  assert.equal(state.lightning.chaptersBaseline, null);
  assert.equal(state.lightning.readingSafetyReached, false);
  assert.equal(state.lightning.commentsDone, 1);
  const credited = { lightning: { chapterIdsToday: ['3'], readingPlateau: true } };
  context.upgrade(credited, { ok: true, readingEvents: 20 });
  assert.equal(credited.lightning.chapterIdsToday.length, 1);
  assert.equal(credited.lightning.readingPlateau, true);
});

test('Stop cancels catalogue planning at the next progress checkpoint', async () => {
  let stopped = false;
  const start = source.indexOf('  async function collectLightningChapters(');
  const end = source.indexOf('  async function restoreNormaCreditAlarms()', start);
  const context = vm.createContext({ getState: async () => ({ stopRequested: stopped }),
    sequentialReading: { plan: async (_state, options) => { stopped = true; await options.onProgress({ phase: 'chapters' }); throw Error('continued searching'); } } });
  vm.runInContext(source.slice(start, end) + ';globalThis.plan=collectLightningChapters;', context);
  await assert.rejects(context.plan(10, {}, {}, {}), /Подбор глав остановлен/);
});

test('canonical date-prefixed title slugs survive parsing while path traversal is rejected', () => {
  const start = source.indexOf('  function parseTitleDirs(');
  const end = source.indexOf('  function normalizeText(', start);
  const context = vm.createContext({ parseList: value => value.split('\n') });
  vm.runInContext(source.slice(start, end) + ';globalThis.parse=parseTitleDirs;', context);
  assert.deepEqual(Array.from(context.parse('https://remanga.org/manga/%3C29.04.2026%3Ehoney_/123?page=1\n<29.04.2026>honey_')), ['<29.04.2026>honey_']);
  assert.deepEqual(Array.from(context.parse('../foo\n%2fapi\n..\nvalid-title')), ['valid-title']);
});

test('comments resolve a chapter from this account and never fall back to a text-only POST', async () => {
  const calls = [], state = { lightning: { userId: 3, chapterIdsToday: [10, 11, 12], commentsDone: 1 } };
  const start = source.indexOf('  async function submitComment(');
  const end = source.indexOf('  async function deleteComment(', start);
  const context = vm.createContext({
    ensureLightningDay: s => s.lightning, getProfileChaptersRead: async () => ({ userId: 3 }),
    normaNative: { comment: async (text, ctx) => { calls.push({ text, chapterId: ctx.chapterId, accountId: ctx.accountId }); } },
    apiGet: async () => ({ results: [{ chapter: { id: 99 } }] })
  });
  vm.runInContext(source.slice(start, end) + ';globalThis.comment=submitComment;', context);
  await context.comment('интересно', state);
  assert.deepEqual(calls[0], { text: 'интересно', chapterId: 11, accountId: 3 });
  state.lightning.chapterIdsToday = [];
  await context.comment('интересно', state); assert.equal(calls[1].chapterId, 99);
  state.lightning.userId = 4;
  await assert.rejects(context.comment('интересно', state), /Аккаунт комментария изменился/);
  assert.equal(calls.length, 2);
});

test('an explicit free chapter keeps its historical price without becoming locked', () => {
  const start = source.indexOf('  function isLockedChapter(');
  const end = source.indexOf('  function isViewedChapter(', start);
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, end) + ';globalThis.locked=isLockedChapter;', context);
  assert.equal(context.locked({ is_paid: false, purchase_type: 1, price: '20.00' }), false);
  assert.equal(context.locked({ is_paid: true, purchase_type: 3, price: '20.00' }), true);
  assert.equal(context.locked({ purchase_type: 3, price: '20.00' }), true);
  assert.equal(context.locked({ price: '20.00' }), true);
  assert.equal(context.locked({ is_paid: true, is_bought: true, price: '20.00' }), false);
});


function commentPolicyFixture({ accepted = [10,11,12], reject = null, targets = {10:{titleId:5},11:{titleId:5},12:{titleId:5},99:{titleId:9}} }={}) {
 const state={lightning:{userId:3,chapterIdsToday:accepted,commentsDone:1}},calls=[],logs=[];
 const context=vm.createContext({
  ensureLightningDay:s=>s.lightning,getProfileChaptersRead:async()=>({userId:3}),
  chrome:{storage:{local:{get:async()=>({'rh-reading-queue-v1':{'3':{targets}}})}}},
  apiGet:async()=>({results:[{chapter:{id:99},title:{id:9}}]}),
  normaNative:{comment:async(_text,ctx)=>{calls.push(ctx.chapterId);if(reject)await reject(ctx.chapterId);return{id:123};}},
  updateState:async edit=>{edit(state);return state;},pushLog:(_s,_type,message)=>logs.push(message)
 });
 const start=source.indexOf('  async function submitComment('),end=source.indexOf('  async function deleteComment(',start);
 vm.runInContext(source.slice(start,end)+';globalThis.comment=submitComment;',context);
 return{state,calls,logs,run:()=>context.comment('интересно',state)};
}

test('disabled comments exclude the entire known title and immediately use an eligible history chapter',async()=>{
 const x=commentPolicyFixture({reject:async id=>{if(id!==99)throw Object.assign(Error('Коментарии под тайтлом отключены (HTTP 400)'),{status:400});}});
 assert.equal((await x.run()).id,123);assert.deepEqual(x.calls,[11,99]);
 assert.deepEqual(Array.from(x.state.lightning.commentBlockedTitleIds),[5]);
 await x.run();assert.deepEqual(x.calls,[11,99,99],'later attempts skip all chapters of the blocked title');
});

test('an uncertain comment error is never retried on another chapter',async()=>{
 const x=commentPolicyFixture({reject:async()=>{throw Error('network timed out');}});
 await assert.rejects(x.run(),/timed out/);assert.deepEqual(x.calls,[11]);
 assert.equal(x.state.lightning.commentBlockedTitleIds,undefined);
});

test('other validation errors do not classify a title as comment-disabled',async()=>{
 const x=commentPolicyFixture({reject:async()=>{throw Object.assign(Error('Текст слишком короткий (HTTP 400)'),{status:400});}});
 await assert.rejects(x.run(),/короткий/);assert.deepEqual(x.calls,[11]);
 assert.equal(x.state.lightning.commentBlockedTitleIds,undefined);
});

test('comment rejection fallback is bounded even when no eligible title can be found',async()=>{
 const x=commentPolicyFixture({accepted:Array.from({length:30},(_,i)=>i+1),targets:{},reject:async()=>{throw Object.assign(Error('Комментарии отключены (HTTP 400)'),{status:400});}});
 await assert.rejects(x.run(),/Не найдена/);assert.equal(x.calls.length,5);
});

test('nested native validation errors retain the actual server reason',()=>{
 const start=source.indexOf('  function extractApiMessage('),end=source.indexOf('  async function scanPayloadSignals(',start);
 const ctx=vm.createContext({});vm.runInContext(source.slice(start,end)+';globalThis.message=extractApiMessage;',ctx);
 assert.equal(ctx.message({detail:{progress:[{message:'Убедитесь, что это значение меньше либо равно 100.',code:'max_value'}]}}),'Убедитесь, что это значение меньше либо равно 100.');
 assert.equal(ctx.message({detail:{non_field_errors:[{message:'Коментарии под тайтлом отключены',code:'invalid'}]}}),'Коментарии под тайтлом отключены');
});
