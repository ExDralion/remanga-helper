const test = require('node:test');
const assert = require('node:assert/strict');
const { create, commentBody } = require('../../norma-native');

function fixture() {
  const calls = [], delays = []; let saved;
  const client = create({
    assertAccount: async id => { if (id !== 7) throw Error('account changed'); },
    post: async (path, body) => { if(body.progress!=null && (body.progress<0||body.progress>100))throw Error('API progress must be <= 100'); calls.push({ path, body }); if (path.endsWith('/my-progress/')) saved = { ...body }; return { id: 42 }; },
    get: async () => saved,
    sleep: async ms => { delays.push(ms); return true; }
  });
  return { client, calls, delays };
}
const chapter = { chapterId: 15, titleId: 20, accountId: 7, device: 'reader01' };

test('native reading saves movement and verifies the last position, with view before final completion', async () => {
  const x = fixture(); await x.client.read(chapter, {});
  assert.deepEqual(x.calls.map(c => c.body.progress ?? 'view'), [2, 25, 50, 75, 93, 'view', 100]);
  assert.equal(x.delays.length, 5);
  assert.ok(x.delays.slice(0,4).every(ms => ms >= 1500));
  assert.equal(x.delays.at(-1),3200);
  assert.equal(x.calls.filter(c => c.path === '/api/activity/views/').length, 1);
});

test('only initial, pre-view and final checkpoints need verification GETs', async () => {
  let saved;const verified=[];
  const client=create({assertAccount:async()=>{},sleep:async()=>true,
    post:async(path,body)=>{if(body.progress)saved={...body};return {};},
    get:async()=>{verified.push(saved.progress);return saved;}});
  await client.read(chapter,{});assert.deepEqual(verified,[2,93,100]);
});

test('another reader taking over during intermediate movement blocks the view', async () => {
  let saved;let viewed=false;
  const client=create({assertAccount:async()=>{},sleep:async()=>true,
    post:async(path,body)=>{if(path==='/api/activity/views/')viewed=true;else saved={...body};return {};},
    get:async()=>saved.progress===93?{...saved,device:'other-device'}:saved});
  await assert.rejects(client.read(chapter,{}),/другим читателем/);assert.equal(viewed,false);
});

test('network latency is included in checkpoint intervals instead of extending every pause',async()=>{
  let clock=0,saved;const posts=[],delays=[];
  const reader=create({now:()=>clock,assertAccount:async()=>{},post:async(path,body)=>{posts.push({path,progress:body.progress,at:clock});if(body.progress)saved={...body};clock+=600;return {};},get:async()=>{clock+=600;return saved;},sleep:async ms=>{delays.push(ms);clock+=ms;return true;}});
  await reader.read(chapter,{});
  const checkpoints=posts.filter(row=>row.progress&&row.progress<100);
  assert.deepEqual(checkpoints.map(row=>row.at),[0,1600,3200,4800,6400]);
  assert.ok(clock<14000,'a 600ms request must no longer make a chapter take ~24 seconds');
  assert.equal(posts.filter(row=>row.path==='/api/activity/views/').length,1);assert.equal(posts.at(-1).progress,100);
  assert.equal(delays.at(-1),3200,'the post-view completion delay is retained');
});

test('reading stops before posting a view when server position belongs to another chapter', async () => {
  const calls = [];
  const client = create({ assertAccount: async () => {}, sleep: async () => true,
    get: async () => ({ chapter_id: 999, progress: 100 }), post: async path => calls.push(path) });
  await assert.rejects(client.read(chapter, {}), /Позиция чтения/);
  assert.equal(calls.length, 1);
  assert.ok(!calls.includes('/api/activity/views/'));
});

test('a missing server progress value cannot pass as a confirmed checkpoint', async () => {
  let calls = 0;
  const client = create({ assertAccount: async () => {}, sleep: async () => true,
    get: async () => ({ chapter_id: 15 }), post: async () => { calls++; } });
  await assert.rejects(client.read(chapter, {}), /Позиция чтения/);
  assert.equal(calls, 1);
});

test('cancelled reading and switched accounts do not submit a view', async () => {
  const calls = [];
  const client = create({ assertAccount: async () => {}, sleep: async () => false,
    get: async () => ({ chapter_id: 15, progress: 2 }), post: async path => calls.push(path) });
  await assert.rejects(client.read(chapter, {}), /остановлено/);
  assert.equal(calls.length, 1);
  const x = fixture();
  await assert.rejects(x.client.read({ ...chapter, accountId: 8 }, {}), /account changed/);
  assert.equal(x.calls.length, 0);
});

test('native comments use v2 chapter context and escaped editor markup', async () => {
  const x = fixture();
  const body = commentBody('a <b> & text', 15);
  assert.match(body.text, /a &lt;b&gt; &amp; text/);
  assert.equal(body.page, -1);
  assert.equal(body.chapter, 15);
  await x.client.comment('интересно', { chapterId: 15, accountId: 7 }, {});
  assert.equal(x.calls[0].path, '/api/v2/activity/comments/');
  assert.equal(x.calls[0].body.chapter, 15);
  assert.throws(() => commentBody('abc', 15));
  assert.throws(() => commentBody('text', 0));
  await assert.rejects(x.client.comment('интересно', { chapterId: 15, accountId: 8 }, {}), /account changed/);
  assert.equal(x.calls.length, 1);
});

test('explicit no-wait experiment retains all checkpoints, verification and cancellable yields',async()=>{
 let saved;const calls=[],delays=[];
 const reader=create({assertAccount:async()=>{},now:()=>0,
   post:async(path,body)=>{calls.push(body.progress??'view');if(body.progress)saved={...body};return {};},
   get:async()=>saved,sleep:async ms=>{delays.push(ms);return true;}});
 await reader.read({...chapter,checkpointIntervalMs:0,completionDelayMs:0},{});
 assert.deepEqual(calls,[2,25,50,75,93,'view',100]);assert.deepEqual(delays,[1,1,1,1,1]);
});
