const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../tasks.js`,'utf8');
const part=(a,b)=>source.slice(source.indexOf(a),source.indexOf(b,source.indexOf(a)));
const title=dir=>({dir,_matchedTags:['демоны'],_matchScore:1});
function planner({networkFailure=false,readAll=false}={}){
  const calls=[],catalog=[],blocked=new Set(['manual']);
  const c=vm.createContext({FILTER_CHAPTER_PROBE_BATCH_SIZE:4,
    getSearchField:()=> 'categories',extractTagNames:()=>['демоны'],
    getVisitedDirs:async()=>new Set(),getFailedSearchDirs:async()=>new Set(),getBlacklistedTitleDirs:async()=>blocked,
    getSearchCandidateCacheBucket:()=> 'bucket',takeCachedTitleCandidates:async()=>[],
    createCandidateMap:()=>new Map(),
    collectFilterCandidates:async(_f,_tags,map,_limit,opts)=>{catalog.push(opts?.ordering||'-chapter_date');for(const dir of opts?.ordering==='-score'?['fresh','manual']:['read','manual'])map.set(dir,title(dir));return[{id:15,name:'демоны'}];},
    enrichCandidates:async(_f,_tags,map,visited,failed)=>[...map.values()].filter(t=>!visited.has(t.dir)&&!failed.has(t.dir)),
    filterStrongTagCandidates:items=>({candidates:items,minMatchScore:1,maxMatchScore:1}),
    getTagCoverageKey:s=>s,getTitleLicenseBlockReason:()=>'',
    getFreeChapters:async(dir,_limit,opts)=>{calls.push({dir,opts});if(dir==='read'&&networkFailure)throw Error('HTTP 503');return dir==='fresh'&&!readAll?[{id:42,url:'/chapter/42'}]:[];},
    rememberTitleCandidateCache:async()=>{}});
  vm.runInContext(part('  async function buildSearchTaskPlan(','  function mapPlanChapters(')+';this.plan=buildSearchTaskPlan;',c);
  return{calls,catalog,run:()=>c.plan({id:110,goal:3,progress:2})};
}
test('a fully read recent shortlist falls back to a different catalog order without probing the same book twice',async()=>{
  const x=planner(),p=await x.run();assert.deepEqual(Array.from(p.selectedTitles,t=>t.dir),['fresh']);
  assert.deepEqual(x.calls.map(c=>c.dir),['read','fresh']);assert.equal(x.catalog[0],'-chapter_date');assert.ok(x.catalog.includes('-score'));
  assert.equal(x.calls[1].opts.requireFree,true);assert.equal(p.diagnostics.noUnreadFreeChapters,1);
});
test('catalog filters start with recent updates and expanded searches preserve their page offset',async()=>{
  const calls=[],c=vm.createContext({TITLE_POOL_LIMIT:30,FILTER_QUERY_PAGES:3,FILTER_TAG_GROUP_SIZE:4,
    resolveTagId:async()=>15,fetchCatalog:async q=>{calls.push(q);return{results:Array.from({length:12},(_,i)=>title('fresh'+i)),next:null};},
    countMatchingTags:()=>1,addCandidate:(map,t)=>map.set(t.dir,t)});
  vm.runInContext(part('  async function collectFilterCandidates(','  async function collectFilterCandidatesLegacy(')+';this.collect=collectFilterCandidates;',c);
  await c.collect('categories',['демоны'],new Map(),1);
  assert.equal(calls[0].ordering,'-chapter_date');assert.equal(calls[0].page,1);
  await c.collect('categories',['демоны'],new Map(),1,{startPage:2});assert.equal(calls[1].page,2);
});
test('a manual blacklist remains enforced in expanded and fresh searches',async()=>{
  const x=planner();await x.run();assert.ok(!x.calls.some(c=>c.dir==='manual'));
});
test('temporary chapter request failures are reported and another healthy title can still be selected',async()=>{
  const x=planner({networkFailure:true}),p=await x.run();assert.equal(p.selectedTitles.length,1);
  assert.match(p.diagnostics.errors[0],/503/);assert.equal(p.diagnostics.checkedTitles,2);
});
test('a genuinely exhausted search remains incomplete and contains useful diagnostics',async()=>{
  const x=planner({readAll:true}),p=await x.run();assert.equal(p.selectedTitles.length,0);
  assert.equal(p.diagnostics.checkedTitles,2);assert.equal(p.diagnostics.noUnreadFreeChapters,2);
});
function runner(pending=false){
  let claimed=false;const reads=[],visited=[],base={id:110,progress:2,goal:3,name:'Categories'};
  const c=vm.createContext({READING_FAST_CHUNK_SIZE:3,READING_FAST_ITEM_DELAY_MS:150,LIKE_FAST_CHUNK_SIZE:3,
    ReMangaApi:{documentToken:()=> 'account-token'},assertTaskAutomatable:()=>{},isAutoSearchTask:()=>true,
    smb:{activeAccountId:7,isTaskReady:t=>t.progress>=3&&!t.claimed,sleep:async()=>{},claimTask:async()=>{claimed=true;}},
    loadState:async()=>({tasks:[{...base,progress:claimed?3:2,claimed}]}),
    buildSearchTaskPlan:async()=>({selectedTitles:[1,2,3,4].map(id=>({dir:'fresh'+id,chapterId:id})),tagNames:['демоны']}),
    getReadableChapterLabel:c=>c.dir,submitChapterView:async id=>{reads.push(id);},rememberViewedChapter:async()=>{},
    rememberVisitedTitle:async(_id,dir)=>visited.push(dir),loadTaskProgress:async()=>({tasks:[base]}),
    waitForTaskUpdate:async(_id,_predicate,opts)=>{assert.equal(opts.attempts,26);return{...base,progress:pending?2:3};}});
  vm.runInContext(part('  async function runSearchTask(','  async function runWorldTravelTask(')+
    part('  async function runAcceptedChapterChunks(','  async function runFastChapterReadChunks(')+';this.run=runSearchTask;',c);
  return{reads,visited,run:()=>c.run(base)};
}
test('category tasks read only their missing budget and wait for delayed server credit',async()=>{
  const x=runner(),r=await x.run();assert.deepEqual(x.reads,[1]);assert.deepEqual(x.visited,['fresh1']);
  assert.equal(r.after.progress,3);assert.equal(r.claimed,true);
});
test('uncredited accepted reading stays pending without extra chapters or a false completion',async()=>{
  const x=runner(true),r=await x.run();assert.deepEqual(x.reads,[1]);assert.equal(r.claimed,false);
  assert.equal(r.pendingConfirmation,true);assert.equal(r.after.progress,2);
});
test('search chapter checks expose request failures and always exclude locked chapters',async()=>{
  let broken=true;
  const c=vm.createContext({refreshHelperReadingFilters:async()=>{},getTitleDetails:async()=>({branches:[{id:1}]}),
    getTitleLicenseBlockReason:()=>'',getUnreadChapterStartIndex:()=>0,helperSkipLockedCache:false,
    isLockedChapter:t=>!!t.is_paid,isViewedChapter:()=>false,siteUrl:p=>p,
    fetchCachedChapterPage:async()=>{if(broken)throw Error('HTTP 503');return{results:[{id:1,is_published:true,is_paid:true},{id:2,is_published:true}]};}});
  vm.runInContext(part('  async function getFreeChapters(','  async function getLikableChapters(')+';this.free=getFreeChapters;',c);
  await assert.rejects(c.free('test',1,{strictErrors:true}),/503/);broken=false;
  assert.deepEqual(Array.from(await c.free('test',1,{requireFree:true}),t=>t.id),[2]);
});
