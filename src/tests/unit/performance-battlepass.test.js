const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm');
const source=fs.readFileSync(path.join(__dirname,'../../battlepass-background.js'),'utf8');
const start=source.indexOf('async function getBattlepassState('),end=source.indexOf('async function fetchBattlepassStateScript(',start);
function fixture(){const c=vm.createContext({Date,JSON,Boolean,Number,Error});vm.runInContext(`
 let token='first',calls=0,changeDuringRead=false;
 const BATTLEPASS_STATE_CACHE_TTL_MS=10000;let battlepassStateCache={data:null};
 const resolveRemangaTabId=async()=>1,getTabSafe=async()=>({url:'https://remanga.org/'}),getRemangaSiteContext=()=>({origin:'https://remanga.org'});
 const ReMangaApi={extensionToken:async()=>token};
 const fetchBattlepassStateScript=async()=>{calls++;const owner=token;if(changeDuringRead)token='changed';return {tasksPayload:{owner},currentPayload:{owner}};};
 ${source.slice(start,end)}
 globalThis.load=()=>getBattlepassState({}, {tab:{id:1,windowId:1}});globalThis.switchAccount=()=>{token='second';};globalThis.calls=()=>calls;globalThis.race=()=>{changeDuringRead=true;};
 `,c);return c;}
test('Battlepass state cache is keyed by the current auth scope rather than only by the browser tab',async()=>{const c=fixture();assert.equal((await c.load()).currentPayload.owner,'first');assert.equal((await c.load()).cached,true);assert.equal(c.calls(),1);c.switchAccount();assert.equal((await c.load()).currentPayload.owner,'second');assert.equal(c.calls(),2);});
test('an account change during a Battlepass fetch discards that response before it can enter the cache',async()=>{const c=fixture();c.race();await assert.rejects(c.load(),/Аккаунт сменился/);});
