'use strict';
// The real bulk button, task collector and history UI, with isolated server replies.
const fs = require('node:fs');
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');
const base = `${__dirname}/../..`;
(async () => {
  const browser = await chromium.launch({ headless: true,
    executablePath: process.env.REMANGA_TEST_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe' });
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(8000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.abort());
    await page.setContent('<!doctype html><div id="body"></div>');
    await page.evaluate(() => {
      window.fixture = { data: {}, calls: [], failed: [], rows: [] };
      const storage = {
        get(keys, callback) {
          const result = typeof keys === 'string' ? { [keys]: fixture.data[keys] }
            : Object.fromEntries((Array.isArray(keys) ? keys : Object.keys(keys || fixture.data)).map(key => [key, fixture.data[key]]));
          callback?.(structuredClone(result)); return Promise.resolve(structuredClone(result));
        },
        set(value, callback) { Object.assign(fixture.data, structuredClone(value)); callback?.(); return Promise.resolve(); }
      };
      window.chrome = { storage: { local: storage }, runtime: { sendMessage: async () => ({ ok: false }) } };
      window.ReMangaApi = { documentToken: () => 'isolated-test-account' };
    });
    for (const file of ['runtime-core.js', 'shared.js']) {
      await page.addScriptTag({ content: fs.readFileSync(`${base}/${file}`, 'utf8') });
    }
    await page.evaluate(() => {
      SMBP.activeAccountId = 7;
      SMBP.sleep = async () => {};
      SMBP.apiGet = async path => {
        if (path === '/api/battlepass/tasks/') return { content: { daily: structuredClone(fixture.rows) } };
        if (path === '/api/battlepass/current/preview/') return { content: { is_active: true, user_has_bp: true } };
        if (path === '/api/battlepass/current/') return { content: { battlepass: {
          battlepass: { name: 'Test pass', exp_per_level: 400 }, exp: 1000
        } } };
        if (path === '/api/v2/users/current/') return { id: 7 };
        return {};
      };
      SMBP.claimTask = async id => {
        fixture.calls.push(id);
        if (fixture.failed.includes(id)) throw Error('HTTP 503');
        fixture.rows.find(task => task.id === id).claimed = true;
        return { content: { daily: structuredClone(fixture.rows) } };
      };
    });
    for (const file of ['tasks.js', 'ui.js']) {
      await page.addScriptTag({ content: fs.readFileSync(`${base}/${file}`, 'utf8') });
    }
    for (const mode of [[], [1], [1, 2, 3], 'stale']) {
      const failed = mode === 'stale' ? [] : mode;
      await page.evaluate(async ({ failed, stale }) => {
        SMBP.invalidateViewCache();
        fixture.data = {}; fixture.calls = []; fixture.failed = failed;
        fixture.rows = [1, 2, 3].map(id => ({ id, name: `Ready task ${id}`, event: 4, type: 1,
          goal: 1, progress: 1, claimed: stale, reward: 100, description: '' }));
        await SMBP.renderTasksPage(document.getElementById('body'));
      }, { failed, stale: mode === 'stale' });
      const button = page.getByRole('button', { name: 'Забрать готовые', exact: true });
      await page.waitForFunction(() => [...document.querySelectorAll('.smbp-buttons button')]
        .some(b => b.textContent === 'Забрать готовые' && !b.disabled));
      if (mode === 'stale') {
        // The server changes after the page snapshot. No polling refresh is required.
        await page.evaluate(() => { for (const row of fixture.rows) row.claimed = false; });
      }
      await button.click();
      await page.waitForFunction(() => fixture.calls.length === 3 &&
        !document.querySelector('.smbp-buttons button').disabled);
      const result = await page.evaluate(() => ({ calls: fixture.calls, data: fixture.data,
        status: document.querySelector('.smbp-status').innerText,
        ready: document.querySelectorAll('[data-role="task-action"]').length,
        exp: document.querySelector('[data-role="daily-exp"]').textContent }));
      assert.deepEqual(result.calls, [1, 2, 3]);
      assert.equal(result.exp, `${(3 - failed.length) * 100} EXP`);
      assert.equal(result.ready, failed.length);
      if (failed.length) {
        assert.match(result.status, new RegExp(`Не подтверждено: ${failed.length}`));
        assert.match(result.status, new RegExp(`Собрано наград: ${3 - failed.length}`));
      } else {
        assert.equal(await button.isDisabled(), false, 'a manual check must not be blocked by a stale zero count');
        assert.match(result.status, /3/);
      }
    }
    assert.deepEqual(errors, []);
    console.log('Bulk claim UI: all/partial/failed/stale collections and confirmed EXP passed.');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
