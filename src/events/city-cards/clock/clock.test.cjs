const test=require('node:test');
const assert=require('node:assert/strict');
const {stamp,format}=require('./clock.js');
test('naive City Cards timestamps follow native Moscow time rather than UTC or the browser timezone',()=>{
  assert.equal(stamp('2026-10-28T18:21:26.928375'),Date.parse('2026-10-28T15:21:26.928Z'));
  assert.equal(stamp('2026-10-28 21:00:00'),Date.parse('2026-10-28T18:00:00Z'));
  assert.match(format('2026-10-28T18:21:26'),/18:21/);
});
test('explicit timezone information is retained and absent clocks are not invented',()=>{
  assert.equal(stamp('2026-10-28T18:21:26Z'),Date.parse('2026-10-28T18:21:26Z'));
  assert.equal(stamp('2026-10-28T18:21:26+02:00'),Date.parse('2026-10-28T16:21:26Z'));
  assert.equal(stamp(123),123);assert.ok(Number.isNaN(stamp(null)));assert.equal(format(null),'—');
});
