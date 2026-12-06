const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const sniperPolicy = require('../../deck-sniper-policy');
const source = fs.readFileSync(`${__dirname}/../../background.js`, 'utf8');
const ui = fs.readFileSync(`${__dirname}/../../content.js`, 'utf8');
const loader = source.slice(source.indexOf('  function normalizeShopDeckItem('), source.indexOf('  async function getDeckPool('));
function load(apiGet) {
  return vm.runInNewContext(`${loader}; listShopDecks`, { apiGet, deckMediaUrl: c => c?.high || '',
    ReMangaDeckSniperPolicy: sniperPolicy });
}

test('shop uses the original three server filters and supports pages beyond the old 120-deck limit', async () => {
  const urls = [];
  const list = load(async url => { urls.push(url); return { results: [], next: 'next' }; });
  for (const category of ['active', 'guild', 'inactive']) {
    const result = await list({}, category, 8);
    assert.equal(result.page, 8); assert.equal(result.hasNext, true);
  }
  assert.match(urls[0], /can_be_sold=true&club__isnull=true&page=8$/);
  assert.match(urls[1], /is_event=0&club__isnull=false&page=8$/);
  assert.match(urls[2], /is_event=0&can_be_sold=false&page=8$/);
  await assert.rejects(list({}, 'invented', 1));
  await assert.rejects(list({}, 'active', -1));
});

test('shop retains artwork, shop item identity, club and server availability', async () => {
  const result = await load(async () => ({ results: [{ id: 90, deck: { id: 2, name: 'Test', cover: { high: 'cover.webp' }, author_club: { name: 'Guild' } }, can_be_sold: false, is_sold_out: true, is_expired: true }], next: null }))({});
  const d = result.decks[0];
  assert.equal(d.shopItemId, 90); assert.equal(d.id, 2); assert.equal(d.cover, 'cover.webp');
  assert.equal(d.club, 'Guild'); assert.equal(d.canBeSold, false); assert.equal(d.soldOut, true);
  assert.equal(d.startAt, 0);
  assert.equal(result.hasNext, false);
});

test('catalogue errors are not silently turned into empty successful results', async () => {
  await assert.rejects(load(async () => { throw Error('offline'); })({}), /offline/);
  await assert.rejects(load(async () => ({ error: 'bad' }))({}), /список/);
});

test('server unavailability prevents purchase regardless of local clock or price', () => {
  const start = ui.indexOf('  function deckBuyInfo(');
  const fn = vm.runInNewContext(`${ui.slice(start, ui.indexOf('  const DECK_QTYS', start))}; deckBuyInfo`);
  for (const flags of [{ notStarted: true }, { expired: true }, { soldOut: true }, { canBeSold: false }]) {
    assert.equal(fn({ cost: 750, ...flags }).buyable, false);
  }
});

test('late category responses cannot replace the current category, failures retain current page', async () => {
  const pending = [];
  const context = vm.createContext({ send: () => new Promise((resolve, reject) => pending.push({ resolve, reject })), ReMangaRuntime: { withDeadline: p => p }, render() {} });
  const start = ui.indexOf('  async function loadShopDecks(');
  vm.runInContext(`let shopCategory='active',shopPage=1,shopRetryPage=1,shopHasNext=false,shopLoading=false,shopError='',shopRequest=0,poolRequest=0,deckPool=null,viewDeckId='',poolLoading=false,poolError='',shopDecks=[];
    ${ui.slice(start, ui.indexOf('  async function loadShopPool(', start))}
    globalThis.load=loadShopDecks; globalThis.state=()=>({shopCategory,shopPage,shopDecks,shopError,shopLoading});`, context);
  const first = context.load('active', 1);
  const second = context.load('guild', 1);
  pending[1].resolve({ decks: [{ id: 2 }], page: 1, hasNext: true }); await second;
  pending[0].resolve({ decks: [{ id: 1 }], page: 1, hasNext: false }); await first;
  assert.equal(context.state().shopDecks[0].id, 2);
  const third = context.load('guild', 2); pending[2].reject(Error('offline')); await third;
  assert.equal(context.state().shopDecks[0].id, 2);
  assert.equal(context.state().shopPage, 1);
  assert.equal(context.state().shopLoading, false);
  assert.equal(context.state().shopError, 'offline');
});
