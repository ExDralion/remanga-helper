const test = require('node:test');
const assert = require('node:assert/strict');
const view = require('../../inventory-view');
const card = (cardId, extra = {}) => ({ cardId, titleId: 10, title: 'Страна самоцветов', name: 'Бенитоит', rank: 'F', count: 1, itemIds: [cardId], awakened: 0, isUpgradable: true, ...extra });

test('inventory search matches character and title, including mixed words and ё', () => {
  const cards = [card(1), card(2, { name: 'Алмаз' }), card(3, { title: 'Ёжик в тумане', name: 'Ёжик' })];
  assert.deepEqual(view.filterCards(cards, { query: '  БЕНИТОИТ  самоцветов ' }).map(c => c.cardId), [1]);
  assert.deepEqual(view.filterCards(cards, { query: 'ежик ТУМАНЕ' }).map(c => c.cardId), [3]);
  assert.equal(view.filterCards(cards, { query: 'нет такого персонажа' }).length, 0);
});

test('title picker uses owned titles, deduplicates by id and isolates different snapshots', () => {
  const first = [card(1), card(2), card(3, { titleId: 11, title: 'Арка', count: 2 }), card(4, { titleId: 12, title: 'Нет в коллекции', count: 0 })];
  assert.deepEqual(view.titles(first), [{ id: 'id:11', label: 'Арка' }, { id: 'id:10', label: 'Страна самоцветов' }]);
  assert.deepEqual(view.titles([card(5, { titleId: 99, title: 'Другой аккаунт' })]), [{ id: 'id:99', label: 'Другой аккаунт' }]);
  assert.equal(view.filterCards(first, { title: 'id:11' }).length, 1);
});

test('awakened, EV and RE filters are independent and preserve free copies and S rank', () => {
  const cards = [card(1, { rank: 'EV' }), card(2, { rank: 'RE' }), card(3, { rank: 'S' }), card(4, { awakened: 2, itemIds: [], count: 2 }), card(5, { awakened: 1, count: 2 })];
  assert.deepEqual(view.filterCards(cards, { hideAwakened: true, hideEV: true, hideRE: true }).map(c => c.cardId).sort(), [3, 5]);
  assert.equal(view.filterCards(cards, { hideEV: true }).length, 4);
  assert.equal(view.filterCards(cards, { hideRE: true }).length, 4);
  assert.equal(view.filterCards(cards).length, 5);
});

test('rank and title ordering is deterministic, with rank filtering and no snapshot mutation', () => {
  const cards = [card(1, { rank: 'B', title: 'Я' }), card(2, { rank: 'F', title: 'А' }), card(3, { rank: 'A', title: 'Б' })];
  const original = structuredClone(cards);
  assert.deepEqual(view.filterCards(cards, { sort: 'rank' }).map(c => c.rank), ['A', 'B', 'F']);
  assert.deepEqual(view.filterCards(cards, { sort: 'rank-asc' }).map(c => c.rank), ['F', 'B', 'A']);
  assert.deepEqual(view.filterCards(cards, { sort: 'title' }).map(c => c.cardId), [2, 3, 1]);
  assert.deepEqual(view.filterCards(cards, { rank: 'B' }).map(c => c.cardId), [1]);
  assert.deepEqual(cards, original);
});

test('same-title upgrades combine different characters but never mix ranks or titles', () => {
  const cards = [card(1), card(2, { name: 'Алмаз' }), card(3, { rank: 'E' }), card(4, { titleId: 11, title: 'Одинокий тайтл' })];
  const groups = view.upgradeGroups(cards, 'F', 'самоцветов');
  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].pairs.map(p => [p.a.id, p.b.id]), [[1, 2]]);
  assert.equal(groups[0].nextRank, 'E');
  assert.equal(view.upgradeGroups(cards, 'E').length, 0);
  assert.equal(view.upgradeGroups(cards, 'F', 'Алмаз').length, 0, 'same-tab search is by title');
});

test('upgrade title suggestions exclude awakened, favorite, unsupported and insufficient material', () => {
  const cards = [card(1, { count: 3, itemIds: [1, 2, 3] }), card(4, { titleId: 20, awakened: 2, count: 2, itemIds: [] }), card(5, { titleId: 30, count: 2, itemIds: [5, 6], favorite: true }), card(7, { titleId: 40, rank: 'A', count: 2, itemIds: [7, 8] }), card(9, { titleId: 50, count: 2, itemIds: [9, 10], isUpgradable: false })];
  assert.deepEqual(view.upgradeTitles(cards), [{ id: 'id:10', label: 'Страна самоцветов' }]);
  const group = view.upgradeGroups(cards, 'F')[0];
  assert.equal(group.pairs.length, 1);
  assert.equal(group.leftover.id, 3);
  assert.equal(view.upgradeTitles(cards, 'E').length, 0);
  assert.equal(view.upgradeGroups(cards, 'S').length, 0);
});

test('a duplicate item id is never offered twice as upgrade material', () => {
  const cards = [card(1, { count: 2, itemIds: [1, 1] }), card(2, { itemIds: [2] })];
  assert.deepEqual(view.upgradeGroups(cards, 'F')[0].pairs.map(p => [p.a.id, p.b.id]), [[1, 2]]);
  assert.equal(view.upgradeGroups(cards, 'F', '', 'id:99').length, 0);
});

test('large inventories remain fully searchable beyond the first displayed batch', () => {
  const cards = Array.from({ length: 600 }, (_, i) => card(i + 1, { name: 'Персонаж ' + i }));
  assert.equal(view.filterCards(cards, { query: 'Персонаж 599' })[0].cardId, 600);
  assert.equal(view.filterCards(cards).length, 600);
});
