'use strict';
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const base = `${__dirname}/../..`;
(async () => {
  const browser = await chromium.launch({ headless: true, executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const page = await browser.newPage({ viewport: { width: 1300, height: 900 } });
    const errors = []; page.on('pageerror', error => errors.push(error.message));
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: fs.readFileSync(`${base}/interface-layout.js`, 'utf8') });
    await page.addScriptTag({ content: fs.readFileSync(`${base}/interface-styles.js`, 'utf8') });
    await page.evaluate(async () => {
      const saved = {}; let value = '1', changes = 0;
      const storage = { get: async key => ({ [key]: saved[key] }), set: async update => Object.assign(saved, structuredClone(update)) };
      const host = document.createElement('div'); document.body.append(host); const shadow = host.attachShadow({ mode: 'open' });
      let ui;
      const groups = [{ id: 'farm' }, { id: 'activity' }, { id: 'settings' }];
      const render = () => {
        if (!ui) return;
        const children = ui.ordered('children:farm', [{ id: 'chapters' }, { id: 'likes' }]);
        shadow.innerHTML = `<style>:host{font:14px 'Segoe UI'}*{box-sizing:border-box}.shell{position:fixed;top:10px;left:10px;display:grid}.sidebar{display:grid}.main-scroll{overflow:auto}.workspace-head{display:flex}.workspace{overflow:hidden}${ReMangaInterfaceStyles}</style>
          <section class="shell theme-forest ${ui.collapsed ? 'collapsed' : ''} ${ui.editing ? 'ui-editing' : ''}">
          <aside class="sidebar"><div class="brand">SailorM</div><div class="sidebar-scroll"><div class="side-nav-list">${ui.ordered('groups', groups).map(g => `<div class="side-nav-group" data-ui-sort-item data-ui-scope="groups" data-ui-key="${g.id}"><div class="side-nav-row"><button class="side-tab" aria-label="${g.id}"><span class="nav-icon">☾</span><span class="nav-copy">${g.id}</span></button>${ui.arrows('groups', g.id)}</div>${g.id === 'farm' ? `<nav class="side-subnav">${children.map(c => `<div class="side-subrow" data-ui-sort-item data-ui-scope="children:farm" data-ui-key="${c.id}"><button class="side-subtab" aria-label="${c.id}">☾<span class="nav-sub-label">${c.id}</span></button>${ui.arrows('children:farm', c.id)}</div>`).join('')}</nav>` : ''}</div>`).join('')}</div></div><div class="sidebar-foot">Menu</div></aside>
          <section class="workspace"><header class="workspace-head"><h2>Настройки</h2></header><main class="main-scroll">
          <div class="settings-tabs"><button data-settings-sub="sources">Источники</button><button data-settings-sub="comments">Комментарии</button><button data-settings-sub="theme">Тема</button></div>
          <section class="panel-card"><div class="section-head"><div><h3>Источник</h3><p>Это подробное пояснение настройки источника. Оно должно быть доступно по кнопке вопроса и с клавиатуры.</p></div></div>
          <label class="field"><span>Пауза</span><select aria-label="Пауза">${Array.from({ length: 20 }, (_, i) => `<option value="${i + 1}" ${value === String(i + 1) ? 'selected' : ''}>Вариант ${i + 1}</option>`).join('')}</select></label>
          <label class="field"><span>Недоступно</span><select disabled><option>Нет вариантов</option></select></label>
          <label class="check"><input type="checkbox">Авто-норма — продолжает выполнение в фоне и сохраняет полученный результат, пока браузер открыт.</label>
          <p class="status">Норма не выполнена: начисление не подтверждено.</p></section></main></section></section>`;
        shadow.querySelector('select:not(:disabled)').addEventListener('change', event => { value = event.target.value; changes++; });
        ui.bind(shadow);
      };
      ui = ReMangaInterface.create({ storage, onChange: render, getRoute: () => 'settings' }); await ui.ready; render();
      window.uiFixture = { ui, shadow, saved, render, poll: () => { if (!ui.isInteracting()) render(); }, state: () => ({ value, changes }) };
    });
    const select = page.getByRole('combobox', { name: 'Пауза', exact: true });
    await select.click(); await page.getByRole('searchbox').fill('17');
    await page.evaluate(() => uiFixture.poll());
    assert.equal(await page.getByRole('listbox').count(), 1, 'polling must preserve the open menu');
    await page.getByRole('option', { name: 'Вариант 17', exact: true }).click();
    assert.deepEqual(await page.evaluate(() => uiFixture.state()), { value: '17', changes: 1 });
    await page.evaluate(() => uiFixture.poll()); assert.equal(await select.innerText(), 'Вариант 17');
    await select.press('ArrowDown'); await page.getByRole('option', { name: 'Вариант 17', exact: true }).press('ArrowDown');
    await page.getByRole('option', { name: 'Вариант 18', exact: true }).press('Enter');
    assert.equal((await page.evaluate(() => uiFixture.state())).value, '18');
    await select.click(); await page.getByRole('searchbox').fill('no matches'); assert.equal(await page.getByText('Ничего не найдено').count(), 1);
    await page.getByRole('searchbox').press('Escape'); assert.equal(await page.getByRole('listbox').count(), 0);
    assert.equal(await page.getByRole('combobox', { name: 'Недоступно', exact: true }).isDisabled(), true);
    const help = page.locator('.check .ui-help'); await help.click(); assert.equal(await page.getByRole('tooltip').count(), 1);
    assert.equal(await page.getByRole('checkbox').isChecked(), false, 'help inside a label must not toggle its setting');
    assert.match(await page.locator('.status').innerText(), /не подтверждено/);
    await page.evaluate(() => uiFixture.ui.toggleEditing());
    await page.locator('.side-nav-row [data-ui-key="activity"][data-ui-move="-1"]').click();
    assert.deepEqual(await page.locator('.side-nav-list > [data-ui-key]').evaluateAll(nodes => nodes.map(x => x.dataset.uiKey)), ['activity', 'farm', 'settings']);
    await page.locator('.side-subrow [data-ui-key="likes"][data-ui-move="-1"]').click();
    assert.deepEqual(await page.locator('.side-subnav > [data-ui-key]').evaluateAll(nodes => nodes.map(x => x.dataset.uiKey)), ['likes', 'chapters']);
    await page.locator('[data-settings-sub="theme"]').press('Alt+ArrowLeft');
    assert.deepEqual(await page.locator('.settings-tabs > button').evaluateAll(nodes => nodes.map(x => x.dataset.settingsSub)), ['sources', 'theme', 'comments']);
    await page.locator('.side-nav-list > [data-ui-key="settings"]').dragTo(page.locator('.side-nav-list > [data-ui-key="activity"]'));
    assert.deepEqual(await page.locator('.side-nav-list > [data-ui-key]').evaluateAll(nodes => nodes.map(x => x.dataset.uiKey)), ['settings', 'activity', 'farm']);
    await page.evaluate(() => {
      const nav = document.createElement('nav'); nav.className = 'cc-navigation';
      nav.innerHTML = '<div class="cc-groups"><button data-cc-group="home" class="on">Обзор</button><button data-cc-group="city">Город</button></div><div class="cc-subnav"><button data-cc-tab="overview">Сводка</button><button data-cc-tab="collect">Награды</button></div>';
      uiFixture.shadow.querySelector('.main-scroll').append(nav); uiFixture.ui.enhance();
    });
    await page.locator('[data-cc-tab="collect"]').press('Alt+ArrowLeft');
    await page.evaluate(() => {
      const nav = uiFixture.shadow.querySelector('.cc-navigation'); nav.querySelector('[data-cc-group="home"]').classList.remove('on'); nav.querySelector('[data-cc-group="city"]').classList.add('on');
      nav.querySelector('.cc-subnav').innerHTML = '<button data-cc-tab="city">Здания</button><button data-cc-tab="expeditions">Экспедиции</button><button data-cc-tab="laboratory">Лаборатория</button>'; uiFixture.ui.enhance();
    });
    await page.locator('[data-cc-tab="laboratory"]').press('Alt+ArrowLeft');
    await page.evaluate(() => {
      const nav = uiFixture.shadow.querySelector('.cc-navigation'); nav.querySelector('[data-cc-group="city"]').classList.remove('on'); nav.querySelector('[data-cc-group="home"]').classList.add('on');
      nav.querySelector('.cc-subnav').innerHTML = '<button data-cc-tab="overview">Сводка</button><button data-cc-tab="collect">Награды</button>'; uiFixture.ui.enhance();
    });
    assert.deepEqual(await page.locator('.cc-subnav > button').evaluateAll(nodes => nodes.map(x => x.dataset.ccTab)), ['collect', 'overview'], 'different City groups must retain independent child orders');
    await page.evaluate(async () => { uiFixture.ui.setCollapsed(true); await uiFixture.ui.flush(); });
    assert.equal(await page.getByRole('button', { name: 'likes', exact: true }).isVisible(), true, 'child icon must remain available in the rail');
    await page.setViewportSize({ width: 560, height: 700 });
    await select.click();
    const bounds = await page.locator('.ui-popover').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 560 && bounds.y >= 0 && bounds.y + bounds.height <= 700, 'mobile menu must stay inside the viewport');
    assert.deepEqual(errors, []);
    console.log('Interface smoke passed: searchable choices, keyboard, polling, help, reorder, drag, rail and mobile bounds.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
