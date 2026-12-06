const test = require('node:test');
const assert = require('node:assert/strict');
const { SerialQueue, RequestCache, mergeChanges, boundedFetch, withDeadline } = require('../../runtime-core');

test('serialized updates are not lost and a rejected update does not poison the queue', async () => {
  const queue = new SerialQueue(); let count = 0;
  await Promise.all(Array.from({ length: 30 }, () => queue.run(async () => {
    const before = count; await Promise.resolve(); count = before + 1;
  })));
  assert.equal(count, 30);
  await assert.rejects(queue.run(() => { throw Error('expected'); }));
  assert.equal(await queue.run(() => ++count), 31);
});
test('stale snapshots preserve unrelated settings, statistics and task ownership', () => {
  const base = { settings: { theme: 'old', speed: 1 }, stats: { count: 1 }, running: null };
  const edited = structuredClone(base); edited.settings.theme = 'new';
  const current = structuredClone(base); current.stats.count = 2; current.running = { id: 9 };
  assert.deepEqual(mergeChanges(base, edited, current), {
    settings: { theme: 'new', speed: 1 }, stats: { count: 2 }, running: { id: 9 }
  });
});
test('cache coalesces concurrent reads without sharing mutable results', async () => {
  let calls = 0; const cache = new RequestCache(2);
  const read = () => cache.get('a', async () => { calls++; return { count: 1 }; });
  const [one, two] = await Promise.all([read(), read()]);
  one.count = 9;
  assert.equal(two.count, 1); assert.equal(calls, 1);
  await cache.get('b', () => 2); await cache.get('c', () => 3);
  assert.equal(cache.items.size, 2);
});
test('failed cache reads can be retried', async () => {
  const cache = new RequestCache();
  await assert.rejects(cache.get('x', () => { throw Error('offline'); }));
  assert.equal(await cache.get('x', () => 42), 42);
});
test('network deadline covers a stalled response body, not just headers', async () => {
  let signal;
  await assert.rejects(boundedFetch('https://example.invalid', {}, 15, async (_, init) => {
    signal = init.signal;
    return new Response(new ReadableStream({ start() {} }));
  }), /ожидания/);
  assert.equal(signal.aborted, true);
});
test('buffered response preserves status, headers and body including empty 204', async () => {
  const value = await boundedFetch('x', {}, 100, async () => new Response('{"ok":true}', { status: 201, headers: { x: 'yes' } }));
  assert.equal(value.status, 201); assert.equal(value.headers.get('x'), 'yes');
  assert.deepEqual(await value.json(), { ok: true });
  const empty = await boundedFetch('x', {}, 100, async () => new Response(null, { status: 204 }));
  assert.equal(await empty.text(), '');
});
test('message deadline does not pretend to cancel the underlying action', async () => {
  let finish; const underlying = new Promise(resolve => { finish = resolve; });
  await assert.rejects(withDeadline(underlying, 10, 'late'), /late/);
  finish('eventually done'); assert.equal(await underlying, 'eventually done');
});
