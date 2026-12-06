const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync(`${__dirname}/../../content.js`, 'utf8');
function loadFunction(name, nextDeclaration, globals) {
  const start = source.indexOf(`  async function ${name}(`);
  const end = source.indexOf(nextDeclaration, start);
  assert.ok(start >= 0 && end > start);
  const paints = [];
  const context = vm.createContext({
    render: (preserve, background = false) => paints.push({ preserve, background }),
    ...globals
  });
  vm.runInContext(`${source.slice(start, end)};globalThis.run = ${name};`, context);
  return { context, paints };
}

test('shop catalogue response uses the scroll-aware background paint after immediate loading feedback', async () => {
  const { context, paints } = loadFunction('loadShopDecks', '  async function loadShopPool(', {
    shopRequest: 0, shopRetryPage: 1, shopCategory: 'all', shopPage: 1,
    shopLoading: false, shopError: '', poolRequest: 0, deckPool: null,
    viewDeckId: '', poolLoading: false, poolError: '', shopDecks: [], shopHasNext: false,
    ReMangaRuntime: { withDeadline: promise => promise },
    send: async () => ({ decks: [{ id: 7 }], page: 1, hasNext: false })
  });
  await context.run();
  assert.deepEqual(paints.map(paint => paint.background), [false, true]);
  assert.equal(context.shopDecks[0].id, 7);
  assert.equal(context.shopLoading, false);
});

test('shop pool completion and failure both preserve an active preview scroll gesture', async () => {
  for (const failed of [false, true]) {
    const { context, paints } = loadFunction('loadShopPool', '  function renderDeckPool(', {
      poolRequest: 0, viewDeckId: '', deckPool: null, poolError: '', poolLoading: false,
      ReMangaRuntime: { withDeadline: promise => promise },
      send: async () => { if (failed) throw Error('offline'); return { cards: [1] }; }
    });
    await context.run(7);
    assert.deepEqual(paints.map(paint => paint.background), [false, true]);
    assert.equal(context.poolLoading, false);
    assert.equal(context.poolError, failed ? 'offline' : '');
  }
});

test('subscription refresh never requests a manual whole-panel replacement', async () => {
  const start = source.indexOf('  async function refreshSubscription(');
  const end = source.indexOf('  function isInteracting(', start);
  const paints = [];
  const context = vm.createContext({
    panelOpen: true, subscriptionStatus: null,
    send: async () => ({ active: true }), render: (...args) => paints.push(args)
  });
  vm.runInContext(`${source.slice(start, end)};globalThis.run = refreshSubscription;`, context);
  await context.run();
  assert.deepEqual(paints, [[true, true]]);
  assert.equal(context.subscriptionStatus.active, true);
});
