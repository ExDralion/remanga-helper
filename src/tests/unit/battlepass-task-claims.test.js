const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(__dirname + '/../../tasks.js', 'utf8');

function fixture(options = {}) {
  const rows = [1, 2, 3].map(id => ({ id, name: `Task ${id}`, progress: 1, goal: 1, claimed: false, reward: 100 }));
  const calls = [], gets = [];
  let token = 'account-a';
  const smb = {
    activeAccountId: 7, flattenTasks: content => content?.daily || [], sleep: async () => {},
    apiGet: async path => {
      gets.push(path);
      if (options.readFailure && gets.length > 1) throw Error('GET unavailable');
      return { content: { daily: structuredClone(rows) } };
    },
    claimTask: async id => {
      calls.push(id);
      await options.beforeClaim?.(id);
      if (options.failed?.includes(id)) throw Error('HTTP 503');
      if (!options.unconfirmed?.includes(id)) rows.find(row => row.id === id).claimed = true;
      if (options.switchOn === id) token = 'account-b';
      if (options.lost?.includes(id)) throw Error('Response lost');
      return options.emptyReply ? {} : { content: { daily: structuredClone(rows) } };
    }
  };
  const c = vm.createContext({ smb, ReMangaApi: { documentToken: () => token },
    buildStateFromPayloads: payload => ({ tasks: payload.content.daily,
      readyTasks: payload.content.daily.filter(t => !t.claimed && t.progress >= t.goal) })
  });
  const start = source.indexOf('  let readyTaskClaimPromise = null;');
  const progress = source.indexOf('  async function loadTaskProgress(');
  vm.runInContext(source.slice(start, source.indexOf('  function collectTaskFamily(', start)) +
    source.slice(progress, source.indexOf('  async function waitForTaskUpdate(', progress)) +
    ';this.claim=claimReadyTasks;', c);
  return { c, calls, gets, rows };
}

test('bulk collection uses fresh task flags and confirms all three claims', async () => {
  const x = fixture();
  const r = await x.c.claim();
  assert.deepEqual(x.calls, [1, 2, 3]);
  assert.equal(r.claimed, 3);
  assert.equal(r.failed.length, 0);
  assert.deepEqual(x.gets, ['/api/battlepass/tasks/', '/api/battlepass/tasks/']);
  await x.c.claim();
  assert.deepEqual(x.calls, [1, 2, 3], 'already collected tasks are not sent again');
});

test('one failed claim does not prevent collection of the remaining rewards', async () => {
  const x = fixture({ failed: [1] });
  const r = await x.c.claim();
  assert.deepEqual(x.calls, [1, 2, 3]);
  assert.equal(r.claimed, 2);
  assert.deepEqual(Array.from(r.ready, t => t.id), [2, 3]);
  assert.equal(r.failed[0].task.id, 1);
  assert.match(r.failed[0].error, /503/);
});

test('a lost accepted response is reconciled without replaying the mutation', async () => {
  const x = fixture({ lost: [1] });
  const r = await x.c.claim();
  assert.equal(r.claimed, 3);
  assert.equal(r.failed.length, 0);
  assert.deepEqual(x.calls, [1, 2, 3]);
});

test('an empty success reply is not proof of collection', async () => {
  const x = fixture({ emptyReply: true, unconfirmed: [2] });
  const r = await x.c.claim();
  assert.equal(r.claimed, 2);
  assert.equal(r.failed[0].task.id, 2);
  assert.match(r.failed[0].error, /не подтвердил/);
});

test('confirmed POST task flags survive an unavailable final read', async () => {
  const x = fixture({ readFailure: true });
  const r = await x.c.claim();
  assert.equal(r.claimed, 3);
  assert.equal(r.failed.length, 0);
});

test('no server proof never becomes confirmed EXP when the final read fails', async () => {
  const x = fixture({ emptyReply: true, readFailure: true });
  const r = await x.c.claim();
  assert.equal(r.claimed, 0);
  assert.equal(r.failed.length, 3);
});

test('simultaneous bulk clicks share one collection and release ownership afterward', async () => {
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  const x = fixture({ beforeClaim: id => id === 1 ? gate : undefined });
  const one = x.c.claim(), two = x.c.claim();
  assert.equal(one, two);
  release();
  await Promise.all([one, two]);
  assert.deepEqual(x.calls, [1, 2, 3]);
  assert.equal((await x.c.claim()).claimed, 0);
});

test('account changes stop the batch before another reward can be claimed', async () => {
  const x = fixture({ switchOn: 1 });
  await assert.rejects(x.c.claim(), /Аккаунт сменился/);
  assert.deepEqual(x.calls, [1]);
});
