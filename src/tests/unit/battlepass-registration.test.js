const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadTasksModule(apiGet, api) {
  const window = { SMBP: {
    apiGet,
    api,
    flattenTasks: content => Object.values(content || {}).flatMap(value => Array.isArray(value) ? value : []),
    isTaskReady: task => Number(task?.progress || 0) >= Number(task?.goal || 0) && !task?.claimed,
    isTaskDone: task => Number(task?.progress || 0) >= Number(task?.goal || 0),
    gameFromTask: () => null,
    normalizeText: value => String(value || '').toLowerCase()
  } };
  const context = vm.createContext({ window, chrome: {}, console, setTimeout, clearTimeout, structuredClone });
  const runtimeSource = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime-core.js'), 'utf8');
  const source = fs.readFileSync(path.join(__dirname, '..', '..', 'tasks.js'), 'utf8');
  vm.runInContext(runtimeSource, context, { filename: 'runtime-core.js' });
  vm.runInContext(source, context, { filename: 'tasks.js' });
  return window.SMBP.tasks;
}

test('an unregistered active season opens registration state instead of surfacing HTTP 400', async () => {
  const preview = { content: {
    name: 'Тестовый сезон',
    date_start: '2026-10-05',
    date_end: '2026-10-11',
    is_active: true,
    user_has_bp: false
  } };
  let joined = false;
  const calls = [];
  const apiGet = async route => {
    calls.push(['GET', route]);
    if (route === '/api/battlepass/current/preview/') return preview;
    if (!joined) throw new Error(`${route}: HTTP 400`);
    if (route === '/api/battlepass/tasks/') return { content: { general: [] } };
    if (route === '/api/battlepass/current/') return { content: {
      battlepass: { exp: 0, battlepass: { name: 'Тестовый сезон', exp_per_level: 100 } },
      user: { id: 7 }
    } };
    throw new Error(`Unexpected GET ${route}`);
  };
  const api = async (route, options) => {
    calls.push([options.method, route, options.body]);
    assert.equal(route, '/api/battlepass/join/');
    assert.equal(options.method, 'POST');
    assert.equal(options.body, undefined);
    joined = true;
    return { ok: true };
  };
  const tasks = loadTasksModule(apiGet, api);

  const before = await tasks.loadState();
  assert.equal(before.registrationRequired, true);
  assert.equal(before.battlepassName, 'Тестовый сезон');
  assert.equal(before.registrationPreview.content.date_start, '2026-10-05');
  assert.deepEqual(before.tasks, []);

  const after = await tasks.joinBattlepass();
  assert.equal(after.registrationRequired, false);
  assert.equal(after.currentUserId, 7);
  assert.ok(calls.some(([method, route]) => method === 'POST' && route === '/api/battlepass/join/'));
});

test('an absent season is a clear unavailable state rather than a registration or HTTP 400 screen', async () => {
  const apiGet = async () => {
    throw new Error('Сейчас нет батлпассов (HTTP 400)');
  };
  const tasks = loadTasksModule(apiGet, async () => {
    throw new Error('join must not be offered without a season');
  });

  const state = await tasks.loadState();
  assert.equal(state.battlepassUnavailable, true);
  assert.equal(state.registrationRequired, false);
  assert.equal(state.tasks.length, 0);
  assert.match(state.unavailableMessage, /нет батлпассов/i);

  const rewards = await tasks.loadRewardsState();
  assert.equal(rewards.battlepassUnavailable, true);
  assert.equal(rewards.claimableRewards.length, 0);
});
