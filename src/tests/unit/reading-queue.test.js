const test = require('node:test');
const assert = require('node:assert/strict');
require('../../runtime-core');
const { create } = require('../../reading-queue');

function setup() {
  const store = {}; let userId = 1; let fail = false; const calls = [];
  global.chrome = { storage: { local: {
    async get(key) { return structuredClone({ [key]: store[key] }); },
    async set(data) { Object.assign(store, structuredClone(data)); }
  } } };
  const titles = {
    fresh: { rus_name: 'Fresh', branches: [{ id: 2 }] },
    partial: { rus_name: 'Partial', branches: [{ id: 1 }], current_reading: { index: 3 } }
  };
  const deps = {
    candidates: async settings => (settings.sourceMode === 'direct' ? settings.titleDirs.split(',') : ['fresh', 'partial']).map(dir => ({ dir })),
    isLocked: c => !!c.price, isViewed: c => !!c.viewed, isLicensed: t => !!t.is_licensed,
    api: async path => {
      calls.push(path);
      if (path.includes('/users/current/')) return { id: userId };
      if (path.includes('/chapters/?')) {
        if (fail) throw Error('offline');
        const url = new URL(path, 'https://api.remanga.org');
        const branch = Number(url.searchParams.get('branch_id'));
        const page = Number(url.searchParams.get('page'));
        return { results: Array.from({ length: 5 }, (_, i) => {
          const index = (page - 1) * 5 + i + 1;
          return { id: branch * 100 + index, index, is_published: true, viewed: branch === 1 && index <= 3 };
        }), next: page < 2 ? '?page=2' : null };
      }
      const dir = /titles\/([^/]+)\//.exec(path)[1];
      return titles[dir];
    }
  };
  const state = { settings: { sourceMode: 'catalog', chapterCount: 4 }, siteOrigin: 'https://remanga.org' };
  return { store, state, queue: create(deps), restart: () => create(deps), calls, deps, titles,
    setUser: n => { userId = n; }, setFail: () => { fail = true; } };
}
test('continues a partially read title in ascending order before fresh titles', async () => {
  const { queue, state } = setup();
  assert.deepEqual((await queue.plan(state)).plan.map(c => c.id), [104, 105, 106, 107]);
});
test('persisted cursor survives a worker restart and moves on only after available chapters', async () => {
  const x = setup();
  const first = await x.queue.plan(x.state, { limit: 7 });
  for (const c of first.plan) await x.queue.accepted(c.id, x.state);
  const next = await x.restart().plan(x.state, { limit: 3 });
  assert.deepEqual(next.plan.map(c => c.id), [201, 202, 203]);
});
test('manual selection and exclusions are honored instead of a previously pinned title', async () => {
  const x = setup(); await x.queue.plan(x.state); await x.queue.accepted(104, x.state);
  x.state.settings.sourceMode = 'direct'; x.state.settings.titleDirs = 'fresh';
  const next = await x.queue.plan(x.state, { limit: 2, excludeChapterIds: [201] });
  assert.deepEqual(next.plan.map(c => c.id), [202, 203]);
});
test('reading history is separated between accounts', async () => {
  const x = setup(); await x.queue.plan(x.state); await x.queue.accepted(104, x.state);
  x.setUser(2);
  assert.equal((await x.queue.plan(x.state, { limit: 1 })).plan[0].id, 104);
});
test('a failed chapter page does not mark the title exhausted or skip ahead', async () => {
  const x = setup(); x.setFail();
  await assert.rejects(x.queue.plan(x.state), /offline/);
  assert.equal(x.store['rh-reading-queue-v1'], undefined);
});

test('a removed title cannot block remaining catalog candidates, but transient failures preserve the queue',async()=>{
 for(const status of [404,410,503]){
  const x=setup(),api=x.deps.api;
  x.deps.api=async path=>{if(path==='/api/v2/titles/partial/')throw Object.assign(Error('title failure'),{status});return api(path);};
  const queue=x.restart();
  if(status===503){await assert.rejects(queue.plan(x.state),/title failure/);assert.equal(x.store['rh-reading-queue-v1'],undefined);}
  else assert.deepEqual((await queue.plan(x.state)).plan.map(c=>c.id),[201,202,203,204]);
 }
});
test('concurrent title requests use bounded shared cache entries', async () => {
  const x = setup(); await Promise.all([x.queue.plan(x.state), x.queue.plan(x.state)]);
  assert.equal(x.calls.filter(p => p === '/api/v2/titles/partial/').length, 1);
});

