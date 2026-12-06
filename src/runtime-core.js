/* Shared infrastructure. No account actions or timers are started by importing it. */
(() => {
  if (globalThis.ReMangaRuntime) return;
  const clone = value => value === undefined ? undefined : structuredClone(value);
  const equal = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  const object = value => value && typeof value === 'object' && !Array.isArray(value);
  class SerialQueue {
    constructor() { this.tail = Promise.resolve(); }
    run(job) {
      const next = this.tail.catch(() => {}).then(job);
      this.tail = next.catch(() => {});
      return next;
    }
  }
  // Apply only changes made since this caller read its snapshot. Unrelated
  // writes by notifications, settings and the active runner remain intact.
  function mergeChanges(base, edited, current) {
    if (equal(base, edited)) return clone(current);
    if (!object(base) || !object(edited)) return clone(edited);
    const result = object(current) ? clone(current) : {};
    for (const key of new Set([...Object.keys(base), ...Object.keys(edited)])) {
      if (equal(base[key], edited[key])) continue;
      if (!Object.hasOwn(edited, key)) delete result[key];
      else result[key] = mergeChanges(base[key], edited[key], result[key]);
    }
    return result;
  }
  class RequestCache {
    constructor(limit = 150) { this.limit = limit; this.items = new Map(); }
    get(key, loader, ttl = 15000) {
      const existing = this.items.get(key);
      if (existing && (existing.pending || existing.expiresAt > Date.now())) return existing.promise.then(clone);
      const entry = { pending: true, expiresAt: 0 };
      entry.promise = Promise.resolve().then(loader).then(value => {
        entry.pending = false; entry.expiresAt = Date.now() + ttl;
        return clone(value);
      }).catch(error => { if (this.items.get(key) === entry) this.items.delete(key); throw error; });
      this.items.delete(key); this.items.set(key, entry);
      while (this.items.size > this.limit) this.items.delete(this.items.keys().next().value);
      return entry.promise.then(clone);
    }
    clear() { this.items.clear(); }
  }
  async function boundedFetch(url, options = {}, timeoutMs = 20000, fetcher = fetch) {
    const controller = new AbortController();
    const forward = () => controller.abort(options.signal?.reason);
    options.signal?.addEventListener('abort', forward, { once: true });
    if (options.signal?.aborted) forward();
    let timer;
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error(`Время ожидания ответа истекло (${Math.ceil(timeoutMs / 1000)} с)`));
      }, timeoutMs);
    });
    try {
      return await Promise.race([deadline, (async () => {
        const response = await fetcher(url, { ...options, signal: controller.signal });
        const bytes = await response.arrayBuffer();
        const copy = new Response([101, 204, 205, 304].includes(response.status) ? null : bytes,
          { status: response.status, statusText: response.statusText, headers: response.headers });
        Object.defineProperty(copy, 'url', { value: response.url });
        return copy;
      })()]);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener('abort', forward);
    }
  }
  function withDeadline(promise, timeoutMs, message = 'Время ожидания истекло') {
    let timer;
    return Promise.race([promise, new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    })]).finally(() => clearTimeout(timer));
  }
  globalThis.ReMangaRuntime = { SerialQueue, RequestCache, mergeChanges, boundedFetch, withDeadline };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaRuntime;
})();
