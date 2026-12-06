'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const base = `${__dirname}/../..`, source = fs.readFileSync(`${base}/content.js`, 'utf8');
const slice = (a, b) => source.slice(source.indexOf(a), source.indexOf(b, source.indexOf(a)));
const modal = slice('  function invCardModal()', '  // Загрузка под-вида');
const bindings = slice('  function bindInventoryCardModal(', '  function bindInventoryResults(');
const legacy = new Function(source.slice(source.indexOf('  function styles()'), source.lastIndexOf('\n})();')) + ';return styles();')();
const artifact = `${__dirname}/../../../artifacts/remanga-card-detail-1.5.40`;
fs.mkdirSync(artifact, { recursive: true });
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const p = await browser.newPage({ viewport: { width: 1300, height: 900 } }), errors = [];
    p.on('pageerror', e => errors.push(e.message));
    await p.route('https://**', r => r.abort());
    await p.setContent('<!doctype html><body></body>');
    await p.addScriptTag({ content: fs.readFileSync(`${base}/interface-styles.js`, 'utf8') });
    await p.addScriptTag({ content: `
      const host=document.createElement('div');document.body.append(host);const shadow=host.attachShadow({mode:'open'});
      let theme='midnight',invResultCard=null,invSelectedCardId=1,invCardList=null;
      const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const escapeAttr=escapeHtml,isVideoUrl=v=>/\\.webm(?:\\?|$)/i.test(v),activeHelperTheme=()=>theme,showError=e=>{throw e;};
      const card={cardId:1,name:'Ируки',rank:'E',title:'Безграничный маг',titleDir:'infinite',author:'син',authorId:226932,count:3,awakened:1,isUpgradable:true,score:0,owners:63,issued:64,wishes:2,exchange:0,description:'<b>Описание карты</b>',battle:{potential:4,enhancement:2,atk:320,defense:170,hp:1200,skillName:'Боевой навык',skillDesc:'Описание навыка',skillStar:3},image:'data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="400" height="600"%3E%3Crect fill="%23203440" width="400" height="600"/%3E%3C/svg%3E'};
      const cardInv={cards:[card]};let opened=[];
      ${modal}\n${bindings}
      function render(){shadow.innerHTML='<style>'+${JSON.stringify(legacy)}+ReMangaInterfaceStyles+'</style>'+invCardModal();bindInventoryCardModal(shadow);}
      async function invOpenCardList(type,cardId){opened.push({type,cardId});invCardList={type,items:[],sources:{can_be_obtained_via_upgrade:true}};render();}
      window.fixture={set(t,result=false){theme=t;invSelectedCardId=1;invResultCard=result?{...card}:null;invCardList=null;render();},long(){card.name='Очень длинное имя персонажа '.repeat(5);card.title='Очень длинное название произведения '.repeat(5);card.description='Подробное описание. '.repeat(80);render();},unknown(){delete card.issued;delete card.score;card.battle=null;render();},get opened(){return opened;}};fixture.set('midnight');
    ` });
    for (const theme of ['midnight', 'light', 'black', 'aurora', 'forest']) {
      await p.evaluate(theme => fixture.set(theme, true), theme);
      const layout = await p.locator('.cardx-layout').boundingBox(), art = await p.locator('.cardx-cover').boundingBox(), info = await p.locator('.cardx-details').boundingBox();
      assert.ok(art.width <= 321 && info.x > art.x + art.width, 'desktop keeps artwork next to details');
      assert.ok(layout.width > 700);
      assert.equal(await p.locator('.cardx-won').count(), 1);
      assert.match(await p.locator('.cardx-metrics').innerText(), /Выпущено\s+64/);
      assert.match(await p.locator('.cardx-facts').first().innerText(), /Рейтинг\s+0/);
      assert.match(await p.locator('.cardx-owned').innerText(), /3\s+шт\./);
      assert.match(await p.locator('.cardx-battle').innerText(), /Атака\s+320/);
      assert.equal(await p.locator('.cardx-help').first().getAttribute('title').then(Boolean), true);
      const colors = await p.locator('.cardx-name').evaluate(n => ({ text: getComputedStyle(n).color, bg: getComputedStyle(n.closest('.cardx-overlay')).getPropertyValue('--ui-bg').trim() }));
      assert.equal(colors.text, theme === 'light' ? 'rgb(32, 39, 56)' : theme === 'black' ? 'rgb(237, 237, 237)' : theme === 'forest' ? 'rgb(230, 239, 228)' : theme === 'aurora' ? 'rgb(228, 244, 247)' : 'rgb(233, 237, 246)');
      assert.equal(await p.locator('.cardx-modal').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true);
      await p.screenshot({ path: `${artifact}/${theme}.png` });
    }
    await p.locator('[data-card-list="sources"]').click();
    assert.match(await p.locator('.cardx-list-body').innerText(), /Можно получить прокачкой/);
    await p.locator('[data-card-list-back]').click();
    assert.equal(await p.locator('.cardx-won').count(), 1, 'returning from sources preserves the receipt');
    await p.locator('[data-card-list="wishes"]').click();
    assert.match(await p.locator('.cardx-list-body').innerText(), /Пока никто/);
    assert.deepEqual(await p.evaluate(() => fixture.opened), [{ type: 'sources', cardId: 1 }, { type: 'wishes', cardId: 1 }]);
    await p.locator('[data-card-list-back]').click();
    await p.evaluate(() => fixture.set('light'));
    assert.equal(await p.locator('.cardx-won').count(), 0);
    await p.evaluate(() => fixture.long());
    for (const width of [320, 414, 768]) {
      await p.setViewportSize({ width, height: 740 });
      const rect = await p.locator('.cardx-modal').boundingBox();
      assert.ok(rect.x >= 0 && rect.x + rect.width <= width + 1, 'dialog fits the viewport');
      assert.equal(await p.locator('.cardx-modal').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, 'long content does not create horizontal scrolling');
      await p.locator('.cardx-actions [data-inv-card-close]').scrollIntoViewIfNeeded();
      assert.equal(await p.locator('.cardx-actions [data-inv-card-close]').isVisible(), true);
      await p.screenshot({ path: `${artifact}/width-${width}.png` });
    }
    await p.evaluate(() => fixture.unknown());
    assert.match(await p.locator('.cardx-metrics').innerText(), /Выпущено\s+—/);
    assert.match(await p.locator('.cardx-facts').innerText(), /Рейтинг\s+—/);
    await p.locator('.cardx-close').click();
    assert.equal(await p.locator('[data-inv-card-overlay]').count(), 0);
    assert.deepEqual(errors, []);
    console.log('Card detail passed: five themes, result and preview, accurate zero/unknown statistics, battle details, lists, long text and three narrow viewports. No server requests.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
