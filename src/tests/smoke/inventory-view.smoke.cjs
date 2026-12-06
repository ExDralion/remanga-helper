'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const directory = `${__dirname}/../..`;
const source = fs.readFileSync(`${directory}/content.js`, 'utf8');
const section = source.slice(source.indexOf('  const INV_RANK_ORDER'), source.indexOf('  // Модалка карты (клик'));
const helpers = source.slice(source.indexOf('  // Search refreshes results only:'), source.indexOf('  function bindEvents()'));
const eventsStart = source.indexOf('  function bindEvents()');
const events = source.slice(source.indexOf('    // ===== Вкладка «Инвентарь» =====', eventsStart), source.indexOf('    // ===== Кастомизация =====', eventsStart));
const art = `${__dirname}/../../../artifacts/remanga-inventory-1.4.4`;
fs.mkdirSync(art, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    page.setDefaultTimeout(5000);
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html><body></body></html>');
    for (const file of ['inventory-view.js', 'interface-layout.js', 'interface-styles.js']) await page.addScriptTag({ content: fs.readFileSync(`${directory}/${file}`, 'utf8') });
    await page.addScriptTag({ content: `
      const host=document.createElement('div');document.body.append(host);const shadow=host.attachShadow({mode:'open'});
      const escapeHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const escapeAttr=escapeHtml;
      const captureScroll=()=>{},bindAction=()=>{},showError=error=>{throw error},isVideoUrl=value=>/\\.webm/.test(value);
      let invSubTab='cards',invCardsTab='overview',invRank='all',invBrowseRank='all',invSort='rank',invHideAwakened=false,invHideEV=false,invHideRE=false;
      let invQuery='',invTitle='all',invSameQuery='',invSameTitle='all',invVisibleLimit=80,cardInvLoading=false,invBusy='',invMsg=null,invConfirm=null,invCraftQueue=null,invSelectedCardId=0,invCardList=null,invResultCard=null;
      const invResultBindings=new WeakSet();
      const inventoryViewCache={remove:async()=>{}};let mergeCalls=0,mergedIds=[];
      const send=async(action,payload)=>{if(action!=='rh_merge_cards')throw Error('Unexpected action');mergeCalls++;mergedIds=payload.itemIds;return{stats:{lastMergeCard:{cardId:999,name:'Новая карта',titleId:10,title:'Страна самоцветов',rank:'E',accountId:10,consumedItemIds:payload.itemIds,mergeType:payload.type}}};};
      const make=(id,extra={})=>({cardId:id,name:'Персонаж '+id,titleId:100+id,title:'Тайтл '+id,rank:'F',count:1,itemIds:[1000+id],awakened:0,isUpgradable:true,...extra});
      let cardInv={userId:10,cards:[make(1,{name:'Бенитоит',titleId:10,title:'Страна самоцветов'}),make(2,{name:'Алмаз',titleId:10,title:'Страна самоцветов',count:2,itemIds:[1002,1202]}),make(3,{rank:'EV'}),make(4,{rank:'RE'}),make(5,{rank:'S',awakened:1,itemIds:[]}),make(6,{titleId:20,title:'Запертый тайтл',favorite:true,count:2,itemIds:[1006,1206]}),...Array.from({length:100},(_,i)=>make(i+10))]};
      ${section}
      ${helpers}
      function bindEvents(){${events}}
      const ui=ReMangaInterface.create({storage:{get:async()=>({}),set:async()=>{}},getRoute:()=> 'inventory'});
      function render(){shadow.innerHTML='<style>*{box-sizing:border-box}.shell{position:fixed;top:10px;left:10px;display:block!important;padding:20px;width:calc(100vw - 20px)!important;height:calc(100vh - 20px)!important}.main-scroll{height:100%;overflow:auto}.inv-card-cover{height:90px}.inv-card{display:grid}.inv-card-grid{display:grid}.empty{padding:20px}'+ReMangaInterfaceStyles+'</style><section class="shell theme-forest" data-ui-route="inventory"><main class="main-scroll">'+cardsInventoryView()+(invSelectedCardId?'<button data-inv-card-close data-test-preview>Закрыть превью</button>':'')+(invResultCard?'<div data-test-result>'+invResultCard.name+'</div>':'')+invConfirmModal()+'</main></section>';bindEvents();ui.bind(shadow);}
      render();window.inventoryTest={render,ui,get cards(){return cardInv.cards},get confirm(){return invConfirm},get merges(){return mergeCalls},get mergedIds(){return mergedIds},get selected(){return invSelectedCardId},switchTheme:name=>{shadow.querySelector('.shell').className='shell theme-'+name;}};
    ` });
    assert.equal(await page.locator('[data-inv-cards-tab="craft"]').count(), 0);
    assert.equal(await page.locator('.inv-stats').count(), 0);
    assert.equal(await page.locator('.inv-card').count(), 80);
    await page.locator('[data-inv-more]').click();
    assert.equal(await page.locator('.inv-card').count(), 106, 'all cards accessible beyond initial batch');
    const search = page.locator('[data-inv-search]');
    await search.pressSequentially('Бенитоит', { delay: 15 });
    assert.equal(await search.inputValue(), 'Бенитоит');
    assert.equal(await search.evaluate(el => el.getRootNode().activeElement === el), true, 'typing retains focus');
    assert.equal(await page.locator('.inv-card').count(), 1);
    await page.locator('.inv-card').click();
    assert.equal(await page.locator('[data-test-preview]').count(), 1, 'filtered card preview still works');
    await page.locator('[data-inv-card-close]').click();
    assert.equal(await search.inputValue(), 'Бенитоит', 'preview preserves filters');
    await search.fill('самоцветов');
    assert.equal(await page.locator('.inv-card').count(), 2);
    await search.fill('not present');
    assert.match(await page.locator('[data-inv-overview-results]').innerText(), /Карты не найдены/);
    await page.locator('[data-inv-reset]').click();
    await page.locator('[data-inv-hide-ev]').check();
    assert.equal(await page.locator('[data-inv-hide-re]').isChecked(), false);
    await page.locator('[data-inv-hide-re]').check();
    await page.locator('[data-inv-hide-awk]').check();
    assert.equal(await page.locator('.inv-card-rank').filter({ hasText: /^(EV|RE|S)$/ }).count(), 0);
    await page.getByRole('combobox', { name: 'Тайтл', exact: true }).click();
    await page.getByRole('searchbox', { name: 'Поиск вариантов' }).fill('самоцветов');
    await page.getByRole('option', { name: 'Страна самоцветов', exact: true }).click();
    assert.equal(await page.locator('.inv-card').count(), 2);
    await page.getByRole('combobox', { name: 'Ранг', exact: true }).click();
    await page.getByRole('option', { name: 'EV', exact: true }).click();
    assert.equal(await page.locator('.inv-card').count(), 0, 'rank, title and exclusions combine');
    await page.locator('[data-inv-cards-tab="same"]').click();
    assert.deepEqual(await page.locator('[data-inv-same-title] option').allTextContents(), ['Все тайтлы с парами', 'Страна самоцветов']);
    await page.locator('[data-inv-same-search]').pressSequentially('Самоцветов');
    assert.equal(await page.locator('[data-inv-merge]').count(), 1);
    await page.locator('[data-inv-merge]').click();
    await page.locator('[data-test-result]').waitFor();
    assert.equal(await page.locator('[data-inv-confirm-overlay]').count(), 0, 'explicit pair needs no extra confirmation');
    assert.equal(await page.evaluate(() => inventoryTest.merges), 1, 'one click sends exactly one mocked upgrade');
    assert.deepEqual(await page.evaluate(() => inventoryTest.mergedIds),[1001,1002],'Search preserves the explicitly displayed pair');
    assert.equal(await page.locator('[data-inv-same-search]').inputValue(), 'Самоцветов', 'result preserves the title search');
    await page.locator('[data-inv-same-search]').fill('Запертый');
    assert.equal(await page.locator('[data-inv-merge]').count(), 0, 'favorite-only title has no upgrade');
    await page.locator('[data-inv-same-search]').fill('');
    await page.locator('[data-inv-cards-tab="overview"]').click();
    assert.equal(await page.locator('[data-inv-hide-ev]').isChecked(), true, 'tab switching retains independent filters');
    await page.locator('[data-inv-reset]').click();
    for (const theme of ['forest','light','black','aurora','midnight']) {
      await page.evaluate(name => inventoryTest.switchTheme(name), theme);
      await page.screenshot({ path: art + '/fixture-' + theme + '.png' });
    }
    await page.setViewportSize({ width: 560, height: 760 });
    await page.getByRole('combobox', { name: 'Тайтл', exact: true }).click();
    const bounds = await page.locator('.ui-popover').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 560 && bounds.y >= 0 && bounds.y + bounds.height <= 760);
    await page.keyboard.press('Escape');
    assert.deepEqual(errors, []);
    console.log('Inventory browser smoke passed: search focus, combined filters, independent switches, owned-title picker, pagination, preview and one-click pair upgrade, five themes, mobile menu. No mutations.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
