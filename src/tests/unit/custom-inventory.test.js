const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../content.js`,'utf8');
const section=source.slice(source.indexOf('  const CUSTOM_CATS ='),source.indexOf('  function packsTab()'));
function fixture({failType='',switched=false}={}) {
  const calls=[],writes=[];
  const c=vm.createContext({Date,Number,Error,ReMangaReadCache:require('../../performance/read-cache'),
    inventoryViewCache:{write:async(...args)=>writes.push(args)},
    getMyUserId:async force=>force&&switched?8:7,
    rhApi:async(path,options)=>{
      calls.push({path,options});
      const q=new URL(path,'https://remanga.org').searchParams,type=q.get('item_type'),page=Number(q.get('page'));
      assert.ok(path.startsWith('/api/v2/inventory/items/customizations/7/?'));
      if(type===failType)return {ok:false,status:429,data:{detail:'429'}};
      const id={avatar:10,frame:20,wallpaper:30,theme:40,pack:50}[type];assert.ok(id,'valid native item type');
      const item={id:id+page,is_bought:false,is_using:type==='frame'};
      if(type==='theme')item.theme={name:'Theme',cover:{high:'theme.webp'}};
      else if(type==='pack')item.emoji_pack={name:'Emoji',emojis:[{image:{high:'emoji.webp'}}]};
      else item.image_item={type,name:type,image:{high:type==='avatar'?'avatar.webm':`${type}.webp`}};
      return {ok:true,status:200,data:{results:[item],next:type==='frame'&&page===1?'/api/v2/inventory/items/customizations/7/?page=2':null}};
    },captureScroll:()=>{},render:()=>{},apiErrText:data=>data.detail,vpMedia:value=>value,
    escapeHtml:value=>String(value),escapeAttr:value=>String(value),isVideoUrl:value=>/\.(webm|mp4)(\?|$)/i.test(value)});
  vm.runInContext(`let customLoading=false,customMsg=null,customInv={avatars:[{id:99}]},customInvCheckedAt=1,myUserId=7,customCat='avatars',customBusy=0;${section}
    globalThis.load=loadCustomInv;globalThis.view=customInventoryView;globalThis.read=()=>({buckets:customInv,loading:customLoading,message:customMsg});`,c);
  return {c,calls,writes};
}
test('custom inventory loads every native category, preserving type on pagination and free items',async()=>{
  const x=fixture();await x.c.load('avatars');
  const {buckets,loading,message}=x.c.read();assert.equal(message,null);assert.equal(loading,false);
  assert.deepEqual(Object.fromEntries(Object.entries(buckets).map(([key,list])=>[key,list.length])),{avatars:1,frames:2,wallpapers:1,theme:1,emoji:1});
  assert.equal(buckets.frames[1].isUsing,true);assert.equal(buckets.emoji[0].image,'emoji.webp');
  assert.ok(x.calls.some(c=>c.path.endsWith('item_type=frame&page=2')));
  assert.ok(x.calls.every(c=>!c.options?.method||c.options.method==='GET'));
  assert.equal(x.writes.length,1);assert.equal(x.writes[0][0],7);
  assert.match(x.c.view(),/<video src="avatar.webm" autoplay loop muted playsinline>/);
  assert.doesNotMatch(x.c.view(),/<img src="avatar.webm"/);
});
test('a failed later category preserves the last complete inventory and stops loading',async()=>{
  const x=fixture({failType:'wallpaper'});await x.c.load('avatars');
  assert.equal(x.c.read().buckets.avatars[0].id,99);assert.equal(x.c.read().loading,false);
  assert.match(x.c.read().message.msg,/429/);assert.equal(x.writes.length,0);
  assert.ok(!x.calls.some(c=>/item_type=(theme|pack)/.test(c.path)));
});
test('an account switch rejects the completed read before publishing or caching it',async()=>{
  const x=fixture({switched:true});await x.c.load('avatars');
  assert.match(x.c.read().message.msg,/Аккаунт сменился/);assert.equal(x.writes.length,0);
  assert.equal(x.c.read().buckets.avatars[0].id,99);assert.equal(x.c.read().loading,false);
});
