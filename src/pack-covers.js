/* Fetch validated pack artwork outside the page and retain the last good image. */
(() => {
  const CACHE = 'rh-pack-artwork-v1';
  const API = 'https://api.remanga.org';
  const MAX_BYTES = 2 * 1024 * 1024;
  function imageUrls(...sources) {
    const paths = [];
    const collect = value => {
      if (Array.isArray(value)) return value.forEach(collect);
      if (value && typeof value === 'object') return ['high', 'mid', 'low', 'original', 'url'].forEach(k => collect(value[k]));
      if (typeof value !== 'string' || !value.trim()) return;
      const raw = value.trim();
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw) && !/^https?:\/\//i.test(raw)) return;
      try {
        const url = new URL(/^https?:\/\//i.test(raw) || raw.startsWith('//') ? raw
          : `/media/${raw.replace(/^\/?media\//, '').replace(/^\/+/, '')}`, API);
        if (url.protocol !== 'https:' || !(url.hostname === 'remanga.org' || url.hostname.endsWith('.remanga.org')
          || url.hostname === 'xn--80aaig9ahr.xn--c1avg' || url.hostname.endsWith('.xn--80aaig9ahr.xn--c1avg'))) return;
        paths.push(url.href);
        if (url.pathname.startsWith('/media/')) {
          paths.push(new URL(url.pathname + url.search, API).href);
          paths.push(new URL(url.pathname + url.search, 'https://remanga.org').href);
        }
      } catch (_) {}
    };
    sources.forEach(collect);
    return [...new Set(paths)];
  }
  async function imageData(response) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    const type = (response.headers.get('content-type') || '').split(';')[0].trim();
    if (!response.ok || !/^image\/(webp|png|jpeg|gif|avif)$/.test(type) || !bytes.length || bytes.length > MAX_BYTES) {
      throw new Error('Сервер не вернул обложку изображения');
    }
    // Content-Type alone is insufficient: a proxy can return an HTML challenge.
    const text = new TextDecoder().decode(bytes.subarray(0, 64)).trimStart();
    if (/^<(?:!doctype|html|head|body)/i.test(text)) throw new Error('Вместо обложки сервер вернул страницу проверки');
    const ascii = new TextDecoder().decode(bytes.subarray(0, 32));
    const signatureOk = type === 'image/webp' ? ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP'
      : type === 'image/png' ? bytes[0] === 137 && ascii.slice(1, 4) === 'PNG'
      : type === 'image/jpeg' ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : type === 'image/gif' ? /^GIF8[79]a/.test(ascii) : ascii.includes('ftypavif') || ascii.includes('ftypavis');
    if (!signatureOk) throw new Error('Получен повреждённый файл обложки');
    let binary = '';
    for (let i = 0; i < bytes.length; i += 16384) binary += String.fromCharCode(...bytes.subarray(i, i + 16384));
    return { dataUrl: `data:${type};base64,${btoa(binary)}`, bytes, type };
  }
  function create({ metadata, fetchImage = ReMangaRuntime.boundedFetch, cacheStorage = globalThis.caches, now = Date.now }) {
    const pending = new Map();
    const memory = new ReMangaRuntime.RequestCache(32);
    async function load(deckId, hints = [], force = false) {
      const id = Number(deckId);
      if (!Number.isSafeInteger(id) || id <= 0) throw new Error('Не указан пак');
      if (pending.has(id)) return pending.get(id);
      if (force) memory.clear();
      const job = memory.get(String(id), async () => {
        const key = `${API}/__rh_pack_artwork/${id}`;
        const cache = await cacheStorage?.open(CACHE).catch(() => null);
        const previous = await cache?.match(key).catch(() => null);
        const previousAt = Number(previous?.headers.get('x-rh-saved-at') || 0);
        const restore = async () => ({ ...(await imageData(previous.clone())),
          sourceUrl: previous.headers.get('x-rh-source'), cached: true });
        if (!force && previous && now() - previousAt < 86400000) {
          try { const restored = await restore(); delete restored.bytes; return restored; } catch (_) {}
        }
        let fresh = null;
        try { fresh = await metadata(id); } catch (_) {}
        const deck = fresh?.content || fresh?.deck || fresh;
        const urls = imageUrls(deck?.cover, deck?.image, hints).slice(0, 4);
        for (const url of urls) {
          try {
            const response = await fetchImage(url, { credentials: 'omit', cache: 'reload', referrerPolicy: 'no-referrer' }, 8000);
            const image = await imageData(response);
            if (cache) {
              try {
                await cache.put(key, new Response(image.bytes, { headers: {
                'content-type': image.type, 'x-rh-saved-at': String(now()), 'x-rh-source': url
                } }));
                const keys = await cache.keys();
                for (const old of keys.slice(0, Math.max(0, keys.length - 32))) await cache.delete(old);
              } catch (_) { /* Artwork remains usable if the browser cache is full. */ }
            }
            return { dataUrl: image.dataUrl, sourceUrl: url, cached: false };
          } catch (_) {}
        }
        if (previous) {
          try { const restored = await restore(); delete restored.bytes; return { ...restored, offline: true }; } catch (_) {}
        }
        throw new Error('Не удалось загрузить обложку пака. Нажми «Повторить».');
      }, 300000);
      pending.set(id, job);
      try { return await job; } finally { pending.delete(id); }
    }
    return { load };
  }
  globalThis.ReMangaPackCovers = { create, imageUrls };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaPackCovers;
})();
