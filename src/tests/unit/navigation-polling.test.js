const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const source = fs.readFileSync(path.join(__dirname, '../../content.js'), 'utf8');

test('City polling cannot desynchronise an explicitly collapsed navigation group', async () => {
  let click;
  const button = { dataset: { navGroup: 'activity' }, addEventListener: (_event, handler) => { click = handler; } };
  const context = vm.createContext({
    shadow: { querySelectorAll: () => [button], querySelector: () => ({}) },
    sidebarCollapsed: false, expandedNavGroup: 'activity', localNavigationStarted: false,
    NAV_GROUPS: [{ id: 'activity', tabs: [['battlepass'], ['city']] }],
    captureScroll() {}, render() {}, localTab: 'city',
    state: { activeTab: 'city' }, navigationGroup: () => ({ id: 'activity' })
  });
  const start = source.indexOf('    for (const button of shadow.querySelectorAll(\'[data-nav-group]\'))');
  const end = source.indexOf('    for (const button of shadow.querySelectorAll(\'[data-visual-sub]\'))', start);
  assert.ok(start > 0 && end > start);
  vm.runInContext(source.slice(start, end), context);
  click();
  assert.equal(context.expandedNavGroup, '');
  assert.equal(context.localNavigationStarted, true);
  const refreshStart = source.indexOf('    if (!localNavigationStarted) {', source.indexOf('  async function refreshState('));
  const refreshEnd = source.indexOf('    rememberNavigationTab(localTab);', refreshStart);
  const pollingRoute = source.slice(refreshStart, refreshEnd);
  for (let i = 0; i < 3; i++) vm.runInContext(pollingRoute, context);
  assert.equal(context.expandedNavGroup, '');
  click();
  assert.equal(context.expandedNavGroup, 'activity', 'next click must expand instead of closing an invisible internal group');
});
