const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const features = require('../../api-features');

test('ownership accepts explicit lists, rejects unknown and incomplete responses', () => {
  assert.deepEqual(features.ownedIds([12, { card_id: 13 }, { id: 14 }]), [12, 13, 14]);
  assert.deepEqual(features.ownedIds({ results: [], next: null }), []);
  for (const value of [null, {}, 'HTML', { error: 'denied' }, [false], [{ id: 12, owned: false }], { results: [12], next: 'page2' }]) {
    assert.throws(() => features.ownedIds(value));
  }
});

test('optional ownership failures are unknown, not empty; cooldown is account scoped', async () => {
  let calls = 0;
  const client = features.create(async () => { calls++; if (calls === 1) throw Error('HTTP 403'); return [12]; });
  assert.equal(await client.ownership([12], 1, {}), null);
  assert.equal(await client.ownership([12], 1, {}), null);
  assert.equal(calls, 1);
  assert.deepEqual([...await client.ownership([12], 2, {})], [12]);
});

test('ownership batches IDs, rejects unrelated responses and preserves rate limits', async () => {
  const paths = [];
  const client = features.create(async path => { paths.push(path); return []; });
  assert.equal((await client.ownership(Array.from({ length: 105 }, (_, i) => i + 1), 1, {})).size, 0);
  assert.equal(paths.length, 3);
  assert.equal(await features.create(async () => [999]).ownership([12], 1, {}), null);
  await assert.rejects(features.create(async () => { throw Error('HTTP 429'); }).packs(1, {}), /429/);
});

test('aggregate count is never used as an inventory instance ID', async () => {
  const client = features.create(async () => ({ results: [{ deck: { id: 7, name: 'Pack', cover: { high: '/cover.webp' } }, count: 25 }], next: null }));
  const [pack] = await client.packs(1, {});
  assert.equal(pack.count, 25);
  assert.deepEqual(pack.instanceIds, []);
  assert.equal(pack.instancesLoaded, false);
  assert.equal(await features.create(async () => ({ results: [{ id: 7, count: 25 }] })).packs(1, {}), null);
});

test('aggregated pagination never returns an incomplete or overlapping inventory', async () => {
  let calls = 0;
  const rows = page => ({ results: [{ deck: { id: page }, count: 1 }], next: page < 3 ? 'next' : null });
  const packs = await features.create(async () => rows(++calls)).packs(1, {});
  assert.equal(packs.length, 3);
  assert.equal(await features.create(async () => rows(1)).packs(1, {}), null);
  calls = 0;
  assert.equal(await features.create(async () => ({ ...rows(++calls), next: 'forever' })).packs(1, {}), null);
  assert.equal(calls, 20);
});

const now = Date.parse('2026-09-14T12:00:00Z');
const hit = (uuid, ago = 0) => ({ uuid, type: 'you_got_something', card_id: 12, created_at: new Date(now - ago).toISOString() });

test('notification recovery keeps identical card drops and hours-old unseen receipts', async () => {
  const data = [hit('new', 1000), hit('same-card', 2000), hit('after-sleep', 6 * 3600000)];
  const result = await features.scanNotifications(async () => ({ results: data, next: null }), { since: now - 8 * 3600000, seen: ['old'] }, now);
  assert.deepEqual(result.hits.map(x => x.uuid), ['after-sleep', 'same-card', 'new']);
  const again = await features.scanNotifications(async () => ({ results: data, next: null }), structuredClone(result.cursor), now);
  assert.equal(again.hits.length, 0);
});

test('new installation does not replay ancient history, malformed response does not advance cursor', async () => {
  const result = await features.scanNotifications(async () => [hit('ancient', 86400000)], {}, now);
  assert.equal(result.hits.length, 0);
  const cursor = { since: now - 10000, seen: [] };
  await assert.rejects(features.scanNotifications(async () => ({ error: 'bad' }), cursor, now));
  assert.deepEqual(cursor, { since: now - 10000, seen: [] });
});

test('large notification backlog resumes on next wakeup without committing a false watermark', async () => {
  const requested = [];
  const get = async path => {
    const page = Number(new URL(path, 'https://api.remanga.org').searchParams.get('page'));
    requested.push(page);
    return { results: [hit(`receipt-${page}`, page * 1000)], next: page < 7 ? 'next' : null };
  };
  const first = await features.scanNotifications(get, { since: now - 3600000 }, now);
  assert.equal(first.cursor.page, 6);
  assert.equal(first.cursor.since, now - 3600000);
  const second = await features.scanNotifications(get, structuredClone(first.cursor), now + 1000);
  assert.deepEqual(requested, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(first.hits.length + second.hits.length, 7);
  assert.equal(second.cursor.page, 1);
});

test('server progress exposes navigation, never manufactures a viewed flag or receipt', async () => {
  const calls = [];
  const client = features.create(async path => { calls.push(path); return { chapter: { id: 88, index: 3, branch_id: 7 }, page: 2 }; });
  assert.deepEqual(await client.progress(12, 1, {}), { chapterId: 88, index: 3, branchId: 7 });
  assert.deepEqual(calls, ['/api/v2/titles/12/my-progress/']);
  assert.equal(features.progress({ chapter: null }), null);
});

const worker = fs.readFileSync(`${__dirname}/../../background.js`, 'utf8');
function verifyMerge(apiGet) {
  const start = worker.indexOf('  async function verifyMergeCards(');
  const end = worker.indexOf('  async function mergeCardsNow(', start);
  return vm.runInNewContext(`${worker.slice(start, end)}; verifyMergeCards`, {
    apiGet, ReMangaFeatures: features, UPGRADE_RANKS: new Set(['B', 'C', 'D', 'E', 'F'])
  });
}
const group = (id, overrides = {}) => ({ is_favorite: false, card: { rank: 'rank_f', is_upgradable: true, title: { id: 9 } }, cards: [{ id, is_awakened: false }], ...overrides });

test('fresh merge preflight rejects protected, missing, changed and malformed cards', async () => {
  for (const bad of [group(2, { is_favorite: true }), group(2, { is_favorite: undefined }), group(2, { cards: [{ id: 2, is_awakened: true }] }),
    group(2, { cards: [{ id: 2, enhancement: 1 }] }), group(2, { card: { rank: 'S' } }), group(2, { cards: null })]) {
    await assert.rejects(verifyMerge(async () => ({ results: [group(1), bad] }))([1, 2], 1, 10, {}));
  }
  await assert.rejects(verifyMerge(async () => ({ error: 'network' }))([1, 2], 1, 10, {}));
  await assert.rejects(verifyMerge(async () => ({ results: [group(1)] }))([1, 2], 1, 10, {}));
  await verifyMerge(async () => ({ results: [group(1), group(2)] }))([1, 2], 1, 10, {});
});

test('UUID dedupe retains two identical cards and survives replay', () => {
  const start = worker.indexOf('  function appendCardDrops(');
  const end = worker.indexOf('  function recordCardInventoryChanges(', start);
  const append = vm.runInNewContext(`${worker.slice(start, end)}; appendCardDrops`, {});
  const state = { stats: {} };
  const card = { id: 12, name: 'Same', rank: 'F', accountId: '1', time: now };
  append(state, [{ ...card, notificationUuid: 'a' }, { ...card, notificationUuid: 'b' }], 'notification');
  append(state, [{ ...card, notificationUuid: 'a' }], 'notification');
  assert.equal(state.stats.cardDropLog.length, 2);
});
