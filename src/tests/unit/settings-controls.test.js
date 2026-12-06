const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { create } = require('../../settings-controls');

function setup(initial = {}, save) {
  const settings = { normaAuto: false, normaAutoBg: false, normaAutoBgConfigured: false, ...initial };
  const calls = [], changed = [], saved = [], errors = [];
  const controller = create({ getSettings: () => settings,
    save: async patch => { calls.push(structuredClone(patch)); if (save) return save(patch); },
    onChange: (name, value) => changed.push({ name, value }),
    onSaved: (name, value) => saved.push({ name, value }), onError: error => errors.push(error.message) });
  return { controller, settings, calls, changed, saved, errors };
}
function control(name, type = 'checkbox') {
  const node = new EventTarget();
  Object.assign(node, { dataset: { setting: name }, tagName: type === 'button' ? 'BUTTON' : type === 'select' ? 'SELECT' : 'INPUT', type, checked: false, value: '', disabled: false });
  return node;
}

test('foreground and background switches never enable one another', async () => {
  const x = setup();
  await x.controller.commit('normaAuto', true);
  assert.deepEqual(x.calls, [{ normaAuto: true }]);
  assert.equal(x.settings.normaAutoBg, false); assert.equal(x.settings.normaAutoBgConfigured, false);
  await x.controller.commit('normaAuto', false);
  await x.controller.commit('normaAutoBg', true);
  assert.equal(x.settings.normaAuto, false);
  assert.deepEqual(x.calls.at(-1), { normaAutoBg: true, normaAutoBgConfigured: true });
  await x.controller.commit('normaAutoBg', false);
  assert.equal(x.settings.normaAuto, false);
});

test('native input/change and rebinding do not save a checkbox twice', async () => {
  const x = setup(), node = control('normaAuto'), root = { querySelectorAll: () => [node] };
  x.controller.bind(root); x.controller.bind(root);
  node.checked = true; node.dispatchEvent(new Event('input')); node.dispatchEvent(new Event('change')); node.dispatchEvent(new Event('change'));
  await x.controller.flush();
  assert.equal(x.calls.length, 1); assert.equal(x.changed.length, 1); assert.equal(x.saved.length, 1);
});

test('rapid on/off writes remain ordered and an obsolete enable does not start automation', async () => {
  let release;
  const x = setup({}, patch => patch.normaAuto ? new Promise(resolve => { release = resolve; }) : undefined);
  x.controller.commit('normaAuto', true); x.controller.commit('normaAuto', false);
  while (!release) await new Promise(resolve => setImmediate(resolve));
  assert.equal(x.settings.normaAuto, false); release(); await x.controller.flush();
  assert.deepEqual(x.calls, [{ normaAuto: true }, { normaAuto: false }]);
  assert.deepEqual(x.saved, [{ name: 'normaAuto', value: false }]);
});

test('a stale polling response cannot revert a newer choice or rewrite unrelated fields', async () => {
  const x = setup(); const oldRevision = x.controller.revision;
  await x.controller.commit('normaAuto', true);
  const oldResponse = { normaAuto: false, normaAutoBg: true };
  x.controller.overlay(oldResponse, oldRevision);
  assert.deepEqual(oldResponse, { normaAuto: true, normaAutoBg: true });
  const freshResponse = { normaAuto: false, normaAutoBg: true };
  x.controller.overlay(freshResponse, x.controller.revision);
  assert.equal(freshResponse.normaAuto, false);
});

test('a read started during saving cannot undo the choice after the save acknowledges', async () => {
  let release;
  const x = setup({}, () => new Promise(resolve => { release = resolve; }));
  const save = x.controller.commit('normaAuto', true);
  const readRevision = x.controller.revision;
  while (!release) await new Promise(resolve => setImmediate(resolve));
  release(); await save;
  const staleResponse = { normaAuto: false, normaAutoBg: false };
  x.controller.overlay(staleResponse, readRevision);
  assert.equal(staleResponse.normaAuto, true);
});

