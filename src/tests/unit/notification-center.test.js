const test=require('node:test'),assert=require('node:assert/strict');
const api=require('../../notification-center');
const item=(uuid,type,text='',extra={})=>({uuid,type,text,user_id:7,is_read:false,...extra});
function fixture(initial,options={}){
 let rows=structuredClone(initial),account=7,token='a',posts=[],gets=[],reloads=[],clock=1000;
 const summarize=()=>[...new Set(rows.map(r=>r.type))].map(type=>({type,read:rows.filter(r=>r.type===type&&r.is_read).length,unread:rows.filter(r=>r.type===type&&!r.is_read).length,latest_notification:{uuid:rows.find(r=>r.type===type).uuid}}));
 const request=async(path,init={})=>{
  const url=new URL(path,'https://remanga.org');
  if(init.method==='POST'){
   posts.push(structuredClone(init.body));
   if(options.writeFailure)return{ok:false,status:503,data:null};
   if(!options.noDelete)for(const scope of init.body.items)rows=rows.filter(r=>!(scope.types?.includes(r.type)||scope.uuids?.includes(r.uuid)));
   return{ok:true,status:200,data:null};
  }
  gets.push(path);
  if(path.endsWith('summary-by-type/'))return{ok:true,status:200,data:options.badSummary?{}:summarize()};
  let selected=rows.filter(r=>url.searchParams.getAll('types').includes(r.type)&&r.is_read===(url.searchParams.get('is_read')==='true'));
  const page=Number(url.searchParams.get('page'));
  const offset=options.repeatPages?0:(page-1)*20;
  options.onPage?.(page);
  return{ok:true,status:200,data:selected.slice(offset,offset+20)};
 };
 const panel=api.create({request,identity:async()=>account,scope:()=>token,now:()=>clock,onCleared:options.trackReload?result=>reloads.push({...result,posts:posts.length}):null});
 return{panel,posts,gets,reloads,rows:()=>rows,account:id=>account=id,token:t=>token=t,advance:ms=>clock+=ms};
}
test('mixed chapter notifications are classified by content, not just the shared type',()=>{
 assert.equal(api.chapterKind(item('a','new_chapter','<b>Название</b> добавлена новая глава 1 <b>в платном доступе</b>')),'paid');
 assert.equal(api.chapterKind(item('b','new_chapter','Название добавлена новая глава 1')),'free');
 assert.equal(api.chapterKind(item('c','new_chapters','Название добавлены новые главы с 1 по 2')),'free');
 assert.equal(api.chapterKind(item('d','free_chapter','Глава стала бесплатной')),'free');
 assert.equal(api.chapterKind(item('e','new_chapter','Неизвестный шаблон доступа')),null);
 assert.equal(api.chapterKind(item('f','custom_notification','Новая глава в платном доступе')),null);
});
test('free/paid cleanup keeps the other chapter category, unknown templates and social entries',async()=>{
 const x=fixture([item('a','free_chapter'),item('b','new_chapter','добавлена новая глава'),item('c','new_chapters','добавлены новые главы в платном доступе'),item('d','new_chapter','неизвестный шаблон'),item('e','new_friendship_request')]);
 await x.panel.load();assert.equal(x.posts.length,0);assert.equal(x.panel.count('updates-free'),2);assert.equal(x.panel.count('updates-paid'),1);
 await x.panel.clear('updates-free');assert.deepEqual(x.rows().map(r=>r.uuid),['c','d','e']);assert.match(x.panel.state.message,/Очищено: 2/);
 await x.panel.clear('updates-paid');assert.deepEqual(x.rows().map(r=>r.uuid),['d','e']);assert.equal(x.panel.state.details.unknown,1);
 assert.ok(x.posts.every(p=>p.items.every(i=>i.types?.every(t=>api.FREE.includes(t))||i.uuids?.length)));
});
test('read and unread mixed chapters paginate independently without assuming requested page size',async()=>{
 const rows=Array.from({length:43},(_,i)=>item('n'+i,'new_chapter','добавлена новая глава'+(i%2?' в платном доступе':''),{is_read:i>=22}));
 const x=fixture(rows);await x.panel.load();assert.equal(x.panel.state.error,'');assert.equal(x.panel.state.detailError,'');assert.equal(x.panel.count('updates-free'),22);assert.equal(x.panel.count('updates-paid'),21);
 const list=x.gets.filter(p=>p.includes('?'));assert.equal(list.length,4);assert.ok(list.some(p=>p.includes('is_read=true')));assert.ok(list.some(p=>p.includes('is_read=false')));
});
test('selective deletion never expands UUID selection to all mixed chapter types; batches are bounded',()=>{
 const rows=[{type:'new_chapter',read:0,unread:205}];const details={signature:api.signature(rows),paid:Array.from({length:205},(_,i)=>'u'+i),free:[]};
 const plan=api.deletionPlan('updates-paid',rows,details);assert.deepEqual(plan.map(i=>i.uuids.length),[100,100,5]);assert.ok(plan.every(i=>!i.types));
 assert.throws(()=>api.deletionPlan('updates-paid',rows,null));assert.throws(()=>api.deletionPlan('made-up',rows,details));
});
test('social/important categories match the native grouping and clear only their explicit types',async()=>{
 const x=fixture([item('a','new_reply_on_your_comment'),item('b','new_friendship_request'),item('c','new_post_by_publisher'),item('d','club_fee_reminder'),item('e','bp_end_season'),item('f','payment_success'),item('g','custom_notification')]);
 await x.panel.load();assert.equal(x.panel.count('social'),5);assert.equal(x.panel.count('important'),2);
 await x.panel.clear('social-updates-club');assert.deepEqual(x.rows().map(r=>r.uuid),['a','b','c','e','f','g']);
 await x.panel.clear('important-payments');assert.deepEqual(x.rows().map(r=>r.uuid),['a','b','c','e','g']);
 await x.panel.clear('social');assert.deepEqual(x.rows().map(r=>r.uuid),['g']);assert.equal(x.panel.count('social'),0);
});
test('fresh identity and token checks block cleanup after account changes',async()=>{
 for(const mode of ['identity','token']){const x=fixture([item('a','custom_notification')]);await x.panel.load();if(mode==='identity')x.account(8);else x.token('b');await x.panel.clear('important');assert.equal(x.posts.length,0);assert.equal(x.panel.state.summary,null);assert.match(x.panel.state.error,/Аккаунт изменился/);}
});
test('page overlap, changed ownership or malformed summaries never produce a selective deletion',async()=>{
 const x=fixture(Array.from({length:21},(_,i)=>item('n'+i,'new_chapter','добавлена новая глава')),{repeatPages:true});await x.panel.load();assert.equal(x.panel.state.details,null);await x.panel.clear('updates-paid');assert.equal(x.posts.length,0);assert.match(x.panel.state.error,/фильтр сайта/);
 const y=fixture([item('b','new_chapter','добавлена новая глава',{user_id:8})]);await y.panel.load();assert.equal(y.panel.state.details,null);assert.match(y.panel.state.detailError,/фильтр сайта/);
 const z=fixture([],{badSummary:true});await z.panel.load();assert.equal(z.panel.state.summary,null);assert.match(z.panel.state.error,/некорректную сводку/);
});
test('a rejected/uncertain deletion is never retried and a 200 response alone is not declared complete',async()=>{
 const x=fixture([item('a','custom_notification')],{writeFailure:true});await x.panel.load();await x.panel.clear('important');assert.equal(x.posts.length,1);assert.match(x.panel.state.error,/Повтор автоматически не отправлен/);assert.equal(x.panel.state.summary,null);
 const y=fixture([item('a','custom_notification')],{noDelete:true});await y.panel.load();await y.panel.clear('important');assert.match(y.panel.state.message,/осталось 1/);assert.doesNotMatch(y.panel.state.message,/Категория пуста/);
});
test('global cleanup uses only nonempty explicit types from this account summary, including future types',async()=>{
 const x=fixture([item('a','future_type'),item('b','new_reply_on_your_comment')]);await x.panel.load();await x.panel.clear('all');assert.deepEqual(x.posts,[{items:[{types:['future_type','new_reply_on_your_comment']}]}]);assert.equal(x.rows().length,0);
 const empty=fixture([]);await empty.panel.load();await empty.panel.clear('all');assert.equal(empty.posts.length,0);
});

