const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const runtime=require('../../../runtime-core.js');
function setup(opened) {
  const data={};
  const context=vm.createContext({ReMangaRuntime:{...runtime,boundedFetch:async url=>{
    if(url.includes('users/current'))return Response.json({id:55});
    const rows=opened();return rows===null?new Response('{}',{status:503}):Response.json({results:rows});
  }},chrome:{storage:{local:{get:async key=>structuredClone({[key]:data[key]}),set:async value=>Object.assign(data,structuredClone(value))}}},crypto:require('node:crypto').webcrypto,TextEncoder,Response,URL,Date});
  vm.runInContext(fs.readFileSync(path.join(__dirname,'../../../mutation-guard.js'),'utf8'),context);
  return context.ReMangaMutationGuard;
}
const url='https://api.remanga.org/api/v2/events/advent-calendar/';
const options={method:'POST',headers:{},body:JSON.stringify({calendar_id:177})};
test('calendar confirms an already opened reward after a lost response without a second POST',async()=>{
  let applied=false,calls=0;const guard=setup(()=>applied?[{calendar:{id:177}}]:[]);
  const send=async()=>{calls++;applied=true;throw new Error('lost response');};
  await assert.rejects(guard.run(url,options,'token',send));
  const result=await (await guard.run(url,options,'token',send)).json();
  assert.equal(result.reconciled,true);assert.equal(calls,1);
});
test('an unopened unique calendar reward can be retried after checking the authoritative opens list',async()=>{
  let calls=0;const guard=setup(()=>[]);
  const send=async()=>{if(++calls===1)throw new Error('lost response');return Response.json({calendar_id:177});};
  await assert.rejects(guard.run(url,options,'token',send));
  assert.equal((await guard.run(url,options,'token',send)).status,200);assert.equal(calls,2);
});
test('a failed opens check never authorizes replaying a calendar request',async()=>{
  let calls=0;const guard=setup(()=>null);
  const send=async()=>{calls++;throw new Error('lost response');};
  await assert.rejects(guard.run(url,options,'token',send));
  await assert.rejects(guard.run(url,options,'token',send),/подтверждён/);assert.equal(calls,1);
});
