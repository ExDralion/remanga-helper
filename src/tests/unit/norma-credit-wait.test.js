const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../background.js'), 'utf8');

test('a verified zero earns zero; forecasts, gifts and balance changes are not daily-norm income', () => {
  const start = source.indexOf('  function lightningVerifiedEarnings(');
  const end = source.indexOf('  function ensureLightningDay(', start);
  const context = vm.createContext({});
  vm.runInContext(source.slice(start, end) + ';globalThis.earn=lightningVerifiedEarnings;', context);
  assert.equal(context.earn({ ok: true, readingSum: 0, commentSum: 0, giftSum: 2000 }), 0);
  assert.equal(context.earn({ ok: true, readingSum: 8, commentSum: 150, giftSum: 500 }), 158);
  assert.equal(context.earn({ ok: false }), null);
});

test('zero-credit verification waits without sending more actions and resumes only after proof', async () => {
  const state = { settings: {}, lightning: { day: '2026-10-29', userId: 1, chapterIdsToday: [] } };
  let ledger = { ok: true, readingEvents: 0 }, resumed = 0;
  const alarms = [];
  const context = vm.createContext({
    LIGHTNING_READING_ALARM: 'reading-credit', getState: async () => state,
    ensureLightningDay: state => state.lightning, updateState: async fn => fn(state), pushLog() {},
    getProfileChaptersRead: async () => ({ userId: 1 }), fetchLightningToday: async () => ledger,
    hasTodayReadingReward: today => today?.ok && today.readingEvents > 0,
    reconcileLightningLedger() {}, normalizeSettings: value => value, normaFlags: () => ({ normaDone: false }),
    runLightning: async () => { resumed++; }, logError() {},
    chrome: { alarms: { create: async (name, options) => alarms.push({ name, ...options }), clear: async name => alarms.push({ clear: name }) } }
  });
  const start = source.indexOf('  async function pauseReadingForCredit(');
  const end = source.indexOf('  async function runLightningChapters(', start);
  vm.runInContext(source.slice(start, end) + ';globalThis.pause=pauseReadingForCredit;globalThis.check=checkReadingCredit;', context);
  await context.pause(40);
  assert.equal(state.lightning.readingCreditPending.chapters, 40);
  assert.equal(state.lightning.readingPlateau, undefined);
  await context.check(); assert.equal(resumed, 0);
  assert.ok(alarms.at(-1).when > Date.now());
  ledger = { ok: true, readingEvents: 1 };
  await context.check(); assert.equal(resumed, 1);
  assert.equal(state.lightning.readingCreditPending, undefined);
  await context.pause(40); ledger = { ok: true, readingEvents: 0 };
  state.lightning.readingCreditPending.startedAt = Date.now() - 46 * 60000;
  await context.check();
  assert.equal(state.lightning.readingCreditPending.expired, true);
  assert.equal(resumed, 1);
  assert.equal(alarms.at(-1).clear, 'reading-credit');
});

test('late comment receipts close the norm only when reading is proven for the same account', async () => {
  const state = { settings: {}, lightning: { userId: 1, chapterIdsToday: [],
    commentSettleFollowup: { accountId: 1, day: '2026-10-29', target: 10 } } };
  let accountId = 1, readingDone = false, marked = 0;
  const logs = [];
  const context = vm.createContext({
    getState: async () => state, lightningTodayKey: () => '2026-10-29',
    getProfileChaptersRead: async () => ({ userId: accountId }),
    fetchLightningBalance: async () => 6000,
    fetchLightningToday: async () => ({ ok: true, commentEvents: 10 }),
    updateState: async fn => fn(state), ensureLightningDay: value => value.lightning,
    reconcileLightningLedger: (value, ledger) => { value.lightning.serverCommentEvents = ledger.commentEvents; },
    normalizeSettings: value => value, normaFlags: () => ({ normaDone: readingDone }),
    accrueLightningEarned() {}, pushLog: (_state, _type, text) => logs.push(text),
    markNormaBackgroundDone: async () => { marked++; }
  });
  const start = source.indexOf('  async function checkCommentSettleFollowup()');
  const end = source.indexOf('  async function scheduleCommentSettleFollowup(', start);
  vm.runInContext(source.slice(start, end) + ';globalThis.check=checkCommentSettleFollowup;', context);
  const followup = () => { state.lightning.commentSettleFollowup = { accountId: 1, day: '2026-10-29', target: 10 }; };
  await context.check();
  assert.equal(marked, 0);
  assert.match(logs.at(-1), /норма не выполнена/);
  assert.equal(state.lightning.commentSettleFollowup, undefined);
  followup(); readingDone = true;
  await context.check(); assert.equal(marked, 1);
  followup(); accountId = 2;
  await context.check(); assert.equal(marked, 1);
  assert.equal(state.lightning.commentSettleFollowup, undefined);
});