test('daily-norm candidate limit avoids resolving the rest of a catalog window', async () => {
  const x = setup();
  const progress = [];
  const result = await x.queue.plan(x.state, { limit: 2, maxCandidates: 1, onProgress: value => progress.push(value) });
  assert.deepEqual(result.plan.map(ch => ch.dir), ['fresh', 'fresh']);
  assert.equal(x.calls.includes('/api/v2/titles/partial/'), false);
  assert.deepEqual(progress, [
    { phase: 'titles', done: 1, total: 1 },
    { phase: 'chapters', dir: 'fresh', page: 1, total: 2, done: 0 }
  ]);
});

test('quick norm planning starts from the first usable metadata group without resolving the whole catalog',async()=>{
  const x=setup();for(let i=0;i<28;i++)x.titles['extra'+i]={branches:[{id:2}]};
  x.deps.candidates=async()=>['fresh','partial',...Array.from({length:28},(_,i)=>'extra'+i)].map(dir=>({dir}));
  const result=await x.restart().plan(x.state,{limit:2,maxCandidates:30,quickStart:true});
  assert.deepEqual(result.plan.map(c=>c.id),[104,105]);
  assert.equal(x.calls.filter(path=>/^\/api\/v2\/titles\/[^/]+\/$/.test(path)).length,3);
  assert.equal(x.calls.includes('/api/v2/titles/extra1/'),false);
});

test('quick planning continues to another metadata group when earlier candidates cannot provide chapters',async()=>{
  const x=setup();x.titles.licensed={is_licensed:true};x.titles.empty={branches:[]};
  x.deps.candidates=async()=>['licensed','empty','licensed','fresh'].map(dir=>({dir}));
  const result=await x.restart().plan(x.state,{limit:2,quickStart:true});
  assert.deepEqual(result.plan.map(c=>c.id),[201,202]);
});

test('my-progress selects the saved branch but never assumes preceding unread chapters were credited', async () => {
  const x = setup();
  x.titles.partial.id = 55;
  x.titles.partial.branches = [{ id: 2 }, { id: 1 }];
  x.titles.partial.current_reading.index = 9; // stale position must not skip unread 4..8
  const calls = [];
  x.deps.progress = async (...args) => { calls.push(args); return { chapterId: 109, index: 9, branchId: 1 }; };
  const result = await x.restart().plan(x.state);
  assert.deepEqual(result.plan.map(c => c.id), [104, 105, 106, 107]);
  assert.equal(calls[0][0], 55);
  assert.equal(calls[0][1], '1');
  assert.equal(x.store['rh-reading-queue-v1']['1'].done.length, 0);
});

test('history finds partially read titles outside catalog without overriding explicit filters', async () => {
  const x = setup();
  x.deps.candidates = async () => [{ dir: 'fresh' }];
  let historyCalls = 0;
  x.deps.recent = async () => { historyCalls++; return [{ dir: 'partial', fromHistory: true }]; };
  assert.equal((await x.restart().plan(x.state)).plan[0].dir, 'partial');
  x.state.settings.genres = 'fantasy';
  assert.equal((await x.restart().plan(x.state)).plan[0].dir, 'fresh');
  x.state.settings.sourceMode = 'direct';
  x.state.settings.genres = '';
  assert.equal((await x.restart().plan(x.state)).plan[0].dir, 'fresh');
  assert.equal(historyCalls, 1);
});

test('unavailable history keeps catalog working and min chapters excludes unrelated history', async () => {
  const x = setup();
  x.deps.candidates = async () => [{ dir: 'fresh' }];
  x.deps.recent = async () => null;
  assert.equal((await x.restart().plan(x.state)).plan[0].dir, 'fresh');
  x.deps.recent = async () => [{ dir: 'partial', fromHistory: true }];
  x.state.settings.minChapters = 50;
  x.titles.partial.count_chapters = 10;
  assert.equal((await x.restart().plan(x.state)).plan[0].dir, 'fresh');
});
