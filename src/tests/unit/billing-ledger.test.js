const test = require('node:test');
const assert = require('node:assert/strict');
const ledger = require('../../billing-ledger');

const dayKey = timestamp => new Date(timestamp + 3 * 3600 * 1000).toISOString().slice(0, 10);

test('login unlock evidence is a positive current-day type 28 credit, even beyond page one',async()=>{
  const result=await ledger.readToday({day:'2026-11-13',dayKey,pageSize:2,apiGet:async path=>({results:
    path.includes('page=1&') ? [
      {id:1,created_at:'2026-11-13T01:00:00Z',type:34,amount:100},
      {id:2,created_at:'2026-11-13T00:59:00Z',type:28,amount:20,transaction_type:2}
    ] : [
      {id:3,created_at:'2026-11-12T21:01:00Z',type:28,amount:47},
      {id:4,created_at:'2026-11-12T20:59:00Z',type:28,amount:47}
    ]})});
  assert.equal(result.ok,true);assert.equal(result.giftByType['28'],47);
  assert.equal(result.debitByType['28'],-20);assert.equal(result.source.pages,2);
});

test('billing ledger reads the 00:00 MSK window and separates norm rewards', async () => {
  const pages = [
    {
      content: {
        results: [
          { id: 1, created_at: '2026-10-02T21:01:00Z', type: 27, amount: 14, transaction_type: 1 },
          { id: 2, created_at: '2026-10-02T22:02:00Z', type: 26, amount: 27, transaction_type: 1 },
          { id: 3, created_at: '2026-10-02T23:03:00Z', type: 34, amount: 100, transaction_type: 1 },
          { id: 4, created_at: '2026-10-02T23:04:00Z', type: 4, amount: 2000, transaction_type: 2 }
        ],
        next: null
      }
    }
  ];
  const result = await ledger.readToday({
    apiGet: async () => pages.shift() || { content: { results: [] } },
    day: '2026-10-03',
    dayKey
  });
  assert.equal(result.ok, true);
  assert.equal(result.readingEvents, 1);
  assert.equal(result.readingSum, 14);
  assert.equal(result.commentEvents, 1);
  assert.equal(result.commentSum, 27);
  assert.equal(result.giftSum, 100);
  assert.equal(result.debitSum, -2000);
  assert.equal(result.total, -1859);
  assert.ok(result.credits.every(row=>row.am>0));
  assert.equal(result.credits.length,3);
  assert.equal(result.source.boundary, '00:00 MSK');
  assert.equal(result.source.endpoint, '/api/v2/billing/lightning-payments/');
});

test('debits never displace the thirty latest positive credits from the income log',async()=>{
  const rows=Array.from({length:35},(_,i)=>({id:'debit'+i,created_at:'2026-12-02T11:00:00Z',amount:100,transaction_type:2,type:2}))
    .concat(Array.from({length:32},(_,i)=>({id:'credit'+i,created_at:'2026-12-02T10:00:00Z',amount:8,type:27})))
    .concat([{id:'zero',created_at:'2026-12-02T10:00:00Z',amount:0}]);
  const result=await ledger.readToday({day:'2026-12-02',dayKey,pageSize:100,apiGet:async()=>({results:rows})});
  assert.equal(result.credits.length,30);assert.ok(result.credits.every(r=>r.am===8));
  assert.equal(result.debitSum,-3500);assert.equal(result.total,256-3500);assert.equal(result.readingEvents,32);
});

test('naive UTC billing timestamps cross into the new norm only at 00:00 MSK', async () => {
  const result = await ledger.readToday({
    apiGet: async () => ({ content: { results: [
      { id: 'before', created_at: '2026-10-08T20:59:59', type: 26, amount: 27, transaction_type: 1 },
      { id: 'at', created_at: '2026-10-08T21:00:00', type: 26, amount: 27, transaction_type: 1 }
    ] } }),
    day: '2026-10-09',
    dayKey
  });
  assert.equal(result.commentEvents, 1);
  assert.equal(result.commentSum, 27);
});

test('billing ledger deduplicates rows and refuses to mark a page-limited scan complete', async () => {
  let calls = 0;
  const result = await ledger.readToday({
    apiGet: async () => {
      calls += 1;
      return { content: { results: [{ id: 7, created_at: '2026-10-02T23:10:00Z', type: 27, amount: 14, transaction_type: 1 }] } };
    },
    day: '2026-10-03',
    dayKey,
    maxPages: 2,
    pageSize: 1
  });
  assert.equal(calls, 2);
  assert.equal(result.readingEvents, 1);
  assert.equal(result.source.uniqueRows, 1);
  assert.equal(result.ok, false);
  assert.equal(result.truncated, true);
  assert.equal(result.source.stopReason, 'page-limit');
});

test('billing ledger exposes the latest reading credit when it belongs to another displayed date', async () => {
  const result = await ledger.readToday({
    apiGet: async () => ({
      content: {
        results: [
          { id: 1, created_at: '2026-10-08T20:00:00', type: 26, amount: 15, transaction_type: 1 },
          { id: 2, created_at: '2026-10-07T20:59:59', type: 27, amount: 8, transaction_type: 1 }
        ],
        next: null
      }
    }),
    day: '2026-10-08',
    dayKey
  });
  assert.equal(result.readingEvents, 0);
  assert.equal(result.source.latestReadingDay, '2026-10-07');
  assert.equal(result.source.latestReadingAmount, 8);
});

test('billing ledger exposes malformed responses instead of treating them as an empty day', async () => {
  const result = await ledger.readToday({
    apiGet: async () => ({ content: { total: 1 } }),
    day: '2026-10-03',
    dayKey
  });
  assert.equal(result.ok, false);
  assert.equal(result.source.stopReason, 'malformed-response');
  assert.match(result.error, /rows array/);
});