test('a post-save effect failure does not roll back a successfully persisted switch', async () => {
  const settings = { normaAuto: false }, errors = [];
  const controller = create({ getSettings: () => settings, save: async () => {},
    onSaved: () => { throw Error('effect failed'); }, onError: error => errors.push(error.message) });
  await controller.commit('normaAuto', true);
  assert.equal(settings.normaAuto, true); assert.deepEqual(errors, ['effect failed']);
});

test('text commit flushes its debounce once and cancels an older detached control', async () => {
  const x = setup({ genres: '' }), first = control('genres', 'text'), next = control('genres', 'text');
  x.controller.bind({ querySelectorAll: () => [first, next] });
  first.value = 'old'; first.dispatchEvent(new Event('input'));
  next.value = 'new'; next.dispatchEvent(new Event('input')); next.dispatchEvent(new Event('change'));
  await x.controller.flush();
  assert.deepEqual(x.calls, [{ genres: 'new' }]);
});

test('a rejected save restores its own setting and cannot overwrite another switch', async () => {
  const x = setup({ normaAutoBg: true }, () => { throw Error('rejected'); });
  await x.controller.commit('normaAuto', true);
  assert.equal(x.settings.normaAuto, false); assert.equal(x.settings.normaAutoBg, true);
  const snapshot = { normaAuto: false }; x.controller.overlay(snapshot, 0); assert.equal(snapshot.normaAuto, false);
  assert.deepEqual(x.errors, ['rejected']);
});

test('choice buttons use only click and disabled controls cannot submit values', async () => {
  const x = setup({ helperTheme: 'aurora' }), button = control('helperTheme', 'button'); button.dataset.value = 'forest';
  const disabled = control('normaAuto'); disabled.disabled = true; disabled.checked = true;
  x.controller.bind({ querySelectorAll: () => [button, disabled] });
  button.dispatchEvent(new Event('input')); button.dispatchEvent(new Event('change')); disabled.dispatchEvent(new Event('change'));
  button.dispatchEvent(new Event('click')); await x.controller.flush();
  assert.deepEqual(x.calls, [{ helperTheme: 'forest' }]);
});

test('an auto-norm check that finishes after disabling cannot launch the farm', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../content.js'), 'utf8');
  const start = source.indexOf('  let normaAutoChecking = false;');
  const end = source.indexOf('  function normaReconcileAuto()', start);
  let finish, launched = 0;
  const context = vm.createContext({ contextLost: false, state: { settings: { normaAuto: true } }, lightningStatus: null,
    send: () => new Promise(resolve => { finish = resolve; }), runLightningAction: () => { launched++; } });
  vm.runInContext(source.slice(start, end) + ';globalThis.tick=normaAutoTick;', context);
  const job = context.tick(); context.state.settings.normaAuto = false; finish({ normaDone: false }); await job;
  assert.equal(launched, 0);
});

test('a background check that finishes after disabling cannot start or mark a daily run', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../../background.js'), 'utf8');
  const start = source.indexOf('  async function runNormaAutoNow()');
  const end = source.indexOf('  chrome.runtime.onInstalled.addListener(() => { ensureNormaAlarm(); })', start);
  let finish, enabled = true, launched = 0;
  const context = vm.createContext({ runnerReady: Promise.resolve(), normaAutoBgRunning: false,
    isNormaAutoBgOn: async () => enabled, getState: async () => ({}), clearNormaAlarm() {},
    getNormaStatus: () => new Promise(resolve => { finish = resolve; }),
    runLightning: async () => { launched++; }, markNormaBackgroundDone: async () => { launched++; } });
  vm.runInContext(source.slice(start, end) + ';globalThis.tick=runNormaAutoNow;', context);
  const job = context.tick();
  while (!finish) await new Promise(resolve => setImmediate(resolve));
  enabled = false; finish({ normaDone: true }); await job;
  assert.equal(launched, 0); assert.equal(context.normaAutoBgRunning, false);
});
