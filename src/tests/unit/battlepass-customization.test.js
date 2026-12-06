const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../tasks.js`,'utf8');
function fixture({unknownOriginal=false,failedVerification=false,paginated=false}={}){
  let owner=7,asset=unknownOriginal?'uploaded':'old',sent=[];
  const items=[{id:10,image_item:{type:'wallpaper',image:{high:'old'}},is_using:false},
    {id:20,image_item:{type:'wallpaper',image:{high:'new'}},is_using:false}];
  const c=vm.createContext({URL,REMANGA_API_ORIGIN:'https://api.remanga.org',smb:{sleep:async()=>{}},
    fetchCurrentUser:async()=>({id:owner,wallpaper:{high:failedVerification&&asset==='new'?'unexpected':asset}}),
    runRemangaApiRequest:async(path,opts={})=>{
      sent.push({path,...opts});
      if(!opts.method)return{data:paginated
        ? {results:[path.includes('page=1')?items[0]:items[1]],next:path.includes('page=1')?'?page=2':null}
        : {results:items,next:null}};
      if(path.endsWith('put-on/'))asset=opts.body.item_id===10?'old':'new';else asset='';
      return{ok:true};
    }});
  vm.runInContext(source.slice(source.indexOf('  const INVENTORY_CATEGORY_META ='),source.indexOf('  function parseEmbeddedInventoryState('))+
    source.slice(source.indexOf('  function coerceCustomizationCandidate('),source.indexOf('  async function buildInventoryPlan('))+
    ';this.swap=swapCustomizationViaApi;this.restore=restoreCustomizationViaApi;',c);
  const plan={userId:7,equippedImages:{wallpapers:asset}};
  return {c,sent,plan,owner:id=>{owner=id;},asset:()=>asset};
}
test('customization uses current native inventory route, preserves item type during pagination and finds equipped item without is_using',async()=>{
  const x=fixture({paginated:true}),r=await x.c.swap(x.plan,'wallpapers');
  assert.equal(x.sent[0].path,'/api/v2/inventory/items/customizations/7/?item_type=wallpaper&page=1');
  assert.equal(x.sent[1].path,'/api/v2/inventory/items/customizations/7/?item_type=wallpaper&page=2');
  assert.equal(r.equippedItemId,10);assert.equal(x.asset(),'new');
  await x.c.restore(x.plan,{categoryKey:'wallpapers',itemId:r.equippedItemId,imageUrl:r.equippedImage});
  assert.equal(x.asset(),'old');
  assert.deepEqual(x.sent.filter(v=>v.method).map(v=>v.body.item_id),[20,10]);
});
test('an uploaded or missing original is never replaced when it cannot be restored',async()=>{
  const x=fixture({unknownOriginal:true});assert.equal(await x.c.swap(x.plan,'wallpapers'),null);
  assert.equal(x.sent.filter(v=>v.method).length,0);
});
test('a failed verification restores the original before propagating the error',async()=>{
  const x=fixture({failedVerification:true});await assert.rejects(x.c.swap(x.plan,'wallpapers'),/не применил/);
  assert.equal(x.asset(),'old');assert.deepEqual(x.sent.filter(v=>v.method).map(v=>v.body.item_id),[20,10]);
});
test('switching account prevents changing the other account or restoring onto it',async()=>{
  const x=fixture();x.owner(8);await assert.rejects(x.c.swap(x.plan,'wallpapers'),/Аккаунт изменился/);
  assert.equal(x.sent.filter(v=>v.method).length,0);
});
test('runtime API errors retain HTTP status and endpoint without dumping HTML into the task log',async()=>{
  const c=vm.createContext({sendRuntimeMessage:async()=>({ok:false,status:404,text:'<!doctype html><html>Not Found</html>'})});
  vm.runInContext(source.slice(source.indexOf('  function remangaApiResponseError('),source.indexOf('  const INVENTORY_CATEGORY_META ='))+';this.request=runRemangaApiRequest;',c);
  await assert.rejects(c.request('/api/old/'),e=>e.status===404&&e.message.includes('/api/old/')&&!e.message.includes('<html>'));
});
test('direct Battlepass API errors also keep HTML out of the user-facing message',async()=>{
  const shared=fs.readFileSync(`${__dirname}/../../shared.js`,'utf8');
  const c=vm.createContext({window:{},location:{origin:'https://remanga.org'},
    ReMangaApi:{fetch:async()=>({ok:false,status:404,text:async()=>'<!doctype html><html><body>Not Found</body></html>'})},
    recordApiDiagnostic:()=>{}});
  vm.runInContext(shared.slice(shared.indexOf('  async function api(path,'),shared.indexOf('  const apiGet = path =>'))+';this.request=api;',c);
  await assert.rejects(c.request('/api/outdated/'),e=>e.message.includes('/api/outdated/')&&e.message.includes('HTTP 404')&&!e.message.includes('<html>'));
});
