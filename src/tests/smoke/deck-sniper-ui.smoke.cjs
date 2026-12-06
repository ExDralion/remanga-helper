/* Production view, real legacy/current styles and real click handlers. No site/account requests. */
const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('playwright-core');
const base=`${__dirname}/../..`,source=fs.readFileSync(`${base}/content.js`,'utf8');
const views=source.slice(source.indexOf('  function currentSniperProfile()'),source.indexOf('  async function refreshSniperCatalog('));
const handlers=source.slice(source.indexOf("    for (const button of shadow.querySelectorAll('[data-sniper-view]'))"),source.indexOf("    bindAction('packs-refresh'"));
const legacy=new Function(source.slice(source.indexOf('  function styles()'),source.lastIndexOf('\n})();'))+';return styles();')();
const version=JSON.parse(fs.readFileSync(`${base}/manifest.json`,'utf8')).version,output=`${base}/../artifacts/remanga-sniper-${version}`;
fs.mkdirSync(output,{recursive:true});
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.REMANGA_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
 try{
  const page=await browser.newPage({viewport:{width:1300,height:950}}),errors=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>r.abort());await page.setContent('<main></main>');
  for(const file of ['deck-sniper-policy.js','deck-sniper-view.js','interface-styles.js','interface-layout.js'])await page.addScriptTag({content:fs.readFileSync(`${base}/${file}`,'utf8')});
  await page.evaluate(legacy=>{
    const host=document.querySelector('main'),root=host.attachShadow({mode:'open'}),sheet=new CSSStyleSheet();sheet.replaceSync(legacy+ReMangaInterfaceStyles+'*{box-sizing:border-box}.shell{display:block!important;position:fixed!important;inset:10px!important;transform:none!important;width:calc(100vw - 20px)!important;height:calc(100vh - 20px)!important}.workspace{display:block!important;height:100%}.main-scroll{height:100%;overflow:auto}');root.adoptedStyleSheets=[sheet];root.innerHTML='<section class="shell theme-forest"><div class="workspace"><main class="main-scroll"><div id="app"></div></main></div></section>';window.root=root;
  },legacy);
  await page.addScriptTag({content:`
   let state,myUserId=1,sniperInnerTab='plan',sniperLoading=false,sniperMessage='';const shadow=root,localTab='packs',packsSubTab='sniper';
   function escapeHtml(v){return String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}const escapeAttr=escapeHtml;
   const vpMedia=v=>v,formatTime=v=>new Date(v).toLocaleTimeString('ru-RU');function captureScroll(){}async function refreshSniperCatalog(){}
   const calls=[];async function send(action,payload){calls.push({action,payload});await new Promise(resolve=>setTimeout(resolve,30));const p=currentSniperProfile();if(action==='rh_deck_sniper_configure'){const item=p.catalog.find(d=>d.shopItemId===payload.shopItemId);p.targets[payload.shopItemId]=payload.armed?{...item,deckId:item.id,quantity:payload.quantity,maxUnitCost:payload.maxUnitCost,status:'armed'}:{...p.targets[payload.shopItemId],status:'disabled'};}if(action==='rh_deck_sniper_toggle')p.enabled=payload.enabled;return state;}
   ${views}
   function bind(){const bindAction=(name,fn)=>shadow.querySelector('[data-action="'+name+'"]').addEventListener('click',fn);${handlers}}
   const interfaceUI=ReMangaInterface.create({storage:{get:async()=>({}),set:async()=>{}},getRoute:()=> 'packs'});
   function render(){root.querySelector('#app').innerHTML=deckSniperTab();bind();interfaceUI.bind(root);}const start=Date.now()+3600000;
   state={deckSniperProfiles:{'1':{enabled:true,targets:{999:{shopItemId:999,deckId:999,name:'Отменённая колода',status:'failed'}},catalog:[{id:244,shopItemId:6428,name:'Час испытаний',cost:1500,amount:5000,canBeSold:true,startAt:start},{id:250,shopItemId:6500,name:'Летние воспоминания',cost:900,amount:null,canBeSold:true,startAt:start+86400000,newUntil:Date.now()+100000},{id:277,shopItemId:6504,name:'Мозаика Желаний',cost:500,amount:262821,canBeSold:true,startAt:Date.now()-3600000},{id:99,shopItemId:99,name:'Отозвана сервером',cost:900,canBeSold:false,startAt:start}],logs:[{time:Date.now(),message:'Отменённая заявка сохранена только в журнале.'}]}}};render();window.fixture={calls,render,get profile(){return currentSniperProfile();},theme:name=>{root.querySelector('.shell').className='shell theme-'+name;}};
  `});
  assert.equal(await page.locator('.sniper-card').count(),3);
  const current=page.locator('[data-sniper-card="6504"]');
  assert.match(await current.innerText(),/В продаже/);assert.equal(await current.locator('[data-sniper-countdown]').count(),0);
  assert.match(await page.locator('[data-sniper-view="plan"]').innerText(),/Лимитные и будущие/);assert.equal(await page.getByText('Отменённая колода',{exact:true}).count(),0);assert.equal(await page.getByText('Отозвана сервером',{exact:true}).count(),0);
  assert.equal(await page.locator('.sniper-confirm').count(),0);assert.equal(await page.locator('.sniper-new').count(),0,'no duplicated discovery descriptions');
  const first=page.locator('[data-sniper-card="6428"]');await first.locator('[data-sniper-quick="10"]').click();assert.equal(await first.locator('[data-sniper-qty]').inputValue(),'10');assert.match(await first.locator('output').innerText(),/15[\s\u00a0]?000/);
  await first.locator('[data-sniper-prepare]').evaluate(el=>{el.click();el.click();});await page.waitForFunction(()=>{const card=document.querySelector('main').shadowRoot.querySelector('[data-sniper-card="6428"]');return !card.querySelector('[data-sniper-prepare]').disabled&&card.classList.contains('is-armed');});
  assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.action==='rh_deck_sniper_configure').length),1,'one click queues directly and a double-click cannot duplicate the request');
  assert.deepEqual(await page.evaluate(()=>fixture.calls[0].payload),{accountId:1,shopItemId:6428,quantity:10,maxUnitCost:1500,armed:true});
  assert.equal(await page.locator('.sniper-confirm').count(),0);assert.match(await first.locator('.sniper-title').innerText(),/В очереди/);
  assert.equal(await first.locator('.sniper-countdown').evaluate(el=>parseFloat(getComputedStyle(el).fontSize)),12,'countdown stays compact');
  await page.locator('.mswitch-track').click();await page.waitForFunction(()=>fixture.calls.some(c=>c.action==='rh_deck_sniper_toggle'));assert.equal(await page.evaluate(()=>fixture.calls.filter(c=>c.action==='rh_deck_sniper_toggle').length),1,'one switch click sends one change');
  await page.locator('.sniper-head .ui-help').click();assert.match(await page.getByRole('tooltip').innerText(),/без второго подтверждения/);await page.keyboard.press('Escape');
  for(const theme of ['forest','light','black','aurora','midnight']){await page.evaluate(name=>fixture.theme(name),theme);assert.ok(await first.evaluate(el=>el.scrollWidth<=el.clientWidth+1));assert.equal(await page.locator('.sniper-head').evaluate(el=>getComputedStyle(el,'::before').display),'none');if(['forest','light'].includes(theme))await page.screenshot({path:output+'/'+theme+'.png'});}
  await page.evaluate(()=>{fixture.profile.targets[6000]={deckId:1,shopItemId:6000,name:'Купленная колода',status:'completed',purchased:2,quantity:2,maxUnitCost:500,completedAt:Date.now(),startAt:Date.now()-86400000};fixture.render();});
  await page.locator('[data-sniper-view="purchased"]').click();assert.equal(await page.locator('.sniper-card.is-history').count(),1);assert.equal(await page.locator('[data-sniper-qty]').count(),0);assert.match(await page.locator('.sniper-history-state').innerText(),/Куплено ×2/);assert.equal(await page.locator('.sniper-card [data-sniper-countdown]').count(),0);
  await page.locator('[data-sniper-view="plan"]').click();for(const width of [700,560,390]){await page.setViewportSize({width,height:850});assert.ok(await page.locator('#app').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'canvas fits '+width);assert.ok(await first.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'card fits '+width);assert.ok((await first.boundingBox()).height<300,'compact mobile card');await page.screenshot({path:output+'/mobile-'+width+'.png'});}
  assert.deepEqual(errors,[]);console.log('Sniper UI passed: one-click queue with duplicate guard, single master switch, no confirmation, withdrawn/cancelled filtering, collapsed explanations, compact rows, history, five themes and mobile. No account requests.');
 }finally{await browser.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
