'use strict';
const fs=require('fs'),assert=require('node:assert/strict'),{chromium}=require('playwright-core');
const base=__dirname+'/../..',source=fs.readFileSync(base+'/content.js','utf8');
const legacy=new Function(source.slice(source.indexOf('  function styles()'),source.lastIndexOf('\n})();'))+';return styles();')();
const running=source.slice(source.indexOf('  function runningPanel()'),source.indexOf('  function statBox('));
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.REMANGA_TEST_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'});
  try{
    const page=await browser.newPage({viewport:{width:1100,height:800}});await page.setContent('<main id="fixture"></main>');
    await page.addScriptTag({content:fs.readFileSync(base+'/interface-styles.js','utf8')});
    await page.evaluate(({legacy,running})=>{
      const state={running:{type:'lightning',phase:'reading',current:'Читаю главу 347 (Перерождение в Бессмертного Ли) '.repeat(8)}};
      const render=new Function('state','normaRunProgress','runLabel','escapeHtml',running+';return runningPanel();');
      const html=render(state,()=>({pct:null,label:'Норма · чтение · 52 гл.'}),()=>'',s=>s.replace(/[<>]/g,''));
      const style=document.createElement('style');style.textContent=legacy+ReMangaInterfaceStyles+'.shell{position:fixed!important;inset:10px!important;transform:none!important;display:block!important;width:calc(100vw - 20px)!important;height:calc(100vh - 20px)!important}.workspace{height:100%;display:block!important}.main-scroll{height:100%;overflow:auto}';document.head.append(style);
      document.querySelector('#fixture').innerHTML='<section class="shell theme-forest"><div class="workspace"><main class="main-scroll">'+html+'</main></div></section>';
    },{legacy,running});
    for(const width of [1100,560]){
      await page.setViewportSize({width,height:800});
      for(const theme of ['forest','light','black','aurora','midnight']){
        await page.locator('.shell').evaluate((el,theme)=>{el.className='shell theme-'+theme;},theme);
        const box=await page.locator('.now').evaluate(el=>({background:getComputedStyle(el).backgroundColor,image:getComputedStyle(el).backgroundImage,left:getComputedStyle(el).borderLeftWidth,right:getComputedStyle(el).borderRightWidth,scroll:el.scrollWidth,width:el.clientWidth,textOverflow:getComputedStyle(el.querySelector('.now-cur')).overflow,wrap:getComputedStyle(el.querySelector('.now-cur')).whiteSpace}));
        assert.equal(box.background,'rgba(0, 0, 0, 0)');assert.equal(box.image,'none');assert.equal(box.left,'0px');assert.equal(box.right,'0px');assert.ok(box.scroll<=box.width+1);assert.equal(box.textOverflow,'visible');assert.equal(box.wrap,'normal');
      }
    }
    fs.mkdirSync('artifacts/norma-progress',{recursive:true});await page.screenshot({path:'artifacts/norma-progress/mobile.png'});
    console.log('Norm progress passed: actual running-panel markup and legacy/theme styles, no rectangular background or clipped text, five themes and mobile.');
  }finally{await browser.close();}
})().catch(error=>{console.error(error.stack);process.exitCode=1;});
