const test = require('node:test');
const assert = require('node:assert/strict');
require('../../runtime-core');
const { create } = require('../../task-receipts');
function setup() {
  let time = 1000; const data = {};
  const storage = { async get(k) { return structuredClone({ [k]: data[k] }); },
    async set(value) { Object.assign(data, structuredClone(value)); } };
  return { call: create(storage, () => time), restart: () => create(storage, () => time), advance: n => { time += n; } };
}
test('two tabs cannot acquire the same account task concurrently', async () => {
  const x = setup();
  const results = await Promise.allSettled([x.call('begin', 1, 9, 'a'), x.call('begin', 1, 9, 'b')]);
  assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
  await x.call('begin', 2, 9, 'c');
});
test('worker restart retains pending credit and allows a fresh top-up only after the grace period', async () => {
  const x = setup(); await x.call('begin', 1, 9, 'a'); await x.call('finish', 1, 9, 'a');
  await assert.rejects(x.restart()('begin', 1, 9, 'b'), /зачёт/);
  x.advance(120001); await x.call('begin', 1, 9, 'b');
});
test('an old task owner cannot release a replacement lease', async () => {
  const x = setup(); await x.call('begin', 1, 9, 'a'); x.advance(300001);
  await x.call('begin', 1, 9, 'b'); await x.call('confirmed', 1, 9, 'a');
  await assert.rejects(x.call('begin', 1, 9, 'c'), /другой вкладке/);
});

test('waiting responses expose the precise lease boundary without releasing ownership',async()=>{
  const x=setup();await x.call('begin',1,9,'owner');
  await assert.rejects(x.call('begin',1,9,'next'),error=>error.code==='TASK_LEASE_ACTIVE'&&error.retryAt===301000);
  await x.call('finish',1,9,'owner');
  await assert.rejects(x.call('begin',1,9,'next'),error=>error.code==='TASK_CREDIT_PENDING'&&error.retryAt===121000);
});
