const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

(async () => {
  const browser = await chromium.launch({ headless:true, executablePath:process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const page = await browser.newPage({ viewport:{ width:1280, height:900 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://guild.test/**', r => r.fulfill({ contentType:'text/html', body:`<!doctype html><html><head><style>
      *{box-sizing:border-box}body{margin:0;background:#111318;color:white}header{height:60px}main{padding:0 16px}.cs-layout-root{max-width:1180px;width:100%;height:2000px;margin:auto;padding:8px 0}footer{height:120px}
      </style></head><body><header>Native navigation</header><main><section class="cs-layout-root"><img id="native-image" src="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"><h1>Native guild</h1><p>React owns this node</p></section></main><footer>Native footer</footer></body></html>` }));
    await page.goto('https://guild.test/guild/example/about');
    await page.addScriptTag({ content:fs.readFileSync(`${__dirname}/../../guild-early-hide.js`, 'utf8') });
    const src = fs.readFileSync(`${__dirname}/../../content.js`, 'utf8');
    const css = src.match(/const GUILD_CARD_CSS = `([\s\S]*?)`;/)[1];
    const build = src.slice(src.indexOf('  function buildGuildCardInner('), src.indexOf('  // ===== Обсуждения гильдии'));
    await page.evaluate(({ css, build }) => {
      const state = { settings:{} }, gpMembersExpanded = false, gpMemberSort = 'coins';
      const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
      const fmtK = n => String(n || 0), vpMedia = s => s;
      const vpAvatar = () => '<span class="g-avatar-empty">A</span>', vpAvatarFrame = () => '';
      const guildDescText = s => s || '', guildActionsHtml = () => '<div class="g-actions"><button class="smgv-btn">Взнос</button><button class="smgv-btn">Чат</button></div>';
      const render = eval(`(${build.trim()})`);
      const c = { dir:'example', created_by:1, name:'Гильдия с длинным названием для проверки компактного вида', is_member:true, is_public:true, members_count:16, max_members_count:20, rank:170, cur_level:6, exp:1500, total_coins_spent:95000,
        greeting_message:'Длинное сообщение гильдии. '.repeat(30), description:'Описание гильдии. '.repeat(100), level_info:{ name:'Серебро', max_exp:3000, bonuses:{ coins_chance_multiplier:1.3, card_chance_multiplier:1.2, give_deck_once_week:true } },
        perks:Array.from({length:8}, (_,i) => ({name:`Навык ${i + 1} с длинным названием`, level:2, description:'Детали навыка', bonuses:{ coins_boost:i + 1 }})) };
      const members = Array.from({length:16}, (_,i) => ({user:{id:i + 1, username:'Участник с длинным именем ' + i}, can_kick_member:i === 1, coins_spent:5000 - i * 100}));
      const createHost = () => { const el = document.createElement('div'); el.id = 'rh-guild-host'; el.attachShadow({ mode:'open' }).innerHTML = `<style>${css}</style><div class="smgv-page"><div class="smgv-wrap">${render(c, members, 1)}</div></div>`; return el; };
      window.fixture = { createHost, source:document.querySelector('.cs-layout-root'), media:document.querySelector('#native-image').getAttribute('src') };
      if (!document.documentElement.classList.contains('rh-guild-pending')) throw Error('Early loading mask must hide the native guild before data arrives');
      window.scrollTo({top:400, behavior:'instant'});
      if (scrollY !== 400) throw Error('Fixture must start at the restored native offset');
      SailorGuildPage.mount(createHost(), 'example');
    }, { css, build });
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => scrollY), 0, 'A newly opened guild starts at its header');
    await page.evaluate(() => { window.scrollTo({top:100, behavior:'instant'}); SailorGuildPage.mount(fixture.createHost(), 'example'); });
    await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => scrollY), 100, 'Rerender preserves deliberate scrolling instead of remounting the native layout');
    const members = page.locator('#rh-guild-host .g-members-scroll');
    assert.equal(await page.locator('#rh-guild-host .g-member').count(), 16, 'All loaded members are available inside the bounded list');
    await members.hover(); await page.mouse.wheel(0, 300);
    await page.waitForFunction(() => document.querySelector('#rh-guild-host').shadowRoot.querySelector('.g-members-scroll').scrollTop > 0);
    const memberScroll = await members.evaluate(e => e.scrollTop);
    assert.equal(await page.evaluate(() => scrollY), 100, 'Member scrolling does not scroll the page');
    await page.evaluate(() => SailorGuildPage.mount(fixture.createHost(), 'example'));
    assert.equal(await members.evaluate(e => e.scrollTop), memberScroll, 'Member scroll survives a view refresh');
    await members.evaluate(e => { e.scrollTop = e.scrollHeight; });
    await members.hover(); await page.mouse.wheel(0, 1000); await page.waitForTimeout(120);
    assert.equal(await page.evaluate(() => scrollY), 100, 'Wheel does not chain to the page at the end of the member list');
    assert.equal(await page.locator('#rh-guild-host .g-role-tag.creator').count(), 1, 'Creator identity comes from the current API field');
    assert.equal(await page.locator('#rh-guild-host .g-role-tag.admin').count(), 1, 'Membership permissions replace the legacy role field');
    for (const width of [1280, 880, 560, 390, 280]) {
      await page.setViewportSize({ width, height:900 });
      await page.waitForFunction(() => {
        const a = document.querySelector('#rh-guild-host').getBoundingClientRect(), b = fixture.source.getBoundingClientRect();
        return Math.abs(a.width - b.width) <= 1 && Math.abs(a.height - b.height) <= 1;
      });
      const metrics = await page.evaluate(width => {
        const host = document.querySelector('#rh-guild-host'), root = host.shadowRoot, source = fixture.source;
        return { width, hostWidth:host.getBoundingClientRect().width, height:host.getBoundingClientRect().height, sourceHeight:source.getBoundingClientRect().height,
          banner:root.querySelector('.g-banner').getBoundingClientRect().height,
          maxOverflow:Math.max(...[...root.querySelectorAll('*')].map(e => e.getBoundingClientRect().right - host.getBoundingClientRect().right)),
          footerTop:document.querySelector('footer').getBoundingClientRect().top, hostBottom:host.getBoundingClientRect().bottom,
          nativeIntact:source.parentNode === document.querySelector('main'), mediaIntact:document.querySelector('#native-image').getAttribute('src') === fixture.media,
          portalOutsideReact:host.parentNode === document.documentElement, nativeVisible:getComputedStyle(source).visibility };
      }, width);
      assert.ok(metrics.maxOverflow <= 2, `No guild overflow at ${width}px: ${JSON.stringify(metrics)}`);
      assert.ok(Math.abs(metrics.height - metrics.sourceHeight) <= 1, `Native flow reserves the custom view height: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.footerTop >= metrics.hostBottom - 1, 'Native footer cannot overlap the custom view');
      assert.ok(metrics.banner <= (width >= 880 ? 200 : 260), `Hero remains compact while long titles wrap: ${JSON.stringify(metrics)}`);
      assert.ok(metrics.nativeIntact && metrics.mediaIntact && metrics.portalOutsideReact);
      assert.equal(metrics.nativeVisible, 'hidden');
    }
    await page.evaluate(() => SailorGuildPage.clear());
    assert.equal(await page.locator('#rh-guild-host').count(), 0);
    assert.equal(await page.locator('.cs-layout-root').isVisible(), true, 'Original view is restored without reparenting');
    await page.evaluate(() => {
      SailorGuildPage.mount(fixture.createHost(), 'example');
      // This is the React commit that used to throw NotFoundError after root.remove().
      document.querySelector('main').removeChild(fixture.source);
      document.querySelector('main').appendChild(fixture.source.cloneNode(true));
    });
    await page.waitForTimeout(90);
    assert.equal(await page.locator('#rh-guild-host').count(), 1, 'Native rerender can replace its source tree');
    await page.evaluate(() => { history.pushState({}, '', '/catalog'); document.querySelector('main').replaceChildren(); });
    await page.waitForTimeout(90);
    assert.equal(await page.locator('#rh-guild-host').count(), 0, 'SPA navigation removes the portal');
    assert.equal(await page.locator('html.rh-guild-hidden').count(), 0);
    assert.equal(await page.evaluate(() => SailorGuildPage.mount(fixture.createHost(), 'example')), false, 'Late responses cannot paint a previous route');
    await page.evaluate(() => {
      history.pushState({}, '', '/guild/example/about'); document.querySelector('main').appendChild(fixture.source);
      SailorGuildPage.mount(fixture.createHost(), 'example'); document.body.innerHTML = '<h1>500</h1><p>Native error page</p>';
    });
    await page.waitForTimeout(90);
    assert.equal(await page.locator('#rh-guild-host, #rh-guild-loader, html.rh-guild-hidden').count(), 0, 'Native errors stay readable, without a loading overlay');
    assert.deepEqual(errors, []);
    console.log('Guild view passed: initial scroll reset, deliberate scroll preserved on rerender, native React nodes/media preserved, navigation/error cleanup and responsive layout at 1280/880/560/390/280px.');
  } finally { await browser.close(); }
})().catch(e => { console.error(e.stack); process.exitCode = 1; });
