const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const contentSource = fs.readFileSync(path.join(__dirname, '..', '..', 'content.js'), 'utf8');
const backgroundSource = fs.readFileSync(path.join(__dirname, '..', '..', 'background.js'), 'utf8');

function loadPackSorter() {
  const start = contentSource.indexOf('  function packOrderValue(pack)');
  const end = contentSource.indexOf('  function packDateLabel(pack)', start);
  assert.ok(start >= 0 && end > start, 'pack sorting functions must exist in content.js');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`
    let packSort = 'recent-desc';
    ${contentSource.slice(start, end)}
    globalThis.sortPacks = (items, mode) => {
      packSort = mode;
      return sortPacksForView(items);
    };
  `, context);
  return context.sortPacks;
}

test('pack sorting supports acquisition order, count and name without mutating state', () => {
  const sortPacks = loadPackSorter();
  const packs = [
    { name: 'Бета', count: 2, lastInstanceId: 10 },
    { name: 'Альфа', count: 5, lastInstanceId: 20 },
    { name: 'Гамма', count: 1, lastInstanceId: 15 }
  ];

  assert.deepEqual(Array.from(sortPacks(packs, 'recent-desc'), item => item.name), ['Альфа', 'Гамма', 'Бета']);
  assert.deepEqual(Array.from(sortPacks(packs, 'recent-asc'), item => item.name), ['Бета', 'Гамма', 'Альфа']);
  assert.deepEqual(Array.from(sortPacks(packs, 'count-desc'), item => item.name), ['Альфа', 'Бета', 'Гамма']);
  assert.deepEqual(Array.from(sortPacks(packs, 'count-asc'), item => item.name), ['Гамма', 'Бета', 'Альфа']);
  assert.deepEqual(Array.from(sortPacks(packs, 'name-asc'), item => item.name), ['Альфа', 'Бета', 'Гамма']);
  assert.deepEqual(packs.map(item => item.name), ['Бета', 'Альфа', 'Гамма']);
});

test('pack cards render actual covers with a safe fallback instead of the sticker', () => {
  const tileStart = contentSource.indexOf('  function packTile(p)');
  const tileEnd = contentSource.indexOf('\n  const RANK_LABEL', tileStart);
  const tileSource = contentSource.slice(tileStart, tileEnd);

  assert.match(tileSource, /<img data-pack-cover/);
  assert.match(tileSource, /data-pack-cover-candidates/);
  assert.match(tileSource, /loading="lazy"/);
  assert.match(tileSource, /pack-cover-fallback/);
  assert.match(contentSource, /function bindPackCoverImage\(image\)/);
  assert.doesNotMatch(tileSource, /_rh_cover_retry/);
  assert.match(tileSource, /rh_pack_cover/);
  assert.match(tileSource, /data-pack-cover-retry/);
  assert.doesNotMatch(tileSource, /🎴/);
  assert.match(contentSource, /data-pack-sort/);
  assert.match(contentSource, /По количеству: больше/);
});

test('background inventory model retains deck covers and stable acquisition metadata', () => {
  const refreshStart = backgroundSource.indexOf('  async function refreshPacks(');
  const refreshEnd = backgroundSource.indexOf('  async function openSelectedPack', refreshStart);
  const refreshSource = backgroundSource.slice(refreshStart, refreshEnd);

  assert.match(refreshSource, /previousPacks/);
  assert.match(refreshSource, /packCoverCache/);
  assert.match(refreshSource, /coverCandidates/);
  assert.match(refreshSource, /lastInstanceId/);
  assert.match(refreshSource, /dateSource: serverDate/);
  assert.match(refreshSource, /previousInstances/);
});

test('deck cover candidates preserve every server size and normalize media paths', () => {
  const start = backgroundSource.indexOf('  function deckMediaCandidates(...sources)');
  const end = backgroundSource.indexOf('  function deckInstanceDate(item)', start);
  assert.ok(start >= 0 && end > start, 'deck cover helpers must exist in background.js');
  const context = {};
  vm.createContext(context);
  vm.runInContext(`${backgroundSource.slice(start, end)}\nthis.getCandidates = deckMediaCandidates;`, context);
  const result = Array.from(context.getCandidates(
    { high: 'decks/a/high.webp', mid: '/media/decks/a/mid.webp', low: 'https://cdn.example/a.webp' },
    ['/media/decks/a/mid.webp', 'decks/a/old.webp']
  ));
  assert.deepEqual(result, [
    '/media/decks/a/high.webp',
    '/media/decks/a/mid.webp',
    'https://cdn.example/a.webp',
    '/media/decks/a/old.webp'
  ]);
});
