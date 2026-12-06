const test=require('node:test'),assert=require('node:assert/strict');
const H=require('../../events/city-cards/data-loading/health.js');
test('each section needs consecutive failed attempts; unrelated successes cannot hide a failing section',()=>{
  let record={owner:10,snapshot:{at:1000},dataHealth:H.update(null,10,['cards','city'],{},1000)};
  assert.equal(H.status(record,3,1000).state,'ok');
  for(let i=1;i<=3;i++){
    record.dataHealth=H.update(record.dataHealth,10,['cards'],{city:'HTTP 503'},1000+i);
    assert.equal(H.status(record,3,1010).state,i<3?'warning':'error');
  }
  assert.equal(H.status(record,5,1010).state,'warning');
  record.dataHealth=H.update(record.dataHealth,10,['city'],{},1020);
  assert.equal(H.status(record,3,1020).state,'ok');
  assert.equal(H.status(record,3,400000).state,'unknown');
});
test('unknown data, account changes and missing participation never reuse another account green status',()=>{
  assert.equal(H.status({owner:10}).state,'unknown');
  const dataHealth=H.update(null,10,['cards'],{},1000);
  assert.equal(H.status({owner:20,dataHealth},3,1000).state,'unknown');
  assert.equal(H.status({owner:10,dataHealth,snapshot:{joined:false}},3,1000).state,'unknown');
  assert.deepEqual(H.update(dataHealth,20,[],{},2000).checks,{});
  assert.equal(H.threshold('5'),5);assert.equal(H.threshold(1),3);
});
