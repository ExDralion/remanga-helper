const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const runtime = require('../../runtime-core');
function setup({ viewed = false, respond = null } = {}) {
  const data = {};
  const storage = { async get(k) { return structuredClone({ [k]: data[k] }); },
    async set(value) { Object.assign(data, structuredClone(value)); } };
  const context = vm.createContext({ ReMangaRuntime: { ...runtime, boundedFetch: async url =>
    new Response(JSON.stringify(url.includes('users/current') ? { id: 15 } : respond ? respond(url) : { viewed })) },
    chrome: { storage: { local: storage } }, crypto: require('node:crypto').webcrypto,
    TextEncoder, Response, URL, Date });
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'mutation-guard.js'), 'utf8');
  vm.runInContext(source, context);
  return { run: (...args) => context.ReMangaMutationGuard.run(...args), restart: () => vm.runInContext(source, context), data };
}
const url = 'https://api.remanga.org/api/v2/inventory/decks/7/open/';
const post = { method: 'POST', headers: {} };

test('legacy lost Battlepass task claim reconciles from its exact server claimed flag', async () => {
  const x = setup({ respond: () => ({ content: { dailyRefresh: [{ id: 103, claimed: true }] } }) });
  const target = 'https://api.remanga.org/api/battlepass/tasks/';
  const options = { ...post, body: '{"task":103}' }; let calls = 0;
  const send = async () => { calls++; return new Response(null, { status: 502 }); };
  await x.run(target, options, 'token', send);
  const row = Object.values(x.data['rh-mutation-journal-v1'])[0];
  delete row.body; // Old versions persisted only the matching request hash.
  x.restart();
  const result = await (await x.run(target, options, 'token', send)).json();
  assert.equal(result.reconciled, true);
  assert.equal(result.content.dailyRefresh[0].claimed, true);
  assert.equal(calls, 1);
});

test('server-confirmed ready Battlepass task permits one deliberate retry after 502', async () => {
  const task = { id: 103, claimed: false, goal: 3, progress: 3 };
  const x = setup({ respond: () => ({ content: { dailyRefresh: [task] } }) });
  const target = 'https://api.remanga.org/api/battlepass/tasks/', options = { ...post, body: '{"task":103}' }; let calls = 0;
  const send = async () => { calls++; if (calls === 1) return new Response(null, { status: 502 }); task.claimed = true; return new Response('{"msg":"claimed"}'); };
  await x.run(target, options, 'token', send);
  assert.equal(Object.values(x.data['rh-mutation-journal-v1'])[0].body.task, 103);
  x.restart();
  assert.equal((await x.run(target, options, 'token', send)).status, 200);
  assert.equal(calls, 2);
});

test('incomplete, different, missing or malformed Battlepass tasks remain fenced', async () => {
  for (const task of [null, { id: 9, claimed: true }, { id: 103, claimed: false, goal: 3, progress: 2 },
    { id: 103, progress: 3, goal: 3 }, { id: 103, claimed: false, progress: 3 }, { id: 103, claimed: false, progress: 0, goal: 0 }]) {
    const x = setup({ respond: () => ({ content: { daily: task ? [task] : [] } }) }); let calls = 0;
    const send = async () => { calls++; throw Error('lost'); };
    const target = 'https://api.remanga.org/api/battlepass/tasks/', options = { ...post, body: '{"task":103}' };
    await assert.rejects(x.run(target, options, 'token', send), /lost/);
    await assert.rejects(x.run(target, options, 'token', send), /подтверждён/);
    assert.equal(calls, 1);
  }
});

function rewardState() {
  return { content: { battlepass: { battlepass: { exp_per_level: 400 }, exp: 8000,
    levels: [{ version: 'free', level: 16 }, { version: 'paid', level: 0 }],
    versions: [{ version: 'free', isOwned: true }, { version: 'paid', isOwned: false }] },
    levels: [{ level: 18, rewards: { free: [{ id: 1 }], paid: [{ id: 2 }] } }] } };
}

test('lost Battlepass level claim recovers from the matching track without replay', async () => {
  const state = rewardState(); state.content.battlepass.levels[0].level = 18;
  const x = setup({ respond: () => state }); let calls = 0;
  const send = async () => { calls++; throw Error('lost'); };
  const target = 'https://api.remanga.org/api/battlepass/current/', options = { ...post, body: '{"level":18,"level_version":"free"}' };
  await assert.rejects(x.run(target, options, 'token', send));
  const result = await (await x.run(target, options, 'token', send)).json();
  assert.equal(result.content.battlepass.levels[0].level, 18);
  assert.equal(calls, 1);
});

