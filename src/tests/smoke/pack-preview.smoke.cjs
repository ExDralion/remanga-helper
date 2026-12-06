'use strict';
const fs = require('node:fs'), assert = require('node:assert/strict'), { chromium } = require('playwright-core');
const base = `${__dirname}/../..`, source = fs.readFileSync(`${base}/content.js`, 'utf8');
const slice = (text, a, b) => text.slice(text.indexOf(a), text.indexOf(b, text.indexOf(a)));
const flow = slice(source, '  async function startPackOpening(', '  function packChoiceModal()');
const ui = fs.readFileSync(`${base}/ui.js`, 'utf8');
const nativeChoice = slice(ui, '  function showDeckChoiceModal(', '  function showCardUpgradeModal(');
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const p = await browser.newPage({ viewport: { width: 1200, height: 900 } }), errors = [];
    p.setDefaultTimeout(8000);
    const watchdog=setTimeout(()=>{console.error('Pack smoke timed out');browser.close();},90000);watchdog.unref();
    p.on('pageerror', e => errors.push(e.message));
    await p.route('https://**', r => r.abort());
    await p.setContent('<!doctype html><body></body>');
    await p.addScriptTag({ content: fs.readFileSync(`${base}/pack-preview.js`, 'utf8') });
    await p.addScriptTag({ content: `
      let owner=7, scope='session-a', theme='forest', requests=[], opens=[], delayed=false, releasePool;
      const image='data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" width="100" height="150"%3E%3Crect fill="teal" width="100" height="150"/%3E%3C/svg%3E';
      const pack={id:10,name:'Случайные карты',count:54,cover:image,level:'Базовый'};
      const preview=ReMangaPackPreview.create({getOwner:()=>owner,getScope:()=>scope,getTheme:()=>theme,onOpen:(...args)=>opens.push(args),load:async(id,accountId)=>{
        requests.push({id,accountId}); if(delayed)await new Promise(resolve=>releasePool=resolve);
        return {accountId,type:id===10?'random':'standart',description:'Описание колоды',guarantors:{guarantors:{rank_a:25,rank_s:50}},cards:id===10?[]:Array.from({length:6},(_,i)=>({id:100+i,rank:'rank_a',name:'Персонаж '+i,title:'Тайтл',cover:image})),rankCounts:id===10?{}:{rank_a:6}};
      }});
      window.fixture={show:(id=10,count=54)=>preview.show({...pack,id,count}),close:()=>preview.close(),theme:t=>theme=t,owner:v=>owner=v,scope:v=>scope=v,delay:v=>delayed=v,release:()=>releasePool?.(),get data(){return {requests,opens};}};
    ` });
    await p.evaluate(() => fixture.show());
    await p.locator('.pool .empty').filter({ hasText: 'нет фиксированного состава' }).waitFor();
    assert.equal(await p.locator('.cover').getAttribute('alt'), 'Случайные карты');
    assert.equal(await p.locator('.meta').innerText(), 'Гарант A · 25 открытий\nГарант S · 50 открытий');
    assert.equal(await p.evaluate(() => fixture.data.opens.length), 0);
    assert.equal(await p.locator('.cover').evaluate(n => n.getBoundingClientRect().bottom < n.getRootNode().querySelector('.controls').getBoundingClientRect().top), true);
    assert.equal(await p.locator('.controls').evaluate(n => n.getBoundingClientRect().bottom < n.getRootNode().querySelector('.pool').getBoundingClientRect().top), true);
    await p.locator('[data-quantity="2"]').click(); await p.locator('.open').click();
    assert.deepEqual(await p.evaluate(() => fixture.data.opens), [[10, 2, 7]]);
    assert.equal(await p.locator('#rh-pack-preview').count(), 0);
    await p.evaluate(() => fixture.show(267, 3)); await p.locator('.grid .card').last().waitFor();
    assert.equal(await p.locator('.grid .card').count(), 6);
    assert.equal(await p.locator('[data-quantity="5"]').count(), 0);
    for (const width of [1200, 390]) {
      await p.setViewportSize({ width, height: 900 });
      for (const theme of ['forest', 'midnight', 'light', 'black', 'aurora']) {
        await p.evaluate(t => { fixture.theme(t); fixture.show(267, 3); }, theme);
        await p.locator('.grid .card').last().waitFor();
        assert.equal(await p.locator('dialog').evaluate(n => n.scrollWidth <= n.clientWidth + 1), true, theme + ' must not overflow');
        assert.equal(await p.locator('#rh-pack-preview').getAttribute('data-theme'), theme);
        assert.equal(await p.evaluate(() => fixture.data.opens.length), 1);
      }
    }
    await p.evaluate(() => { fixture.show(267, 3); fixture.owner(8); });
    await p.locator('.open').click(); assert.equal(await p.evaluate(() => fixture.data.opens.length), 1, 'stale owner cannot start opening');
    await p.evaluate(() => { fixture.scope('session-b'); fixture.delay(true); fixture.show(9, 2); fixture.close(); fixture.delay(false); fixture.show(10); fixture.release(); });
    await p.locator('.pool .empty').filter({ hasText: 'нет фиксированного состава' }).waitFor();
    assert.equal(await p.locator('.grid .card').count(), 0, 'a late closed preview cannot replace the current pool');
    await p.evaluate(() => { fixture.show(10, 250); });
    assert.equal(await p.locator('[data-quantity="100"]').innerText(), '×100', 'a bounded series is not labelled all 250');
    await p.evaluate(() => fixture.close());

    // Exercise the real content runner and the actual modal promise lifecycle.
    await p.setViewportSize({ width: 1200, height: 900 });
    await p.addStyleTag({ content: '.smbp-deck-overlay{position:fixed;inset:0;background:#eee;color:#111;padding:30px;overflow:auto}.smbp-deck-grid{display:flex;gap:10px}.smbp-deck-card img{width:80px}.smbp-deck-card{padding:10px}.smbp-deck-actions{margin-top:20px}' });
    await p.addScriptTag({ content: `
      let openingPackId='',myUserId=7,state,selectedPackCardId=0,activeDeckChoiceCleanup=null,renders=0,events=[],flowErrors=[],token='same',holdChoose=false,releaseChoose,failChoose=false,failOpen=false;
      const escapeHtml=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const injectStyles=()=>{},activeHelperModalTheme=()=> 'midnight',t=new Proxy({},{get:(_,k)=>k});
      function render(){renders++;}function showError(e){flowErrors.push(String(e.message||e));}function guildToast(){}async function getMyUserId(){return myUserId;}
      globalThis.ReMangaApi={documentToken:()=>token};
      async function send(action,payload){
        events.push(action);
        if(action==='rh_open_pack'){
          if(failOpen)throw Error('fixture open failed');
          state={...state,pendingPack:state.pendingPack||{deckId:10,deckName:'Deck',accountId:7,deckInstanceId:100-state.packs[0].count,premiumAvailable:false,cards:[{id:77,name:'Карта',rank:'A',image,owned:null,premium:false}]}};
        }else if(action==='rh_choose_pack_card'){
          if(holdChoose)await new Promise(resolve=>releaseChoose=resolve);
          if(failChoose)throw Error('fixture choose failed');
          state={...state,pendingPack:null,packs:[{...state.packs[0],count:state.packs[0].count-1}]};
        }
        return structuredClone(state);
      }
      ${nativeChoice}
      window.SMBP={showDeckChoiceModal};
      ${flow}
      function reset(){state={packsAccountId:7,packs:[{id:10,count:3}]};myUserId=7;token='same';events=[];renders=0;flowErrors=[];holdChoose=false;failChoose=false;failOpen=false;}
      let running;
      window.flowFixture={reset,start:n=>{running=startPackOpening(10,n);},wait:()=>running,hold:v=>holdChoose=v,release:()=>releaseChoose?.(),failChoice:()=>failChoose=true,failOpen:()=>failOpen=true,switch:()=>{token='next';myUserId=8;},replace:()=>{showDeckChoiceModal({cards:[{id:2,canChoose:true,label:'Other'}]}).catch(()=>{});},get data(){return{events,renders,flowErrors,pending:state.pendingPack,openingPackId,count:state.packs[0].count};}};reset();
    ` });
    await p.evaluate(() => { flowFixture.hold(true); flowFixture.start(2); flowFixture.start(2); });
    await p.locator('.smbp-deck-overlay').waitFor();
    assert.equal((await p.evaluate(() => flowFixture.data)).events.filter(e => e === 'rh_open_pack').length, 1);
    assert.equal((await p.evaluate(() => flowFixture.data)).renders, 1, 'reply must not rebuild the helper before mounting choices');
    await p.locator('[data-role="submit"]').click();
    assert.deepEqual((await p.evaluate(() => flowFixture.data)).events, ['rh_open_pack', 'rh_choose_pack_card']);
    await p.evaluate(() => { flowFixture.hold(false); flowFixture.release(); });
    await p.locator('.smbp-deck-overlay').waitFor();
    await p.waitForFunction(() => flowFixture.data.events.filter(e => e === 'rh_open_pack').length === 2);
    await p.locator('[data-role="submit"]').click(); await p.evaluate(() => flowFixture.wait());
    assert.deepEqual((await p.evaluate(() => flowFixture.data)).events, ['rh_open_pack', 'rh_choose_pack_card', 'rh_open_pack', 'rh_choose_pack_card']);
    assert.equal((await p.evaluate(() => flowFixture.data)).count, 1);
    assert.equal((await p.evaluate(() => flowFixture.data)).renders, 2, 'only render start and end');

    await p.evaluate(() => { flowFixture.reset(); flowFixture.start(3); }); await p.locator('.smbp-deck-overlay').waitFor();
    await p.locator('[data-role="cancel"]').click(); await p.evaluate(() => flowFixture.wait());
    assert.deepEqual((await p.evaluate(() => flowFixture.data)).events, ['rh_open_pack']);
    assert.equal(Boolean((await p.evaluate(() => flowFixture.data)).pending), true, 'cancel keeps choices for resume');

    await p.evaluate(() => { flowFixture.reset(); flowFixture.failChoice(); flowFixture.start(2); }); await p.locator('.smbp-deck-overlay').waitFor();
    await p.locator('[data-role="submit"]').click(); await p.evaluate(() => flowFixture.wait());
    assert.deepEqual((await p.evaluate(() => flowFixture.data)).events, ['rh_open_pack', 'rh_choose_pack_card']);
    assert.match((await p.evaluate(() => flowFixture.data)).flowErrors[0], /choose failed/);

    await p.evaluate(() => { flowFixture.reset(); flowFixture.start(2); }); await p.locator('.smbp-deck-overlay').waitFor();
    await p.evaluate(() => flowFixture.switch()); await p.locator('[data-role="submit"]').click(); await p.evaluate(() => flowFixture.wait());
    assert.equal((await p.evaluate(() => flowFixture.data)).events.filter(e => e === 'rh_open_pack').length, 1, 'no next open after a session switch');

    await p.evaluate(() => { flowFixture.reset(); flowFixture.start(2); }); await p.locator('.smbp-deck-overlay').waitFor();
    await p.evaluate(() => flowFixture.replace()); await p.evaluate(() => flowFixture.wait());
    assert.equal(await p.locator('.smbp-deck-overlay').count(), 1, 'replacement cancels the old promise without removing the new modal');
    assert.equal((await p.evaluate(() => flowFixture.data)).openingPackId, '');
    await p.locator('[data-role="cancel"]').click();
    assert.deepEqual(errors, []);
    console.log('Pack preview and opening passed: read-only pool, vertical layout, quantities, five themes, mobile, session isolation; real sequential runner, no double spend, no inventory rebuild after reply, cancel/failure/replacement lifecycle. No live packs consumed.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
