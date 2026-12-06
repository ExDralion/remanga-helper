const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright-core');
const base=path.join(__dirname,'../..'),source=fs.readFileSync(path.join(base,'content.js'),'utf8');
const styles=new Function(source.slice(source.indexOf('  function styles()'),source.lastIndexOf('\n})();'))+';return styles();')();
const fragment=source.slice(source.indexOf('  function normaStatBox('),source.indexOf('  function likesTab()'));
(async()=>{
  const browser=await chromium.launch({headless:true,...(process.env.REMANGA_TEST_BROWSER?{executablePath:process.env.REMANGA_TEST_BROWSER}:{channel:'msedge'})});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:950}}),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.setContent('<main id="fixture"></main>');
    await page.addScriptTag({path:path.join(base,'norma-rewards.js')});
    await page.addScriptTag({path:path.join(base,'interface-styles.js')});
    // Synthetic account and balance; independent of local data and artifacts.
    const day='2026-12-02';
    const status={day,balance:1000,serverCheckOk:true,serverVerifiedAt:Date.parse('2026-12-02T14:00:00Z'),
      today:{day,ok:true,readingEvents:20,readingSum:160,commentEvents:10,commentSum:150,
        giftEvents:3,giftSum:152,giftByType:{28:47,34:100,36:5},creditedTotal:462,total:-338,debitSum:-800,
        credits:[{t:'2026-12-02T14:26:41Z',ty:2,am:-500},{t:'2026-12-02T14:26:40Z',ty:2,am:-300},
          ...Array.from({length:20},()=>({t:'2026-12-02T11:00:00Z',ty:27,am:8})),
          ...Array.from({length:10},()=>({t:'2026-12-02T10:00:00Z',ty:26,am:15}))]}};
    const state={settings:{commentsCount:10,dailyChaptersTarget:250},lightning:{day,readingPlateau:true,commentsDone:10,chapterIdsToday:[]}};
    const guild={profile:{id:1,main_club:{dir:'main',name:'Основная гильдия'}},guild:{
      level_info:{bonuses:{coins_chance_multiplier:1.5}},regression:{bonuses:{coins_boost:25}},
      perks:Array.from({length:5},(_,i)=>({level:i+1,bonuses:{coins_boost:5}}))}};
    await page.evaluate(({fragment,styles,status,state,guild})=>{
      status.multiplier=ReMangaNormaRewards.multiplier(guild.profile,guild.guild);
      state.settings.hideNormaLog=false;state.settings.hideNormaMult=false;
      const render=new Function('state','lightningStatus','ReMangaNormaRewards','escapeHtml','lightningCheckBusy','Date',fragment+';return chaptersTab();');
      const FakeDate=class extends Date{static now(){return Date.parse('2026-12-02T14:00:00Z');}};
      const escape=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const style=document.createElement('style');style.textContent=styles+ReMangaInterfaceStyles+'.shell{position:relative!important;inset:auto!important;transform:none!important;display:block!important;width:100%!important;height:auto!important}.workspace{display:block!important}.main-scroll{padding:16px}body{margin:0}';document.head.append(style);
      document.querySelector('#fixture').innerHTML='<section class="shell theme-forest"><div class="workspace"><main class="main-scroll">'+render(state,status,ReMangaNormaRewards,escape,false,FakeDate)+'</main></div></section>';
    },{fragment,styles,status,state,guild});
    const text=await page.locator('.main-scroll').innerText();
    assert.match(text,/357 ⚡/);assert.match(text,/чтение 160 · комментарии 150 · вход 47/);
    assert.match(text,/Баланс после нормы/);assert.match(text,/1000 ⚡/);
    assert.match(text,/Получено 357 ⚡ · осталось 0 ⚡/);assert.match(text,/×2,393/);
    assert.equal(await page.locator('.ll-amt.neg').count(),0);
    for(const amount of await page.locator('.ll-amt').allTextContents())assert.match(amount,/^\+\d/);
    assert.doesNotMatch(text,/-500|-300|➖|Δ /);
    const layouts=[];
    for(const width of [1100,560,390]){
      await page.setViewportSize({width,height:950});
      const layout=await page.locator('.main-scroll').evaluate(el=>({width:el.clientWidth,scroll:el.scrollWidth}));
      assert.ok(layout.scroll<=layout.width+1,JSON.stringify({width,...layout}));layouts.push({viewport:width,...layout});
    }
    assert.deepEqual(errors,[]);
    const dir=path.join(base,'../artifacts/remanga-norma-rewards-2026-12-02');
    await page.screenshot({path:path.join(dir,'norma-mobile.png'),fullPage:true});
    fs.writeFileSync(path.join(dir,'ui-smoke.json'),JSON.stringify({layouts,errors,logRows:await page.locator('.ll-row').count()},null,2));
    console.log('Norm rewards UI passed: synthetic fixture, income-only log, exact 357 reward, 1000 ending balance, corrected ×2.393 buffs, three widths, no page errors.');
  }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