test('only owned, affordable and catalogued Battlepass level rewards may retry', async () => {
  for (const scenario of ['eligible', 'paid', 'low-exp', 'unknown-level', 'unknown-track', 'no-exp', 'no-rate']) {
    const state = rewardState(); let version = 'free';
    if (scenario === 'paid') version = 'paid';
    if (scenario === 'low-exp') state.content.battlepass.exp = 7100;
    if (scenario === 'unknown-level') state.content.levels = [];
    if (scenario === 'unknown-track') state.content.battlepass.levels = [];
    if (scenario === 'no-exp') delete state.content.battlepass.exp;
    if (scenario === 'no-rate') delete state.content.battlepass.battlepass.exp_per_level;
    const x = setup({ respond: () => state }); let calls = 0;
    const send = async () => { calls++; return new Response(null, { status: calls === 1 ? 502 : 200 }); };
    const target = 'https://api.remanga.org/api/battlepass/current/', options = { ...post, body: JSON.stringify({ level: 18, level_version: version }) };
    await x.run(target, options, 'token', send);
    if (scenario === 'eligible') { assert.equal((await x.run(target, options, 'token', send)).status, 200); assert.equal(calls, 2); }
    else { await assert.rejects(x.run(target, options, 'token', send), /подтверждён/); assert.equal(calls, 1); }
  }
});
test('lost mutation response is persisted and not sent again after worker restart or token rotation', async () => {
  const x = setup(); let calls = 0;
  const send = async () => { calls++; throw Error('connection lost'); };
  await assert.rejects(x.run(url, post, 'old-token', send), /connection lost/);
  x.restart();
  await assert.rejects(x.run(url, post, 'new-token', send), /подтверждён/);
  assert.equal(calls, 1);
  assert.ok(!JSON.stringify(x.data).includes('old-token'));
});
test('successful pack response survives a restart and is replayed locally without opening another pack', async () => {
  const x = setup(); let calls = 0;
  const send = async () => { calls++; return new Response('{"cards":[{"id":1}]}'); };
  await x.run(url, post, 'token', send); x.restart();
  const response = await x.run(url, post, 'token', send);
  assert.equal((await response.json()).cards[0].id, 1); assert.equal(calls, 1);
});
test('definitive HTTP 429 rejection permits a later deliberate attempt', async () => {
  const x = setup(); let calls = 0;
  const send = async () => { calls++; return new Response('{}', { status: calls === 1 ? 429 : 200 }); };
  assert.equal((await x.run(url, post, 'token', send)).status, 429);
  assert.equal((await x.run(url, post, 'token', send)).status, 200); assert.equal(calls, 2);
});
test('a positive server reading flag reconciles a lost reading response without reposting', async () => {
  const x = setup({ viewed: true }); let calls = 0;
  const read = 'https://api.remanga.org/api/activity/views/';
  const options = { ...post, body: '{"chapter":101}' };
  const send = async () => { calls++; throw Error('lost'); };
  await assert.rejects(x.run(read, options, 'token', send));
  assert.equal((await (await x.run(read, options, 'token', send)).json()).reconciled, true);
  assert.equal(calls, 1);
});
test('a negative reading flag is not treated as proof that the mutation failed', async () => {
  const x = setup(); let calls = 0;
  const send = async () => { calls++; throw Error('lost'); };
  const read = 'https://api.remanga.org/api/activity/views/';
  const options = { ...post, body: '{"chapter":101}' };
  await assert.rejects(x.run(read, options, 'token', send));
  await assert.rejects(x.run(read, options, 'token', send), /подтверждён/);
  assert.equal(calls, 1);
});

test('HTTP 502 progress checkpoint retries after a server-confirmed earlier position on the same device', async () => {
  let saved = { chapter_id: 101, progress: 2, device: 'reader01' }, calls = 0;
  const x = setup({ respond: () => saved });
  const target = 'https://api.remanga.org/api/v2/titles/9/my-progress/';
  const options = { ...post, body: JSON.stringify({ chapter_id: 101, progress: 25, device: 'reader01' }) };
  const send = async () => {
    calls++;
    if (calls === 1) return new Response(null, { status: 502 });
    saved = { ...saved, progress: 25 };
    return new Response(null, { status: 204 });
  };
  assert.equal((await x.run(target, options, 'token', send)).status, 502);
  x.restart();
  assert.equal((await x.run(target, options, 'token', send)).status, 204);
  assert.equal(calls, 2);
  assert.equal(saved.progress, 25);
});

