/* One account-scoped reading queue for the reader, daily norm and chapter tasks. */
(() => {
  const STORE = 'rh-reading-queue-v1';
  function orderTitles(items, activeDir) {
    return [...items].sort((a, b) => Number(b.dir === activeDir) - Number(a.dir === activeDir)
      || Number(b.started > 0) - Number(a.started > 0) || b.started - a.started);
  }
  function create({ api, candidates, isLocked, isViewed, isLicensed, progress, recent }) {
    const writes = new ReMangaRuntime.SerialQueue();
    const cache = new ReMangaRuntime.RequestCache(180);
    async function account(state, known) {
      // A known account id (e.g. lightning.userId resolved by the caller) skips
      // a per-chapter /users/current round-trip without caching stale identity
      // across account switches — callers that skip it re-resolve via the API.
      const knownId = Number(known || 0);
      if (knownId > 0) return String(knownId);
      const user = await api('/api/v2/users/current/', state);
      const id = Number(user?.id || user?.content?.id || user?.user?.id);
      if (!id) throw new Error('Для продолжения чтения войди в аккаунт ReManga.');
      return String(id);
    }
    async function read(id) { return (await chrome.storage.local.get(STORE))[STORE]?.[id] || { activeDir: '', done: [], targets: {} }; }
    async function edit(id, job) {
      return writes.run(async () => {
        const all = (await chrome.storage.local.get(STORE))[STORE] || {};
        const current = all[id] || { activeDir: '', done: [], targets: {} };
        await job(current); all[id] = current;
        await chrome.storage.local.set({ [STORE]: all });
        return current;
      });
    }
    async function plan(state, options = {}) {
      const id = await account(state);
      const cursor = await read(id);
      const limit = Math.min(400, Math.max(1, Number(options.limit || state.settings.chapterCount || 40)));
      const maxCandidates = Number.isFinite(Number(options.maxCandidates))
        ? Math.max(1, Math.min(200, Math.floor(Number(options.maxCandidates)))) : Infinity;
      const excluded = new Set([...(cursor.done || []), ...(options.excludeChapterIds || [])].map(Number));
      const blocked = new Set(options.excludeDirs || []);
      const out = [];
      const inspected = new Set();
      async function details(candidate) {
        const dir = String(candidate.dir || '');
        if (!dir || blocked.has(dir) || inspected.has(dir)) return null;
        inspected.add(dir);
        let title;
        try { title = await cache.get(`${id}:title:${dir}`, () => api(`/api/v2/titles/${encodeURIComponent(dir)}/`, state)); }
        catch (error) { if ([404, 410].includes(Number(error.status))) return null; throw error; }
        if (isLicensed(title)) return null;
        if (candidate.fromHistory &&
          ((Number(state.settings.minChapters) > 0 && !(Number(title.count_chapters) >= Number(state.settings.minChapters))) ||
          (Number(state.settings.maxChapters) > 0 && !(Number(title.count_chapters) <= Number(state.settings.maxChapters))))) return null;
        const started = Math.max(Number(title.current_reading?.index || 0), Number(title.continue_reading?.index || 0), candidate.fromHistory ? 1 : 0);
        return { dir, title, started };
      }
      async function append(item) {
        if (!item) return;
        // Resolve server progress only for titles actually entering the queue,
        // not every result from several pages of catalogue candidates.
        item.progress = progress && Number(item.title.id) > 0
          ? await cache.get(`${id}:progress:${item.title.id}`, () => progress(item.title.id, id, state), 15000) : null;
        const branch = item.title.branches?.find(b => Number(b.id) === item.progress?.branchId) || item.title.branches?.[0];
        if (!branch?.id) return;
        // A saved page is a navigation position, NOT a receipt for earlier
        // chapters. With my-progress available, inspect viewed flags instead
        // of silently skipping all earlier chapters by an index heuristic.
        const start = item.progress ? 0 : Math.max(Number(item.title.continue_reading?.index || 0), Number(item.title.current_reading?.index || 0) + 1, 1);
        // Pages are traversed from the start: chapter indices can have gaps and
        // are not reliable page offsets. Server `next` determines exhaustion.
        for (let page = 1; page <= 100 && out.length < limit; page += 1) {
          const payload = await cache.get(`${id}:chapters:${branch.id}:${page}`, () => api(
            `/api/v2/titles/chapters/?branch_id=${branch.id}&ordering=index&count=100&page=${page}&user_data=1`, state), 15000);
          if (typeof options.onProgress === 'function') {
            await options.onProgress({ phase: 'chapters', dir: item.dir, page, total: limit, done: out.length });
          }
          const chapters = payload?.results;
          if (!Array.isArray(chapters)) throw new Error('Сервер не вернул список глав; очередь сохранена.');
          for (const ch of [...chapters].sort((a, b) => Number(a.index) - Number(b.index))) {
            if (out.length >= limit) break;
            if (!ch.id || excluded.has(Number(ch.id)) || !ch.is_published || isLocked(ch) || isViewed(ch) || Number(ch.index) < start) continue;
            excluded.add(Number(ch.id));
            out.push({ id: Number(ch.id), index: Number(ch.index), chapter: String(ch.chapter || ch.name || ch.index),
              dir: item.dir, titleId: Number(item.title.id), title: item.title.rus_name || item.title.main_name || item.dir, branchId: Number(branch.id),
              accountId: id, url: `${state.siteOrigin || 'https://remanga.org'}/manga/${item.dir}/${ch.id}?page=1` });
          }
          if (!payload.next) return;
          if (page === 100 && out.length < limit) throw new Error('Достигнут предел поиска в текущем тайтле; переход приостановлен.');
        }
      }
      const selection = JSON.stringify([state.settings.sourceMode, state.settings.titleDirs,
        state.settings.pageTitleDirs, state.settings.genres, state.settings.categories, state.settings.minChapters]);
      // Changing filters invalidates the pinned title, but not reading history.
      const restricted = ['direct', 'page'].includes(state.settings.sourceMode);
      let seeds = restricted ? await candidates(state.settings, state) : null;
      if (cursor.selection === selection && cursor.activeDir && !blocked.has(cursor.activeDir) && (!restricted || seeds.some(t => t.dir === cursor.activeDir))) {
        await append(await details({ dir: cursor.activeDir }));
      }
      if (out.length < limit) {
        seeds ||= await candidates(state.settings, state);
        // Do not expand explicit title/genre selections with unrelated history.
        if (recent && !restricted && !String(state.settings.genres || '').trim() && !String(state.settings.categories || '').trim()) {
          const history = await cache.get(`${id}:recent`, () => recent(id, state), 120000);
          const existing = new Set(seeds.map(t => t.dir));
          seeds = [...seeds, ...(history || []).filter(t => !existing.has(t.dir))];
        }
        // Daily norm scans in bounded catalog slices. Limiting title details
        // keeps the last few chapters from spending minutes resolving an
        // entire four-page window before the UI can report any progress.
        seeds = seeds.slice(0, maxCandidates);
        const resolved = [];
        for (let i = 0; i < seeds.length; i += 3) {
          const rows = await Promise.all(seeds.slice(i, i + 3).map(details));
          const available=rows.filter(Boolean);
          if(!options.quickStart)resolved.push(...available);
          if (typeof options.onProgress === 'function') {
            await options.onProgress({ phase: 'titles', done: Math.min(i + 3, seeds.length), total: seeds.length });
          }
          if(options.quickStart){
            // The norm needs a small next batch, not metadata for every title
            // in the catalog before its first read can start.
            for(const title of orderTitles(available,cursor.activeDir)){
              await append(title);if(out.length>=limit)break;
            }
            if(out.length>=limit)break;
          }
        }
        for (const title of orderTitles(resolved, cursor.activeDir)) {
          if (out.length >= limit) break;
          await append(title);
        }
      }
      await edit(id, row => {
        for (const target of out) row.targets[target.id] = { ...target, selection };
        const entries = Object.entries(row.targets);
        if (entries.length > 1500) row.targets = Object.fromEntries(entries.slice(-1500));
      });
      return { plan: out, candidates: inspected.size, rejected: [] };
    }
    async function accepted(chapterId, state, knownUserId) {
      const id = await account(state, knownUserId);
      await edit(id, row => {
        const target = row.targets[chapterId];
        if (target) { row.activeDir = target.dir; row.lastChapter = target; row.selection = target.selection; }
        row.done = [...new Set([...(row.done || []), Number(chapterId)])].slice(-5000);
        row.updatedAt = Date.now();
      });
    }
    return { plan, accepted };
  }
  globalThis.ReMangaReadingQueue = { create, orderTitles };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaReadingQueue;
})();
