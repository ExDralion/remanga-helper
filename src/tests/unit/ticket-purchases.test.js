const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const runtime = fs.readFileSync(`${__dirname}/../../runtime-core.js`, 'utf8');
const source = fs.readFileSync(`${__dirname}/../../ticket-purchases.js`, 'utf8');
function fixture({ credit = false, failure = '', persistFailure = false } = {}) {
  const ctx = vm.createContext({ structuredClone, setTimeout, clearTimeout });
  vm.runInContext(runtime + source, ctx);
  let store = {}, owner = 7, spent = 0, progress = 0, fail = failure;
  let time = Date.parse('2026-11-07T10:00:00Z');
  const bodies = [];
  const task = id => ({ id, name:'Buy', type:2, event:12, progress, goal:3 });
  const options = {
    now: () => time,
    sleep: async () => {},
    storage: { get:async()=>structuredClone(store), set:async v=>{ if(persistFailure) throw Error('disk'); store=structuredClone(v); } },
    get: async path => {
      if(path.includes('users/current')) return { id:owner, ticket_balance:5-spent };
      if(path.includes('battlepass/current')) return { content:{ battlepass:{ battlepass:{ date_start:'2026-11-02', date_end:'2026-11-15' } } } };
      return { content:{ dailyRefresh:[task(105),task(77)] } };
    },
    post: async (_path,body) => { bodies.push(body); if(fail){const e=Error(fail);if(!/already free/i.test(fail))spent++;throw e;}
      spent++; if(credit)progress++; return { msg:'ok' }; }
  };
  const request = (patch={}) => ({accountId:7,taskId:105,chapterId:123,progress, ...patch});
  return { make:()=>ctx.ReMangaTicketPurchases.create(options), request, bodies,
    spent:()=>spent, progress:v=>{progress=v;}, owner:v=>{owner=v;}, failure:v=>{fail=v;}, store:()=>store,
    advance:ms=>{time+=ms;} };
}
test('uncredited purchase stays fenced across a worker restart and another task',async()=>{
  const x=fixture(),run=x.make();
  await assert.rejects(run(x.request()),/не засчитал/);
  await assert.rejects(x.make()(x.request({chapterId:124})),/Новые тикеты не тратятся/);
  await assert.rejects(x.make()(x.request({taskId:77,chapterId:125})),/Новые тикеты не тратятся/);
  assert.equal(x.spent(),1);
  x.progress(1);
  const result=await x.make()(x.request({progress:0}));
  assert.equal(result.reconciled,true);assert.equal(x.spent(),1);
});
test('concurrent tabs requesting the same progress spend once when credited',async()=>{
  const x=fixture({credit:true}),run=x.make(),input=x.request();
  const results=await Promise.all([run(input),run(input)]);
  assert.equal(x.spent(),1);assert.equal(results[1].reconciled,true);
  assert.deepEqual(JSON.parse(JSON.stringify(x.bodies[0])),{chapter:123,currency:'tickets'});
});
test('lost purchase responses are fenced; a generic 404 is not a free chapter',async()=>{
  for(const failure of ['timeout','HTTP 404']){
    const x=fixture({failure}),run=x.make();
    await assert.rejects(run(x.request()),/повторные покупки остановлены/);
    await assert.rejects(x.make()(x.request({chapterId:124})),/Новые тикеты не тратятся/);
    assert.equal(x.spent(),1);
  }
});
test('only a definitive rejection releases the receipt for a different candidate',async()=>{
  const x=fixture({failure:'Already free (HTTP 404)',credit:true}),run=x.make();
  await assert.rejects(run(x.request()),/Already free/);assert.equal(x.spent(),0);
  x.failure('');await run(x.request({chapterId:124}));assert.equal(x.spent(),1);
});
test('account mismatch and persistence failure stop before any charge',async()=>{
  const x=fixture();x.owner(8);await assert.rejects(x.make()(x.request()),/Аккаунт/);assert.equal(x.spent(),0);
  const y=fixture({persistFailure:true});await assert.rejects(y.make()(y.request()),/disk/);assert.equal(y.spent(),0);
});
test('local midnight alone cannot release an unconfirmed purchase',async()=>{
  const x=fixture();await assert.rejects(x.make()(x.request()),/не засчитал/);
  x.advance(2*86400000);
  await assert.rejects(x.make()(x.request({chapterId:124})),/Новые тикеты не тратятся/);
  assert.equal(x.spent(),1);
});