test('checkpoint recovery never replays against another reader, another chapter or an unknown position', async () => {
  for (const saved of [
    { chapter_id: 101, progress: 2, device: 'other-reader' },
    { chapter_id: 202, progress: 2, device: 'reader01' },
    { chapter_id: 101, device: 'reader01' },
    { chapter_id: 101, progress: null, device: 'reader01' },
    { chapter_id: 101, progress: -1, device: 'reader01' }
  ]) {
    const x = setup({ respond: () => saved });
    let calls = 0;
    const send = async () => { calls++; return new Response(null, { status: 502 }); };
    const target = 'https://api.remanga.org/api/v2/titles/9/my-progress/';
    const options = { ...post, body: JSON.stringify({ chapter_id: 101, progress: 25, device: 'reader01' }) };
    await x.run(target, options, 'token', send);
    x.restart();
    await assert.rejects(x.run(target, options, 'token', send), /подтверждён/);
    assert.equal(calls, 1);
  }
});
test('an old unconfirmed reusable norm comment is reconciled, then may be sent again', async () => {
  const x = setup(); let calls = 0;
  const commentUrl = 'https://api.remanga.org/api/activity/comments/';
  const options = { ...post, body: '{"text":"неплохо"}' };
  const send = async () => {
    calls += 1;
    if (calls === 1) throw Error('connection lost');
    return new Response('{"content":{"id":71}}', { status: 201 });
  };
  await assert.rejects(x.run(commentUrl, options, 'token', send), /connection lost/);
  const journal = x.data['rh-mutation-journal-v1'];
  const key = Object.keys(journal)[0];
  journal[key].at = Date.now() - 2 * 60 * 1000;
  x.restart();
  const response = await x.run(commentUrl, options, 'token', send);
  assert.equal(response.status, 201);
  assert.equal(calls, 2);
});
test('a recent uncertain norm comment is still fenced while reconciliation is pending', async () => {
  const x = setup(); let calls = 0;
  const commentUrl = 'https://api.remanga.org/api/activity/comments/';
  const options = { ...post, body: '{"text":"интересно"}' };
  const send = async () => { calls += 1; throw Error('connection lost'); };
  await assert.rejects(x.run(commentUrl, options, 'token', send), /connection lost/);
  x.restart();
  await assert.rejects(x.run(commentUrl, options, 'token', send), /подтверждён/);
  assert.equal(calls, 1);
});
test('concurrent identical requests share one mutation; different pack choices are rejected', async () => {
  const x = setup(); let calls = 0; let release;
  const send = async () => { calls++; await new Promise(resolve => { release = resolve; }); return new Response('{}'); };
  const choice = url.replace('/open/', '/choose/');
  const a = x.run(choice, { ...post, body: '{"card_id":1}' }, 'token', send);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  const same = x.run(choice, { ...post, body: '{"card_id":1}' }, 'token', send);
  await assert.rejects(x.run(choice, { ...post, body: '{"card_id":2}' }, 'token', send), /другой выбор/);
  release(); await Promise.all([a, same]); assert.equal(calls, 1);
});

test('lost native chapter comment is found in its own chapter feed without posting twice', async () => {
  const rows = [], urls = [];
  const x = setup({ respond: url => { urls.push(url); return rows; } });
  const nativeUrl = 'https://api.remanga.org/api/v2/activity/comments/';
  const options = { ...post, body: JSON.stringify({ text: '<p>интересно</p>', chapter: 101, page: -1 }) };
  let calls = 0;
  const send = async () => { calls++; rows.push({ id: 88, user: { id: 15 }, text: '&lt;p&gt;интересно&lt;/p&gt;', date: 10 }); throw Error('lost'); };
  await assert.rejects(x.run(nativeUrl, options, 'token', send), /lost/);
  const response = await x.run(nativeUrl, options, 'token', send);
  assert.equal((await response.json()).id, 88);
  assert.equal(calls, 1);
  assert.ok(urls.every(url => url.includes('chapter_id=101&chapter_page=-1')));
});

test('lost native progress write recovers only from the matching chapter and reader device', async () => {
  let saved = { chapter_id: 101, progress: 9600, device: 'reader01' }, calls = 0;
  const x = setup({ respond: () => saved });
  const url = 'https://api.remanga.org/api/v2/titles/7/my-progress/';
  const options = { ...post, body: JSON.stringify(saved) };
  const send = async () => { calls++; throw Error('lost'); };
  await assert.rejects(x.run(url, options, 'token', send));
  saved = { ...saved, device: 'other' };
  await assert.rejects(x.run(url, options, 'token', send), /подтверждён/);
  saved.device = 'reader01';
  assert.equal((await (await x.run(url, options, 'token', send)).json()).status, 'progress-verified');
  assert.equal(calls, 1);
});

test('a lost view is reconciled from the exact chapter list row when details omit its viewed flag', async () => {
  let viewedId = 999, calls = 0;
  const x = setup({ respond: url => url.includes('/chapters/101/')
    ? { id: 101, branch_id: 8, chapter: '5' } : { results: [{ id: viewedId, viewed: true }] } });
  const read = 'https://api.remanga.org/api/activity/views/', options = { ...post, body: '{"chapter":101}' };
  const send = async () => { calls++; throw Error('lost'); };
  await assert.rejects(x.run(read, options, 'token', send));
  await assert.rejects(x.run(read, options, 'token', send), /подтверждён/);
  viewedId = 101;
  assert.equal((await (await x.run(read, options, 'token', send)).json()).chapter, 101);
  assert.equal(calls, 1);
});
