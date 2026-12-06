const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm'),path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../../content.js'),'utf8');
const start=source.indexOf('  async function getMyUserId('),end=source.indexOf('  async function peopleSearch(',start);
function harness(){
 const c=vm.createContext({Date,Number,Promise,Error});
 vm.runInContext(`
 let profile=10,networkError=false,cacheGate=null,myUserId=0,myUserIdCheckedAt=0,myUserIdRequest=null;
 let cardInv=null,customInv={},customInvCheckedAt=0,bpHostEl=null,bpMountedSubTab='',bpMountedAt=0,bpMountPending=false,bpRenderGeneration=0;
 let sniperArm=null,invConfirm=null,invSelectedCardId=0;
 let localTab='inventory',inventoryIdentityPending=false,ownedViewSequence=0,invSubTab='cards',customCat='avatars',invMsg=null;
 let packsSubTab='mine',shopDecks=[],state={packsAccountId:0},error='';
 const window={SMBP:{invalidateViewCache(){}}};
 const rhApi=async()=>{if(networkError)throw Error('Failed to fetch');return {ok:!!profile,status:profile?200:401,data:profile?{id:profile}:{detail:'login'}};};
 const apiErrText=()=> 'login';const render=()=>{};const showError=e=>{error=e.message;};
 const scanInventoryCards=async()=>{},loadCustomInv=async()=>{};
 const inventoryViewCache={read:async owner=>{if(cacheGate)await cacheGate;return {userId:owner,checkedAt:Date.now(),cards:[{id:owner}]};}};
 ${source.slice(start,end)}
 globalThis.read=()=>({owner:myUserId,pending:inventoryIdentityPending,cardOwner:cardInv?.userId,error});
 globalThis.enter=()=>enterOwnedView('inventory');globalThis.check=()=>getMyUserId(true);
 globalThis.profile=id=>{profile=id;};globalThis.gate=value=>{cacheGate=value;};globalThis.failNetwork=()=>{networkError=true;};
 `,c);return c;
}
test('cached inventory appears only after account verification and is replaced when the account changes',async()=>{
 const c=harness();await c.enter();assert.equal(c.read().cardOwner,10);
 c.profile(20);await c.enter();assert.equal(c.read().owner,20);assert.equal(c.read().cardOwner,20);assert.equal(c.read().pending,false);
 c.profile(0);await c.enter();assert.equal(c.read().owner,0);assert.equal(c.read().cardOwner,undefined);assert.equal(c.read().error,'login');
});
test('a late disk-cache response cannot restore inventory from the previous account',async()=>{
 const c=harness();let release;c.gate(new Promise(r=>{release=r;}));
 const entering=c.enter();await new Promise(setImmediate);c.profile(20);await c.check();release();await entering;
 assert.equal(c.read().owner,20);assert.equal(c.read().cardOwner,undefined);
});

test('a failed identity check cannot fall back to a previously verified account inventory',async()=>{const c=harness();await c.enter();assert.equal(c.read().cardOwner,10);c.failNetwork();await c.enter();assert.equal(c.read().owner,0);assert.equal(c.read().cardOwner,undefined);});
