const test=require('node:test'),assert=require('node:assert/strict');
const {AccountCache,pages}=require('../../performance/read-cache.js');
const api=require('../../api-client.js');
const deferred=()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return {promise,resolve};};

test('saved display snapshots are isolated by account, survive a new reader and never expose mutable cache objects',async()=>{
 const data={},storage={get:async key=>({[key]:data[key]}),set:async patch=>Object.assign(data,structuredClone(patch)),remove:async key=>{delete data[key];}};
 const a=new AccountCache(storage);await a.write(10,'cards',{cards:[{id:1}]});
 const b=new AccountCache(storage);assert.equal(await b.read(20,'cards'),null);
 const read=await b.read(10,'cards');read.cards[0].id=99;assert.equal((await b.read(10,'cards')).cards[0].id,1);
 await b.remove(10,'cards');assert.equal(await new AccountCache(storage).read(10,'cards'),null);
 await assert.rejects(a.read(0,'cards'),/не подтверждён/);
});

test('storage quota failure does not break live results, and expired snapshots are not returned',async()=>{
 const cache=new AccountCache({set:async()=>{throw Error('quota');},get:async()=>({})});
 await cache.write(10,'custom',{items:[]});assert.deepEqual(await cache.read(10,'custom'),{items:[]});
 cache.memory.values().next().value.at=0;assert.equal(await cache.read(10,'custom'),null);
});

test('an inventory without a total loads bounded windows and ignores only pages beyond its confirmed tail',async()=>{
 let active=0,max=0;
 const result=await pages(async page=>{active++;max=Math.max(active,max);await new Promise(setImmediate);active--;if(page>5){const e=Error('page not found');e.status=404;throw e;}return {results:[{id:page}],next:page<5};});
 assert.deepEqual(result.map(v=>v.id),[1,2,3,4,5]);assert.equal(max,3);
});

test('missing required pages, overlap and rate limits never become a successful partial inventory',async()=>{
 await assert.rejects(pages(async page=>{if(page===2)throw Error('failed required page');return {results:[{id:page}],next:page<3};}),/required/);
 await assert.rejects(pages(async page=>({results:[{id:1}],next:page<2})),/изменился/);
 await assert.rejects(pages(async page=>{if(page===3){const e=Error('too many');e.status=429;throw e;}return {results:[{id:page}],next:page<2};}),/too many/);
});

test('simultaneous identical GETs share one network call and retain independently readable bodies',async()=>{
 const oldFetch=globalThis.fetch,oldDocument=globalThis.document,gate=deferred();let calls=0;
 globalThis.document={cookie:'auth:token=same-session'};
 globalThis.fetch=async()=>{calls++;await gate.promise;return Response.json({ok:true});};
 try{const a=api.fetch('/api/performance/'),b=api.fetch('/api/performance/');await new Promise(setImmediate);assert.equal(calls,1);gate.resolve();const responses=await Promise.all([a,b]);assert.deepEqual(await responses[0].json(),{ok:true});assert.deepEqual(await responses[1].json(),{ok:true});await api.fetch('/api/performance/');assert.equal(calls,2);}
 finally{globalThis.fetch=oldFetch;globalThis.document=oldDocument;}
});

test('GET coalescing cannot cross an auth change or a mutation boundary',async()=>{
 const oldFetch=globalThis.fetch,oldDocument=globalThis.document,gate=deferred();let calls=0;
 globalThis.document={cookie:'auth:token=first-session'};
 globalThis.fetch=async()=>{calls++;if(calls===1)await gate.promise;return Response.json({});};
 try{const first=api.fetch('/api/performance-owner/');await new Promise(setImmediate);document.cookie='auth:token=second-session';await api.fetch('/api/performance-owner/');assert.equal(calls,2);await api.fetch('/api/performance-owner/',{method:'POST'});await api.fetch('/api/performance-owner/');assert.equal(calls,4);gate.resolve();await first;}
 finally{globalThis.fetch=oldFetch;globalThis.document=oldDocument;}
});

test('a failed shared GET is discarded and the next attempt performs a new request',async()=>{
 const oldFetch=globalThis.fetch,oldDocument=globalThis.document;let calls=0;
 globalThis.document={cookie:'auth:token=retry-session'};
 globalThis.fetch=async()=>{calls++;if(calls===1)throw Error('network unavailable');return Response.json({ok:true});};
 try{await assert.rejects(api.fetch('/api/performance-retry/'),/unavailable/);assert.deepEqual(await (await api.fetch('/api/performance-retry/')).json(),{ok:true});assert.equal(calls,2);}
 finally{globalThis.fetch=oldFetch;globalThis.document=oldDocument;}
});