test('the worker pins deletion authorization to a freshly verified account and validates nonempty selectors',async()=>{
 const fs=require('node:fs'),vm=require('node:vm'),source=fs.readFileSync(`${__dirname}/../../background.js`,'utf8');
 const start=source.indexOf('  async function deleteNotificationBatch('),end=source.indexOf('  async function api(',start);
 function worker(user=7,rotate=false){let tokens=0;const calls=[];const ctx=vm.createContext({URL,ReMangaApi:{extensionToken:async()=>rotate&&++tokens>1?'changed':'verified-token',fetch:async(url,options)=>{calls.push({url,options});return{ok:true,status:200,json:async()=>url.endsWith('/current/')?{id:user}:{deleted:true}};}}});vm.runInContext(source.slice(start,end),ctx);return{calls,run:body=>ctx.deleteNotificationBatch({accountId:7,body},{tab:{url:'https://remanga.org/'}})};}
 const success=worker();await success.run({items:[{uuids:['a','a','b']}]});assert.equal(success.calls.length,2);assert.equal(success.calls[1].options.headers.Authorization,'Bearer verified-token');assert.deepEqual(JSON.parse(success.calls[1].options.body),{items:[{uuids:['a','b']}]});
 for(const x of [worker(8),worker(7,true)]){await assert.rejects(x.run({items:[{types:['custom_notification']}]}),/Аккаунт изменился/);assert.equal(x.calls.length,1);}
 for(const body of [{items:[]},{items:[{types:[]}]},{items:[{}]},{items:[{types:['a'],uuids:['b']}]},{items:[{types:['invalid filter']}]}]){const x=worker();await assert.rejects(x.run(body));assert.equal(x.calls.length,0);}
});


test('page refresh fires once after all cleanup batches and server verification, and never on failures or empty actions',async()=>{
 const many=fixture(Array.from({length:205},(_,i)=>item('p'+i,'new_chapter','добавлена новая глава в платном доступе')),{trackReload:true});
 await many.panel.load();assert.equal(many.reloads.length,0);await many.panel.clear('updates-paid');
 assert.deepEqual(many.reloads,[{key:'updates-paid',accountId:7,requests:3,remaining:0,posts:3}]);assert.equal(many.panel.state.busy,false);
 const failed=fixture([item('a','custom_notification')],{trackReload:true,writeFailure:true});await failed.panel.load();await failed.panel.clear('important');assert.equal(failed.reloads.length,0);
 const empty=fixture([],{trackReload:true});await empty.panel.load();await empty.panel.clear('all');assert.equal(empty.reloads.length,0);
});
