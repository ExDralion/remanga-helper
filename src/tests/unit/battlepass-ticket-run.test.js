const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const src=fs.readFileSync(`${__dirname}/../../tasks.js`,'utf8');
const planner=src.slice(src.indexOf('  async function buildTicketSpendPlan('),src.indexOf('  async function runTicketSpendInIframe('));
const runner=src.slice(src.indexOf('  async function runTicketSpendTask('),src.indexOf('  async function getDeckMeta('));
const chapter=(id,dir='known')=>({chapterId:id,titleName:dir,dir});
function planFixture(settings={},known=['known'],rows={known:[chapter(1)]}){
  const calls=[];
  const ctx=vm.createContext({smb:{loadSettings:async()=>settings},getCurrentUserProfile:async()=>({id:1}),getTicketBalanceFromUser:()=>10,
    getKnownTicketDirs:async()=>known,TICKET_LICENSED_SEED_DIRS:['seed'],TICKET_CHAPTER_SOURCE_DIRS:['ordinary'],TICKET_TITLE_POOL_LIMIT:70,TICKET_CANDIDATE_LIMIT:60,
    fetchPaidTicketChaptersFromTitle:async dir=>{calls.push(`chapters:${dir}`);return rows[dir]||[];},
    fetchCatalog:async()=>{calls.push('catalog');return{results:[{dir:'catalog',is_licensed:true}],next:null};},shuffleArray:a=>a});
  vm.runInContext(planner+';this.plan=buildTicketSpendPlan;',ctx);
  return{calls,plan:(opts={knownOnly:true})=>ctx.plan(()=>{},opts)};
}
test('ticket runs try a known source before scanning unrelated catalog pages',async()=>{
  const x=planFixture();const p=await x.plan();assert.equal(p.knownOnly,true);assert.deepEqual(x.calls,['chapters:known']);assert.equal(p.chapter.chapterId,1);
});
test('explicit title and blacklist settings also constrain cached ticket sources',async()=>{
  const x=planFixture({chapterBuyTitles:'manual'},['known'],{known:[chapter(1)],manual:[chapter(2,'manual')]});
  const p=await x.plan();assert.deepEqual(x.calls,['chapters:manual']);assert.equal(p.chapter.chapterId,2);
  const y=planFixture({chapterBuyBundleBlacklist:'known'},['known'],{seed:[chapter(3,'seed')]});
  assert.equal((await y.plan()).chapter.chapterId,3);assert.ok(!y.calls.includes('chapters:known'));
});
function runFixture(failure){
  let progressed=false,claimed=false;const calls=[],plans=[];const base={id:87,progress:0,goal:1,name:'Tickets'};
  const ctx=vm.createContext({assertTaskAutomatable:()=>{},isTicketSpendTask:()=>true,
    ticketPurchaseRequest:async()=>({purchased:false}),
    loadState:async()=>({tasks:[{...base,progress:progressed?1:0,claimed}]}),
    smb:{isTaskReady:t=>t.progress===1&&!t.claimed,claimTask:async()=>{claimed=true;}},
    buildTicketSpendPlan:async(_cb,opts)=>{plans.push(!!opts?.knownOnly);return opts?.knownOnly?{knownOnly:true,chapter:chapter(1),candidates:[chapter(1)]}:{candidates:[chapter(1),chapter(2)]};},
    runTicketSpendViaApi:async ch=>{calls.push(ch.chapterId);if(ch.chapterId===1&&failure)throw Error(failure);progressed=true;return{purchased:true};},
    isSkippableTicketChapterError:e=>/HTTP 404/.test(e.message),rememberTicketTitleDir:async()=>{},
    waitForTaskUpdate:async()=>({...base,progress:1})});
  vm.runInContext(runner+';this.run=runTicketSpendTask;',ctx);return{calls,plans,run:()=>ctx.run(base,()=>{})};
}
test('a definitive free/unavailable chapter expands selection once without retrying the same chapter',async()=>{
  const x=runFixture('Already free (HTTP 404)');const r=await x.run();assert.deepEqual(x.calls,[1,2]);assert.deepEqual(x.plans,[true,false]);assert.equal(r.claimed,true);
});
test('unknown purchase errors stop before spending a ticket on any replacement chapter',async()=>{
  const x=runFixture('Network timeout');await assert.rejects(x.run(),/повторные покупки остановлены/);assert.deepEqual(x.calls,[1]);assert.deepEqual(x.plans,[true]);
});
