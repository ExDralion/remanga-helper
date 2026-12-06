const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(__dirname+'/../../content.js','utf8');
function fixture(){
 const handlers={};let calls=0,release,fail=false,mounted=false;
 const button={style:{},addEventListener:(type,handler)=>{handlers[type]=handler;}};
 const ctx=vm.createContext({viewPrivateBusy:false,viewPrivateRevealedId:'',
  document:{querySelector:selector=>selector.includes('rh-vp-card')&&mounted?{}:null,createElement:()=>button},
  vpReveal:async()=>{calls++;await new Promise(resolve=>{release=resolve;});if(fail)throw Error('HTTP 503');mounted=true;}
 });
 const start=source.indexOf('  function vpEnsureButton('),end=source.indexOf('  async function applyViewPrivate()',start);
 vm.runInContext(source.slice(start,end)+';vpEnsureButton("1",{appendChild(){}});',ctx);
 return {button,handlers,ctx,calls:()=>calls,release:()=>release(),fail:()=>{fail=true;}};
}
test('profile reveal button prevents duplicate loads and does not hide the native page before data arrives',async()=>{
 const x=fixture(),pending=x.handlers.click();
 assert.equal(x.button.disabled,true);assert.equal(x.button.textContent,'Загружаю…');
 assert.equal(x.ctx.viewPrivateRevealedId,'');await x.handlers.click();assert.equal(x.calls(),1);
 x.release();await pending;assert.equal(x.button.disabled,false);
});
test('a failed profile load leaves an enabled retry button instead of an unhandled rejection',async()=>{
 const x=fixture();x.fail();const pending=x.handlers.click();x.release();await pending;
 assert.equal(x.button.disabled,false);assert.equal(x.button.textContent,'Повторить загрузку');assert.match(x.button.title,/503/);
});