test('worker restart restores pending credit alarms without replacing a resumed comment runner', async () => {
  const when = Date.now() + 60000;
  const state = { lightning: { day: '2026-10-29', userId: 1,
    readingCreditPending: { day: '2026-10-29', accountId: 1, nextCheckAt: when },
    commentSettleFollowup: { day: '2026-10-29', accountId: 1, checkedAt: when } } };
  const alarms = [];
  const context = vm.createContext({ getState: async () => state, ensureLightningDay: s => s.lightning,
    LIGHTNING_READING_ALARM: 'reading', LIGHTNING_COMMENT_ALARM: 'comments', COMMENT_SETTLE_FOLLOWUP_STEP_MS: 180000,
    chrome: { alarms: { create: async (name, options) => alarms.push({ name, ...options }) } } });
  const start = source.indexOf('  async function restoreNormaCreditAlarms()');
  const end = source.indexOf('  async function pauseReadingForCredit(', start);
  vm.runInContext(source.slice(start, end) + ';globalThis.restore=restoreNormaCreditAlarms;', context);
  await context.restore();
  assert.deepEqual(alarms, [{ name: 'reading', when }, { name: 'comments', when: when + 180000 }]);
  alarms.length = 0; state.resumeRun = { type: 'lightning' };
  await context.restore(); assert.deepEqual(alarms, [{ name: 'reading', when }]);
  alarms.length = 0; state.lightning.readingCreditPending.expired = true;
  await context.restore(); assert.equal(alarms.length, 0);
});

test('Stop removes deferred verification receipts so a restart cannot rearm them', async () => {
  const state = { lightning: { readingCreditPending: {}, commentSettleFollowup: {} }, resumeRun: {} };
  const alarms = [];
  const context = vm.createContext({ RESUME_ALARM: 'resume', LIGHTNING_RUN_ALARM: 'runner', LIGHTNING_COMMENT_ALARM: 'comments', LIGHTNING_READING_ALARM: 'reading',
    updateState: async fn => fn(state), pushLog() {}, chrome: { alarms: { clear: async name => alarms.push(name) } } });
  const start = source.indexOf('  async function requestStop()');
  const end = source.indexOf('  async function logInfo(', start);
  vm.runInContext(source.slice(start, end) + ';globalThis.stop=requestStop;', context);
  await context.stop();
  assert.deepEqual(alarms, ['resume', 'runner', 'comments', 'reading']);
  assert.equal(state.lightning.readingCreditPending, undefined);
  assert.equal(state.lightning.commentSettleFollowup, undefined);
  assert.equal(state.resumeRun, null);
});

test('settling accepted comments displays receipt verification instead of 100 percent', () => {
  const content = fs.readFileSync(path.join(__dirname, '../../content.js'), 'utf8');
  const context = vm.createContext({ state: { settings: { commentsCount: 10 } } });
  const start = content.indexOf('  function normaRunProgress(');
  const end = content.indexOf('  function statusOverview()', start);
  vm.runInContext(content.slice(start, end) + ';globalThis.progress=normaRunProgress;', context);
  const value = context.progress({ phase: 'comments-settlement', done: 10, total: 10, current: 'Billing 0/10' });
  assert.equal(value.pct, null);
  assert.match(value.label, /сверка начислений комментариев 0\/10/);
});
