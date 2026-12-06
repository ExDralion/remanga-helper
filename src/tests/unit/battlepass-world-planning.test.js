const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const source=fs.readFileSync(`${__dirname}/../../tasks.js`,'utf8');
test('new-title planning falls back to popular titles when the recent catalogue is empty',async()=>{
 const queries=[],messages=[];let id=0;
 const c=vm.createContext({WORLD_TRAVEL_PLAN_LIMIT:18,WORLD_TRAVEL_PROBE_BATCH_SIZE:4,WORLD_TRAVEL_QUERY_PAGES:6,
  getVisitedDirs:async()=>new Set(),getFailedSearchDirs:async()=>new Set(),getBlacklistedTitleDirs:async()=>new Set(),getViewedChapterIds:async()=>new Set(),
  getCandidateCacheBucket:()=>'',takeCachedTitleCandidates:async()=>[],createCandidateMap:()=>new Map(),addCandidate:()=>{},
  getFreeChapters:async()=>[{id:++id}],rememberTitleCandidateCache:async()=>{},
  fetchCatalog:async q=>{queries.push(q);return{results:q.ordering==='-chapter_date'?[]:Array.from({length:30},(_,i)=>({dir:String(i),avg_rating:30-i})),next:null};}
 });
 vm.runInContext(source.slice(source.indexOf('  async function buildWorldTravelPlan('),source.indexOf('  async function collectReadingChapterCountCandidates(')),c);
 const plan=await c.buildWorldTravelPlan({id:79,goal:10,progress:0},message=>messages.push(message));
 assert.deepEqual(queries.map(q=>[q.ordering,q.page]),[['-chapter_date',1],['-score',1]]);
 assert.equal(plan.selectedTitles.length,4);assert.equal(id,4);assert.ok(messages.length>0);
});
