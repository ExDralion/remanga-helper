const test = require('node:test');
const assert = require('node:assert/strict');
require('../../runtime-core');
const { create, imageUrls } = require('../../pack-covers');
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aRZkAAAAASUVORK5CYII=', 'base64');
const image = () => new Response(png, { headers: { 'content-type': 'image/png' } });
function diskCache() {
  const data = new Map();
  return { open: async () => ({ match: async key => data.get(key)?.clone(),
    put: async (key, response) => data.set(key, response.clone()), keys: async () => [...data.keys()],
    delete: async key => data.delete(key) }) };
}
test('fresh deck metadata recovers a stale inventory cover and persists across workers', async () => {
  let metadataCalls = 0; let downloads = 0;
  const options = { cacheStorage: diskCache(), metadata: async () => { metadataCalls++; return { cover: { high: 'decks/fresh.png' } }; },
    fetchImage: async url => { downloads++; assert.ok(url.includes('/media/decks/fresh.png')); return image(); } };
  const first = await create(options).load(10, ['decks/old.png']);
  assert.match(first.dataUrl, /^data:image\/png;base64,/);
  const afterRestart = await create(options).load(10);
  assert.equal(afterRestart.cached, true);
  assert.equal(afterRestart.dataUrl, first.dataUrl);
  assert.equal(downloads, 1); assert.equal(metadataCalls, 1);
});
test('HTML challenge with HTTP 200 is rejected and another media host is tried', async () => {
  const urls = [];
  const cover = create({ cacheStorage: null, metadata: async () => ({ cover: 'decks/a.png' }),
    fetchImage: async url => { urls.push(url); return urls.length === 1
      ? new Response('<html>Checking your browser</html>', { headers: { 'content-type': 'image/png' } }) : image(); } });
  assert.match((await cover.load(10)).dataUrl, /^data:image\/png/);
  assert.equal(urls.length, 2); assert.notEqual(new URL(urls[0]).origin, new URL(urls[1]).origin);
});
test('last known good artwork remains available during a later outage', async () => {
  let now = 100; const cacheStorage = diskCache();
  const options = { cacheStorage, now: () => now, metadata: async () => ({ cover: 'decks/a.png' }), fetchImage: async () => image() };
  await create(options).load(10); now += 2 * 86400000;
  const offline = await create({ ...options, metadata: async () => { throw Error('offline'); } }).load(10);
  assert.equal(offline.offline, true); assert.match(offline.dataUrl, /^data:image\/png/);
});
test('identical concurrent cover loads share one metadata request and one download', async () => {
  let count = 0;
  const covers = create({ cacheStorage: null, metadata: async () => { count++; return { cover: 'decks/a.png' }; }, fetchImage: async () => image() });
  await Promise.all([covers.load(10), covers.load(10), covers.load(10)]);
  assert.equal(count, 1);
});
test('image fetch failure terminates after bounded candidates without reloading the pack list', async () => {
  let count = 0;
  const covers = create({ cacheStorage: null, metadata: async () => ({ cover: 'decks/a.png' }),
    fetchImage: async () => { count++; throw Error('offline'); } });
  await assert.rejects(covers.load(10), /Повторить/);
  assert.equal(count, 2);
});
test('media paths including Cyrillic are encoded once and untrusted URLs are excluded', () => {
  const urls = imageUrls('/media/decks/Колода карт/a.webp', 'https://other.invalid/a.webp', 'data:image/png;base64,abc');
  assert.ok(urls.every(url => !url.includes('other.invalid') && !url.includes('data:')));
  assert.ok(urls.some(url => decodeURI(url).endsWith('/media/decks/Колода карт/a.webp')));
});
