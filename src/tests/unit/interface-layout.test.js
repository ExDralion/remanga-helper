const test = require('node:test');
const assert = require('node:assert/strict');
const { KEY, normalizeOrder, moveOrder, create } = require('../../interface-layout');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('layout retains known choices, removes stale or duplicate tabs and appends new tabs', () => {
  assert.deepEqual(normalizeOrder(['city', 'gone', 'city', 'battlepass'], ['battlepass', 'city', 'new']), ['city', 'battlepass', 'new']);
  assert.deepEqual(normalizeOrder(null, ['farm', 'settings']), ['farm', 'settings']);
});

test('moving rows preserves boundaries and supports an explicit drop target', () => {
  const keys = ['a', 'b', 'c'];
  assert.deepEqual(moveOrder(keys, 'a', -1), keys);
  assert.deepEqual(moveOrder(keys, 'c', 1), keys);
  assert.deepEqual(moveOrder(keys, 'a', 'c'), ['b', 'c', 'a']);
  assert.deepEqual(moveOrder(keys, 'b', -1), ['b', 'a', 'c']);
  assert.deepEqual(keys, ['a', 'b', 'c']);
});

test('rapid layout changes persist in order and restore without affecting account settings', async () => {
  const data = {}, writes = [];
  const storage = { get: async key => ({ [key]: structuredClone(data[key]) }), set: async value => { await new Promise(resolve => setTimeout(resolve, 1)); Object.assign(data, structuredClone(value)); writes.push(structuredClone(value)); } };
  const ui = create({ storage }); await ui.ready;
  const groups = [{ id: 'farm' }, { id: 'activity' }, { id: 'settings' }];
  ui.ordered('groups', groups);
  ui.reorder('groups', 'activity', -1); ui.reorder('groups', 'settings', -1); ui.setCollapsed(true);
  await ui.flush();
  assert.ok(writes.every(value => Object.keys(value).join() === KEY));
  const restored = create({ storage }); await restored.ready;
  assert.equal(restored.collapsed, true);
  assert.deepEqual(restored.ordered('groups', [...groups, { id: 'new' }]).map(x => x.id), ['activity', 'settings', 'farm', 'new']);
  restored.resetOrder(); await restored.flush();
  assert.deepEqual(restored.ordered('groups', groups).map(x => x.id), ['farm', 'activity', 'settings']);
  assert.equal(restored.collapsed, true);
});

test('closing a control applies the deferred snapshot once, including persistent City and Battlepass screens', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../content.js'), 'utf8');
  const start = source.indexOf('  async function refreshState('), end = source.indexOf('  function syncModalState()', start);
  for (const route of ['chapters', 'city', 'battlepass']) {
    let interacting = true, renders = 0;
    const context = vm.createContext({ refreshSequence: 0, appliedRefreshSequence: 0, localTab: route,
      helperThemeOverride: '', lastStateFingerprint: '', localNavigationStarted: true, panelOpen: true,
      settingsControls: null, interfaceRenderPending: false, state: null, lastLightningFetch: Date.now(), lastLikeFetch: Date.now(),
      send: async () => ({ activeTab: route, settings: {}, revision: 1 }),
      rememberNavigationTab() {}, normaReconcileAuto() {}, syncOpenPackChoices() {}, syncModalState() {}, syncCardDropNotice() {},
      isInteracting: () => interacting, applyPremiumCustomization() {},
      shadow: { querySelector: () => ({ childElementCount: 1 }) },
      render: () => { renders++; context.interfaceRenderPending = false; }
    });
    vm.runInContext(source.slice(start, end) + ';globalThis.poll=refreshState;', context);
    await context.poll(true); assert.equal(renders, 0);
    assert.equal(context.interfaceRenderPending, true);
    interacting = false;
    await context.poll(true); assert.equal(renders, 1, `${route} must apply the postponed snapshot`);
    await context.poll(true); assert.equal(renders, 1, `${route} must not keep rebuilding unchanged data`);
  }
});
