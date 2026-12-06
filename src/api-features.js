/* Read-only API adapters. Unknown responses must never mean "empty inventory". */
(() => {
  function rows(payload) {
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.results)) return payload.results;
    throw new Error('Неизвестный формат списка ReManga.');
  }
  function ownedIds(payload) {
    if (payload?.next) throw new Error('Проверка наличия карт вернула неполный список.');
    return rows(payload).map(item => {
      const id = Number(typeof item === 'object' ? item?.card_id ?? item?.id : item);
      if (!Number.isSafeInteger(id) || id <= 0 || (typeof item === 'object' &&
        ['has_card', 'owned', 'has'].some(key => key in item))) {
        throw new Error('Неизвестный формат проверки наличия карты.');
      }
      return id;
    });
  }
  function aggregatedPacks(payload) {
    return rows(payload).map(item => {
      // A deck type ID is never an inventory instance ID.
      const deck = item?.deck;
      if (!deck || !Number.isSafeInteger(Number(deck.id)) || Number(deck.id) <= 0 ||
        item.count == null || !Number.isSafeInteger(Number(item.count)) || Number(item.count) < 0) {
        throw new Error('Неизвестный формат агрегированного инвентаря.');
      }
      return { id: Number(deck.id), name: String(deck.name || `Пак #${deck.id}`),
        description: String(deck.description || ''), cover: deck.cover || deck.image || '',
        level: String(deck.level?.name || ''), type: String(deck.type || ''), count: Number(item.count),
        instanceIds: [], instances: [], instancesLoaded: false };
    });
  }
  function progress(payload) {
    const chapter = payload?.chapter;
    if (!chapter || !Number.isSafeInteger(Number(chapter.id)) || Number(chapter.id) <= 0) return null;
    return { chapterId: Number(chapter.id), index: Math.max(0, Number(chapter.index) || 0),
      branchId: Number(chapter.branch?.id || chapter.branch_id || 0) };
  }
  function notificationId(item) {
    return String(item?.uuid || (item?.card_id && item?.created_at ? `${item.card_id}:${item.created_at}` : ''));
  }
  async function scanNotifications(get, cursor = {}, now = Date.now()) {
    const floor = Number(cursor.since || now - 20 * 60 * 1000);
    const seen = new Set(cursor.seen || []);
    const found = new Map();
    const startedAt = Number(cursor.scanStartedAt || now);
    let page = Math.max(1, Number(cursor.page || 1));
    let complete = false;
    for (let n = 0; n < 5; n += 1, page += 1) {
      const payload = await get(`/api/v2/users/notifications/?count=30&page=${page}`);
      const list = rows(payload);
      let allOlder = list.length > 0;
      for (const item of list) {
        const at = Date.parse(item?.created_at || '');
        if (!Number.isFinite(at) || at >= floor) allOlder = false;
        const id = notificationId(item);
        if (id && !seen.has(id) && Number.isFinite(at) && at >= floor &&
          item.type === 'you_got_something' && Number(item.card_id) > 0) found.set(id, item);
      }
      if (!payload?.next || allOlder || !list.length) { complete = true; break; }
    }
    const hits = [...found.values()].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
    return { hits, cursor: {
      // Advance only after the entire interval has been scanned. Persist pages
      // across wakeups when a large backlog exceeds this request budget.
      since: complete ? Math.max(floor, startedAt - 60000) : floor,
      page: complete ? 1 : page,
      scanStartedAt: complete ? 0 : startedAt,
      seen: [...new Set([...(cursor.seen || []), ...hits.map(notificationId)])].slice(-3000)
    } };
  }
  function create(api) {
    const unavailable = new Map();
    async function optional(accountId, kind, path, state, parse) {
      const key = `${accountId}:${kind}`;
      if ((unavailable.get(key) || 0) > Date.now()) return null;
      try { return parse(await api(path, state)); }
      catch (error) {
        // Do not amplify server throttling by falling back to more requests.
        if (/429|1015|rate.?limit/i.test(String(error?.message || error))) throw error;
        unavailable.set(key, Date.now() + 60000);
        if (unavailable.size > 100) unavailable.delete(unavailable.keys().next().value);
        return null;
      }
    }
    async function ownership(ids, accountId, state) {
      const unique = [...new Set(ids.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))];
      const owned = new Set();
      for (let i = 0; i < unique.length; i += 50) {
        const batch = unique.slice(i, i + 50);
        const result = await optional(accountId, 'ownership',
          `/api/v2/inventory/cards/has_cards/?${batch.map(id => `card_id=${id}`).join('&')}`, state, ownedIds);
        if (result === null || result.some(id => !batch.includes(id))) return null;
        result.forEach(id => owned.add(id));
      }
      return owned;
    }
    return { ownership,
      recentTitles: (accountId, state) => optional(accountId, 'history',
        `/api/v2/users/${Number(accountId)}/history/?count=30&page=1`, state,
        payload => rows(payload).map(item => {
          const title = item?.title;
          if (!title || typeof title.dir !== 'string') throw new Error('Неизвестный формат истории чтения.');
          return { dir: title.dir, fromHistory: true };
        })),
      progress: (titleId, accountId, state) => optional(accountId, 'progress',
        `/api/v2/titles/${Number(titleId)}/my-progress/`, state, progress),
      async packs(accountId, state) {
        const packs = new Map();
        for (let page = 1; page <= 20; page += 1) {
          const parsed = await optional(accountId, 'packs',
            `/api/v2/inventory/decks/aggregated/?is_opened=false&user_id=${Number(accountId)}&page=${page}`, state,
            payload => ({ packs: aggregatedPacks(payload), next: Boolean(payload?.next) }));
          if (!parsed) return null;
          for (const pack of parsed.packs) {
            if (packs.has(pack.id)) return null; // overlapping/unknown pagination: use original loader
            packs.set(pack.id, pack);
          }
          if (!parsed.next) return [...packs.values()];
          if (!parsed.packs.length) return null;
        }
        return null; // never publish a truncated successful inventory
      }
    };
  }
  globalThis.ReMangaFeatures = { create, rows, ownedIds, aggregatedPacks, progress, notificationId, scanNotifications };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaFeatures;
})();
