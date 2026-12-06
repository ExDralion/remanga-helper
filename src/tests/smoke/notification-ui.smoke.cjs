// Isolated DOM smoke test, no account, extension profile or live API requests.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

(async () => {
  const source = fs.readFileSync(`${__dirname}/../../content.js`, 'utf8');
  const start = source.indexOf('  function latestDropTime()');
  const end = source.indexOf('  function premiumThumb(', start);
  assert.ok(start >= 0 && end > start);
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 2560, height: 1440 } });
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: `
      let state = { notificationAccountId: '1', stats: { cardDropLog: [] }, dismissedCardNotices: [] };
      let dismissedDropTime = 0, cardNoticeExpanded = false, cardNoticeKey = '', cardNoticeRenderKey = '', cardNoticeTimer = null;
      const localDismissedNotices = new Set();
      let selectedTheme = 'midnight';
      function activeHelperTheme() { return selectedTheme; }
      function mediaUrl(value) { return value; }
      function escapeHtml(value) { return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
      const escapeAttr = escapeHtml;
      async function send(action, message) { state.dismissedCardNotices.push(...message.ids); }
      ${source.slice(start, end)}
      window.addReceipt = (uuid, name) => {
        state.stats.cardDropLog.push({ accountId: '1', notificationUuid: uuid, cardId: 12, time: 1000, name, title: 'Gem world', rank: 'F', score: 3, owners: 90, issued: 92, wishes: 2, exchange: 1, author: 'Artist' });
        syncCardDropNotice();
      };
      window.dismissElsewhere = id => { state.dismissedCardNotices.push(id); syncCardDropNotice(); };
      window.syncNotice = syncCardDropNotice;
    ` });
    await page.evaluate(() => { addReceipt('a', 'Card A'); addReceipt('b', 'Card B'); });
    // Reproduce a moved helper window painted later at the maximum CSS layer.
    await page.evaluate(() => {
      const panel=document.createElement('div');panel.id='helper-panel';
      panel.style.cssText='position:fixed;inset:0;z-index:2147483647;transform:translate3d(0,0,0);isolation:isolate;background:#13241d';
      panel.innerHTML='<button id="underlying" style="position:absolute;left:8px;top:8px">Menu button</button>';
      document.body.append(panel);
      document.getElementById('underlying').onclick=()=>window.menuClicked=true;
    });
    const host = page.locator('#rh-card-drop-notice');
    await page.locator('#underlying').click();
    assert.equal(await page.evaluate(()=>window.menuClicked),true,'collapsed notification does not block the menu');
    assert.match(await host.locator('.toast').innerText(), /Card A/);
    await host.locator('[data-open]').click();
    assert.equal(await host.locator('.modal').evaluate(el=>{
      const r=el.getBoundingClientRect();return document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)===el.getRootNode().host;
    }),true,'card details cover the helper even when its stacking context was appended later');
    assert.equal(await host.locator('.toast').count(), 0);
    assert.equal(await host.locator('.art-panel').count(), 1);
    assert.equal(await host.locator('.detail-panel').count(), 1);
    assert.equal(await host.locator('.stat').count(), 5);
    assert.match(await host.locator('.author').innerText(), /Artist/);
    assert.ok((await host.locator('.detail-panel').boundingBox()).width > 400, 'desktop details should have room beside the artwork');
    await page.evaluate(() => addReceipt('c', 'Card C'));
    assert.equal(await host.locator('h2').innerText(), 'Card A', 'new arrival must not replace the open card');
    await host.locator('[data-done]').click();
    assert.match(await host.locator('.toast').innerText(), /Card B/);
    await page.evaluate(() => dismissElsewhere('1:b'));
    assert.match(await host.locator('.toast').innerText(), /Card C/);
    await page.setViewportSize({ width: 700, height: 600 });
    await host.locator('[data-open]').click();
    const bounds = await host.locator('.modal').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 700);
    const mobileColumns = await host.locator('.body').evaluate(el => getComputedStyle(el).gridTemplateColumns);
    assert.equal(mobileColumns.split(' ').length, 1, 'mobile details should stack beneath the artwork');
    await host.locator('[data-done]').click();
    await page.evaluate(() => syncNotice());
    assert.equal(await host.count(), 0, 'acknowledged receipts must not reappear');
    await page.evaluate(() => {
      selectedTheme = 'light';
      addReceipt('theme-light', 'Light theme card');
    });
    assert.equal(await host.getAttribute('data-theme'), 'light');
    await page.evaluate(() => {
      selectedTheme = 'aurora';
      syncNotice();
    });
    assert.equal(await host.getAttribute('data-theme'), 'aurora');
    await page.evaluate(() => { selectedTheme = 'forest'; syncNotice(); });
    assert.equal(await host.getAttribute('data-theme'), 'forest');
    assert.equal(await host.evaluate(el => getComputedStyle(el).getPropertyValue('--bg').trim()), '#101c18');
    console.log('Notification UI smoke passed: 2560×1440 and 700×600; stable selection, queue, cross-tab dismissal.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
