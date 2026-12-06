// Generated from src/ by npm run build. Version 1.5.72. Do not edit this bundle.
const __sailorReleaseModules = {
"runtime-core.js": function () {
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

},
"mutation-guard.js": function () {
(() => {
  const STORE = 'rh-mutation-journal-v1';
  const writes = new ReMangaRuntime.SerialQueue();
  const inflight = new Map();
  const identities = new ReMangaRuntime.RequestCache(8);
  async function identity(token, options) {
    return identities.get(await hash(token), async () => {
      const response = await ReMangaRuntime.boundedFetch('https://api.remanga.org/api/v2/users/current/',
        { headers: options.headers, credentials: 'include' });
      if (!response.ok) throw new Error('Не удалось проверить аккаунт перед действием');
      const user = await response.json();
      const id = user?.id || user?.content?.id || user?.user?.id;
      if (!id) throw new Error('Сервер не подтвердил аккаунт перед действием');
      return String(id);
    }, 30000);
  }
  const MURIM_API = '/api/v2/events/card-battle/';
  const COMMENTS_PATH = '/api/activity/comments/';
  const isCommentsPath = path => path === COMMENTS_PATH || path === '/api/v2/activity/comments/';
  // A comment POST can be accepted by ReManga while its response is lost.  Keep
  // that action fenced briefly while we reconcile it, but do not let an old
  // failed response for a reused short template block every future daily norm.
  // The norm itself waits at least one minute between comments, so 90 seconds
  // is enough for the comments feed to expose an accepted post before a fresh
  // attempt becomes eligible.
  const COMMENT_UNCERTAIN_GRACE_MS = 90 * 1000;
  const asRows = value => Array.isArray(value) ? value
    : Array.isArray(value?.results) ? value.results
      : Array.isArray(value?.content) ? value.content
        : Array.isArray(value?.data) ? value.data : [];
  const unwrap = value => value?.content && !Array.isArray(value.content) ? value.content : value?.data ?? value;
  async function getJson(path, options) {
    try {
      const response = await ReMangaRuntime.boundedFetch(`https://api.remanga.org${path.startsWith('/') ? path : `/${path}`}`,
        { headers: options.headers, credentials: 'include' });
      if (!response.ok) return null;
      return unwrap(await response.json());
    } catch (_) { return null; }
  }
  const commentText = value => String(value || '')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'").replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const commentFeed = body => Number(body?.chapter) > 0
    ? `/api/v2/activity/comments/?chapter_id=${Number(body.chapter)}&chapter_page=${Number(body.page ?? -1)}&count=50&ordering=-id&page=1`
    : '/api/v2/activity/comments/?page=1';
  async function captureCommentsBefore(options, body) {
    const payload = await getJson(commentFeed(body), options);
    const rows = asRows(payload);
    return rows.length ? { ids: rows.map(row => Number(row.id)).filter(Number.isFinite) } : null;
  }
  async function reconcileComment(record, options) {
    const payload = await getJson(commentFeed(record.body), options);
    const rows = asRows(payload);
    const wanted = commentText(record.body?.text);
    if (!wanted) return null;
    const known = new Set((record.before?.ids || []).map(Number));
    const now = Date.now();
    const candidate = rows.find(row => {
      const id = Number(row?.id || 0);
      if (!id || known.has(id) || Number(row?.user?.id || row?.user_id || 0) !== Number(record.accountId)) return false;
      if (commentText(row?.text) !== wanted) return false;
      // The comments API returns `date` as age in milliseconds. For old journal
      // entries without a snapshot, accept only a comment created near this POST.
      const createdAt = now - Math.max(0, Number(row.date || 0));
      return record.before?.ids
        ? true
        : createdAt >= Number(record.at || 0) - 60000 && createdAt <= Number(record.at || 0) + 10 * 60000;
    });
    return candidate ? responseFor({ content: candidate, id: candidate.id }) : null;
  }
  const murimPath = record => String(record.path || '').startsWith(MURIM_API);
  async function captureMurimBefore(record, options) {
    const path = record.path.slice(MURIM_API.length);
    const body = record.body || {};
    if (/^locations\/\d+\/raid\/$/.test(path)) {
      const [profile, runs] = await Promise.all([getJson(`${MURIM_API}profile/`, options), getJson(`${MURIM_API}runs/?count=1&page=1`, options)]);
      const latest = asRows(runs)[0];
      return { energy: Number(profile?.energy_current), runId: latest?.id ?? latest?.run_id ?? null };
    }
    if (path === 'pvp/match/') {
      const [profile, history] = await Promise.all([getJson(`${MURIM_API}profile/`, options), getJson(`${MURIM_API}pvp/history/?count=1&page=1`, options)]);
      const latest = asRows(history)[0];
      return { cooldown: Number(profile?.pvp_cooldown_seconds), runId: latest?.id ?? latest?.run_id ?? null };
    }
    if (/^squad\/slot\/$/.test(path)) return { position: Number(body.position), cardId: body.inventory_card_id };
    if (/^daily\/\d+\/claim\/$/.test(path)) return {};
    if (/^potions\/\d+\/use\/$/.test(path)) {
      const id = path.match(/^potions\/(\d+)\//)?.[1];
      const potions = await getJson(`${MURIM_API}potions/`, options);
      const potion = asRows(potions).find(item => String(item.id) === id);
      return { quantity: Number(potion?.quantity ?? potion?.count ?? potion?.amount) };
    }
    if (/^catacombs\/(levels\/\d+\/enter|mini-game\/\d+\/resolve)\/$/.test(path)) {
      const [state, runs] = await Promise.all([getJson(`${MURIM_API}catacombs/state/`, options), getJson(`${MURIM_API}catacombs/runs/?count=1&page=1`, options)]);
      const attempt = state?.pending_mini_game || state?.mini_game || state?.active_attempt || null;
      const latest = asRows(runs)[0];
      return { runId: latest?.id ?? latest?.run_id ?? null, attemptId: attempt?.attempt_id ?? null, attemptLevel: attempt?.level ?? null };
    }
    const scroll = path.match(/^catacombs\/scrolls\/(resurrect|enhance|cap-raise)\/$/);
    if (scroll) {
      const state = await getJson(`${MURIM_API}catacombs/state/`, options);
      const kind = scroll[1] === 'cap-raise' ? 'cap_raise' : scroll[1];
      const item = asRows(state?.scrolls).find(row => String(row.kind) === kind);
      const cardId = Number(body.inventory_card_id || 0);
      const card = cardId ? await getJson(`/api/v2/inventory/cards/${cardId}/`, options) : null;
      return { quantity: Number(item?.quantity), enhancement: Number(card?.enhancement), isBroken: Boolean(card?.is_broken) };
    }
    const enhance = record.path.match(/^\/api\/v2\/inventory\/cards\/(\d+)\/enhance\/$/);
    if (enhance) {
      const card = await getJson(`/api/v2/inventory/cards/${enhance[1]}/`, options);
      return { enhancement: Number(card?.enhancement), isBroken: Boolean(card?.is_broken), cardId: Number(enhance[1]) };
    }
    return null;
  }
  const responseFor = result => new Response(JSON.stringify({ reconciled: true, ...result }),
    { status: 200, headers: { 'content-type': 'application/json' } });
  async function reconcileBattlepassClaim(record, options) {
    if (record.method !== 'POST') return null;
    const body = record.body || {};
    if (record.path === '/api/battlepass/tasks/') {
      const id = Number(body.task);
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      const content = await getJson(record.path, options);
      const sections = ['daily', 'dailyRefresh', 'weekly', 'weeklyRefresh', 'monthly', 'monthlyRefresh', 'permanent', 'special'];
      const task = sections.flatMap(section => Array.isArray(content?.[section]) ? content[section] : [])
        .find(item => Number(item.id) === id);
      if (task?.claimed === true) return { response: responseFor({ content, task: id, status: 'claimed' }) };
      // Claims have a server-owned claimed flag and cannot spend resources or
      // grant the same task reward twice. Only an explicitly eligible task
      // permits another attempt; a missing/unknown task keeps its fence.
      return { retrySafe: task?.claimed === false && task.progress != null && task.goal != null
        && Number.isFinite(Number(task.progress)) && Number.isFinite(Number(task.goal))
        && Number(task.goal) > 0 && Number(task.progress) >= Number(task.goal) };
    }
    if (record.path === '/api/battlepass/current/') {
      const level = Number(body.level), version = body.level_version;
      if (!Number.isSafeInteger(level) || level <= 0 || !['free', 'paid'].includes(version)) return null;
      const content = await getJson(record.path, options), pass = content?.battlepass;
      const track = Array.isArray(pass?.levels) ? pass.levels.find(item => item.version === version) : null;
      const claimed = track?.level != null ? Number(track.level) : NaN;
      if (Number.isSafeInteger(claimed) && claimed >= level) {
        return { response: responseFor({ content, status: 'claimed' }) };
      }
      const owned = Array.isArray(pass?.versions) && pass.versions.some(item => item.version === version && item.isOwned === true);
      const reward = Array.isArray(content?.levels) && content.levels.find(item => Number(item.level) === level);
      const exp = pass?.exp != null ? Number(pass.exp) : NaN;
      const perLevel = Number(pass?.battlepass?.exp_per_level);
      return { retrySafe: Number.isSafeInteger(claimed) && claimed >= 0 && claimed < level && owned
        && Array.isArray(reward?.rewards?.[version]) && reward.rewards[version].length > 0
        && Number.isFinite(exp) && Number.isFinite(perLevel) && perLevel > 0 && exp >= level * perLevel };
    }
    return null;
  }
  async function reconcile(record, options) {
    // Only positive, action-specific server evidence permits recovery. A stale
    // counter or missing inventory entry is NOT proof that a mutation failed.
    if (record.path === '/api/activity/views/' && record.chapterId) {
      const ch = await getJson(`/api/v2/titles/chapters/${record.chapterId}/?user_data=1`, options);
      if (ch && (ch.viewed || ch.is_viewed || ch.is_read || ch.user_data?.viewed || ch.user_data?.is_viewed)) {
        return responseFor({ chapter: record.chapterId });
      }
      // The detail endpoint currently omits viewed, while the filtered branch
      // list with user_data returns it. Require the exact chapter's true flag.
      if (Number(ch?.branch_id) > 0 && ch.chapter != null) {
        const page = await getJson(`/api/v2/titles/chapters/?branch_id=${Number(ch.branch_id)}&chapter=${encodeURIComponent(String(ch.chapter))}&count=100&user_data=1`, options);
        const chapter = asRows(page).find(row => Number(row.id) === Number(record.chapterId));
        if (chapter?.viewed === true || chapter?.is_viewed === true || chapter?.user_data?.viewed === true) {
          return responseFor({ chapter: record.chapterId });
        }
      }
      return null;
    }
    if (isCommentsPath(record.path)) return reconcileComment(record, options);
    if (/^\/api\/v2\/titles\/\d+\/my-progress\/$/.test(record.path) && record.body?.chapter_id) {
      const saved = await getJson(record.path, options);
      if (Number(saved?.chapter_id ?? saved?.chapter?.id) === Number(record.body.chapter_id)
        && Number(saved?.progress) >= Number(record.body.progress)
        && (!saved?.device || saved.device === record.body.device)) {
        return responseFor({ status: 'progress-verified' });
      }
      return null;
    }
    if (record.path === '/api/v2/events/advent-calendar/' && record.body?.calendar_id) {
      const opened = await getJson('/api/v2/events/advent-calendar/opens/?count=50', options);
      if (asRows(opened).some(row => String(row.calendar?.id ?? row.calendar_id) === String(record.body.calendar_id))) {
        return responseFor({ calendar_id: record.body.calendar_id, status: 'claimed' });
      }
      return null;
    }
    if (!murimPath(record)) return null;
    const path = record.path.slice(MURIM_API.length);
    const body = record.body || {};
    const before = record.before || {};
    let match = path.match(/^daily\/(\d+)\/claim\/$/);
    if (match) {
      const task = asRows(await getJson(`${MURIM_API}daily/`, options)).find(item => String(item.id) === match[1]);
      if (task?.is_claimed) return responseFor({ task: task.id, status: 'claimed' });
    }
    if (path === 'squad/slot/' && (body.position || before.position) && (body.inventory_card_id || before.cardId)) {
      const squad = await getJson(`${MURIM_API}squad/`, options);
      const id = body.inventory_card_id ?? before.cardId;
      const actual = squad?.slot_ids?.[Number(body.position || before.position) - 1];
      if (String(actual ?? '') === String(id)) return responseFor({ squad, status: 'squad-updated' });
    }
    match = path.match(/^locations\/(\d+)\/raid\/$/);
    if (match) {
      const [profile, runs] = await Promise.all([getJson(`${MURIM_API}profile/`, options), getJson(`${MURIM_API}runs/?count=5&page=1`, options)]);
      const rows = asRows(runs);
      const latestId = rows[0]?.id ?? rows[0]?.run_id ?? null;
      const newRun = latestId != null && before.runId != null && String(latestId) !== String(before.runId);
      const energySpent = Number.isFinite(before.energy) && Number.isFinite(Number(profile?.energy_current)) && Number(profile.energy_current) < before.energy;
      const targetRun = rows.find(row => String(row.location_id ?? row.location?.id ?? row.target_id ?? '') === match[1]);
      const isRecent = targetRun && Date.parse(targetRun.created_at || targetRun.started_at || '') >= Number(record.at || 0) - 15000;
      if (newRun || energySpent || isRecent) {
        const run = targetRun || rows[0] || {};
        return responseFor({ run, status: run.status || run.result?.status || 'reconciled', event_points_earned: run.event_points_earned, drop_inventory_card_id: run.drop_inventory_card_id });
      }
    }
    if (path === 'pvp/match/') {
      const [profile, history] = await Promise.all([getJson(`${MURIM_API}profile/`, options), getJson(`${MURIM_API}pvp/history/?count=5&page=1`, options)]);
      const rows = asRows(history);
      const latestId = rows[0]?.id ?? rows[0]?.run_id ?? null;
      const newMatch = latestId != null && before.runId != null && String(latestId) !== String(before.runId);
      const cooldown = Number(profile?.pvp_cooldown_seconds);
      if (newMatch || (cooldown > 0 && (before.cooldown === undefined || cooldown > before.cooldown))) {
        return responseFor({ result: rows[0] || {}, status: 'queued' });
      }
    }
    match = path.match(/^potions\/(\d+)\/use\/$/);
    if (match) {
      const potion = asRows(await getJson(`${MURIM_API}potions/`, options)).find(item => String(item.id) === match[1]);
      const quantity = Number(potion?.quantity ?? potion?.count ?? potion?.amount);
      if ((Number.isFinite(before.quantity) && Number.isFinite(quantity) && quantity < before.quantity) ||
          (!Number.isFinite(before.quantity) && quantity === 0)) return responseFor({ status: 'used' });
    }
    match = path.match(/^catacombs\/levels\/(\d+)\/enter\/$/);
    if (match) {
      const [state, runs] = await Promise.all([getJson(`${MURIM_API}catacombs/state/`, options), getJson(`${MURIM_API}catacombs/runs/?count=5&page=1`, options)]);
      const attempt = state?.pending_mini_game || state?.mini_game || state?.active_attempt || null;
      const rows = asRows(runs);
      const latestId = rows[0]?.id ?? rows[0]?.run_id ?? null;
      const newRun = latestId != null && before.runId != null && String(latestId) !== String(before.runId);
      if ((attempt && Number(attempt.level) === Number(match[1])) || newRun) {
        return responseFor(attempt ? { kind: 'mini_game_required', mini_game: attempt } : { kind: 'battle', battle: { winner: 'unknown' } });
      }
    }
    match = path.match(/^catacombs\/mini-game\/(\d+)\/resolve\/$/);
    if (match) {
      const [state, runs] = await Promise.all([getJson(`${MURIM_API}catacombs/state/`, options), getJson(`${MURIM_API}catacombs/runs/?count=5&page=1`, options)]);
      const attempt = state?.pending_mini_game || state?.mini_game || state?.active_attempt || null;
      const rows = asRows(runs);
      const latestId = rows[0]?.id ?? rows[0]?.run_id ?? null;
      const resolved = (before.attemptId && String(before.attemptId) === match[1] && !attempt) ||
        rows.some(row => String(row.mini_game_id ?? row.attempt_id ?? row.mini ?? '') === match[1]) ||
        (latestId != null && before.runId != null && String(latestId) !== String(before.runId));
      if (resolved) return responseFor({ status: 'resolved', battle: rows[0]?.battle || null });
    }
    match = path.match(/^catacombs\/scrolls\/(resurrect|enhance|cap-raise)\/$/);
    if (match) {
      const kind = match[1] === 'cap-raise' ? 'cap_raise' : match[1];
      const state = await getJson(`${MURIM_API}catacombs/state/`, options);
      const item = asRows(state?.scrolls).find(row => String(row.kind) === kind);
      const quantity = Number(item?.quantity);
      const cardId = Number(body.inventory_card_id || 0);
      const card = cardId ? await getJson(`/api/v2/inventory/cards/${cardId}/`, options) : null;
      const cardChanged = card && ((Number.isFinite(before.enhancement) && Number(card.enhancement) !== before.enhancement) ||
        (typeof before.isBroken === 'boolean' && Boolean(card.is_broken) !== before.isBroken));
      if ((Number.isFinite(before.quantity) && Number.isFinite(quantity) && quantity < before.quantity) || cardChanged) return responseFor({ status: 'used', card });
    }
    match = record.path.match(/^\/api\/v2\/inventory\/cards\/(\d+)\/enhance\/$/);
    if (match) {
      const card = await getJson(`/api/v2/inventory/cards/${match[1]}/`, options);
      if (card && ((Number.isFinite(before.enhancement) && Number(card.enhancement) !== before.enhancement) ||
          (typeof before.isBroken === 'boolean' && Boolean(card.is_broken) !== before.isBroken))) return responseFor({ card, status: 'enhanced' });
    }
    return null;
  }
  async function hash(value) {
    const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
    return Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, '0')).join('');
  }
  async function update(key, entry) {
    return writes.run(async () => {
      const data = (await chrome.storage.local.get(STORE))[STORE] || {};
      if (entry) data[key] = entry; else delete data[key];
      // Unresolved operations must not expire into permission to repeat them.
      for (const [id, row] of Object.entries(data)) {
        if (row.status === 'confirmed' && !row.permanent && Date.now() - row.at > 60000) delete data[id];
      }
      await chrome.storage.local.set({ [STORE]: data });
    });
  }
  async function run(url, options, token, send) {
    const method = String(options.method || 'GET').toUpperCase();
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return send();
    const accountId = await identity(token, options);
    const path = new URL(url).pathname;
    const oneShot = /\/inventory\/decks\/\d+\/(open|choose)\//.test(path);
    const bodyHash = await hash(String(options.body || ''));
    const key = await hash(`${accountId}\n${method}\n${url}\n${oneShot ? '' : bodyHash}`);
    if (inflight.has(key)) {
      const active = inflight.get(key);
      if (active.bodyHash !== bodyHash) throw new Error('Для этого пака уже отправлен другой выбор.');
      return (await active.job).clone();
    }
    const job = (async () => {
      let previous = (await chrome.storage.local.get(STORE))[STORE]?.[key];
      if (previous?.bodyHash && previous.bodyHash !== bodyHash) throw new Error('Для этого пака уже отправлен другой выбор. Сначала требуется серверная сверка.');
      let bodyData; try { bodyData = JSON.parse(options.body || '{}'); } catch (_) {}
      if (previous?.status === 'confirmed' && previous.permanent) {
        return new Response(previous.body || null, { status: previous.httpStatus, headers: previous.headers });
      }
      if (previous && previous.status !== 'confirmed') {
        // Older journal entries did not store payloads. The matching request
        // key proves this retry has the same body, so use it only for checking
        // server state; the mutation itself is never replayed blindly.
        const recoveryRecord = previous.body ? previous : { ...previous, body: bodyData || {} };
        const battlepass = await reconcileBattlepassClaim(recoveryRecord, options);
        const recovered = battlepass?.response || await reconcile(recoveryRecord, options);
        if (recovered) {
          await update(key, { ...previous, status: 'confirmed', permanent: Boolean(previous.permanent), at: Date.now(),
            body: await recovered.clone().text(), httpStatus: 200, headers: Object.fromEntries(recovered.headers) });
          return recovered;
        }
        // Unlike packs and Murim actions, norm comments are repeatable and
        // their payload is intentionally reused. A journal row older than the
        // reconciliation window is evidence only of a lost/failed request,
        // not a reason to poison that text forever. The server feed was just
        // checked above; only then may this stale fence be released.
        const calendarRecord = previous.path === '/api/v2/events/advent-calendar/' && bodyData?.calendar_id;
        const calendarOpens = calendarRecord ? await getJson('/api/v2/events/advent-calendar/opens/?count=50', options) : null;
        const calendarUnopened = calendarRecord && calendarOpens != null
          && (Array.isArray(calendarOpens) || Array.isArray(calendarOpens.results))
          && !asRows(calendarOpens).some(row => String(row.calendar?.id ?? row.calendar_id) === String(bodyData.calendar_id));
        let progressRetrySafe = false;
        if (method === 'POST' && /^\/api\/v2\/titles\/\d+\/my-progress\/$/.test(path)
          && Number.isSafeInteger(Number(bodyData?.chapter_id)) && Number(bodyData.chapter_id) > 0
          && Number.isFinite(Number(bodyData.progress)) && Number(bodyData.progress) >= 0 && Number(bodyData.progress) <= 100
          && typeof bodyData.device === 'string' && bodyData.device.length > 0) {
          const saved = await getJson(path, options);
          const position = Number(saved?.progress);
          // Rewriting a reader position cannot grant a reward. A lost/502
          // checkpoint may be retried only after the server confirms the same
          // chapter/device and an earlier position. Views and reward mutations
          // keep their uncertainty fence; a different reader is never rewound.
          progressRetrySafe = saved?.progress != null && Number.isFinite(position) && position >= 0
            && position < Number(bodyData.progress)
            && Number(saved?.chapter_id ?? saved?.chapter?.id) === Number(bodyData.chapter_id)
            && saved.device === bodyData.device;
        }
        if (battlepass?.retrySafe) {
          await update(key, null);
          previous = null;
        } else if (progressRetrySafe) {
          await update(key, null);
          previous = null;
        } else if (calendarUnopened) {
          // Claiming a unique calendar_id is idempotent on the server: a
          // duplicate claim is rejected and cannot consume another reward.
          await update(key, null);
          previous = null;
        } else if (isCommentsPath(previous.path)
          && Date.now() - Number(previous.at || 0) >= COMMENT_UNCERTAIN_GRACE_MS) {
          await update(key, null);
          previous = null;
        } else {
          throw new Error('Результат предыдущего действия пока не подтверждён. Повтор заблокирован; проверь инвентарь или прогресс на сервере.');
        }
      }
      const record = { status: 'pending', at: Date.now(), path: new URL(url).pathname, method,
        accountId, bodyHash, chapterId: Number(bodyData?.chapter || 0) };
      if (record.path === '/api/battlepass/tasks/' || record.path === '/api/battlepass/current/'
        || record.path === '/api/v2/events/advent-calendar/' || record.path.startsWith('/api/v2/events/city/')
        || /^\/api\/v2\/titles\/\d+\/my-progress\/$/.test(record.path)) {
        record.body = bodyData && typeof bodyData === 'object' ? bodyData : {};
      }
      if (isCommentsPath(record.path)) {
        record.body = bodyData && typeof bodyData === 'object' ? bodyData : {};
        record.before = await captureCommentsBefore(options, record.body).catch(() => null);
      } else if (murimPath(record)) {
        record.body = bodyData && typeof bodyData === 'object' ? bodyData : {};
        record.before = await captureMurimBefore(record, options).catch(() => null);
      } else {
        const enhance = record.path.match(/^\/api\/v2\/inventory\/cards\/(\d+)\/enhance\/$/);
        if (enhance) {
          const card = await getJson(`/api/v2/inventory/cards/${enhance[1]}/`, options).catch(() => null);
          record.body = bodyData && typeof bodyData === 'object' ? bodyData : {};
          record.before = { enhancement: Number(card?.enhancement), isBroken: Boolean(card?.is_broken) };
        }
      }
      await update(key, record);
      try {
        const response = await send();
        if (!response.ok) {
          if ([400, 401, 403, 404, 405, 422, 429].includes(response.status)) await update(key, null);
          else await update(key, { ...record, status: 'uncertain', httpStatus: response.status });
          return response;
        }
        const body = await response.clone().text();
        await update(key, { ...record, status: 'confirmed', at: Date.now(),
          permanent: oneShot,
          body, httpStatus: response.status, headers: Object.fromEntries(response.headers) });
        return response;
      } catch (error) {
        await update(key, { ...record, status: 'uncertain', error: String(error.message || error).slice(0, 300) });
        throw error;
      }
    })();
    inflight.set(key, { job, bodyHash });
    try { return (await job).clone(); } finally { inflight.delete(key); }
  }
  async function confirmVerified({ accountId, method = 'POST', path, body = {} }) {
    const bodyHash = await hash(JSON.stringify(body));
    const data = (await chrome.storage.local.get(STORE))[STORE] || {};
    for (const [key, row] of Object.entries(data)) {
      if (row.status === 'confirmed' || String(row.accountId) !== String(accountId) || row.path !== path
        || row.method !== method || row.bodyHash !== bodyHash) continue;
      const response = responseFor({ status: 'server-verified' });
      await update(key, { ...row, status: 'confirmed', at: Date.now(), permanent: false,
        body: await response.text(), httpStatus: 200, headers: { 'content-type': 'application/json' } });
    }
  }
  globalThis.ReMangaMutationGuard = { run, confirmVerified };
})();

},
"api-client.js": function () {
(() => {
  if (globalThis.ReMangaApi) return;

  const API_ORIGIN = 'https://api.remanga.org';
  const PRIMARY_SITE_ORIGIN = 'https://remanga.org';
  const MIRROR_SITE_ORIGIN = 'https://xn--80aaig9ahr.xn--c1avg';
  const SITE_HOSTS = new Set([
    'remanga.org',
    'www.remanga.org',
    'xn--80aaig9ahr.xn--c1avg',
    `www.xn--80aaig9ahr.xn--c1avg`
  ]);
  const TOKEN_COOKIE_NAMES = ['auth:token', 'auth:server-token'];
  const pendingReads=new Map();let readRevision=0;

  function normalizeToken(value) {
    let token = String(value || '').trim();
    if (!token) return '';
    try { token = decodeURIComponent(token); } catch (_error) {}
    token = token.trim().replace(/^Bearer\s+/i, '');
    if ((token.startsWith('"') && token.endsWith('"')) || (token.startsWith("'") && token.endsWith("'"))) {
      token = token.slice(1, -1).trim();
    }
    return token;
  }

  function tokenFromCookieString(cookieString) {
    const cookies = new Map();
    String(cookieString || '').split(/;\s*/).forEach(part => {
      const separator = part.indexOf('=');
      if (separator <= 0) return;
      cookies.set(part.slice(0, separator), part.slice(separator + 1));
    });
    for (const name of TOKEN_COOKIE_NAMES) {
      const token = normalizeToken(cookies.get(name));
      if (token) return token;
    }
    return '';
  }

  function documentToken(doc = globalThis.document) {
    try { return tokenFromCookieString(doc?.cookie || ''); } catch (_error) { return ''; }
  }

  function cookieGet(details) {
    return new Promise(resolve => {
      if (!globalThis.chrome?.cookies?.get) {
        resolve(null);
        return;
      }
      chrome.cookies.get(details, cookie => {
        if (chrome.runtime?.lastError) {
          resolve(null);
          return;
        }
        resolve(cookie || null);
      });
    });
  }

  function normalizeSiteOrigin(value) {
    try {
      const url = new URL(String(value || PRIMARY_SITE_ORIGIN));
      if (SITE_HOSTS.has(url.hostname.toLowerCase())) return url.origin;
    } catch (_error) {}
    return PRIMARY_SITE_ORIGIN;
  }

  async function extensionToken(siteOrigin = PRIMARY_SITE_ORIGIN) {
    const origins = [...new Set([
      normalizeSiteOrigin(siteOrigin),
      PRIMARY_SITE_ORIGIN,
      MIRROR_SITE_ORIGIN
    ])];
    const tasks = [];
    for (const origin of origins) {
      for (const name of TOKEN_COOKIE_NAMES) {
        tasks.push(cookieGet({ url: `${origin}/`, name }).then(cookie => normalizeToken(cookie?.value)));
      }
    }
    const results = await Promise.all(tasks);
    for (const token of results) {
      if (token) return token;
    }
    return '';
  }

  function isApiUrl(input, siteOrigin = PRIMARY_SITE_ORIGIN) {
    try {
      const url = new URL(String(input || ''), normalizeSiteOrigin(siteOrigin));
      return url.protocol === 'https:' && (url.hostname.toLowerCase() === 'api.remanga.org'
        || (SITE_HOSTS.has(url.hostname.toLowerCase()) && url.pathname.startsWith('/api/')));
    } catch (_error) {
      return false;
    }
  }

  function resolveUrl(input, siteOrigin = PRIMARY_SITE_ORIGIN) {
    const origin = normalizeSiteOrigin(siteOrigin);
    const url = new URL(String(input || ''), origin);
    if (url.hostname.toLowerCase() === 'api.remanga.org') return url.toString();
    if (url.pathname.startsWith('/api/') && SITE_HOSTS.has(url.hostname.toLowerCase())) {
      return new URL(`${url.pathname}${url.search}${url.hash}`, API_ORIGIN).toString();
    }
    return url.toString();
  }

  async function currentToken(siteOrigin, force = false) {
    const fromPage = documentToken();
    if (fromPage) return fromPage;
    return extensionToken(siteOrigin);
  }

  function withToken(headersInit, token) {
    const headers = new Headers(headersInit || {});
    if (token && !headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  }

  async function fetchApi(input, init = {}, context = {}) {
    const siteOrigin = normalizeSiteOrigin(context.siteOrigin || globalThis.location?.origin);
    const apiRequest = isApiUrl(input, siteOrigin);
    const url = apiRequest ? resolveUrl(input, siteOrigin) : new URL(String(input || ''), siteOrigin).toString();
    const method = String(init.method || 'GET').toUpperCase();
    if(!['GET','HEAD','OPTIONS'].includes(method)){readRevision++;pendingReads.clear();}
    if (apiRequest && globalThis.document && globalThis.chrome?.runtime?.sendMessage && !['GET', 'HEAD', 'OPTIONS'].includes(method)) {
      const headers = new Headers(init.headers || {});
      headers.delete('Authorization');
      if (init.signal?.aborted) throw new Error('Действие отменено до отправки');
      const reply = await ReMangaRuntime.withDeadline(chrome.runtime.sendMessage({ action: 'rh_transport', url, method,
        headers: Object.fromEntries(headers), body: init.body }), 30000, 'Фоновый запрос не ответил; результат требует сверки');
      if (!reply?.ok) throw new Error(reply?.error || 'Фоновое действие не завершено');
      readRevision++;pendingReads.clear();
      return new Response([204, 205, 304].includes(reply.data.status) ? null : reply.data.body,
        { status: reply.data.status, headers: reply.data.headers });
    }
    let token = apiRequest ? await currentToken(siteOrigin) : '';
    const options = {
      ...init,
      credentials: init.credentials || 'include',
      headers: withToken(init.headers, token)
    };
    const send = () => globalThis.ReMangaRuntime
      ? ReMangaRuntime.boundedFetch(url, options, Number(context.timeoutMs || 20000))
      : fetch(url, options);
    const perform=()=>globalThis.ReMangaMutationGuard&&apiRequest?ReMangaMutationGuard.run(url,options,token,send):send();
    let response;
    if(apiRequest&&method==='GET'&&!init.signal){
      const key=JSON.stringify([readRevision,url,token,[...options.headers.entries()]]);
      if(!pendingReads.has(key)){
        const job=Promise.resolve().then(perform).finally(()=>{if(pendingReads.get(key)===job)pendingReads.delete(key);});pendingReads.set(key,job);
      }
      response=(await pendingReads.get(key)).clone();
    }else{try{response=await perform();}finally{if(!['GET','HEAD','OPTIONS'].includes(method)){readRevision++;pendingReads.clear();}}}

    // ReManga rotates auth cookies. Re-read the cookie and retry a safe request
    // once when the token changed between preparing and sending the request.
    if (apiRequest && response.status === 401 && String(init.method || 'GET').toUpperCase() === 'GET') {
      const refreshedToken = await currentToken(siteOrigin, true);
      if (refreshedToken && refreshedToken !== token) {
        token = refreshedToken;
        options.headers = withToken(init.headers, token);
        response = await send();
      }
    }
    return response;
  }

  globalThis.ReMangaApi = Object.freeze({
    API_ORIGIN,
    PRIMARY_SITE_ORIGIN,
    normalizeToken,
    tokenFromCookieString,
    documentToken,
    extensionToken,
    normalizeSiteOrigin,
    isApiUrl,
    resolveUrl,
    fetch: fetchApi
  });

  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaApi;
})();

},
"billing-ledger.js": function () {
(() => {
  if (globalThis.ReMangaBillingLedger) return;

  const ENDPOINT = '/api/v2/billing/lightning-payments/';
  const READING_TYPE = 27;
  const COMMENTS_TYPE = 26;
  const DEBIT_TYPES = new Set(['2', 'debit', 'out', 'outgoing', 'withdrawal', 'expense']);

  function amountDelta(row) {
    const amount = Number(row?.amount || 0);
    if (!Number.isFinite(amount) || amount === 0) return 0;
    if (amount < 0) return amount;
    return DEBIT_TYPES.has(String(row?.transaction_type || '').toLowerCase()) ? -amount : amount;
  }

  function normDay(iso, dayKey) {
    const value = String(iso || '');
    if (!value) return '';
    // Billing timestamps without an explicit zone are UTC too. Route every
    // timestamp through dayKey so the 00:00 MSK norm boundary is consistent.
    const hasTimezone = /[zZ]$|[+-]\d\d:?\d\d$/.test(value);
    const parsed = Date.parse(hasTimezone ? value : `${value}Z`);
    if (Number.isNaN(parsed)) return value.slice(0, 10);
    return dayKey(parsed);
  }

  function unwrap(payload) {
    const content = payload?.content ?? payload;
    const hasRows = Array.isArray(content) || Array.isArray(content?.results)
      || Array.isArray(content?.data) || Array.isArray(content?.items);
    const rows = Array.isArray(content) ? content
      : Array.isArray(content?.results) ? content.results
        : Array.isArray(content?.data) ? content.data
          : Array.isArray(content?.items) ? content.items : [];
    return { content, rows, malformed: !hasRows };
  }

  function rowId(row, page, index) {
    const explicit = row?.id ?? row?.uuid ?? row?.transaction_id;
    return explicit == null || explicit === '' ? `page:${page}:row:${index}` : `id:${explicit}`;
  }

  function addCategory(out, row, amount, category) {
    const type = String(row?.type ?? 'unknown');
    const events = `${category}Events`;
    const sum = `${category}Sum`;
    const byType = `${category}ByType`;
    out[events] += 1;
    out[sum] += amount;
    out[byType][type] = Number(out[byType][type] || 0) + amount;
  }

  async function readToday({ apiGet, day, dayKey, maxPages = 40, pageSize = 50, state }) {
    const out = {
      day,
      readingEvents: 0, readingSum: 0,
      commentEvents: 0, commentSum: 0,
      giftEvents: 0, giftSum: 0, giftByType: {},
      debitEvents: 0, debitSum: 0, debitByType: {},
      creditedTotal: 0, total: 0,
      credits: [],
      ok: false,
      truncated: false,
      source: {
        endpoint: ENDPOINT,
        boundary: '00:00 MSK',
        latestReadingDay: '',
        latestReadingAmount: 0,
        pages: 0,
        rows: 0,
        uniqueRows: 0,
        fetchedAt: new Date().toISOString()
      }
    };
    const seen = new Set();
    let stoppedAtOlder = false;
    let malformed = false;
    for (let page = 1; page <= maxPages; page += 1) {
      let payload;
      try {
        payload = await apiGet(`${ENDPOINT}?page=${page}&count=${pageSize}&ordering=-created_at`, state);
      } catch (error) {
        out.error = String(error?.message || error).slice(0, 240);
        break;
      }
      const { content, rows, malformed: invalidShape } = unwrap(payload);
      out.source.pages = page;
      if (invalidShape) {
        malformed = true;
        out.error = 'billing response has no rows array';
        break;
      }
      if (!rows.length) break;
      let pageHasOlder = false;
      rows.forEach((row, index) => {
        out.source.rows += 1;
        const id = rowId(row, page, index);
        if (seen.has(id)) return;
        seen.add(id);
        const transactionDay = normDay(row?.created_at ?? row?.date ?? row?.created, dayKey);
        const amount = amountDelta(row);
        if (amount > 0 && Number(row?.type) === READING_TYPE && !out.source.latestReadingDay) {
          out.source.latestReadingDay = transactionDay;
          out.source.latestReadingAmount = amount;
        }
        if (transactionDay > day) return;
        if (transactionDay < day) {
          pageHasOlder = true;
          return;
        }
        out.total += amount;
        // Per-row today log for the UI «Лог прихода молний» (rows arrive newest-first).
        if (amount > 0 && out.credits.length < 30) out.credits.push({ t: String(row?.created_at ?? row?.date ?? row?.created ?? ''), ty: Number(row?.type ?? 0), am: amount });
        if (amount > 0 && Number(row?.type) === READING_TYPE) {
          out.readingEvents += 1;
          out.readingSum += amount;
          out.creditedTotal += amount;
        } else if (amount > 0 && Number(row?.type) === COMMENTS_TYPE) {
          out.commentEvents += 1;
          out.commentSum += amount;
          out.creditedTotal += amount;
        } else if (amount < 0) {
          addCategory(out, row, amount, 'debit');
        } else if (amount > 0) {
          addCategory(out, row, amount, 'gift');
          out.creditedTotal += amount;
        }
      });
      if (pageHasOlder) {
        stoppedAtOlder = true;
        break;
      }
      if (rows.length < pageSize && !content?.next) break;
      if (page === maxPages) out.truncated = true;
    }
    out.source.uniqueRows = seen.size;
    out.source.complete = !out.truncated && !malformed && !out.error;
    out.source.stopReason = out.truncated ? 'page-limit' : malformed ? 'malformed-response'
      : out.error ? 'request-error' : stoppedAtOlder ? 'older-than-norm-day' : 'end-of-results';
    out.ok = out.source.complete;
    return out;
  }

  globalThis.ReMangaBillingLedger = Object.freeze({
    ENDPOINT,
    READING_TYPE,
    COMMENTS_TYPE,
    amountDelta,
    readToday
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaBillingLedger;
})();

},
"norma-rewards.js": function () {
(() => {
  const positive = value => Math.max(0, Number.isFinite(Number(value)) ? Number(value) : 0);
  const factor = value => positive(value) || 1;
  const boost = value => 1 + Number((positive(value) / 100).toFixed(2));

  function multiplier(profile = {}, club = null) {
    const level = factor(club?.level_info?.bonuses?.coins_chance_multiplier);
    const regression = boost(club?.regression?.bonuses?.coins_boost);
    const perkRows = Array.isArray(club?.perks) ? club.perks : [];
    const perks = perkRows.map(perk => perk.bonuses).filter(Boolean);
    // Match the site's guild bonuses calculation: every purchased perk is a
    // separate factor, including the rows for earlier levels of the same perk.
    const perkFactor = perks.reduce((total, bonus) => total * boost(bonus.coins_boost), 1);
    const guild = level * regression * perkFactor;
    const sub = profile.is_premium ? 2 : 1;
    return { guild, sub, total: guild * sub, level, regression, perks: perkFactor,
      guildName: profile.main_club?.name || '', guildLevel: Math.max(0, ...perkRows.filter(p => positive(p.bonuses?.coins_boost)).map(p => positive(p.level))),
      isPremium: Boolean(profile.is_premium), ok: !profile.main_club?.dir || Boolean(club) };
  }

  function forecast({ today, day, multiplier = {}, commentsTarget = 10, readingEnabled = true, readingDone = false, balance = null } = {}) {
    const verified = Boolean(today?.ok && today.day === day);
    const ledger = verified ? today : {};
    const readingComplete = verified && readingDone && positive(ledger.readingEvents) > 0;
    const mult = factor(multiplier.total);
    const rate = (type, sum, events, fallback) => {
      const latest = (Array.isArray(ledger.credits) ? ledger.credits : []).find(row => Number(row.ty) === type && positive(row.am));
      return latest ? positive(latest.am) : positive(events) ? positive(sum) / positive(events) : fallback;
    };
    // Rates from billing already include buffs. These defaults are estimates
    // until actual credits arrive; the reading plateau remains server-verified.
    const readingRate = rate(27, ledger.readingSum, ledger.readingEvents, Math.ceil(3 * mult));
    const commentRate = rate(26, ledger.commentSum, ledger.commentEvents, Math.ceil(6 * mult));
    const readingEarned = positive(ledger.readingSum), commentEarned = positive(ledger.commentSum);
    const loginEarned = positive(ledger.giftByType?.['28']);
    const reading = readingEarned + (readingEnabled && !readingComplete ? Math.max(0, 20 - positive(ledger.readingEvents)) * readingRate : 0);
    const comments = commentEarned + Math.max(0, Math.min(10, positive(commentsTarget)) - positive(ledger.commentEvents)) * commentRate;
    const login = loginEarned || Math.floor(20 * mult);
    const total = Math.round(reading + comments + login);
    const earned = Math.round(readingEarned + commentEarned + loginEarned);
    const remaining = Math.max(0, total - earned);
    const complete = verified && (!readingEnabled || readingComplete) && positive(ledger.commentEvents) >= Math.min(10, positive(commentsTarget)) && loginEarned > 0;
    return { total, earned, remaining, reading: Math.round(reading), comments: Math.round(comments), login,
      balanceAfter: balance != null && Number.isFinite(Number(balance)) && verified ? Number(balance) + remaining : null,
      verified, complete, approximate: !complete, readingRate, commentRate };
  }

  globalThis.ReMangaNormaRewards = Object.freeze({ multiplier, forecast });
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.ReMangaNormaRewards;
})();

},
"api-features.js": function () {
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

},
"deck-sniper-policy.js": function () {
/* Pure policy for scheduled deck purchases. ReManga publishes naive timestamps in Moscow time. */
(() => {
  const STATES = new Set(['armed', 'waiting', 'buying', 'completed', 'failed', 'uncertain', 'disabled']);

  function serverTime(value) {
    const raw = String(value || '').trim();
    if (!raw) return 0;
    const explicitZone = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(raw);
    const parsed = Date.parse(explicitZone ? raw : `${raw}+03:00`);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  function integer(value, min, max, fallback) {
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= min && n <= max ? n : fallback;
  }

  function normalizeTarget(raw = {}) {
    const shopItemId = integer(raw.shopItemId, 1, Number.MAX_SAFE_INTEGER, 0);
    const deckId = integer(raw.deckId, 1, Number.MAX_SAFE_INTEGER, 0);
    const quantity = integer(raw.quantity, 1, 50, 1);
    const maxUnitCost = integer(raw.maxUnitCost, 0, 1000000000, 0);
    const startAt = serverTime(raw.availStart || raw.startAt) || Number(raw.startAt) || 0;
    return {
      shopItemId, deckId, name: String(raw.name || `Колода #${deckId}`).slice(0, 160),
      quantity, maxUnitCost, startAt,
      status: STATES.has(raw.status) ? raw.status : 'armed',
      retryAt: Math.max(0, Number(raw.retryAt) || 0),
      armedAt: Math.max(0, Number(raw.armedAt) || 0),
      attemptedAt: Math.max(0, Number(raw.attemptedAt) || 0),
      completedAt: Math.max(0, Number(raw.completedAt) || 0),
      purchased: Math.max(0, Number(raw.purchased) || 0),
      cover: String(raw.cover || ''),
      lastError: String(raw.lastError || '').slice(0, 500)
    };
  }

  function normalizeProfile(raw = {}) {
    const targets = {};
    for (const value of Object.values(raw.targets || {})) {
      const target = normalizeTarget(value);
      if (target.shopItemId && target.deckId) targets[String(target.shopItemId)] = target;
    }
    return {
      enabled: raw.enabled === true,
      targets,
      catalog: Array.isArray(raw.catalog) ? raw.catalog.slice(0, 100) : [],
      knownShopItemIds: Array.isArray(raw.knownShopItemIds)
        ? [...new Set(raw.knownShopItemIds.map(Number).filter(id => Number.isSafeInteger(id) && id > 0))].slice(-500) : [],
      lastCatalogAt: Math.max(0, Number(raw.lastCatalogAt) || 0),
      lastCheckAt: Math.max(0, Number(raw.lastCheckAt) || 0),
      nextWakeAt: Math.max(0, Number(raw.nextWakeAt) || 0),
      catalogStatus: String(raw.catalogStatus || ''),
      status: String(raw.status || ''),
      logs: Array.isArray(raw.logs) ? raw.logs.slice(0, 40) : []
    };
  }

  function dueAt(target) {
    const row = normalizeTarget(target);
    return Math.max(row.startAt, row.retryAt || 0);
  }

  function nextWake(profiles, now = Date.now()) {
    let earliest = Infinity;
    for (const profile of Object.values(profiles || {})) {
      const p = normalizeProfile(profile);
      if (!p.enabled) continue;
      for (const target of Object.values(p.targets)) {
        if (!['armed', 'waiting'].includes(target.status)) continue;
        earliest = Math.min(earliest, Math.max(now + 1000, dueAt(target)));
      }
    }
    return Number.isFinite(earliest) ? earliest : 0;
  }

  function check(item, target, now = Date.now(), premium = false) {
    const t = normalizeTarget(target);
    if (!item || Number(item.id) !== t.deckId || Number(item.shopItemId) !== t.shopItemId) {
      return { ok: false, final: true, reason: 'Товар магазина изменился — автопокупка отменена.' };
    }
    const issue=saleIssue(item,now);
    if(issue)return {ok:false,final:true,reason:issue};
    if (item.amount != null && Number(item.amount) < t.quantity) return { ok: false, final: true, reason: `Осталось только ${item.amount}, требуется ${t.quantity}.` };
    if (item.membersOnly && !premium) return { ok: false, final: true, reason: 'Для покупки нужна подписка.' };
    if (Number(item.eventPoints) > 0 || Number(item.tickets) > 0 || Number(item.rub) > 0 || Number(item.paidLightnings) > 0) {
      return { ok: false, final: true, reason: 'Автопокупка поддерживает только обычные молнии.' };
    }
    if (!Number.isSafeInteger(Number(item.cost)) || Number(item.cost) < 0 || Number(item.cost) > t.maxUnitCost) {
      return { ok: false, final: true, reason: `Цена изменилась: ${Number(item.cost) || 0} > лимита ${t.maxUnitCost}.` };
    }
    if (now < Math.max(t.startAt,Number(item.startAt)||0)) return { ok: false, final: false, retryAt: Math.max(t.startAt,Number(item.startAt)||0), reason: 'Продажа ещё не началась.' };
    if (item.notStarted) return { ok: false, final: false, retryAt: now + 15000, reason: 'Сервер ещё не открыл продажу.' };
    return { ok: true, quantity: t.quantity, unitCost: Number(item.cost), total: Number(item.cost) * t.quantity };
  }

  function saleIssue(item,now=Date.now()) {
    if(!item||item.canBeSold!==true||item.cancelled||item.expired||(Number(item.endAt)>0&&now>=Number(item.endAt)))return 'Продажа завершена или отключена.';
    if(item.soldOut||(item.amount!=null&&(!Number.isFinite(Number(item.amount))||Number(item.amount)<=0)))return 'Колода распродана.';
    if(item.cost==null||!Number.isSafeInteger(Number(item.cost))||Number(item.cost)<0)return 'Цена колоды не подтверждена.';
    if([item.eventPoints,item.tickets,item.rub,item.paidLightnings].some(value=>Number(value)>0))return 'Поддерживаются только обычные молнии.';
    return '';
  }
  function upcoming(item,now=Date.now()) {return !saleIssue(item,now)&&Number(item.startAt)>0&&(Number(item.startAt)>now||item.notStarted===true);}
  function limited(item) {
    return (item?.amount != null && Number.isFinite(Number(item.amount)))
      || Number(item?.endAt) > 0 || Number(item?.amountPerUser) > 0 || Number(item?.purchaseLimit) > 0;
  }
  function catalogItem(item, now=Date.now()) {
    return !saleIssue(item, now) && (upcoming(item, now) || limited(item));
  }
  function view(profile,now=Date.now()) {
    const targets=Object.values(profile.targets||{}),active=t=>['armed','waiting','buying'].includes(t?.status);
    const catalog=(profile.catalog||[]).filter(item=>profile.targets?.[String(item.shopItemId)]?.status!=='completed'&&!saleIssue(item,now)&&(catalogItem(item,now)||active(profile.targets?.[String(item.shopItemId)])));
    const ids=new Set(catalog.map(item=>Number(item.shopItemId)));
    const purchased=targets.filter(t=>t.status==='completed').map(t=>({...catalog.find(item=>Number(item.shopItemId)===t.shopItemId),id:t.deckId,shopItemId:t.shopItemId,name:t.name,cover:t.cover||'',cost:t.maxUnitCost,startAt:t.startAt,historyOnly:true}));
    return {catalog:catalog.sort((a,b)=>a.startAt-b.startAt),purchased:purchased.sort((a,b)=>(profile.targets[b.shopItemId]?.completedAt||0)-(profile.targets[a.shopItemId]?.completedAt||0)),attention:targets.filter(t=>t.status==='uncertain'||(active(t)&&!ids.has(Number(t.shopItemId))))};
  }

  globalThis.ReMangaDeckSniperPolicy = { serverTime, normalizeTarget, normalizeProfile, dueAt, nextWake, check, saleIssue, upcoming, limited, catalogItem, view };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaDeckSniperPolicy;
})();

},
"reading-queue.js": function () {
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

},
"norma-native.js": function () {
/* Native reader/comment flow; API percentage scale verified live 2026-11-03. */
(() => {
  const unwrap = value => value?.content ?? value;
  const escapeText = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  function commentBody(text, chapterId) {
    const value = String(text || '').trim();
    if (!Number.isSafeInteger(Number(chapterId)) || Number(chapterId) <= 0) throw Error('Не определена глава комментария.');
    if (value.replace(/\s/g, '').length < 4 || value.length > 600) throw Error('Комментарий должен содержать от 4 до 600 символов.');
    return { text: `<p dir="ltr"><span style="white-space: pre-wrap;">${escapeText(value)}</span></p>`, chapter: Number(chapterId), page: -1 };
  }
  function create({ get, post, sleep, assertAccount, now=Date.now }) {
    async function read({ chapterId, titleId, device, accountId, checkpointIntervalMs=1600, completionDelayMs=3200 }, state) {
      if (![chapterId, titleId, accountId].every(id => Number.isSafeInteger(Number(id)) && Number(id) > 0)) throw Error('Не подтверждены глава, произведение или аккаунт.');
      await assertAccount(accountId, state);
      const path = `/api/v2/titles/${Number(titleId)}/my-progress/`;
      async function checkpoint(progress) {
        await post(path, { chapter_id: Number(chapterId), progress, device }, state);
        // Intermediate GETs do not advance reading. Verify the initial owner,
        // the last position before the view and the completed chapter instead
        // of downloading the same position after every movement checkpoint.
        if (progress !== 2 && progress < 93) return;
        const saved = unwrap(await get(path, state));
        if (Number(saved?.chapter_id ?? saved?.chapter?.id) !== Number(chapterId)
          || !Number.isFinite(Number(saved?.progress)) || Number(saved?.progress) < progress
          || (saved?.device && saved.device !== device)) {
          throw Error('Позиция чтения не подтверждена или изменена другим читателем.');
        }
      }
      // In the captured native session the last saved checkpoint was 93.34:
      // the view fired on crossing 95%, before the debounced 100% write.
      // Keep that final checkpoint below 95% too; saving completion first is
      // not equivalent to the reader's actual request order.
      let nextCheckpointAt=now();
      for (const progress of [2, 25, 50, 75, 93]) {
        // Count request latency inside the native checkpoint interval instead
        // of adding a full pause after each POST + verification GET.
        if (progress !== 2 && !await sleep(Math.max(1,nextCheckpointAt-now()))) throw Error('Чтение остановлено пользователем.');
        nextCheckpointAt=now()+([0,800,1600,3200].includes(checkpointIntervalMs)?checkpointIntervalMs:1600);
        await checkpoint(progress);
      }
      const receipt = await post('/api/activity/views/', { chapter: Number(chapterId) }, state);
      if (!await sleep(Math.max(1,[0,800,1600,3200].includes(completionDelayMs)?completionDelayMs:3200))) throw Error('Чтение остановлено пользователем.');
      await checkpoint(100);
      return receipt;
    }
    async function comment(text, { chapterId, accountId }, state) {
      const body = commentBody(text, chapterId);
      await assertAccount(accountId, state);
      return post('/api/v2/activity/comments/', body, state);
    }
    return { read, comment };
  }
  globalThis.ReMangaNormaNative = { create, commentBody };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaNormaNative;
})();

},
"task-receipts.js": function () {
/* Durable cross-tab task ownership and a grace period for delayed server credit. */
(() => {
  const STORE = 'rh-task-receipts-v1';
  function create(storage, now = Date.now) {
    const queue = new ReMangaRuntime.SerialQueue();
    return (action, accountId, taskId, token) => queue.run(async () => {
      if (!accountId || !taskId) throw new Error('Не определён аккаунт или задание');
      const data = (await storage.get(STORE))[STORE] || {};
      const key = `${accountId}:${taskId}`;
      const row = data[key];
      const time = now();
      if (action === 'begin') {
        if (row?.until > time) {
          const error = new Error(row.status === 'running'
            ? 'Задание уже выполняется в другой вкладке.'
            : 'Жду серверный зачёт предыдущего запуска. Недостающее выполнение будет доступно после сверки.');
          error.code = row.status === 'running' ? 'TASK_LEASE_ACTIVE' : 'TASK_CREDIT_PENDING';
          error.retryAt = row.until;
          throw error;
        }
        data[key] = { token, status: 'running', at: time, until: time + 300000 };
      } else if (row?.token === token) {
        if (action === 'heartbeat' && row.status === 'running') row.until = time + 300000;
        else if (action === 'finish') Object.assign(row, { status: 'awaiting', at: time, until: time + 120000 });
        else if (action === 'confirmed') delete data[key];
      }
      for (const [id, item] of Object.entries(data)) if (time - item.at > 7 * 86400000) delete data[id];
      await storage.set({ [STORE]: data });
      return data[key] || null;
    });
  }
  globalThis.ReMangaTaskReceipts = { create };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaTaskReceipts;
})();

},
"ticket-purchases.js": function () {
/* A charged chapter is never replaced by another purchase while BP credit is unknown. */
(() => {
  const STORE = 'rh-ticket-purchases-v1';
  const unwrap = value => value?.content ?? value;
  const rows = payload => Object.values(unwrap(payload) || {}).flatMap(value => Array.isArray(value) ? value : []);
  const credited = (task, progress) => task && (task.claimed === true || Number(task.progress) > Number(progress));
  function definitelyNotCharged(error) {
    // A status code alone (including 404) is not evidence of a rejected charge.
    return /уже бесплатн|стала бесплатной|already free|нельзя купить отдельно|выбранная глава уже открыта/i.test(String(error?.message || error));
  }
  function create({ storage, get, post, sleep, now = Date.now }) {
    const queue = new ReMangaRuntime.SerialQueue();
    return input => queue.run(async () => {
      const user = unwrap(await get('/api/v2/users/current/'));
      const account = Number(user?.id);
      if (!account || account !== Number(input.accountId)) throw Error('Аккаунт изменился — покупка отменена.');
      const current = unwrap(await get('/api/battlepass/current/'));
      const season = current?.battlepass?.battlepass;
      if (!season?.date_start || !season?.date_end) throw Error('Не подтверждён сезон Battlepass — покупка отменена.');
      const scope = `${account}:${season.date_start}:${season.date_end}`;
      const journal = (await storage.get(STORE))[STORE] || {};
      let tasks = rows(await get('/api/battlepass/tasks/'));
      let task = tasks.find(t => Number(t.id) === Number(input.taskId));
      if (!task || ![12, 14].includes(Number(task.event))) throw Error('Сайт не подтвердил задание на покупку главы.');
      const save = () => storage.set({ [STORE]: journal });
      for (const [key, receipt] of Object.entries(journal)) {
        if (receipt.scope !== scope) continue;
        // A local date change is not server confirmation. Task ids can be
        // reused on subsequent days; an uncertain charge must not expire.
        const observed = tasks.find(t => Number(t.id) === receipt.taskId);
        if (credited(observed, receipt.progress)) { delete journal[key]; continue; }
        await save();
        throw Error(`Покупка главы #${receipt.chapterId} уже отправлена, но зачёт «${receipt.name}» не подтверждён. Новые тикеты не тратятся; повторный запуск только проверит прогресс.`);
      }
      await save();
      if (credited(task, input.progress) || Number(task.progress) >= Number(task.goal)) {
        return { purchased: true, reconciled: true, task };
      }
      if (input.checkOnly) return { purchased: false, task };
      if (Number(user.ticket_balance || 0) < 1) throw Error('На аккаунте нет тикетов.');
      const chapterId = Number(input.chapterId);
      if (!Number.isSafeInteger(chapterId) || chapterId <= 0) throw Error('Не определена глава.');
      const owner = unwrap(await get('/api/v2/users/current/'));
      if (Number(owner?.id) !== account) throw Error('Аккаунт изменился — покупка отменена.');
      const key = `${scope}:${task.id}`;
      journal[key] = { scope, accountId: account, taskId: Number(task.id), name: task.name,
        progress: Number(task.progress || 0), chapterId, at: now() };
      // If persisting fails, do not send a charge. A worker restart retains this fence.
      await save();
      let response;
      try {
        const body = { chapter: chapterId, currency: 'tickets' };
        if (/^\d+$/.test(String(input.clientId || ''))) body.client_id = String(input.clientId);
        response = await post('/api/billing/buy-chapter/', body);
      } catch (error) {
        if (definitelyNotCharged(error)) { delete journal[key]; await save(); throw error; }
        throw Error(`Покупка за тикет не подтверждена; повторные покупки остановлены. ${error?.message || error}`);
      }
      for (let attempt = 0; attempt < 10; attempt++) {
        if (attempt) await sleep(1500);
        if (Number(unwrap(await get('/api/v2/users/current/'))?.id) !== account) {
          throw Error('Аккаунт изменился; результат покупки сохранён для проверки владельцем.');
        }
        tasks = rows(await get('/api/battlepass/tasks/'));
        task = tasks.find(t => Number(t.id) === Number(input.taskId));
        if (credited(task, journal[key].progress)) {
          delete journal[key]; await save();
          return { purchased: true, chapterId, response, task };
        }
      }
      throw Error('Глава открыта за тикет, но сайт пока не засчитал задание. Покупка сохранена; повторные списания заблокированы до подтверждения прогресса.');
    });
  }
  globalThis.ReMangaTicketPurchases = { create, definitelyNotCharged };
  if (typeof module !== 'undefined') module.exports = globalThis.ReMangaTicketPurchases;
})();

},
"pack-covers.js": function () {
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

},
"murim-skills.js": function () {
/* Shared Murim skill analysis and squad planner.
 *
 * The priority curve is based on the live card-battle API descriptions and
 * replay logs. Card power remains the safety anchor: skill value may improve a
 * close choice, but the planner will not trade away more than 5% raw power.
 */
(() => {
  'use strict';

  const SKILL_TABLE = Object.freeze([
    { rank: 1, code: 'heavenly_tiger_grip', name: 'Хватка Небесного Тигра', role: 'Контроль', scores: [82, 86, 90, 95, 100], placement: 'early', note: 'Оглушение на ход и срез защиты: лишает врага действия и усиливает фокус.' },
    { rank: 2, code: 'ancestral_guardian_spirit', name: 'Дух Предка-Защитника', role: 'Выживание', scores: [74, 81, 87, 93, 98], placement: 'front', note: 'Один раз переживает смертельный урон; особенно ценен на передней линии.' },
    { rank: 3, code: 'restoration_breath', name: 'Дыхание Восстановления', role: 'Лечение', scores: [64, 75, 84, 92, 98], placement: 'rear', note: 'Возвращает бойцу с минимальным здоровьем до 20–90% максимального HP.' },
    { rank: 4, code: 'life_qi_theft', name: 'Похищение Жизненной Ци', role: 'Урон/лечение', scores: [64, 72, 80, 89, 98], placement: 'front', note: 'Сильный одиночный удар с самоисцелением; хорош для живучего фронта.' },
    { rank: 5, code: 'jade_spirit_barrier', name: 'Барьер Нефритового Духа', role: 'Щит', scores: [60, 68, 77, 87, 95], placement: 'rear', note: 'Щит союзнику с минимальным HP; высокая звезда заметно продлевает бой.' },
    { rank: 6, code: 'crimson_beast_fury', name: 'Ярость Багрового Зверя', role: 'Усиление', scores: [62, 69, 77, 87, 96], placement: 'early', note: 'Усиливает самого атакующего союзника; лучше запускать как можно раньше.' },
    { rank: 7, code: 'rotting_lotus_mist', name: 'Туман Гниющего Лотоса', role: 'Урон со временем', scores: [62, 70, 79, 88, 96], placement: 'early', note: 'Яд игнорирует обычный размен атакой и продолжает наносить урон по ходам.' },
    { rank: 8, code: 'meridian_strike', name: 'Удар Ломающего Меридиана', role: 'Одиночный урон', scores: [66, 73, 80, 88, 96], placement: 'early', note: 'Надёжный фокус-урон; на высоких звёздах быстро убирает переднюю карту.' },
    { rank: 9, code: 'weakening_seal', name: 'Печать Ослабления', role: 'Ослабление', scores: [60, 67, 75, 84, 94], placement: 'early', note: 'Снижает атаку текущей цели; полезнее до того, как она успела походить.' },
    { rank: 10, code: 'thousand_needles', name: 'Тысяча Летящих Игл', role: 'Массовый урон', scores: [54, 67, 76, 85, 94], placement: 'early', note: 'Бьёт всех живых врагов, но ★1–2 часто частично или полностью гасятся защитой.' },
    { rank: 11, code: 'crimson_hawk_eye', name: 'Глаз Багрового Ястреба', role: 'Критический шанс', scores: [55, 62, 69, 78, 88], placement: 'early', note: 'Самоусиление критов: полезно, но менее стабильно, чем гарантированный урон или контроль.' },
    { rank: 12, code: 'steel_qi_robe', name: 'Облачение Стальной Ци', role: 'Защита', scores: [54, 61, 70, 80, 92], placement: 'rear', note: 'Поднимает защиту самому уязвимому союзнику; ценность растёт в долгих боях.' }
  ]);

  const BY_CODE = new Map(SKILL_TABLE.map(item => [item.code, item]));
  const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const clamp = (value, min, max) => Math.min(max, Math.max(min, number(value, min)));

  function cardPower(card) {
    return number(card?.power ?? card?.final_power);
  }

  function skillCode(card) {
    return String(card?.skill?.code ?? card?.skill_code ?? card?.skill?.effect_type ?? card?.skill?.kind ?? card?.skill?.type ?? '').toLowerCase();
  }

  function skillStar(card) {
    return Math.round(clamp(card?.skill_star ?? card?.skill_stars ?? card?.skill?.star ?? card?.skill?.stars ?? 1, 1, 5));
  }

  function skillDefinition(cardOrCode) {
    const code = typeof cardOrCode === 'string' ? cardOrCode : skillCode(cardOrCode);
    return BY_CODE.get(String(code || '').toLowerCase()) || null;
  }

  function skillPriority(card) {
    const definition = skillDefinition(card);
    return definition ? definition.scores[skillStar(card) - 1] : 50;
  }

  function skillTier(score) {
    const value = number(score);
    if (value >= 90) return 'S';
    if (value >= 80) return 'A';
    if (value >= 70) return 'B';
    if (value >= 60) return 'C';
    return 'D';
  }

  function cardTankScore(card) {
    const health = number(card?.health_effective ?? card?.hp_effective ?? card?.effective_hp ?? card?.health ?? card?.hp);
    const defense = number(card?.defense_effective ?? card?.def_effective ?? card?.effective_def ?? card?.defense ?? card?.def);
    return health > 0 || defense > 0 ? health + defense * 5 : cardPower(card);
  }

  function validCards(cards) {
    return (cards || [])
      .filter(card => card?.is_awakened && !card?.is_broken && card?.skill)
      .sort((a, b) => cardPower(b) - cardPower(a) || number(a?.id) - number(b?.id));
  }

  function adjustedPower(card) {
    // Skills may add 10–20% to a close candidate. They cannot compensate for a
    // badly underpowered card because the complete squad also has a 95% floor.
    return cardPower(card) * (1 + skillPriority(card) / 500);
  }

  function teamScore(cards, rawBestPower) {
    let score = cards.reduce((sum, card) => sum + adjustedPower(card), 0);
    const definitions = cards.map(skillDefinition).filter(Boolean);
    const codes = cards.map(skillCode).filter(Boolean);
    const roles = new Set(definitions.map(item => item.role));
    const sustain = roles.has('Лечение') || roles.has('Щит') || roles.has('Урон/лечение') || roles.has('Выживание');
    const control = roles.has('Контроль') || roles.has('Ослабление') || roles.has('Защита');
    const boost = roles.has('Усиление');
    if (sustain) score += rawBestPower * 0.012;
    if (control) score += rawBestPower * 0.008;
    if (boost) score += rawBestPower * 0.006;
    const duplicates = codes.length - new Set(codes).size;
    score -= duplicates * rawBestPower * 0.007;
    return score;
  }

  function selectSquad(cards, options = {}) {
    const valid = validCards(cards);
    if (valid.length <= 5) return valid;
    const rawBest = valid.slice(0, 5);
    const rawBestPower = rawBest.reduce((sum, card) => sum + cardPower(card), 0);
    const minRatio = clamp(options.minPowerRatio ?? 0.95, 0.8, 1);
    const pool = [...valid]
      .sort((a, b) => adjustedPower(b) - adjustedPower(a) || cardPower(b) - cardPower(a))
      .slice(0, Math.min(18, valid.length));
    for (const card of rawBest) if (!pool.some(item => String(item.id) === String(card.id))) pool.push(card);

    let best = rawBest;
    let bestScore = teamScore(rawBest, rawBestPower);
    const chosen = [];
    const walk = start => {
      if (chosen.length === 5) {
        const rawPower = chosen.reduce((sum, card) => sum + cardPower(card), 0);
        if (rawPower + 1e-9 < rawBestPower * minRatio) return;
        const score = teamScore(chosen, rawBestPower);
        if (score > bestScore + 1e-9) {
          best = [...chosen];
          bestScore = score;
        }
        return;
      }
      for (let index = start; index <= pool.length - (5 - chosen.length); index += 1) {
        chosen.push(pool[index]);
        walk(index + 1);
        chosen.pop();
      }
    };
    walk(0);
    return best.sort((a, b) => cardPower(b) - cardPower(a));
  }

  function earlyPriority(card) {
    const definition = skillDefinition(card);
    if (!definition) return 0;
    let value = skillPriority(card);
    if (definition.placement === 'early') value += 12;
    if (definition.placement === 'rear') value += 4;
    return value;
  }

  function arrangeSquad(cards, options = {}) {
    const selected = selectSquad(cards, options);
    if (selected.length < 2) return selected;
    const frontline = [...selected]
      .sort((a, b) => {
        const aFront = skillDefinition(a)?.placement === 'front' ? cardPower(a) * 0.25 : 0;
        const bFront = skillDefinition(b)?.placement === 'front' ? cardPower(b) * 0.25 : 0;
        return (cardTankScore(b) + bFront) - (cardTankScore(a) + aFront) || cardPower(b) - cardPower(a);
      })
      .slice(0, 2);
    frontline.sort((a, b) => earlyPriority(b) - earlyPriority(a) || cardTankScore(b) - cardTankScore(a));
    const frontIds = new Set(frontline.map(card => String(card.id)));
    const backline = selected.filter(card => !frontIds.has(String(card.id)));
    if (!backline.some(card => skillDefinition(card))) {
      backline.sort((a, b) => cardPower(b) - cardPower(a));
      return [...frontline, ...backline];
    }
    backline.sort((a, b) => earlyPriority(b) - earlyPriority(a) || cardPower(b) - cardPower(a));
    // Slots 3, 4 and 2 activate on turns 0, 1 and 2 respectively. Keep fragile
    // support behind the front while allowing its strongest effect to fire first.
    return [frontline[0], frontline[1], backline[2], backline[0], backline[1]].filter(Boolean);
  }

  function explainCard(card) {
    const definition = skillDefinition(card);
    const priority = skillPriority(card);
    return {
      code: skillCode(card),
      name: definition?.name || card?.skill?.name || 'Неизвестный навык',
      role: definition?.role || 'Неизвестно',
      star: skillStar(card),
      priority,
      tier: skillTier(priority),
      power: cardPower(card),
      adjustedPower: Math.round(adjustedPower(card) * 10) / 10,
      note: definition?.note || 'Навык ещё не внесён в справочник; используется нейтральный вес.'
    };
  }

  const exported = Object.freeze({
    SKILL_TABLE, cardPower, skillCode, skillStar, skillDefinition, skillPriority,
    skillTier, cardTankScore, validCards, adjustedPower, teamScore, selectSquad,
    arrangeSquad, explainCard
  });
  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  globalThis.SailorMurimSkills = exported;
})();

},
"murim-background.js": function () {
/* SailorM Murim Cards server-side worker.
 *
 * The worker deliberately keeps all account-changing requests in one service
 * worker, persists a lease/checkpoint before every mutation and never retries
 * an ambiguous POST blindly.  The pure engine is exported for deterministic
 * tests; the Chrome bridge is installed automatically in the extension.
 */
(() => {
  'use strict';

  const API_BASE = 'https://api.remanga.org/api/v2/events/card-battle/';
  const EVENTS_BASE = 'https://api.remanga.org/api/v2/events/';
  const INVENTORY_CARDS_BASE = 'https://api.remanga.org/api/v2/inventory/cards/';
  const STORE_KEY = 'sailorm-murim-v2';
  const SYNC_KEY = 'sailorm-murim-v2-config';
  const ALARM_NAME = 'sailorm-murim-worker';
  const PVP_ALARM_NAME = 'sailorm-murim-pvp-ready';
  const CALENDAR_ALARM_NAME = 'sailorm-murim-calendar-check';
  const CALENDAR_RESET_ALARM_NAME = 'sailorm-murim-calendar-next-day';
  const CALENDAR_PERIOD_MINUTES = 3;
  const STATE_VERSION = 2;
  const JOURNAL_LIMIT = 160;
  const SAFE_FORECASTS = new Set(['guaranteed', 'almost_guaranteed', 'very_high', 'high', 'has_chance']);
  const MurimSkills = globalThis.SailorMurimSkills || (typeof require === 'function' ? require('./murim-skills.js') : null);

  const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    autoSquad: true,
    autoDaily: true,
    autoRaid: false,
    autoPvp: false,
    autoCatacombs: false,
    autoPotions: false,
    autoScrolls: false,
    raidMode: 'safe',
    maxRaidsPerCycle: 20,
    maxPvpLossStreak: 4,
    pvpBackoffMinutes: 10,
    maxCatacombRunsPerCycle: 3,
    catacombStars: 1,
    catacombMiniGamePolicy: 'pause',
    minEnergyReserve: 0,
    requestDelayMs: 550,
    requestTimeoutMs: 20000,
    alarmPeriodMinutes: 0.5
  });

  const clone = value => value == null ? value : JSON.parse(JSON.stringify(value));
  const wait = ms => new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  const asArray = value => Array.isArray(value) ? value : (Array.isArray(value?.results) ? value.results : []);
  const number = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const bool = value => value === true;

  // Calendar rewards are dated by the Moscow calendar day, but can only be
  // claimed after the daily 02:00 MSK boundary.
  function murimCalendarDayKey(now = Date.now()) {
    return new Date(Number(now) + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function nextMurimCalendarBoundaryMs(now = Date.now()) {
    const day = murimCalendarDayKey(now);
    const todayBoundary = murimCalendarBoundaryForDay(day);
    if (Number(now) < todayBoundary) return todayBoundary;
    const tomorrow = new Date(Date.parse(`${day}T00:00:00.000Z`) + 86400000).toISOString().slice(0, 10);
    return murimCalendarBoundaryForDay(tomorrow);
  }

  function murimCalendarBoundaryForDay(dayKey) {
    return Date.parse(`${String(dayKey)}T02:00:00.000Z`) - 3 * 60 * 60 * 1000;
  }

  function clamp(value, min, max, fallback) {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
  }

  function normalizeConfig(value = {}) {
    const config = { ...DEFAULT_CONFIG, ...(value || {}) };
    config.enabled = bool(config.enabled);
    for (const key of ['autoSquad', 'autoDaily', 'autoRaid', 'autoPvp', 'autoCatacombs', 'autoPotions', 'autoScrolls']) {
      config[key] = bool(config[key]);
    }
    config.raidMode = config.raidMode === 'max' ? 'max' : 'safe';
    config.catacombMiniGamePolicy = ['pause', 'resolve-win', 'resolve-loss'].includes(config.catacombMiniGamePolicy)
      ? config.catacombMiniGamePolicy
      : 'pause';
    config.maxRaidsPerCycle = clamp(config.maxRaidsPerCycle, 1, 60, DEFAULT_CONFIG.maxRaidsPerCycle);
    config.maxPvpLossStreak = clamp(config.maxPvpLossStreak, 1, 12, DEFAULT_CONFIG.maxPvpLossStreak);
    config.pvpBackoffMinutes = clamp(config.pvpBackoffMinutes, 1, 120, DEFAULT_CONFIG.pvpBackoffMinutes);
    config.maxCatacombRunsPerCycle = clamp(config.maxCatacombRunsPerCycle, 1, 12, DEFAULT_CONFIG.maxCatacombRunsPerCycle);
    config.catacombStars = clamp(config.catacombStars, 1, 5, DEFAULT_CONFIG.catacombStars);
    config.minEnergyReserve = clamp(config.minEnergyReserve, 0, 100000, 0);
    config.requestDelayMs = clamp(config.requestDelayMs, 250, 10000, DEFAULT_CONFIG.requestDelayMs);
    config.requestTimeoutMs = clamp(config.requestTimeoutMs, 5000, 60000, DEFAULT_CONFIG.requestTimeoutMs);
    // Chrome MV3 alarms can wake a suspended worker at the 30-second minimum.
    config.alarmPeriodMinutes = clamp(config.alarmPeriodMinutes, 0.5, 60, DEFAULT_CONFIG.alarmPeriodMinutes);
    return config;
  }

  function initialState(value = {}) {
    return {
      version: STATE_VERSION,
      config: normalizeConfig(value.config),
      status: value.status || 'idle',
      lease: value.lease || null,
      stopRequested: Boolean(value.stopRequested),
      pendingAction: value.pendingAction || null,
      pauseReason: value.pauseReason || '',
      lastError: value.lastError || '',
      lastRunAt: number(value.lastRunAt, 0),
      lastSuccessAt: number(value.lastSuccessAt, 0),
      giftCalendarDoneDay: String(value.giftCalendarDoneDay || ''),
      dailyClaimCheckAt: number(value.dailyClaimCheckAt, 0),
      nextPvpAt: number(value.nextPvpAt, 0),
      pvpLossStreak: number(value.pvpLossStreak, 0),
      snapshot: value.snapshot || null,
      metrics: {
        cycles: number(value.metrics?.cycles, 0),
        raidsWon: number(value.metrics?.raidsWon, 0),
        raidsLost: number(value.metrics?.raidsLost, 0),
        pointsEarned: number(value.metrics?.pointsEarned, 0),
        cardsDropped: number(value.metrics?.cardsDropped, 0),
        dailyClaimed: number(value.metrics?.dailyClaimed, 0),
        giftCalendarClaimed: number(value.metrics?.giftCalendarClaimed, 0),
        squadChanges: number(value.metrics?.squadChanges, 0),
        pvpWins: number(value.metrics?.pvpWins, 0),
        pvpLosses: number(value.metrics?.pvpLosses, 0),
        catacombRuns: number(value.metrics?.catacombRuns, 0),
        potionsUsed: number(value.metrics?.potionsUsed, 0),
        scrollsUsed: number(value.metrics?.scrollsUsed, 0),
        enhanceAttempts: number(value.metrics?.enhanceAttempts, 0),
        enhanceSuccesses: number(value.metrics?.enhanceSuccesses, 0),
        enhanceBreaks: number(value.metrics?.enhanceBreaks, 0),
        reconciledActions: number(value.metrics?.reconciledActions, 0)
      },
      journal: Array.isArray(value.journal) ? value.journal.slice(0, JOURNAL_LIMIT) : []
    };
  }

  function errorInfo(error) {
    return {
      message: String(error?.message || error || 'Unknown error').slice(0, 500),
      status: number(error?.status, 0),
      code: String(error?.code || '')
    };
  }

  function newestRunId(payload) {
    const item = asArray(payload)[0];
    return item?.id ?? item?.run_id ?? null;
  }

  function route(path) {
    return String(path || '').replace(/^\/+/, '');
  }

  class MurimEngine {
    constructor({ request, storage, sleep = wait, now = () => Date.now(), random = Math.random }) {
      if (typeof request !== 'function') throw new Error('MurimEngine: request is required');
      if (!storage?.get || !storage?.set) throw new Error('MurimEngine: storage adapter is required');
      this.request = request;
      this.storage = storage;
      this.sleep = sleep;
      this.now = now;
      this.random = random;
      this.runningPromise = null;
    }

    async readState() {
      return initialState(await this.storage.get());
    }

    async writeState(state) {
      const next = initialState(state);
      next.journal = next.journal.slice(0, JOURNAL_LIMIT);
      await this.storage.set(next);
      return next;
    }

    async mutate(mutator) {
      const state = await this.readState();
      const result = await mutator(state) || state;
      return this.writeState(result);
    }

    async log(level, message, details = null) {
      return this.mutate(state => {
        state.journal.unshift({ time: this.now(), level, message: String(message), details: details ? clone(details) : null });
        return state;
      });
    }

    async configure(patch) {
      return this.mutate(state => {
        state.config = normalizeConfig({ ...state.config, ...(patch || {}) });
        if (state.config.enabled && state.pauseReason === 'stopped') state.pauseReason = '';
        return state;
      });
    }

    async stop(reason = 'stopped') {
      return this.mutate(state => {
        state.stopRequested = true;
        state.status = 'stopping';
        state.pauseReason = reason;
        return state;
      });
    }

    async recoverInterruptedWorker() {
      return this.mutate(state => {
        const interrupted = Boolean(state.lease) || state.status === 'running' || state.status === 'stopping';
        if (!interrupted) return state;
        state.lease = null;
        state.stopRequested = false;
        state.status = state.pendingAction ? 'paused' : 'idle';
        state.journal.unshift({
          time: this.now(),
          level: 'warn',
          message: state.pendingAction
            ? 'Worker restarted with an unfinished action; reconciliation is required'
            : 'Worker restarted; orphaned run lease was cleared'
        });
        return state;
      });
    }

    async shouldStop() {
      return Boolean((await this.readState()).stopRequested);
    }

    async get(path, query = null) {
      return this.request(route(path), { method: 'GET', query });
    }

    async post(path, body = {}, base = null) {
      return this.request(route(path), { method: 'POST', body, base });
    }

    async inventoryCard(cardId) {
      return this.request(`${encodeURIComponent(cardId)}/`, { method: 'GET', base: INVENTORY_CARDS_BASE });
    }

    async recoverPending() {
      const state = await this.readState();
      const pending = state.pendingAction;
      if (!pending) return { recovered: false };
      const result = await this.reconcile(pending).catch(() => ({ applied: false }));
      if (result.applied) {
        await this.mutate(next => {
          next.pendingAction = null;
          next.metrics.reconciledActions += 1;
          next.journal.unshift({ time: this.now(), level: 'warn', message: `Подтверждено после обрыва: ${pending.kind}`, details: result.details || null });
          return next;
        });
        return { recovered: true, applied: true };
      }
      const age = this.now() - number(pending.startedAt, 0);
      if (age > 5 * 60_000) {
        await this.mutate(next => {
          next.pendingAction = null;
          next.pauseReason = `Не удалось подтвердить действие ${pending.kind}`;
          next.status = 'paused';
          next.journal.unshift({ time: this.now(), level: 'error', message: next.pauseReason, details: pending });
          return next;
        });
      }
      return { recovered: false, applied: false };
    }

    async reconcile(pending) {
      const before = pending.before || {};
      if (pending.kind === 'daily-claim') {
        const daily = asArray(await this.get('daily/'));
        return { applied: daily.some(item => String(item.id) === String(pending.meta.id) && item.is_claimed) };
      }
      if (pending.kind === 'gift-calendar') {
        const opened = asArray(await this.request('advent-calendar/opens/', { query: { count: 50 }, base: EVENTS_BASE }));
        return { applied: opened.some(item => String(item?.calendar?.id ?? item?.calendar_id ?? '') === String(pending.meta.calendarId)) };
      }
      if (pending.kind === 'squad-slot') {
        const squad = await this.get('squad/');
        const actual = (squad.slot_ids || [])[number(pending.meta.position, 1) - 1];
        return { applied: String(actual || '') === String(pending.meta.cardId || '') };
      }
      if (pending.kind === 'raid') {
        const [profile, runs] = await Promise.all([this.get('profile/'), this.get('runs/', { count: 5, page: 1 })]);
        return {
          applied: newestRunId(runs) !== before.runId || number(profile.energy_current) < number(before.energy),
          details: { runId: newestRunId(runs), energy: number(profile.energy_current) }
        };
      }
      if (pending.kind === 'pvp') {
        const [profile, history] = await Promise.all([this.get('profile/'), this.get('pvp/history/', { count: 5, page: 1 })]);
        return { applied: newestRunId(history) !== before.runId || number(profile.pvp_cooldown_seconds) > 0 };
      }
      if (pending.kind === 'potion') {
        const potions = asArray(await this.get('potions/'));
        const current = potions.find(item => String(item.id) === String(pending.meta.id));
        return { applied: number(current?.quantity ?? current?.count) < number(before.quantity) };
      }
      if (pending.kind.startsWith('catacomb')) {
        const [catState, runs] = await Promise.all([this.get('catacombs/state/'), this.get('catacombs/runs/', { count: 5, page: 1 })]);
        const attempt = catState?.pending_mini_game || catState?.mini_game || catState?.active_attempt;
        return { applied: newestRunId(runs) !== before.runId || Boolean(attempt), details: { attempt: attempt?.attempt_id || null } };
      }
      if (pending.kind.startsWith('scroll-')) {
        const catState = await this.get('catacombs/state/');
        const item = asArray(catState?.scrolls).find(scroll => scroll.kind === pending.meta.kind);
        return { applied: number(item?.quantity) < number(before.quantity) };
      }
      if (pending.kind === 'card-enhance') {
        const card = await this.inventoryCard(pending.meta.cardId);
        return {
          applied: number(card?.enhancement) !== number(before.enhancement) || Boolean(card?.is_broken) !== Boolean(before.isBroken),
          details: { enhancement: number(card?.enhancement), isBroken: Boolean(card?.is_broken) }
        };
      }
      return { applied: false };
    }

    async action({ key, kind, path, body = {}, before = {}, meta = {}, base = null }) {
      const state = await this.readState();
      if (state.pendingAction) {
        const recovered = await this.recoverPending();
        const fresh = await this.readState();
        if (fresh.pendingAction) throw new Error(`Ожидается подтверждение предыдущего действия: ${fresh.pendingAction.kind}`);
        if (recovered.applied) return { reconciled: true };
      }
      const pending = { key, kind, path, body: clone(body), before: clone(before), meta: clone(meta), base, startedAt: this.now() };
      await this.mutate(next => { next.pendingAction = pending; return next; });
      try {
        const result = await this.post(path, body, base);
        await this.mutate(next => { next.pendingAction = null; return next; });
        return result;
      } catch (error) {
        const info = errorInfo(error);
        const ambiguous = !info.status || info.status === 408 || info.status === 409 || info.status >= 500;
        if (ambiguous) {
          const checked = await this.reconcile(pending).catch(() => ({ applied: false }));
          if (checked.applied) {
            await this.mutate(next => {
              next.pendingAction = null;
              next.metrics.reconciledActions += 1;
              next.journal.unshift({ time: this.now(), level: 'warn', message: `Ответ потерян, действие подтверждено: ${kind}`, details: checked.details || null });
              return next;
            });
            return { reconciled: true };
          }
        } else {
          await this.mutate(next => { next.pendingAction = null; return next; });
        }
        throw error;
      }
    }

    async fetchCards() {
      const all = [];
      for (let page = 1; page <= 40; page += 1) {
        const payload = await this.get('cards/', { count: 100, page });
        const items = asArray(payload);
        all.push(...items);
        if (!payload?.next || !items.length) break;
      }
      return all;
    }

    async enhanceCard(cardId, options = {}) {
      const id = Number(cardId);
      if (!Number.isInteger(id) || id <= 0) throw new Error('Неверный inventory_card_id для заточки');
      const minChance = clamp(options.minChance, 1, 100, 100);
      const before = await this.inventoryCard(id);
      if (!before?.is_awakened) throw new Error('Можно точить только пробуждённую карту');
      if (before?.is_broken) throw new Error('Карта сломана — сначала нужен свиток воскрешения');
      const chance = number(before?.next_enhance_chance, 0);
      const summary = card => ({
        id: number(card?.id),
        rank: String(card?.rank || ''),
        enhancement: number(card?.enhancement),
        power: number(card?.power ?? card?.final_power),
        chance: number(card?.next_enhance_chance),
        cost: number(card?.next_enhance_cost),
        isBroken: Boolean(card?.is_broken)
      });
      if (chance < minChance) {
        return { attempted: false, reason: 'chance-below-threshold', requiredChance: minChance, card: summary(before) };
      }
      await this.action({
        key: `enhance:${id}:${number(before.enhancement)}:${this.now()}`,
        kind: 'card-enhance',
        path: 'enhance/',
        base: INVENTORY_CARDS_BASE,
        body: { inventory_card_id: id },
        before: { enhancement: number(before.enhancement), isBroken: Boolean(before.is_broken) },
        meta: { cardId: id, chance }
      });
      const after = await this.inventoryCard(id);
      const success = number(after?.enhancement) > number(before.enhancement);
      const broken = Boolean(after?.is_broken);
      await this.mutate(state => {
        state.metrics.enhanceAttempts += 1;
        if (success) state.metrics.enhanceSuccesses += 1;
        if (broken) state.metrics.enhanceBreaks += 1;
        state.journal.unshift({
          time: this.now(),
          level: success ? 'info' : 'warn',
          message: success ? `Заточка карты ${id}: +${number(before.enhancement)} → +${number(after.enhancement)}` : `Заточка карты ${id} не удалась${broken ? ', карта сломана' : ''}`,
          details: { chance, before: summary(before), after: summary(after) }
        });
        return state;
      });
      return { attempted: true, success, broken, chance, before: summary(before), after: summary(after) };
    }

    validSquadCards(cards) {
      return cards
        .filter(card => card?.is_awakened && !card?.is_broken && card?.skill)
        .sort((a, b) => number(b.power ?? b.final_power) - number(a.power ?? a.final_power));
    }

    cardPower(card) {
      return MurimSkills?.cardPower(card) ?? number(card?.power ?? card?.final_power);
    }

    cardTankScore(card) {
      return MurimSkills?.cardTankScore(card) ?? this.cardPower(card);
    }

    arrangeSquad(cards) {
      return MurimSkills?.arrangeSquad(cards) || this.validSquadCards(cards).slice(0, 5);
    }

    async optimizeSquad(config, verifiedCards = null) {
      const cards = verifiedCards || await this.fetchCards();
      const best = this.arrangeSquad(cards);
      const desired = best.map(card => card.id);
      const valid = this.validSquadCards(cards);
      let changed = 0;
      // ReManga rejects assigning a card that is already in another occupied
      // slot. Use one valid off-squad card as a moving buffer, then re-read the
      // authoritative layout after every request. This also prevents duplicate
      // writes when the server changes a slot differently than expected.
      for (let index = 0; index < desired.length; index += 1) {
        if (await this.shouldStop()) break;
        let squad = await this.get('squad/');
        let slots = Array.isArray(squad?.slot_ids) ? squad.slot_ids : [];
        const cardId = desired[index];
        if (String(slots[index] || '') === String(cardId)) continue;
        const occupiedAt = slots.findIndex(id => String(id || '') === String(cardId));
        if (occupiedAt >= 0) {
          const slotted = new Set(slots.filter(Boolean).map(String));
          const buffer = [...valid].reverse().find(card => !slotted.has(String(card.id)));
          if (!buffer) {
            await this.log('warn', 'Squad order cannot be changed safely: no valid buffer card', { desired, actual: slots });
            break;
          }
          await this.action({
            key: `squad-buffer:${occupiedAt + 1}:${buffer.id}`,
            kind: 'squad-slot',
            path: 'squad/slot/',
            body: { position: occupiedAt + 1, inventory_card_id: buffer.id },
            before: { cardId: slots[occupiedAt] },
            meta: { position: occupiedAt + 1, cardId: buffer.id }
          });
          changed += 1;
          await this.sleep(config.requestDelayMs);
          squad = await this.get('squad/');
          slots = Array.isArray(squad?.slot_ids) ? squad.slot_ids : [];
          if (slots.some(id => String(id || '') === String(cardId))) {
            await this.log('warn', 'Squad buffer did not free the requested card', { cardId, actual: slots });
            break;
          }
        }
        await this.action({
          key: `squad:${index + 1}:${cardId}`,
          kind: 'squad-slot',
          path: 'squad/slot/',
          body: { position: index + 1, inventory_card_id: cardId },
          before: { cardId: slots[index] },
          meta: { position: index + 1, cardId }
        });
        changed += 1;
        await this.sleep(config.requestDelayMs);
      }
      const finalSquad = await this.get('squad/');
      const finalSlots = Array.isArray(finalSquad?.slot_ids) ? finalSquad.slot_ids : [];
      const complete = desired.every((id, index) => String(finalSlots[index] || '') === String(id));
      if (changed) await this.mutate(state => { state.metrics.squadChanges += changed; return state; });
      if (!complete && desired.length) await this.log('warn', 'Squad optimization stopped before a stable server layout', { desired, actual: finalSlots });
      return { changed, complete, selected: desired, actual: finalSlots };
    }

    raidPowerRatio(location, squadPower) {
      const bossPower = number(location?.boss_power ?? location?.enemy_power ?? location?.required_power);
      return bossPower > 0 && number(squadPower) > 0 ? number(squadPower) / bossPower : 0;
    }

    raidAllowed(location, config, squadPower = 0) {
      if (!location?.unlocked) return false;
      const ratio = this.raidPowerRatio(location, squadPower);
      if (ratio > 0) return config.raidMode === 'max' ? ratio >= 0.8 : ratio >= 1.2;
      if (config.raidMode === 'max') return location.forecast !== 'no_chance';
      return SAFE_FORECASTS.has(String(location.forecast || ''));
    }

    chooseRaidTarget(locations, energy, config, squadPower = 0) {
      const eligible = locations.filter(location => this.raidAllowed(location, config, squadPower));
      const uncleared = eligible.filter(location => !location.cleared).sort((a, b) => number(b.order) - number(a.order));
      const repeats = eligible.filter(location => location.cleared).sort((a, b) => {
        const efficiency = item => number(item.event_points_reward_repeat ?? item.repeat_points ?? item.event_points_reward) / Math.max(1, number(item.energy_cost));
        return efficiency(b) - efficiency(a) || number(b.order) - number(a.order);
      });
      const highest = uncleared[0] || repeats[0] || null;
      if (!highest) return null;
      // Save energy for the best safe location instead of draining it on a
      // weaker node while the preferred raid is only a few points away.
      return number(highest.energy_cost) + config.minEnergyReserve <= energy ? highest : null;
    }

    async runRaids(config) {
      let [profile, locationsPayload, squad] = await Promise.all([this.get('profile/'), this.get('locations/'), this.get('squad/')]);
      let locations = asArray(locationsPayload);
      let energy = number(profile?.energy_current);
      let squadPower = number(squad?.squad_power);
      let won = 0;
      let lost = 0;
      for (let index = 0; index < config.maxRaidsPerCycle; index += 1) {
        if (await this.shouldStop()) break;
        const target = this.chooseRaidTarget(locations, energy, config, squadPower);
        if (!target) break;
        const runs = await this.get('runs/', { count: 1, page: 1 }).catch(() => null);
        const result = await this.action({
          key: `raid:${target.id}:${this.now()}`,
          kind: 'raid',
          path: `locations/${encodeURIComponent(target.id)}/raid/`,
          body: {},
          before: { energy, runId: newestRunId(runs) },
          meta: { id: target.id, energyCost: number(target.energy_cost) }
        });
        const status = String(result?.status || result?.battle_log?.winner || '');
        if (status === 'won' || status === 'player' || result?.reconciled) {
          won += 1;
          energy = Math.max(0, energy - number(target.energy_cost));
          const points = number(result?.event_points_earned);
          await this.mutate(state => {
            state.metrics.raidsWon += 1;
            state.metrics.pointsEarned += points;
            if (result?.drop_inventory_card_id) state.metrics.cardsDropped += 1;
            state.journal.unshift({ time: this.now(), level: 'info', message: `PvE: ${target.name || target.id}, победа +${points}` });
            return state;
          });
          if (!target.cleared) {
            // A first clear can refill energy, raise its cap and reduce future
            // costs. Read the authoritative values instead of subtracting from
            // a stale counter and wasting the refill until the next cycle.
            [profile, locationsPayload, squad] = await Promise.all([this.get('profile/'), this.get('locations/'), this.get('squad/')]);
            locations = asArray(locationsPayload);
            energy = number(profile?.energy_current);
            squadPower = number(squad?.squad_power);
          }
        } else {
          lost += 1;
          await this.mutate(state => { state.metrics.raidsLost += 1; return state; });
          break;
        }
        await this.sleep(config.requestDelayMs);
      }
      return { won, lost, energy };
    }

    async claimDaily(config) {
      const daily = asArray(await this.get('daily/'));
      let claimed = 0;
      for (const task of daily) {
        if (await this.shouldStop()) break;
        if (task?.is_claimed || number(task?.progress) < number(task?.target_value)) continue;
        await this.action({
          key: `daily:${task.id}`,
          kind: 'daily-claim',
          path: `daily/${encodeURIComponent(task.id)}/claim/`,
          body: {},
          meta: { id: task.id }
        });
        claimed += 1;
        await this.sleep(config.requestDelayMs);
      }
      if (claimed) await this.mutate(state => { state.metrics.dailyClaimed += claimed; return state; });
      return { claimed };
    }

    async claimGiftCalendar(config) {
      const [calendarPayload, openedPayload, subscription] = await Promise.all([
        this.request('advent-calendar/', { query: { count: 50 }, base: EVENTS_BASE }),
        this.request('advent-calendar/opens/', { query: { count: 50 }, base: EVENTS_BASE }),
        this.request('subscription/', { base: 'https://api.remanga.org/api/v2/' }).catch(() => null)
      ]);
      const events = asArray(calendarPayload);
      const opened = asArray(openedPayload);
      const openedIds = new Set(opened.map(item => String(item?.calendar?.id ?? item?.calendar_id ?? '')).filter(Boolean));
      const today = murimCalendarDayKey(this.now());
      const premium = Boolean(subscription?.active && subscription?.state === 'active');
      const eligibleDays = new Set([today]);
      if (premium) {
        const yesterday = new Date(Date.parse(`${today}T00:00:00.000Z`) - 86400000).toISOString().slice(0, 10);
        eligibleDays.add(yesterday);
      }
      const candidates = events
        .filter(item => item?.id != null && eligibleDays.has(String(item.reward_date || '').slice(0, 10)) && !openedIds.has(String(item.id)))
        .sort((left, right) => String(left.reward_date).localeCompare(String(right.reward_date)) || number(left.id) - number(right.id));
      let claimed = 0;
      for (const item of candidates) {
        if (await this.shouldStop()) break;
        try {
          await this.action({
            key: `gift-calendar:${item.id}`,
            kind: 'gift-calendar',
            path: 'advent-calendar/',
            body: { calendar_id: item.id },
            base: EVENTS_BASE,
            meta: { calendarId: item.id, rewardDate: item.reward_date }
          });
        } catch (error) {
          // A duplicate/expired claim can race the opens feed. Accept it only
          // if a fresh server read proves this exact reward is now opened.
          const freshOpened = asArray(await this.request('advent-calendar/opens/', { query: { count: 50 }, base: EVENTS_BASE }).catch(() => []));
          const confirmedAlready = freshOpened.some(entry => String(entry?.calendar?.id ?? entry?.calendar_id ?? '') === String(item.id));
          if (!confirmedAlready) throw error;
        }
        openedIds.add(String(item.id));
        claimed += 1;
        await this.sleep(config.requestDelayMs);
      }
      if (claimed) {
        await this.mutate(state => { state.metrics.giftCalendarClaimed += claimed; return state; });
      }
      // Do not declare the day complete just because a claim POST returned
      // 200. Re-read the server's opened list, and require today's reward to
      // exist and every currently eligible reward to appear there.
      const verifiedOpened = asArray(await this.request('advent-calendar/opens/', { query: { count: 50 }, base: EVENTS_BASE }));
      const verifiedIds = new Set(verifiedOpened.map(item => String(item?.calendar?.id ?? item?.calendar_id ?? '')).filter(Boolean));
      const todayEvents = events.filter(item => item?.id != null && String(item.reward_date || '').slice(0, 10) === today);
      const eligibleEvents = events.filter(item => item?.id != null && eligibleDays.has(String(item.reward_date || '').slice(0, 10)));
      const confirmed = todayEvents.length > 0 && eligibleEvents.every(item => verifiedIds.has(String(item.id)));
      return { claimed, available: candidates.length, day: today, confirmed };
    }

    async claimAllDailyRewards(config, includeCalendar = false) {
      const tasks = await this.claimDaily(config);
      const gifts = includeCalendar ? await this.claimGiftCalendar(config) : { claimed: 0, available: 0 };
      return { ...tasks, giftCalendar: gifts };
    }

    async runPvp(config) {
      const state = await this.readState();
      if (this.now() < state.nextPvpAt) return { skipped: 'scheduled' };
      const profile = await this.get('profile/');
      const cooldown = number(profile?.pvp_cooldown_seconds);
      if (cooldown > 0) {
        await this.mutate(next => { next.nextPvpAt = this.now() + cooldown * 1000; return next; });
        return { skipped: 'cooldown', cooldown };
      }
      const history = await this.get('pvp/history/', { count: 1, page: 1 }).catch(() => null);
      const result = await this.action({
        key: `pvp:${this.now()}`,
        kind: 'pvp',
        path: 'pvp/match/',
        body: {},
        before: { runId: newestRunId(history) }
      });
      const battle = result?.result || result || {};
      const won = battle.won === true;
      const lost = battle.won === false;
      const nextCooldown = Math.max(10, number(battle.cooldown_seconds, 30));
      await this.mutate(next => {
        next.nextPvpAt = this.now() + nextCooldown * 1000;
        if (won) {
          next.pvpLossStreak = 0;
          next.metrics.pvpWins += 1;
          if (String(next.pauseReason).startsWith('PvP:')) next.pauseReason = '';
        } else if (lost) {
          next.pvpLossStreak += 1;
          next.metrics.pvpLosses += 1;
          if (next.pvpLossStreak >= config.maxPvpLossStreak) {
            const backoffMs = config.pvpBackoffMinutes * 60_000;
            next.nextPvpAt = Math.max(next.nextPvpAt, this.now() + backoffMs);
            next.pauseReason = `PvP: пауза ${config.pvpBackoffMinutes} мин после ${next.pvpLossStreak} поражений подряд`;
          }
        }
        return next;
      });
      return { won, lost, cooldown: nextCooldown, nextPvpAt: (await this.readState()).nextPvpAt };
    }

    potionQuantity(item) {
      return number(item?.quantity ?? item?.count ?? item?.amount);
    }

    async usePotion(config) {
      if (!config.autoPotions) return { used: 0 };
      const [profile, payload, locationsPayload, squad] = await Promise.all([
        this.get('profile/'), this.get('potions/'), this.get('locations/'), this.get('squad/')
      ]);
      const energy = number(profile?.energy_current);
      const energyMax = number(profile?.energy_max);
      if (energy >= energyMax) return { used: 0, reason: 'energy-full' };
      const targetAtCapacity = this.chooseRaidTarget(asArray(locationsPayload), energyMax, config, number(squad?.squad_power));
      if (!targetAtCapacity) return { used: 0, reason: 'no-safe-target' };
      const deficit = number(targetAtCapacity.energy_cost) + config.minEnergyReserve - energy;
      if (deficit <= 0) return { used: 0, reason: 'enough-energy' };
      const restore = item => number(item.energy_restore ?? item.value ?? item.restore_amount);
      const available = asArray(payload).filter(item => this.potionQuantity(item) > 0 && restore(item) > 0);
      const potion = available
        .filter(item => restore(item) >= deficit)
        .sort((a, b) => restore(a) - restore(b))[0]
        || available.sort((a, b) => restore(b) - restore(a))[0];
      if (!potion) return { used: 0 };
      const quantity = this.potionQuantity(potion);
      await this.action({
        key: `potion:${potion.id}:${this.now()}`,
        kind: 'potion',
        path: `potions/${encodeURIComponent(potion.id)}/use/`,
        body: {},
        before: { quantity },
        meta: { id: potion.id }
      });
      await this.mutate(state => { state.metrics.potionsUsed += 1; return state; });
      return { used: 1, id: potion.id, restored: restore(potion), targetId: targetAtCapacity.id, deficit };
    }

    catacombMaxStars(catState, level) {
      const rows = catState?.stars_by_level || catState?.level_stars || {};
      const previous = number(rows?.[level] ?? rows?.[String(level)]);
      if (level <= 1) return 5;
      const prevStars = number(rows?.[level - 1] ?? rows?.[String(level - 1)]);
      return prevStars >= 5 ? 5 : Math.max(0, previous);
    }

    chooseCatacomb(levels, catState, profile, config) {
      const sorted = [...levels].sort((a, b) => number(b.level) - number(a.level));
      for (const item of sorted) {
        const level = number(item.level);
        const maxStars = this.catacombMaxStars(catState, level);
        if (maxStars < 1) continue;
        const stars = Math.min(config.catacombStars, maxStars);
        const energyCost = number(item.energy_cost) * stars;
        const awakenCost = number(item.awakening_energy_cost) * stars;
        const rerollCost = number(item.full_reroll_energy_cost) * stars;
        if (number(profile.energy_current) < energyCost) continue;
        if (number(profile.awakening_energy) < awakenCost) continue;
        if (number(profile.full_reroll_energy) < rerollCost) continue;
        return { item, level, stars };
      }
      return null;
    }

    pendingMiniGame(catState) {
      return catState?.pending_mini_game || catState?.mini_game || catState?.active_attempt || null;
    }

    async resolveMiniGame(attempt, policy, beforeRunId = null) {
      if (!attempt?.attempt_id) return { resolved: false };
      if (policy === 'pause') {
        await this.mutate(state => {
          state.status = 'paused';
          state.pauseReason = `Катакомбы: требуется мини-игра ${attempt.subtype || ''}`.trim();
          state.snapshot = { ...(state.snapshot || {}), pendingMiniGame: clone(attempt) };
          return state;
        });
        return { resolved: false, paused: true };
      }
      const outcome = policy === 'resolve-win';
      const result = await this.action({
        key: `catacomb-mini:${attempt.attempt_id}`,
        kind: 'catacomb-mini-game',
        path: `catacombs/mini-game/${encodeURIComponent(attempt.attempt_id)}/resolve/`,
        body: { outcome, proof: {} },
        before: { runId: beforeRunId },
        meta: { attemptId: attempt.attempt_id, outcome }
      });
      return { resolved: true, outcome, result };
    }

    async runCatacombs(config) {
      let completed = 0;
      for (let index = 0; index < config.maxCatacombRunsPerCycle; index += 1) {
        if (await this.shouldStop()) break;
        const [catState, levelsPayload, profile, runs] = await Promise.all([
          this.get('catacombs/state/'),
          this.get('catacombs/levels/'),
          this.get('profile/'),
          this.get('catacombs/runs/', { count: 1, page: 1 }).catch(() => null)
        ]);
        const existing = this.pendingMiniGame(catState);
        if (existing) {
          const resolved = await this.resolveMiniGame(existing, config.catacombMiniGamePolicy, newestRunId(runs));
          if (resolved.paused) break;
          completed += resolved.resolved ? 1 : 0;
          continue;
        }
        if (catState?.unlocked === false || catState?.is_unlocked === false) break;
        const target = this.chooseCatacomb(asArray(levelsPayload), catState, profile, config);
        if (!target) break;
        const result = await this.action({
          key: `catacomb:${target.level}:${target.stars}:${this.now()}`,
          kind: 'catacomb-enter',
          path: `catacombs/levels/${target.level}/enter/`,
          body: { stars: target.stars },
          before: { runId: newestRunId(runs) },
          meta: { level: target.level, stars: target.stars }
        });
        if (result?.kind === 'mini_game_required' && result?.mini_game) {
          const resolved = await this.resolveMiniGame(result.mini_game, config.catacombMiniGamePolicy, newestRunId(runs));
          if (resolved.paused) break;
        }
        completed += 1;
        await this.sleep(config.requestDelayMs);
      }
      if (completed) await this.mutate(state => { state.metrics.catacombRuns += completed; return state; });
      return { completed };
    }

    async useScrolls(config) {
      if (!config.autoScrolls) return { used: 0 };
      const [catState, cards] = await Promise.all([this.get('catacombs/state/'), this.fetchCards()]);
      const quantities = new Map(asArray(catState?.scrolls).map(item => [item.kind, number(item.quantity)]));
      const sorted = [...cards].sort((a, b) => number(b.power ?? b.final_power) - number(a.power ?? a.final_power));
      const operations = [];
      const broken = sorted.find(card => card.is_broken);
      if (broken && number(quantities.get('resurrect')) > 0) operations.push({ kind: 'resurrect', card: broken });
      const enhance = sorted.find(card => card.is_awakened && !card.is_broken && number(card.enhancement) >= 30 && number(card.enhancement) < number(card.enhance_cap, 30));
      if (enhance && number(quantities.get('enhance')) > 0) operations.push({ kind: 'enhance', card: enhance });
      const cap = sorted.find(card => card.is_awakened && !card.is_broken && number(card.enhancement) >= number(card.enhance_cap, 30) && number(card.enhance_cap, 30) < 50);
      if (cap && number(quantities.get('cap_raise')) > 0) operations.push({ kind: 'cap-raise', apiKind: 'cap_raise', card: cap });
      let used = 0;
      for (const operation of operations) {
        const apiName = operation.kind === 'cap-raise' ? 'cap-raise' : operation.kind;
        const inventoryKind = operation.apiKind || operation.kind;
        await this.action({
          key: `scroll:${operation.kind}:${operation.card.id}:${this.now()}`,
          kind: `scroll-${operation.kind}`,
          path: `catacombs/scrolls/${apiName}/`,
          body: { inventory_card_id: operation.card.id },
          before: { quantity: number(quantities.get(inventoryKind)) },
          meta: { kind: inventoryKind, cardId: operation.card.id }
        });
        used += 1;
        await this.sleep(config.requestDelayMs);
      }
      if (used) await this.mutate(state => { state.metrics.scrollsUsed += used; return state; });
      return { used };
    }

    async readSnapshot() {
      const [profile, squad, locations, daily, rewards, catacombs, potions] = await Promise.all([
        this.get('profile/'),
        this.get('squad/'),
        this.get('locations/'),
        this.get('daily/'),
        this.get('rewards/').catch(() => null),
        this.get('catacombs/state/').catch(() => null),
        this.get('potions/').catch(() => null)
      ]);
      const locationItems = asArray(locations);
      const dailyItems = asArray(daily);
      return {
        at: this.now(),
        profile: {
          energy: number(profile?.energy_current),
          energyMax: number(profile?.energy_max),
          awakeningEnergy: number(profile?.awakening_energy),
          rerollEnergy: number(profile?.full_reroll_energy),
          glory: number(profile?.glory_points),
          league: profile?.league ?? null,
          pvpCooldown: number(profile?.pvp_cooldown_seconds)
        },
        squad: { power: number(squad?.squad_power), filled: (squad?.slot_ids || []).filter(Boolean).length },
        locations: { total: locationItems.length, cleared: locationItems.filter(item => item.cleared).length },
        daily: { total: dailyItems.length, claimed: dailyItems.filter(item => item.is_claimed).length, ready: dailyItems.filter(item => !item.is_claimed && number(item.progress) >= number(item.target_value)).length },
        catacombs: catacombs ? { unlocked: catacombs.unlocked ?? catacombs.is_unlocked ?? true, pendingMiniGame: Boolean(this.pendingMiniGame(catacombs)), scrolls: clone(catacombs.scrolls || []) } : null,
        potions: asArray(potions).reduce((sum, item) => sum + this.potionQuantity(item), 0),
        rewardsLoaded: Boolean(rewards)
      };
    }

    async smoke() {
      const snapshot = await this.readSnapshot();
      await this.mutate(state => {
        state.snapshot = snapshot;
        state.lastError = '';
        state.pauseReason = '';
        state.journal.unshift({ time: this.now(), level: 'info', message: 'GET smoke-test Murim API пройден' });
        return state;
      });
      return snapshot;
    }

    async run(options = {}) {
      if (this.runningPromise) return this.runningPromise;
      this.runningPromise = this.runInternal(options).finally(() => { this.runningPromise = null; });
      return this.runningPromise;
    }

    async runInternal(options = {}) {
      let state = await this.readState();
      const config = normalizeConfig({ ...state.config, ...(options.config || {}) });
      const forced = Boolean(options.force);
      if (!forced && !config.enabled) return { skipped: 'disabled' };
      if (state.lease && number(state.lease.expiresAt) > this.now()) return { skipped: 'leased' };
      const leaseId = `${this.now().toString(36)}-${Math.floor(this.random() * 1e9).toString(36)}`;
      state.status = 'running';
      state.stopRequested = false;
      state.pauseReason = '';
      state.lastError = '';
      state.lastRunAt = this.now();
      state.lease = { id: leaseId, expiresAt: this.now() + 3 * 60_000 };
      await this.writeState(state);
      const summary = {};
      try {
        await this.recoverPending();
        const modes = options.modes || {};
        const hasExplicitModes = Object.keys(modes).length > 0;
        const active = key => forced ? (hasExplicitModes ? modes[key] === true : true) : config[key];
        if (active('autoSquad') && !(await this.shouldStop())) summary.squad = await this.optimizeSquad(config);
        if (active('autoRaid') && active('autoPotions') && !(await this.shouldStop())) summary.potion = await this.usePotion(config);
        if (active('autoRaid') && !(await this.shouldStop())) summary.raids = await this.runRaids(config);
        if (active('autoCatacombs') && !(await this.shouldStop())) summary.catacombs = await this.runCatacombs(config);
        if (active('autoScrolls') && !(await this.shouldStop())) summary.scrolls = await this.useScrolls(config);
        if (active('autoPvp') && !(await this.shouldStop())) summary.pvp = await this.runPvp(config);
        if (active('autoDaily') && !(await this.shouldStop())) {
          const current = await this.readState();
          if (forced || this.now() - current.dailyClaimCheckAt >= CALENDAR_PERIOD_MINUTES * 60_000) {
            await this.mutate(next => { next.dailyClaimCheckAt = this.now(); return next; });
            summary.daily = await this.claimAllDailyRewards(config, false);
          }
        }
        if (!(await this.shouldStop())) summary.snapshot = await this.readSnapshot();
        await this.mutate(next => {
          next.status = next.pauseReason ? 'paused' : 'idle';
          next.lease = null;
          next.stopRequested = false;
          next.lastSuccessAt = this.now();
          next.metrics.cycles += 1;
          if (summary.snapshot) next.snapshot = summary.snapshot;
          next.journal.unshift({ time: this.now(), level: 'info', message: 'Цикл Murim завершён', details: summary });
          return next;
        });
        return summary;
      } catch (error) {
        const info = errorInfo(error);
        await this.mutate(next => {
          next.status = info.status === 401 || info.status === 403 ? 'auth-required' : 'error';
          next.pauseReason = info.status === 401 || info.status === 403 ? 'Нужно заново войти в ReManga' : next.pauseReason;
          next.lastError = info.message;
          next.lease = null;
          next.stopRequested = false;
          next.journal.unshift({ time: this.now(), level: 'error', message: info.message, details: info });
          return next;
        });
        throw error;
      }
    }
  }

  function createChromeStorage(chromeApi) {
    return {
      async get() {
        const data = await chromeApi.storage.local.get(STORE_KEY);
        return data[STORE_KEY] || {};
      },
      async set(value) {
        await chromeApi.storage.local.set({ [STORE_KEY]: value });
      }
    };
  }

  function queryString(query) {
    if (!query) return '';
    const params = new URLSearchParams();
    for (const [key, value] of Object.entries(query)) {
      if (value != null && value !== '') params.set(key, String(value));
    }
    const text = params.toString();
    return text ? `?${text}` : '';
  }

  function extractMessage(payload, fallback) {
    if (typeof payload === 'string' && payload.trim()) return payload.trim().slice(0, 500);
    if (typeof payload?.detail === 'string') return payload.detail;
    if (typeof payload?.detail?.message === 'string') return payload.detail.message;
    if (Array.isArray(payload?.detail)) {
      const message = payload.detail.map(item => item?.message || item).filter(Boolean).join('; ');
      if (message) return String(message).slice(0, 500);
    }
    if (payload?.detail && typeof payload.detail === 'object') {
      const message = Object.values(payload.detail).flat().map(item => item?.message || item).filter(Boolean).join('; ');
      if (message) return String(message).slice(0, 500);
    }
    if (typeof payload?.message === 'string') return payload.message;
    return fallback;
  }

  function createChromeRequest(chromeApi, apiLayer, getConfig) {
    return async (path, options = {}) => {
      const method = String(options.method || 'GET').toUpperCase();
      const config = normalizeConfig(await getConfig());
      const base = String(options.base || API_BASE);
      const url = `${base}${route(path)}${queryString(options.query)}`;
      const attempts = method === 'GET' ? 3 : 1;
      let lastError = null;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), config.requestTimeoutMs);
        try {
          const response = await apiLayer.fetch(url, {
            method,
            credentials: 'include',
            headers: {
              Accept: 'application/json, text/plain, */*',
              ...(options.body != null ? { 'Content-Type': 'application/json' } : {})
            },
            body: options.body != null ? JSON.stringify(options.body) : undefined,
            signal: controller.signal
          }, { siteOrigin: 'https://remanga.org' });
          const text = await response.text();
          let payload = text;
          try { payload = text ? JSON.parse(text) : null; } catch (_error) {}
          if (!response.ok) {
            const error = new Error(extractMessage(payload, `Murim API HTTP ${response.status}`));
            error.status = response.status;
            error.payload = payload;
            const retryAfter = number(response.headers.get('retry-after')) * 1000;
            if (method === 'GET' && attempt + 1 < attempts && [429, 502, 503, 504].includes(response.status)) {
              await wait(retryAfter || (700 * (2 ** attempt) + Math.floor(Math.random() * 250)));
              continue;
            }
            throw error;
          }
          return payload;
        } catch (error) {
          lastError = error;
          if (controller.signal.aborted) {
            lastError = new Error(`Murim API timeout after ${config.requestTimeoutMs / 1000}s`);
            lastError.status = 0;
            lastError.code = 'timeout';
          }
          if (method !== 'GET' || attempt + 1 >= attempts) throw lastError;
          await wait(700 * (2 ** attempt) + Math.floor(Math.random() * 250));
        } finally {
          clearTimeout(timeoutId);
        }
      }
      throw lastError || new Error('Murim API request failed');
    };
  }

  function installChromeBridge(chromeApi, apiLayer) {
    if (!chromeApi?.runtime?.id || !apiLayer?.fetch) return null;
    const storage = createChromeStorage(chromeApi);
    let engine;
    const request = createChromeRequest(chromeApi, apiLayer, async () => (await engine.readState()).config);
    engine = new MurimEngine({ request, storage });

    const syncConfig = async config => {
      try { await chromeApi.storage.sync.set({ [SYNC_KEY]: normalizeConfig(config) }); } catch (_error) {}
    };
    const restoreConfig = async () => {
      try {
        const [localData, synced, legacy] = await Promise.all([
          chromeApi.storage.local.get(STORE_KEY),
          chromeApi.storage.sync.get(SYNC_KEY),
          chromeApi.storage.local.get('remanga-helper-state')
        ]);
        const localRaw = localData[STORE_KEY] || null;
        const localConfig = localRaw?.config || null;
        const legacySettings = legacy['remanga-helper-state']?.settings || {};
        const legacyPatch = {};
      if (typeof legacySettings.murimDailyAuto === 'boolean') legacyPatch.autoDaily = legacySettings.murimDailyAuto;
        if (typeof legacySettings.murimRaidAuto === 'boolean') legacyPatch.autoRaid = legacySettings.murimRaidAuto;
        if (typeof legacySettings.murimPvp === 'boolean') legacyPatch.autoPvp = legacySettings.murimPvp;
        if (typeof legacySettings.murimCatacombsAuto === 'boolean') legacyPatch.autoCatacombs = legacySettings.murimCatacombsAuto;
        if (typeof legacySettings.murimPotionsAuto === 'boolean') legacyPatch.autoPotions = legacySettings.murimPotionsAuto;
        if (typeof legacySettings.murimScrollsAuto === 'boolean') legacyPatch.autoScrolls = legacySettings.murimScrollsAuto;
        if (legacySettings.murimRaidMode) legacyPatch.raidMode = legacySettings.murimRaidMode;
        if (Object.entries(legacyPatch).some(([key, value]) => key.startsWith('auto') && key !== 'autoDaily' && value === true)
          || legacyPatch.autoDaily === true) legacyPatch.enabled = true;
        // On a clean install sync is the source of truth. Once a local v2
        // checkpoint exists, local settings win so a delayed sync write can
        // never roll an active worker back.
        const syncedConfig = synced[SYNC_KEY] || null;
        // Legacy values are migration-only. In particular, background.js
        // creates disabled legacy defaults on every fresh install; allowing
        // those defaults to override sync would silently disable automation
        // after Windows/Edge or extension reinstallation.
        const sourceConfig = localConfig || syncedConfig || legacyPatch;
        const merged = normalizeConfig(sourceConfig);
        // The old default (1 minute) was never exposed as a user preference.
        // Migrate that default, but preserve any explicitly customized interval.
        if (Number(sourceConfig?.alarmPeriodMinutes) === 1) merged.alarmPeriodMinutes = 0.5;
        await engine.configure(merged);
        return merged;
      } catch (_error) {
        return (await engine.readState()).config;
      }
    };
    const schedulePvp = async config => {
      const state = await engine.readState();
      const when = number(state.nextPvpAt);
      if (!config.enabled || !config.autoPvp || when <= Date.now()) {
        await chromeApi.alarms.clear(PVP_ALARM_NAME);
        return 0;
      }
      chromeApi.alarms.create(PVP_ALARM_NAME, { when: Math.max(Date.now() + 1000, when) });
      return when;
    };
    let calendarCheckPromise = null;
    const scheduleCalendar = async (config, runIfDue = false) => {
      const now = Date.now();
      const day = murimCalendarDayKey(now);
      const state = await engine.readState();
      if (!config.enabled || !config.autoDaily) {
        await chromeApi.alarms.clear(CALENDAR_ALARM_NAME);
        await chromeApi.alarms.clear(CALENDAR_RESET_ALARM_NAME);
        return { day, active: false };
      }
      const boundary = nextMurimCalendarBoundaryMs(now);
      const todayBoundary = murimCalendarBoundaryForDay(day);
      if (state.giftCalendarDoneDay === day) {
        await chromeApi.alarms.clear(CALENDAR_ALARM_NAME);
        chromeApi.alarms.create(CALENDAR_RESET_ALARM_NAME, { when: Math.max(now + 1000, boundary) });
        return { day, done: true, nextAt: boundary };
      }
      await chromeApi.alarms.clear(CALENDAR_RESET_ALARM_NAME);
      if (now < todayBoundary) {
        await chromeApi.alarms.clear(CALENDAR_ALARM_NAME);
        chromeApi.alarms.create(CALENDAR_RESET_ALARM_NAME, { when: Math.max(now + 1000, boundary) });
        return { day, waitingForBoundary: true, nextAt: boundary };
      }
      chromeApi.alarms.create(CALENDAR_ALARM_NAME, { periodInMinutes: CALENDAR_PERIOD_MINUTES });
      if (runIfDue) await checkCalendarOnce(config, day);
      return { day, checking: true };
    };
    const checkCalendarOnce = async (config, expectedDay = murimCalendarDayKey(Date.now())) => {
      if (calendarCheckPromise) return calendarCheckPromise;
      calendarCheckPromise = (async () => {
        const now = Date.now();
        const day = murimCalendarDayKey(now);
        if (day !== expectedDay || now < murimCalendarBoundaryForDay(day)) return { skipped: 'before-reset' };
        const current = await engine.readState();
        if (!config.enabled || !config.autoDaily || current.giftCalendarDoneDay === day) return { skipped: 'inactive-or-done' };
        const result = await engine.claimGiftCalendar(config);
        if (result.confirmed) await engine.mutate(next => { next.giftCalendarDoneDay = day; return next; });
        return result;
      })().finally(() => { calendarCheckPromise = null; });
      return calendarCheckPromise;
    };
    const schedule = async () => {
      const config = await restoreConfig();
      const dailyOnly = config.autoDaily && !config.autoRaid && !config.autoPvp
        && !config.autoCatacombs && !config.autoPotions && !config.autoScrolls;
      if (config.enabled) chromeApi.alarms.create(ALARM_NAME, {
        periodInMinutes: dailyOnly ? CALENDAR_PERIOD_MINUTES : config.alarmPeriodMinutes
      });
      else await chromeApi.alarms.clear(ALARM_NAME);
      await schedulePvp(config);
      await scheduleCalendar(config);
      return config;
    };
    const runAndSchedule = async options => {
      try {
        return await engine.run(options);
      } finally {
        const state = await engine.readState();
        await schedulePvp(state.config);
      }
    };
    const configure = async patch => {
      const state = await engine.configure(patch);
      await syncConfig(state.config);
      await schedule();
      if (state.config.enabled && patch?.enabled !== false) runAndSchedule().catch(() => {});
      return state;
    };
    const exportConfig = async () => ({ version: STATE_VERSION, exportedAt: Date.now(), config: (await engine.readState()).config });
    const importConfig = async payload => {
      if (!payload || number(payload.version, 0) > STATE_VERSION || !payload.config) throw new Error('Неверный файл настроек Murim');
      return configure(payload.config);
    };

    let ready = Promise.resolve();
    const api = Object.freeze({
      engine,
      status: async () => { await ready; return engine.readState(); },
      runNow: async options => {
        await ready;
        const result = await runAndSchedule({ force: true, ...(options || {}) });
        const state = await engine.readState();
        // Explicit/manual daily runs retain the one-shot calendar collection;
        // background worker cycles never poll the calendar as a side effect.
        if (options?.modes?.autoDaily === true) await checkCalendarOnce({ ...state.config, enabled: true, autoDaily: true });
        await scheduleCalendar(state.config);
        return result;
      },
      configure: async patch => { await ready; return configure(patch); },
      stop: async reason => { await ready; return engine.stop(reason); },
      smoke: async () => { await ready; return engine.smoke(); },
      enhance: async (cardId, options) => { await ready; return engine.enhanceCard(cardId, options); },
      exportConfig: async () => { await ready; return exportConfig(); },
      importConfig: async payload => { await ready; return importConfig(payload); },
      schedule: async () => { await ready; return schedule(); }
    });

    chromeApi.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      const type = String(message?.type || '');
      if (!type.startsWith('smmc_')) return false;
      (async () => {
        if (type === 'smmc_status') return api.status();
        if (type === 'smmc_run') return api.runNow(message.options || {});
        if (type === 'smmc_configure') return api.configure(message.config || {});
        if (type === 'smmc_stop') return api.stop('stopped');
        if (type === 'smmc_smoke') return api.smoke();
        if (type === 'smmc_enhance') return api.enhance(message.cardId, message.options || {});
        if (type === 'smmc_export') return api.exportConfig();
        if (type === 'smmc_import') return api.importConfig(message.payload);
        throw new Error(`Unknown Murim command: ${type}`);
      })().then(data => sendResponse({ ok: true, data })).catch(error => sendResponse({ ok: false, error: errorInfo(error) }));
      return true;
    });
    chromeApi.alarms.onAlarm.addListener(alarm => {
      if (alarm.name === CALENDAR_ALARM_NAME || alarm.name === CALENDAR_RESET_ALARM_NAME) {
        ready.then(async () => {
          const config = await restoreConfig();
          if (alarm.name === CALENDAR_RESET_ALARM_NAME) await scheduleCalendar(config, true);
          else {
            await checkCalendarOnce(config);
            const state = await engine.readState();
            await scheduleCalendar(state.config);
          }
        }).catch(error => { engine.log('error', `Gift calendar check failed: ${errorInfo(error).message}`).catch(() => {}); });
        return;
      }
      if (alarm.name === ALARM_NAME || alarm.name === PVP_ALARM_NAME) ready.then(() => runAndSchedule()).catch(error => {
        engine.log('error', `Background wake failed: ${errorInfo(error).message}`).catch(() => {});
      });
    });
    chromeApi.runtime.onInstalled.addListener(() => ready.then(() => schedule()).catch(() => {}));
    chromeApi.runtime.onStartup.addListener(() => ready.then(() => schedule()).then(async config => {
      await scheduleCalendar(config, true);
      if (config.enabled) runAndSchedule().catch(() => {});
    }).catch(() => {}));
    ready = engine.recoverInterruptedWorker().then(() => schedule());
    ready.catch(() => {});
    return api;
  }

  const exported = {
    API_BASE,
    EVENTS_BASE,
    INVENTORY_CARDS_BASE,
    STORE_KEY,
    SYNC_KEY,
    ALARM_NAME,
    PVP_ALARM_NAME,
    CALENDAR_ALARM_NAME,
    CALENDAR_RESET_ALARM_NAME,
    CALENDAR_PERIOD_MINUTES,
    murimCalendarDayKey,
    nextMurimCalendarBoundaryMs,
    murimCalendarBoundaryForDay,
    DEFAULT_CONFIG,
    normalizeConfig,
    initialState,
    asArray,
    MurimEngine,
    createChromeRequest,
    installChromeBridge
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = exported;
  globalThis.SailorMurimCore = exported;
  if (globalThis.chrome?.runtime?.id && globalThis.ReMangaApi && !globalThis.SailorCityReplacesMurim) {
    globalThis.SailorMurimBackground = installChromeBridge(globalThis.chrome, globalThis.ReMangaApi);
  }
})();

},
"events/city-cards/clock/clock.js": function () {
(() => {
  'use strict';
  function stamp(value) {
    if(typeof value==='number')return value;
    if(!value||typeof value!=='string')return NaN;
    const text=value.trim().replace(' ','T');
    return Date.parse(/(?:Z|[+-]\d{2}:?\d{2})$/i.test(text)?text:text+'+03:00');
  }
  function format(value) {
    const at=stamp(value);
    return Number.isFinite(at)?new Date(at).toLocaleString('ru-RU',{timeZone:'Europe/Moscow',day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit'})+' МСК':'—';
  }
  const exported={stamp,format};
  globalThis.SailorCityClock=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();

},
"events/city-cards/summon/policy.js": function () {
(() => {
  'use strict';
  const list=x=>Array.isArray(x)?x:Array.isArray(x?.results)?x.results:[];
  const num=x=>Number.isFinite(Number(x))?Number(x):0;
  const ranks=['F','E','D','C','B','A','S','RE','EV'];
  const rank=card=>String(card?.rank||'').replace(/^rank_/i,'').toUpperCase();
  function dustPolicy(raw={}) {
    const matrix={};
    for(const r of ranks)for(let star=1;star<=5;star++)if(raw.matrix?.[r]?.[star]===true)(matrix[r]||={})[star]=true;
    return {enabled:raw.enabled===true,matrix};
  }
  function policies(raw={}){const out={};for(const id of Object.keys(raw||{}).slice(0,300))if(/^\d+$/.test(id)&&num(id)>0)out[id]=dustPolicy(raw[id]);return out;}
  function matches(card,policy){return !!policy?.matrix?.[rank(card)]?.[Math.trunc(num(card.potential))];}
  function catalog(groups,shop,owned,balance) {
    const all=new Map();
    const add=deck=>{if(deck?.id&&!all.has(Number(deck.id)))all.set(Number(deck.id),{id:Number(deck.id),name:deck.name||'#'+deck.id,cover:deck.cover?.high||deck.cover?.mid||'',description:deck.description||'',active:deck.is_active!==false,guarantor:deck.guarantor||null,owned:0,gifted:0,price:null,shopId:null,buyable:false});return all.get(Number(deck?.id));};
    for(const world of list(groups))for(const group of list(world.groups))if(group.banner_kind==='deck')for(const deck of list(group.banners))add(deck);
    for(const item of list(shop)){
      const b=add(item.awakened_deck);if(!b)continue;
      b.price=num(item.cost_event_points)>0?num(item.cost_event_points):null;b.shopId=Number(item.id);
      b.buyable=b.active&&b.price!==null&&!item.is_sold_out&&!item.is_expired&&!item.is_not_started;
    }
    for(const item of list(owned)){const b=add(item.awakened_deck);if(b&&!item.is_opened){b.owned++;if(item.deck_type==='free')b.gifted++;}}
    return {banners:[...all.values()].sort((a,b)=>Number(b.buyable)-Number(a.buyable)||a.id-b.id),balance:num(balance?.balance??balance),at:Date.now()};
  }
  function plan(banner,count,balance,reserve=0) {
    if(!banner?.active)throw Error('Эта колода сейчас недоступна для открытия.');
    const owned=Math.max(0,Math.trunc(num(banner.owned))),money=Math.max(0,num(balance)-Math.max(0,num(reserve)));
    const available=owned+(banner.buyable&&banner.price>0?Math.floor(money/banner.price):0);
    const requested=count==='all'?available:Number(count);
    if(!Number.isSafeInteger(requested)||requested<1)throw Error('Нет доступных открытий.');
    if(requested>available)throw Error(`Доступно ${available} открытий с учётом колод в инвентаре и серебра.`);
    return {count:requested,owned:Math.min(owned,requested),buy:Math.max(0,requested-owned),cost:Math.max(0,requested-owned)*num(banner.price),available};
  }
  function rates(weights){const entries=Object.entries(weights||{}).filter(([key,value])=>/^[1-5]$/.test(key)&&num(value)>=0),total=entries.reduce((sum,[,v])=>sum+num(v),0);return total>0?entries.map(([star,weight])=>({star:Number(star),percent:num(weight)/total*100})):[];}
  function card(row){const c=row.inventory_card||row;return {id:Number(c.id),cardId:Number(c.card_id||c.card?.id||0),rank:rank(c),image:c.cover?.high||c.cover?.mid||c.card?.cover?.high||'',name:String(c.character?.name||c.card?.character?.name||c.name||'').replace(/<[^>]*>/g,'').trim()||`Карта #${c.card_id||c.card?.id||c.id}`,power:num(c.final_power??c.power),potential:num(c.potential),skill_star:num(c.skill_star),dust_value:num(c.dust_value)};}
  const api={list,num,ranks,rank,dustPolicy,policies,matches,catalog,plan,rates,card};
  globalThis.SailorCitySummonModel=api;if(typeof module!=='undefined')module.exports=api;
})();

},
"events/city-cards/automation/policy.js": function () {
(() => {
  'use strict';
  const num=x=>Number.isFinite(Number(x))?Number(x):0;
  function archiveAt(state,now=Date.now()){
    const cfg=state.config||{},a=state.snapshot?.archive;
    if(!cfg.archiveAuto||!a||(num(a.hourly_yield)<=0&&num(a.stored)<=0))return null;
    const interval=Math.max(.25,Math.min(24,num(cfg.archiveIntervalHours)||1))*3600000;
    const observed=num(state.snapshot?.sectionsAt?.archive)||num(state.snapshot?.at)||now,last=num(state.archiveLastCollectedAt),base=Math.max(observed,last),stored=last>observed?0:num(a.stored);
    const due=last>0?last+interval:num(a.hourly_yield)>0?observed+Math.max(0,interval-stored/num(a.hourly_yield)*3600000):now;
    const full=num(a.hourly_yield)>0?base+Math.max(0,(num(a.storage_cap)-stored)/num(a.hourly_yield)*3600000):Infinity;
    return cfg.archiveOnFull!==false?Math.min(due,full):due;
  }
  function archiveDue(state,now=Date.now()){const at=archiveAt(state,now);return at!==null&&at<=now+1500;}
  const api={archiveAt,archiveDue};globalThis.SailorCityAutomation=api;if(typeof module!=='undefined')module.exports=api;
})();

},
"events/city-cards/model.js": function () {
(() => {
  'use strict';
  const array = value => Array.isArray(value) ? value : (Array.isArray(value?.results) ? value.results : []);
  const num = (value, fallback = 0) => Number.isFinite(Number(value)) ? Number(value) : fallback;
  const clock=globalThis.SailorCityClock||(typeof require==='function'?require('./clock/clock.js'):null);
  if(!clock)throw new Error('City Cards clock did not load');
  const stamp=clock.stamp;
  const defaults = Object.freeze({
    enabled: false, collect: true, reading: false, squad: true, raids: false, pvp: false, catacombs: false,
    skipMiniGames: true, potions: false, scrolls: false, workers: false, upgrades: false, dust: false,
    expeditions: false, queueExpeditions: false, laboratory: false, enhance: false, renewLots: false, summon:false,
    energyReserve: 0, silverReserve: 100, maxRaids: 10, catacombStars: 1, raidMode: 'safe',
    maxCatacombs: 3, maxReads: 10, minEnhanceChance: 95, maxEnhances: 3,
    expeditionHours: 1, expeditionCards: 3, minExpeditionChance: 90, expeditionLocation: '',
    laboratoryRecipe: 'forge_basic_rune', maxUpgradeLevel: 2, maxActions: 30, summonBanner:6,maxSummonsPerDay:1,summonMaxPrice:50,
    archiveAuto:true,archiveIntervalHours:1,archiveOnFull:true,calendarAuto:true,automationIntervalMinutes:3,summonBatch:1,summonDustPolicies:{},automationCollapsed:[]
  });
  function config(raw = {}) {
    const value = { ...defaults };
    for (const key of Object.keys(defaults)) if (raw[key] !== undefined) value[key] = raw[key];
    for (const key of Object.keys(defaults)) if (typeof defaults[key] === 'boolean') value[key] = raw[key] === true || (raw[key] === undefined && defaults[key]);
    for (const [key, min, max] of [['energyReserve',0,10000],['silverReserve',0,1e9],['maxRaids',1,30],['catacombStars',1,5],['maxCatacombs',1,10],['maxReads',1,20],['minEnhanceChance',1,100],['maxEnhances',1,10],['expeditionHours',1,24],['expeditionCards',1,5],['minExpeditionChance',1,100],['maxUpgradeLevel',1,5],['maxActions',1,60],['summonBanner',1,100000],['maxSummonsPerDay',1,100],['summonMaxPrice',1,100000]]) value[key] = Math.min(max, Math.max(min, num(value[key], defaults[key])));
    value.raidMode = value.raidMode === 'max' ? 'max' : 'safe';
    value.expeditionLocation = String(value.expeditionLocation || '').slice(0,60);
    value.laboratoryRecipe = String(value.laboratoryRecipe || defaults.laboratoryRecipe).slice(0,80);
    if(raw.archiveAuto===undefined)value.archiveAuto=value.collect;
    if(raw.calendarAuto===undefined)value.calendarAuto=value.collect;
    value.archiveIntervalHours=Math.round(Math.min(24,Math.max(.25,num(value.archiveIntervalHours,1)))*4)/4;
    value.automationIntervalMinutes=Math.trunc(Math.min(60,Math.max(1,num(value.automationIntervalMinutes,3))));
    value.summonBatch=Math.trunc(Math.min(10,Math.max(1,num(value.summonBatch,1))));
    value.summonDustPolicies=(globalThis.SailorCitySummonModel||(typeof require==='function'?require('./summon/policy.js'):null)).policies(raw.summonDustPolicies);
    value.automationCollapsed=[...new Set(array(raw.automationCollapsed).filter(id=>['calendar','archive','buildings','expeditions','battles','rewards','summon'].includes(id)))];
    return value;
  }
  const free = card => card?.is_awakened && !card.is_broken && !card.is_locked && (!card.assignment || card.assignment === 'free');
  const power = card => num(card?.final_power ?? card?.power);
  const day = now => new Date(now + 3 * 3600000).toISOString().slice(0,10);
  const boundary = now => { const key = day(now); const at = Date.parse(`${key}T02:00:00Z`) - 3 * 3600000; return at > now ? at : at + 86400000; };
  const stateKey = id => `sailorm-city-cards:${id}`;
  const exported = { array, num, stamp, defaults, config, free, power, day, boundary, stateKey };
  globalThis.SailorCityModel = exported;
  globalThis.SailorCityFeatures ||= {};
  if (typeof module !== 'undefined') module.exports = exported;
})();

},
"events/city-cards/assignments/policy.js": function () {
(() => {
  'use strict';
  const M=globalThis.SailorCityModel||(typeof require==='function'?require('../model.js'):null);
  const {array,num,free,power}=M;
  const rank=c=>String(c?.rank||'').replace(/^rank_/i,'').toUpperCase();
  const cardId=slot=>Number(slot?.inventory_card_id??slot?.card?.id)||0;
  const slots=(snap,source)=>array(snap?.[source]?.slots||snap?.[source]?.workers);
  const required=['cards','squad','archive','laboratory','expeditions'];
  function assertReady(snap,fields=required) {
    const failed=fields.filter(key=>snap?.errors?.[key]||snap?.[key]==null);
    if(failed.length)throw Error('Подбор карт приостановлен: не обновлены '+failed.join(', ')+'. Повторите загрузку данных.');
    if(!Array.isArray(snap.cards)||!Array.isArray(snap.squad?.slot_ids))throw Error('Подбор карт приостановлен: неизвестный формат инвентаря или отряда.');
    if(!Array.isArray(snap.archive?.slots)||!Array.isArray(snap.laboratory?.workers||snap.laboratory?.slots)||!Array.isArray(snap.expeditions?.slots))throw Error('Подбор карт приостановлен: неизвестный формат рабочих мест или экспедиций.');
    return snap;
  }
  function reserved(snap) {
    const ids=new Set(array(snap.squad?.slot_ids).map(String));
    for(const source of ['archive','laboratory'])for(const slot of slots(snap,source))if(cardId(slot))ids.add(String(cardId(slot)));
    for(const slot of slots(snap,'expeditions'))for(const id of array(slot.run?.inventory_card_ids))ids.add(String(id));
    return ids;
  }
  function availableCards(snap) {
    const used=reserved(snap),seen=new Set();
    return array(snap.cards).filter(c=>{
      if(!Number.isSafeInteger(Number(c.id))||Number(c.id)<=0||seen.has(String(c.id))||!free(c)||used.has(String(c.id)))return false;
      seen.add(String(c.id));return true;
    });
  }
  function archiveYield(card,level=1) {
    if(num(card?.archive_yield)>0)return num(card.archive_yield);
    const weight={F:1,E:1.4,D:1.8,C:2.2,B:2.6,A:3,S:3.4}[rank(card)]||0;
    const enhancement=num(card?.enhancement),mult=enhancement>=36?2:enhancement>=29?1.8:enhancement>=22?1.6:enhancement>=15?1.4:enhancement>=8?1.2:1;
    return Math.round(5*weight*num(card?.potential)*mult*(level>=5?1.25:level>=3?1.1:1));
  }
  const labBonus=card=>({F:2,E:3,D:4,C:5,B:6,A:7,S:8}[rank(card)]||0);
  const advanced=card=>rank(card)==='S'&&card.is_awakened&&num(card.potential)>=3&&num(card.enhancement)>=5;
  function score(card,source,snap,config={},slot=null) {
    if(source==='archive')return [slot&&cardId(slot)===Number(card.id)?num(slot.hourly_yield,archiveYield(card,snap.archive?.level)):archiveYield(card,snap.archive?.level)];
    return [config.laboratoryRecipe==='forge_advanced_rune'?Number(advanced(card)):0,slot&&cardId(slot)===Number(card.id)?num(slot.bonus_pp,labBonus(card)):labBonus(card)];
  }
  function compare(a,b){for(let i=0;i<Math.max(a.length,b.length);i++){const d=num(a[i])-num(b[i]);if(d)return d;}return 0;}
  function chooseWorker(snap,source,slot,config={}) {
    const currentId=cardId(slot),current=array(snap.cards).find(c=>Number(c.id)===currentId)||slot.card;
    if(current?.is_locked)return null;
    const candidates=availableCards(snap).filter(c=>source==='archive'?archiveYield(c,snap.archive?.level)>0:labBonus(c)>0);
    candidates.sort((a,b)=>compare(score(b,source,snap,config),score(a,source,snap,config))||power(a)-power(b)||Number(a.id)-Number(b.id));
    const best=candidates[0];
    if(!best)return null;
    if(currentId&&(!current||compare(score(best,source,snap,config),score(current,source,snap,config,slot))<=0))return null;
    return {card:best,before:current?score(current,source,snap,config,slot):null,after:score(best,source,snap,config)};
  }
  const exported={required,rank,cardId,slots,assertReady,reserved,availableCards,archiveYield,labBonus,advanced,score,compare,chooseWorker};
  globalThis.SailorCityAssignments=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();

},
"events/city-cards/data-loading/loader.js": function () {
(() => {
  'use strict';
  // A rolling pool: a slow request occupies only its own slot.
  async function parallel(items,limit,visit) {
    let next=0;
    const jobs=Array.from({length:Math.min(items.length,limit)},async()=>{
      while(next<items.length){const index=next++;await visit(items[index],index);}
    });
    const results=await Promise.allSettled(jobs);
    const failure=results.find(row=>row.status==='rejected');if(failure)throw failure.reason;
  }
  class ReadQueue {
    constructor(limit=6){this.limit=limit;this.active=0;this.waiting=[];}
    run(job){return new Promise((resolve,reject)=>{this.waiting.push({job,resolve,reject});this.drain();});}
    drain(){while(this.active<this.limit&&this.waiting.length){const item=this.waiting.shift();this.active++;Promise.resolve().then(item.job).then(item.resolve,item.reject).finally(()=>{this.active--;this.drain();});}}
  }
  class Record {
    constructor(storage,key,events){this.storage=storage;this.key=key;this.value={};this.loaded=false;this.loading=null;this.version=0;
      events?.addListener((changes,area)=>{if(area==='local'&&changes[key]){this.version++;this.value=structuredClone(changes[key].newValue||{});this.loaded=true;}});
    }
    async read(){
      if(!this.loaded){
        if(!this.loading){const version=this.version;const job=this.storage.get(this.key).then(data=>{if(this.version===version){this.value=data[this.key]||{};this.loaded=true;}}).finally(()=>{if(this.loading===job)this.loading=null;});this.loading=job;}
        await this.loading;
      }
      return structuredClone(this.value);
    }
    async write(value){const version=this.version;await this.storage.set({[this.key]:value});if(this.version===version){this.value=structuredClone(value);this.loaded=true;}}
  }
  function usable(snapshot) {
    if(!snapshot)return snapshot;
    const copy={...snapshot};
    // Last good values remain visible, but failed fields cannot authorize actions.
    for(const key of Object.keys(copy.errors||{}))delete copy[key];
    return copy;
  }
  const viewFields={overview:['profile','balances','squad','city','daily','archive','laboratory','expeditions'],collect:['daily','archive','laboratory','expeditions'],city:['city','archive','laboratory'],expeditions:['expeditions','expeditionLocations','city'],laboratory:['laboratory','shards','balances'],battles:['profile','squad','catacombs','locations','potions'],inventory:['cards'],equipment:['inventory'],summon:['summonCatalog','balances'],market:['myLots','marketRules'],settings:['city','archive','laboratory','expeditions','expeditionLocations','summonCatalog'],journal:[]};
  const ttl=key=>['expeditionLocations','locations','marketRules','summonShop'].includes(key)?300000:key==='cards'?60000:30000;
  const exported={parallel,ReadQueue,Record,usable,viewFields,ttl};
  globalThis.SailorCityLoading=exported;
  if(typeof module!=='undefined')module.exports=exported;
})();

},
"events/city-cards/data-loading/health.js": function () {
/* Account-scoped data health. Reading this state never polls the site. */
(() => {
  const key = owner => `sailorm-city-cards:${owner}`;
  const threshold = value => [3,5,10].includes(Number(value)) ? Number(value) : 3;
  function update(saved,owner,successes=[],failures={},now=Date.now()) {
    const previous=saved?.owner===owner?saved:{},checks={...previous.checks};
    for(const name of successes)checks[name]={failures:0,successAt:now};
    for(const [name,message] of Object.entries(failures))checks[name]={...checks[name],failures:Math.min(100,(Number(checks[name]?.failures)||0)+1),failedAt:now,message:String(message).slice(0,500)};
    return {owner,checks,updatedAt:now,lastSuccessAt:successes.length?now:previous.lastSuccessAt||0};
  }
  function status(record,limit=3,now=Date.now()) {
    if(record?.snapshot?.joined===false)return {state:'unknown',text:'Город карт: событие недоступно для текущего аккаунта.'};
    const health=record?.dataHealth;
    if(!health||health.owner!==record.owner)return {state:'unknown',text:'Город карт: данные ещё не проверены.'};
    const failures=Object.values(health.checks||{}).filter(c=>c.failures>0),failed=failures.find(c=>c.failures>=threshold(limit));
    if(failed)return {state:'error',text:`Город карт: данные не получены после ${failed.failures} попыток. ${failed.message}`};
    if(failures.length)return {state:'warning',text:`Город карт: временный сбой данных, ожидается повторная проверка (${Math.max(...failures.map(c=>c.failures))}/${threshold(limit)}).`};
    if(!health.lastSuccessAt)return {state:'unknown',text:'Город карт: ожидаю ответ сервера.'};
    if(now-health.lastSuccessAt>300000)return {state:'unknown',text:'Город карт: нет свежей проверки данных за последние 5 минут.'};
    if(record.dataLoading&&!record.snapshot?.at)return {state:'unknown',text:'Город карт: получаю первые данные.'};
    return {state:'ok',text:'Город карт: данные получаются, ошибок загрузки нет.'};
  }
  function createIndicator({getRoot,getSettings,getRoute,storage=chrome.storage.local,events=chrome.storage.onChanged}={}) {
    let owner=0,record=null,generation=0,transportFailures=0,transportMessage='';
    function paint() {
      const node=getRoot()?.querySelector('[data-city-health]');if(!node)return;
      const settings=getSettings()||{};let view=status(record,settings.cityHealthFailureThreshold);
      if(transportFailures>=threshold(settings.cityHealthFailureThreshold))view={state:'error',text:`Город карт: не удалось получить данные расширения после ${transportFailures} попыток. ${transportMessage}`};
      else if(transportFailures&&view.state!=='error')view={state:'warning',text:'Город карт: временно нет ответа расширения, ожидается повторная проверка.'};
      node.hidden=Boolean(settings.hideCityDataHealth||(settings.cityHealthOnlyInCity&&getRoute()!=='city'));
      node.dataset.state=view.state;node.title=view.text;node.setAttribute('aria-label',view.text);node.dataset.uiTooltip=view.text;
    }
    async function account(id) {
      owner=Number(id)||0;record=null;transportFailures=0;transportMessage='';const ticket=++generation;paint();
      if(!owner)return;
      const values=await storage.get(key(owner));if(ticket!==generation)return;
      const next=values[key(owner)];record=next?.owner===owner?next:null;paint();
    }
    events?.addListener((changes,area)=>{
      if(area!=='local')return;
      if(changes['sailorm-city-current-account']){account(changes['sailorm-city-current-account'].newValue).catch(()=>{});return;}
      if(owner&&changes[key(owner)]){generation++;const next=changes[key(owner)].newValue;record=next?.owner===owner?next:null;paint();}
    });
    storage.get('sailorm-city-current-account').then(values=>{if(!generation)return account(values['sailorm-city-current-account']);}).catch(()=>{});
    const timer=setInterval(paint,30000);timer?.unref?.();
    return {paint,report:(id,error)=>{if(Number(id)!==owner||!owner)return;transportFailures=error?transportFailures+1:0;transportMessage=error?String(error):'';paint();},markup:()=>'<button type="button" class="ui-data-health" data-city-health data-state="unknown" aria-label="Город карт: данные ещё не проверены."><i aria-hidden="true"></i></button>'};
  }
  const api={update,status,threshold,createIndicator};globalThis.SailorCityDataHealth=api;
  if(typeof module!=='undefined')module.exports=api;
})();

},
"events/city-cards/battles/feature.js": function () {
(() => {
  'use strict';
  const { array, num } = globalThis.SailorCityModel;
  const Base = globalThis.SailorMurimCore.MurimEngine;
  const Loading=globalThis.SailorCityLoading||(typeof require==='function'?require('../data-loading/loader.js'):null);
  class CityBattleEngine extends Base {
    chooseRaidTarget(locations,energy,config,squadPower=0){
      const chosen=super.chooseRaidTarget(locations,energy,config,squadPower);
      if(chosen){this.lastRaidBlock=null;return chosen;}
      const eligible=locations.filter(location=>this.raidAllowed(location,config,squadPower));
      const preferred=eligible.filter(location=>!location.cleared).sort((a,b)=>num(b.order)-num(a.order))[0]||eligible.filter(location=>location.cleared).sort((a,b)=>num(b.event_points_reward_repeat)/Math.max(1,num(b.energy_cost))-num(a.event_points_reward_repeat)/Math.max(1,num(a.energy_cost))||num(b.order)-num(a.order))[0];
      const next=locations.filter(location=>location.unlocked&&!location.cleared).sort((a,b)=>num(a.order)-num(b.order))[0];
      this.lastRaidBlock={reason:preferred?'energy':'safety',energy,required:preferred?num(preferred.energy_cost)+num(config.minEnergyReserve):0,target:preferred?.name||'',next:next?.name||'',bossPower:num(next?.boss_power),nextAllowed:next?this.raidAllowed(next,config,squadPower):false,forecast:next?.forecast||'',squadPower,mode:config.raidMode};
      return null;
    }
    async fetchCards() {
      for(let attempt=0;attempt<2;attempt++) {
        try {
          const first=await this.get('cards/',{count:100,page:1});
          const pages=[first],expected=first?.count==null?null:Number(first.count);
          if(expected!=null&&(!Number.isSafeInteger(expected)||expected<0||expected>10000))throw new Error('Сервер вернул некорректный размер инвентаря.');
          if(expected!=null&&first.next) {
            const total=Math.ceil(expected/100);
            await Loading.parallel(Array.from({length:Math.max(0,total-1)},(_,i)=>i+2),3,async page=>{pages[page-1]=await this.get('cards/',{count:100,page});});
          }else if(expected==null) {
            for(let page=2;pages.at(-1)?.next&&page<=100;page++)pages.push(await this.get('cards/',{count:100,page}));
          }
          const cards=[],seen=new Set();
          for(let index=0;index<pages.length;index++) {
            const payload=pages[index],rows=array(payload);
            const changed=()=>{const error=new Error('Инвентарь изменился во время загрузки. Повторяю проверку.');error.code='inventory_changed';return error;};
            if(expected!=null&&payload?.count!=null&&Number(payload.count)!==expected)throw changed();
            if(index<pages.length-1&&!payload?.next)throw changed();
            for(const card of rows) {
              if(!card?.id||seen.has(String(card.id)))throw changed();
              seen.add(String(card.id));cards.push(card);
            }
            if(!payload?.next) {
              if(expected!=null&&expected!==cards.length){const error=new Error('Сервер вернул неполный список карт.');error.code='inventory_changed';throw error;}
              return cards;
            }
            if(!rows.length)throw changed();
          }
          throw new Error('Инвентарь превышает предел одной проверки; частичный результат не используется.');
        }catch(error){if(error.code!=='inventory_changed'||attempt===1)throw error;}
      }
      throw new Error('Не удалось проверить весь инвентарь.');
    }
    async recoverPending() {
      const current=await this.readState(),pending=current.pendingAction;
      if(!pending)return {recovered:false};
      const checked=await this.reconcile(pending);
      if(checked.applied){await this.mutate(s=>{s.pendingAction=null;s.metrics.reconciledActions+=1;return s;});return {recovered:true,applied:true};}
      if(['gift-calendar','daily-claim'].includes(pending.kind)) {
        // These are unique reward claims, never purchases or repeatable battles.
        // reconcile() above has just checked the authoritative claimed list.
        await this.mutate(s=>{s.pendingAction=null;return s;});
        return {recovered:true,applied:false};
      }
      return {recovered:false,applied:false};
    }
    validSquadCards(cards) {
      return super.validSquadCards(cards.filter(card => !card.is_locked && !this.placementReserved?.has(String(card.id)) && (!card.assignment || ['free','squad'].includes(card.assignment))).map(card=>({...card,power:globalThis.SailorCityModel.power(card)})));
    }
    arrangeSquad(cards) { return super.arrangeSquad(this.validSquadCards(cards)); }
    pendingMiniGame(state) {
      const attempt = state?.active_attempt || super.pendingMiniGame(state);
      return attempt ? { ...attempt, attempt_id: attempt.attempt_id ?? attempt.id ?? state?.active_attempt_id } : null;
    }
    async reconcile(pending) {
      if(pending.kind==='catacomb-mini-game') {
        const [state,runs]=await Promise.all([this.get('catacombs/state/'),this.get('catacombs/runs/',{count:5,page:1})]);
        const attempt=this.pendingMiniGame(state),newest=array(runs)[0];
        const advanced=!!newest&&String(newest.id??newest.run_id)!==String(pending.before?.runId??'');
        return {applied:advanced&&String(attempt?.attempt_id??'')!==String(pending.meta?.attemptId),details:{attemptId:attempt?.attempt_id||null}};
      }
      return super.reconcile(pending);
    }
    catacombMaxStars(state, level) {
      const cleared = state?.cleared_stars || state?.stars_by_level || {};
      const own = num(cleared[level]);
      return level === 1 || num(cleared[level - 1]) >= 5 ? 5 : own;
    }
    chooseCatacomb(levels, state, profile, cfg) {
      if (state?.unlocked === false) return null;
      for (const item of [...levels].sort((a,b) => b.level-a.level)) {
        const cap = Math.min(cfg.catacombStars, this.catacombMaxStars(state,item.level));
        for (let stars=cap; stars>=1; stars--) {
          const cost = key => typeof item[key] === 'object' ? num(item[key]?.[stars]) : num(item[key]) * stars;
          if (num(profile.energy_current) >= cost('energy_cost') + cfg.minEnergyReserve && num(profile.awakening_energy) >= cost('awakening_energy_cost') && num(profile.full_reroll_energy) >= cost('full_reroll_energy_cost')) return { item, level:item.level, stars };
        }
      }
      return null;
    }
    async resolveMiniGame(attempt, policy, beforeRunId = null) {
      if (policy === 'pause') return super.resolveMiniGame(attempt,policy,beforeRunId);
      const id = attempt?.attempt_id ?? attempt?.id;
      if (!id) return { resolved:false };
      const outcome = policy === 'resolve-win' ? 'won' : 'lost';
      const result = await this.action({key:`city-mini:${id}`,kind:'catacomb-mini-game',path:`catacombs/mini-game/${encodeURIComponent(id)}/resolve/`,body:{outcome,proof:{}},before:{runId:beforeRunId},meta:{attemptId:id,outcome}});
      return { resolved:true,outcome,result };
    }
  }
  async function run(ctx, modes) {
    if(!['squad','potions','raids','catacombs','scrolls','pvp'].some(mode=>modes.has(mode)))return {};
    const cfg = ctx.config;
    const engine = ctx.battle;
    const state = await engine.readState();
    if (state.pendingAction) { await engine.recoverPending(); if ((await engine.readState()).pendingAction) throw new Error('Не подтверждено предыдущее боевое действие. Обновите серверный статус перед продолжением.'); }
    await engine.mutate(s => {s.stopRequested=false; return s;});
    const normalized = globalThis.SailorMurimCore.normalizeConfig({enabled:true, autoSquad:modes.has('squad'),autoDaily:cfg.collect,autoRaid:modes.has('raids'),autoPvp:modes.has('pvp'),autoCatacombs:modes.has('catacombs'),autoPotions:modes.has('potions'),autoScrolls:modes.has('scrolls'),raidMode:cfg.raidMode,maxRaidsPerCycle:cfg.maxRaids,maxCatacombRunsPerCycle:cfg.maxCatacombs,catacombStars:cfg.catacombStars,catacombMiniGamePolicy:cfg.skipMiniGames?'resolve-win':'pause',minEnergyReserve:cfg.energyReserve});
    const result = {};
    for (const [key,method] of [['squad','optimizeSquad'],['potions','usePotion'],['raids','runRaids'],['catacombs','runCatacombs'],['scrolls','useScrolls'],['pvp','runPvp']]) {
      if (!modes.has(key) || await ctx.stopped()) continue;
      if(key==='squad') {
        const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
        const snap=A.assertReady(ctx.squadSnapshot||await (ctx.placements?ctx.placements(A.required):ctx.refresh(true)));
        const current=new Set(array(snap.squad.slot_ids).map(String));
        engine.placementReserved=new Set([...A.reserved(snap)].filter(id=>!current.has(id)));
        try{
          if(!engine.validSquadCards(snap.cards).length)throw new Error('Нет доступных пробуждённых карт с навыком для подбора отряда.');
          result[key]=await engine[method](normalized,snap.cards);
        }finally{engine.placementReserved=null;}
      } else result[key] = await engine[method](normalized);
      if(key==='raids'&&!result[key].won&&!result[key].lost&&engine.lastRaidBlock){
        const details=engine.lastRaidBlock,signature=JSON.stringify(details),saved=await ctx.patch(s=>s);
        if(saved.libraryDiagnostic?.signature!==signature){
          await ctx.patch({libraryDiagnostic:{...details,signature,at:Date.now()}});
          const energy=details.reason==='energy'?`ожидаю энергию — ${details.energy} / ${details.required} для «${details.target}».`:'нет доступных боёв, подходящих под выбранный режим.';
          const safety=details.next&&details.mode==='safe'&&!details.nextAllowed?` Следующая непройденная локация «${details.next}»: сила отряда ${details.squadPower}, босса ${details.bossPower}; для безопасного режима нужна сила от ${Math.ceil(details.bossPower*1.2)}.`:'';
          await ctx.log(`Библиотека миров: ${energy}${safety}`);
        }
      }else{
        if(key==='raids')await ctx.patch({libraryDiagnostic:null});
        await ctx.log(`${key==='raids'?'Библиотека миров':'Бои · '+key}: ${JSON.stringify(result[key])}`);
      }
    }
    return result;
  }
  globalThis.SailorCityFeatures.battles = { CityBattleEngine, run };
  if (typeof module !== 'undefined') module.exports = { CityBattleEngine, run };
})();

},
"events/city-cards/calendar/feature.js": function () {
(() => {
  'use strict';
  const M=globalThis.SailorCityModel;
  const todayBoundary=now=>Date.parse(`${M.day(now)}T02:00:00Z`)-3*3600000;
  function nextCheck(state,now=Date.now()){
    if(!state.config?.calendarAuto)return null;
    const today=M.day(now),boundary=todayBoundary(now);
    if(state.calendarDoneDay===today)return boundary+86400000;
    if(now<boundary)return boundary;
    return state.calendarAttemptDay===today?Math.max(now,state.calendarAttemptAt+180000):now;
  }
  async function run(ctx,manual=false){
    const now=Date.now(),saved=await ctx.patch(s=>s),due=nextCheck(saved,now);
    if(await ctx.stopped()||(!manual&&(due==null||due>now)))return {skipped:true};
    const today=M.day(now);
    await ctx.patch({calendarAttemptDay:today,calendarAttemptAt:now});
    // A previous City stop also stops the shared battle engine. This calendar
    // job has its own checked City stop flag, so release only the old flag.
    await ctx.battle.mutate(s=>({...s,stopRequested:false}));
    const cfg=globalThis.SailorMurimCore.normalizeConfig({enabled:true,autoDaily:true});
    const result=await ctx.battle.claimGiftCalendar(cfg);
    if(result.confirmed){
      await ctx.patch({calendarDoneDay:result.day||today,calendarClaimedAt:Date.now()});
      await ctx.log(`Календарь наград: ${result.claimed?'получено наград — '+result.claimed:'награды за сегодня уже получены'}. Получение подтверждено сервером.`);
    }else await ctx.log(`Календарь наград: получено ${result.claimed}, получение всех доступных наград пока не подтверждено. Проверю повторно через 3 минуты.`,'warn');
    return result;
  }
  globalThis.SailorCityFeatures.calendar={run,nextCheck,todayBoundary};
  if(typeof module!=='undefined')module.exports=globalThis.SailorCityFeatures.calendar;
})();

},
"events/city-cards/collection/feature.js": function () {
(() => {
  'use strict';
  const { array, num, stamp } = globalThis.SailorCityModel;
  const Automation=globalThis.SailorCityAutomation||(typeof require==='function'?require('../automation/policy.js'):null);
  async function archive(ctx,snapshot=null){
    const snap=snapshot||await ctx.refresh(),saved=await ctx.patch(s=>s);
    if(!snap.archive){if(ctx.manualCollection)throw Error('Архив не обновлён. Повторите загрузку данных.');return;}
    if(num(snap.archive.stored)<=0||(!ctx.manualCollection&&!Automation.archiveDue({...saved,snapshot:snap})))return;
    await ctx.action({kind:'archive',path:'city/archive/claim/',probe:{path:'city/archive/',kind:'less',field:'stored',before:num(snap.archive.stored)},label:`Собран архив: ${Math.floor(num(snap.archive.stored))}`});
    await ctx.patch({archiveLastCollectedAt:Date.now()});
  }
  async function expeditions(ctx,snapshot=null){
    const snap=snapshot||await ctx.refresh();
    for(const slot of array(snap.expeditions?.slots)){
      const runs=[...array(slot.uncollected),...(slot.run?.phase==='arrived'?[slot.run]:[])];
      if(!runs.length||await ctx.stopped())continue;
      await ctx.action({kind:'exp-collect',path:`city/expeditions/${slot.position}/collect/`,probe:{path:'city/expeditions/',kind:'exp-collected',position:slot.position,starts:runs.map(r=>r.started_at)},label:`Собрана экспедиция ${slot.position}`});
    }
  }
  async function run(ctx) {
    const cfg = globalThis.SailorMurimCore.normalizeConfig({enabled:true,autoDaily:true});
    const daily=ctx.state.dailyDoneUntil>Date.now()?{claimed:0}:await ctx.battle.claimDaily(cfg);
    if(daily.claimed)await ctx.log(`Получены награды ежедневных заданий: ${daily.claimed}`);
    let snap=await ctx.refresh();
    if(ctx.manualCollection||ctx.config.archiveAuto)await archive(ctx,snap);
    const op=snap.laboratory?.current_operation;
    if(op&&!op.is_claimed&&stamp(op.finishes_at)<=Date.now()) await ctx.action({kind:'lab-claim',path:'city/laboratory/operations/current/claim/',probe:{path:'city/laboratory/',kind:'lab-claimed',id:op.id},label:'Собрана лаборатория'});
    await expeditions(ctx,snap);
    if(!(ctx.state.dailyDoneUntil>Date.now()))await ctx.battle.claimDaily(cfg);
  }
  async function reading(ctx) {
    if(ctx.state.dailyDoneUntil>Date.now())return;
    if(typeof globalThis.SailorCityReadChapter!=='function')throw new Error('Не загружен общий модуль чтения.');
    for(let i=0;i<ctx.config.maxReads&&!await ctx.stopped();i++) {
      const tasks=array(await ctx.get('card-battle/daily/')).filter(t=>t.category==='read_chapters'&&!t.is_claimed&&num(t.progress)<num(t.target_value));
      if(!tasks.length)break;
      const before=Math.max(...tasks.map(t=>num(t.progress)));
      const result=await globalThis.SailorCityReadChapter(ctx.owner);
      if(result?.busy){await ctx.log('Чтение занято ежедневной нормой; задания события проверю после неё.');break;}
      await new Promise(r=>setTimeout(r,1200));
      const after=array(await ctx.get('card-battle/daily/'));
      if(!after.some(t=>tasks.some(old=>old.id===t.id)&&num(t.progress)>before)){await ctx.log('Глава отправлена; сервер ещё не увеличил прогресс. Дополнительное чтение остановлено до проверки.');break;}
      await ctx.log(`Задания чтения: ${Math.max(...after.filter(t=>t.category==='read_chapters').map(t=>num(t.progress)))}`);
    }
  }
  globalThis.SailorCityFeatures.collection={run,reading,archive,expeditions};
})();

},
"events/city-cards/buildings/feature.js": function () {
(() => {
  'use strict';
  const {array,num,free,power}=globalThis.SailorCityModel;
  const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
  function availableCards(snap) {
    return A.availableCards(snap);
  }
  function funds(snap) {
    const values={silver:num(snap.balances?.balance),event_points:num(snap.balances?.balance),dust:num(snap.inventoryDust?.dust??snap.inventoryDust?.balance??snap.city?.dust?.balance),reroll_dust:num(snap.profile?.reroll_dust)};
    for(const s of array(snap.shards)) {values[s.kind]=num(s.quantity);values['shard_'+s.kind]=num(s.quantity);}
    return values;
  }
  async function run(ctx,modes) {
    if(!['workers','upgrades','dust'].some(mode=>modes.has(mode)))return;
    const fresh=async()=>A.assertReady(await (ctx.placements?ctx.placements(A.required):ctx.refresh(true)));
    let snap=modes.has('workers')?await fresh():await ctx.refresh();
    if(modes.has('workers')) {
      let changed=0;
      for(const [type,source] of [[6,'archive'],[8,'laboratory']]) {
        if(source==='laboratory'&&snap.laboratory.current_operation&&!snap.laboratory.current_operation.is_claimed){await ctx.log('Лаборатория: работники сохранены до завершения текущей операции.');continue;}
        const positions=A.slots(snap,source).filter(s=>s.state==='available').sort((a,b)=>num(source==='archive'?a.hourly_yield:a.bonus_pp)-num(source==='archive'?b.hourly_yield:b.bonus_pp)).map(s=>s.position);
        for(const position of positions) {
          if(await ctx.stopped())return;
          const slot=A.slots(snap,source).find(s=>String(s.position)===String(position)&&s.state==='available');
          if(!slot)continue;
          const chosen=A.chooseWorker(snap,source,slot,ctx.config);
          if(!chosen)continue;
          const {card,before,after}=chosen,label=source==='archive'?'Архив':'Лаборатория',unit=source==='archive'?' / ч':' п.п.';
          await ctx.action({kind:'worker',path:`city/buildings/${type}/slots/${slot.position}/`,method:'PUT',body:{inventory_card_id:card.id},probe:{path:`city/${source}/`,kind:'worker',position:slot.position,cardId:card.id},label:`${label}: карта #${card.id}, место ${slot.position} · ${before?before.at(-1):0} → ${after.at(-1)}${unit}`});
          changed++;snap=await fresh();
        }
      }
      await ctx.log(changed?`Подбор работников завершён: улучшено мест — ${changed}.`:'Работники проверены: доступные места уже заняты не хуже свободных карт либо подходящих свободных карт нет.');
    }
    if(modes.has('upgrades')) {
      for(const old of array(snap.city?.buildings).sort((a,b)=>a.building_type-b.building_type)) {
        if(await ctx.stopped())break;
        snap=await ctx.refresh();
        const b=array(snap.city?.buildings).find(x=>x.building_type===old.building_type),next=b?.next_level;
        if(!b?.is_unlocked||!next||num(next.level)>ctx.config.maxUpgradeLevel||b.is_showcase)continue;
        const balance=funds(snap);
        if(!array(next.costs).every(cost=>num(cost.amount)+(cost.currency==='silver'||cost.currency==='event_points'?ctx.config.silverReserve:0)<=num(balance[cost.currency])))continue;
        await ctx.action({kind:'upgrade',path:`city/buildings/${b.building_type}/upgrade/`,probe:{path:'city/',kind:'building',type:b.building_type,level:next.level},label:`Здание ${b.building_type} улучшено до ${next.level}`});
      }
    }
    if(modes.has('dust')) {
      snap=await ctx.refresh();
      const pool=snap.city?.dust, amount=Math.floor(Math.min(num(pool?.storage_cap)-num(pool?.stored),funds(snap).dust));
      if(amount>0)await ctx.action({kind:'dust',path:'city/dust/load/',body:{amount},probe:{path:'city/',kind:'dust',before:num(pool.stored)},label:`Загружена пыль: ${amount}`});
    }
  }
  globalThis.SailorCityFeatures.buildings={run,availableCards,funds};
})();

},
"events/city-cards/laboratory/feature.js": function () {
(() => {
  'use strict';
  async function run(ctx) {
    const lab=await ctx.get('city/laboratory/');
    if(lab.current_operation&&!lab.current_operation.is_claimed)return;
    const recipe=globalThis.SailorCityModel.array(lab.recipes).find(r=>r.type===ctx.config.laboratoryRecipe);
    if(!recipe?.is_available){const why={not_enough_resource:'недостаточно материалов',workers_required:'нужны подходящие работники',artifact_required:'нужно выбрать артефакт',building_level_too_low:'нужен более высокий уровень здания'};await ctx.log(`Лаборатория: рецепт недоступен — ${why[recipe?.block_reason]||recipe?.block_reason||'нет рецепта'}.`);return;}
    // Рецепты с выбором карт/артефакта требуют явного выбора предметов в интерфейсе сайта.
    if(['forge_artifact','disassemble_artifact','recraft_ev_cards'].includes(recipe.type)){await ctx.log('Для этого рецепта сначала выберите расходуемые предметы на сайте.');return;}
    const snap=await ctx.refresh();
    if(globalThis.SailorCityModel.num(snap.balances?.balance)-recipe.silver_cost<ctx.config.silverReserve)return;
    await ctx.action({kind:'lab-start',path:'city/laboratory/operations/',body:{type:recipe.type,quantity:1},probe:{path:'city/laboratory/',kind:'lab-start',type:recipe.type,previousId:lab.current_operation?.id||null},label:`Лаборатория: запущено ${recipe.type}`});
  }
  async function selected(ctx,payload) {
    const type=String(payload.type||'');
    if(!['forge_artifact','disassemble_artifact','recraft_ev_cards'].includes(type))throw new Error('Неизвестный рецепт с выбором предмета.');
    const lab=await ctx.get('city/laboratory/');
    if(lab.current_operation&&!lab.current_operation.is_claimed)throw new Error('Сначала заберите или дождитесь текущей операции.');
    const recipe=globalThis.SailorCityModel.array(lab.recipes).find(r=>r.type===type);
    if(!recipe)throw new Error('Рецепт отсутствует в этом сезоне.');
    const snap=await ctx.refresh();
    if(globalThis.SailorCityModel.num(snap.balances?.balance)-recipe.silver_cost<ctx.config.silverReserve)throw new Error('Не хватает серебра с учётом резерва.');
    const body={type,quantity:1};
    if(type==='recraft_ev_cards') {
      const ids=[...new Set(String(payload.cards||'').split(/[\s,;]+/).map(Number).filter(id=>Number.isInteger(id)&&id>0))];
      const squad=new Set(globalThis.SailorCityModel.array(snap.squad?.slot_ids));
      if(!ids.length||ids.length>20||ids.some(id=>!globalThis.SailorCityModel.array(snap.cards).some(c=>c.id===id&&c.rank==='rank_ev'&&!c.is_locked&&c.assignment==='free'&&!squad.has(id))))throw new Error('Выберите только свободные карты EV из своего аккаунта, вне отряда.');
      body.inventory_card_ids=ids;
    }else {
      const id=Math.trunc(Number(payload.item));
      if(!Number.isInteger(id)||id<=0)throw new Error('Укажите ID своего артефакта.');
      body.artifact_item_id=id;
    }
    await ctx.action({kind:'lab-start',path:'city/laboratory/operations/',body,probe:{path:'city/laboratory/',kind:'lab-start',type,previousId:lab.current_operation?.id||null},label:`Запущен выбранный рецепт ${type}`});
  }
  globalThis.SailorCityFeatures.laboratory={run,selected};
})();

},
"events/city-cards/expeditions/feature.js": function () {
(() => {
  'use strict';
  const {array,num,power}=globalThis.SailorCityModel;
  const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
  async function report(ctx,details,message){
    if(!ctx.patch){await ctx.log(message);return;}
    const key=JSON.stringify(details),saved=await ctx.patch(s=>s);
    if(saved.expeditionDiagnostic?.key===key)return;
    await ctx.patch({expeditionDiagnostic:{...details,key,at:Date.now()}});await ctx.log(message);
  }
  async function run(ctx) {
    const fresh=async()=>A.assertReady(await (ctx.placements?ctx.placements([...A.required,'expeditionLocations','city']):ctx.refresh(true)),[...A.required,'expeditionLocations','city']);
    let snap=await fresh();
    if(snap.expeditions?.is_unlocked===false||snap.expeditions?.stop_reason){await report(ctx,{reason:'locked',detail:snap.expeditions.stop_reason||snap.expeditions.unlock_requirement||'Центр экспедиций закрыт'},`Экспедиции недоступны: ${snap.expeditions.stop_reason||snap.expeditions.unlock_requirement||'откройте Центр экспедиций'}.`);return;}
    const locations=array(snap.expeditionLocations).filter(l=>l.is_unlocked&&(!ctx.config.expeditionLocation||l.code===ctx.config.expeditionLocation)).sort((a,b)=>b.tier-a.tier);
    if(!locations.length){await report(ctx,{reason:'locations',selected:ctx.config.expeditionLocation},'Экспедиции: выбранная локация недоступна. Выберите открытую локацию или автоматический подбор.');return;}
    for(const original of array(snap.expeditions?.slots).filter(s=>s.is_unlocked)) {
      if(await ctx.stopped())break;
      snap=await fresh();
      const slot=array(snap.expeditions?.slots).find(s=>s.position===original.position);
      if(slot?.run) {
        if(ctx.config.queueExpeditions&&slot.run.phase!=='arrived'&&array(slot.queue).length<num(slot.queue_capacity)) {
          const location=locations.find(l=>l.code===slot.run.location_code);
          if(location)await ctx.action({kind:'exp-queue',method:'PUT',path:`city/expeditions/${slot.position}/queue/`,body:{location_code:location.code,hours:Math.min(ctx.config.expeditionHours,location.max_hours||24)},probe:{path:'city/expeditions/',kind:'queue',position:slot.position,before:array(slot.queue).length},label:`Добавлена очередь экспедиции ${slot.position}`});
        }
        continue;
      }
      const cards=A.availableCards(snap).sort((a,b)=>power(b)-power(a)||Number(a.id)-Number(b.id)).slice(0,ctx.config.expeditionCards);
      if(!cards.length){await report(ctx,{reason:'cards',position:slot.position},'Экспедиция: нет свободных карт вне отряда и рабочих мест.');continue;}
      let sent=false,bestChance=-1,bestLocation='',minimumDust=Infinity,hadChance=false;
      for(const location of locations) {
        const body={position:slot.position,location_code:location.code,hours:Math.min(ctx.config.expeditionHours,location.max_hours||24),inventory_card_ids:cards.map(c=>c.id)};
        const preview=await ctx.get('city/expeditions/preview/',{location_code:body.location_code,hours:body.hours,inventory_card_ids:body.inventory_card_ids});
        if(!Number.isFinite(Number(preview?.success_chance_pct))||preview.success_chance_pct==null||!Number.isFinite(Number(preview?.dust_per_hour))||preview.dust_per_hour==null)throw Error('Экспедиция: сервер не вернул шанс или расход пыли. Отправка остановлена до повторной проверки.');
        const chance=num(preview.success_chance_pct),dust=num(preview.dust_per_hour)*body.hours;
        if(chance>bestChance){bestChance=chance;bestLocation=location.name;}
        if(chance<ctx.config.minExpeditionChance)continue;
        hadChance=true;minimumDust=Math.min(minimumDust,dust);
        if(num(snap.city?.dust?.stored)<dust)continue;
        await ctx.action({kind:'exp-send',path:'city/expeditions/send/',body,probe:{path:'city/expeditions/',kind:'exp-run',position:slot.position,code:location.code,ids:body.inventory_card_ids},label:`Отправлена экспедиция ${slot.position}: ${location.name}, ${body.hours} ч · шанс ${preview.success_chance_pct}% · карты ${body.inventory_card_ids.join(', ')}`});
        sent=true;
        if(ctx.patch)await ctx.patch({expeditionDiagnostic:null});
        break;
      }
      if(!sent){
        const details={reason:hadChance?'dust':'chance',position:slot.position,bestChance,requiredChance:ctx.config.minExpeditionChance,cards:cards.length,power:cards.reduce((sum,c)=>sum+power(c),0),hours:ctx.config.expeditionHours};
        if(hadChance){details.requiredDust=minimumDust;details.storedDust=num(snap.city?.dust?.stored);}
        await report(ctx,details,hadChance?`Экспедиция ${slot.position} не отправлена: загружено ${details.storedDust} пыли, требуется минимум ${minimumDust} на выбранный поход.`:`Экспедиция ${slot.position} не отправлена: лучший серверный шанс ${bestChance}% («${bestLocation}»), в настройках минимум ${ctx.config.minExpeditionChance}%. Свободных карт в отряде: ${cards.length}, сила ${details.power}.`);
      }
    }
  }
  async function control(ctx,payload) {
    const position=Math.trunc(Number(payload.position));
    const state=await ctx.get('city/expeditions/'),slot=array(state.slots).find(s=>s.position===position&&s.is_unlocked);
    if(!slot)throw new Error('Этот слот экспедиции недоступен.');
    if(payload.kind==='recall') {
      if(!slot.run||slot.run.phase!=='scouting'){await ctx.log('Отряд уже возвращается или находится дома.');return;}
      await ctx.action({kind:'exp-recall',path:`city/expeditions/${position}/recall/`,probe:{path:'city/expeditions/',kind:'exp-recalled',position,start:slot.run.started_at},label:`Экспедиция ${position} отозвана`});
    }else if(payload.kind==='unqueue') {
      if(!array(slot.queue).length)return;
      await ctx.action({kind:'exp-unqueue',method:'DELETE',path:`city/expeditions/${position}/queue/`,probe:{path:'city/expeditions/',kind:'queue-less',position,before:array(slot.queue).length},label:`Убрана последняя очередь экспедиции ${position}`});
    }else throw new Error('Неизвестное действие экспедиции.');
  }
  globalThis.SailorCityFeatures.expeditions={run,control};
})();

},
"events/city-cards/inventory/feature.js": function () {
(() => {
  'use strict';
  const {array,num,power}=globalThis.SailorCityModel;
  async function card(ctx,kind,id,extra={}) {
    const snap=await ctx.refresh();let owned=array(snap.cards).find(c=>String(c.id)===String(id));
    if(!owned)throw new Error('Карта не принадлежит текущему аккаунту.');
    owned={...owned,...await ctx.get(`/api/v2/inventory/cards/${Number(id)}/`)};
    if(owned.is_locked||!['free','squad','',null,undefined].includes(owned.assignment))throw new Error('Карта занята в другой активности.');
    const types={awaken:'/api/v2/inventory/cards/awaken/',enhance:'/api/v2/inventory/cards/enhance/',reroll:'/api/v2/inventory/cards/reroll/',potential:'/api/v2/inventory/cards/full-reroll/',rune:'city/runes/apply/'};
    if(!types[kind])throw new Error('Неизвестное действие карты.');
    if(kind==='enhance'&&num(owned.next_enhance_chance)<ctx.config.minEnhanceChance)throw new Error('Шанс заточки ниже настроенного минимума.');
    const body={inventory_card_id:Number(id)};
    if(kind==='rune') {if(!['basic','advanced'].includes(extra.rune_kind))throw new Error('Выберите вид руны.');body.rune_kind=extra.rune_kind;}
    return ctx.action({kind:'card',path:types[kind],body,ack:'card',probe:{path:`/api/v2/inventory/cards/${id}/`,kind:'card',before:{enhancement:owned.enhancement,potential:owned.potential,skill_star:owned.skill_star,is_awakened:owned.is_awakened,is_broken:owned.is_broken}},label:`Карта ${id}: ${kind}`});
  }
  async function run(ctx) {
    for(let i=0;i<ctx.config.maxEnhances&&!await ctx.stopped();i++) {
      const snap=await ctx.refresh();
      const reserve=globalThis.SailorCityFeatures.buildings.funds(snap).silver-ctx.config.silverReserve;
      const chosen=array(snap.cards).filter(c=>c.is_awakened&&!c.is_broken&&!c.is_locked&&['free','squad',null,undefined].includes(c.assignment)&&num(c.next_enhance_chance)>=ctx.config.minEnhanceChance&&num(c.next_enhance_cost)>0&&num(c.next_enhance_cost)<=reserve).sort((a,b)=>power(b)-power(a))[0];
      if(!chosen)break;
      const result=await card(ctx,'enhance',chosen.id);
      if(result?.success===false||result?.card?.is_broken)break;
    }
  }
  async function rune(ctx,payload) {
    const id=Math.trunc(Number(payload.id)),snap=await ctx.refresh();
    let owned=array(snap.cards).find(c=>c.id===id&&!c.is_locked&&c.is_awakened&&!c.is_broken);
    if(!owned)throw new Error('Для руны нужна доступная пробуждённая карта текущего аккаунта.');
    owned={...owned,...await ctx.get(`/api/v2/inventory/cards/${id}/`)};
    if(owned.is_locked||owned.is_broken||!owned.is_awakened||!['free','squad',null,undefined].includes(owned.assignment))throw new Error('Карта уже занята или недоступна для руны.');
    const kind=payload.rune_kind;
    if(!['basic','advanced'].includes(kind))throw new Error('Неизвестный вид руны.');
    const target=Math.min(5,Math.max(1,Math.trunc(Number(payload.target_star)||3)));
    const limit=Math.min(20,Math.max(1,Math.trunc(Number(payload.runes_limit)||1)));
    if(num(owned.skill_star)>=target){await ctx.log('Навык уже достиг выбранной звезды.');return;}
    await ctx.action({kind:'card',path:'city/runes/mass-reroll/',body:{inventory_card_id:id,rune_kind:kind,target_star:target,runes_limit:limit},ack:'card',probe:{path:`/api/v2/inventory/cards/${id}/`,kind:'card',before:{skill_star:owned.skill_star}},label:`Руны ${kind}: цель ${target}★, лимит ${limit}, карта ${id}`});
  }
  globalThis.SailorCityFeatures.inventory={run,card,rune};
})();

},
"events/city-cards/market/feature.js": function () {
(() => {
  'use strict';
  const {array,num}=globalThis.SailorCityModel;
  async function run(ctx) {
    const lots=array(await ctx.get('city/market/lots/my/'));
    for(const lot of lots) {
      if(await ctx.stopped())break;
      if(lot.can_renew!==true&&lot.status!=='expired')continue;
      const snap=await ctx.refresh();
      const fee=num(lot.renew_cost??snap.marketRules?.renew_fee??snap.marketRules?.listing_fee,Infinity);
      if(!Number.isFinite(fee)||num(snap.balances?.balance)-fee<ctx.config.silverReserve)continue;
      await ctx.action({kind:'market-renew',path:`city/market/lots/${lot.id}/renew/`,probe:{path:`city/market/lots/${lot.id}/`,kind:'renewed',before:lot.expires_at},label:`Продлён лот ${lot.id}`});
    }
  }
  async function sell(ctx,id,price) {
    const snap=await ctx.refresh();
    const card=array(snap.cards).find(c=>String(c.id)===String(id));
    if(!card||card.is_locked||!['free',null,undefined].includes(card.assignment)||array(snap.squad?.slot_ids).includes(Number(id)))throw new Error('Для продажи нужна свободная карта вне отряда.');
    price=Math.floor(num(price));if(price<=0)throw new Error('Цена должна быть больше нуля.');
    return ctx.action({kind:'market-sell',path:'city/market/lots/',body:{item_type:'card',price,inventory_card_id:Number(id)},ack:'lot',probe:{path:'city/market/lots/my/',kind:'sale',cardId:Number(id),price},label:`Карта ${id} выставлена за ${price} серебра`});
  }
  globalThis.SailorCityFeatures.market={run,sell};
})();

},
"events/city-cards/summon/service.js": function () {
(() => {
  'use strict';
  const {array,num,day}=globalThis.SailorCityModel;
  const P=globalThis.SailorCitySummonModel||(typeof require==='function'?require('./policy.js'):null);
  const ownedPath=owner=>`/api/v2/inventory/decks/awakened/?user_id=${owner}&is_opened=false&count=50`;
  async function pages(ctx,path,query={}){
    const out=[],seen=new Set();
    for(let page=1;page<=1000;page++){
      const data=await ctx.get(path,{...query,page}),rows=array(data);
      if(!Array.isArray(data)&&!Array.isArray(data?.results))throw Error('Неизвестный формат списка колод.');
      for(const row of rows){if(!row.id||seen.has(String(row.id)))throw Error('Список колод изменился во время загрузки. Повторите проверку.');seen.add(String(row.id));out.push(row);}
      if(!data.next)return out;
      if(!rows.length)throw Error('Сервер вернул неполный список колод.');
    }
    throw Error('Список колод не загружен полностью.');
  }
  const owned=ctx=>pages(ctx,'/api/v2/inventory/decks/awakened/',{user_id:ctx.owner,is_opened:false,count:50});
  const stock=(items,id)=>items.filter(x=>Number(x.awakened_deck?.id)===Number(id)&&!x.is_opened).length;
  async function catalog(ctx){
    await ctx.assertOwner?.();
    const [groups,shop,items,balance]=await Promise.all([ctx.get('city/summon/'),pages(ctx,'/api/v2/shop/decks/awakened/',{is_event:true,count:20}),owned(ctx),ctx.get('eventpoint-balance/')]);
    await ctx.assertOwner?.();return {...P.catalog(groups,shop,items,balance),owner:ctx.owner};
  }
  async function details(ctx,id){
    id=Math.trunc(Number(id));if(!(id>0))throw Error('Выберите колоду.');
    const deck=await ctx.get(`/api/v2/shop/decks/awakened/${id}/`);
    await ctx.assertOwner?.();
    if(Number(deck?.id)!==id)throw Error('Сервер вернул другую колоду.');
    return {...deck,fetchedAt:Date.now(),rates:P.rates(deck.guarantor?.potential_weights),skillRates:P.rates(deck.guarantor?.skill_star_weights)};
  }
  async function dust(ctx,receipt,policy){
    const selected=receipt.cards.filter(c=>!receipt.dustedIds.includes(c.id)&&P.matches(c,policy));
    if(!selected.length)return receipt;
    const A=globalThis.SailorCityAssignments||(typeof require==='function'?require('../assignments/policy.js'):null);
    const [squad,archive,laboratory,expeditions]=await Promise.all(['card-battle/squad/','city/archive/','city/laboratory/','city/expeditions/'].map(path=>ctx.get(path)));
    const used=A.reserved(A.assertReady({cards:[],squad,archive,laboratory,expeditions}));
    for(let index=0;index<selected.length;index+=10){
      if(await ctx.stopped())break;
      const safe=[];
      for(const drop of selected.slice(index,index+10)){
        if(used.has(String(drop.id)))continue;
        const fresh=await ctx.get(`/api/v2/inventory/cards/${drop.id}/`);
        if(Number(fresh.id)!==drop.id||fresh.is_locked||fresh.is_broken||fresh.is_favorite||!['free','',null,undefined].includes(fresh.assignment)||!P.matches(fresh,policy))continue;
        safe.push(fresh);
      }
      if(!safe.length)continue;
      const ids=safe.map(c=>Number(c.id)),profile=await ctx.get('card-battle/profile/');
      const result=await ctx.action({kind:'summon-dust',path:'/api/v2/inventory/cards/dust/',body:{inventory_card_ids:ids},ack:'summon-dust',probe:{path:'card-battle/profile/',kind:'summon-dust',ids,before:num(profile.reroll_dust),gain:safe.reduce((s,c)=>s+num(c.dust_value),0)},label:`Призыв: распылено новых карт — ${ids.length}`});
      receipt.dustedIds.push(...result.dusted_ids.map(Number));receipt.dustGained+=num(result.dust_gained);
      await ctx.patch({summonReceipt:{...receipt}});
    }
    return receipt;
  }
  async function open(ctx,payload={},automatic=false){
    const id=Math.trunc(Number(payload.id||ctx.config.summonBanner)),state=await ctx.patch(s=>s),data=await catalog(ctx),banner=data.banners.find(b=>b.id===id);
    const used=state.summonDay===day(Date.now())?num(state.summonCount):0;
    const requested=automatic?Math.min(num(ctx.config.summonBatch)||1,ctx.config.maxSummonsPerDay-used):payload.count;
    if(automatic&&requested<=0){await ctx.log('Дневной предел автоматических призывов достигнут.');return null;}
    const plan=P.plan(banner,requested,data.balance,automatic?ctx.config.silverReserve:0);
    const maxPrice=automatic?ctx.config.summonMaxPrice:Number(payload.maxPrice??banner.price);
    if(plan.buy&&(!banner.buyable||banner.price>maxPrice))throw Error('Цена колоды изменилась или превышает установленный предел. Обновите данные.');
    const receipt={id:`${ctx.owner}:${Date.now()}`,workerSession:ctx.sessionId||'',owner:ctx.owner,bannerId:id,bannerName:banner.name,requested:plan.count,done:0,bought:0,cost:0,cards:[],dustedIds:[],dustGained:0,phase:'opening',startedAt:Date.now()};
    const policy=P.dustPolicy(ctx.config.summonDustPolicies?.[id]);
    await ctx.patch(s=>({...s,summonReceipt:receipt,summonReceipts:s.summonReceipt?[s.summonReceipt,...(s.summonReceipts||[]).filter(r=>r.id!==s.summonReceipt.id)].slice(0,5):s.summonReceipts||[]}));
    try{
      while(receipt.done<plan.count&&!await ctx.stopped()){
        const count=Math.min(10,plan.count-receipt.done),items=await owned(ctx),have=stock(items,id),buy=Math.max(0,count-have);
        if(buy){
          const shop=await pages(ctx,'/api/v2/shop/decks/awakened/',{is_event:true,count:20}),item=shop.find(x=>Number(x.awakened_deck?.id)===id),balance=await ctx.get('eventpoint-balance/');
          if(!item||item.is_sold_out||item.is_expired||item.is_not_started||!item.awakened_deck?.is_active||num(item.cost_event_points)<=0||num(item.cost_event_points)>maxPrice)throw Error('Колода больше не продаётся по выбранной цене.');
          const cost=buy*num(item.cost_event_points);
          if(receipt.cost+cost>plan.cost||num(balance.balance)-cost<(automatic?ctx.config.silverReserve:0))throw Error('Баланс или количество колод изменились. Открытие остановлено; уже полученные карты сохранены.');
          await ctx.action({kind:'summon-buy',path:`/api/v2/shop/buy/${item.id}/`,body:{count:buy,currency:'event_points'},probe:{path:ownedPath(ctx.owner),kind:'summon-stock',owner:ctx.owner,bannerId:id,target:have+buy,direction:'more'},label:`Куплено призывов «${banner.name}»: ${buy} · ${cost} серебра`});
          receipt.cost+=cost;receipt.bought+=buy;await ctx.patch({summonReceipt:{...receipt}});
        }
        const current=stock(await owned(ctx),id);
        if(current<count)throw Error('Недостаточно колод после покупки. Проверьте инвентарь.');
        if(automatic)await ctx.patch({summonDay:day(Date.now()),summonCount:used+receipt.done+count});
        const result=await ctx.action({kind:'summon-open',path:`/api/v2/inventory/decks/awakened/${id}/open/`,body:{count},ack:'cards',expectedCount:count,probe:{path:ownedPath(ctx.owner),kind:'summon-stock',owner:ctx.owner,bannerId:id,target:current-count,direction:'less'},label:`Призыв «${banner.name}»: ${count} карт`});
        const drops=result.map(P.card);if(drops.some(c=>!c.id))throw Error('Ответ открытия не содержит ID полученных карт.');
        receipt.cards.push(...drops);receipt.done+=drops.length;
        await ctx.patch({summonReceipt:{...receipt}});
        if(policy.enabled){
          receipt.dustPhase='running';await ctx.patch({summonReceipt:{...receipt}});
          try{await dust(ctx,receipt,policy);receipt.dustPhase='complete';}
          catch(error){receipt.dustPhase='error';receipt.dustError=String(error.message||error);await ctx.log('Карты получены; распыление не выполнено: '+receipt.dustError,'warn');break;}
        }
      }
      receipt.phase=receipt.done===plan.count?'complete':'stopped';receipt.finishedAt=Date.now();
      await ctx.patch(s=>({...s,summonReceipt:receipt,summonReceipts:[receipt,...(s.summonReceipts||[]).filter(r=>r.id!==receipt.id)].slice(0,5)}));
      await publish(ctx,receipt.bannerId);return receipt;
    }catch(error){receipt.phase='error';receipt.error=String(error.message||error);await ctx.patch({summonReceipt:receipt});throw error;}
  }
  async function run(ctx){
    const s=await ctx.patch(s=>s),receipt=s.summonReceipt;
    if(receipt?.phase==='interrupted'||(['opening','dusting'].includes(receipt?.phase)&&receipt.workerSession&&receipt.workerSession!==ctx.sessionId)){
      if(receipt.phase!=='interrupted')await ctx.patch({summonReceipt:{...receipt,phase:'interrupted'}});
      await ctx.log('Автопризыв приостановлен: проверьте результат прерванного открытия.');return null;
    }
    return open(ctx,{id:ctx.config.summonBanner},true);
  }
  async function publish(ctx,id){
    try{
      const data=await catalog(ctx),detail=id?await details(ctx,id):null;
      await ctx.patch(s=>({...s,summonDetails:detail?{...s.summonDetails,[id]:detail}:s.summonDetails,snapshot:{...s.snapshot,summonCatalog:data,balances:{...s.snapshot?.balances,balance:data.balance},sectionsAt:{...s.snapshot?.sectionsAt,summonCatalog:Date.now(),balances:Date.now()}}}));
    }catch(error){await ctx.log('Карты получены; данные призыва пока не обновлены: '+error.message,'warn');}
  }
  globalThis.SailorCityFeatures.summon={run,open,dust,catalog,details,owned,stock,ownedPath,pages,publish};
})();

},
"events/city-cards/summon/feature.js": function () {
// Compatibility entry used by existing loaders and tests.
if (typeof require === 'function') require('./service.js');

},
"events/city-cards/equipment/feature.js": function () {
(() => {
  'use strict';
  const {array,num,stamp}=globalThis.SailorCityModel;
  async function equip(ctx,payload) {
    const id=Math.trunc(num(payload.id)),item=Math.trunc(num(payload.item)),slot=String(payload.slot||'');
    if(item<=0)throw new Error('Укажите ID предмета из своего инвентаря.');
    if(payload.kind==='card') {
      if(!['attack','defense','soul'].includes(slot))throw new Error('Выберите слот артефакта.');
      const snap=await ctx.refresh();
      if(!array(snap.cards).some(c=>c.id===id&&!c.is_locked))throw new Error('Карта недоступна в текущем аккаунте.');
      await ctx.action({kind:'equip',method:'PUT',path:`city/cards/${id}/artifacts/${slot}/`,body:{artifact_item_id:item},probe:{path:`city/cards/${id}/artifacts/`,kind:'equipped',slot,item},label:`Артефакт ${item} установлен на карту ${id}: ${slot}`});
    }else if(payload.kind==='talisman') {
      if(id<1||id>8)throw new Error('Неизвестное здание.');
      const current=await ctx.get(`city/buildings/${id}/talisman/`);
      if(current.next_change_at&&stamp(current.next_change_at)>Date.now())throw new Error('Смена талисмана пока на кулдауне.');
      const artifact=array(await ctx.get('city/artifacts/')).find(a=>a.artifact_item_id===item&&a.kind==='talisman');
      if(!artifact)throw new Error('Этот предмет не является талисманом здания.');
      await ctx.action({kind:'talisman',method:'PUT',path:`city/buildings/${id}/talisman/`,body:{artifact_item_id:item},probe:{path:`city/buildings/${id}/talisman/`,kind:'talisman',code:artifact.code},label:`Талисман ${artifact.name} установлен в здание ${id}`});
    }else throw new Error('Неизвестное действие снаряжения.');
  }
  globalThis.SailorCityFeatures.equipment={equip};
})();

},
"events/city-cards/worker.js": function () {
(() => {
  'use strict';
  const M=globalThis.SailorCityModel,F=globalThis.SailorCityFeatures;
  const Loading=globalThis.SailorCityLoading||(typeof require==='function'?require('./data-loading/loader.js'):null);
  const Health=globalThis.SailorCityDataHealth||(typeof require==='function'?require('./data-loading/health.js'):null);
  if(!M||!F?.battles?.CityBattleEngine)throw new Error('City Cards: зависимости worker ещё не загрузились.');
  const BASE='https://api.remanga.org/api/v2/events/';
  const ALARM='sailorm-city-cards:';
  const wait=ms=>new Promise(r=>setTimeout(r,ms));
  function message(value,fallback) {
    if(typeof value==='string')return value;
    const preferred=value?.detail?.message||value?.detail||value?.message;
    if(typeof preferred==='string')return preferred;
    const fields=preferred&&typeof preferred==='object'?preferred:value;
    return fields&&typeof fields==='object'?Object.entries(fields).slice(0,6).map(([key,v])=>`${key}: ${Array.isArray(v)?v.join(', '):typeof v==='string'?v:JSON.stringify(v)}`).join('; ')||fallback:fallback;
  }
  async function api(path,{method='GET',body,query}={}) {
    const url=new URL(path.startsWith('/api/')?'https://api.remanga.org'+path:BASE+path);
    for(const [key,value] of Object.entries(query||{}))for(const item of Array.isArray(value)?value:[value])if(item!=null)url.searchParams.append(key,String(item));
    const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),22000);
    try {
      const res=await globalThis.ReMangaApi.fetch(url.href,{method,credentials:'include',headers:{Accept:'application/json',...(body!=null?{'Content-Type':'application/json'}:{})},body:body!=null?JSON.stringify(body):undefined,signal:ctrl.signal},{siteOrigin:'https://remanga.org'});
      const text=await res.text();let data;try{data=text?JSON.parse(text):null;}catch{data=null;}
      if(!res.ok){const e=new Error(String(message(data,`City Cards: HTTP ${res.status}`)));e.status=res.status;throw e;}
      if(data==null&&method==='GET')throw new Error('Сервер вернул ответ без данных.');
      // Покупка колоды возвращает успешный пустой ответ. Сам факт покупки
      // подтверждается отдельным чтением инвентаря, а не наличием JSON в POST.
      return data??{};
    } catch(error) {if(ctrl.signal.aborted){const e=new Error('City Cards: таймаут ответа сервера.');e.status=0;throw e;}throw error;}
    finally{clearTimeout(timer);}
  }
  async function identity(){const user=await api('/api/v2/users/current/');if(!user?.id)throw new Error('Войдите в аккаунт ReManga.');return {id:Number(user.id),username:String(user.username||'')};}
  function trackHealth(state,owner,successes,failures={}) {
    const before=Health.status(state).state,dataHealth=Health.update(state.dataHealth,owner,successes,failures),next={...state,dataHealth};
    const after=Health.status(next).state;
    if(after==='error'&&before!=='error')next.journal=[{time:Date.now(),level:'error',message:'Загрузка данных: несколько попыток завершились ошибкой. '+Object.values(failures).join('; ')},...state.journal].slice(0,120);
    else if(before==='error'&&after==='ok')next.journal=[{time:Date.now(),level:'info',message:'Получение данных Города карт восстановлено.'},...state.journal].slice(0,120);
    return next;
  }
  function initial(owner,raw={}) {const changed=raw.clockVersion!==2;return {...raw,owner,clockVersion:2,dailyDoneUntil:changed?0:M.num(raw.dailyDoneUntil),config:M.config(raw.config),status:raw.status||'idle',journal:Array.isArray(raw.journal)?raw.journal.slice(0,120):[],pending:raw.pending||null,snapshot:raw.snapshot||null,calendarDoneDay:raw.calendarDoneDay||'',nextAt:changed?0:M.num(raw.nextAt),lastError:raw.lastError||'',stopRequested:raw.stopRequested===true};}
  async function confirm(probe,get) {
    if(!probe)return false;
    if(probe.kind==='summon-stock'){
      const items=await F.summon.owned({owner:probe.owner,get}),amount=F.summon.stock(items,probe.bannerId);
      return probe.direction==='more'?amount>=probe.target:amount<=probe.target;
    }
    if(probe.kind==='summon-dust'){
      const profile=await get(probe.path);if(M.num(profile.reroll_dust)<probe.before+probe.gain)return false;
      for(const id of probe.ids){try{await get(`/api/v2/inventory/cards/${id}/`);return false;}catch(error){if(error.status!==404)throw error;}}
      return true;
    }
    const data=await get(probe.path),slot=M.array(data?.slots).find(s=>s.position===probe.position);
    switch(probe.kind) {
      case 'less':return M.num(data?.[probe.field])<probe.before;
      case 'lab-claimed':return !data.current_operation||data.current_operation.id!==probe.id||data.current_operation.is_claimed===true;
      case 'lab-start':return !!data.current_operation&&data.current_operation.id!==probe.previousId&&data.current_operation.type===probe.type;
      case 'exp-collected':return !!slot&&![...M.array(slot.uncollected),...(slot.run?.phase==='arrived'?[slot.run]:[])].some(r=>probe.starts.includes(r.started_at));
      case 'worker':return M.array(data.slots||data.workers).some(s=>String(s.position)===String(probe.position)&&Number(s.inventory_card_id??s.card?.id)===Number(probe.cardId));
      case 'building':return M.array(data.buildings).some(b=>b.building_type===probe.type&&b.level>=probe.level);
      case 'dust':return M.num(data?.dust?.stored)>probe.before;
      case 'exp-run':return !!slot?.run&&slot.run.location_code===probe.code&&probe.ids.every(id=>M.array(slot.run.inventory_card_ids).includes(id));
      case 'queue':return !!slot&&M.array(slot.queue).length>probe.before;
      case 'queue-less':return !!slot&&M.array(slot.queue).length<probe.before;
      case 'exp-recalled':return !!slot&&(!slot.run||slot.run.started_at!==probe.start||['returning','arrived'].includes(slot.run.phase));
      case 'renewed':return M.stamp(data.expires_at)>M.stamp(probe.before);
      case 'sale':return M.array(data).some(l=>Number(l.inventory_card_id??l.card?.id)===probe.cardId&&M.num(l.price)===probe.price);
      case 'card':return Object.entries(probe.before).some(([key,val])=>data[key]!==undefined&&data[key]!==val);
      case 'deck-more':return M.num(data.count,M.array(data).length)>probe.before&&M.array(data).some(d=>Number(d.awakened_deck?.id)===probe.deckId);
      case 'deck-less':return M.num(data.count,M.array(data).length)<probe.before;
      case 'equipped':return M.array(data.placements).some(p=>p.slot===probe.slot&&Number(p.artifact_item_id??p.artifact?.artifact_item_id)===probe.item);
      case 'talisman':return String(data.placement?.artifact_code)===String(probe.code);
      default:return false;
    }
  }
  class CityEngine {
    constructor(owner,{request=api,storage=chrome.storage.local,who=identity}={}) {
      this.owner=owner;this.request=request;this.storage=storage;this.who=who;this.running=null;this.writes=Promise.resolve();this.cacheAt=0;this.counter=0;
      this.sessionId=Date.now().toString(36)+Math.random().toString(36).slice(2);
      this.cardsCache=null;this.cardsPromise=null;this.cardsRevision=0;
      this.dataRevision=0;this.readQueue=new Loading.ReadQueue(6);this.reads=new Map();this.refreshJob=null;this.viewJob=null;
      this.viewJobs=new Map();this.dataLoads=0;this.queuedSquad=false;this.activeMode='';
      this.record=new Loading.Record(storage,M.stateKey(owner),storage===globalThis.chrome?.storage?.local?chrome.storage.onChanged:null);
      const battleKey=M.stateKey(owner)+':battles';
      this.battle=new F.battles.CityBattleEngine({storage:{get:async()=> (await storage.get(battleKey))[battleKey]||{},set:async value=>storage.set({[battleKey]:value})},request:async(path,options={})=>{
        const base=options.base||globalThis.SailorMurimCore.API_BASE;
        const url=new URL(path,base);
        return this.call(url.pathname+url.search,options);
      }});
    }
    async read(){return initial(this.owner,await this.record.read());}
    async patch(patch){const job=this.writes.catch(()=>{}).then(async()=>{const old=await this.read();const next=initial(this.owner,typeof patch==='function'?patch(old):{...old,...patch});await this.record.write(next);return next;});this.writes=job;return job;}
    async log(text,level='info'){return this.patch(s=>({...s,journal:[{time:Date.now(),level,message:String(text)},...s.journal].slice(0,120)}));}
    async recordSchedule(nextAt,archiveAt=null,calendarAt=null){
      const now=Date.now(),key=at=>at?Math.floor(at/60000):0,format=globalThis.SailorCityClock.format;
      return this.patch(s=>{
        const previous=s.scheduleJournal||{},current={next:key(nextAt),archive:key(archiveAt),calendar:key(calendarAt)},entries=[];
        if(current.next!==previous.next){
          if(nextAt)entries.push(`Следующая автоматическая проверка: ${format(nextAt)}`);
          else if(previous.next)entries.push('Автоматизация остановлена: запланированные проверки отменены.');
        }
        if(current.archive!==previous.archive){
          if(archiveAt)entries.push(`Архив: сбор запланирован на ${format(archiveAt)}`);
          else if(previous.archive)entries.push('Архив: запланированный сбор отменён.');
        }
        if(current.calendar!==previous.calendar){
          if(calendarAt)entries.push(`Календарь наград: следующая проверка и сбор — ${format(calendarAt)}`);
          else if(previous.calendar)entries.push('Календарь наград: автоматическая проверка отменена.');
        }
        return {...s,nextAt,scheduleJournal:current,journal:[...entries.map(message=>({time:now,level:'info',message})),...s.journal].slice(0,120)};
      });
    }
    async assertOwner(){const user=await this.who();if(Number(user.id)!==this.owner){const e=new Error('Аккаунт изменился. Действия предыдущего аккаунта остановлены.');e.code='account_changed';throw e;}}
    async stopped(){return (await this.read()).stopRequested;}
    async call(path,options={}) {
      const mutating=options.method&&options.method!=='GET';
      if(mutating){try{await this.assertOwner();if(await this.stopped())throw new Error('Выполнение остановлено.');const manual=this.manualSummonBudget&&/\/api\/v2\/(?:shop\/buy\/\d+\/|inventory\/decks\/awakened\/\d+\/open\/|inventory\/cards\/dust\/)/.test(path);if(++this.counter>M.num((await this.read()).config.maxActions,30)&&!manual)throw new Error('Достигнут предел действий за один цикл. Следующий цикл продолжит работу.');}catch(e){e.notSent=true;throw e;}}
      if(mutating){
        this.dataRevision++;this.cacheAt=0;
        if(/(?:inventory\/cards|inventory\/decks\/awakened|squad\/slot|buildings\/\d+\/(?:slots|talisman)|locations\/\d+\/raid|catacombs\/(?:levels|scrolls)|city\/(?:runes|cards|market\/lots|expeditions))/.test(path)){this.cardsRevision++;await this.patch(s=>({...s,snapshot:s.snapshot?{...s.snapshot,sectionsAt:{...s.snapshot.sectionsAt,cards:0}}:s.snapshot}));}
        return this.request(path,options);
      }
      const key=JSON.stringify([this.dataRevision,path,options.query||null]);
      if(!this.reads.has(key)){
        const job=this.readQueue.run(()=>this.request(path,options)).finally(()=>{if(this.reads.get(key)===job)this.reads.delete(key);});
        this.reads.set(key,job);
      }
      return structuredClone(await this.reads.get(key));
    }
    async loadCards(force=false,retries=1) {
      if(!force&&this.cardsCache?.revision===this.cardsRevision&&Date.now()-this.cardsCache.at<60000)return this.cardsCache.cards;
      const revision=this.cardsRevision;
      if(!this.cardsPromise||this.cardsPromise.revision!==revision) {
        const holder={revision,job:null};
        holder.job=this.battle.fetchCards().then(cards=>{if(this.cardsRevision===revision)this.cardsCache={revision,at:Date.now(),cards};return cards;}).finally(()=>{if(this.cardsPromise===holder)this.cardsPromise=null;});
        this.cardsPromise=holder;
      }
      const cards=await this.cardsPromise.job;
      if(revision!==this.cardsRevision){if(retries>0)return this.loadCards(true,retries-1);throw new Error('Карты изменились во время проверки. Обновите список ещё раз.');}
      return cards;
    }
    async get(path,query){return this.call(path,{method:'GET',query});}
    async recover(){const state=await this.read();if(!state.pending)return true;if(await confirm(state.pending.probe,(path,query)=>this.get(path,query))){
      const op=state.pending;
      await globalThis.ReMangaMutationGuard?.confirmVerified?.({accountId:this.owner,method:op.method||'POST',path:new URL(op.path.startsWith('/api/')?'https://api.remanga.org'+op.path:BASE+op.path).pathname,body:op.body||{}});
      await this.patch({pending:null,lastError:''});await this.log('Предыдущее действие подтверждено на сервере: '+state.pending.label);return true;}return false;}
    async action(op) {
      const previous=(await this.read()).pending;
      if(!(await this.recover()))throw new Error('Результат предыдущего действия ещё не подтверждён. Новые расходы приостановлены.');
      if(previous&&previous.path===op.path&&previous.kind===op.kind&&JSON.stringify(previous.body||{})===JSON.stringify(op.body||{}))return {reconciled:true};
      const pending={...op,startedAt:Date.now()};await this.patch({pending});
      try{
        const result=await this.call(op.path,{method:op.method||'POST',body:op.body||{}});
        if(op.ack==='cards'&&op.expectedCount&&Array.isArray(result)&&(result.length!==op.expectedCount||new Set(result.map(c=>Number(c.inventory_card?.id??c.id))).size!==op.expectedCount))throw Error('Сервер вернул неполный результат призыва. Проверьте инвентарь; повтор не отправлен.');
        let confirmed=op.ack==='card'?Number(result.card?.id??result.id)===Number(op.body.inventory_card_id):op.ack==='lot'?Boolean(result.id||result.lot?.id):op.ack==='cards'?Array.isArray(result)&&result.length>0&&result.every(c=>c.id||c.card?.id||c.inventory_card?.id):op.ack==='summon-dust'?Array.isArray(result.dusted_ids)&&result.dusted_ids.length===op.body.inventory_card_ids.length&&op.body.inventory_card_ids.every(id=>result.dusted_ids.map(Number).includes(Number(id))):false;
        if(!confirmed)confirmed=await confirm(op.probe,(path,query)=>this.get(path,query));
        if(!confirmed){await wait(600);confirmed=await confirm(op.probe,(path,query)=>this.get(path,query));}
        if(!confirmed)throw new Error('Ответ получен, но изменение ещё не подтверждено: '+op.label);
        await this.patch({pending:null});this.cacheAt=0;await this.log(op.label);return result;
      }catch(error){if(error.notSent||(error.status>=400&&error.status<500))await this.patch({pending:null});throw error;}
    }
    async refresh(force=false,checkDaily=false) {
      const saved=await this.read();if(!force&&saved.snapshot&&Date.now()-this.cacheAt<10000)return Loading.usable(saved.snapshot);
      if(this.refreshJob){
        const active=this.refreshJob;await active.promise;
        if(active.revision!==this.dataRevision||(checkDaily&&!active.checkDaily))return this.refresh(true,checkDaily);
        return Loading.usable((await this.read()).snapshot);
      }
      const job={revision:this.dataRevision,checkDaily,promise:null};
      job.promise=this.refreshInner(checkDaily,job.revision).finally(()=>{if(this.refreshJob===job)this.refreshJob=null;});
      this.refreshJob=job;
      const snapshot=await job.promise;
      if(job.revision!==this.dataRevision)return this.refresh(true,checkDaily);
      return Loading.usable(snapshot);
    }
    async refreshInner(checkDaily,revision,fields=null) {
      const saved=await this.read();
      this.dataLoads++;
      await this.patch({dataLoading:true,dataError:''});
      let timer=null,publishing=Promise.resolve(),pending={},errors={},times={};
      const flush=()=>{
        clearTimeout(timer);timer=null;
        const values=pending,failures=errors,sectionTimes=times;pending={};errors={};times={};
        if(!Object.keys(values).length&&!Object.keys(failures).length)return publishing;
        publishing=publishing.then(async()=>{
          await this.assertOwner();if(revision!==this.dataRevision)return;
          await this.patch(s=>{
            if(revision!==this.dataRevision)return s;
            const previous=s.snapshot?.owner===this.owner?s.snapshot:{};
            const nextErrors={...previous.errors,...failures};for(const key of Object.keys(values))delete nextErrors[key];
            return trackHealth({...s,snapshot:{...previous,...values,owner:this.owner,errors:nextErrors,sectionsAt:{...previous.sectionsAt,...sectionTimes}}},this.owner,Object.keys(values),failures);
          });
        });
        // The final await below propagates errors without unhandled rejections.
        publishing.catch(()=>{});return publishing;
      };
      const stage=(key,value,error)=>{
        if(error)errors[key]=String(error.message||error);
        else{pending[key]=value;times[key]=Date.now();}
        if(!timer)timer=setTimeout(flush,120);
      };
      try{
      await this.assertOwner();
      if(!fields||fields.includes('profile')||!saved.snapshot?.joined){
        let profile;try{profile=await this.get('card-battle/profile/');}catch(error){if(error.status!==404)throw error;const snapshot={at:Date.now(),joined:false,owner:this.owner,errors:{}};await this.assertOwner();await this.patch(s=>revision===this.dataRevision?trackHealth({...s,snapshot},this.owner,['connection','profile']):s);return snapshot;}
        stage('profile',profile);stage('joined',true);
      }
      const reads={city:'city/',archive:'city/archive/',laboratory:'city/laboratory/',expeditions:'city/expeditions/',expeditionLocations:'city/expeditions/locations/',squad:'card-battle/squad/',daily:'card-battle/daily/',balances:'eventpoint-balance/',shards:'city/shards/',marketRules:'city/market/rules/',myLots:'city/market/lots/my/',catacombs:'card-battle/catacombs/state/',potions:'card-battle/potions/',inventory:'city/inventory/',locations:'card-battle/locations/',summonShop:'/api/v2/shop/decks/awakened/?is_event=true&count=20'};
      if(fields)for(const key of Object.keys(reads))if(!fields.includes(key))delete reads[key];
      if(fields?.includes('summonCatalog')){try{stage('summonCatalog',await F.summon.catalog(this.context(saved.config)));}catch(error){stage('summonCatalog',null,error);}}
      if(!checkDaily&&M.num(saved.dailyDoneUntil)>Date.now()&&M.array(saved.snapshot?.daily).length&&M.array(saved.snapshot.daily).every(t=>t.is_claimed)){
        if(!fields||fields.includes('daily'))stage('daily',saved.snapshot.daily);delete reads.daily;
      }
      await Promise.all([
        Loading.parallel(Object.entries(reads),5,async([key,path])=>{try{stage(key,await this.get(path));}catch(e){stage(key,null,e);}}),
        (async()=>{if(fields&&!fields.includes('cards'))return;try{stage('cards',await this.loadCards(checkDaily));}catch(e){stage('cards',null,e);}})()
      ]);
      await flush();
      const snapshot=(await this.read()).snapshot||{};
      const daily=M.array(snapshot.daily),resets=daily.map(t=>M.stamp(t.reset_at)).filter(at=>Number.isFinite(at)&&at>Date.now());
      const dailyDoneUntil=!snapshot.errors?.daily&&daily.length&&daily.every(t=>t.is_claimed)&&resets.length===daily.length?Math.min(...resets):0;
      await this.assertOwner();if(revision===this.dataRevision){if(!fields)this.cacheAt=Date.now();await this.patch(s=>revision===this.dataRevision?trackHealth({...s,snapshot:{...s.snapshot,at:Date.now()},dailyDoneUntil},this.owner,['connection']):s);}
      return (await this.read()).snapshot;
      }catch(error){await this.patch(s=>error.code==='account_changed'?{...s,dataError:error.message}:trackHealth({...s,dataError:error.message},this.owner,[],{connection:error.message}));throw error;}
      finally{clearTimeout(timer);await publishing.catch(()=>{});this.dataLoads--;await this.patch({dataLoading:this.dataLoads>0});}
    }
    async placementSnapshot(fields=globalThis.SailorCityAssignments.required) {
      for(let attempt=0;attempt<2;attempt++) {
        const revision=this.dataRevision;
        await this.refreshInner(true,revision,fields);
        if(revision!==this.dataRevision)continue;
        return globalThis.SailorCityAssignments.assertReady(Loading.usable((await this.read()).snapshot),fields.filter(key=>key!=='profile'));
      }
      throw new Error('Данные карт изменились во время подбора. Повторите проверку.');
    }
    async summonInner(payload,dustOnly=false){
      this.counter=0;this.manualSummonBudget=true;
      try{
        await this.assertOwner();
        if(!(await this.recover()))throw Error('Предыдущее действие ещё не подтверждено. Повторное открытие приостановлено.');
        const state=await this.read();await this.patch({status:'running',stopRequested:false,lastError:'',lastRunAt:Date.now()});
        const ctx=this.context(state.config);
        if(dustOnly){
          const receipt=structuredClone(state.summonReceipt);
          if(!receipt||receipt.owner!==this.owner||receipt.id!==payload.receiptId)throw Error('Результат призыва уже изменился. Откройте актуальный список карт.');
          receipt.phase=receipt.done===receipt.requested?'complete':'stopped';receipt.dustPhase='running';delete receipt.dustError;delete receipt.error;await this.patch({summonReceipt:receipt});
          await F.summon.dust(ctx,receipt,globalThis.SailorCitySummonModel.dustPolicy(state.config.summonDustPolicies?.[receipt.bannerId]));
          receipt.dustPhase='complete';await this.patch({summonReceipt:receipt});await F.summon.publish(ctx,receipt.bannerId);
        }else await F.summon.open(ctx,payload,false);
        await this.patch({status:await this.stopped()?'stopped':'idle',lastSuccessAt:Date.now()});
      }catch(error){await this.patch(s=>({...s,status:s.stopRequested?'stopped':'error',lastError:String(error.message||error),...(dustOnly&&s.summonReceipt?.id===payload.receiptId?{summonReceipt:{...s.summonReceipt,dustPhase:'error',dustError:String(error.message||error)}}:{})}));await this.log(error.message,'error');}
      finally{this.manualSummonBudget=false;await this.schedule();}
      return this.read();
    }
    context(config) {
      const self=this;
      return {owner:this.owner,sessionId:this.sessionId,config,battle:this.battle,state:null,assertOwner:()=>self.assertOwner(),get:(p,q)=>self.get(p,q),action:op=>self.action(op),refresh:(force)=>self.refresh(force),placements:fields=>self.placementSnapshot(fields),patch:p=>self.patch(p),log:(m,l)=>self.log(m,l),stopped:()=>self.stopped()};
    }
    async run(mode='configured') {
      if(this.running)return this.running;
      this.activeMode=mode;const job=this.runInner(mode).finally(()=>{if(this.running===job){this.running=null;this.activeMode='';}});this.running=job;return job;
    }
    async requestSquad() {
      if(this.queuedSquad||this.activeMode==='squad')return this.read();
      if(!this.running){this.run('squad').catch(()=>{});await wait(30);return this.read();}
      this.queuedSquad=true;
      const active=this.running,published=this.patch(s=>({...s,squadRun:{workerSession:this.sessionId,status:'queued',startedAt:Date.now(),message:'Подбор начнётся после текущего действия City Cards'}}));
      const job=Promise.resolve(active).catch(()=>{}).then(async()=>{
        await published;
        if(await this.stopped())return this.patch(s=>({...s,squadRun:{...s.squadRun,status:'stopped',finishedAt:Date.now(),message:'Подбор отменён кнопкой остановки'}}));
        this.activeMode='squad';return this.runInner('squad');
      }).catch(async error=>{await this.patch(s=>({...s,squadRun:{...s.squadRun,status:'error',finishedAt:Date.now(),message:error.message}}));}).finally(()=>{this.queuedSquad=false;if(this.running===job){this.running=null;this.activeMode='';}});
      this.running=job;job.catch(()=>{});await published;return this.read();
    }
    async runInner(mode) {
      this.counter=0;await this.assertOwner();const before=await this.read();
      const modes=new Set(mode==='configured'?Object.keys(M.defaults).filter(k=>before.config[k]===true&&k!=='enabled'):[mode]);
      if(mode==='all')for(const key of ['collect','squad',...Object.keys(M.defaults).filter(k=>before.config[k]===true)])modes.add(key);
      await this.patch({status:'running',stopRequested:false,lastError:'',lastRunAt:Date.now(),runMode:mode,...(mode==='squad'?{squadRun:{workerSession:this.sessionId,status:'loading',startedAt:Date.now(),message:'Проверяю карты и их занятость'}}:{})});
      try {
        if(!(await this.recover()))throw new Error('Ожидается серверное подтверждение предыдущего действия; повтор не отправлен.');
        await this.battle.recoverInterruptedWorker();
        await this.battle.recoverPending();
        if(mode==='squad'){
          const snap=await this.placementSnapshot(['profile',...globalThis.SailorCityAssignments.required]);
          if(!snap.joined)throw new Error('Нужно вступить в City Cards.');
          await this.patch(s=>({...s,squadRun:{...s.squadRun,status:'selecting',message:'Подбираю карты и сверяю позиции с сервером'}}));
          const ctx=this.context(before.config);ctx.squadSnapshot=snap;
          const result=(await F.battles.run(ctx,new Set(['squad']))).squad;
          await this.refreshInner(false,this.dataRevision,['squad']);
          const saved=await this.read(),actual=saved.snapshot?.squad;
          const complete=result?.complete&&!saved.snapshot?.errors?.squad&&Array.isArray(actual?.slot_ids)&&result.selected.every((id,index)=>String(actual.slot_ids[index])===String(id));
          if(await this.stopped())throw new Error('Подбор отряда остановлен.');
          if(!complete)throw new Error('Подбор ещё не подтверждён сервером. Проверьте состав отряда.');
          const power=M.num(actual.squad_power),message=result.changed?`Отряд подобран: ${actual.slot_ids.filter(Boolean).length} карт, сила ${power}. Состав подтверждён сервером.`:`Состав уже соответствует подбору. Сила ${power}; изменения не требуются.`;
          await this.patch(s=>({...s,status:'idle',lastSuccessAt:Date.now(),squadRun:{...s.squadRun,status:'complete',finishedAt:Date.now(),message,result:{...result,power}}}));
          await this.log(message);
          return this.read();
        }
        const snap=mode==='calendar'?{joined:true}:mode==='workers'?await this.placementSnapshot(['profile',...globalThis.SailorCityAssignments.required]):await this.refresh(true);if(!snap.joined)throw new Error('Нужно вступить в City Cards.');
        const ctx=this.context(before.config);ctx.state=await this.read();
        ctx.manualCollection=mode==='collect'||mode==='archive';
        if((modes.has('calendarAuto')||modes.has('calendar'))&&!await this.stopped())await F.calendar.run(ctx,mode==='calendar');
        if(modes.has('collect'))await F.collection.run(ctx);
        else if((modes.has('archiveAuto')||modes.has('archive'))&&!await this.stopped())await F.collection.archive(ctx);
        if(modes.has('expeditions')&&!modes.has('collect')&&!await this.stopped())await F.collection.expeditions(ctx);
        if(modes.has('reading')&&!await this.stopped()){await F.collection.reading(ctx);if(!(ctx.state.dailyDoneUntil>Date.now()))this.cardsRevision++;}
        if(modes.has('summon')&&!await this.stopped())await F.summon.run(ctx);
        if(modes.has('enhance')&&!await this.stopped())await F.inventory.run(ctx);
        if(mode!=='calendar')await F.battles.run(ctx,modes);
        if(mode!=='calendar'&&!await this.stopped())await F.buildings.run(ctx,modes);
        if(modes.has('expeditions')&&!await this.stopped())await F.expeditions.run(ctx);
        if(modes.has('laboratory')&&!await this.stopped())await F.laboratory.run(ctx);
        if(modes.has('renewLots')&&!await this.stopped())await F.market.run(ctx);
        if(modes.has('collect')&&!await this.stopped()){ctx.state=await this.read();await F.collection.run(ctx);}
        if(mode==='workers')await this.refreshInner(false,this.dataRevision,['archive','laboratory','squad']);else if(mode!=='calendar')await this.refresh(true);
        await this.patch({status:await this.stopped()?'stopped':'idle',lastSuccessAt:Date.now()});await this.log('Цикл City Cards завершён.');
      }catch(error){const stopped=await this.stopped();await this.patch(s=>({...s,status:stopped?'stopped':'error',lastError:error.message,...(mode==='squad'?{squadRun:{...s.squadRun,status:stopped?'stopped':'error',finishedAt:Date.now(),message:error.message}}:{})}));await this.log(error.message,'error');}
      finally{await this.schedule();}
      return this.read();
    }
    async schedule() {
      const state=await this.read(),now=Date.now(),snap=state.snapshot||{},cfg=state.config;
      if(!cfg.enabled){await chrome.alarms.clear(ALARM+this.owner);await this.recordSchedule(0);return;}
      const times=[M.boundary(now)];
      const future=value=>{const at=M.stamp(value);if(Number.isFinite(at)&&at>now)times.push(at+1500);};
      if(state.pending||state.status==='error')times.push(now+180000);
      if(cfg.collect){
        if(M.array(snap.daily).some(t=>!t.is_claimed&&M.num(t.progress)>=M.num(t.target_value)&&M.num(t.target_value)>0)||['daily','archive','laboratory','expeditions'].some(key=>snap.errors?.[key]))times.push(now+180000);
        for(const t of M.array(snap.daily))future(t.reset_at);
      }
      const calendarAt=F.calendar?.nextCheck(state,now);if(calendarAt!=null)times.push(Math.max(now+30000,calendarAt));
      const archiveAt=globalThis.SailorCityAutomation?.archiveAt(state,now);if(archiveAt!=null)times.push(Math.max(now+30000,archiveAt));
      if(cfg.collect||cfg.laboratory)future(snap.laboratory?.current_operation?.finishes_at);
      if(cfg.collect||cfg.expeditions)for(const slot of M.array(snap.expeditions?.slots)){future(slot.run?.returns_at);future(slot.run?.ends_at);}
      if(cfg.reading&&M.array(snap.daily).some(t=>t.category==='read_chapters'&&!t.is_claimed&&t.progress<t.target_value))times.push(now+180000);
      if(cfg.raids||cfg.catacombs){future(snap.profile?.energy_next_at);future(snap.profile?.energy_full_at);if(state.status==='error')times.push(now+180000);}
      if(cfg.raids&&this.battle.chooseRaidTarget(M.array(snap.locations),M.num(snap.profile?.energy_current),{raidMode:cfg.raidMode,minEnergyReserve:cfg.energyReserve},M.num(snap.squad?.squad_power)))times.push(now+180000);
      if(cfg.pvp&&M.num(snap.squad?.squad_power)>0){const combat=await this.battle.readState();times.push(Math.max(now+35000,M.num(combat.nextPvpAt),now+M.num(snap.profile?.pvp_cooldown_seconds)*1000+2000));}
      const A=globalThis.SailorCityAssignments;
      const unfinished=(cfg.upgrades&&M.array(snap.city?.buildings).some(b=>b.is_unlocked&&b.next_level&&M.num(b.next_level.level)<=cfg.maxUpgradeLevel))
        ||(cfg.expeditions&&M.array(snap.expeditions?.slots).some(s=>s.is_unlocked&&!s.run))
        ||(cfg.laboratory&&!snap.laboratory?.current_operation)
        ||(cfg.workers&&!A.required.some(key=>snap.errors?.[key]||!snap[key])&&['archive','laboratory'].some(source=>A.slots(snap,source).some(slot=>slot.state==='available'&&A.chooseWorker(snap,source,slot,cfg))))
        ||(cfg.summon&&state.summonReceipt?.phase!=='interrupted'&&(state.summonDay!==M.day(now)||M.num(state.summonCount)<cfg.maxSummonsPerDay));
      if(unfinished)times.push(now+cfg.automationIntervalMinutes*60000);
      const nextAt=Math.max(now+30000,Math.min(...times));
      chrome.alarms.create(ALARM+this.owner,{when:nextAt});await this.recordSchedule(nextAt,archiveAt!=null&&!snap.errors?.archive?Math.max(now+30000,archiveAt):null,calendarAt!=null?Math.max(now+30000,calendarAt):null);
    }
    async command(command,payload={},verifiedOwner=null) {
      if(Number(verifiedOwner)!==this.owner)await this.assertOwner();
      const previous=await this.read();
      if(!this.running&&['opening','dusting'].includes(previous.summonReceipt?.phase)&&previous.summonReceipt.workerSession&&previous.summonReceipt.workerSession!==this.sessionId)await this.patch({status:'error',lastError:'Призыв прерван перезапуском расширения. Уже полученные карты сохранены; проверьте результат перед новым открытием.',summonReceipt:{...previous.summonReceipt,phase:'interrupted'}});
      if(!this.running&&((previous.status==='running'&&previous.runMode==='squad')||previous.squadRun?.status==='queued')&&previous.squadRun?.workerSession!==this.sessionId)await this.patch(s=>({...s,status:'error',squadRun:{...s.squadRun,status:'interrupted',message:'Подбор прерван перезапуском расширения. Проверьте состав и запустите подбор снова.'}}));
      if(command==='status'){if(payload.refresh)await this.refresh(true,true);return this.read();}
      if(command==='view'){
        const state=await this.read();
        const wanted=Loading.viewFields[payload.section],fields=wanted?.filter(key=>payload.refresh||state.snapshot?.errors?.[key]||!state.snapshot?.sectionsAt?.[key]||Date.now()-state.snapshot.sectionsAt[key]>Loading.ttl(key));
        const key=payload.section||'all';
        const needed=fields?fields.length>0:payload.refresh||state.dataLoading||!state.snapshot?.at||Date.now()-state.snapshot.at>30000;
        if(needed&&!this.viewJobs.has(key)){
          const load=async()=>{for(let attempt=0;attempt<2;attempt++){const revision=this.dataRevision;if(fields)await this.refreshInner(payload.refresh===true,revision,fields);else await this.refresh(true,payload.refresh===true);if(revision===this.dataRevision)return;}};
          const job=load().catch(()=>{}).finally(()=>{this.viewJobs.delete(key);if(this.viewJob===job)this.viewJob=null;});
          this.viewJobs.set(key,job);this.viewJob=job;
        }
        return {...state,dataLoading:!!(this.viewJobs.size||this.refreshJob)};
      }
      if(command==='configure'){const state=await this.patch(s=>({...s,config:M.config({...s.config,...payload})}));if(Object.keys(payload).every(key=>['automationCollapsed','accountId'].includes(key)))return state;await this.schedule();if(payload.enabled===true)this.run('configured').catch(()=>{});return this.read();}
      if(command==='stop'){await this.patch(s=>({...s,status:'stopping',stopRequested:true,config:{...s.config,enabled:false}}));await this.battle.stop('stopped');await this.schedule();return this.read();}
      if(command==='reconcile'){await this.recover();await this.refresh(true);return this.read();}
      if(command==='run'){
        if(payload.mode==='squad')return this.requestSquad();
        if(this.running){const state=await this.read();if(['running','stopping'].includes(state.status))return state;await this.running;}
        this.run(payload.mode||'configured').catch(()=>{});await wait(30);return this.read();
      }
      if(command==='summon-details'){
        const state=await this.read(),id=Number(payload.id),old=state.summonDetails?.[id];
        if(old&&Date.now()-old.fetchedAt<30000)return state;
        const detail=await F.summon.details(this.context(state.config),id);
        return this.patch(s=>({...s,summonDetails:{...s.summonDetails,[id]:detail}}));
      }
      if(command==='summon-open'||command==='summon-dust'){
        if(this.running)throw Error('Дождитесь завершения текущей операции.');
        const job=this.summonInner(payload,command==='summon-dust').finally(()=>{if(this.running===job)this.running=null;});this.running=job;job.catch(()=>{});await wait(30);return this.read();
      }
      if(this.running)throw new Error('Сначала остановите текущий цикл City Cards.');
      await this.patch({stopRequested:false});this.counter=0;
      if(command==='join'){await this.call('card-battle/join/',{method:'POST',body:{}});await this.refresh(true);return this.read();}
      if(command==='card'){await F.inventory.card(this.context((await this.read()).config),payload.kind,payload.id,payload);await this.refresh(true);return this.read();}
      if(command==='sell'){await F.market.sell(this.context((await this.read()).config),payload.id,payload.price);await this.refresh(true);return this.read();}
      if(command==='equip'){await F.equipment.equip(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='rune'){await F.inventory.rune(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='laboratory-selected'){await F.laboratory.selected(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      if(command==='expedition-control'){await F.expeditions.control(this.context((await this.read()).config),payload);await this.refresh(true);return this.read();}
      throw new Error('Неизвестная команда City Cards.');
    }
  }
  const engines=new Map();
  const engineFor=id=>{if(!engines.has(id))engines.set(id,new CityEngine(id));return engines.get(id);};
  const exported={CityEngine,confirm,initial,api,identity,ALARM};
  globalThis.SailorCityCore=exported;
  if(typeof module!=='undefined')module.exports=exported;
  if(globalThis.chrome?.runtime?.id) {
    let activeOwner=0;
    const activate=async user=>{if(activeOwner!==user.id){activeOwner=user.id;await chrome.storage.local.set({'sailorm-city-current-account':user.id});if(chrome.alarms.getAll)for(const alarm of await chrome.alarms.getAll())if(alarm.name.startsWith(ALARM)&&alarm.name!==ALARM+user.id)await chrome.alarms.clear(alarm.name);}};
    globalThis.SailorCityBackground={handle:async(command,payload)=>{const user=await identity();await activate(user);if(payload?.accountId&&Number(payload.accountId)!==user.id)throw new Error('Аккаунт изменился. Обновите вкладку City Cards перед действием.');const state=await engineFor(user.id).command(command,payload,user.id);return {...state,username:user.username};}};
    chrome.alarms.onAlarm.addListener(alarm=>{if(!alarm.name.startsWith(ALARM))return;const owner=Number(alarm.name.slice(ALARM.length));identity().then(async user=>{if(user.id!==owner){await chrome.alarms.clear(alarm.name);return;}const engine=engineFor(owner);if((await engine.read()).config.enabled)await engine.run();}).catch(()=>{});});
    const startup=async()=>{
      for(const name of ['sailorm-murim-worker','sailorm-murim-pvp-ready','sailorm-murim-calendar-check','sailorm-murim-calendar-next-day','sailorm-murim-auto'])await chrome.alarms.clear(name);
      const user=await identity();await activate(user);
      const engine=engineFor(user.id),state=await engine.read();
      if(state.config.enabled&&(!state.nextAt||state.nextAt<=Date.now()))engine.run().catch(()=>{});
      else await engine.schedule();
    };
    chrome.runtime.onStartup.addListener(()=>startup().catch(()=>{}));
    chrome.runtime.onInstalled.addListener(()=>startup().catch(()=>{}));
    let cookieTimer=null;
    chrome.cookies?.onChanged?.addListener(change=>{
      if(!['auth:token','auth:server-token'].includes(change.cookie?.name)||!String(change.cookie?.domain||'').includes('remanga.org'))return;
      clearTimeout(cookieTimer);cookieTimer=setTimeout(()=>startup().catch(()=>{}),750);
    });
    startup().catch(()=>{});
  }
})();

},
"battlepass-background.js": function () {
const VISIT_TIMEOUT_MS = 25000;
const ACTION_TIMEOUT_MS = 60000;
const DEFAULT_STAY_MS = 5000;
const BATTLEPASS_STATE_CACHE_TTL_MS = 10000;
const REMANGA_TAB_URL_PATTERNS = [
  '*://remanga.org/*',
  '*://*.remanga.org/*',
  '*://xn--80aaig9ahr.xn--c1avg/*',
  '*://*.xn--80aaig9ahr.xn--c1avg/*'
];
const REMANGA_PRIMARY_HOST = 'remanga.org';
const REMANGA_MIRROR_HOST = 'xn--80aaig9ahr.xn--c1avg';

let battlepassStateCache = {
  key: '',
  savedAt: 0,
  data: null
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (message?.type === 'smbp_get_battlepass_state') {
    respondToMessage(sendResponse, 'smbp_get_battlepass_state', message, sender, () => getBattlepassState(message, sender));
    return true;
  }

  if (message?.type === 'smbp_visit_urls') {
    respondToMessage(sendResponse, 'smbp_visit_urls', message, sender, () => visitUrls(message.urls || [], message.delayMs || DEFAULT_STAY_MS, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_inventory_task') {
    respondToMessage(sendResponse, 'smbp_run_inventory_task', message, sender, () => runInventoryTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_ticket_spend_task') {
    respondToMessage(sendResponse, 'smbp_run_ticket_spend_task', message, sender, () => runTicketSpendTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_title_rating_task') {
    respondToMessage(sendResponse, 'smbp_run_title_rating_task', message, sender, () => runTitleRatingTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_comment_vote_task') {
    respondToMessage(sendResponse, 'smbp_run_comment_vote_task', message, sender, () => runCommentVoteTask(message, sender?.tab?.windowId));
    return true;
  }

  if (message?.type === 'smbp_run_remanga_api') {
    respondToMessage(sendResponse, 'smbp_run_remanga_api', message, sender, () => runRemangaApi(message, sender));
    return true;
  }

  if (message?.type === 'smbp_run_profile_context_api') {
    respondToMessage(sendResponse, 'smbp_run_profile_context_api', message, sender, () => runProfileContextApi(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_profile_visit_task') {
    respondToMessage(sendResponse, 'smbp_run_profile_visit_task', message, sender, () => runProfileVisitTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_friend_request_page_task') {
    respondToMessage(sendResponse, 'smbp_run_friend_request_page_task', message, sender, () => runFriendRequestPageTask(message, sender?.tab?.windowId, sender?.tab?.id));
    return true;
  }

  if (message?.type === 'smbp_run_guild_join_task') {
    respondToMessage(sendResponse, 'smbp_run_guild_join_task', message, sender, () => runGuildJoinTask(message, sender?.tab?.windowId));
    return true;
  }

  return undefined;
});

function respondToMessage(sendResponse, type, message, sender, runner) {
  Promise.resolve()
    .then(runner)
    .then(result => sendResponse({ ok: true, ...result }))
    .catch(async error => {
      const errorMessage = error?.message || String(error);
      await recordBackgroundDiagnostic(type, message, sender, errorMessage);
      sendResponse({ ok: false, error: errorMessage });
    });
}

async function visitUrls(urls, stayMs, windowId) {
  let visited = 0;
  for (const url of urls) {
    await visitOne(url, stayMs, windowId);
    visited += 1;
  }
  return { visited };
}

async function visitOne(url, stayMs, windowId) {
  return withTab(url, windowId, async () => {
    await delay(Math.max(Number(stayMs || 0), 0));
    return { visited: true, url };
  });
}

async function runInventoryTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  const mode = message?.mode || 'visit';
  const restoreOriginal = message?.restoreOriginal !== false;
  const restoreItemId = Number(message?.restoreItemId || 0) || null;
  const restoreImage = message?.restoreImage || '';
  const restoreUnequip = Boolean(message?.restoreUnequip);
  const restoreCategoryKey = message?.restoreCategoryKey || '';
  const categoryUrls = message?.categoryUrls && typeof message.categoryUrls === 'object'
    ? message.categoryUrls
    : {};
  const equippedImages = message?.equippedImages && typeof message.equippedImages === 'object'
    ? message.equippedImages
    : {};
  const categoryOrder = Array.isArray(message?.categoryOrder) && message.categoryOrder.length
    ? message.categoryOrder
    : ['wallpapers', 'frames', 'theme'];
  if (!url) throw new Error('Не передан URL инвентаря.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    const tab = await getTabSafe(tabId);
    const siteOrigin = getRemangaSiteContext(tab?.url || url).origin;
    const token = await ReMangaApi.extensionToken(siteOrigin);
    const apiContext = {
      apiOrigin: ReMangaApi.API_ORIGIN,
      authorization: token ? `Bearer ${token}` : ''
    };
    if (mode === 'visit') {
      await waitForInventoryReady(tabId);
      await delay(1200);
      return { mode, visited: true };
    }

    if (mode === 'restore_customization') {
      const categoryKey = restoreCategoryKey || categoryOrder[0] || 'frames';
      const targetUrl = categoryUrls?.[categoryKey] || url;
      const categoryMeta = {
        avatars: { label: 'аватары' },
        wallpapers: { label: 'обои' },
        frames: { label: 'рамки' },
        theme: { label: 'темы' }
      };
      await navigateTab(tabId, targetUrl);
      await waitForInventoryReady(tabId);
      const result = await runScript(tabId, inventoryRestoreScript, [{
        categoryKey,
        categoryLabel: categoryMeta[categoryKey]?.label || categoryKey,
        itemId: restoreItemId,
        expectedImage: restoreImage,
        unequip: restoreUnequip,
        ...apiContext
      }]);
      if (result?.status === 'error' && result?.error) {
        throw new Error(result.error);
      }
      return {
        mode,
        categoryKey,
        ...result
      };
    }

    if (mode !== 'swap_customization') {
      throw new Error(`Неизвестный режим инвентаря: ${mode}`);
    }

    const categoryMeta = {
      avatars: { label: 'аватары' },
      wallpapers: { label: 'обои' },
      frames: { label: 'рамки' },
      theme: { label: 'темы' }
    };
    const attempts = [];

    for (const categoryKey of categoryOrder) {
      const targetUrl = categoryUrls?.[categoryKey] || url;
      if (!targetUrl) continue;

      await navigateTab(tabId, targetUrl);
      await waitForInventoryReady(tabId);
      const categoryLabel = categoryMeta[categoryKey]?.label || categoryKey;
      const result = await runScript(tabId, inventorySwapScript, [{
        categoryKey,
        categoryLabel,
        equippedImage: equippedImages?.[categoryKey] || '',
        restoreOriginal,
        ...apiContext
      }]);
      attempts.push({ categoryKey, ...result });

      if (result?.changed) {
        return {
          mode,
          categoryKey,
          attempts,
          ...result
        };
      }

      if (result?.status === 'error' && result?.error) {
        throw new Error(result.error);
      }
    }

    const attemptedLabels = attempts.length
      ? attempts.map(item => categoryMeta[item.categoryKey]?.label || item.categoryKey).join(', ')
      : 'обои, рамки, темы';
    throw new Error(`Не нашёл другой предмет для смены через инвентарь (${attemptedLabels}).`);
  });
}

async function runTicketSpendTask(message, windowId) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL платной главы.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(tabId, () => {
      const text = document.body?.innerText || '';
      return location.pathname.includes('/manga/') && (
        text.includes('Открыть за 1') ||
        text.includes('Открыть за 1') ||
        text.includes('тикет')
      );
    }, VISIT_TIMEOUT_MS, 'Платная глава не загрузила кнопку открытия за тикет.');

    const started = await runScript(tabId, ticketSpendScript);
    if (!started?.started) {
      throw new Error(started?.error || 'Не удалось нажать открытие главы за тикет.');
    }

    const result = await waitForFunction(tabId, () => {
      const text = document.body?.innerText || '';
      const stillLocked = text.includes('Открыть за 1') && text.toLowerCase().includes('тикет');
      const hasReaderContent = Boolean(
        location.search.includes('page=') ||
        document.querySelector('img[src*="/media/titles/"], img[src*="/media/chapters/"], canvas') ||
        Array.from(document.images || []).some(image => /chapters|titles/i.test(image.src || ''))
      );
      return (!stillLocked || hasReaderContent) ? {
        purchased: true,
        href: location.href,
        text: text.slice(0, 600)
      } : null;
    }, ACTION_TIMEOUT_MS, 'Глава не открылась после нажатия покупки за тикет.');

    return result;
  });
}

function ticketSpendScript() {
  const normalize = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const clickNode = node => {
    node.scrollIntoView?.({ block: 'center', inline: 'center' });
    node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: window }));
    node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: window }));
    node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: window }));
    node.click();
  };

  const allButtons = () => Array.from(document.querySelectorAll('button, [role="button"]'))
    .filter(node => !node.disabled && normalize(node.innerText || node.textContent));

  const findTicketButton = () => {
    const buttons = allButtons();
    return buttons.find(button => normalize(button.innerText || button.textContent).includes('открыть за 1')) ||
      buttons.find(button => {
        const text = normalize(button.innerText || button.textContent);
        return text.includes('тикет') && (text.includes('открыть') || text.includes('купить') || text.includes('получить'));
      });
  };

  const beforeText = document.body?.innerText || '';
  const ticketButton = findTicketButton();
  if (!ticketButton) {
    return {
      started: false,
      error: 'На странице не найдена кнопка открытия главы за 1 тикет.',
      href: location.href,
      text: beforeText.slice(0, 500)
    };
  }

  setTimeout(() => clickNode(ticketButton), 0);
  setTimeout(() => {
    const confirmButton = allButtons().find(button => {
      const text = normalize(button.innerText || button.textContent);
      if (!text) return false;
      if (text.includes('отмена') || text.includes('закрыть')) return false;
      return (
        text.includes('подтверд') ||
        text.includes('купить') ||
        text.includes('открыть за 1') ||
        (text.includes('открыть') && text.includes('тикет'))
      );
    });
    if (confirmButton && confirmButton !== ticketButton) clickNode(confirmButton);
  }, 900);

  return {
    started: true,
    href: location.href,
    clickedText: normalize(ticketButton.innerText || ticketButton.textContent),
    text: beforeText.slice(0, 600)
  };
}

async function withInventoryTab(url, windowId, sourceTabId, runner) {
  const sourceTab = await getTabSafe(sourceTabId);
  const canReuseSourceTab = Boolean(
    sourceTab?.id &&
    typeof sourceTab.url === 'string' &&
    !sourceTab.url.startsWith('edge://') &&
    !sourceTab.url.startsWith('chrome://') &&
    !sourceTab.url.startsWith('devtools://')
  );

  if (!canReuseSourceTab) {
    return withTab(url, windowId, runner);
  }

  const originalUrl = sourceTab.url;
  try {
    await navigateTab(sourceTab.id, url);
    return await runner(sourceTab.id);
  } finally {
    if (originalUrl && originalUrl !== url) {
      try {
        await navigateTab(sourceTab.id, originalUrl);
      } catch (_error) {
        // If the source tab was closed or the restore failed, the task result is still valid.
      }
    }
  }
}

function inventorySwapScript(options = {}) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const apiFetch = (path, init = {}) => {
    if (!globalThis.ReMangaApi) throw new Error('API Helper ещё не загружен во вкладке. Повтори после загрузки страницы.');
    return ReMangaApi.fetch(path, init, { siteOrigin: location.origin });
  };
  const normalize = value => String(value || '')
    .toLowerCase()
    .replace(/\u0451/g, '\u0435')
    .replace(/[В«В»"'`]/g, '')
    .replace(/[.,!?():;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const urlToken = value => {
    try {
      const url = new URL(String(value || ''), location.origin);
      return decodeURIComponent(url.pathname)
        .replace(/^\/media(?=\/)/i, '')
        .toLowerCase();
    } catch (_error) {
      return decodeURIComponent(String(value || ''))
        .replace(/^\/?media(?=\/)/i, '')
        .replace(/^(?!\/)/, '/')
        .toLowerCase();
    }
  };
  const visible = node => {
    if (!node) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const clickNode = async node => {
    if (!node) return false;
    node.scrollIntoView({ block: 'center', inline: 'center' });
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
      node.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window
      }));
    });
    await sleep(220);
    return true;
  };
  const itemLabel = normalize(options.categoryLabel || '');
  const getTriggers = () => {
    const seen = new Set();
    const result = [];
    for (const node of document.querySelectorAll('[data-slot="dialog-trigger"],button,[role="button"]')) {
      if (!visible(node)) continue;
      if (seen.has(node)) continue;
      const text = normalize(node.innerText || node.textContent);
      const hasImage = Boolean(node.querySelector('img'));
      const isDirectTrigger = node.getAttribute('data-slot') === 'dialog-trigger';
      if (!isDirectTrigger && (!hasImage || text !== itemLabel)) continue;
      seen.add(node);
      result.push(node);
    }
    return result;
  };
  const getVisibleDialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(visible).slice(-1)[0] || null;
  const getActionButton = dialog => {
    if (!dialog) return null;
    return [...dialog.querySelectorAll('button,[role="button"]')].find(button => {
      if (!visible(button)) return false;
      const text = normalize(button.innerText || button.textContent);
      return text.includes('надеть') || text.includes('снять') || text.includes('использ');
    }) || null;
  };
  const readCurrentCustomization = async kind => {
    if (!kind) return '';
    try {
      const response = await apiFetch('/api/v2/users/current/', { credentials: 'include' });
      const data = await response.json();
      return data?.[kind]?.high || data?.[kind]?.mid || data?.[kind]?.image?.high || data?.[kind]?.image?.mid || '';
    } catch (_error) {
      return '';
    }
  };
  const closeDialogs = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dialog = getVisibleDialog();
      if (!dialog) break;
      const closeButton = [...document.querySelectorAll('button,[role="button"]')].find(button => {
        if (!visible(button)) return false;
        const text = normalize(button.innerText || button.textContent);
        return !text && String(button.className || '').includes('absolute');
      });
      if (closeButton) {
        await clickNode(closeButton);
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await sleep(180);
    }
  };
  const ensureCustomizationTab = async () => {
    const tab = [...document.querySelectorAll('[role="tab"],button')].find(node => {
      if (!visible(node)) return false;
      return normalize(node.innerText || node.textContent) === 'кастомизация';
    });
    if (!tab) return false;
    if (tab.getAttribute('data-state') === 'active') return true;
    await clickNode(tab);
    await sleep(600);
    return true;
  };
  const inspectTrigger = async index => {
    const triggers = getTriggers();
    const trigger = triggers[index];
    if (!trigger) return null;
    const reactPropKey = Object.keys(trigger).find(key => key.startsWith('__reactProps$'));
    const reactFiberKey = Object.keys(trigger).find(key => key.startsWith('__reactFiber$'));
    const reactProps = reactPropKey ? trigger[reactPropKey] : null;
    const image = reactProps?.children?.props?.imgSrc
      || trigger.querySelector('img')?.currentSrc
      || trigger.querySelector('img')?.src
      || '';
    const imageKey = urlToken(image);
    const itemName = String(reactProps?.children?.props?.name || '').trim();
    const isUsing = Boolean(reactProps?.children?.props?.isUsing);

    const searchItemMeta = root => {
      const queue = [root];
      const seen = new WeakSet();

      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== 'object') continue;
        if (seen.has(node)) continue;
        seen.add(node);

        const candidate = node?.pendingProps?.item || node?.memoizedProps?.item || node?.item;
        if (candidate && typeof candidate === 'object' && Number(candidate?.id || 0) > 0) {
          return {
            itemId: Number(candidate.id || 0),
            itemDir: String(candidate?.dir || '').trim(),
            imageItemId: Number(candidate?.image_item?.id || 0) || null,
            imageItemType: String(candidate?.image_item?.type || '').trim(),
            imageItemName: String(candidate?.image_item?.name || '').trim()
          };
        }

        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') queue.push(value);
        }
      }

      return null;
    };

    const itemMeta = reactFiberKey ? searchItemMeta(trigger[reactFiberKey]) : null;
    return {
      index,
      image,
      imageKey,
      itemId: Number(itemMeta?.itemId || 0) || null,
      itemDir: itemMeta?.itemDir || '',
      itemName: itemMeta?.imageItemName || itemName,
      canWear: !isUsing,
      isEquipped: isUsing
    };
  };
  const clickAction = async (index, actionText) => {
    await closeDialogs();
    const triggers = getTriggers();
    const trigger = triggers[index];
    if (!trigger) return false;
    await clickNode(trigger);
    await sleep(420);
    const dialog = getVisibleDialog();
    const actionButton = getActionButton(dialog);
    const normalizedAction = normalize(actionButton?.innerText || actionButton?.textContent || '');
    if (!actionButton || !normalizedAction.includes(actionText)) {
      await closeDialogs();
      return false;
    }
    await clickNode(actionButton);
    await sleep(1600);
    await closeDialogs();
    return true;
  };

  return (async () => {
    try {
      await ensureCustomizationTab();
      await closeDialogs();

      const triggers = getTriggers();
      if (!triggers.length) {
        const bodyText = normalize(document.body?.innerText || '');
        return {
          status: 'no-items',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          reason: bodyText.includes('нет результатов') ? 'Нет результатов' : 'Нет предметов'
        };
      }

      const equippedImageKey = urlToken(options.equippedImage || '');
      const currentUser = await apiFetch('/api/v2/users/current/', { credentials: 'include' }).then(response => response.json()).catch(() => null);
      const currentUserId = Number(currentUser?.id || 0);
      if (!currentUserId) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: 'Не удалось определить текущего пользователя для API инвентаря.'
        };
      }
      const customizationKind = options.categoryKey === 'avatars'
        ? 'avatar'
        : options.categoryKey === 'wallpapers'
        ? 'wallpaper'
        : options.categoryKey === 'frames'
          ? 'frame'
          : '';
      const rawItems = [];
      for (let index = 0; index < triggers.length; index += 1) {
        const info = await inspectTrigger(index);
        if (info) rawItems.push(info);
      }

      const uniqueItems = [];
      const seenItems = new Set();
      for (const info of rawItems) {
        const key = info.itemId ? `id:${info.itemId}` : info.imageKey ? `img:${info.imageKey}` : `idx:${info.index}`;
        if (seenItems.has(key)) continue;
        seenItems.add(key);
        uniqueItems.push(info);
      }

      const hasEquippedItem = uniqueItems.some(info => info.isEquipped);
      if (uniqueItems.length < 2 && (equippedImageKey || hasEquippedItem)) {
        return {
          status: 'not-enough-items',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          itemCount: uniqueItems.length
        };
      }

      let equipped = null;
      let alternative = null;
      if (equippedImageKey) {
        for (const info of uniqueItems) {
          if (info?.imageKey && info.imageKey === equippedImageKey) {
            equipped = info;
            break;
          }
        }
        if (!equipped) {
          return {
            status: 'missing-original',
            changed: false,
            categoryKey: options.categoryKey,
            categoryLabel: options.categoryLabel,
            reason: 'Текущий предмет не найден в инвентаре для возврата.'
          };
        }
      }

      for (const info of uniqueItems) {
        if (!equipped && info.isEquipped) equipped = info;
        if (!alternative && info.canWear && (!equippedImageKey || info.imageKey !== equippedImageKey)) alternative = info;
        if (equipped && alternative && alternative.index !== equipped.index) break;
      }

      if (!alternative && !equippedImageKey && !equipped) {
        alternative = uniqueItems.find(info => info.itemId) || null;
      }

      if (alternative && equipped && alternative.index === equipped.index) {
        alternative = null;
        for (const info of uniqueItems) {
          if (info.index === equipped.index) continue;
          if (info?.canWear) {
            alternative = info;
            break;
          }
        }
      }

      if (!alternative) {
        await closeDialogs();
        return {
          status: 'no-alternative',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          equippedIndex: equipped?.index ?? null
        };
      }

      const applyByApi = async itemId => {
        const response = await apiFetch('/api/v2/inventory/items/put-on/', {
          method: 'POST',
          credentials: 'include',
          headers: {
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ item_id: Number(itemId) })
        });
        if (!response.ok) {
          const text = await response.text().catch(() => '');
          throw new Error(text || `HTTP ${response.status}`);
        }
        return response.text().catch(() => '');
      };

      if (!alternative.itemId) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось определить item.id для ${options.categoryLabel || options.categoryKey}.`
        };
      }

      let changed = false;
      try {
        await applyByApi(alternative.itemId);
        changed = true;
      } catch (error) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось применить другой предмет через API (${options.categoryLabel || options.categoryKey}): ${error?.message || error}`
        };
      }
      if (!changed) {
        return {
          status: 'error',
          changed: false,
          categoryKey: options.categoryKey,
          categoryLabel: options.categoryLabel,
          error: `Не удалось надеть другой предмет через API (${options.categoryLabel || options.categoryKey}).`
        };
      }

      if (customizationKind) {
        const changedAsset = await readCurrentCustomization(customizationKind);
        if (urlToken(changedAsset) !== alternative.imageKey) {
          return {
            status: 'error',
            changed: false,
            categoryKey: options.categoryKey,
            categoryLabel: options.categoryLabel,
            error: `Сайт не применил другой предмет (${options.categoryLabel || options.categoryKey}).`
          };
        }
      }

      let restored = !options.restoreOriginal;
      if (options.restoreOriginal && equipped && equipped.index !== alternative.index && equipped.itemId) {
        try {
          await applyByApi(equipped.itemId);
          restored = true;
        } catch (_error) {
          restored = false;
        }
        if (restored && customizationKind && equippedImageKey) {
          const restoredAsset = await readCurrentCustomization(customizationKind);
          restored = urlToken(restoredAsset) === equippedImageKey;
        }
      }

      return {
        status: 'changed',
        changed: true,
        restored,
        categoryKey: options.categoryKey,
        categoryLabel: options.categoryLabel,
        equippedIndex: equipped?.index ?? null,
        equippedImage: equipped?.image || '',
        equippedItemId: equipped?.itemId ?? null,
        alternativeIndex: alternative.index,
        alternativeImage: alternative.image || '',
        alternativeItemId: alternative.itemId ?? null,
        alternativeName: alternative.itemName || '',
        itemCount: uniqueItems.length
      };
    } catch (error) {
      return {
        status: 'error',
        changed: false,
        categoryKey: options.categoryKey,
        categoryLabel: options.categoryLabel,
        error: error?.message || String(error)
      };
    }
  })();
}

function inventoryRestoreScript(options = {}) {
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const apiFetch = (path, init = {}) => {
    if (!globalThis.ReMangaApi) throw new Error('API Helper ещё не загружен во вкладке. Повтори после загрузки страницы.');
    return ReMangaApi.fetch(path, init, { siteOrigin: location.origin });
  };
  const urlToken = value => {
    try {
      const url = new URL(String(value || ''), location.origin);
      return decodeURIComponent(url.pathname)
        .replace(/^\/media(?=\/)/i, '')
        .toLowerCase();
    } catch (_error) {
      return decodeURIComponent(String(value || ''))
        .replace(/^\/?media(?=\/)/i, '')
        .replace(/^(?!\/)/, '/')
        .toLowerCase();
    }
  };
  const normalize = value => String(value || '')
    .toLowerCase()
    .replace(/\u0451/g, '\u0435')
    .replace(/[В«В»"'`]/g, '')
    .replace(/[.,!?():;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const visible = node => {
    if (!node) return false;
    const style = window.getComputedStyle(node);
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const rect = node.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };
  const clickNode = async node => {
    if (!node) return false;
    node.scrollIntoView({ block: 'center', inline: 'center' });
    ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
      node.dispatchEvent(new MouseEvent(type, {
        bubbles: true,
        cancelable: true,
        view: window
      }));
    });
    await sleep(300);
    return true;
  };
  const getVisibleDialog = () => [...document.querySelectorAll('[role="dialog"]')].filter(visible).slice(-1)[0] || null;
  const closeDialogs = async () => {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const dialog = getVisibleDialog();
      if (!dialog) break;
      const closeButton = [...document.querySelectorAll('button,[role="button"]')].find(button => {
        if (!visible(button)) return false;
        const text = normalize(button.innerText || button.textContent);
        return !text && String(button.className || '').includes('absolute');
      });
      if (closeButton) {
        await clickNode(closeButton);
      } else {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      }
      await sleep(180);
    }
  };
  const getTriggers = () => [...document.querySelectorAll('[data-slot="dialog-trigger"],button,[role="button"]')]
    .filter(node => visible(node) && (node.getAttribute('data-slot') === 'dialog-trigger' || node.querySelector('img')));
  const inspectTrigger = index => {
    const trigger = getTriggers()[index];
    if (!trigger) return null;
    const reactPropKey = Object.keys(trigger).find(key => key.startsWith('__reactProps$'));
    const reactFiberKey = Object.keys(trigger).find(key => key.startsWith('__reactFiber$'));
    const reactProps = reactPropKey ? trigger[reactPropKey] : null;
    const image = reactProps?.children?.props?.imgSrc
      || trigger.querySelector('img')?.currentSrc
      || trigger.querySelector('img')?.src
      || '';
    const imageKey = urlToken(image);
    const isUsing = Boolean(reactProps?.children?.props?.isUsing);

    const searchItemMeta = root => {
      const queue = [root];
      const seen = new WeakSet();
      while (queue.length) {
        const node = queue.shift();
        if (!node || typeof node !== 'object' || seen.has(node)) continue;
        seen.add(node);
        const candidate = node?.pendingProps?.item || node?.memoizedProps?.item || node?.item;
        if (candidate && typeof candidate === 'object' && Number(candidate?.id || 0) > 0) {
          return Number(candidate.id || 0);
        }
        for (const value of Object.values(node)) {
          if (value && typeof value === 'object') queue.push(value);
        }
      }
      return null;
    };

    return {
      index,
      image,
      imageKey,
      isEquipped: isUsing,
      itemId: reactFiberKey ? searchItemMeta(trigger[reactFiberKey]) : null
    };
  };
  const clickDialogAction = async (index, actionText) => {
    await closeDialogs();
    const trigger = getTriggers()[index];
    if (!trigger) return false;
    await clickNode(trigger);
    await sleep(420);
    const dialog = getVisibleDialog();
    const actionButton = [...(dialog?.querySelectorAll('button,[role="button"]') || [])].find(button => {
      if (!visible(button)) return false;
      return normalize(button.innerText || button.textContent).includes(actionText);
    });
    if (!actionButton) {
      await closeDialogs();
      return false;
    }
    await clickNode(actionButton);
    await sleep(1600);
    await closeDialogs();
    return true;
  };

  return (async () => {
    try {
      const currentUser = await apiFetch('/api/v2/users/current/', { credentials: 'include' }).then(response => response.json()).catch(() => null);
      const currentUserId = Number(currentUser?.id || 0);
      const itemId = Number(options.itemId || 0);
      if (!currentUserId) {
        return {
          status: 'error',
          restored: false,
          error: 'Не удалось определить пользователя для возврата кастомизации.'
        };
      }

      if (options.unequip) {
        await closeDialogs();
        const expectedImageKey = urlToken(options.expectedImage || '');
        const inspected = getTriggers().map((_, index) => inspectTrigger(index)).filter(Boolean);
        const target = inspected.find(info => expectedImageKey && info.imageKey === expectedImageKey) ||
          inspected.find(info => info.isEquipped);
        if (!target) {
          return {
            status: 'restored',
            restored: true,
            itemId: null,
            unequipped: true,
            reason: 'Предмет уже снят.'
          };
        }
        const unequipped = await clickDialogAction(target.index, 'снять');
        if (!unequipped) {
          return {
            status: 'error',
            restored: false,
            error: 'Не удалось нажать кнопку снятия предмета кастомизации.'
          };
        }
        await sleep(1000);
        return {
          status: 'restored',
          restored: true,
          itemId: null,
          unequipped: true
        };
      }

      if (!itemId) {
        return {
          status: 'error',
          restored: false,
          error: 'Не удалось определить исходный item для возврата.'
        };
      }

      const response = await apiFetch('/api/v2/inventory/items/put-on/', {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ item_id: itemId })
      });
      if (!response.ok) {
        const text = await response.text().catch(() => '');
        return {
          status: 'error',
          restored: false,
          error: text || `HTTP ${response.status}`
        };
      }

      await sleep(1200);
      const expectedImage = String(options.expectedImage || '');
      const kind = options.categoryKey === 'avatars'
        ? 'avatar'
        : options.categoryKey === 'wallpapers'
        ? 'wallpaper'
        : options.categoryKey === 'frames'
          ? 'frame'
          : '';

      if (kind && expectedImage) {
        const refreshedUser = await apiFetch('/api/v2/users/current/', { credentials: 'include' }).then(result => result.json()).catch(() => null);
        const currentImage = refreshedUser?.[kind]?.high ||
          refreshedUser?.[kind]?.mid ||
          refreshedUser?.[kind]?.image?.high ||
          refreshedUser?.[kind]?.image?.mid ||
          '';
        if (urlToken(currentImage) !== urlToken(expectedImage)) {
          return {
            status: 'error',
            restored: false,
            error: 'Сайт не вернул исходный предмет кастомизации.'
          };
        }
      }

      return {
        status: 'restored',
        restored: true,
        itemId
      };
    } catch (error) {
      return {
        status: 'error',
        restored: false,
        error: error?.message || String(error)
      };
    }
  })();
}

async function runTitleRatingTask(message, windowId) {
  const url = message?.url;
  const rating = Number(message?.rating || 10) || 10;
  if (!url) throw new Error('Не передан URL тайтла для оценки.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(tabId, () => {
      return [...document.querySelectorAll('button')].some(button => {
        const text = (button.innerText || button.textContent || '').trim();
        return text.includes('Оценить') || text.includes('Оценка:');
      });
    }, 25000, 'Кнопка оценки тайтла не появилась.');

    const result = await runScript(tabId, async targetRating => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const clickButton = matcher => {
        const buttons = [...document.querySelectorAll('button, [role="button"]')];
        const button = buttons.find(node => matcher((node.innerText || node.textContent || '').trim(), node));
        if (!button) return false;
        button.click();
        return true;
      };

      const opened = clickButton(text => text.includes('Оценить') || text.includes('Оценка:'));
      if (!opened) {
        throw new Error('Не удалось открыть окно оценки.');
      }

      await sleep(500);

      const clickedRating = clickButton(text => text === String(targetRating));
      if (!clickedRating) {
        throw new Error(`Не удалось выбрать оценку ${targetRating}.`);
      }

      await sleep(1500);
      const ratingApplied = [...document.querySelectorAll('button')].some(button => {
        const text = (button.innerText || button.textContent || '').trim();
        return text.includes(`Оценка: ${targetRating}`);
      });

      return {
        opened: true,
        rating: targetRating,
        ratingApplied
      };
    }, [rating]);

    return result;
  });
}

async function runCommentVoteTask(message, windowId) {
  const urls = Array.isArray(message?.urls) ? message.urls.filter(Boolean) : [];
  const maxClicks = Math.max(Number(message?.maxClicks || 1), 1);
  if (!urls.length) throw new Error('Не переданы URL для оценки комментариев.');

  const results = [];
  let clicked = 0;

  for (const url of urls) {
    if (clicked >= maxClicks) break;

    const result = await withTab(url, windowId, async tabId => {
      await waitForFunction(tabId, () => {
        return document.querySelectorAll('button[data-sentry-component="LikeButton"]').length > 0;
      }, 25000, 'Кнопки лайков комментариев не появились.');

      const clickResult = await runScript(tabId, () => {
        const normalize = value => String(value || '')
          .toLowerCase()
          .replace(/\u0451/g, '\u0435')
          .replace(/[«»"'`]/g, '')
          .replace(/[.,!?():;]+/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const visible = el => {
          if (!el) return false;
          const style = window.getComputedStyle(el);
          if (style.display === 'none' || style.visibility === 'hidden') return false;
          const rect = el.getBoundingClientRect();
          return rect.width > 0 && rect.height > 0;
        };

        const looksLikeCommentAction = button => {
          if (!button) return false;
          const scope = button.closest('article, li, section, div');
          const text = normalize(scope?.innerText || button.parentElement?.innerText || '');
          return text.includes('ответить') && (
            text.includes('назад') ||
            text.includes('дней') ||
            text.includes('дня') ||
            text.includes('месяц') ||
            text.includes('месяца') ||
            text.includes('месяцев') ||
            text.includes('час') ||
            text.includes('мин') ||
            text.includes('только что')
          );
        };

        const buttons = [...document.querySelectorAll('button[data-sentry-component="LikeButton"]')].filter(visible);
        const commentButtons = buttons.filter(looksLikeCommentAction);
        const target = commentButtons.find(button => (button.innerText || button.textContent || '').trim() === '0')
          || commentButtons[0]
          || null;
        if (!target) {
          return {
            clicked: false,
            title: document.title,
            foundButtons: buttons.length,
            foundCommentButtons: commentButtons.length
          };
        }

        target.click();
        return {
          clicked: true,
          title: document.title,
          label: (target.innerText || target.textContent || '').trim(),
          foundButtons: buttons.length,
          foundCommentButtons: commentButtons.length
        };
      });

      if (clickResult?.clicked) await delay(1800);
      return clickResult;
    });

    results.push({
      url,
      ...result
    });

    if (result?.clicked) clicked += 1;
  }

  return {
    clicked,
    results
  };
}

async function runGuildJoinTask(message, windowId) {
  const url = message?.url;
  if (!url) throw new Error('\u041d\u0435 \u043f\u0435\u0440\u0435\u0434\u0430\u043d URL \u0433\u0438\u043b\u044c\u0434\u0438\u0438.');

  return withTab(url, windowId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && Boolean(document.body),
      25000,
      '\u0421\u0442\u0440\u0430\u043d\u0438\u0446\u0430 \u0433\u0438\u043b\u044c\u0434\u0438\u0438 \u043d\u0435 \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u043b\u0430\u0441\u044c.'
    );

    return runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const normalize = value => String(value || '')
        .toLowerCase()
        .replace(/\u0451/g, '\u0435')
        .replace(/[В«В»"'`]/g, '')
        .replace(/[.,!?():;]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const visible = node => {
        if (!node) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };
      const textMatches = (text, values) => values.some(value => text.includes(value));
      const controls = () => [...document.querySelectorAll('button, [role="button"], a')].filter(visible);
      const bodyText = () => normalize(document.body?.innerText || '');
      const readGuildMeta = () => {
        const scripts = [...document.scripts];
        for (const script of scripts) {
          const text = String(script.textContent || '');
          if (!text.includes('members_count') || !text.includes('max_members_count')) continue;

          const membersMatch = text.match(/"members_count":\s*(\d+)/);
          const maxMatch = text.match(/"max_members_count":\s*(\d+)/);
          const isPublicMatch = text.match(/"is_public":\s*(true|false)/);
          const isWaitingMatch = text.match(/"is_waiting":\s*(true|false)/);
          const isMemberMatch = text.match(/"is_member":\s*(true|false)/);

          if (!membersMatch || !maxMatch) continue;
          return {
            membersCount: Number(membersMatch[1]),
            maxMembersCount: Number(maxMatch[1]),
            isPublic: isPublicMatch ? isPublicMatch[1] === 'true' : null,
            isWaiting: isWaitingMatch ? isWaitingMatch[1] === 'true' : null,
            isMember: isMemberMatch ? isMemberMatch[1] === 'true' : null
          };
        }
        return null;
      };
      const successTexts = [
        '\u0437\u0430\u044f\u0432\u043a\u0430 \u043e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u0430',
        '\u043e\u0436\u0438\u0434\u0430\u0435\u0442 \u0440\u0430\u0441\u0441\u043c\u043e\u0442\u0440\u0435\u043d\u0438\u044f',
        '\u043e\u0442\u043e\u0437\u0432\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u044b \u0443\u0436\u0435 \u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u0438',
        '\u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u0438'
      ];
      const startTexts = [
        '\u043f\u043e\u0434\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u0441\u0442\u0443\u043f\u0438\u0442\u044c',
        '\u043f\u0440\u0438\u0441\u043e\u0435\u0434\u0438\u043d\u0438\u0442\u044c\u0441\u044f'
      ];
      const confirmTexts = [
        '\u043e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c',
        '\u043f\u043e\u0434\u0442\u0432\u0435\u0440\u0434\u0438\u0442\u044c',
        '\u043f\u043e\u0434\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
        '\u0432\u0441\u0442\u0443\u043f\u0438\u0442\u044c'
      ];

      const guildMeta = readGuildMeta();
      if (guildMeta?.isMember) {
        return {
          applied: false,
          status: 'already_member',
          title: document.title,
          guild: guildMeta
        };
      }

      if (guildMeta?.isWaiting) {
        return {
          applied: false,
          status: 'already_requested',
          title: document.title,
          guild: guildMeta
        };
      }

      if (
        guildMeta &&
        Number.isFinite(guildMeta.membersCount) &&
        Number.isFinite(guildMeta.maxMembersCount) &&
        guildMeta.maxMembersCount > 0 &&
        guildMeta.membersCount >= guildMeta.maxMembersCount
      ) {
        return {
          applied: false,
          status: 'full',
          title: document.title,
          guild: guildMeta
        };
      }

      if (textMatches(bodyText(), successTexts)) {
        return {
          applied: false,
          status: 'already_requested',
          title: document.title,
          guild: guildMeta
        };
      }

      const startButton = controls().find(node => textMatches(normalize(node.innerText || node.textContent), startTexts));
      if (!startButton) {
        return {
          applied: false,
          status: 'no_button',
          title: document.title,
          guild: guildMeta
        };
      }

      startButton.click();
      await sleep(500);

      const note = [...document.querySelectorAll('textarea, [contenteditable="true"]')].find(visible);
      if (note) {
        if ('value' in note) {
          note.value = note.value || '.';
          note.dispatchEvent(new Event('input', { bubbles: true }));
          note.dispatchEvent(new Event('change', { bubbles: true }));
        } else {
          note.textContent = note.textContent || '.';
          note.dispatchEvent(new InputEvent('input', { bubbles: true, data: '.' }));
        }
        await sleep(250);
      }

      const confirmButton = controls().find(node => {
        if (node === startButton) return false;
        return textMatches(normalize(node.innerText || node.textContent), confirmTexts);
      });
      if (confirmButton) confirmButton.click();

      for (let attempt = 0; attempt < 20; attempt += 1) {
        await sleep(400);
        if (textMatches(bodyText(), successTexts)) {
          return {
            applied: true,
            status: 'submitted',
            title: document.title,
            guild: guildMeta
          };
        }
      }

      return {
        applied: Boolean(confirmButton),
        status: 'unknown',
        title: document.title,
        guild: guildMeta
      };
    });
  });
}

async function runRemangaApi(message, sender) {
  const endpoint = String(message?.endpoint || '').trim();
  if (!endpoint) throw new Error('Не передан endpoint для API-запроса.');
  const siteOrigin = getRemangaSiteContext(sender?.tab?.url).origin;
  return executeRemangaApiRequest(message, siteOrigin);
}

async function executeRemangaApiRequest(request, siteOrigin) {
  const method = String(request?.method || 'GET').toUpperCase();
  const endpoint = String(request?.endpoint || '').trim();
  const headers = {
    Accept: 'application/json, text/plain, */*',
    ...(request?.headers && typeof request.headers === 'object' ? request.headers : {})
  };
  const options = { method, credentials: 'include', headers };
  if (request?.body !== undefined && request?.body !== null && method !== 'GET' && method !== 'HEAD') {
    if (!options.headers['Content-Type']) options.headers['Content-Type'] = 'application/json';
    options.body = typeof request.body === 'string' ? request.body : JSON.stringify(request.body);
  }
  const response = await ReMangaApi.fetch(endpoint, options, { siteOrigin });
  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  let data = null;
  if (rawText) {
    if (contentType.includes('application/json')) {
      try { data = JSON.parse(rawText); } catch (_error) { data = null; }
    } else {
      data = rawText;
    }
  }
  return {
    status: Number(response.status || 0),
    ok: Boolean(response.ok),
    url: response.url,
    contentType,
    data,
    text: rawText
  };
}

async function runProfileContextApi(message, windowId, sourceTabId = null) {
  const url = String(message?.url || '').trim();
  const endpoint = String(message?.endpoint || '').trim();
  if (!url) throw new Error('Не передан URL профиля для context API.');
  if (!endpoint) throw new Error('Не передан endpoint для context API.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль для context API не загрузился.'
    );

    await delay(1500);

    const result = await executeRemangaApiRequest(message, getRemangaSiteContext(url).origin);
    const tab = await getTabSafe(tabId);
    return { ...result, pageHref: tab?.url || url };
  });
}

async function runProfileVisitTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL профиля.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль пользователя не загрузился.'
    );

    const result = await runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const smoothVisit = async () => {
        const root = document.scrollingElement || document.documentElement || document.body;
        if (!root) return;
        root.scrollTo({ top: 0, behavior: 'instant' });
        await sleep(700);
        root.scrollTo({ top: Math.max(320, Math.floor((root.scrollHeight || 0) * 0.25)), behavior: 'instant' });
        await sleep(1100);
        root.scrollTo({ top: 0, behavior: 'instant' });
      };

      await sleep(2500);
      await smoothVisit();
      await sleep(1200);
      return {
        visited: true,
        href: location.href,
        title: document.title
      };
    });

    return result;
  });
}

async function runFriendRequestPageTask(message, windowId, sourceTabId = null) {
  const url = message?.url;
  if (!url) throw new Error('Не передан URL профиля для заявки в друзья.');

  return withInventoryTab(url, windowId, sourceTabId, async tabId => {
    await waitForFunction(
      tabId,
      () => document.readyState === 'complete' && /\/user\/\d+\/about/.test(location.pathname),
      25000,
      'Профиль для заявки в друзья не загрузился.'
    );

    return runScript(tabId, async () => {
      const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
      const normalize = value => String(value || '')
        .toLowerCase()
        .replace(/\u0451/g, '\u0435')
        .replace(/[«»"'`]/g, '')
        .replace(/[.,!?():;]+/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      const visible = node => {
        if (!node) return false;
        const style = window.getComputedStyle(node);
        if (style.display === 'none' || style.visibility === 'hidden') return false;
        const rect = node.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0;
      };

      const clickNode = async node => {
        if (!node) return false;
        node.scrollIntoView({ block: 'center', inline: 'center' });
        node.click?.();
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach(type => {
          node.dispatchEvent(new MouseEvent(type, {
            bubbles: true,
            cancelable: true,
            view: window
          }));
        });
        await sleep(300);
        return true;
      };
      const buttons = () => [...document.querySelectorAll('button,[role="button"],a')].filter(visible);
      const findFriendButton = () => buttons().find(node => {
        const text = normalize(node.innerText || node.textContent);
        return text.includes('друз') || text.includes('заявка в друзья');
      }) || null;
      const findFriendMenu = () => [...document.querySelectorAll('[role="menu"]')].filter(visible).slice(-1)[0] || null;
      const findFriendSubmit = menu => {
        if (!menu) return null;
        return [...menu.querySelectorAll('button[type="submit"],button,[role="button"]')].find(button => {
          if (!visible(button)) return false;
          if (button.getAttribute('type') === 'submit') return true;
          const text = normalize(button.innerText || button.textContent);
          return text.includes('отправ') || text.includes('добав') || text.includes('заявк');
        }) || null;
      };

      const initialButton = findFriendButton();
      if (!initialButton) {
        return {
          applied: false,
          status: 'no_button',
          href: location.href,
          title: document.title
        };
      }

      const initialText = normalize(initialButton.innerText || initialButton.textContent);
      if (initialText.includes('отмен') || initialText.includes('принят') || initialText.includes('в друзьях')) {
        return {
          applied: false,
          status: 'already_sent',
          href: location.href,
          title: document.title,
          buttonText: initialText
        };
      }

      await clickNode(initialButton);
      await sleep(700);

      const friendMenu = findFriendMenu();
      const submitButton = findFriendSubmit(friendMenu);
      if (submitButton) {
        await clickNode(submitButton);
      }

      await sleep(2200);
      const nextText = normalize(findFriendButton()?.innerText || findFriendButton()?.textContent || '');
      return {
        applied: true,
        status: nextText && nextText !== initialText ? 'submitted' : submitButton ? 'submitted' : 'clicked',
        href: location.href,
        title: document.title,
        buttonText: nextText || initialText
      };
    });
  });
}

async function withTab(url, windowId, runner) {
  const tabId = await createInactiveTab(url, windowId);
  try {
    await waitForTabComplete(tabId, VISIT_TIMEOUT_MS);
    await delay(1000);
    return await runner(tabId);
  } finally {
    await removeTab(tabId);
  }
}

function createInactiveTab(url, windowId) {
  return new Promise((resolve, reject) => {
    const createOptions = {
      url,
      active: false
    };
    if (Number.isInteger(windowId)) {
      createOptions.windowId = windowId;
    }

    chrome.tabs.create(createOptions, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        reject(new Error(getChromeRuntimeError('Не удалось открыть вкладку.')));
        return;
      }
      resolve(tab.id);
    });
  });
}

function getTabSafe(tabId) {
  return new Promise(resolve => {
    if (!tabId) {
      resolve(null);
      return;
    }
    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        resolve(null);
        return;
      }
      resolve(tab);
    });
  });
}

async function navigateTab(tabId, url) {
  await new Promise((resolve, reject) => {
    chrome.tabs.update(tabId, { url }, tab => {
      if (chrome.runtime.lastError || !tab?.id) {
        reject(new Error(getChromeRuntimeError('Не удалось обновить вкладку.')));
        return;
      }
      resolve();
    });
  });
  await waitForTabComplete(tabId, VISIT_TIMEOUT_MS);
  await delay(900);
}

async function waitForInventoryReady(tabId) {
  await waitForFunction(tabId, () => {
    const text = document.body?.innerText || '';
    return location.pathname.includes('/inventory') && text.length > 0;
  }, 25000, 'Рнвентарь не загрузился.');
}

function waitForTabComplete(tabId, timeoutMs) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let timer = null;

    const finish = error => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpdated);
      chrome.tabs.onRemoved.removeListener(onRemoved);
      if (timer) clearTimeout(timer);
      if (error) reject(error);
      else resolve();
    };

    const onUpdated = (updatedTabId, changeInfo) => {
      if (updatedTabId !== tabId) return;
      if (changeInfo.status === 'complete') finish();
    };

    const onRemoved = removedTabId => {
      if (removedTabId !== tabId) return;
      finish(new Error('Вкладка была закрыта до завершения операции.'));
    };

    chrome.tabs.onUpdated.addListener(onUpdated);
    chrome.tabs.onRemoved.addListener(onRemoved);
    timer = setTimeout(() => finish(new Error('Таймаут загрузки вкладки.')), timeoutMs);

    chrome.tabs.get(tabId, tab => {
      if (chrome.runtime.lastError) {
        finish(new Error(getChromeRuntimeError('Не удалось получить состояние вкладки.')));
        return;
      }
      if (tab?.status === 'complete') finish();
    });
  });
}

function runScript(tabId, func, args = []) {
  return new Promise((resolve, reject) => {
    chrome.scripting.executeScript(
      {
        target: { tabId },
        func,
        args
      },
      results => {
        if (chrome.runtime.lastError) {
          reject(new Error(getChromeRuntimeError('Не удалось выполнить код во вкладке.')));
          return;
        }

        const firstResult = results?.[0];
        if (!firstResult) {
          reject(new Error('Не удалось получить результат выполнения во вкладке.'));
          return;
        }

        if (firstResult.exceptionDetails) {
          const description = firstResult.exceptionDetails.exception?.description
            || firstResult.exceptionDetails.text
            || 'Неизвестная ошибка скрипта.';
          reject(new Error(description));
          return;
        }

        resolve(firstResult.result);
      }
    );
  });
}

async function waitForFunction(tabId, func, timeoutMs, errorMessage, args = []) {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMs) {
    let result = null;
    try {
      result = await runScript(tabId, func, args);
    } catch (error) {
      const message = String(error?.message || error || '');
      const isTransient = (
        message.includes('The tab was closed')
        || message.includes('Frame with ID 0 is showing error page')
        || message.includes('Cannot access contents of')
        || message.includes('No tab with id')
        || message.includes('before a response was received')
      );
      if (!isTransient) throw error;
    }
    if (result) return result;
    await delay(500);
  }
  throw new Error(errorMessage);
}

function removeTab(tabId) {
  return new Promise(resolve => {
    chrome.tabs.remove(tabId, () => resolve());
  });
}

function getChromeRuntimeError(fallback) {
  return chrome.runtime.lastError?.message || fallback;
}

async function recordBackgroundDiagnostic(type, message, sender, errorMessage) {
  try {
    const entries = await new Promise(resolve => {
      chrome.storage.local.get(['smbp-diagnostics'], data => {
        resolve(Array.isArray(data?.['smbp-diagnostics']) ? data['smbp-diagnostics'] : []);
      });
    });

    entries.unshift({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      at: new Date().toISOString(),
      level: 'error',
      scope: 'background',
      type: 'runtime_failure',
      message: String(errorMessage || 'Неизвестная ошибка background.'),
      details: {
        handler: String(type || ''),
        senderTabId: Number(sender?.tab?.id || 0) || null,
        senderWindowId: Number(sender?.tab?.windowId || 0) || null,
        request: safeCloneBackgroundMessage(message)
      }
    });

    await new Promise(resolve => {
      chrome.storage.local.set({
        'smbp-diagnostics': entries.slice(0, 120)
      }, () => resolve());
    });
  } catch (_error) {
    // Diagnostics must never break the primary response path.
  }
}

function safeCloneBackgroundMessage(message) {
  if (!message || typeof message !== 'object') return null;
  return {
    type: message.type ? String(message.type) : '',
    mode: message.mode ? String(message.mode) : '',
    endpoint: message.endpoint ? String(message.endpoint) : '',
    url: message.url ? String(message.url) : '',
    taskId: Number(message.taskId || 0) || null
  };
}

async function resolveRemangaTabId(sourceTabId, preferredWindowId) {
  const sourceTab = await getTabSafe(sourceTabId);
  if (sourceTab?.id && isRemangaUrl(sourceTab.url)) return sourceTab.id;

  const tabs = await queryTabs({ url: REMANGA_TAB_URL_PATTERNS });
  const preferredWindowTab = tabs.find(tab => tab.windowId === preferredWindowId && isRemangaUrl(tab.url));
  if (preferredWindowTab?.id) return preferredWindowTab.id;

  const activeTab = tabs.find(tab => tab.active && isRemangaUrl(tab.url));
  if (activeTab?.id) return activeTab.id;

  return tabs.find(tab => isRemangaUrl(tab.url))?.id || null;
}

async function getBattlepassState(message, sender) {
  const sourceTabId = Number(message?.tabId || sender?.tab?.id || 0) || null;
  const tabId = await resolveRemangaTabId(sourceTabId, sender?.tab?.windowId);
  if (!tabId) throw new Error('Не удалось найти вкладку ReManga для проверки battlepass.');
  const tab = await getTabSafe(tabId),origin=getRemangaSiteContext(tab?.url).origin;
  // The auth scope stays in worker memory and is never included in responses.
  const scope=await ReMangaApi.extensionToken(origin);
  const cacheKey = JSON.stringify([Number(sender?.tab?.windowId||0),tabId,scope]);
  const force = Boolean(message?.force);

  if (!force && battlepassStateCache.data && battlepassStateCache.key === cacheKey) {
    const ageMs = Date.now() - Number(battlepassStateCache.savedAt || 0);
    if (ageMs >= 0 && ageMs < BATTLEPASS_STATE_CACHE_TTL_MS) {
      return {
        tasksPayload: battlepassStateCache.data.tasksPayload,
        currentPayload: battlepassStateCache.data.currentPayload,
        cached: true,
        ageMs
      };
    }
  }

  const data = await fetchBattlepassStateScript(origin);
  if(await ReMangaApi.extensionToken(origin)!==scope)throw new Error('Аккаунт сменился во время загрузки battlepass. Повторите проверку.');
  if (!data?.tasksPayload || !data?.currentPayload) {
    throw new Error('Не удалось получить состояние battlepass с сервера.');
  }

  battlepassStateCache = {
    key: cacheKey,
    savedAt: Date.now(),
    data
  };

  return {
    tasksPayload: data.tasksPayload,
    currentPayload: data.currentPayload,
    cached: false,
    ageMs: 0
  };
}

async function fetchBattlepassStateScript(siteOrigin) {
  const [tasksResponse, currentResponse] = await Promise.all([
    ReMangaApi.fetch('/api/battlepass/tasks/', { credentials: 'include' }, { siteOrigin }),
    ReMangaApi.fetch('/api/battlepass/current/', { credentials: 'include' }, { siteOrigin })
  ]);
  if (!tasksResponse.ok || !currentResponse.ok) {
    const previewResponse = await ReMangaApi.fetch('/api/battlepass/current/preview/', { credentials: 'include' }, { siteOrigin }).catch(() => null);
    if (previewResponse?.ok) {
      const preview = await previewResponse.json().catch(() => null);
      if (preview?.content?.is_active && preview?.content?.user_has_bp === false) {
        return {
          tasksPayload: { content: {} },
          currentPayload: {
            content: {
              user_has_bp: false,
              battlepass: { battlepass: { name: preview.content.name || 'Battlepass' }, exp: 0 }
            },
            registrationPreview: preview
          }
        };
      }
      if (preview?.content?.is_active === false) {
        return {
          tasksPayload: { content: {} },
          currentPayload: {
            battlepassAvailability: 'unavailable',
            battlepassMessage: 'Сейчас нет доступных батлпассов.',
            content: { battlepass: { battlepass: { name: '' }, exp: 0 } }
          }
        };
      }
    }
    const [tasksMessage, currentMessage, previewMessage] = await Promise.all([
      readBattlepassApiMessage(tasksResponse),
      readBattlepassApiMessage(currentResponse),
      readBattlepassApiMessage(previewResponse)
    ]);
    const message = [previewMessage, tasksMessage, currentMessage].find(isNoActiveBattlepassMessage);
    if (message) {
      return {
        tasksPayload: { content: {} },
        currentPayload: {
          battlepassAvailability: 'unavailable',
          battlepassMessage: message,
          content: { battlepass: { battlepass: { name: '' }, exp: 0 } }
        }
      };
    }
    throw new Error(`Battlepass API: HTTP ${!tasksResponse.ok ? tasksResponse.status : currentResponse.status}`);
  }
  const [tasksPayload, currentPayload] = await Promise.all([tasksResponse.json(), currentResponse.json()]);
  return { tasksPayload, currentPayload };
}

async function readBattlepassApiMessage(response) {
  if (!response) return '';
  try {
    const payload = await response.clone().json();
    return String(payload?.msg || payload?.message || payload?.detail || '');
  } catch (_error) {
    try { return String((await response.clone().text()) || ''); } catch (_ignored) { return ''; }
  }
}

function isNoActiveBattlepassMessage(message) {
  const text = String(message || '').toLowerCase();
  return text.includes('сейчас нет батлпассов')
    || text.includes('нет такого батлпасса')
    || text.includes('нет доступных батлпассов')
    || text.includes('не найден ваш батлпасс')
    || text.includes('батлпасс не найден')
    || text.includes('батлпассов нет');
}

function queryTabs(queryInfo) {
  return new Promise(resolve => {
    chrome.tabs.query(queryInfo, tabs => resolve(Array.isArray(tabs) ? tabs : []));
  });
}

function isRemangaUrl(url) {
  return getRemangaSiteContext(url).isRemanga;
}

function getRemangaSiteContext(url) {
  try {
    const parsed = new URL(String(url || ''));
    const host = parsed.hostname.toLowerCase();
    const isPrimary = host === REMANGA_PRIMARY_HOST || host.endsWith(`.${REMANGA_PRIMARY_HOST}`);
    const isMirror = host === REMANGA_MIRROR_HOST || host.endsWith(`.${REMANGA_MIRROR_HOST}`);
    return {
      isRemanga: isPrimary || isMirror,
      isPrimary,
      isMirror,
      mode: isMirror ? 'mirror' : 'primary',
      origin: isPrimary || isMirror ? parsed.origin : `https://${REMANGA_PRIMARY_HOST}`
    };
  } catch (_error) {
    return {
      isRemanga: false,
      isPrimary: true,
      isMirror: false,
      mode: 'primary',
      origin: `https://${REMANGA_PRIMARY_HOST}`
    };
  }
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

}
};
function loadBundledModule(name) {
  const init = __sailorReleaseModules[name];
  if (!init) throw new Error('Missing bundled module: ' + name);
  init();
}
globalThis.SailorBackgroundBuild = '1.5.72';
// Единый API/auth-слой загружается первым и используется обоими фоновыми модулями.
// Keep feature modules isolated: one broken optional worker must not prevent
// the rest of the helper from starting. The boot report is intentionally
// token-free and can be inspected from diagnostics.
globalThis.SailorBootReport = [];
globalThis.SailorCityReplacesMurim = true;
// Без кэш-бастера «?v=»: случайный импорт с произвольным query случайно
// промахивался в Edge/MV3 и убивал старт (два инцидента 2026-10-22/23 —
// «runtime-core.js» и «api-features.js»). Свежесть кода обеспечивают launch-
// скрипты, чистящие «Default/Service Worker», и перезагрузка распакованного
// расширения — Edge валидирует script-cache сам при каждом reload.
const BOOT_MODULES = [
  'runtime-core.js', 'mutation-guard.js', 'api-client.js', 'billing-ledger.js', 'norma-rewards.js', 'api-features.js',
  'deck-sniper-policy.js', 'reading-queue.js', 'norma-native.js', 'task-receipts.js', 'ticket-purchases.js', 'pack-covers.js', 'murim-skills.js', 'murim-background.js',
  'events/city-cards/clock/clock.js', 'events/city-cards/summon/policy.js', 'events/city-cards/automation/policy.js', 'events/city-cards/model.js', 'events/city-cards/assignments/policy.js', 'events/city-cards/data-loading/loader.js', 'events/city-cards/data-loading/health.js', 'events/city-cards/battles/feature.js', 'events/city-cards/calendar/feature.js', 'events/city-cards/collection/feature.js',
  'events/city-cards/buildings/feature.js', 'events/city-cards/laboratory/feature.js', 'events/city-cards/expeditions/feature.js',
  'events/city-cards/inventory/feature.js', 'events/city-cards/market/feature.js', 'events/city-cards/summon/service.js', 'events/city-cards/summon/feature.js',
  'events/city-cards/equipment/feature.js', 'events/city-cards/worker.js', 'battlepass-background.js'
];
const bootFailed = [];
for (const moduleName of BOOT_MODULES) {
  try {
    loadBundledModule(moduleName);
    globalThis.SailorBootReport.push({ module: moduleName, ok: true });
  } catch (error) {
    bootFailed.push(moduleName);
    globalThis.SailorBootReport.push({
      module: moduleName,
      ok: false,
      error: String(error?.message || error).slice(0, 500)
    });
  }
}
// Единственный повтор попытки: транзиентная ошибка кэша/сети при старте воркера
// обычно проходит со второй, и воркер не деградирует по одному случайному сбою.
if (bootFailed.length) {
  for (const moduleName of bootFailed) {
    try {
      loadBundledModule(moduleName);
      globalThis.SailorBootReport.push({ module: moduleName, ok: true, retry: true });
    } catch (error) {
      globalThis.SailorBootReport.push({
        module: moduleName,
        ok: false,
        retried: true,
        error: String(error?.message || error).slice(0, 500)
      });
    }
  }
}
// runtime-core.js — единственный НЕопциональный модуль: очереди записи состояния
// создаются на верхнем уровне и раньше убивали воркер криптичным
// «ReMangaRuntime is not defined», если его импорт не удался в обе формы.
// Встроенный fallback (копия интерфейса runtime-core) позволяет воркеру
// полностью подняться и отвечать на сообщения; недогруженные feature-модули
// проявляются по ошибкам конкретных действий, не руша старт.
if (!globalThis.ReMangaRuntime) {
  (() => {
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
  })();
  globalThis.SailorBootReport.push({
    module: 'runtime-core.js',
    ok: false,
    fallback: true,
    error: 'Импорт не удался в обеих формах — включён встроенный fallback, базовые функции работают'
  });
}

(() => {
  const STORE_KEY = 'remanga-helper-state';
  const stateWrites = new ReMangaRuntime.SerialQueue();
  const stateSnapshots = new WeakMap();
  const LOG_LIMIT = 140;
  const SIGNAL_LIMIT = 120;
  const PLAN_LIMIT = 80;
  const REMANGA_PRIMARY = 'https://remanga.org';
  const REMANGA_HOSTS = new Set(['remanga.org', 'xn--80aaig9ahr.xn--c1avg']);
  const CARD_INVENTORY_FALLBACK_INTERVAL = 6;
  const CARD_FARM_DELAY_MS = 300;
  const CARD_SIGNAL_RE = /(card|cards|deck|drop|inventory|character|карточ|карт[ауы]|колод)/i;
  // ReManga выдаёт карту сразу в инвентарь и сообщает об этом через центр уведомлений.
  // Кнопки «забрать» у такого дропа нет.
  const CARD_DROP_TOAST_RE = /(?:вы получили (?:карту|карточку) за чтение|вам выпала (?:карта|карточка)|выпала (?:карта|карточка)|получена (?:карта|карточка)|даровал(?:а)? (?:вам\s+)?карточку)/i;
  const CARD_DROP_PARSE_RE = /(?:вам\s+)?выпала\s+(?:карта|карточка)\s+(.+?)(?:\s*\(([A-ZА-Я0-9+-]+)\))?(?:[.!]|$)/i;

  const DEFAULT_STATE = {
    siteOrigin: REMANGA_PRIMARY,
    activeTab: 'chapters',
    settings: {
      sourceMode: 'catalog',
      genres: '',
      categories: '',
      titleDirs: '',
      pageTitleDirs: '',
      chapterCount: 10,
      catalogPages: 3,
      minChapters: 50,
      maxChapters: '',
      chaptersPerTitle: 5,
      ordering: '-chapter_date',
      skipLocked: true,
      openChapterPages: false,
      backgroundReader: true,
      readerWaitMs: 1700,
      readerSimulationMode: 'turbo',
      chapterDelayMs: 850,
      selectedDeckId: '',
      commentsCount: 10,
      commentText: 'норм\nнеплохо\nинтересно',
      deleteComments: true,
      dailyChaptersTarget: 250,
      dailyLikesTarget: 120,
      farmMaxChapters: 150,
      normaAutoBg: false,   // фоновая авто-норма молний через chrome.alarms — закрывает норму без открытой вкладки ReManga
      normaAutoBgConfigured: false, // миграция старых профилей; сохраняет явное решение пользователя выключить фон
      murimRaidAuto: false,
      murimDailyAuto: false,
      murimPvp: false,
      murimCatacombsAuto: false,
      murimPotionsAuto: false,
      murimScrollsAuto: false,
      murimRaidMode: 'safe',
      murimCatacombStars: 1,
      murimCatacombMiniGamePolicy: 'pause',
      murimEnhanceProtectedIds: [],
      premiumPlusEnabled: false,
      premiumPlusThemeId: 0,
      premiumPlusThemeName: '',
      premiumPlusThemeCss: '',
      premiumPlusPreview: '',
      premiumPlusBgId: 0,
      premiumPlusBgName: '',
      premiumPlusBgImage: '',
      premiumPlusAvatarId: 0,
      premiumPlusAvatarName: '',
      premiumPlusAvatarImage: '',
      premiumPlusFrameId: 0,
      premiumPlusFrameName: '',
      premiumPlusFrameImage: '',
      ppHidePromo: false,
      ppHideRecommend: false,
      ppHideAvatarPremium: false,
      ppHideProfilePremium: false,
      ppPseudoPremium: false,
      ppViewPrivate: false,
      guildOnPage: true,           // показывать карточку гильдии поверх страницы гильдии
      guildOnPageSide: 'right',    // сторона карточки: 'right' | 'left'
      guildShowDescription: true,
      guildTop10Only: false,
      guildBonusesCollapsed: false,
      guildShowPosts: true,
      profileOnlineOnPage: true,   // карточка «был в сети» под полосой уровня на профилях
      profileInsightsOnPage: true, // публичная статистика из профиля, которую сайт не выводит в шапке
      helperTheme: 'midnight',
      hideCityDataHealth: false,
      hideCityPromoModal: false,
      cityHealthOnlyInCity: false,
      cityHealthFailureThreshold: 3
    },
    lightning: { day: '', commentsDone: 0, chaptersBaseline: null, userId: 0, readingPlateau: false, readingSafetyReached: false },
    pendingCommentDeletes: [],
    likeHistory: [],
    readerTabId: null,
    running: null,
    stopRequested: false,
    plan: [],
    packs: [],
    deckSniperProfiles: {},
    deckSniperAccountId: '',
    pendingPack: null,
    cardInventory: null,
    stats: {
      chaptersRead: 0,
      cardSignals: 0,
      packsOpened: 0,
      inventoryCards: 0,
      inventoryUniqueCards: 0,
      newCardsFound: 0,
      rewardCardDrops: 0,
      rewardCoins: 0,
      rewardEvents: 0,
      lastRewardAt: null,
      lastRewardKey: '',
      lastInventoryCheckAt: null,
      lastCardDrop: null,
      lastCardNotificationUuid: '',
      lastMergeCard: null,
      cardDropLog: [],
      lastRunAt: null,
      cardNotificationGraceUntil: null
    },
    logs: [],
    signals: []
  };

  const tagDirectoryCache = { genres: null, categories: null };
  const titleDetailsCache = new ReMangaRuntime.RequestCache(150);
  const chapterPageCache = new ReMangaRuntime.RequestCache(240);
  let farmUntilCardActive = false;
  let activeLightningRunId = '';
  let readingActive = false;
  const RESUME_ALARM = 'rh-resume-run';
  const LIGHTNING_COMMENT_ALARM = 'rh-lightning-comment-next';
  const LIGHTNING_READING_ALARM = 'rh-lightning-reading-credit';
  // Серверное подтверждение комментариев иногда запаздывает (billing лагает на минуты).
  // Прогон не должен зависать в «Проверяю начисления» навсегда: общий лимит ожидания
  // (сумма всех перепроверок прогона) — после него прогон завершается, published
  // комментарии остаются сохранёнными, но ничего не помечается выполненным.
  const SETTLEMENT_MAX_WAIT_MS = 20 * 60 * 1000;
  // Фоновая дозачёт-сверка после закрытия прогона: billing remanga отстаёт
  // от публикаций на минуты-часы и «комментарии 7/10 при 10 опубликованных»
  // на этом уже дважды заканчивало день без подтверждения.
  const COMMENT_SETTLE_FOLLOWUP_MAX_MS = 45 * 60 * 1000;
  const COMMENT_SETTLE_FOLLOWUP_STEP_MS = 3 * 60 * 1000;
  const READING_SAFETY_STEP = 100;
  const READING_HARD_LIMIT = 400;
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === LIGHTNING_READING_ALARM) checkReadingCredit().catch(error => logError('Сверка чтения нормы остановлена', error));
    if (alarm.name === RESUME_ALARM) resumeInterruptedRun().catch(error => logError('Восстановление приостановлено', error));
    if (alarm.name === LIGHTNING_COMMENT_ALARM) {
      resumeWaitingLightningComments().catch(error => logError('Не удалось продолжить комментарии нормы', error));
    }
  });
  async function resumeWaitingLightningComments() {
    await runnerReady;
    const state = await getState(), saved = state.running;
    if (saved?.type !== 'lightning' || saved.status !== 'waiting') {
      await checkCommentSettleFollowup().catch(error => logError('Фоновая сверка комментариев остановлена', error));
      return;
    }
    if (state.stopRequested || activeLightningRunId) return;
    // Claim in-memory ownership before awaiting storage: another alarm must not
    // restore the same waiting run in the gap before runLightning takes over.
    activeLightningRunId = saved.runId;
    try {
      const claimed = await updateState(next => {
        if (next.running?.runId === saved.runId && next.running.status === 'waiting' && !next.stopRequested) {
          next.running.status = 'running';
          next.running.nextActionAt = null;
          next.running.current = 'Продолжаю выполнение дневной нормы';
        }
        return next;
      });
      if (!claimed.stopRequested && claimed.running?.runId === saved.runId && claimed.running.status === 'running') {
        await runLightning({ mode: saved.mode || 'all', claimed: true, runId: saved.runId });
      }
    } finally { if (activeLightningRunId === saved.runId) activeLightningRunId = ''; }
  }

  const shopItemCache = {};
  const shopItemTimes={};
  const packActions = new ReMangaRuntime.SerialQueue();
  const deckSniperActions = new ReMangaRuntime.SerialQueue();
  const notificationActions = new ReMangaRuntime.SerialQueue();
  const notificationCleanups = new ReMangaRuntime.SerialQueue();
  // wiring-объекты из опциональных модулей: их неудачный импорт не должен ронять
  // воркер на старте (до этого это давало «ReMangaFeatures is not defined»).
  // При сбое строится заглушка, которая бросит понятную ошибку только в
  // конкретном действии; факт деградации виден в SailorBootReport.
  const guardWiring = (moduleName, namespace, build) => {
    try {
      return build();
    } catch (error) {
      globalThis.SailorBootReport.push({ module: moduleName, ok: false, wiring: `${namespace}: ${String(error?.message || error).slice(0, 180)}` });
      return new Proxy({}, {
        get() { throw new Error(`${namespace} недоступен: модуль ${moduleName} не загрузился — перезапусти воркер (скрипт запуска).`); }
      });
    }
  };
  const apiFeatures = guardWiring('api-features.js', 'ReMangaFeatures', () => ReMangaFeatures.create(apiGet));
  const ticketPurchases = guardWiring('ticket-purchases.js', 'ReMangaTicketPurchases', () => ReMangaTicketPurchases.create({
    storage: chrome.storage.local,
    get: async path => apiGet(path, await getState()),
    post: async (path, body) => apiPost(path, body, await getState()),
    sleep: ms => new Promise(resolve => setTimeout(resolve, ms))
  }));
  const normaNative = guardWiring('norma-native.js', 'ReMangaNormaNative', () => ReMangaNormaNative.create({
    get: apiGet, post: apiPost, sleep: lightningSleepInterruptible,
    assertAccount: async (accountId, state) => {
      const profile = await getCurrentUserProfile(state);
      if (Number(profile?.content?.id || profile?.id) !== Number(accountId)) throw Error('Аккаунт изменился перед выполнением нормы.');
    }
  }));
  const packArtwork = guardWiring('pack-covers.js', 'ReMangaPackCovers', () => ReMangaPackCovers.create({ metadata: id => apiGet(`/api/v2/shop/decks/${id}/`) }));
  const taskReceipts = guardWiring('task-receipts.js', 'ReMangaTaskReceipts', () => ReMangaTaskReceipts.create(chrome.storage.local));
  const battlepassSettingsWrites = new ReMangaRuntime.SerialQueue();
  const sequentialReading = guardWiring('reading-queue.js', 'ReMangaReadingQueue', () => ReMangaReadingQueue.create({ api: apiGet, candidates: collectTitleCandidates,
    progress: (titleId, accountId, state) => apiFeatures.progress(titleId, accountId, state),
    recent: (accountId, state) => apiFeatures.recentTitles(accountId, state),
    isLocked: isLockedChapter, isViewed: isViewedChapter, isLicensed: getTitleLicenseBlockReason }));

  chrome.runtime.onInstalled.addListener(() => {
    getState().then(state => saveState(state)).catch(() => {});
  });

  // v0.8.1: старый будильник мигрирован на единый persisted Murim worker.
  // Оставляем только очистку имени, чтобы обновление не держало два минутных
  // планировщика и не будило вкладку сайта параллельно с API worker.
  const MURIM_ALARM = 'sailorm-murim-auto';
  function clearMurimAlarm() { try { chrome.alarms.clear(MURIM_ALARM); } catch (_e) {} }
  chrome.runtime.onStartup.addListener(clearMurimAlarm);
  chrome.runtime.onInstalled.addListener(clearMurimAlarm);
  chrome.alarms.onAlarm.addListener(alarm => { if (alarm.name === MURIM_ALARM) clearMurimAlarm(); });

  // ===== Фоновая авто-норма молний через chrome.alarms — закрывает дневную норму ДАЖE БЕЗ открытой
  // вкладки ReManga (в отличие от settings.normaAuto, который крутит таймер в контент-скрипте). runLightning
  // живёт в этом SW, вкладка не нужна: по будильнику проверяем норму и дочитываем недостающее. Настройка —
  // settings.normaAutoBg (тумблер в панели). =====
  const NORMA_ALARM = 'sailorm-norma-auto';
  const NORMA_RESET_ALARM = 'sailorm-norma-next-day';
  const NORMA_PERIOD_MIN = 3;
  const LIGHTNING_RUN_ALARM = 'rh-lightning-run-watchdog';
  const normaAlarmActions = new ReMangaRuntime.SerialQueue();

  function nextNormaAutoStartMs() {
    const shiftedNow = new Date(Date.now() + 3 * 3600 * 1000);
    const date = shiftedNow.toISOString().slice(0, 10);
    // The next 00:00 MSK is 21:00 UTC on the preceding UTC calendar date.
    return Date.parse(`${date}T00:00:00.000Z`) + 24 * 3600 * 1000 - 3 * 3600 * 1000;
  }

  function nextNormaDayBoundaryMs() {
    return nextNormaAutoStartMs();
  }

  async function isNormaAutoBgOn() {
    try {
      const st = await getState();
      if (st.settings?.normaAutoBg === true) return true;
      if (st.settings?.normaAuto !== true) return false;
      // An open ReManga tab is sufficient; it need not be active, visible or awake.
      return (await chrome.tabs.query({})).some(tab => isRemangaPageUrl(tab.url || tab.pendingUrl));
    } catch (_e) { return false; }
  }
  async function scheduleNormaAlarm() {
    const existing = await chrome.alarms.get(NORMA_ALARM);
    if (existing?.periodInMinutes === NORMA_PERIOD_MIN) return;
    await chrome.alarms.create(NORMA_ALARM, { when: Date.now() + NORMA_PERIOD_MIN * 60000, periodInMinutes: NORMA_PERIOD_MIN });
  }
  function scheduleNormaResetAlarm() { try { chrome.alarms.create(NORMA_RESET_ALARM, { when: nextNormaDayBoundaryMs() }); } catch (_e) {} }
  function clearNormaAlarm() { try { chrome.alarms.clear(NORMA_ALARM); } catch (_e) {} }
  function clearNormaResetAlarm() { try { chrome.alarms.clear(NORMA_RESET_ALARM); } catch (_e) {} }
  async function normaBgDoneForToday() {
    const state = await getState();
    const day = lightningTodayKey();
    return state.lightning?.day === day && state.lightning?.normaAutoBgDoneDay === day;
  }
  function ensureNormaAlarm() { return normaAlarmActions.run(syncNormaAutoAlarms); }
  async function syncNormaAutoAlarms() {
    if (!(await isNormaAutoBgOn())) {
      clearNormaAlarm(); clearNormaResetAlarm();
      return;
    }
    if (await normaBgDoneForToday()) {
      clearNormaAlarm(); scheduleNormaResetAlarm();
      return;
    }
    scheduleNormaResetAlarm(); await scheduleNormaAlarm();
  }

  async function markNormaBackgroundDone() {
    await chrome.alarms.clear(LIGHTNING_READING_ALARM);
    await updateState(next => { delete ensureLightningDay(next).readingCreditPending; return next; });
    if (!(await isNormaAutoBgOn())) return;
    const day = lightningTodayKey();
    await updateState(next => {
      const lt = ensureLightningDay(next);
      lt.normaAutoBgDoneDay = day;
      return next;
    });
    await ensureNormaAlarm();
  }

  let normaAutoBgRunning = false;
  async function runNormaAutoNow() {
    await runnerReady;
    if (normaAutoBgRunning) return;
    if (!(await isNormaAutoBgOn())) { clearNormaAlarm(); return; }
    const initial = await getState();
    if (normaAutoBgRunning || initial.running || initial.resumeRun) return;
    if (initial.lightning?.normaAutoBgDoneDay && initial.lightning.day === lightningTodayKey()
      && initial.lightning.normaAutoBgDoneDay === lightningTodayKey()) return;
    normaAutoBgRunning = true;
    try {
      const norma = await getNormaStatus();
      // The user can disable the switch while this server check is in flight.
      if (!(await isNormaAutoBgOn()) || (await getState()).running) return;
      if (norma.lockedManual || norma.normaDone) {
        await markNormaBackgroundDone();
        return;
      } // only a verified complete norm (or explicit user mark) stops today's poll
      if (!norma.loginRewardConfirmed) return; // Keep the three-minute alarm until login credit arrives.
      // Защитный потолок останавливает чтение, но не доказывает выполнение.
      // При достигнутом потолке и закрытых комментариях пустые повторы не нужны.
      // At the reading safety stop, don't keep reacquiring the runner solely
      // to wait for a comment's delayed billing receipt. All submitted comments
      // remain queued for later verification/cleanup; the user must be able to
      // explicitly extend the reading limit while one receipt is pending.
      if (norma.readingSafetyReached && (norma.commentsOk
        || Number(norma.commentsDone || 0) >= Number(norma.commentsTarget || 0))) return;
      await runLightning({ mode: 'all', automatic: true }); // дочитывает главы + комменты до нормы
    } catch (error) {
      await updateState(next => {
        pushLog(next, 'warn', `Фоновая авто-норма: ${error?.message || error}`);
        return next;
      }).catch(() => {});
    }
    finally { normaAutoBgRunning = false; }
  }

  chrome.runtime.onInstalled.addListener(() => { ensureNormaAlarm(); });
  chrome.runtime.onStartup.addListener(() => { ensureNormaAlarm(); });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === NORMA_ALARM) runNormaAutoNow();
    if (alarm.name === NORMA_RESET_ALARM) {
      clearNormaResetAlarm();
      ensureNormaAlarm().then(() => isNormaAutoBgOn()).then(on => { if (on) runNormaAutoNow(); });
    }
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes[STORE_KEY]) return;
    const change = changes[STORE_KEY], before = change.oldValue?.settings || {}, after = change.newValue?.settings || {};
    if (before.normaAuto === after.normaAuto && before.normaAutoBg === after.normaAutoBg) return;
    ensureNormaAlarm().then(() => { if (after.normaAuto || after.normaAutoBg) runNormaAutoNow(); });
  });
  const refreshNormaTabEligibility = () => ensureNormaAlarm().catch(() => {});
  chrome.tabs.onCreated.addListener(tab => { if (isRemangaPageUrl(tab.url || tab.pendingUrl)) refreshNormaTabEligibility(); });
  chrome.tabs.onUpdated.addListener((_id, change, tab) => {
    if (change.url || (change.status === 'complete' && isRemangaPageUrl(tab.url))) refreshNormaTabEligibility();
  });
  chrome.tabs.onRemoved.addListener(refreshNormaTabEligibility);

  function hasResumableNorma(state) {
    // Storage changes omit oldValue on insertion and newValue on removal.
    return !!(state && !state.stopRequested && ((state.running?.type === 'lightning' && state.running.resumable)
      || state.resumeRun?.type === 'lightning'));
  }
  async function syncLightningRunnerAlarm() {
    const state = await getState();
    if (!hasResumableNorma(state)) { await chrome.alarms.clear(LIGHTNING_RUN_ALARM); return; }
    if (!await chrome.alarms.get(LIGHTNING_RUN_ALARM)) {
      await chrome.alarms.create(LIGHTNING_RUN_ALARM, { periodInMinutes: 0.5 });
    }
  }
  let lightningWatchdogRunning = false;
  async function wakeLightningRunner() {
    await runnerReady;
    if (lightningWatchdogRunning || activeLightningRunId) return;
    lightningWatchdogRunning = true;
    try {
      const state = await getState();
      if (!hasResumableNorma(state)) return;
      const saved = state.resumeRun || state.running;
      if (activeLightningRunId) return;
      if (!state.resumeRun && state.running?.status === 'waiting') {
        // Waiting comments belong to their one-shot alarm. Repair a missing
        // alarm instead of competing with its callback at the same deadline.
        if (!await chrome.alarms.get(LIGHTNING_COMMENT_ALARM)) await chrome.alarms.create(LIGHTNING_COMMENT_ALARM,
          { when: Math.max(Date.now() + 1000, Number(saved.nextActionAt || 0)) });
        return;
      }
      if (Number(saved.resumeAt || saved.nextActionAt || 0) > Date.now()) return;
      if (!state.resumeRun) await recoverStaleRunner();
      await resumeInterruptedRun();
    } finally { lightningWatchdogRunning = false; await syncLightningRunnerAlarm(); }
  }
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === LIGHTNING_RUN_ALARM) wakeLightningRunner().catch(error => logError('Восстановление фоновой нормы остановлено', error));
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    const change = changes[STORE_KEY];
    if (area === 'local' && change && hasResumableNorma(change.oldValue) !== hasResumableNorma(change.newValue)) {
      syncLightningRunnerAlarm().catch(() => {});
    }
  });
  clearMurimAlarm();

  // Лёгкий сторож карточных уведомлений. Будильник существует постоянно, но
  // сетевой запрос делает только во время чтения/нормы/фарма. В остальное время
  // это одно чтение локального state, поэтому запуск сайта и расширения не тормозит.
  const CARD_NOTIFICATION_ALARM = 'sailorm-card-notifications';
  function ensureCardNotificationAlarm() {
    try { chrome.alarms.create(CARD_NOTIFICATION_ALARM, { periodInMinutes: 1 }); } catch (_e) {}
  }
  async function pollCardNotificationWhileRunning(force = false) {
    const current = await getState();
    const isReading = ['reading', 'cards', 'lightning'].includes(String(current.running?.type || ''));
    const graceUntil = Math.max(
      Number(current.stats?.cardNotificationGraceUntil || 0),
      Number(current.stats?.lastRunAt || 0) + 5 * 60 * 1000
    );
    if (!force && !isReading && Date.now() > graceUntil && !current.notificationCatchup) return;
    await syncLatestCardNotification(null).catch(() => {});
  }
  chrome.runtime.onInstalled.addListener(ensureCardNotificationAlarm);
  chrome.runtime.onStartup.addListener(() => { ensureCardNotificationAlarm(); pollCardNotificationWhileRunning(true); });
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === CARD_NOTIFICATION_ALARM) pollCardNotificationWhileRunning();
  });
  ensureCardNotificationAlarm();

  // One precise alarm wakes the service worker for the nearest armed deck.
  // It works with every ReManga tab asleep; the browser and this profile must remain running.
  const DECK_SNIPER_ALARM = 'sailorm-deck-sniper';
  const DECK_SNIPER_CATALOG_ALARM = 'sailorm-deck-sniper-catalog';
  async function scheduleDeckSniper() {
    const state = await getState();
    const activeId = String(state.deckSniperAccountId || '');
    const activeProfiles = activeId && state.deckSniperProfiles?.[activeId]
      ? { [activeId]: state.deckSniperProfiles[activeId] } : {};
    const nextAt = ReMangaDeckSniperPolicy.nextWake(activeProfiles);
    await chrome.alarms.clear(DECK_SNIPER_ALARM);
    if (nextAt) await chrome.alarms.create(DECK_SNIPER_ALARM, { when: nextAt });
    await updateState(next => {
      for (const profile of Object.values(next.deckSniperProfiles || {})) profile.nextWakeAt = nextAt || 0;
      return next;
    });
    return nextAt;
  }
  async function scheduleDeckSniperCatalog() {
    const state = await getState();
    const activeId = String(state.deckSniperAccountId || '');
    const profile = activeId ? state.deckSniperProfiles?.[activeId] : null;
    const enabled = Boolean(profile && (profile.enabled || Number(profile.lastCatalogAt) > 0));
    await chrome.alarms.clear(DECK_SNIPER_CATALOG_ALARM);
    if (enabled) await chrome.alarms.create(DECK_SNIPER_CATALOG_ALARM, { delayInMinutes: 60, periodInMinutes: 60 });
  }
  chrome.runtime.onInstalled.addListener(() => {
    scheduleDeckSniper().catch(() => {});
    scheduleDeckSniperCatalog().catch(() => {});
  });
  chrome.runtime.onStartup.addListener(() => deckSniperActions.run(async () => {
    await refreshDeckSniperCatalog({ background: true }).catch(() => {});
    return runDeckSniper('startup');
  }).catch(() => {}));
  chrome.alarms.onAlarm.addListener(alarm => {
    if (alarm.name === DECK_SNIPER_ALARM) deckSniperActions.run(() => runDeckSniper('alarm')).catch(() => {});
    if (alarm.name === DECK_SNIPER_CATALOG_ALARM) {
      deckSniperActions.run(() => refreshDeckSniperCatalog({ background: true })).catch(() => {});
    }
  });
  scheduleDeckSniper().catch(() => {});
  scheduleDeckSniperCatalog().catch(() => {});

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = String(message?.action || '');
    // Чужие сообщения (battlepass использует message.type) — не трогаем, пусть их слушатель ответит.
    if (!action) return false;
    (async () => {
      await runnerReady;
      switch (action) {
        case 'rh_clear_notifications':
          return notificationCleanups.run(() => deleteNotificationBatch(message, sender));
        case 'rh_sync_card_notifications':
          return syncLatestCardNotification();
        case 'rh_dismiss_card_notice':
          return updateState(next => {
            const ids = Array.isArray(message.ids) ? message.ids.slice(0, 60).map(String) : [];
            next.dismissedCardNotices = [...new Set([...(next.dismissedCardNotices || []), ...ids])].slice(-500);
            return next;
          });
        case 'rh_pack_cover':
          return packArtwork.load(message.deckId, message.candidates || [], Boolean(message.force));
        case 'rh_bp_settings':
          return battlepassSettingsWrites.run(async () => {
            const key = 'smbp-settings';
            const raw = (await chrome.storage.local.get(key))[key] || {};
            const accountId = String(message.accountId || '');
            const profiles = { ...(raw.accountProfiles || {}) };
            if (accountId) profiles[accountId] = { ...(profiles[accountId] || {}), ...(message.scopedPatch || {}) };
            const next = { ...raw, ...(message.globalPatch || {}), accountProfiles: profiles };
            await chrome.storage.local.set({ [key]: next });
            return next;
          });
        case 'rh_task_receipt': {
          const user = await apiGet('/api/v2/users/current/', await getState());
          return taskReceipts(message.operation, user.id, message.taskId, message.token);
        }
        case 'rh_reading_plan': {
          const current = await getState();
          return sequentialReading.plan(current, { limit: message.limit, excludeDirs: message.excludeDirs,
            excludeChapterIds: message.excludeChapterIds, quickStart: message.quickStart === true });
        }
        case 'rh_reading_accepted':
          return sequentialReading.accepted(Number(message.chapterId), await getState());
        case 'rh_transport': {
          const origin = sender.tab?.url ? new URL(sender.tab.url).origin : 'https://remanga.org';
          const url = new URL(message.url, origin);
          if (url.origin !== 'https://api.remanga.org' || !url.pathname.startsWith('/api/')) throw new Error('Недопустимый API адрес');
          const response = await ReMangaApi.fetch(url.href, { method: message.method, body: message.body,
            headers: message.headers }, { siteOrigin: origin });
          return { status: response.status, headers: Object.fromEntries(response.headers), body: await response.text() };
        }
        case 'rh_get_state':
          return getState();
        case 'rh_ticket_purchase':
          return ticketPurchases(message);
        case 'rh_set_active_tab':
          return setActiveTab(message.tab);
        case 'rh_save_settings':
          return saveSettings(message.settings || {});
        case 'rh_clear_logs':
          return clearLogs();
        case 'rh_clear_signals':
          return clearSignals();
        case 'rh_scan_card_inventory':
          return scanCardInventoryNow();
        case 'rh_scan_full_inventory':
          return scanFullInventoryNow();
        case 'rh_merge_cards':
          return mergeCardsNow(message.itemIds, message.type, message.selection);
        case 'rh_stop':
          return requestStop();
        case 'rh_record_signal':
          return recordSignal(message.signal || {}, sender);
        case 'rh_collect_page_titles':
          return collectPageTitles();
        case 'rh_plan_chapters':
          return planChapters();
        case 'rh_start_reading':
          startRun('reading').catch(error => logError('Чтение остановлено', error));
          return getState();
        case 'rh_start_card_farm':
          farmUntilCard({ continuous: true }).catch(error => logError('Фарм карточек остановлен', error));
          return getState();
        case 'rh_start_card_farm_until_card':
          farmUntilCard({ maxChapters: message.maxChapters }).catch(error => logError('Farm until card stopped', error));
          return getState();
        case 'rh_norma_auto_tick':
          await ensureNormaAlarm();
          runNormaAutoNow().catch(error => logError('Авто-норма остановлена', error));
          return getState();
        case 'rh_run_lightning':
          {
            const mode = message.mode || 'all';
            const automatic = message.automatic === true;
            if (automatic) {
              const status = await getNormaStatus();
              if (status.lockedManual || status.normaDone) {
                await markNormaBackgroundDone();
                return getState();
              }
            }
            const started = await beginLightningRun(mode);
            const runId = String(started.running?.runId || '');
            runLightning({ mode, automatic, claimed: true, runId }).catch(error => logError('Молнии остановлены', error));
            return started;
          }
        case 'rh_run_comments':
          runLightning({ mode: 'comments' }).catch(error => logError('Молнии остановлены', error));
          return getState();
        case 'rh_lightning_status':
          return lightningStatus({ force: message.force === true });
        case 'rh_lightning_probe_snapshot':
          return lightningProbeSnapshot();
        case 'rh_lightning_pace_probe':
          return runLightningPaceProbe(message.chapters, message.pace);
        case 'rh_lightning_pace_confirm':
          return confirmLightningFastPace();
        case 'rh_lightning_probe_read':
          return runLightningPostNormRead(message.chapters);
        case 'rh_lightning_probe_comment':
          return runLightningPostNormComment(message.text);
        case 'rh_subscription_status':
          return getSubscriptionStatus();
        case 'rh_set_norma_lock':
          return setNormaLock(message.locked);
        case 'rh_norma_reading_extend':
          return extendNormaReading();
        case 'rh_run_likes':
          runLikes().catch(error => logError('Лайки остановлены', error));
          return getState();
        case 'rh_like_status':
          return likeStatus();
        case 'rh_clear_like_history':
          return updateState(next => { next.likeHistory = []; return next; });
        case 'rh_list_shop_items':
          return listShopItems(message.type, message.pages);
        case 'rh_set_premium_item':
          return setPremiumItem(message);
        case 'rh_list_packs':
          return packActions.run(() => refreshPacks(false,message.passive===true));
        case 'rh_open_pack':
          return openSelectedPack(message.deckId, message.accountId);
        case 'rh_choose_pack_card':
          return choosePendingPackCard(message.cardId);
        case 'rh_list_shop_decks':
          return listShopDecks(await getState(), message.category, message.page);
        case 'rh_deck_sniper_catalog':
          return refreshDeckSniperCatalog();
        case 'rh_deck_sniper_toggle':
          return setDeckSniperEnabled(message.enabled);
        case 'rh_deck_sniper_configure':
          return configureDeckSniperTarget(message);
        case 'rh_deck_sniper_run':
          return deckSniperActions.run(() => runDeckSniper('manual'));
        case 'rh_deck_pool':
          return getDeckPool(message.deckId, await getState(), message.accountId);
        case 'rh_fetch_tg':
          return fetchTelegramPosts(message.url);
        case 'rh_city':
          if (!globalThis.SailorCityBackground) throw new Error('Модуль City Cards не загрузился.');
          return globalThis.SailorCityBackground.handle(message.command || 'status', message.payload || {});
        case 'rh_murim_server_status':
          return globalThis.SailorMurimBackground?.status?.() || null;
        case 'rh_murim_server_run':
          if (!globalThis.SailorMurimBackground?.runNow) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.runNow(message.options || {});
        case 'rh_murim_server_stop':
          if (!globalThis.SailorMurimBackground?.stop) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.stop('stopped');
        case 'rh_murim_server_configure':
          if (!globalThis.SailorMurimBackground?.configure) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.configure(message.config || {});
        case 'rh_murim_server_smoke':
          if (!globalThis.SailorMurimBackground?.smoke) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.smoke();
        case 'rh_murim_server_enhance':
          if (!globalThis.SailorMurimBackground?.enhance) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.enhance(message.cardId, { minChance: message.minChance });
        case 'rh_murim_server_export':
          return globalThis.SailorMurimBackground?.exportConfig?.() || null;
        case 'rh_murim_server_import':
          if (!globalThis.SailorMurimBackground?.importConfig) throw new Error('Murim worker не загружен');
          return globalThis.SailorMurimBackground.importConfig(message.payload);
        default:
          throw new Error(`Неизвестная команда: ${action}`);
      }
    })()
      .then(data => sendResponse({ ok: true, data }))
      .catch(error => sendResponse({ ok: false, error: error?.message || String(error),
        ...(action === 'rh_task_receipt' ? {code:error?.code,retryAt:error?.retryAt} : {}) }));
    return true;
  });

  async function getState() {
    const stored = await chrome.storage.local.get(STORE_KEY);
    const state = mergeState(stored[STORE_KEY] || {});
    stateSnapshots.set(state, structuredClone(state));
    return state;
  }

  // Тянет публичную веб-превью ТГ-канала (t.me/s/<channel>) и достаёт тексты постов.
  // Фон имеет host_permissions на t.me → CORS не мешает (в отличие от контент-скрипта).
  async function fetchTelegramPosts(url) {
    const parsed = new URL(String(url || ''));
    if (parsed.protocol !== 'https:' || parsed.hostname.toLowerCase() !== 't.me'
      || !/^\/s\/[a-zA-Z0-9_]+\/?$/.test(parsed.pathname)) {
      throw new Error('Недопустимый адрес Telegram-превью');
    }
    const response = await ReMangaRuntime.boundedFetch(parsed.href, { method: 'GET', headers: { accept: 'text/html,*/*' } });
    const html = await response.text();
    const texts = [];
    const re = /<div class="tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>\s*<\/div>/g;
    let m;
    while ((m = re.exec(html)) !== null && texts.length < 60) {
      const t = m[1]
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(+d))
        .replace(/&[a-z]+;/gi, ' ')
        .replace(/\s+/g, ' ').trim();
      if (t) texts.push(t);
    }
    return { ok: response.ok, status: response.status, texts };
  }

  async function saveState(state) {
    return stateWrites.run(async () => {
      const current = await getState();
      const base = stateSnapshots.get(state);
      return persistState(base ? ReMangaRuntime.mergeChanges(base, state, current) : state);
    });
  }

  async function persistState(state) {
    const next = mergeState(state || {});
    next.logs = trimArray(next.logs, LOG_LIMIT);
    next.signals = trimArray(next.signals, SIGNAL_LIMIT);
    next.plan = trimArray(next.plan, PLAN_LIMIT);
    next.pendingCommentDeletes = trimArray(next.pendingCommentDeletes, 40);
    await chrome.storage.local.set({ [STORE_KEY]: next });
    stateSnapshots.set(next, structuredClone(next));
    return next;
  }

  function mergeState(state) {
    const settings = { ...DEFAULT_STATE.settings, ...(state.settings || {}) };
    const stats = { ...DEFAULT_STATE.stats, ...(state.stats || {}) };
    const running = normalizeRunningState(state.running || null, stats);
    return {
      ...DEFAULT_STATE,
      ...state,
      settings,
      running,
      stopRequested: running ? Boolean(state.stopRequested) : false,
      pendingPack: state.pendingPack || null,
      stats,
      logs: Array.isArray(state.logs) ? state.logs : [],
      signals: Array.isArray(state.signals) ? state.signals : [],
      plan: Array.isArray(state.plan) ? state.plan : [],
      packs: Array.isArray(state.packs) ? state.packs : [],
      deckSniperProfiles: Object.fromEntries(Object.entries(state.deckSniperProfiles || {})
        .slice(-10).map(([id, profile]) => [String(id), ReMangaDeckSniperPolicy.normalizeProfile(profile)])),
      pendingCommentDeletes: Array.isArray(state.pendingCommentDeletes) ? state.pendingCommentDeletes : []
    };
  }

  function normalizeRunningState(running, stats) {
    if (!running) return null;
    // Legacy lightning markers have no run id and cannot belong to a live runner
    // after an extension/profile restart.
    if (running.type === 'lightning' && !running.runId) return null;
    const status = String(running.status || '');
    // Stop age starts at the stop request. A long-lived active runner must retain
    // its marker and stopRequested until its own loop acknowledges cancellation.
    const owned = running.type === 'lightning'
      ? Boolean(running.runId && running.runId === activeLightningRunId)
      : readingActive;
    if (status === 'stopping' && owned) return running;
    const lastActivity = Math.max(Number(running.stoppingAt || 0), Number(stats?.lastRunAt || 0), Number(running.startedAt || 0));
    if (status === 'stopping' && lastActivity && Date.now() - lastActivity > 45000) {
      return null;
    }
    return running;
  }

  function trimArray(value, limit) {
    return Array.isArray(value) ? value.slice(0, limit) : [];
  }

  async function updateState(mutator) {
    return stateWrites.run(async () => {
      const state = await getState();
      const result = await mutator(state);
      return persistState(result || state);
    });
  }

  async function setActiveTab(tab) {
    return updateState(state => {
      state.activeTab = String(tab || 'chapters');
      return state;
    });
  }

  async function saveSettings(settings) {
    return updateState(state => {
      const { siteOrigin, ...nextSettings } = settings || {};
      state.settings = normalizeSettings({ ...state.settings, ...nextSettings });
      state.siteOrigin = normalizeOrigin(siteOrigin || state.siteOrigin || REMANGA_PRIMARY);
      return state;
    });
  }

  function normalizeSettings(settings) {
    const next = { ...DEFAULT_STATE.settings, ...(settings || {}) };
    next.chapterCount = clampInt(next.chapterCount, 1, 100, 10);
    next.catalogPages = clampInt(next.catalogPages, 1, 12, 3);
    next.minChapters = next.minChapters === '' ? '' : clampInt(next.minChapters, 0, 10000, 0);
    next.maxChapters = next.maxChapters === '' ? '' : clampInt(next.maxChapters, 1, 10000, 0);
    next.chaptersPerTitle = clampInt(next.chaptersPerTitle, 1, 50, 5);
    next.readerWaitMs = clampInt(next.readerWaitMs, 400, 30000, 1700);
    next.readerSimulationMode = ['turbo', 'fast', 'balanced', 'natural'].includes(next.readerSimulationMode)
      ? next.readerSimulationMode
      : 'turbo';
    next.chapterDelayMs = clampInt(next.chapterDelayMs, 100, 60000, 850);
    next.sourceMode = ['catalog', 'direct', 'page'].includes(next.sourceMode) ? next.sourceMode : 'catalog';
    next.ordering = String(next.ordering || '-chapter_date');
    next.skipLocked = Boolean(next.skipLocked);
    next.openChapterPages = Boolean(next.openChapterPages);
    next.backgroundReader = next.backgroundReader !== false;
    // Дневная норма ReManga: комментарии фикс 10. Молнии за чтение НЕ имеют фикс.капа (история начислений:
    // разброс 20…80 событий/день) — награда исчерпывается плато. runLightningChapters читает пачками и
    // стопается, когда события перестали расти. dailyChaptersTarget = ПРЕДОХРАНИТЕЛЬ-потолок (250), а не цель.
    next.commentsCount = 10;
    next.commentText = String(next.commentText || 'норм').slice(0, 500) || 'норм';
    next.deleteComments = next.deleteComments !== false;
    delete next.commentCooldownMin; // кулдаун комментариев фиксированный — 1 минута
    // Настройки → «Показ»: скрытие блоков UI по вкладкам (фолбэт false = показывать)
    next.hideNormaLog = Boolean(next.hideNormaLog);
    next.hideNormaServerCard = Boolean(next.hideNormaServerCard);
    next.hideNormaMult = Boolean(next.hideNormaMult);
    next.hideLikesHistory = Boolean(next.hideLikesHistory);
    next.hideCardDrops = Boolean(next.hideCardDrops);
    next.hidePromoHistory = Boolean(next.hidePromoHistory);
    next.hideMurimLog = Boolean(next.hideMurimLog);
    next.hideCityDataHealth = Boolean(next.hideCityDataHealth);
    next.hideCityPromoModal = Boolean(next.hideCityPromoModal);
    next.cityHealthOnlyInCity = Boolean(next.cityHealthOnlyInCity);
    next.cityHealthFailureThreshold = [3,5,10].includes(Number(next.cityHealthFailureThreshold)) ? Number(next.cityHealthFailureThreshold) : 3;
    next.dailyChaptersTarget = 250;
    next.dailyLikesTarget = clampInt(next.dailyLikesTarget, 0, 500, 120);
    next.farmMaxChapters = clampInt(next.farmMaxChapters, 1, 1000, 150);
    next.premiumPlusEnabled = Boolean(next.premiumPlusEnabled);
    next.premiumPlusThemeId = clampInt(next.premiumPlusThemeId, 0, 1000000000, 0);
    next.premiumPlusThemeName = String(next.premiumPlusThemeName || '');
    next.premiumPlusThemeCss = String(next.premiumPlusThemeCss || '');
    next.premiumPlusPreview = String(next.premiumPlusPreview || '');
    next.premiumPlusBgId = clampInt(next.premiumPlusBgId, 0, 1000000000, 0);
    next.premiumPlusBgName = String(next.premiumPlusBgName || '');
    next.premiumPlusBgImage = String(next.premiumPlusBgImage || '');
    next.premiumPlusAvatarId = clampInt(next.premiumPlusAvatarId, 0, 1000000000, 0);
    next.premiumPlusAvatarName = String(next.premiumPlusAvatarName || '');
    next.premiumPlusAvatarImage = String(next.premiumPlusAvatarImage || '');
    next.premiumPlusFrameId = clampInt(next.premiumPlusFrameId, 0, 1000000000, 0);
    next.premiumPlusFrameName = String(next.premiumPlusFrameName || '');
    next.premiumPlusFrameImage = String(next.premiumPlusFrameImage || '');
    next.ppHidePromo = Boolean(next.ppHidePromo);
    next.ppHideRecommend = Boolean(next.ppHideRecommend);
    next.ppHideAvatarPremium = Boolean(next.ppHideAvatarPremium);
    next.ppHideProfilePremium = Boolean(next.ppHideProfilePremium);
    next.ppPseudoPremium = Boolean(next.ppPseudoPremium);
    next.ppViewPrivate = Boolean(next.ppViewPrivate);
    next.guildOnPage = next.guildOnPage !== false;   // дефолт вкл
    next.guildOnPageSide = next.guildOnPageSide === 'left' ? 'left' : 'right';
    next.guildShowDescription = next.guildShowDescription !== false;
    next.guildTop10Only = Boolean(next.guildTop10Only);
    next.guildBonusesCollapsed = Boolean(next.guildBonusesCollapsed);
    next.guildShowPosts = next.guildShowPosts !== false;
    const helperThemeAliases = { classic: 'black', nebula: 'aurora', sakura: 'midnight', solar: 'light' };
    next.helperTheme = helperThemeAliases[String(next.helperTheme)] || String(next.helperTheme || 'midnight');
    if (!['light', 'black', 'aurora', 'midnight', 'forest'].includes(next.helperTheme)) next.helperTheme = 'midnight';
    next.profileOnlineOnPage = next.profileOnlineOnPage !== false;   // дефолт вкл
    next.profileInsightsOnPage = next.profileInsightsOnPage !== false;
    return next;
  }

  function clampInt(value, min, max, fallback) {
    const number = Number.parseInt(value, 10);
    if (!Number.isFinite(number)) return fallback;
    return Math.max(min, Math.min(max, number));
  }

  async function clearLogs() {
    return updateState(state => {
      state.logs = [];
      return state;
    });
  }

  async function clearSignals() {
    return updateState(state => {
      state.signals = [];
      state.stats.cardSignals = 0;
      state.stats.newCardsFound = 0;
      state.stats.lastCardDrop = null;
      return state;
    });
  }

  async function scanCardInventoryNow() {
    const state = await getState();
    const snapshot = await snapshotCardInventory(state);
    return updateState(next => {
      applyInventorySnapshot(next, snapshot);
      pushLog(next, 'success', `Инвентарь карт проверен: ${snapshot.totalStacks} карт, ${snapshot.entries.length} уникальных.`);
      return next;
    });
  }

  async function requestStop() {
    await chrome.alarms.clear(RESUME_ALARM);
    await chrome.alarms.clear(LIGHTNING_RUN_ALARM);
    await chrome.alarms.clear(LIGHTNING_COMMENT_ALARM);
    await chrome.alarms.clear(LIGHTNING_READING_ALARM);
    return updateState(state => {
      if (state.lightning) {
        delete state.lightning.readingCreditPending;
        delete state.lightning.commentSettleFollowup;
      }
      state.stopRequested = true;
      state.resumeRun = null;
      state.farmSession = null;
      const startedAt = Number(state.running?.startedAt || 0);
      const isLightning = state.running?.type === 'lightning';
      const runId = String(state.running?.runId || '');
      // A live norm regularly lasts longer than two minutes. Only a marker
      // that does not belong to the current service-worker runner is stale.
      if (isLightning && (!runId || runId !== activeLightningRunId)) {
        state.running = null;
        state.stopRequested = false;
        pushLog(state, 'warn', 'Зависший запуск нормы снят. Серверный прогресс сохранён.');
        return state;
      }
      // A browser restart cannot resume an in-memory runner. Release its stale
      // marker immediately when the user presses Stop, preserving server progress.
      if (!isLightning && state.running && !readingActive && (!startedAt || Date.now() - startedAt > 120000)) {
        state.running = null;
        state.stopRequested = false;
        pushLog(state, 'warn', 'Зависший запуск снят. Засчитанный прогресс сохранён, норму можно продолжить.');
        return state;
      }
      if (state.running) {
        state.running.status = 'stopping';
        state.running.stoppingAt = Date.now();
        state.running.current = 'Останавливаю текущий этап…';
      }
      pushLog(state, 'warn', 'Остановка запрошена.');
      return state;
    });
  }

  async function logInfo(message, details) {
    return updateState(state => {
      pushLog(state, 'info', message, details);
      return state;
    });
  }

  async function logError(message, error) {
    return updateState(state => {
      pushLog(state, 'error', `${message}: ${error?.message || error}`);
      if (!readingActive && !activeLightningRunId) state.running = null;
      return state;
    });
  }

  function pushLog(state, type, message, details) {
    state.logs = [
      {
        time: Date.now(),
        type: String(type || 'info'),
        message: String(message || ''),
        details: details || null
      },
      ...(Array.isArray(state.logs) ? state.logs : [])
    ].slice(0, LOG_LIMIT);
  }

  async function recordSignal(signal, sender) {
    const normalized = normalizeSignal(signal, sender);
    await updateState(state => {
      state.signals = [normalized, ...(state.signals || [])].slice(0, SIGNAL_LIMIT);
      if (normalized.important) state.stats.cardSignals += 1;
      const payload = tryParseJson(normalized.text);
      if (payload) applyRewardsFromPayload(state, payload, { url: normalized.url, source: normalized.kind });
      recordDomCardDropSignal(state, normalized);
      return state;
    });
    if (normalized.kind === 'card-notification' && CARD_DROP_TOAST_RE.test(normalized.text || '')) {
      await syncLatestCardNotification(normalized).catch(() => {});
    }
    return getState();
  }

  async function syncLatestCardNotification(signal = null) {
    return notificationActions.run(() => syncCardNotificationsInner(signal));
  }

  async function syncCardNotificationsInner(signal) {
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const accountId = String(user?.id || '');
    if (!accountId) throw new Error('Не удалось определить аккаунт уведомлений.');
    const cursor = state.notificationAccounts?.[accountId] || {
      seen: state.stats?.lastCardNotificationUuid ? [state.stats.lastCardNotificationUuid] : []
    };
    const batch = await ReMangaFeatures.scanNotifications(path => apiGet(path, state), cursor);
    // Persist receipts before optional image/detail requests. A crash during
    // enrichment must not lose the server event or count it twice on restart.
    const cards = batch.hits.map(hit => ({
      id: Number(hit.card_id), cardId: Number(hit.card_id), accountId,
      name: `Карта #${hit.card_id}`, image: absolutizeMedia(hit.attachment || ''),
      notificationUuid: ReMangaFeatures.notificationId(hit), time: Date.parse(hit.created_at), source: 'notification'
    }));
    const receiptState = await updateState(next => {
      next.notificationAccountId = accountId;
      next.notificationAccounts = { ...(next.notificationAccounts || {}), [accountId]: batch.cursor };
      next.notificationCatchup = batch.cursor.page > 1;
      const known = new Set(cursor.seen || []);
      for (const card of cards) {
        if (known.has(card.notificationUuid)) continue;
        next.stats.lastCardNotificationUuid = card.notificationUuid;
        next.stats.newCardsFound += 1;
        if (card.time >= Number(next.stats.lastCardDrop?.time || 0)) {
          next.stats.lastCardDrop = { source: 'notification', time: card.time,
            chapter: findChapterForSignal(next, signal?.url || ''), cards: [card] };
        }
        appendCardDrops(next, [card], 'notification');
      }
      if (cards.length) {
        next.cardInventory = null;
        next.stats.lastInventoryCheckAt = null;
        pushLog(next, 'success', `Уведомления сервера: получено карт ${cards.length}.`);
      }
      return next;
    });
    // Only enrich the visible history, with bounded concurrency and one
    // request for repeated card types. Old receipts remain counted above.
    const details = new Map();
    const unresolved = (receiptState.stats.cardDropLog || []).filter(card => card.accountId === accountId && card.notificationUuid && !card.detailsLoaded && Number(card.detailAttempts || 0) < 2);
    const unique = [...new Set(unresolved.map(card => card.cardId))].slice(0, 6);
    const attempted = new Set();
    let throttled = false;
    for (let i = 0; i < unique.length; i += 6) {
      if (throttled) break;
      await Promise.all(unique.slice(i, i + 6).map(async id => {
        attempted.add(id);
        const detail = await api(`/api/inventory/cards/${id}/`, { method: 'GET', timeoutMs: 7000, retrying: true }, state).catch(error => {
          if (/429|1015|rate.?limit/i.test(String(error?.message))) throttled = true;
          return null;
        });
        if (detail && typeof detail === 'object' && Number(detail.id) === id) details.set(id, { ...normalizeRewardCard(detail), score: Number(detail.score || 0),
          owners: Number(detail.count_owners || 0), issued: Number(detail.count_issued || 0),
          wishes: Number(detail.count_wishes || 0), exchange: Number(detail.count_ready_to_exchange || 0),
          author: String(detail.author?.username || ''), authorId: Number(detail.author?.id || 0),
          description: String(detail.description || '') });
      }));
    }
    return updateState(next => {
      next.stats.cardDropLog = (next.stats.cardDropLog || []).map(card => {
        if (card.accountId !== accountId || !attempted.has(card.cardId)) return card;
        return { ...card, ...(details.get(card.cardId) || {}), time: card.time, accountId, notificationUuid: card.notificationUuid,
          detailsLoaded: Boolean(details.has(card.cardId)), detailAttempts: Number(card.detailAttempts || 0) + 1 };
      });
      if (next.notificationAccountId === accountId) {
        next.notificationCatchup = batch.cursor.page > 1 || next.stats.cardDropLog.some(card =>
          card.accountId === accountId && card.notificationUuid && !card.detailsLoaded && Number(card.detailAttempts || 0) < 2);
        if (next.stats.lastCardDrop?.source === 'notification') {
          next.stats.lastCardDrop.cards = next.stats.lastCardDrop.cards.map(card =>
            next.stats.cardDropLog.find(item => item.accountId === accountId && item.notificationUuid === card.notificationUuid) || card);
        }
      }
      return next;
    });
  }

  function recordDomCardDropSignal(state, signal) {
    if (!['dom', 'reader-card-drop', 'card-notification'].includes(String(signal.kind || ''))) return;
    if (!CARD_DROP_TOAST_RE.test(signal.text || '')) return;

    const parsed = parseDomCardDrop(signal.text, signal.meta);
    const chapter = findChapterForSignal(state, signal.url);
    const duplicate = isRecentSameCardDrop(state, parsed, 10 * 60 * 1000);
    state.stats.lastCardDrop = {
      source: 'dom-toast',
      time: signal.time || Date.now(),
      chapter,
      cards: [parsed]
    };
    pushLog(state, 'info', duplicate
      ? `Дроп карты уже был зафиксирован: ${parsed.name}.`
      : `Получен сигнал о карте${parsed.name !== 'New card' ? `: ${parsed.name}` : ''}; уточняю данные по уведомлению.`);
  }

  function parseDomCardDrop(text, meta = {}) {
    const match = String(text || '').match(CARD_DROP_PARSE_RE);
    const name = (meta?.cardName || match?.[1] || 'New card').replace(/\s+/g, ' ').trim();
    const rank = (meta?.rank || match?.[2] || '').replace(/\s+/g, ' ').trim();
    return {
      name,
      rank,
      title: '',
      delta: 1,
      source: 'notification'
    };
  }

  function findChapterForSignal(state, url) {
    const urlInfo = parseMangaUrl(url);
    const plan = Array.isArray(state.plan) ? state.plan : [];
    const byChapter = urlInfo?.chapterId ? plan.find(item => Number(item.id) === Number(urlInfo.chapterId)) : null;
    const byDir = urlInfo?.dir ? plan.find(item => String(item.dir || '') === urlInfo.dir) : null;
    const found = byChapter || byDir;
    if (found) {
      return {
        id: found.id,
        title: found.title,
        index: found.index,
        url: found.url
      };
    }
    const currentTitle = String(state.running?.current || '').split(', глава ')[0].trim();
    return {
      id: urlInfo?.chapterId || null,
      title: currentTitle,
      index: '',
      url: String(url || '')
    };
  }

  function parseMangaUrl(url) {
    try {
      const parsed = new URL(String(url || ''));
      const match = parsed.pathname.match(/^\/manga\/([^/]+)\/(\d+)/i);
      if (!match) return null;
      return {
        dir: decodeURIComponent(match[1]),
        chapterId: Number(match[2] || 0) || null
      };
    } catch (_error) {
      return null;
    }
  }

  function isRecentSameCardDrop(state, card, ttlMs) {
    const last = state.stats?.lastCardDrop;
    if (!last?.time || Date.now() - Number(last.time) > ttlMs) return false;
    const cards = Array.isArray(last.cards) ? last.cards : [];
    return cards.some(item => {
      const sameName = card?.name && item?.name && String(item.name).trim() === String(card.name).trim();
      const sameRank = !card?.rank || !item?.rank || String(item.rank).trim() === String(card.rank).trim();
      return sameName && sameRank;
    });
  }

  function normalizeSignal(signal, sender) {
    const url = String(signal.url || sender?.tab?.url || '').slice(0, 280);
    const text = String(signal.text || signal.message || '').replace(/\s+/g, ' ').trim().slice(0, 800);
    const kind = String(signal.kind || signal.source || 'signal').slice(0, 80);
    const important = Boolean(signal.important || CARD_SIGNAL_RE.test(`${url} ${text} ${kind}`));
    return {
      time: Date.now(),
      kind,
      title: String(signal.title || '').slice(0, 160),
      url,
      status: signal.status || null,
      text,
      important,
      meta: compactObject(signal.meta || null)
    };
  }

  function compactObject(value) {
    if (!value || typeof value !== 'object') return null;
    const out = {};
    for (const [key, entry] of Object.entries(value).slice(0, 10)) {
      if (entry === null || entry === undefined) continue;
      out[key] = typeof entry === 'object' ? JSON.stringify(entry).slice(0, 180) : String(entry).slice(0, 180);
    }
    return out;
  }

  function tryParseJson(text) {
    if (!text || typeof text !== 'string') return null;
    const value = text.trim();
    if (!value || !/^[{[]/.test(value)) return null;
    try {
      return JSON.parse(value);
    } catch (_error) {
      return null;
    }
  }

  function normalizeOrigin(origin) {
    try {
      const url = new URL(String(origin || REMANGA_PRIMARY));
      if (REMANGA_HOSTS.has(url.hostname)) return url.origin;
    } catch (_error) {}
    return REMANGA_PRIMARY;
  }

  function siteUrl(state, path = '/') {
    return new URL(String(path || '/'), normalizeOrigin(state.siteOrigin)).toString();
  }

  // Destructive notification actions stay bound to the account that displayed
  // the counters, even when browser cookies change while the message is queued.
  async function deleteNotificationBatch(message, sender) {
    const accountId = Number(message.accountId), items = message.body?.items;
    if (!Number.isSafeInteger(accountId) || accountId <= 0 || !Array.isArray(items) || items.length !== 1) throw Error('Некорректная очистка уведомлений.');
    const item = items[0], keys = Object.keys(item || {});
    if (keys.length !== 1 || !['types','uuids'].includes(keys[0])) throw Error('Нужна точная категория или список уведомлений.');
    const key = keys[0], values = item[key];
    if (!Array.isArray(values) || !values.length || values.length > 100 || values.some(v => typeof v !== 'string' || !v || v.length > 150 || (key === 'types' && !/^[a-z0-9_]+$/.test(v)))) throw Error('Пустой или некорректный фильтр уведомлений.');
    const origin = sender.tab?.url ? new URL(sender.tab.url).origin : 'https://remanga.org';
    const token = await ReMangaApi.extensionToken(origin);
    if (!token) throw Error('Аккаунт уведомлений не подтверждён.');
    const headers = { Accept: 'application/json', Authorization: `Bearer ${token}` };
    const check = await ReMangaApi.fetch('https://api.remanga.org/api/v2/users/current/', { headers }, { siteOrigin: origin });
    if (!check.ok) throw Error(`Проверка аккаунта: HTTP ${check.status}`);
    const payload = await check.json(), user = payload?.content || payload;
    if (Number(user?.id) !== accountId || await ReMangaApi.extensionToken(origin) !== token) throw Error('Аккаунт изменился — очистка не отправлена.');
    const response = await ReMangaApi.fetch('https://api.remanga.org/api/v2/users/notifications/delete/', {
      method: 'POST', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ items: [{ [key]: [...new Set(values)] }] })
    }, { siteOrigin: origin });
    let data = null; try { data = await response.json(); } catch (_error) {}
    return { status: response.status, data };
  }

  async function api(path, options = {}, stateArg = null) {
    const state = stateArg || await getState();
    const method = String(options.method || 'GET').toUpperCase();
    if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) { lightningStatusCached = null; lightningStatusRevision++; }
    const headers = {
      Accept: 'application/json, text/plain, */*',
      ...(options.headers || {})
    };
    let body = options.body;
    if (body && typeof body === 'object' && !(body instanceof FormData)) {
      headers['Content-Type'] = headers['Content-Type'] || 'application/json';
      body = JSON.stringify(body);
    }
    const url = /^https?:\/\//i.test(String(path)) ? String(path) : siteUrl(state, path);
    // A pending request used to leave the daily runner in `running` forever.
    // ReManga endpoints normally answer within seconds, so fail one request and
    // let the batch logic continue/retry instead of freezing the whole norm.
    const controller = new AbortController();
    const timeoutMs = Math.max(5000, Math.min(Number(options.timeoutMs || 20000), 60000));
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await ReMangaApi.fetch(url, {
        method,
        headers,
        body,
        credentials: 'include',
        signal: controller.signal
      }, { siteOrigin: state.siteOrigin });
    } catch (error) {
      if (controller.signal.aborted) throw new Error(`ReManga API timeout after ${timeoutMs / 1000}s`);
      throw error;
    } finally {
      clearTimeout(timeoutId);
    }
    const contentType = response.headers.get('content-type') || '';
    const text = await response.text();
    let payload = text;
    if (contentType.includes('json') && text) {
      try {
        payload = JSON.parse(text);
      } catch (_error) {
        payload = text;
      }
    }
    if (!response.ok) {
      if (['GET', 'HEAD'].includes(method) && !options.retrying && [429, 502, 503, 504].includes(response.status)) {
        const retryAfter = clampInt(response.headers.get('retry-after'), 0, 10, 0) * 1000;
        await sleep(retryAfter || 900);
        return api(path, { ...options, retrying: true }, state);
      }
      const message = extractApiMessage(payload) || `${response.status} ${response.statusText}`.trim();
      const error = new Error(`${message} (HTTP ${response.status})`);
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function apiGet(path, state) {
    return api(path, { method: 'GET' }, state);
  }

  function apiPost(path, body, state) {
    return api(path, { method: 'POST', body }, state);
  }

  // A new worker restores durable checkpoints, never an old in-memory promise.
  // Legacy markers lack enough evidence to resume automatically.
  async function recoverStaleRunner() {
    await updateState(next => {
      if (next.running?.mode === 'pace-probe') { next.running = null; next.resumeRun = null; return next; }
      retireExpiredCommentDeletes(next);
      if (next.stopRequested) {
        next.farmSession = null;
        next.resumeRun = null;
      }
      if (next.farmSession && !next.farmSession.options?.continuous
        && Number(next.stats.lastCardDrop?.time || 0) >= Number(next.farmSession.startedAt || 0)) {
        next.farmSession = null;
        if (next.running?.type === 'cards') next.running = null;
        next.resumeRun = null;
      }
      if (next.farmSession && !next.stopRequested) {
        const session = next.farmSession;
        const completed = Math.max(Number(session.readTotal || 0), next.running?.type === 'cards' ? Number(next.running.done || 0) : 0);
        next.resumeRun = { type: 'farm', accountId: session.accountId,
          options: { ...session.options, maxChapters: Math.max(0, session.maxChapters - completed) } };
      }
      if (!next.running) return next;
      const saved = next.running;
      if (saved.resumable && !next.stopRequested && !next.farmSession) {
        next.resumeRun = { ...saved,
          resumeAt: saved.type === 'lightning' ? Number(saved.nextActionAt || 0) : 0 };
      }
      next.running = null;
      next.stopRequested = false;
      pushLog(next, 'warn', saved.resumable ? 'Сохранён прерванный запуск. Проверю аккаунт и продолжу оставшийся прогресс.'
        : 'Старый запуск остановлен. Прогресс сохранён; повторный запуск проверит сервер.');
      return next;
    });
    const resumable = (await getState()).resumeRun;
    if (resumable) await chrome.alarms.create(RESUME_ALARM, {
      when: Math.max(Date.now() + 1000, Number(resumable.resumeAt || 0))
    });
  }

  let resumeInterruptedPromise = null;
  function resumeInterruptedRun() {
    if (resumeInterruptedPromise) return resumeInterruptedPromise;
    const work = resumeInterruptedRunOnce().finally(() => { if (resumeInterruptedPromise === work) resumeInterruptedPromise = null; });
    resumeInterruptedPromise = work;
    return work;
  }
  async function resumeInterruptedRunOnce() {
    await runnerReady;
    const state = await getState();
    const saved = state.resumeRun;
    if (!saved || state.running) return;
    const user = await apiGet('/api/v2/users/current/', state);
    if (!saved.accountId || String(user.id) !== String(saved.accountId)) {
      await updateState(next => { if (next.resumeRun?.runId === saved.runId) next.resumeRun = null; return next; });
      throw new Error('Аккаунт изменился. Автовосстановление не выполнялось.');
    }
    if (saved.type === 'lightning' && saved.day !== lightningTodayKey()) {
      await updateState(next => {
        pushLog(next, 'info', 'Прерванный прогон прошлого дня не восстановлен: наступил новый день, норма готова к свежему запуску.');
        next.resumeRun = null;
        return next;
      });
      return;
    }
    if (saved.type === 'farm') {
      if (saved.options.maxChapters <= 0) {
        await updateState(next => { next.resumeRun = null; next.farmSession = null; return next; });
        return;
      }
      return farmUntilCard(saved.options);
    }
    if (saved.type === 'lightning') return runLightning({ mode: saved.mode || 'all' });
    return startRun(saved.type, { ...(saved.options || {}), resumePlan: saved.remainingPlan,
      progressOffset: saved.done || 0, runStartedAt: saved.startedAt });
  }

  function extractApiMessage(payload) {
    if (!payload) return '';
    if (typeof payload === 'string') return payload.replace(/\s+/g, ' ').trim().slice(0, 240);
    if (Array.isArray(payload)) {
      for (const item of payload) { const message = extractApiMessage(item); if (message) return message; }
      return '';
    }
    if (typeof payload !== 'object') return '';
    for (const key of ['message', 'detail', 'error', 'non_field_errors']) {
      const message = extractApiMessage(payload[key]); if (message) return message;
    }
    for (const [key, value] of Object.entries(payload)) {
      if (['code', 'status'].includes(key)) continue;
      const message = extractApiMessage(value); if (message) return message;
    }
    return '';
  }

  async function scanPayloadSignals(payload, meta) {
    const rewards = await recordRewardsFromPayload(payload, meta);
    const found = findCardSignals(payload);
    if (!found.length) return { rewards, cardRewards: rewards.filter(isCardReward), signalCount: 0 };
    await updateState(state => {
      for (const item of found.slice(0, 5)) {
        state.signals.unshift({
          time: Date.now(),
          kind: 'api-payload',
          title: item.title,
          url: String(meta?.url || '').slice(0, 280),
          status: null,
          text: item.text,
          important: true,
          meta: { path: item.path, method: meta?.method || 'GET' }
        });
        state.stats.cardSignals += 1;
      }
      state.signals = state.signals.slice(0, SIGNAL_LIMIT);
      return state;
    });
    return { rewards, cardRewards: rewards.filter(isCardReward), signalCount: found.length };
  }

  function isCardReward(reward) {
    return String(reward?.type || reward?.reward_type || '').toLowerCase() === 'card';
  }

  async function recordRewardsFromPayload(payload, meta = {}) {
    const rewards = extractRewards(payload);
    if (!rewards.length) return [];
    await updateState(state => {
      applyRewardsFromPayload(state, payload, meta);
      return state;
    });
    return rewards;
  }

  function applyRewardsFromPayload(state, payload, meta = {}) {
    const rewards = extractRewards(payload);
    if (!rewards.length) return null;

    const key = makeRewardKey(rewards, meta);
    const now = Date.now();
    if (key && state.stats.lastRewardKey === key && now - Number(state.stats.lastRewardAt || 0) < 10000) {
      return null;
    }

    const cards = [];
    let coins = 0;
    let eventPoints = 0;
    for (const reward of rewards) {
      const type = String(reward?.type || reward?.reward_type || '').toLowerCase();
      if (type === 'coins') coins += Number(reward?.value || reward?.amount || 0) || 0;
      if (type === 'event_points') eventPoints += Number(reward?.value || reward?.amount || 0) || 0;
      if (type === 'card') {
        const card = normalizeRewardCard(reward?.value || reward?.card || reward);
        if (card.id || card.name) cards.push(card);
      }
    }

    state.stats.lastRewardAt = now;
    state.stats.lastRewardKey = key;
    state.stats.rewardCoins += coins;
    state.stats.rewardEvents += eventPoints;

    if (cards.length) {
      state.stats.rewardCardDrops += cards.length;
      state.stats.newCardsFound += cards.length;
      state.stats.lastCardDrop = {
        source: 'reward-payload',
        time: now,
        chapter: meta?.chapter ? {
          id: meta.chapter.id,
          title: meta.chapter.title,
          index: meta.chapter.index,
          url: meta.chapter.url
        } : meta?.chapterId ? { id: meta.chapterId, title: '', index: '', url: meta?.url || '' } : null,
        cards: cards.slice(0, 6)
      };
      appendCardDrops(state, cards.slice(0, 6), 'reward');
      pushLog(state, 'success', `Награда за чтение: получено карт: ${cards.length}.`);
    }

    return { rewards, cards, coins, eventPoints };
  }

  function extractRewards(payload) {
    const out = [];
    const queue = [payload];
    const seen = new WeakSet();
    while (queue.length && out.length < 40) {
      const value = queue.shift();
      if (!value || typeof value !== 'object') continue;
      if (seen.has(value)) continue;
      seen.add(value);
      if (Array.isArray(value?.rewards)) out.push(...value.rewards.filter(Boolean));
      for (const entry of Object.values(value).slice(0, 80)) {
        if (entry && typeof entry === 'object') queue.push(entry);
      }
    }
    return out;
  }

  function makeRewardKey(rewards, meta) {
    try {
      const parts = rewards.map(reward => {
        const value = reward?.value;
        const cardId = value && typeof value === 'object' ? value.id || value.card_id || value.card?.id : '';
        return [reward?.action || '', reward?.type || '', cardId || value || reward?.amount || ''].join(':');
      });
      return `${meta?.url || ''}:${meta?.chapterId || meta?.chapter?.id || ''}:${parts.join('|')}`.slice(0, 500);
    } catch (_error) {
      return '';
    }
  }

  function normalizeRewardCard(item) {
    const card = item?.card || item || {};
    const title = card?.title || card?.entity || item?.title || item?.entity || {};
    const character = card?.character || item?.character || {};
    const id = Number(card?.id || item?.card_id || item?.id || 0);
    return {
      id,
      cardId: id,
      name: pickText(character?.name || card?.name || card?.titles || item?.name || `Карта #${id || '?'}`),
      title: pickText(title?.rus_name || title?.main_name || title?.name || title?.titles || title?.dir || ''),
      rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      image: absolutizeMedia(pickImage(card?.cover || card?.image || item?.image || item?.cover || ''))
    };
  }

  function pickText(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) {
      const ru = value.find(item => /ru|rus/i.test(String(item?.lang || item?.language || '')));
      return String(ru?.content || ru?.value || value[0]?.content || value[0]?.value || '');
    }
    if (typeof value === 'object') {
      return String(value.rus_name || value.main_name || value.name || value.content || value.value || '');
    }
    return String(value);
  }

  function pickImage(value) {
    if (!value) return '';
    if (typeof value === 'string') return value;
    if (Array.isArray(value)) return pickImage(value[0]);
    if (typeof value === 'object') {
      return value.high || value.mid || value.low || value.url || value.original?.url || value.default?.url || value.variants?.[0]?.url || '';
    }
    return '';
  }

  function findCardSignals(payload) {
    const found = [];
    const queue = [{ value: payload, path: '$' }];
    const seen = new WeakSet();
    while (queue.length && found.length < 12) {
      const current = queue.shift();
      const value = current.value;
      if (!value) continue;
      if (typeof value === 'string') {
        if (CARD_SIGNAL_RE.test(value)) {
          found.push({ path: current.path, title: 'text', text: value.replace(/\s+/g, ' ').slice(0, 500) });
        }
        continue;
      }
      if (typeof value !== 'object') continue;
      if (seen.has(value)) continue;
      seen.add(value);
      for (const [key, entry] of Object.entries(value).slice(0, 80)) {
        const path = `${current.path}.${key}`;
        const entryText = typeof entry === 'string' ? entry : '';
        if (CARD_SIGNAL_RE.test(`${key} ${entryText}`)) {
          found.push({
            path,
            title: String(key).slice(0, 80),
            text: summarizeValue(entry)
          });
        }
        if (entry && typeof entry === 'object') queue.push({ value: entry, path });
      }
    }
    return found;
  }

  function summarizeValue(value) {
    if (typeof value === 'string') return value.replace(/\s+/g, ' ').slice(0, 500);
    try {
      return JSON.stringify(value).slice(0, 500);
    } catch (_error) {
      return String(value).slice(0, 500);
    }
  }

  async function fetchCatalog(params, state) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params || {})) {
      if (Array.isArray(value)) {
        for (const item of value) query.append(key, String(item));
      } else if (value !== undefined && value !== null && value !== '') {
        query.append(key, String(value));
      }
    }
    return apiGet(`/api/v2/search/catalog/?${query.toString()}`, state);
  }

  async function fetchTagDirectory(field, state) {
    const key = field === 'genres' ? 'genres' : 'categories';
    if (tagDirectoryCache[key]) return tagDirectoryCache[key];
    const payload = await apiGet(`/api/v2/titles/${key}/`, state);
    tagDirectoryCache[key] = Array.isArray(payload) ? payload : [];
    return tagDirectoryCache[key];
  }

  async function resolveTagIds(field, source, state) {
    const names = parseList(source);
    if (!names.length) return [];
    const directory = await fetchTagDirectory(field, state);
    const resolved = [];
    for (const name of names) {
      const directId = Number(name);
      if (Number.isInteger(directId) && directId > 0) {
        resolved.push(directId);
        continue;
      }
      const normalized = normalizeText(name);
      const match = directory.find(item => {
        return normalizeText(item?.name) === normalized ||
          normalizeText(item?.dir) === normalized ||
          normalizeText(item?.rus_name) === normalized;
      });
      if (Number(match?.id || 0) > 0) resolved.push(Number(match.id));
    }
    return uniqueNumbers(resolved);
  }

  function parseList(value) {
    return String(value || '')
      .split(/[\n,;]+/)
      .map(item => item.trim())
      .filter(Boolean);
  }

  function parseTitleDirs(value) {
    const raw = parseList(value).flatMap(item => {
      const match = item.match(/\/manga\/([^/?#]+)/i);
      return [match ? match[1] : item];
    });
    return [...new Set(raw.map(item => {
      try { item = decodeURIComponent(item); } catch (_) { return ''; }
      const dir = item.trim();
      // Current canonical slugs can contain date prefixes such as <29.04.2026>.
      // Preserve the server identifier; strip no characters from a valid slug.
      return !dir || dir === '.' || dir === '..' || /[\\/?#\u0000-\u0020]/.test(dir) ? '' : dir;
    }).filter(Boolean))];
  }

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/ё/g, 'е')
      .replace(/[^\p{L}\p{N}_ -]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function uniqueNumbers(values) {
    return [...new Set(values.map(Number).filter(value => Number.isInteger(value) && value > 0))];
  }

  async function collectTitleCandidates(settings, state) {
    if (settings.sourceMode === 'direct') {
      return parseTitleDirs(settings.titleDirs).map(dir => ({ dir, name: dir, reason: 'manual' }));
    }
    if (settings.sourceMode === 'page') {
      return parseTitleDirs(settings.pageTitleDirs).map(dir => ({ dir, name: dir, reason: 'page' }));
    }

    const genreIds = await resolveTagIds('genres', settings.genres, state);
    const categoryIds = await resolveTagIds('categories', settings.categories, state);
    const candidates = new Map();
    const pages = clampInt(settings.catalogPages, 1, 12, 3);
    // Смещение окна страниц каталога (по умолчанию 1). Норма молний доливает пул более ГЛУБОКИМИ
    // страницами (startPage растёт), чтобы на «тяжёлом» аккаунте дочитать до реального плато награды.
    const startPage = Math.max(1, Math.floor(Number(settings.catalogStartPage) || 1));

    const baseParams = { count: 30, ordering: settings.ordering || '-chapter_date' };
    if (genreIds.length) baseParams.genres = genreIds;
    if (categoryIds.length) baseParams.categories = categoryIds;
    if (genreIds.length || categoryIds.length) baseParams.unstrict_search_fields = ['genres', 'categories'];
    if (settings.minChapters !== '') baseParams.count_chapters_gte = Number(settings.minChapters);
    if (settings.maxChapters !== '') baseParams.count_chapters_lte = Number(settings.maxChapters);

    // Fetch all catalog pages in parallel (no global rate limiter), keep page order for priority.
    const payloads = await Promise.all(
      Array.from({ length: pages }, (_, i) => fetchCatalog({ ...baseParams, page: startPage + i }, state).catch(() => null))
    );
    for (let i = 0; i < payloads.length; i += 1) {
      const results = Array.isArray(payloads[i]?.results) ? payloads[i].results : [];
      for (const title of results) {
        const dir = String(title?.dir || '').trim();
        if (!dir || candidates.has(dir)) continue;
        candidates.set(dir, {
          dir,
          name: title?.rus_name || title?.main_name || title?.en_name || dir,
          reason: `catalog:${startPage + i}`,
          countChapters: Number(title?.count_chapters || 0),
          rating: Number(title?.avg_rating || 0)
        });
      }
    }
    return [...candidates.values()];
  }

  async function getTitleDetails(dir, state) {
    const token = await ReMangaApi.extensionToken(state.siteOrigin);
    return titleDetailsCache.get(`${token}:${dir}`, () => apiGet(`/api/v2/titles/${encodeURIComponent(dir)}/`, state), 60000);
  }

  function getTitleLicenseBlockReason(title) {
    const status = normalizeText(`${title?.status?.name || ''} ${title?.translate_status?.name || ''}`);
    if (title?.is_licensed || status.includes('лиценз')) return 'licensed';
    return '';
  }

  function getUnreadChapterStartIndex(title) {
    const continueIndex = Number(title?.continue_reading?.index || 0);
    const currentIndex = Number(title?.current_reading?.index || 0);
    const nextAfterCurrent = currentIndex > 0 ? currentIndex + 1 : 0;
    return Math.max(continueIndex || 0, nextAfterCurrent || 0);
  }

  function isLockedChapter(chapter) {
    if (!chapter) return true;
    if (chapter?.is_bought || chapter?.is_free_today) return false;
    // ReManga keeps the former price after a chapter becomes free. A live
    // chapter with is_paid=false, purchase_type=1 and price=20 renders normally.
    // Do not interpret that historical price as a current purchase requirement.
    if (chapter.is_paid === false && Number(chapter.purchase_type || 0) === 1) return false;
    const priceValue = chapter?.price;
    const numericPrice = Number.parseFloat(String(priceValue ?? '').replace(',', '.'));
    const hasPrice = priceValue !== null && priceValue !== undefined && String(priceValue).trim() !== '' &&
      (!Number.isFinite(numericPrice) || numericPrice > 0);
    return Boolean(chapter?.is_paid || hasPrice || Number(chapter?.purchase_type || 0) === 3);
  }

  function isViewedChapter(chapter) {
    return Boolean(
      chapter?.viewed ||
      chapter?.is_viewed ||
      chapter?.is_read ||
      chapter?.user_data?.viewed ||
      chapter?.user_data?.is_viewed ||
      chapter?.user?.viewed ||
      chapter?.reading?.viewed
    );
  }

  async function fetchCachedChapterPage(branchId, ordering, page, state) {
    const pageSize = 30;
    const token = await ReMangaApi.extensionToken(state.siteOrigin);
    const key = `${token}:${Number(branchId)}:${ordering}:${Number(page)}`;
    return chapterPageCache.get(key, () => apiGet(`/api/v2/titles/chapters/?branch_id=${Number(branchId)}&chapter=&ordering=${encodeURIComponent(ordering)}&count=${pageSize}&page=${Number(page)}&user_data=1`, state), 60000);
  }


  async function buildChapterPlan(state, options = {}) {
    return sequentialReading.plan(state, options);
  }



  async function planChapters() {
    const state = await getState();
    await logInfo('Подбираю главы...');
    const result = await buildChapterPlan(state);
    return updateState(next => {
      next.plan = result.plan;
      pushLog(next, 'info', `План готов: ${result.plan.length} глав, кандидатов: ${result.candidates}.`);
      for (const item of result.rejected.slice(0, 5)) pushLog(next, 'muted', item);
      return next;
    });
  }

  async function farmUntilCard(options = {}) {
    if (farmUntilCardActive) return getState();
    farmUntilCardActive = true;
    try {
      return await farmUntilCardInner(options);
    } finally {
      farmUntilCardActive = false;
      await updateState(next => { next.farmSession = null; return next; });
    }
  }

  async function farmUntilCardInner(options = {}) {
    const startedAt = Date.now();
    const initialState = await getState();
    if (initialState.running) return initialState;
    const user = await apiGet('/api/v2/users/current/', initialState);
    const settings = normalizeSettings(initialState.settings);
    const continuous = Boolean(options.continuous);
    const maxChapters = clampInt(options.maxChapters || settings.farmMaxChapters || 300, 1, 1000, 300);
    const batchSize = settings.chapterCount;
    const catalogWindow = Math.max(1, Number(settings.catalogPages || 3));
    const seenChapterIds = new Set();
    let catalogStartPage = Math.max(1, Number(settings.catalogStartPage || 1));
    let emptyWindows = 0;
    let readTotal = 0;
    let inventorySnapshot = null;
    let lastChapter = null;

    await updateState(state => {
      state.resumeRun = null;
      state.farmSession = { accountId: user.id, startedAt, maxChapters, readTotal: 0,
        options: { continuous, maxChapters } };
      pushLog(state, 'info', continuous
        ? `Фарм карт включён. Лимит: ${maxChapters} глав, пачка: ${batchSize}. Выпавшие карты копятся в одно окно.`
        : `Фарм до карты включён. Лимит: ${maxChapters} глав, пачка: ${batchSize}.`);
      return state;
    });

    while (readTotal < maxChapters) {
      const remaining = maxChapters - readTotal;
      const result = await startRun('cards', {
        chapterLimit: Math.min(batchSize, remaining),
        untilCardBatch: !continuous,
        progressOffset: readTotal,
        progressTotal: maxChapters,
        runStartedAt: startedAt,
        suppressCompletionLog: true,
        catalogStartPage,
        excludeChapterIds: [...seenChapterIds],
        initialInventorySnapshot: inventorySnapshot
      });
      readTotal += Number(result?.chaptersRead || 0);
      await updateState(next => { if (next.farmSession) next.farmSession.readTotal = readTotal; return next; });
      for (const chapterId of result?.chapterIds || []) seenChapterIds.add(Number(chapterId));
      inventorySnapshot = result?.inventorySnapshot || inventorySnapshot;
      lastChapter = result?.lastChapter || lastChapter;

      const state = await getState();
      if (!continuous && hasCardDropSince(state, startedAt)) {
        await updateState(next => {
          pushLog(next, 'success', `Фарм до карты завершён: карта найдена после ${readTotal} глав.`);
          return next;
        });
        return state;
      }
      if (result?.stopped) {
        await updateState(next => {
          pushLog(next, 'warn', `Фарм до карты остановлен вручную. Прочитано глав: ${readTotal}.`);
          return next;
        });
        return state;
      }
      if (result?.noPlan || !result?.chaptersRead) {
        emptyWindows += 1;
        catalogStartPage += catalogWindow;
        if (emptyWindows < 4 && catalogStartPage <= 60) {
          await updateState(next => {
            pushLog(next, 'info', `Фарм: в текущем окне нет новых глав, продолжаю с ${catalogStartPage}-й страницы каталога.`);
            return next;
          });
          continue;
        }
        await updateState(next => {
          pushLog(next, 'warn', `Фарм остановлен: больше нет подходящих глав. Прочитано: ${readTotal}.`);
          return next;
        });
        return state;
      }
      emptyWindows = 0;
      catalogStartPage += catalogWindow;
    }

    // A drop may be committed a few seconds after the final view request.
    // Preserve the last baseline and check it once more before declaring that
    // the farm reached its limit without a card.
    if (!continuous && inventorySnapshot) {
      const finalState = await getState();
      const monitor = await waitForInventoryChanges(inventorySnapshot, finalState, lastChapter, 5);
      if (monitor?.changes?.length) {
        const enriched = await enrichInventoryCardChanges(monitor.changes, finalState);
        await updateState(next => {
          applyInventorySnapshot(next, monitor.latest);
          recordCardInventoryChanges(next, enriched, lastChapter);
          next.stats.cardNotificationGraceUntil = Date.now() + 5 * 60 * 1000;
          pushLog(next, 'success', `Фарм до карты завершён: отложенный дроп найден после ${readTotal} глав.`);
          return next;
        });
        return getState();
      }
    }

    return updateState(state => {
      state.stats.cardNotificationGraceUntil = Date.now() + 5 * 60 * 1000;
      pushLog(state, continuous ? 'success' : 'warn', continuous
        ? `Фарм завершён: прочитано ${readTotal} глав.`
        : `Фарм до карты дошёл до лимита ${maxChapters} глав, карта не найдена.`);
      return state;
    });
  }

  function hasCardDropSince(state, startedAt) {
    const drop = state?.stats?.lastCardDrop;
    return Boolean(drop?.time && Number(drop.time) >= startedAt);
  }

  globalThis.SailorCityReadChapter = async expectedOwner => {
    await runnerReady;
    if (readingActive) return { busy: true };
    readingActive = true;
    const runId = `city-reading-${Date.now()}`;
    try {
      let current = await getState();
      if (current.running) return { busy: true };
      const user = await apiGet('/api/v2/users/current/', current);
      if (Number(user.id) !== Number(expectedOwner)) throw new Error('Аккаунт изменился перед чтением задания City Cards.');
      current = await updateState(next => {
        if (next.running) throw new Error('Уже выполняется другая операция чтения.');
        next.running = { type: 'city-reading', runId, done: 0, total: 1 };
        return next;
      });
      const plan = await sequentialReading.plan(current, { limit: 1 });
      const chapter = plan.plan?.[0];
      if (!chapter) throw new Error('Не найдено доступной непрочитанной главы для задания City Cards.');
      await submitChapterView(chapter, current);
      return { chapterId: chapter.id, submitted: true };
    } finally {
      readingActive = false;
      await updateState(next => { if (next.running?.runId === runId) next.running = null; return next; });
    }
  };

  async function startRun(mode, options = {}) {
    await runnerReady;
    if (readingActive) throw new Error('Уже выполняется чтение.');
    readingActive = true;
    const runId = `reader-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try { return await startRunInner(mode, { ...options, runId }); }
    finally {
      readingActive = false;
      await updateState(next => {
        if (next.running?.runId === runId) next.running = null;
        return next;
      });
    }
  }

  async function startRunInner(mode, options = {}) {
    const user = await apiGet('/api/v2/users/current/', await getState());
    let state = await updateState(state => {
    if (state.running) throw new Error('Уже выполняется другая операция.');
    state.resumeRun = null;
    state.stopRequested = false;
    state.running = {
      type: mode,
      runId: options.runId,
      resumable: true,
      accountId: user.id,
      options: { ...options, resumePlan: undefined, initialInventorySnapshot: undefined },
      status: 'planning',
      startedAt: Number(options.runStartedAt || 0) || Date.now(),
      done: Number(options.progressOffset || 0) || 0,
      total: Number(options.progressTotal || 0) || 0,
      current: '',
      untilCard: Boolean(options.untilCardBatch)
    };
    if (mode === 'cards') {
      state.settings.backgroundReader = state.settings.backgroundReader !== false;
      // fast API reading like the daily norm — cards still drop via /api/activity/views/.
      // The per-chapter pause is a local constant (CARD_FARM_DELAY_MS); the user's
      // chapterDelayMs setting is left untouched.
    }
    pushLog(state, 'info', mode === 'cards' ? 'Запускаю фарм карточек через чтение.' : 'Запускаю чтение глав.');
    if (mode === 'cards') {
      pushLog(state, 'info', 'Формула фарма: быстрое API-чтение (как в норме), подтверждение инвентарём.');
    }
    return state;
    });

    const planState = (options.chapterLimit || options.catalogStartPage)
      ? {
          ...state,
          settings: {
            ...state.settings,
            ...(options.chapterLimit ? { chapterCount: options.chapterLimit } : {}),
            ...(options.catalogStartPage ? { catalogStartPage: options.catalogStartPage } : {})
          }
        }
      : state;
    const result = Array.isArray(options.resumePlan) ? { plan: options.resumePlan }
      : await buildChapterPlan(planState, { excludeChapterIds: options.excludeChapterIds || [] });
    state = await updateState(next => {
      next.plan = result.plan;
      if (next.running) {
        next.running.status = 'running';
        next.running.remainingPlan = result.plan;
        next.running.total = Number(options.progressTotal || 0) || result.plan.length;
      }
      pushLog(next, 'info', `Найдено глав для запуска: ${result.plan.length}.`);
      return next;
    });

    if (!result.plan.length) {
      await updateState(next => {
        next.running = null;
        pushLog(next, 'warn', 'Нет подходящих глав для чтения.');
        return next;
      });
      return { stopped: false, noPlan: true, chaptersRead: 0 };
    }

    let inventorySnapshot = options.initialInventorySnapshot || null;
    if (mode === 'cards') {
      if (!inventorySnapshot) {
        inventorySnapshot = await snapshotCardInventory(state).catch(error => {
          pushBackgroundWarning(`Не удалось сделать стартовый снимок инвентаря: ${error?.message || error}`);
          return null;
        });
      }
      if (inventorySnapshot && !options.initialInventorySnapshot) {
        await updateState(next => {
          applyInventorySnapshot(next, inventorySnapshot);
          pushLog(next, 'info', `Стартовый инвентарь: ${inventorySnapshot.totalStacks} карт.`);
          return next;
        });
      }
    }

    let readInRun = 0;
    const readChapterIds = [];
    let foundCardInRun = false;
    for (let index = 0; index < result.plan.length; index += 1) {
      state = await getState();
      if (state.stopRequested) break;
      const chapter = result.plan[index];
      await updateState(next => {
        if (next.running) {
          next.running.done = (Number(options.progressOffset || 0) || 0) + index;
          next.running.current = `${chapter.title}, глава ${chapter.chapter || chapter.index || chapter.id}`;
        }
        pushLog(next, 'info', `Читаю: ${chapter.title}, глава ${chapter.chapter || chapter.index || chapter.id}`);
        return next;
      });

      const useReaderPage = mode !== 'cards' && state.settings.openChapterPages;
      if (useReaderPage) {
        if (mode === 'cards') {
          await openChapterAndFinishInActiveTab(chapter.url, state.settings);
        } else {
          await openChapterInActiveTab(chapter.url, state.settings.readerWaitMs);
        }
      }

      const chapterRewards = mode === 'cards' && useReaderPage
        ? await submitChapterActivityView(chapter, state).catch(error => {
          pushBackgroundWarning(`activity/views после ридера не прошел: ${error?.message || error}`);
          return { rewards: [], cardRewards: [] };
        })
        : await submitChapterView(chapter, state);
      if (mode === 'cards' && inventorySnapshot) {
        const postReadState = await getState();
        const readerDropSeen = hasRecentReaderDrop(postReadState, chapter);
        const mustConfirmDrop = Boolean(chapterRewards?.cardRewards?.length) || readerDropSeen;
        const fallbackInterval = options.untilCardBatch ? 5 : CARD_INVENTORY_FALLBACK_INTERVAL;
        const fallbackCheck = (index + 1) % fallbackInterval === 0 || index === result.plan.length - 1;
        if (mustConfirmDrop || fallbackCheck) {
          await updateState(next => {
            if (next.running) next.running.current = mustConfirmDrop
              ? `Подтверждаю дроп карты: ${chapter.title}`
              : `Фоновая сверка инвентаря: ${chapter.title}`;
            return next;
          });
          const monitorAttempts = mustConfirmDrop ? 5 : options.untilCardBatch ? 1 : 2;
          const monitor = await waitForInventoryChanges(inventorySnapshot, state, chapter, monitorAttempts);
          if (monitor.stopped) break;
          if (monitor.latest) {
            inventorySnapshot = monitor.latest;
            const enrichedChanges = monitor.changes?.length
              ? await enrichInventoryCardChanges(monitor.changes, state)
              : [];
            await updateState(next => {
              applyInventorySnapshot(next, monitor.latest);
              recordCardInventoryChanges(next, enrichedChanges, chapter);
              return next;
            });
            if (monitor.changes?.length) foundCardInRun = true;
          }
        }
        if (chapterRewards?.cardRewards?.length || readerDropSeen) foundCardInRun = true;
      }
      await updateState(next => {
        next.stats.chaptersRead += 1;
        next.stats.lastRunAt = Date.now();
        next.stats.cardNotificationGraceUntil = Date.now() + 5 * 60 * 1000;
        if (next.running) {
          next.running.done = (Number(options.progressOffset || 0) || 0) + index + 1;
          next.running.remainingPlan = result.plan.slice(index + 1);
        }
        return next;
      });
      readInRun += 1;
      readChapterIds.push(Number(chapter.id));
      if (options.untilCardBatch && foundCardInRun) break;
      await sleep(mode === 'cards' ? CARD_FARM_DELAY_MS : state.settings.chapterDelayMs);
    }

    const finalState = await getState();
    const stopped = Boolean(finalState.stopRequested);
    await updateState(next => {
      if (!options.suppressCompletionLog || stopped) {
        pushLog(next, stopped ? 'warn' : 'success', stopped ? 'Выполнение остановлено.' : 'Выполнение завершено.');
      }
      next.running = null;
      next.stopRequested = false;
      return next;
    });
    return {
      stopped,
      noPlan: false,
      chaptersRead: readInRun,
      chapterIds: readChapterIds,
      foundCard: foundCardInRun,
      inventorySnapshot,
      lastChapter: result.plan[Math.max(0, readInRun - 1)] || null
    };
  }

  async function submitChapterView(chapter, state) {
    const summary = { rewards: [], cardRewards: [] };
    const addScan = scan => {
      if (!scan) return;
      summary.rewards.push(...(scan.rewards || []));
      summary.cardRewards.push(...(scan.cardRewards || []));
    };
    const first = await apiPost('/api/activity/views/', { chapter: chapter.id }, state).catch(error => {
      throw new Error(`activity/views: ${error?.message || error}`);
    });
    await sequentialReading.accepted(chapter.id, state);
    addScan(await scanPayloadSignals(first, { url: '/api/activity/views/', method: 'POST', chapterId: chapter.id, chapter }));
    // view-page page 1 and finish (-1) are independent page markers — fire together.
    const [pageOne, finish] = await Promise.all([
      apiPost('/api/v2/activity/view-page/', { chapter_id: chapter.id, page: 1 }, state).catch(error => {
        pushBackgroundWarning(`view-page 1 не прошел: ${error?.message || error}`);
        return null;
      }),
      apiPost('/api/v2/activity/view-page/', { chapter_id: chapter.id, page: -1 }, state).catch(error => {
        pushBackgroundWarning(`view-page finish не прошел: ${error?.message || error}`);
        return null;
      })
    ]);
    if (pageOne) addScan(await scanPayloadSignals(pageOne, { url: '/api/v2/activity/view-page/', method: 'POST', chapterId: chapter.id, chapter }));
    if (finish) addScan(await scanPayloadSignals(finish, { url: '/api/v2/activity/view-page/', method: 'POST', chapterId: chapter.id, chapter }));
    return summary;
  }

  async function submitChapterActivityView(chapter, state) {
    const summary = { rewards: [], cardRewards: [] };
    const first = await apiPost('/api/activity/views/', { chapter: chapter.id }, state).catch(error => {
      throw new Error(`activity/views: ${error?.message || error}`);
    });
    const scan = await scanPayloadSignals(first, { url: '/api/activity/views/', method: 'POST', chapterId: chapter.id, chapter });
    await sequentialReading.accepted(chapter.id, state);
    summary.rewards.push(...(scan.rewards || []));
    summary.cardRewards.push(...(scan.cardRewards || []));
    return summary;
  }

  // ---- ReManga Daily Lightning (молнии): комментарии + дневная цель чтения ----
  // Curated long titles (hundreds of unread chapters) to hit the daily chapter
  // goal fast; falls back to the catalog planner. No battlepass reward claim.
  const LIGHTNING_TITLES = [
    'cultivation-return-on-campus', 'dragon-inside-me', 'mochi-the-pug',
    'forty-millenniums-of-cultivation_', 'dali-si-rizhi', 'i-dont-play-by-the-rules',
    'does-your-mother-need-a-soninlaw', 'peerless-battle-spirit', 'black_haze',
    '1hp-club_', 'the-lich-who-became-a-paladin', 'the-system-of-superior-genius',
    'i-am-not-the-leader', 'legendary_moonlight_sculptor_', 'peerless-alchemist',
    'to-me-the-game-is-murder', 'the-queen-is-busy', 'anyway-its-ok', 'zombie-breaker',
    'losing-money-to-become-the-richest-man-starts-from-the-game', 'the-portal-of-wonderland',
    'a-magnificent-soninlaw', 'children-of-the-moon', 'deity-of-mountains-and-seas',
    'my-wife-is-a-mahayana-big-shot', 'how-to-be-god', 'god-of-war', 'path-of-the-sword',
    'martial-kings-retired-life', 'martial_peak'
  ];

  function lightningTodayKey() {
    // The norm resets at Moscow midnight, independently of the device timezone.
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function mskCalendarDayKey() {
    // Like farming keeps the normal calendar-day boundary at 00:00 MSK.
    return new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }

  // Грубая оценка молний (фолбэк для дисплея, когда нет ни истории начислений, ни earnedToday).
  // Ставки по живому леджеру (2026-10-20, 145 транзакций): комменты type26 = ровно +6/шт (кап 60/день),
  // чтение type27 = ровно +3⚡ за событие (событие за ~10 глав => 0.3⚡/глава), дневной кап ~60⚡,
  // вход type28 = +20/день. Множители (x2 подписка, до x1.5 гильдии) уже сидят в суммах леджера.
  function lightningEstimate(commentsDone, chaptersToday) {
    return Math.round(Math.min(60, Math.max(0, commentsDone) * 6) + Math.min(60, Math.max(0, chaptersToday) * 0.3));
  }

  function lightningVerifiedEarnings(today) {
    if (!today?.ok) return null;
    return Math.max(0, Math.round(Number(today.readingSum || 0) + Number(today.commentSum || 0)));
  }

  function ensureLightningDay(state) {
    const day = lightningTodayKey();
    const fresh = () => ({ day, commentsDone: 0, commentIdsToday: [], commentReceiptsVersion: 1, readingProtocolVersion: 3, chaptersBaseline: null, chapterIdsToday: [], userId: 0, earnedToday: 0, lastBalance: null, lockedManual: false, lightningCapReached: false, readingPlateau: false, readingSafetyReached: false });
    if (!state.lightning || typeof state.lightning !== 'object') state.lightning = fresh();
    if (state.lightning.day !== day) state.lightning = fresh();
    if (state.lightning.earnedToday == null) state.lightning.earnedToday = 0;
    if (state.lightning.lastBalance === undefined) state.lightning.lastBalance = null;
    if (state.lightning.lockedManual === undefined) state.lightning.lockedManual = false;
    if (state.lightning.lightningCapReached === undefined) state.lightning.lightningCapReached = false;
    if (state.lightning.readingPlateau === undefined) state.lightning.readingPlateau = false;
    if (state.lightning.readingSafetyReached === undefined) state.lightning.readingSafetyReached = false;
    if (!Array.isArray(state.lightning.chapterIdsToday)) state.lightning.chapterIdsToday = [];
    if (!Array.isArray(state.lightning.commentIdsToday)) state.lightning.commentIdsToday = [];
    return state.lightning;
  }

  function effectiveReadingTarget(settings, lt) {
    const base = Math.max(0, Math.min(Number(settings.dailyChaptersTarget || 0), READING_HARD_LIMIT));
    const extended = Number(lt?.readingSafetyTarget || 0);
    return Math.max(base, Math.min(READING_HARD_LIMIT, extended || base));
  }

  // Accumulate REAL lightning earned today from balance increases (so guild/sub
  // multipliers are reflected, and spending packs doesn't subtract from earnings).
  function accrueLightningEarned(lt, balance) {
    if (balance == null || !Number.isFinite(balance)) return;
    if (lt.lastBalance != null && balance > lt.lastBalance) {
      lt.earnedToday = Number(lt.earnedToday || 0) + (balance - lt.lastBalance);
    }
    lt.lastBalance = balance;
  }

  async function fetchLightningBalance(state) {
    try {
      const data = await apiGet('/api/v2/billing/lightning-balance/', state);
      const c = data?.content || data;
      const value = Number(c?.balance_free);
      return Number.isFinite(value) ? value : null;
    } catch (_error) {
      return null;
    }
  }

  // Реальная история начислений молний за СЕГОДНЯ (эндпоинт /api/v2/billing/lightning-payments/).
  // type 27 = «чтение» (по леджеру 2026-10-20 каждый десяток глав = +3⚡/событие, дневной кап ~60⚡),
  // type 26 = «комментарии» (+6/шт), type 28 = вход (+20/день), прочие type = разовые бонусы. Это НАДЁЖНЫЙ
  // сигнал (дискретные начисления с датой) для детекта плато чтения, в отличие от плавающего баланса.
  const LIGHTNING_TYPE_READING = 27;
  const LIGHTNING_TYPE_COMMENTS = 26;
  const NORMA_PROOF_SYNC_KEY = 'rh-norma-completion-proof-v1';
  const NORMA_PROOF_BRIDGE = 'http://127.0.0.1:9237/daily-proof';
  // НЕТ фиксированного дневного капа событий чтения. По истории начислений разброс огромный
  // (дни: 60, 60, 93…⚡) — награда просто ИСЧЕРПЫВАЕТСЯ (плато): в один прогон
  // обычно ~20 начислений (≈60⚡), дальше чтение молний не даёт вовсе. Поэтому читаем ПАЧКАМИ
  // и стопаемся, когда события в истории перестали расти (плато), а не по мнимому «капу 40».
  const READING_BATCH = 10;            // native reading is slow: check credit in small batches
  const READING_CONFIRM_MS = 30000;    // пауза перед подтверждением плато (крон отложен ~до 1 мин)
  const READING_MIN_BEFORE_STOP = 10;  // ten native reads exceed the server's credit delay
  function mskDayKey(iso) {
    // created_at приходит в UTC (замер live 2026-08-07: транзакция "08-06T22:03" = 08-07T01:03 MSK).
    // Сдвиг на +3ч применяет границу нормы 00:00 MSK (21:00 UTC).
    const s = String(iso || '');
    if (!s) return '';
    const hasTz = /[zZ]$|[+-]\d\d:?\d\d$/.test(s);   // без таймзоны → трактуем как UTC (добавляем Z)
    const t = Date.parse(hasTz ? s : s + 'Z');
    if (Number.isNaN(t)) return s.slice(0, 10);
    return new Date(t + 3 * 3600 * 1000).toISOString().slice(0, 10);
  }
  async function fetchLightningToday(state) {
    if (globalThis.ReMangaBillingLedger?.readToday) {
      return globalThis.ReMangaBillingLedger.readToday({
        apiGet,
        day: lightningTodayKey(),
        dayKey: timestamp => new Date(timestamp + 3 * 3600 * 1000).toISOString().slice(0, 10),
        state
      });
    }
    const today = lightningTodayKey(); // MSK-дата YYYY-MM-DD, как у сброса нормы
    const out = {
      day: today,
      readingEvents: 0, readingSum: 0,
      commentEvents: 0, commentSum: 0,
      giftEvents: 0, giftSum: 0, giftByType: {},
      debitEvents: 0, debitSum: 0, debitByType: {},
      creditedTotal: 0, total: 0, credits: [], ok: false
    };
    try {
      const maxPages = 20;
      for (let page = 1; page <= maxPages; page += 1) {
        const data = await apiGet(`/api/v2/billing/lightning-payments/?page=${page}&count=50&ordering=-created_at`, state);
        const c = data?.content || data;
        const rows = Array.isArray(c?.results) ? c.results : Array.isArray(c) ? c : [];
        if (!rows.length) break;
        let sawOlder = false;
        for (const r of rows) {
          const day = mskDayKey(r.created_at);
          if (day > today) continue;          // будущее/сегодня-позже — пропускаем
          if (day < today) { sawOlder = true; continue; } // старее сегодня — дальше только старьё
          const amt = lightningPaymentDelta(r);
          out.total += amt;
          // Per-row today log for the UI «Лог прихода молний» (newest first).
          if (amt > 0 && out.credits.length < 30) out.credits.push({ t: String(r?.created_at ?? r?.date ?? ''), ty: Number(r?.type ?? 0), am: amt });
          if (amt > 0 && Number(r.type) === LIGHTNING_TYPE_READING) {
            out.readingEvents += 1;
            out.readingSum += amt;
            out.creditedTotal += amt;
          } else if (amt > 0 && Number(r.type) === LIGHTNING_TYPE_COMMENTS) {
            out.commentEvents += 1;
            out.commentSum += amt;
            out.creditedTotal += amt;
          } else if (amt < 0) {
            addLightningPaymentCategory(out, r, amt, 'debit');
          } else if (amt > 0) {
            // Every other positive billing entry (Battlepass, Card-Battle, etc.)
            // is kept out of the daily-norm proof and shown under Gifts.
            addLightningPaymentCategory(out, r, amt, 'gift');
            out.creditedTotal += amt;
          }
        }
        if (sawOlder || (rows.length < 50 && !c?.next)) break;
        // A full page can have more current-day rows even when this endpoint omits `next`.
        // Do not silently call a capped scan verified: norm completion relies on the full ledger.
        if (page === maxPages) out.truncated = true;
      }
      out.ok = !out.truncated;
    } catch (_error) { /* оставляем нули, ok=false */ }
    return out;
  }

  function addLightningPaymentCategory(out, row, amount, category) {
    const type = String(row?.type ?? 'unknown');
    const countKey = `${category}Events`;
    const sumKey = `${category}Sum`;
    const byTypeKey = `${category}ByType`;
    out[countKey] = Number(out[countKey] || 0) + 1;
    out[sumKey] = Number(out[sumKey] || 0) + amount;
    out[byTypeKey][type] = Number(out[byTypeKey][type] || 0) + amount;
  }

  function lightningPaymentDelta(row) {
    const amount = Number(row?.amount || 0);
    if (!Number.isFinite(amount) || amount === 0) return 0;
    // ReManga returns amount as an unsigned magnitude for debits; transaction_type=2 is a deduction.
    // Keep already-signed values intact and treat unknown transaction types as credits for compatibility.
    if (amount < 0) return amount;
    const transactionType = row?.transaction_type;
    const debit = transactionType === 2 || transactionType === '2'
      || ['debit', 'out', 'outgoing', 'withdrawal', 'expense'].includes(String(transactionType || '').toLowerCase());
    return debit ? -amount : amount;
  }

  // A reading cap is meaningful only after the ledger has recorded at least one
  // current-day reading reward. Without that evidence a delayed cron/API reply
  // used to turn a zero-reward attempt into a permanent false "plateau".
  function hasTodayReadingReward(today) {
    return Boolean(today?.ok) && Number(today.readingEvents || 0) > 0;
  }

  function clearUnconfirmedReadingPlateau(state, today, withLog = false) {
    const lt = ensureLightningDay(state);
    if (!today?.ok || hasTodayReadingReward(today) || !(lt.readingPlateau || lt.lightningCapReached)) return false;
    lt.readingPlateau = false;
    lt.lightningCapReached = false;
    if (withLog) pushLog(state, 'warn', 'Чтение разблокировано: в истории за сегодня нет начислений за главы, прошлое плато признано ложным.');
    return true;
  }

  function upgradeLightningReadingProtocol(state, today) {
    const lt = ensureLightningDay(state);
    if (Number(lt.readingProtocolVersion || 0) >= 3 || !today?.ok) return false;
    lt.readingProtocolVersion = 3;
    if (!hasTodayReadingReward(today) && (lt.chapterIdsToday || []).length) {
      lt.legacyViewedChapterIdsToday = [...new Set([...(lt.legacyViewedChapterIdsToday || []), ...lt.chapterIdsToday])].slice(-1000);
      lt.chapterIdsToday = [];
      lt.chaptersBaseline = null;
      lt.readingSafetyReached = false;
      lt.readingPlateau = false;
      lt.lightningCapReached = false;
      pushLog(state, 'info', 'Старые отметки просмотра сохранены отдельно: норма теперь учитывает завершение чтения главы, прежний неподтверждённый предел снят.');
    }
    return true;
  }

  function reconcileLightningLedger(state, today) {
    const lt = ensureLightningDay(state);
    if (!today?.ok) {
      lt.serverVerifiedAt = 0;
      lt.serverCheckOk = false;
      return lt;
    }
    // Billing is the durable source of truth. Restore accepted comments after a
    // service-worker/browser reinstall instead of trusting only the local run counter.
    lt.commentsDone = Math.max(Number(lt.commentsDone || 0), Number(today.commentEvents || 0));
    lt.commentsDone = Math.min(10, Math.max(0, Math.min(
      Number(normalizeSettings(state.settings).commentsCount || 0),
      lt.commentsDone
    )));
    if (state.running?.type === 'lightning' && state.running.phase === 'comments') {
      const target = Math.max(0, Math.min(10, Number(state.running.total || normalizeSettings(state.settings).commentsCount || 0)));
      state.running.done = Math.min(target, Math.max(Number(state.running.done || 0), Number(today.commentEvents || 0)));
    }
    lt.serverReadingEvents = Number(today.readingEvents || 0);
    lt.serverCommentEvents = Number(today.commentEvents || 0);
    lt.serverVerifiedAt = Date.now();
    lt.serverCheckOk = true;
    clearUnconfirmedReadingPlateau(state, today, true);
    return lt;
  }

  async function syncNormaCompletionProof(state, today) {
    const lt = ensureLightningDay(state);
    const day = lightningTodayKey();
    const userId = Number(lt.userId || 0);
    if (!userId || !today?.ok || !hasTodayReadingReward(today)) return null;

    // A profile that actually observed the reward plateau publishes a compact
    // proof. Other browser profiles accept it only for the same account/day and
    // only when their own fresh billing ledger contains at least the same rows.
    if (lt.readingPlateau || lt.lightningCapReached) {
      const proof = {
        version: 1,
        userId,
        day,
        readingEvents: Number(today.readingEvents || 0),
        readingSum: Number(today.readingSum || 0),
        verifiedAt: Date.now()
      };
      lt.completionProof = proof;
      lt.completionProofSource = 'local-plateau';
      try { await chrome.storage.sync.set({ [NORMA_PROOF_SYNC_KEY]: proof }); } catch (_error) {}
      try {
        await ReMangaRuntime.boundedFetch(NORMA_PROOF_BRIDGE, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(proof)
        }, 1500);
      } catch (_error) {}
      return proof;
    }

    let proof = lt.completionProof || null;
    try {
      const synced = await chrome.storage.sync.get(NORMA_PROOF_SYNC_KEY);
      const candidate = synced?.[NORMA_PROOF_SYNC_KEY];
      if (candidate && Number(candidate.verifiedAt || 0) > Number(proof?.verifiedAt || 0)) proof = candidate;
    } catch (_error) {}
    try {
      const response = await ReMangaRuntime.boundedFetch(`${NORMA_PROOF_BRIDGE}?userId=${encodeURIComponent(userId)}&day=${encodeURIComponent(day)}`, {}, 900);
      if (response.ok) {
        const candidate = await response.json();
        if (candidate && Number(candidate.verifiedAt || 0) > Number(proof?.verifiedAt || 0)) proof = candidate;
      }
    } catch (_error) {}
    const valid = proof
      && Number(proof.userId || 0) === userId
      && String(proof.day || '') === day
      && Number(proof.readingEvents || 0) > 0
      && Number(today.readingEvents || 0) >= Number(proof.readingEvents || 0)
      && Number(today.readingSum || 0) >= Number(proof.readingSum || 0);
    if (!valid) return null;

    lt.readingPlateau = true;
    lt.lightningCapReached = true;
    lt.completionProof = proof;
    lt.completionProofSource = 'profile-sync';
    return proof;
  }

  // Same formula as the current site's guild bonuses: level × regression ×
  // every purchased perk. No historical level-based guess or artificial cap.
  let lightningMultCache = null;
  async function getLightningMultiplier(state, currentProfile = null, knownSession = undefined, force = false) {
    const session = knownSession === undefined ? await ReMangaApi.extensionToken(state.siteOrigin) : knownSession;
    const profile = currentProfile || await getCurrentUserProfile(state);
    const u = profile?.content || profile || {};
    const key = JSON.stringify([session, u.id, u.main_club?.dir, u.is_premium]);
    if (!force && lightningMultCache?.key === key && Date.now() - lightningMultCache.at < 60000) return lightningMultCache.value;
    let value = { ...ReMangaNormaRewards.multiplier(u), ok: false };
    try {
      const dir = u.main_club?.dir;
      const clubData = dir ? await apiGet(`/api/v2/clubs/${encodeURIComponent(dir)}/`, state) : null;
      const club = clubData?.content || clubData;
      if (dir && (!club || !club.level_info?.bonuses || !Array.isArray(club.perks))) return value;
      value = ReMangaNormaRewards.multiplier(u, club);
    } catch (_error) { /* Unknown buffs are not cached as a confirmed ×1. */ }
    if (value.ok) lightningMultCache = { at: Date.now(), key, value };
    return value;
  }

  async function getProfileChaptersRead(state, currentProfile = null) {
    const user = currentProfile || await getCurrentUserProfile(state);
    const userData = user?.content || user?.user || user?.data || user;
    const userId = Number(userData?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');
    const payload = await apiGet(`/api/v2/users/${userId}/`, state);
    const profile = payload?.content || payload?.user || payload?.data || payload;
    const rawTotal = profile?.chapters_read ?? profile?.read_chapters ?? profile?.chaptersRead;
    const parsedTotal = rawTotal == null ? NaN : Number(rawTotal);
    const total = Number.isFinite(parsedTotal) && parsedTotal >= 0 ? parsedTotal : null;
    return { userId, total };
  }

  async function lightningChaptersToday(state, options = {}) {
    const { userId, total } = await getProfileChaptersRead(state, options.profile);
    let todayCount = 0;
    const reconcile = next => {
      let lt = ensureLightningDay(next);
      if (Number(lt.userId || 0) !== userId) {
        // Every norm flag belongs to its account, including comments, pace,
        // pending credit and completion proof, not just the chapter counter.
        next.lightningAccounts = { ...(next.lightningAccounts || {}) };
        if (lt.userId) next.lightningAccounts[String(lt.userId)] = structuredClone(lt);
        const saved = next.lightningAccounts[String(userId)];
        next.lightning = saved && saved.day === lt.day ? structuredClone(saved) : null;
        lt = ensureLightningDay(next);
        lt.userId = userId;
        if (lt.chaptersBaseline == null) lt.chaptersBaseline = Number.isFinite(total) ? total : null;
      }
      if (lt.chaptersBaseline === null && Number.isFinite(total)) {
        // If this API omits/caches chapters_read temporarily, wait for the
        // first valid total; accepted chapter receipts remain countable meanwhile.
        lt.chaptersBaseline = total;
      }
      const baseline = Number(lt.chaptersBaseline);
      const profileDelta = Number.isFinite(total) && Number.isFinite(baseline) ? Math.max(0, total - baseline) : 0;
      const receipts = new Set((lt.chapterIdsToday || []).map(String));
      todayCount = Math.max(profileDelta, receipts.size);
      return next;
    };
    // The runner's local snapshot must use the same account as persisted state.
    reconcile(state);
    if (options.persist !== false) await updateState(reconcile);
    return todayCount;
  }

  async function submitComment(text, state) {
    const account = await getProfileChaptersRead(state);
    const lt = ensureLightningDay(state);
    if (lt.userId && Number(lt.userId) !== Number(account.userId)) throw Error('Аккаунт комментария изменился.');
    const accepted = (lt.chapterIdsToday || []).map(Number).filter(id => id > 0);
    const preferred = accepted.length ? Math.max(0, accepted.length - 1 - (Number(lt.commentsDone || 0) % Math.min(accepted.length, 10))) : -1;
    const chapters = preferred >= 0 ? [...accepted.slice(0, preferred + 1).reverse(), ...accepted.slice(preferred + 1).reverse()] : [];
    const blockedTitles = new Set((lt.commentBlockedTitleIds || []).map(Number));
    const blockedChapters = new Set((lt.commentBlockedChapterIds || []).map(Number));
    let targets = {};
    try { targets = (await chrome.storage.local.get('rh-reading-queue-v1'))['rh-reading-queue-v1']?.[String(account.userId)]?.targets || {}; } catch (_) {}
    const visited = new Set(); let historyLoaded = false, attempts = 0, lastError;
    for (;;) {
      const chapterId = chapters.shift();
      if (!chapterId) {
        if (historyLoaded) break;
        historyLoaded = true;
        const history = await apiGet(`/api/v2/users/${account.userId}/history/?count=10&page=1`, state);
        const rows = Array.isArray(history) ? history : history?.results || history?.content || [];
        for (const row of rows) {
          const id = Number(row?.chapter?.id || 0); if (!id) continue;
          chapters.push(id);
          if (!targets[id] && Number(row?.title?.id) > 0) targets[id] = { titleId: Number(row.title.id) };
        }
        if (!chapters.length) break;
        continue;
      }
      const titleId = Number(targets[chapterId]?.titleId || 0);
      if (visited.has(chapterId) || blockedChapters.has(chapterId) || (titleId && blockedTitles.has(titleId))) continue;
      visited.add(chapterId);
      if (++attempts > 5) break;
      try { return await normaNative.comment(text, { chapterId, accountId: account.userId }, state); }
      catch (error) {
        const denied = (Number(error.status) === 400 || Number(error.status) === 403 || /HTTP (400|403)/.test(String(error.message)))
          && /ком+ентар.*отключ|comments?.*(disabled|turned off)/i.test(String(error.message));
        // Only an explicit rejection permits another chapter. An uncertain POST
        // must not be repeated: it may already have published a comment.
        if (!denied) throw error;
        lastError = error; blockedChapters.add(chapterId); if (titleId) blockedTitles.add(titleId);
        await updateState(next => {
          const day = ensureLightningDay(next);
          if (Number(day.userId) !== Number(account.userId)) throw Error('Аккаунт комментария изменился.');
          day.commentBlockedChapterIds = [...new Set([...(day.commentBlockedChapterIds || []), chapterId])].slice(-400);
          if (titleId) day.commentBlockedTitleIds = [...new Set([...(day.commentBlockedTitleIds || []), titleId])].slice(-200);
          pushLog(next, 'info', `Комментарии отключены ${titleId ? 'у тайтла #' + titleId : 'в главе #' + chapterId} — выбираю другой тайтл.`);
          return next;
        });
      }
    }
    if (lastError) throw Error('Не найдена прочитанная глава с доступными комментариями. ' + lastError.message);
    throw Error('Нет доступной прочитанной главы для комментария. Сначала открой главу в ридере.');
  }

  async function deleteComment(commentId, state) {
    return api(`/api/v2/activity/comments/${commentId}/`, { method: 'DELETE' }, state);
  }

  function normalizeCommentForCleanup(value) {
    let text = String(value || '');
    // Список последних комментариев отдаёт HTML как entities. Декодируем только
    // безопасный набор, затем убираем разметку и сравниваем точный видимый текст.
    for (let i = 0; i < 2; i += 1) {
      text = text
        .replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
        .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&')
        .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n) || 32));
    }
    return text.replace(/<br\s*\/?>/gi, ' ')
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function commentCreatedAt(value, now = Date.now()) {
    const numeric = Number(value);
    if (Number.isFinite(numeric) && numeric >= 0) {
      // ReManga's comments feed has returned relative age in seconds (not ms);
      // tolerate the millisecond and absolute-epoch variants seen in older API payloads.
      if (numeric < 60 * 24 * 60 * 60) return now - numeric * 1000;
      if (numeric < 1e9) return now - numeric;
      if (numeric < 1e11) return numeric * 1000;
      return numeric;
    }
    const parsed = Date.parse(String(value || ''));
    return Number.isFinite(parsed) ? parsed : 0;
  }

  async function fetchRecentComments(state, pages = 2) {
    const out = [];
    for (let page = 1; page <= pages; page += 1) {
      const payload = await apiGet(`/api/v2/activity/comments/?page=${page}`, state);
      const rows = Array.isArray(payload) ? payload : Array.isArray(payload?.results) ? payload.results : [];
      out.push(...rows);
      if (!rows.length) break;
    }
    return out;
  }

  async function discoverOwnNormComments(state, pool) {
    const allowed = new Set((pool || []).map(normalizeCommentForCleanup).filter(Boolean));
    if (!allowed.size) return [];
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.content?.id || user?.id || 0);
    if (!userId) return [];
    const rows = await fetchRecentComments(state, 3);
    const now = Date.now();
    const oldestAllowed = now - 48 * 60 * 60 * 1000;
    return rows.filter(comment => {
      const mine = Number(comment?.user?.id || 0) === userId;
      const createdAt = commentCreatedAt(comment?.date, now);
      const recent = createdAt >= oldestAllowed && createdAt <= now + 60000;
      return mine && recent && allowed.has(normalizeCommentForCleanup(comment?.text));
    }).map(comment => ({
      id: Number(comment.id),
      text: normalizeCommentForCleanup(comment.text),
      createdAt: commentCreatedAt(comment.date, now),
      accountId:userId,
      discovered: true
    })).filter(item => item.id > 0);
  }

  function retireExpiredCommentDeletes(next, now = Date.now()) {
    const before = next.pendingCommentDeletes || [];
    next.pendingCommentDeletes = before.filter(item => !Number(item.createdAt)
      || now - Number(item.createdAt) <= 48 * 60 * 60 * 1000);
    const expired = before.length - next.pendingCommentDeletes.length;
    if (expired) pushLog(next, 'info', `Автоочистка: ${expired} старых записей исключено из очереди (старше 48 часов); запросы удаления не отправлялись.`);
    return expired;
  }

  async function enqueueCommentDeletes(items) {
    const rows = (Array.isArray(items) ? items : [items]).filter(item => Number(item?.id || 0) > 0);
    if (!rows.length) return getState();
    return updateState(next => {
      const queue = Array.isArray(next.pendingCommentDeletes) ? next.pendingCommentDeletes : [];
      const byId = new Map(queue.map(item => [Number(item.id), item]));
      for (const item of rows) byId.set(Number(item.id), { ...byId.get(Number(item.id)), ...item, id: Number(item.id) });
      next.pendingCommentDeletes = [...byId.values()].slice(-40);
      return next;
    });
  }

  async function flushPendingCommentDeletes(state, onlyIds = null) {
    const current = await updateState(next => { retireExpiredCommentDeletes(next); return next; });
    const allowedIds = onlyIds ? new Set(onlyIds.map(Number)) : null;
    const accountId = Number(current.running?.accountId || current.lightning?.userId || 0);
    const queue = (current.pendingCommentDeletes || []).filter(item => !item.blockedAt
      && (!item.accountId || Number(item.accountId) === accountId)
      && (!allowedIds || allowedIds.has(Number(item.id))));
    if (!queue.length) return { deleted: 0, pending: (current.pendingCommentDeletes || []).length };
    const completed = new Set();
    const blocked = new Set();
    const deadline = Date.now() + 60000;
    const progress = async done => updateState(next => {
      if (next.running?.type === 'lightning') {
        next.running.phase = 'comments-cleanup'; next.running.done = done; next.running.total = queue.length;
        next.running.current = `Удаляю служебные комментарии: ${done}/${queue.length}`;
      }
      return next;
    });
    await progress(0);
    for (const item of queue) {
      if (Date.now() >= deadline || (await getState()).stopRequested) break;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          await deleteComment(item.id, state);
          completed.add(Number(item.id));
          break;
        } catch (error) {
          // Уже удалённый комментарий также считаем закрытым.
          if (/HTTP 404/.test(String(error?.message || error))) { completed.add(Number(item.id)); break; }
          // Permission denials do not improve when repeated four times. Retain
          // the receipt as blocked, but never keep retrying it automatically.
          if (/HTTP (400|403|405|410)/.test(String(error?.message || error))) { blocked.add(Number(item.id)); break; }
          if (/HTTP 401/.test(String(error?.message || error))) break;
          if (attempt < 3 && Date.now() < deadline) await sleep([500, 1400, 3200][attempt]);
          else break;
        }
      }
      await progress(completed.size + blocked.size);
    }
    const updated = await updateState(next => {
      next.pendingCommentDeletes = (next.pendingCommentDeletes || []).filter(item => !completed.has(Number(item.id)));
      for (const item of next.pendingCommentDeletes) if (blocked.has(Number(item.id))) { item.blockedAt = Date.now(); item.blockedReason = 'permission'; }
      if (completed.size) pushLog(next, 'success', `Очистка комментариев нормы: удалено ${completed.size}.`);
      if (blocked.size) pushLog(next, 'warn', `Сайт запретил удаление ${blocked.size} комментариев; автоматические повторы этих запросов отключены.`);
      const retryable = next.pendingCommentDeletes.filter(item => !item.blockedAt && (!item.accountId || Number(item.accountId) === accountId));
      if (retryable.length) pushLog(next, 'warn', `Осталось комментариев на повторное удаление: ${retryable.length}.`);
      return next;
    });
    return { deleted: completed.size, pending: updated.pendingCommentDeletes.length };
  }

  async function reconcileNormCommentCleanup(state, pool) {
    await updateState(next => {
      if (next.running?.type === 'lightning') {
        next.running.phase = 'comments-cleanup'; next.running.done = 0; next.running.total = 0;
        next.running.current = 'Проверяю очередь очистки служебных комментариев…';
      }
      return next;
    });
    // Сначала добавляем только свежие СОБСТВЕННЫЕ комментарии, чей видимый текст
    // точно есть в текущем списке нормы. Остальные записи не попадают в очередь.
    const discovered = await discoverOwnNormComments(state, pool).catch(() => []);
    if (discovered.length) await enqueueCommentDeletes(discovered);
    return flushPendingCommentDeletes(state);
  }

  async function getNormReaderDevice(state) {
    const userId = Number(ensureLightningDay(state).userId || 0);
    if (!userId) throw new Error('Аккаунт читателя не подтверждён.');
    const key = `rh-reader-device:${userId}`;
    const stored = (await chrome.storage.local.get(key))[key];
    if (typeof stored === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(stored)) return stored;
    const device = crypto.randomUUID().replace(/-/g, '').slice(0, 8);
    await chrome.storage.local.set({ [key]: device });
    return device;
  }

  async function submitChapterViewLight(chapter, state, pace = null) {
    const chapterId = Number(chapter?.id || 0);
    if (!chapterId) throw new Error('Не подтверждена глава для чтения.');
    const title = Number(chapter.titleId || 0) > 0 ? null : await getTitleDetails(chapter.dir, state);
    const titleId = Number(chapter.titleId || title?.id || 0);
    if (!titleId) throw new Error('Не подтверждено произведение главы.');
    const device = await getNormReaderDevice(state);
    const daily = ensureLightningDay(state);
    const dailyEvidence = daily.nativeZeroWaitEvidence;
    const calibration = state.normaReadingPaces?.[String(daily.userId)];
    const evidence = dailyEvidence?.day === daily.day ? dailyEvidence : calibration?.protocol === 3 ? calibration : null;
    if (!pace && daily.nativeCheckpointMs !== 3200 && evidence && Number(evidence.accountId) === Number(daily.userId)
      && Number(evidence.readingEventsGained) >= 2) pace = { checkpointIntervalMs: 0, completionDelayMs: 0 };
    return normaNative.read({ chapterId, titleId, device, accountId: Number(ensureLightningDay(state).userId),checkpointIntervalMs:ensureLightningDay(state).nativeCheckpointMs===3200?3200:1600,
      ...(pace ? { checkpointIntervalMs: pace.checkpointIntervalMs, completionDelayMs: pace.completionDelayMs } : {}) }, state);
  }

  async function lightningSleepInterruptible(ms) {
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const cur = await getState();
      if (cur.stopRequested) return false;
      await sleep(Math.min(2000, Math.max(0, until - Date.now())));
    }
    return true;
  }

  function commentTextPool(settings) {
    // one comment text per line; remanga rejects comments shorter than 4 NON-SPACE
    // characters (400 "Комментарий меньше допустимого размера в 4 символов"), so drop
    // too-short lines here — otherwise one bad line 400s and aborts the whole run.
    return String(settings.commentText || '')
      .split(/\r?\n/)
      .map(l => l.replace(/\r$/, ''))
      .filter(l => l.replace(/\s/g, '').length >= 4);
  }

  function boundedNormCommentProgress(current, ordinal, target, serverCount = 0) {
    const limit = Math.max(0, Math.min(10, Number(target || 0)));
    return Math.max(0, Math.min(limit, Math.max(
      Number(current || 0), Number(ordinal || 0), Number(serverCount || 0)
    )));
  }

  async function deferLightningComment(nextActionAt, duringReading) {
    // The reading loop owns the runner while it is active. A second alarm must
    // not start another copy of that reader during a comment cooldown.
    if (!duringReading) {
      await updateState(next => {
        if (next.running?.type === 'lightning') {
          next.running.phase = 'comments';
          next.running.status = 'waiting';
          next.running.done = Number(ensureLightningDay(next).commentsDone || 0);
          next.running.total = Math.max(0, Math.min(10, Number(next.settings.commentsCount || 0)));
          next.running.nextActionAt = nextActionAt;
          next.running.current = 'Пауза до следующего комментария';
        }
        return next;
      });
      await chrome.alarms.create(LIGHTNING_COMMENT_ALARM, { when: nextActionAt });
    }
    return { deferred: true, nextActionAt };
  }

  async function runLightningComments(state, { duringReading = false } = {}) {
    const settings = normalizeSettings(state.settings);
    const target = Math.max(0, Math.min(Number(settings.commentsCount || 0), 10));
    if (target <= 0) return 0;
    let alreadyDone = Math.max(0, Number(ensureLightningDay(state).commentsDone || 0));
    if (duringReading && (alreadyDone >= target || Date.now() < Number(ensureLightningDay(state).commentNextAt || 0))) return 0;
    // A service-worker stop/restart can happen after the server accepted a
    // comment but before the local counter was persisted. Reconcile from the
    // durable billing ledger so a resumed norm posts only the true remainder.
    const commentLedger = await fetchLightningToday(state).catch(() => null);
    let visibleToday = null;
    let visibleIds = [];
    try {
      const visible = await discoverOwnNormComments(state, commentTextPool(settings));
      const todayStart = Date.parse(`${lightningTodayKey()}T00:00:00+03:00`);
      const todaysRows = visible.filter(item => Number(item.createdAt || 0) >= todayStart);
      visibleIds = [...new Set(todaysRows.map(item => Number(item.id)).filter(id => id > 0))];
      visibleToday = visibleIds.length;
    } catch (_error) { /* Keep the durable local count if comments cannot be read. */ }
    if (visibleToday !== null) {
      // Older versions incremented this local counter and deleted comments
      // before billing settled. If the server confirms fewer surviving posts,
      // release only that unsupported local progress so the missing comments
      // can be completed rather than leaving the norm stuck at 0/target forever.
      const serverCount = commentLedger?.ok ? Number(commentLedger.commentEvents || 0) : 0;
      const dayState = ensureLightningDay(state);
      const localReceipts = Number(dayState.commentReceiptsVersion || 0) === 1
        ? (dayState.commentIdsToday || []).length : 0;
      alreadyDone = Math.min(target, Math.max(serverCount, visibleToday, localReceipts));
      await updateState(next => {
        const lt = ensureLightningDay(next);
        lt.commentsDone = alreadyDone;
        if (Number(lt.commentReceiptsVersion || 0) !== 1) {
          lt.commentReceiptsVersion = 1;
          lt.commentIdsToday = visibleIds;
        }
        return next;
      });
    } else if (commentLedger?.ok && Number(commentLedger.commentEvents || 0) > alreadyDone) {
      alreadyDone = Math.min(target, Number(commentLedger.commentEvents || 0));
      await updateState(next => {
        ensureLightningDay(next).commentsDone = alreadyDone;
        return next;
      });
    }
    const pool = commentTextPool(settings);
    // Очистка выполняется и когда дневные 10/10 уже зачтены: именно тогда
    // чаще всего обнаруживаются хвосты от предыдущего запуска.
    const remaining = Math.max(0, target - alreadyDone);
    if (remaining <= 0) return 0;
    const cooldown = 60000; // фиксированный кулдаун комментариев: 1 минута
    const pendingUntil = Number(ensureLightningDay(state).commentNextAt || 0);
    if (Date.now() < pendingUntil) return deferLightningComment(pendingUntil, duringReading);
    if (!pool.length) {
      await updateState(next => { pushLog(next, 'error', 'Тексты комментариев слишком короткие — нужно ≥4 символов без пробелов (напр. «норм», «топчик»). Комментарии пропущены.'); return next; });
      return 0;
    }
    await updateState(next => {
      if (next.running) {
        next.running.phase = 'comments';
        next.running.done = alreadyDone;
        next.running.total = target;
        next.running.nextActionAt = null;
      }
      return next;
    });
    let textIdx = Math.floor(Math.random() * pool.length); // random start, then rotate evenly
    let done = 0;
    for (let i = 0; i < remaining; i += 1) {
      if ((await getState()).stopRequested) break;
      const ordinal = alreadyDone + i + 1;
      await updateState(next => {
        if (next.running) {
          next.running.phase = 'comments';
          next.running.done = alreadyDone + i;
          next.running.total = target;
          next.running.nextActionAt = null;
          next.running.current = `Комментарий ${ordinal}/${target}`;
        }
        pushLog(next, 'info', `Публикую комментарий ${ordinal}/${target}.`);
        return next;
      });
      const text = pool[textIdx % pool.length];
      textIdx += 1;
      const created = await submitComment(text, state);
      const commentId = Number(created?.content?.id || created?.id || 0);
      if (!commentId) throw new Error('Сайт не вернул id комментария.');
      const acceptedAt = Date.now();
      const nextCommentAt = acceptedAt + cooldown;
      if (settings.deleteComments) {
        // Сохраняем id сразу, но удаляем только после серверного подтверждения
        // начисления: раннее удаление может обогнать фоновую сверку ReManga.
        await enqueueCommentDeletes({ id: commentId, text, createdAt: acceptedAt, accountId:Number(state.running?.accountId || state.lightning?.userId || 0), discovered: false });
      }
      done += 1;
      await updateState(next => {
        const lt = ensureLightningDay(next);
        lt.commentNextAt = nextCommentAt;
        lt.commentReceiptsVersion = 1;
        const commentIds = new Set((lt.commentIdsToday || []).map(Number));
        commentIds.add(commentId);
        lt.commentIdsToday = [...commentIds].slice(-10);
        // Billing/status refresh can race this acknowledgement. Advance to the
        // accepted ordinal, never increment a counter that may already include
        // the same server receipt, and never exceed the configured task target.
        lt.commentsDone = boundedNormCommentProgress(
          lt.commentsDone,
          alreadyDone + i + 1,
          target,
          lt.serverCommentEvents
        );
        if (next.running) {
          next.running.phase = 'comments';
          next.running.done = lt.commentsDone;
          next.running.total = target;
        }
        return next;
      });
      if (i < remaining - 1) {
        return { ...await deferLightningComment(nextCommentAt, duringReading), posted: done };
      }
    }
    await updateState(next => {
      if (next.running) next.running.nextActionAt = null;
      return next;
    });
    return done;
  }

  // Дозачёт-сверка: догоняет billing, который отстал от опубликованных
  // комментариев. Работает БЕЗ активного прогона (UI свободен), по будильнику.
  async function checkCommentSettleFollowup() {
    const state = await getState();
    const follow = state.lightning?.commentSettleFollowup;
    if (!follow || typeof follow !== 'object') return;
    if (String(follow.day || '') !== lightningTodayKey()) {
      await updateState(next => { delete next.lightning?.commentSettleFollowup; return next; });
      return;
    }
    const profile = await getProfileChaptersRead(state);
    if (!follow.accountId || Number(profile.userId) !== Number(follow.accountId)) {
      await updateState(next => { delete next.lightning?.commentSettleFollowup; return next; });
      return;
    }
    const target = Number(follow.target || 0);
    const balance = await fetchLightningBalance(state).catch(() => null);
    const today = await fetchLightningToday(state).catch(() => null);
    const server = today?.ok ? Number(today.commentEvents || 0) : 0;
    if (server >= target) {
      let completed = false;
      await updateState(next => {
        const lt = ensureLightningDay(next);
        reconcileLightningLedger(next, today);
        completed = normaFlags(normalizeSettings(next.settings), lt, (lt.chapterIdsToday || []).length, today).normaDone;
        if (Number.isFinite(balance)) accrueLightningEarned(lt, balance);
        delete next.lightning.commentSettleFollowup;
        pushLog(next, 'success', `Сверка догнала сервер: комментарии подтверждены ${server}/${target}. ${completed ? 'Норма полностью закрыта.' : 'Чтение ещё не подтверждено; норма не выполнена.'}`);
        return next;
      });
      if (completed) await markNormaBackgroundDone();
      return;
    }
    if (Date.now() - Number(follow.startedAt || 0) >= COMMENT_SETTLE_FOLLOWUP_MAX_MS) {
      await updateState(next => {
        delete next.lightning.commentSettleFollowup;
        pushLog(next, 'warn', `Фоновая сверка завершена: сервер так и не подтвердил ${server}/${target} комментар${target === 1 ? 'я' : 'ев'} за ${Math.round(COMMENT_SETTLE_FOLLOWUP_MAX_MS / 60000)} мин. Опубликовано — сохранено; счётчик обновится при следующей проверке панели.`);
        return next;
      });
      return;
    }
    await updateState(next => {
      const pending = next.lightning?.commentSettleFollowup;
      if (pending && String(pending.day || '') === lightningTodayKey()) {
        pending.attempts = Number(pending.attempts || 0) + 1;
        pending.server = server;
        pending.checkedAt = Date.now();
      }
      return next;
    });
    await chrome.alarms.create(LIGHTNING_COMMENT_ALARM, { when: Date.now() + COMMENT_SETTLE_FOLLOWUP_STEP_MS });
  }

  // Запускается финалом прогона: комментарии опубликованы, но сервер подтвердил меньше.
  async function scheduleCommentSettleFollowup(localCommentsDone, serverEvents) {
    if (!(await getState()).running) { // не перебивать живой прогон
      await updateState(next => {
        next.lightning.commentSettleFollowup = {
          day: lightningTodayKey(),
          accountId: Number(next.lightning?.userId || 0),
          target: Number(localCommentsDone || 0),
          startedAt: Date.now(),
          server: Number(serverEvents || 0),
          attempts: 0
        };
        return next;
      });
      await chrome.alarms.create(LIGHTNING_COMMENT_ALARM, { when: Date.now() + COMMENT_SETTLE_FOLLOWUP_STEP_MS });
      pushBackgroundWarning(`Комментарии опубликованы (${localCommentsDone}), но billing подтвердил ${serverEvents}/${localCommentsDone}. Продолжаю фоновую сверку до ${Math.round(COMMENT_SETTLE_FOLLOWUP_MAX_MS / 60000)} мин.`);
    }
  }

  async function waitForCommentSettlement(state, expectedComments, timeoutMs = 90000) {    if (expectedComments <= 0) return null;
    const deadline = Date.now() + timeoutMs;
    let latest = null;
    while (Date.now() < deadline) {
      latest = await fetchLightningToday(state).catch(() => null);
      const balance = await fetchLightningBalance(state).catch(() => null);
      if (Number.isFinite(balance)) {
        await updateState(next => {
          accrueLightningEarned(ensureLightningDay(next), balance);
          if (next.running) {
            next.running.phase = 'comments-settlement';
            next.running.current = `Проверяю начисления комментариев ${Number(latest?.commentEvents || 0)}/${expectedComments}`;
          }
          return next;
        });
      }
      if (latest?.ok && Number(latest.commentEvents || 0) >= expectedComments) return latest;
      if (!await lightningSleepInterruptible(Math.min(10000, Math.max(0, deadline - Date.now())))) break;
    }
    await updateState(next => {
      pushLog(next, 'warn', `Billing ещё не подтвердил все комментарии: ${Number(latest?.commentEvents || 0)}/${expectedComments}. Итог сверится при следующем обновлении.`);
      return next;
    });
    return latest;
  }

  // Controlled post-norm diagnostics. These actions are intentionally not
  // exposed in the UI: they let a local live-check compare the durable billing
  // ledger before/after a small experiment without clearing completion flags.
  async function lightningProbeSnapshot() {
    const state = await getState();
    const [today, balance, profile] = await Promise.all([
      fetchLightningToday(state),
      fetchLightningBalance(state),
      getProfileChaptersRead(state).catch(() => ({ userId: 0, total: null }))
    ]);
    return {
      at: new Date().toISOString(),
      balance: Number.isFinite(balance) ? balance : null,
      ledger: today,
      userId: Number(profile?.userId || 0),
      chaptersReadTotal: profile?.total != null && Number.isFinite(Number(profile.total)) ? Number(profile.total) : null
    };
  }

  // Bounded live comparison at the existing 1600ms cadence, without the
  // automatic 3200ms fallback. It never promotes accepted views to rewards.
  async function runLightningPaceProbe(rawCount, options = {}) {
    await runnerReady;
    const initial = await getState();
    if (initial.running || initial.resumeRun || activeLightningRunId) throw Error('Другой процесс Helper уже работает.');
    const before = await lightningProbeSnapshot();
    const day = lightningTodayKey(), accountId = Number(before.userId);
    if (!accountId || !before.ledger?.ok || before.ledger.day !== day || !(Number(before.ledger.giftByType?.['28']) > 0)) throw Error('Аккаунт, история или награда за вход не подтверждены.');
    const state = await getState(), lt = ensureLightningDay(state);
    if (lt.lockedManual) throw Error('Норма остановлена вручную.');
    const settings = normalizeSettings(state.settings);
    const remaining = Math.max(0, effectiveReadingTarget(settings, lt) - await lightningChaptersToday(state));
    const count = Math.min(10, Math.max(1, Math.floor(Number(rawCount) || 5)), remaining);
    if (!count) throw Error('Нет свободного места до защитного предела чтения.');
    const pace = { checkpointIntervalMs: [0, 800, 1600, 3200].includes(options?.checkpointIntervalMs) ? options.checkpointIntervalMs : 1600,
      completionDelayMs: [0, 800, 1600, 3200].includes(options?.completionDelayMs) ? options.completionDelayMs : 3200 };
    const runId = crypto.randomUUID(), samples = [];
    activeLightningRunId = runId;
    try {
      await updateState(next => {
        if (next.running || next.resumeRun) throw Error('Другой процесс Helper уже работает.');
        ensureLightningDay(next).userId = accountId;
        next.stopRequested = false;
        next.running = { type: 'lightning', mode: 'pace-probe', runId, accountId, startedAt: Date.now(), status: 'running', phase: 'reading', total: count, done: 0, current: 'Проверка чтения без замедления…' };
        return next;
      });
      const pool = await collectLightningChapters(count, settings, state, { catalogPages: 1, maxCandidates: 12 });
      for (const chapter of pool.slice(0, count)) {
        const current = await getState();
        if (current.stopRequested || lightningTodayKey() !== day) break;
        const probeState = structuredClone(current);
        ensureLightningDay(probeState).userId = accountId;
        ensureLightningDay(probeState).nativeCheckpointMs = 1600;
        const startedAt = Date.now();
        await submitChapterViewLight(chapter, probeState, pace); // no automatic retry of an uncertain view
        samples.push({ chapterId: Number(chapter.id), startedAt, completedAt: Date.now(), ms: Date.now() - startedAt });
        await sequentialReading.accepted(chapter.id, probeState, accountId);
        await updateState(next => {
          const value = ensureLightningDay(next);
          if (value.day !== day || Number(value.userId) !== accountId) throw Error('Аккаунт или день проверки изменился.');
          value.chapterIdsToday = [...new Set([...(value.chapterIdsToday || []).map(String), String(chapter.id)])].slice(-400);
          next.stats.chaptersRead = Number(next.stats.chaptersRead || 0) + 1;
          if (next.running?.runId === runId) { next.running.done = samples.length; next.running.current = `Проверка без замедления: ${samples.length}/${count}`; }
          return next;
        });
      }
      const after = await lightningProbeSnapshot();
      if (Number(after.userId) !== accountId || lightningTodayKey() !== day) throw Error('Аккаунт или день проверки изменился.');
      const result = { accountId, day, ...pace, requested: count, submitted: samples.length, samples, before, after };
      await updateState(next => { ensureLightningDay(next).lastPaceProbe = result; pushLog(next, 'info', `Проверка темпа ${pace.checkpointIntervalMs}/${pace.completionDelayMs} мс: принято ${samples.length}/${count} глав; начисления чтения ${before.ledger.readingEvents} → ${after.ledger?.readingEvents ?? '?'}.`); return next; });
      return result;
    } finally {
      await updateState(next => { if (next.running?.runId === runId) next.running = null; return next; });
      if (activeLightningRunId === runId) activeLightningRunId = '';
    }
  }

  async function confirmLightningFastPace() {
    await runnerReady;
    const state = await getState();
    if (state.running || state.resumeRun || activeLightningRunId) throw Error('Сначала дождись окончания текущей проверки.');
    const probe = ensureLightningDay(state).lastPaceProbe;
    const current = await lightningProbeSnapshot();
    if (!probe || probe.accountId !== current.userId || probe.day !== lightningTodayKey()
      || probe.checkpointIntervalMs !== 0 || probe.completionDelayMs !== 0 || probe.submitted < 10
      || probe.after.chaptersReadTotal - probe.before.chaptersReadTotal < probe.submitted
      || !current.ledger?.ok || current.ledger.day !== probe.day) throw Error('Нет подтверждённой проверки быстрого темпа для этого аккаунта и дня.');
    const gained = Number(current.ledger.readingEvents) - Number(probe.before.ledger.readingEvents);
    if (gained < 2) throw Error('Начисления за быструю пачку ещё не подтверждены: требуется два новых события чтения.');
    const previous = ensureLightningDay(state).nativeZeroWaitEvidence;
    const evidence = previous?.accountId === current.userId && previous.day === probe.day && previous.readingEventsGained >= 2
      ? previous : { accountId: current.userId, day: probe.day, confirmedAt: Date.now(), submitted: probe.submitted,
        readingEventsGained: gained, readingSumGained: current.ledger.readingSum - probe.before.ledger.readingSum };
    await updateState(next => {
      const lt = ensureLightningDay(next);
      if (Number(lt.userId) !== current.userId || lt.day !== probe.day) throw Error('Аккаунт проверки изменился.');
      lt.nativeZeroWaitEvidence = evidence;
      lt.nativeFastPaceConfirmed = true;
      lt.nativeCheckpointMs = 1600;
      next.normaReadingPaces = { ...(next.normaReadingPaces || {}), [String(current.userId)]: { ...evidence, protocol: 3 } };
      pushLog(next, 'success', `Быстрый темп подтверждён начислениями: +${evidence.readingSumGained}⚡ за проверочную пачку. Искусственные паузы чтения отключены для этого аккаунта; проверка начислений и резервный темп сохранены.`);
      return next;
    });
    return evidence;
  }

  async function assertPostNormProbeSafe() {
    const state = await getState();
    if (state.running) throw new Error('Другой процесс Helper уже работает.');
    const norma = await getNormaStatus();
    // A freshly reloaded debug profile may not yet have imported the local
    // plateau proof. The durable ledger still proves this account has the full
    // 10 comment rewards and the same 40 reading accruals shown by the site.
    const serverDone = Boolean(norma.today?.ok)
      && Number(norma.today.commentEvents || 0) >= 10
      && Number(norma.today.readingEvents || 0) >= 40;
    if (!norma.normaDone && !serverDone) {
      throw new Error('Проверка после нормы разрешена только после выполнения серверной дневной нормы.');
    }
    return state;
  }

  async function runLightningPostNormRead(rawCount) {
    const state = await assertPostNormProbeSafe();
    const target = Math.max(1, Math.min(Number(rawCount || 40), 80));
    const settings = normalizeSettings(state.settings);
    const before = await lightningProbeSnapshot();
    const seen = new Set();
    let submitted = 0;
    let failed = 0;
    let catalogStartPage = 1;
    let useCurated = true;
    let dryRounds = 0;

    while (submitted < target && catalogStartPage <= 40 && dryRounds < 6) {
      const pool = (await collectLightningChapters(
        Math.min(80, target - submitted + 12),
        settings,
        state,
        { useCurated, catalogStartPage, catalogPages: 4 }
      )).filter(chapter => chapter?.id && !seen.has(Number(chapter.id)));
      useCurated = false;
      if (!pool.length) {
        dryRounds += 1;
        catalogStartPage += 4;
        continue;
      }
      dryRounds = 0;
      for (const chapter of pool) {
        if (submitted >= target) break;
        seen.add(Number(chapter.id));
        try {
          await submitChapterViewLight(chapter, state);
          submitted += 1;
        } catch (_error) {
          failed += 1;
        }
        // Match the proven daily runner pacing instead of bursting the API.
        await sleep(600);
      }
      catalogStartPage += 4;
    }

    const after = await lightningProbeSnapshot();
    await updateState(next => {
      pushLog(next, 'info', `Проверка после нормы: сервер принял ${submitted}/${target} дополнительных глав; ошибок ${failed}.`);
      return next;
    });
    return { kind: 'read', requested: target, submitted, failed, before, after };
  }

  async function runLightningPostNormComment(rawText) {
    const state = await assertPostNormProbeSafe();
    const settings = normalizeSettings(state.settings);
    const pool = commentTextPool(settings);
    const supplied = String(rawText || '').trim();
    const text = supplied.replace(/\s/g, '').length >= 4
      ? supplied
      : pool[Math.floor(Math.random() * Math.max(1, pool.length))];
    if (!text || text.replace(/\s/g, '').length < 4) throw new Error('Нет допустимого текста комментария (нужно не меньше 4 символов).');

    const before = await lightningProbeSnapshot();
    const created = await submitComment(text, state);
    const commentId = Number(created?.content?.id || created?.id || 0);
    if (!commentId) throw new Error('Сайт принял запрос, но не вернул id комментария.');
    let deleted = false;
    if (settings.deleteComments) {
      await enqueueCommentDeletes({ id: commentId, text, createdAt: Date.now(), discovered: false });
      const expected = Number(before.ledger?.commentEvents || 0) + 1;
      const settled = before.ledger?.ok ? await waitForCommentSettlement(state, expected, 30000) : null;
      if (settled?.ok && Number(settled.commentEvents || 0) >= expected) {
        const cleanup = await flushPendingCommentDeletes(state, [commentId]);
        deleted = Number(cleanup?.deleted || 0) > 0;
      }
    }
    const after = await lightningProbeSnapshot();
    await updateState(next => {
      pushLog(next, 'info', `Проверка после нормы: дополнительный комментарий ${commentId} принят${deleted ? ' и удалён' : ''}.`);
      return next;
    });
    return { kind: 'comment', accepted: true, commentId, deleted, before, after };
  }

  // opts: { useCurated (курируемые LIGHTNING_TITLES — только в 1-м раунде), catalogStartPage, catalogPages, maxCandidates }.
  // Норма молний доливает пул раунд за раундом с растущим catalogStartPage — так на «тяжёлом» аккаунте
  // (курируемые тайтлы и первые страницы каталога уже прочитаны) чтение доходит до реального плато награды.
  async function collectLightningChapters(limit, settings, state, opts = {}) {
    return (await sequentialReading.plan({ ...state, settings: { ...settings, catalogPages: opts.catalogPages || 4,
      catalogStartPage: opts.catalogStartPage || 1 } }, {
      limit,
      quickStart:true,
      maxCandidates: opts.maxCandidates,
      onProgress: async progress => {
        if ((await getState()).stopRequested) throw new Error('Подбор глав остановлен пользователем.');
        if (typeof opts.onProgress === 'function') await opts.onProgress(progress);
      }
    })).plan;
  }


  async function restoreNormaCreditAlarms() {
    const state = await getState(), lt = ensureLightningDay(state);
    const pending = lt.readingCreditPending;
    if (pending && !pending.expired && pending.day === lt.day
      && Number(pending.accountId) === Number(lt.userId)) {
      await chrome.alarms.create(LIGHTNING_READING_ALARM, {
        when: Math.max(Date.now() + 1000, Number(pending.nextCheckAt || 0))
      });
    }
    const follow = lt.commentSettleFollowup;
    if (!state.running && !state.resumeRun && follow?.accountId
      && follow.day === lt.day && Number(follow.accountId) === Number(lt.userId)) {
      await chrome.alarms.create(LIGHTNING_COMMENT_ALARM, {
        when: Math.max(Date.now() + 1000, Number(follow.checkedAt || follow.startedAt || 0) + COMMENT_SETTLE_FOLLOWUP_STEP_MS)
      });
    }
  }

  async function pauseReadingForCredit(chapters) {
    const when = Date.now() + 3 * 60 * 1000;
    await updateState(next => {
      const lt = ensureLightningDay(next);
      lt.readingCreditPending = { startedAt: lt.readingCreditPending?.startedAt || Date.now(),
        day: lt.day, accountId: lt.userId, chapters, nextCheckAt: when };
      pushLog(next, 'warn', `Сервер принял ${chapters} глав, но не начислил молнии. Чтение приостановлено до сверки billing через 3 минуты; норма не отмечена выполненной.`);
      return next;
    });
    await chrome.alarms.create(LIGHTNING_READING_ALARM, { when });
  }

  async function checkReadingCredit() {
    const state = await getState(), lt = ensureLightningDay(state), pending = lt.readingCreditPending;
    if (!pending || pending.expired || pending.day !== lt.day || Number(pending.accountId) !== Number(lt.userId)) {
      await chrome.alarms.clear(LIGHTNING_READING_ALARM); return;
    }
    const profile = await getProfileChaptersRead(state);
    if (Number(profile.userId) !== Number(pending.accountId)) { await chrome.alarms.clear(LIGHTNING_READING_ALARM); return; }
    const ledger = await fetchLightningToday(state).catch(() => null);
    if (hasTodayReadingReward(ledger)) {
      await updateState(next => { delete ensureLightningDay(next).readingCreditPending; reconcileLightningLedger(next, ledger); return next; });
      await chrome.alarms.clear(LIGHTNING_READING_ALARM);
      const latest = await getState();
      if (!latest.running && !normaFlags(normalizeSettings(latest.settings), ensureLightningDay(latest), (latest.lightning?.chapterIdsToday || []).length, ledger).normaDone) {
        runLightning({ mode: 'all' }).catch(error => logError('Продолжение нормы после зачёта', error));
      }
      return;
    }
    const expired = Date.now() - Number(pending.startedAt || 0) >= 45 * 60 * 1000;
    const when = Date.now() + 3 * 60 * 1000;
    await updateState(next => {
      const value = ensureLightningDay(next).readingCreditPending;
      if (!value || value.startedAt !== pending.startedAt) return next;
      value.expired = expired; value.nextCheckAt = expired ? 0 : when;
      if (expired) pushLog(next, 'warn', 'Сервер не подтвердил награду за чтение за 45 минут. Норма остаётся невыполненной; новые просмотры не отправлялись.');
      return next;
    });
    if (expired) await chrome.alarms.clear(LIGHTNING_READING_ALARM);
    else await chrome.alarms.create(LIGHTNING_READING_ALARM, { when });
  }

  async function runLightningChapters(state, allowUnrewardedProbe = false, onChapter = null) {
    const settings = normalizeSettings(state.settings);
    // НЕТ фиксированного капа: читаем ПАЧКАМИ по READING_BATCH и после каждой сверяем события чтения
    // в истории начислений (type27). Пока события растут — продолжаем; как только пачка (+пауза на крон)
    // не дала ни одного нового события → дневная награда за чтение ИСЧЕРПАНА (плато) → стоп, ставим флаг
    // readingPlateau (второй прогон за день сразу пропустит чтение). `dailyChaptersTarget` теперь просто
    // ПРЕДОХРАНИТЕЛЬ-потолок (кламп 400), реальный конец нормы — плато событий, а не число глав.
    const target = effectiveReadingTarget(settings, ensureLightningDay(state));
    if (target <= 0) return 0;
    // Do not trust a stored plateau blindly: a delayed ledger can leave a false
    // flag with zero current-day reward events.
    let storedDay = ensureLightningDay(state);
    if (Boolean(storedDay.readingPlateau)) {
      const ledger = await fetchLightningToday(state).catch(() => null);
      if (clearUnconfirmedReadingPlateau(state, ledger, true)) {
        await saveState(state).catch(() => {});
        storedDay = ensureLightningDay(state);
      }
    }
    // Награда за чтение уже исчерпана сегодня (подтверждённое плато) — не читаем впустую.
    if (Boolean(storedDay.readingPlateau)) {
      await updateState(next => { pushLog(next, 'success', 'Молнии за чтение: дневная награда уже исчерпана (плато) — чтение пропущено.'); return next; });
      return await lightningChaptersToday(state).catch(() => 0);
    }
    let today = await lightningChaptersToday(state);
    if (today >= target) {
      await updateState(next => { pushLog(next, 'success', `Дневной потолок чтения достигнут: ${today}/${target}.`); return next; });
      return today;
    }
    const need = target - today;
    await updateState(next => {
      if (next.running) { next.running.phase = 'reading'; next.running.total = target; next.running.done = today; next.running.nextActionAt = null; next.running.current = 'Подбираю главы для молний...'; }
      pushLog(next, 'info', 'Молнии: читаю пачками, пока капают молнии за чтение.');
      return next;
    });
    const startToday = today;
    let submitted = 0;
    // Resolved by lightningChaptersToday above; accepted() falls back to the
    // API when this is 0, so an unknown account degrades gracefully.
    const knownUserId = Number(ensureLightningDay(state).userId || 0);
    // База событий чтения на старте (учитываем то, что уже начислено вручную/раньше).
    const [lp0, initialBalance] = await Promise.all([
      fetchLightningToday(state).catch(() => null), fetchLightningBalance(state)
    ]);
    if (!allowUnrewardedProbe && lp0?.ok && !hasTodayReadingReward(lp0) &&
        (startToday >= 40 || ensureLightningDay(state).readingCreditPending)) {
      if (!ensureLightningDay(state).readingCreditPending) await pauseReadingForCredit(startToday);
      return startToday;
    }
    let lastEvents = lp0?.ok ? lp0.readingEvents : 0;
    // The billing ledger is eventually consistent: on a live 2026-08-19 run
    // lightning-balance increased after every few chapters while type-27 rows
    // stayed unchanged for more than 30 seconds. Keep the real-time balance as
    // the primary short-term signal and use billing rows as the durable audit.
    let lastRewardBalance = initialBalance;
    if (!Number.isFinite(lastRewardBalance)) {
      const persistedRaw = ensureLightningDay(state).lastBalance;
      const persistedBalance = persistedRaw === null || persistedRaw === undefined ? NaN : Number(persistedRaw);
      lastRewardBalance = Number.isFinite(persistedBalance) ? persistedBalance : null;
    }
    let sawRealtimeReward = false;
    let fastPaceConfirmed=ensureLightningDay(state).nativeFastPaceConfirmed===true;
    let conservativeReads=0;
    const confirmFastPace=async()=>{
      if(fastPaceConfirmed||ensureLightningDay(state).nativeCheckpointMs===3200)return;
      fastPaceConfirmed=true;ensureLightningDay(state).nativeFastPaceConfirmed=true;
      await updateState(next=>{ensureLightningDay(next).nativeFastPaceConfirmed=true;return next;});
    };
    let failedSubmissions = 0;
    let plateau = false;
    let creditPending = false;
    const seen = new Set((ensureLightningDay(state).chapterIdsToday || []).map(String)); // Includes accepted chapters restored after a worker restart.
    let catalogStartPage = 1;        // окно страниц каталога; растёт при доливе пула
    let useCurated = true;           // курируемые LIGHTNING_TITLES — только в первом раунде
    let dryRounds = 0;               // подряд пустые доборы (каталог кончился)
    const MAX_CATALOG_PAGE = 40;     // предохранитель на глубину каталога
    const CATALOG_WINDOW = 1;        // один каталогный лист на итерацию — прогресс виден и поиск ограничен
    // ВНЕШНИЙ ЦИКЛ ДОЛИВА: читаем пул; когда он исчерпан, а награда ещё капает (плато не поймано и потолок
    // не достигнут), ДОЛИВАЕМ пул более глубокими страницами каталога и продолжаем. Так на «тяжёлом» аккаунте
    // (курируемые тайтлы и первые страницы каталога уже прочитаны) чтение доходит до РЕАЛЬНОГО плато награды,
    // а не обрывается на исчерпании первого маленького пула → ранний уход в комментарии. Раньше пул собирался
    // одним большим окном: теперь каждый каталогный лист обрабатывается отдельно,
    // чтобы тяжёлый подбор не выглядел зависшим и не тратил время на лишние тайтлы.
    while (!plateau && submitted < need && !(await getState()).stopRequested) {
      const want = Math.min(need - submitted, READING_BATCH);
      const pool = (await collectLightningChapters(want, settings, state, {
        useCurated, catalogStartPage, catalogPages: CATALOG_WINDOW, maxCandidates: 30,
        onProgress: async progress => updateState(next => {
          if (next.running?.type === 'lightning') {
            const detail = progress.phase === 'titles'
              ? `тайтлы ${progress.done}/${progress.total}`
              : `главы: ${progress.dir}, стр. ${progress.page}`;
            next.running.current = `Подбираю главы: каталог ${catalogStartPage}, ${detail}…`;
            next.running.searchPage = catalogStartPage;
          }
          return next;
        })
      }))
        .filter(ch => ch?.id && !seen.has(String(ch.id)));
      useCurated = false;            // курируемые тайтлы отработали в первом раунде
      if (!pool.length) {            // добор пуст — уходим глубже по каталогу; после нескольких пустых — стоп
        dryRounds += 1;
        catalogStartPage += CATALOG_WINDOW;
        if (catalogStartPage > MAX_CATALOG_PAGE || dryRounds >= 6) break;
        await updateState(next => {
          if (next.running?.type === 'lightning') {
            next.running.current = `Подбираю главы: проверяю страницу каталога ${catalogStartPage}…`;
            next.running.searchPage = catalogStartPage;
            next.running.searchDryRounds = dryRounds;
          }
          return next;
        });
        continue;
      }
      dryRounds = 0;
      const pendingIds = new Set();
      let sinceSave = 0;
      const flushPending = () => {
        if (!pendingIds.size && !sinceSave) return Promise.resolve();
        const batchIds = [...pendingIds];
        const incStats = sinceSave;
        pendingIds.clear();
        sinceSave = 0;
        return updateState(next => {
          const lt = ensureLightningDay(next);
          const ids = new Set((lt.chapterIdsToday || []).map(String));
          for (const id of batchIds) ids.add(id);
          lt.chapterIdsToday = [...ids].slice(-400);
          next.stats.chaptersRead = Number(next.stats.chaptersRead || 0) + incStats;
          return next;
        }).catch(() => {});
      };
      for (const chapter of pool) {
        if ((await getState()).stopRequested) break;
        if (submitted >= need) break;
        await updateState(next => {
          if (next.running?.type === 'lightning' && !next.stopRequested) {
            next.running.phase = 'reading';
            next.running.current = `Читаю главу ${chapter.chapter} (${chapter.title})`;
          }
          return next;
        });
        try {
          try {
            await submitChapterViewLight(chapter, state);
          } catch (firstError) {
            if ((await getState()).stopRequested) throw firstError;
            // Transient hiccup: one quick retry instead of a silent skip.
            await sleep(900);
            if ((await getState()).stopRequested) throw firstError;
            await submitChapterViewLight(chapter, state);
          }
          await sequentialReading.accepted(chapter.id, state, knownUserId);
          seen.add(String(chapter.id));
        } catch (error) {
          if ((await getState()).stopRequested) break;
          // A rejected/failed view is not a read chapter. Failed chapters stay
          // OUT of `seen`, so a later planner round may pick them again.
          failedSubmissions += 1;
          if (failedSubmissions === 1 || failedSubmissions % 10 === 0) {
            await updateState(next => {
              pushLog(next, 'warn', `Глава ${chapter.id} не засчитана сервером (${failedSubmissions} ошибок): ${error?.message || error}`);
              return next;
            });
          }
          continue;
        }
        submitted += 1;
        if(ensureLightningDay(state).nativeCheckpointMs===3200)conservativeReads++;
        pendingIds.add(String(chapter.id));
        sinceSave += 1;
        if (submitted % 5 === 0 || submitted >= need) {
          today = await lightningChaptersToday(state).catch(() => today);
        }
        // Каждую пачку сверяем реальные события чтения. Растут → продолжаем; замерли (с подтверждением
        // после паузы на отложенный крон) → награда исчерпана, стоп.
        if (submitted % READING_BATCH === 0 && submitted >= READING_MIN_BEFORE_STOP) {
          let [ev, rewardBalance] = await Promise.all([
            fetchLightningToday(state).catch(() => null), fetchLightningBalance(state)
          ]);
          if (ev?.ok) {
            const ledgerAdvanced = ev.readingEvents > lastEvents;
            const balanceUnknown = !onChapter && (!Number.isFinite(rewardBalance) || !Number.isFinite(lastRewardBalance));
            const balanceAdvanced = !onChapter && Number.isFinite(rewardBalance) && Number.isFinite(lastRewardBalance)
              && rewardBalance > lastRewardBalance;
            if (ledgerAdvanced || balanceAdvanced || balanceUnknown) {
              if (ledgerAdvanced) { lastEvents = ev.readingEvents;await confirmFastPace(); }
              if (balanceAdvanced) sawRealtimeReward = true;
              if (Number.isFinite(rewardBalance)) lastRewardBalance = rewardBalance;
            } else {
              if (!await lightningSleepInterruptible(READING_CONFIRM_MS)) break;
              [ev, rewardBalance] = await Promise.all([
                fetchLightningToday(state).catch(() => null), fetchLightningBalance(state)
              ]);
              const ledgerConfirmed = ev?.ok && ev.readingEvents > lastEvents;
              const balanceStillUnknown = !onChapter && (!Number.isFinite(rewardBalance) || !Number.isFinite(lastRewardBalance));
              const balanceConfirmed = !onChapter && Number.isFinite(rewardBalance) && Number.isFinite(lastRewardBalance)
                && rewardBalance > lastRewardBalance;
              if (ledgerConfirmed || balanceConfirmed || balanceStillUnknown) {
                if (ledgerConfirmed) { lastEvents = ev.readingEvents;await confirmFastPace(); }
                if (balanceConfirmed) sawRealtimeReward = true;
                if (Number.isFinite(rewardBalance)) lastRewardBalance = rewardBalance;
              } else if(ev?.ok&&!fastPaceConfirmed&&ensureLightningDay(state).nativeCheckpointMs!==3200){
                // An uncalibrated fast batch without rewards cannot prove a
                // daily cap. Confirm with the conservative cadence first.
                ensureLightningDay(state).nativeCheckpointMs=3200;
                await updateState(next=>{ensureLightningDay(next).nativeCheckpointMs=3200;pushLog(next,'info','Ускоренное чтение пока не дало новых начислений. Проверяю обычным темпом перед выводом о дневном пределе.');return next;});
              } else if (ev?.ok && (hasTodayReadingReward(ev) || sawRealtimeReward)) {
                plateau = true;
                const sum = ev.readingSum;
                await updateState(next => {
                  const lt = ensureLightningDay(next);
                  lt.readingPlateau = true;
                  lt.lightningCapReached = true;
                  pushLog(next, 'success', `Молнии за чтение исчерпаны (плато): ${ev.readingEvents} начислений = ${sum}⚡ — стоп на ${startToday + submitted} гл.`);
                  return next;
                });
                break;
              } else if (ev?.ok) {
                // No reward has appeared at all yet. This is a delayed/failed
                // ledger update, not proof of a daily cap; keep reading.
                lastEvents = 0;
                if (submitted >= READING_BATCH) {
                  await flushPending();
                  await pauseReadingForCredit(startToday + submitted);
                  creditPending = true;
                  break;
                }
              }
            }
          }
        }
        const done = Math.max(today, startToday + submitted);
        // Native reading takes several seconds per checkpoint. Persist each
        // completed chapter instead of leaving the old catalogue label and
        // losing up to four accepted receipts on worker suspension.
        if (sinceSave >= 1 || submitted >= need) {
          await flushPending();
          await updateState(next => {
            if (next.running) {
              next.running.total = target;
              next.running.done = done;
              next.running.current = `Молнии: глава ${done} (${chapter.title})`;
            }
            return next;
          });
        }
        if (onChapter && !(await getState()).stopRequested) await onChapter();
        if (done >= target) {
          await flushPending();
          await updateState(next => {
            if (next.running) { next.running.done = done; next.running.total = target; }
            return next;
          });
          break;
        }
      }
      await flushPending();
      if (plateau || creditPending || (await getState()).stopRequested) break;
      catalogStartPage += CATALOG_WINDOW; // следующий лист каталога обрабатывается отдельным раундом
      if (catalogStartPage > MAX_CATALOG_PAGE) break;
      await updateState(next => {
        if (next.running?.type === 'lightning') {
          next.running.current = `Подбираю главы: перехожу к странице каталога ${catalogStartPage}…`;
          next.running.searchPage = catalogStartPage;
          next.running.searchDryRounds = dryRounds;
        }
        return next;
      });
    }
    // Финальная сверка: плато в середине не поймано — закрываем чтение, если награда перестала расти ИЛИ
    // дошли до потолка глав/каталога. НЕ лочим «в пустую»: если не прочитано НИ одной главы и награды сегодня
    // нет — просто выходим (не выставляем ложное плато при недоступности глав).
    if (!plateau && !creditPending && !(await getState()).stopRequested) {
      let [ev, rewardBalance] = await Promise.all([
        fetchLightningToday(state).catch(() => null), fetchLightningBalance(state)
      ]);
      if (ev?.ok) {
        const ledgerAdvanced = ev.readingEvents > lastEvents;
        const balanceUnknown = !onChapter && (!Number.isFinite(rewardBalance) || !Number.isFinite(lastRewardBalance));
        const balanceAdvanced = !onChapter && Number.isFinite(rewardBalance) && Number.isFinite(lastRewardBalance)
          && rewardBalance > lastRewardBalance;
        let stalled = !(ledgerAdvanced || balanceAdvanced || balanceUnknown);
        const finalPartialBatchHadNoReward = submitted % READING_BATCH !== 0 && stalled;
        if (ledgerAdvanced) { lastEvents = ev.readingEvents;await confirmFastPace(); }
        if (balanceAdvanced) sawRealtimeReward = true;
        if (Number.isFinite(rewardBalance)) lastRewardBalance = rewardBalance;
        if (!stalled) {                                  // выросло с последней сверки — ждём крон и перепроверяем
          if (!await lightningSleepInterruptible(READING_CONFIRM_MS)) {
            return await lightningChaptersToday(state).catch(() => today);
          }
          const [ev2, balance2] = await Promise.all([
            fetchLightningToday(state).catch(() => ev), fetchLightningBalance(state)
          ]);
          if (ev2?.ok) {
            const ledgerMovedAgain = ev2.readingEvents > ev.readingEvents;
            const balanceStillUnknown = !onChapter && (!Number.isFinite(balance2) || !Number.isFinite(lastRewardBalance));
            const balanceMovedAgain = !onChapter && Number.isFinite(balance2) && Number.isFinite(lastRewardBalance)
              && balance2 > lastRewardBalance;
            stalled = !(ledgerMovedAgain || balanceMovedAgain || balanceStillUnknown);
            if (ledgerMovedAgain) { lastEvents = ev2.readingEvents;await confirmFastPace(); }
            if (balanceMovedAgain) sawRealtimeReward = true;
            ev = ev2;
          }
          if (Number.isFinite(balance2)) lastRewardBalance = balance2;
        }
        const nothingToRead = submitted === 0 && Number(ev.readingEvents || 0) === 0;
        if (nothingToRead) {
          await updateState(next => { pushLog(next, 'warn', 'Не удалось подобрать бесплатные главы для чтения (пропускаю чтение).'); return next; });
        } else if ((hasTodayReadingReward(ev) || sawRealtimeReward) && finalPartialBatchHadNoReward&&(fastPaceConfirmed||conservativeReads>=READING_BATCH)) {
          await updateState(next => {
            const lt = ensureLightningDay(next);
            lt.readingPlateau = true;
            lt.lightningCapReached = true;
            lt.readingSafetyReached = false;
            pushLog(next, 'success', `Молнии за чтение исчерпаны (подтверждённое плато): ${ev.readingEvents} начислений = ${ev.readingSum}⚡ (прочитано ${startToday + submitted} гл).`);
            return next;
          });
        } else if (submitted >= need) {
          await updateState(next => {
            const lt = ensureLightningDay(next);
            lt.readingSafetyReached = true;
            lt.readingPlateau = false;
            lt.lightningCapReached = false;
            pushLog(next, 'warn', `Чтение остановлено на защитном пределе ${target} глав: получено ${ev.readingEvents} начислений = ${ev.readingSum}⚡; серверное плато не подтверждено.`);
            return next;
          });
        } else if (!hasTodayReadingReward(ev)) {
          await updateState(next => { pushLog(next, 'warn', 'За прочитанные главы пока нет начислений в истории — чтение оставлено доступным для следующей попытки.'); return next; });
        }
      }
    }
    if (failedSubmissions > 0) {
      await updateState(next => {
        pushLog(next, 'warn', `Чтение завершено с ${failedSubmissions} незасчитанными запросами; они не включены в прогресс.`);
        return next;
      });
    }
    return await lightningChaptersToday(state).catch(() => today);
  }

  // ---- Like farming: same principle as reading, but POSTs a chapter "like" (vote) ----
  // remanga like = POST /api/activity/votes/ {chapter, vote:1} (verified: sets chapter
  // `rated`=true, bumps `score` +1; re-voting is idempotent — no toggle). We only like
  // OPEN chapters (not locked/paid) that aren't already `rated`. No lightning reward.
  function ensureLikesDay(state) {
    const day = mskCalendarDayKey();
    if (!state.likes || typeof state.likes !== 'object') state.likes = { day, likesDone: 0 };
    if (state.likes.day !== day) state.likes = { day, likesDone: 0 };
    return state.likes;
  }

  // История поставленных лайков (тайтл + глава + время), переживает смену дня. Кап 200.
  function pushLikeHistory(state, chapter) {
    if (!Array.isArray(state.likeHistory)) state.likeHistory = [];
    state.likeHistory.unshift({
      dir: String(chapter?.dir || ''),
      title: String(chapter?.title || chapter?.dir || ''),
      chapterId: Number(chapter?.id || 0),
      index: Number(chapter?.index || 0),
      at: Date.now()
    });
    if (state.likeHistory.length > 200) state.likeHistory.length = 200;
  }

  async function submitChapterLike(chapterId, state) {
    return apiPost('/api/activity/votes/', { chapter: chapterId, vote: 1 }, state);
  }

  // Mirror of getReadableChapters but for likes: keep OPEN (not locked) chapters that the
  // viewer has NOT yet liked (`rated` is the like-equivalent of `viewed`); ignore `viewed`.
  async function getLikeableChapters(candidate, limit, settings, state) {
    const details = await getTitleDetails(candidate.dir, state);
    if (getTitleLicenseBlockReason(details)) return [];
    const branch = Array.isArray(details?.branches) ? details.branches[0] : null;
    if (!branch?.id) return [];
    const out = [];
    const seen = new Set();
    const append = payload => {
      const chapters = Array.isArray(payload?.results) ? payload.results : [];
      for (const chapter of chapters) {
        const id = Number(chapter?.id || 0);
        if (!id || seen.has(id)) continue;
        if (!chapter?.is_published) continue;
        if (settings.skipLocked && isLockedChapter(chapter)) continue;   // honor "Пропускать платные главы"
        if (chapter?.rated) continue;             // skip already-liked
        seen.add(id);
        out.push({ id, index: Number(chapter?.index || 0), dir: candidate.dir, title: details?.rus_name || details?.main_name || candidate.name || candidate.dir });
        if (out.length >= limit) break;
      }
    };
    // Likes have no continue_reading pointer. Start from the newest chapters,
    // where an unliked chapter is most likely, and expand in two-page windows
    // only when the requested pool was not filled. Pages share the same cache
    // as reading/card farming, so switching tools does not refetch them.
    for (let page = 1; page <= 6 && out.length < limit; page += 2) {
      const pages = [page, page + 1].filter(value => value <= 6);
      const payloads = await Promise.all(pages.map(value =>
        fetchCachedChapterPage(branch.id, '-index', value, state).catch(() => null)
      ));
      for (const payload of payloads) append(payload);
      if (payloads.some(payload => payload && !payload.next)) break;
    }
    return out;
  }

  async function collectLikeableChapters(limit, settings, state) {
    const out = [];
    const seen = new Set();
    const push = chapters => {
      for (const ch of chapters || []) {
        if (!ch?.id || seen.has(ch.id)) continue;
        seen.add(ch.id);
        out.push(ch);
        if (out.length >= limit) return true;
      }
      return out.length >= limit;
    };
    const titles = LIGHTNING_TITLES.map(dir => ({ dir, name: dir }));
    const CONCURRENCY = 3;
    for (let i = 0; i < titles.length && out.length < limit; i += CONCURRENCY) {
      if ((await getState()).stopRequested) return out;
      const batch = titles.slice(i, i + CONCURRENCY);
      const results = await Promise.all(batch.map(candidate =>
        getLikeableChapters(candidate, Math.min(60, Math.max(20, limit - out.length)), settings, state).catch(() => [])
      ));
      for (const chapters of results) if (push(chapters)) return out;
    }
    return out;
  }

  async function runLikeChapters(state) {
    const settings = normalizeSettings(state.settings);
    const target = Math.max(0, Math.min(Number(settings.dailyLikesTarget || 0), 500));
    if (target <= 0) return 0;
    let done = Number(ensureLikesDay(state).likesDone || 0);
    if (done >= target) {
      await updateState(next => { pushLog(next, 'success', `Дневная цель лайков уже закрыта: ${done}/${target}.`); return next; });
      return done;
    }
    const need = target - done;
    await updateState(next => {
      if (next.running) { next.running.total = target; next.running.done = done; next.running.current = 'Подбираю открытые главы для лайков...'; }
      pushLog(next, 'info', `Лайки: ставлю до дневной цели ${target} (осталось ${need}).`);
      return next;
    });
    const pool = await collectLikeableChapters(need + 25, settings, state);
    if (!pool.length) throw new Error('Не удалось подобрать открытые главы без лайка.');
    let liked = 0;
    for (const chapter of pool) {
      if ((await getState()).stopRequested) break;
      if (liked >= need) break;
      try {
        await submitChapterLike(chapter.id, state);
        liked += 1;
      } catch (_error) { continue; }
      await updateState(next => {
        const lk = ensureLikesDay(next);
        lk.likesDone = Number(lk.likesDone || 0) + 1;
        pushLikeHistory(next, chapter);
        if (next.running) {
          next.running.total = target;
          next.running.done = lk.likesDone;
          next.running.current = `Лайк: глава ${lk.likesDone}/${target} (${chapter.title})`;
        }
        return next;
      });
      if (done + liked >= target) break;
      await sleep(400);
    }
    return Number(ensureLikesDay(await getState()).likesDone || 0);
  }

  async function likeStatus() {
    const state = await getState();
    const settings = normalizeSettings(state.settings);
    const lk = ensureLikesDay(state);
    await saveState(state).catch(() => {});
    return {
      likesDone: Number(lk.likesDone || 0),
      likesTarget: settings.dailyLikesTarget,
      running: state.running,
      history: (Array.isArray(state.likeHistory) ? state.likeHistory : []).slice(0, 80)
    };
  }

  async function runLikes() {
    if ((await getState()).running) throw new Error('Уже выполняется другая операция.');
    await updateState(next => {
      next.stopRequested = false;
      next.running = { type: 'likes', status: 'running', startedAt: Date.now(), done: 0, total: 0, current: '' };
      ensureLikesDay(next);
      pushLog(next, 'info', 'Запускаю фарм лайков (открытые главы).');
      return next;
    });
    try {
      const total = await runLikeChapters(await getState());
      await updateState(next => {
        pushLog(next, next.stopRequested ? 'warn' : 'success', `Лайки: поставлено за день ${total}.`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    } catch (error) {
      await updateState(next => {
        pushLog(next, 'warn', `Лайки остановлены: ${error?.message || error}`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    }
    return getState();
  }

  // ---- Premium+ : wear any shop theme/background locally (visual only) ----
  function extractThemeBackground(css) {
    const text = String(css || '');
    const match = text.match(/--background-no-blur:\s*url\(["']?([^"')]+)["']?\)/i)
      || text.match(/--background-with-blur:\s*url\(["']?([^"')]+)["']?\)/i)
      || text.match(/url\(["']?(\/media\/themes\/[^"')]+)["']?\)/i);
    return match ? absolutizeMedia(match[1]) : '';
  }

  function mediaUrl(path) {
    const value = String(path || '');
    if (!value) return '';
    if (/^https?:\/\//i.test(value)) return value;
    if (value.startsWith('/')) return REMANGA_PRIMARY + value;
    return `${REMANGA_PRIMARY}/media/${value}`;
  }

  function shopItemImage(item) {
    const img = item?.image_item?.image;
    return mediaUrl(img?.high || img?.mid || '');
  }

  function shopItemPreview(item) {
    if (item?.theme?.css_code) return extractThemeBackground(item.theme.css_code);
    return shopItemImage(item);
  }

  function cleanItemName(raw) {
    let s = String(raw || '').trim();
    s = s.replace(/\.(webm|gif|png|jpe?g|webp|mp4|svg)$/i, '');
    s = s.replace(/[-_\s]*(theme[-_\s]*)?shop\s*$/i, '');
    s = s.replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!s) return 'Без названия';
    return s.replace(/(^|\s)(\p{L})/gu, (m, sp, ch) => sp + ch.toUpperCase());
  }

  function extractThemeColor(css) {
    const text = String(css || '');
    const m = text.match(/--(?:button-color|glow-color-1|theme-border-color|menu-item-background-focus)\s*:\s*([^;\r\n]+)/i)
      || text.match(/(hsl\([^)]+\)|rgba?\([^)]+\)|#[0-9a-fA-F]{3,8})/);
    return m ? m[1].trim() : '';
  }

  const PREMIUM_TYPES = ['theme', 'wallpaper', 'avatar', 'frame', 'emoji'];

  async function listShopItems(typeArg, pagesArg) {
    const state = await getState();
    const type = PREMIUM_TYPES.includes(typeArg) ? typeArg : 'theme';
    const pages = clampInt(pagesArg, 1, 12, 6);
    const display=items=>({type,items:items.map(x=>({id:x.id,type:x.type,name:x.name,cost:x.cost,image:x.image,preview:x.preview,color:x.color}))});
    if(shopItemCache[type]&&Date.now()-Number(shopItemTimes[type]?.at||0)<300000&&shopItemTimes[type].pages>=pages)return display(shopItemCache[type]);
    const full = [];
    const seen = new Set();
    for (let page = 1; page <= pages; page += 1) {
      const payload = await apiGet(`/api/v2/shop/?count=20&page=${page}&type=${type}`, state).catch(() => null);
      const body = payload?.content || payload;
      const results = Array.isArray(body?.results) ? body.results : [];
      for (const item of results) {
        const id = Number((type === 'theme' ? item?.theme?.id : item?.id) || item?.id || 0);
        if (!id || seen.has(id)) continue;
        if (type === 'theme' && !item?.theme?.css_code) continue;
        seen.add(id);
        full.push({
          id,
          type,
          name: cleanItemName(item?.theme?.name || item?.image_item?.name || item?.dir || 'Айтем'),
          cost: Number(item.cost || 0),
          css: type === 'theme' ? String(item?.theme?.css_code || '') : '',
          image: type === 'theme' ? '' : shopItemImage(item),
          preview: shopItemPreview(item),
          color: type === 'theme' ? extractThemeColor(item?.theme?.css_code) : ''
        });
      }
      if (!body?.next || !results.length) break;
    }
    shopItemCache[type] = full;
    shopItemTimes[type]={at:Date.now(),pages};
    // lightweight list for the panel (full css stays in background memory)
    return display(full);
  }

  async function setPremiumItem(message) {
    const type = PREMIUM_TYPES.includes(message.type) ? message.type : 'theme';
    const id = Number(message.id || 0);
    const item = id ? (shopItemCache[type] || []).find(x => x.id === id) : null;
    return updateState(state => {
      const s = state.settings;
      if (type === 'theme') {
        s.premiumPlusThemeId = item ? item.id : 0;
        s.premiumPlusThemeName = item ? item.name : '';
        s.premiumPlusThemeCss = item ? item.css : '';
        s.premiumPlusPreview = item ? item.preview : '';
      } else if (type === 'wallpaper') {
        s.premiumPlusBgId = item ? item.id : 0;
        s.premiumPlusBgName = item ? item.name : '';
        s.premiumPlusBgImage = item ? (item.image || item.preview) : '';
      } else if (type === 'avatar') {
        s.premiumPlusAvatarId = item ? item.id : 0;
        s.premiumPlusAvatarName = item ? item.name : '';
        s.premiumPlusAvatarImage = item ? (item.image || item.preview) : '';
      } else if (type === 'frame') {
        s.premiumPlusFrameId = item ? item.id : 0;
        s.premiumPlusFrameName = item ? item.name : '';
        s.premiumPlusFrameImage = item ? (item.image || item.preview) : '';
      }
      if (item) s.premiumPlusEnabled = true;
      const labels = { theme: 'тема', wallpaper: 'обои', avatar: 'аватар', frame: 'рамка', emoji: 'эмодзи' };
      pushLog(state, item ? 'success' : 'info', item ? `Premium+: надет(а) ${labels[type]} «${item.name}».` : `Premium+: ${labels[type]} снят(а).`);
      return state;
    });
  }

  // Считает «выполненность» дневной нормы. chapters берём из счётчика helper
  // (total - baseline), comments — из lt.commentsDone. Часть с target=0 считается выполненной.
  function normaFlags(settings, lt, chaptersToday, today = null) {
    const loginRewardConfirmed = Boolean(today?.ok && today.day && today.day === lt.day
      && Number(today.giftByType?.['28'] || 0) > 0);
    const chaptersTarget = effectiveReadingTarget(settings, lt);
    const commentsTarget = Number(settings.commentsCount || 0);
    const commentsDone = Number(lt.commentsDone || 0);
    const commentsVerified = today?.ok ? Number(today.commentEvents || 0) : 0;
    // Предохранитель по числу глав — только причина остановить автоматизацию. Он НЕ является
    // выполнением нормы. Чтение готово лишь при локально пойманном/синхронизированном плато,
    // которое подтверждается хотя бы одним сегодняшним начислением type=27 в billing.
    const capReached = hasTodayReadingReward(today)
      && Boolean(lt.readingPlateau || lt.lightningCapReached);
    const safetyReached = Boolean(lt.readingSafetyReached) || (chaptersTarget > 0 && chaptersToday >= chaptersTarget);
    const chaptersOk = capReached || chaptersTarget <= 0;
    const commentsOk = commentsTarget > 0 ? commentsVerified >= commentsTarget : true;
    const lockedManual = Boolean(lt.lockedManual);
    return { loginRewardConfirmed, chaptersTarget, commentsTarget, commentsDone, commentsVerified, chaptersOk, commentsOk, readingCreditPending: Boolean(lt.readingCreditPending), lightningCapReached: capReached, readingSafetyReached: safetyReached, lockedManual, normaDone: chaptersOk && commentsOk };
  }

  async function getNormaStatus() {
    const baseState = await getState();
    const [chaptersToday, today] = await Promise.all([
      lightningChaptersToday(baseState).catch(() => 0),
      fetchLightningToday(baseState).catch(() => null)
    ]);
    const state = await getState();
    const lt = reconcileLightningLedger(state, today);
    await syncNormaCompletionProof(state, today);
    await saveState(state).catch(() => {});
    const settings = normalizeSettings(state.settings);
    return {
      chaptersToday,
      ...normaFlags(settings, lt, chaptersToday, today),
      serverVerifiedAt: Number(lt.serverVerifiedAt || 0),
      serverCheckOk: Boolean(lt.serverCheckOk),
      today
    };
  }

  async function setNormaLock(locked) {
    const state = await updateState(next => {
      const lt = ensureLightningDay(next);
      lt.lockedManual = Boolean(locked);
      if (!locked) delete lt.normaAutoBgDoneDay;
      pushLog(next, 'info', locked
        ? 'Дневная норма помечена выполненной — запуск заблокирован.'
        : 'Блокировка дневной нормы снята.');
      return next;
    });
    if (locked) await markNormaBackgroundDone();
    else {
      await ensureNormaAlarm();
      if (await isNormaAutoBgOn()) runNormaAutoNow();
    }
    return state;
  }

  async function extendNormaReading() {
    const status = await getNormaStatus();
    if (!status.readingSafetyReached || status.chaptersOk) {
      throw new Error('Защитный предел чтения сейчас не достигнут или награда уже подтверждена. Сначала нажми «Проверить».');
    }
    if (status.chaptersTarget >= READING_HARD_LIMIT) {
      throw new Error(`Достигнут абсолютный предел чтения ${READING_HARD_LIMIT} глав за день.`);
    }
    const nextTarget = Math.min(READING_HARD_LIMIT, status.chaptersTarget + READING_SAFETY_STEP);
    await updateState(next => {
      const lt = ensureLightningDay(next);
      lt.readingSafetyTarget = nextTarget;
      lt.readingSafetyReached = false;
      pushLog(next, 'warn', `Защитный предел чтения вручную повышен до ${nextTarget} глав; продолжаю только чтение после свежей проверки начислений.`);
      return next;
    });
    const started = await beginLightningRun('chapters');
    const runId = String(started.running?.runId || '');
    runLightning({ mode: 'chapters', claimed: true, runId })
      .catch(error => logError('Продолжение чтения нормы остановлено', error));
    return started;
  }

  let lightningStatusInFlight = null;
  let lightningStatusCached = null;
  let lightningStatusRevision = 0;
  function lightningStatusKey(state, session) {
    const lt = state.lightning || {};
    return JSON.stringify([session, lightningStatusRevision, state.siteOrigin, lightningTodayKey(), state.settings,
      lt.userId, lt.lockedManual, lt.readingPlateau, lt.lightningCapReached, lt.readingSafetyTarget,
      lt.commentsDone, lt.chapterIdsToday, lt.readingCreditPending, lt.commentSettleFollowup, state.running]);
  }
  async function lightningStatus({ force = false } = {}) {
    const base = await getState();
    const session = await ReMangaApi.extensionToken(base.siteOrigin);
    const key = lightningStatusKey(base, session);
    if (!force && lightningStatusCached?.key === key && Date.now() - lightningStatusCached.at < 10000) {
      return structuredClone(lightningStatusCached.value);
    }
    if (lightningStatusInFlight?.key === key) return lightningStatusInFlight.promise.then(value => structuredClone(value));
    const entry = { key, promise: null };
    const revision = lightningStatusRevision;
    const promise = buildLightningStatus(base, { session, force }).then(async value => {
      if (await ReMangaApi.extensionToken(base.siteOrigin) !== session || lightningTodayKey() !== value.day) {
        throw new Error('Аккаунт или день нормы изменился — повтори проверку.');
      }
      if (value.today?.ok && lightningStatusInFlight === entry && revision === lightningStatusRevision) {
        lightningStatusCached = { key: lightningStatusKey(base, session), at: Date.now(), value: structuredClone(value) };
      }
      return value;
    }).finally(() => { if (lightningStatusInFlight === entry) lightningStatusInFlight = null; });
    entry.promise = promise;
    lightningStatusInFlight = entry;
    return promise.then(value => structuredClone(value));
  }

  async function buildLightningStatus(baseState = null, context = {}) {
    const timing = { startedAt: Date.now() };
    baseState = baseState || await getState();
    const settings = normalizeSettings(baseState.settings);
    const timed = (name, promise) => promise.finally(() => { timing[name] = Date.now() - timing.startedAt; });
    const profile = timed('profileMs', getCurrentUserProfile(baseState));
    const [chaptersToday, balance, today, multiplier] = await Promise.all([
      timed('chaptersMs', profile.then(user => lightningChaptersToday(baseState, { profile: user, persist: false })).catch(() => 0)),
      timed('balanceMs', fetchLightningBalance(baseState)), timed('ledgerMs', fetchLightningToday(baseState)),
      timed('multiplierMs', profile.then(user => getLightningMultiplier(baseState, user, context.session, context.force)).catch(() => ({ guild: 1, sub: 1, total: 1, guildName: '', guildLevel: 0, isPremium: false, ok: false })))
    ]);
    if (context.session !== undefined && await ReMangaApi.extensionToken(baseState.siteOrigin) !== context.session) {
      throw new Error('Аккаунт изменился во время проверки нормы.');
    }
    timing.sourcesMs = Date.now() - timing.startedAt;
    const state = baseState;
    const lt = ensureLightningDay(state);
    accrueLightningEarned(lt, balance);
    // Reconcile the persisted cap with the source of truth before the UI uses it.
    reconcileLightningLedger(state, today);
    await syncNormaCompletionProof(state, today);
    timing.proofMs = Date.now() - timing.startedAt - timing.sourcesMs;
    const flags = normaFlags(settings, lt, chaptersToday, today);
    const waitingRun = state.running;
    if (today?.ok && flags.commentsOk && waitingRun?.type === 'lightning'
      && waitingRun.status === 'waiting' && waitingRun.phase === 'comments') {
      await chrome.alarms.clear(LIGHTNING_COMMENT_ALARM);
      await updateState(next => {
        if (next.running?.runId === waitingRun.runId && next.running.status === 'waiting') {
          next.running = null;
          next.stopRequested = false;
          const readingNote = flags.chaptersOk ? '' : ' Чтение пока не подтверждено сервером.';
          pushLog(next, 'success', `Комментарии дневной нормы подтверждены сервером: ${flags.commentsVerified}/${flags.commentsTarget}.${readingNote}`);
        }
        return next;
      });
      state.running = (await getState()).running;
    }
    await saveState(state).catch(() => {});
    timing.persistMs = Date.now() - timing.startedAt - timing.sourcesMs - timing.proofMs;
    globalThis.SailorNormaStatusTiming = timing;
    const baseEstimate = lightningEstimate(lt.commentsDone || 0, chaptersToday);
    const rewardForecast = ReMangaNormaRewards.forecast({ today, day: lightningTodayKey(), multiplier,
      commentsTarget: settings.commentsCount, readingEnabled: Number(settings.dailyChaptersTarget) > 0,
      readingDone: Boolean(lt.readingPlateau || lt.lightningCapReached), balance });
    const estimateReal = rewardForecast.total;
    return {
      balance,
      earnedToday: Math.round(Number(lt.earnedToday || 0)),
      commentsDone: Number(lt.commentsDone || 0),
      commentsVerified: flags.commentsVerified,
      commentsTarget: settings.commentsCount,
      chaptersToday,
      chaptersTarget: flags.chaptersTarget,
      chaptersOk: flags.chaptersOk,
      commentsOk: flags.commentsOk,
      lightningCapReached: flags.lightningCapReached,
      readingSafetyReached: flags.readingSafetyReached,
      lockedManual: flags.lockedManual,
      normaDone: flags.normaDone,
      loginRewardConfirmed: flags.loginRewardConfirmed,
      estimate: baseEstimate,
      multiplier,
      estimateReal,
      rewardForecast,
      // реальные суммы за сегодня (история начислений)
      today,
      readingPlateau: Boolean(lt.readingPlateau),
      serverVerifiedAt: Number(lt.serverVerifiedAt || 0),
      serverCheckOk: Boolean(lt.serverCheckOk),
      completionProofSource: String(lt.completionProofSource || ''),
      day: lightningTodayKey(),   // MSK-день, за который посчитан статус — контент игнорит протухший ls
      running: state.running
    };
  }

  async function beginLightningRun(mode = 'all') {
    await runnerReady;
    await chrome.alarms.clear(LIGHTNING_COMMENT_ALARM);
    const runId = `lightning-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return updateState(next => {
      if (next.running) throw new Error('Уже выполняется другая операция.');
      // Новый прогон — старая фоновая сверка прошлого прогона больше не нужна:
      // его settlement-логика сама закроет недостающие начисления.
      if (next.lightning?.commentSettleFollowup) delete next.lightning.commentSettleFollowup;
      next.stopRequested = false;
      next.resumeRun = null;
      next.running = {
        type: 'lightning',
        resumable: true,
        // A click should be acknowledged immediately; resolve/refresh the
        // account from the norm status path instead of holding the message open
        // on an extra profile request.
        accountId: Number(next.lightning?.userId || 0),
        day: lightningTodayKey(),
        mode,
        status: 'starting',
        runId,
        startedAt: Date.now(),
        done: 0,
        total: 0,
        current: mode === 'comments'
          ? 'Запускаю комментарии…'
          : mode === 'chapters'
            ? 'Подбираю главы для чтения…'
            : 'Проверяю состояние дневной нормы…'
      };
      ensureLightningDay(next);
      pushLog(next, 'info', mode === 'comments' ? 'Молнии: только комментарии.' : mode === 'chapters' ? 'Молнии: только чтение.' : 'Запускаю молнии (комментарии + дневное чтение).');
      return next;
    });
  }

  async function advanceNormCommentDuringReading(runId) {
    const state = await getState(), run = { ...state.running }, lt = ensureLightningDay(state);
    if (state.stopRequested || run?.runId !== runId || run.day !== lightningTodayKey()
      || Number(lt.commentNextAt || 0) > Date.now()
      || Number(lt.commentsDone || 0) >= Math.min(10, Number(state.settings.commentsCount || 0))) return;
    try {
      await runLightningComments(state, { duringReading: true });
    } catch (error) {
      await updateState(next => {
        if (next.running?.runId !== runId || next.running.day !== run.day) return next;
        ensureLightningDay(next).commentNextAt = Date.now() + 60000;
        pushLog(next, 'warn', `Комментарий между главами отложен: ${error?.message || error}`);
        return next;
      });
    } finally {
      await updateState(next => {
        if (next.running?.runId === runId && !next.stopRequested) {
          Object.assign(next.running, { phase: 'reading', status: 'running', done: run.done,
            total: run.total, current: run.current, nextActionAt: null });
        }
        return next;
      });
    }
  }

  async function runLightning(options = {}) {
    const mode = options.mode || 'all';
    let runId = String(options.runId || '');
    if (!options.claimed) {
      const started = await beginLightningRun(mode);
      runId = String(started.running?.runId || '');
    }
    activeLightningRunId = runId;
    try {
      const beforeProtocol = await getState();
      if (Number(ensureLightningDay(beforeProtocol).readingProtocolVersion || 0) < 3) {
        const ledger = await fetchLightningToday(beforeProtocol).catch(() => null);
        await updateState(next => { upgradeLightningReadingProtocol(next, ledger); return next; });
      }
      // Persisted starting state is already visible while these slower checks run.
      const norma = await getNormaStatus();
      let accountId = Number((await getState()).lightning?.userId || 0);
      if (!accountId) {
        const currentUser = await getCurrentUserProfile(await getState()).catch(() => null);
        const profile = currentUser?.content || currentUser?.user || currentUser?.data || currentUser;
        accountId = Number(profile?.id || 0);
      }
      if (!accountId) throw new Error('Не удалось подтвердить аккаунт ReManga для запуска нормы. Проверь авторизацию и повтори запуск.');
      // Manual clicks and watchdog resumes pass the same server gate. Midnight
      // alone, gifts from Battlepass and yesterday's login do not unlock a run.
      if (!norma.loginRewardConfirmed || norma.today?.day !== lightningTodayKey()) {
        throw new Error('Ожидаю награду за вход за текущий день МСК. Норма станет доступна после её начисления в истории молний.');
      }
      await updateState(next => {
        if (next.running?.runId === runId) next.running.accountId = accountId;
        return next;
      });
      if ((await getState()).stopRequested) throw new Error('Остановлено пользователем.');
      if (options.automatic && (norma.lockedManual || norma.normaDone)) {
        throw new Error('Автоматический запуск нормы уже выполнен или заблокирован на сегодня.');
      }
      if (mode === 'comments' && norma.commentsOk) throw new Error('Комментарии за день уже выполнены.');
      if (mode === 'chapters' && norma.chaptersOk) throw new Error('Дневное чтение уже выполнено.');
      if (mode === 'chapters' && norma.readingSafetyReached) {
        throw new Error('Достигнут защитный предел чтения, но сервер не подтвердил награду. Нажми «Проверить»; норма не отмечена выполненной.');
      }
      if (mode === 'all' && norma.normaDone) throw new Error('Дневная норма уже выполнена на сегодня.');
      await updateState(next => {
        if (next.running?.runId === runId) {
          next.running.status = 'running';
          next.running.current = (mode === 'comments' || (mode === 'all' && norma.chaptersOk))
            ? 'Готовлю комментарии…'
            : mode === 'chapters'
              ? 'Подбираю главы для чтения…'
              : 'Подбираю главы для дневной нормы…';
        }
        return next;
      });
      // Fill comment cooldowns with reading work. All actions stay sequential;
      // only the remaining comment cooldown is deferred to the normal alarm.
      const interleaveComments = mode === 'all' && !norma.commentsOk
        && Number(norma.commentsDone || 0) < Number(norma.commentsTarget || 0);
      if (mode !== 'comments' && !norma.chaptersOk && !norma.readingSafetyReached) {
        await runLightningChapters(await getState(), mode === 'chapters' && !options.automatic,
          interleaveComments ? () => advanceNormCommentDuringReading(runId) : null);
      }
      if (mode !== 'chapters' && !norma.commentsOk && !(await getState()).stopRequested
        && normalizeSettings((await getState()).settings).commentsCount > 0
        && Number(norma.commentsDone || 0) < Number(norma.commentsTarget || 0)) {
        const commentProgress = await runLightningComments(await getState());
        if (commentProgress?.deferred) return;
        const settledState = await getState();
        const cleanupSettings = normalizeSettings(settledState.settings);
        const confirmedTarget = Math.max(0, Math.min(Number(cleanupSettings.commentsCount || 0), 10));
        const locallyAccepted = Number(settledState.lightning?.commentsDone || 0);
        // The final accepted POST can reach the comments feed before its billing
        // receipt. Keep this runner in a verification-only state: it never posts
        // an extra comment, and the normal alarm rechecks until the server sees
        // the same target. Releasing the runner here used to show 10 published
        // comments as an incomplete norm when billing was one receipt behind.
        const expectedSettlement = locallyAccepted >= confirmedTarget ? confirmedTarget : 0;
        const settledLedger = expectedSettlement > 0
          ? await waitForCommentSettlement(settledState, expectedSettlement)
          : await fetchLightningToday(settledState).catch(() => null);
        if (expectedSettlement > 0
          && (!settledLedger?.ok || Number(settledLedger.commentEvents || 0) < expectedSettlement)) {
          // Общий cap ожидания + реакция на смену дня: без этого прогон зависал
          // навсегда в «Проверяю начисления», когда сервер не признаёт начисления
          // (HTTP 502/платёжный лаг), и блокировал кнопку запуска на весь день.
          const dayChanged = lightningTodayKey() !== String((await getState()).running?.day || '');
          const settlementStartedAt = Number(settledState.running?.settlementStartedAt || 0) || Date.now();
          const waitedMs = Date.now() - settlementStartedAt;
          if (dayChanged || waitedMs >= SETTLEMENT_MAX_WAIT_MS) {
            await chrome.alarms.clear(LIGHTNING_COMMENT_ALARM);
            await updateState(next => {
              if (next.running?.runId === runId) {
                pushLog(next, 'warn', dayChanged
                  ? `Наступил новый день — ожидание подтверждения прошлого дня остановлено (${confirmedTarget} комментариев опубликовано, сервер показал ${Number(settledLedger?.commentEvents || 0)}). Прогон завершён, новый день готов к запуску.`
                  : `Сервер не подтвердил начисления комментариев за ${Math.round(waitedMs / 60000)} мин (billing показывает ${Number(settledLedger?.commentEvents || 0)}/${confirmedTarget}). Прогон завершён; опубликованные комментарии сохранены, сверка продолжится при следующем запуске нормы.`);
                next.running = null;
                next.stopRequested = false;
                next.resumeRun = null;
              }
              return next;
            });
            return getState();
          }
          const retryAt = Date.now() + 60000; // кулдаун комментариев фиксированный — 1 минута
          await updateState(next => {
            if (next.running?.runId === runId) {
              next.running.status = 'waiting';
              next.running.phase = 'comments-settlement';
              next.running.settlementStartedAt = settlementStartedAt;
              next.running.done = Math.min(confirmedTarget, Number(ensureLightningDay(next).commentsDone || 0));
              next.running.total = confirmedTarget;
              next.running.nextActionAt = retryAt;
              next.running.current = `Жду серверное начисление комментариев ${Number(settledLedger?.commentEvents || 0)}/${confirmedTarget}`;
            }
            pushLog(next, 'warn', `Последний комментарий принят, но billing подтвердил ${Number(settledLedger?.commentEvents || 0)}/${confirmedTarget}; повторная сверка запланирована.`);
            return next;
          });
          await chrome.alarms.create(LIGHTNING_COMMENT_ALARM, { when: retryAt });
          return;
        }
        if (cleanupSettings.deleteComments && settledLedger?.ok
          && Number(settledLedger.commentEvents || 0) >= confirmedTarget) {
          await reconcileNormCommentCleanup(await getState(), commentTextPool(cleanupSettings)).catch(() => {});
        }
      }
      const finalState = await getState();
      const finalToday = await lightningChaptersToday(finalState).catch(() => 0);
      const finalLedger = await fetchLightningToday(finalState).catch(() => null);
      let finalNormaCompleted = false;
      let finalRunStopped = false;
      await updateState(next => {
        const lt = ensureLightningDay(next);
        const finalFlags = normaFlags(normalizeSettings(next.settings), lt, finalToday, finalLedger);
        const actual = lightningVerifiedEarnings(finalLedger);
        const actualText = actual === null ? 'сумма начислений не подтверждена' : `${actual} ⚡`;
        const runStopped = Boolean(next.stopRequested);
        finalRunStopped = runStopped;
        const completed = finalFlags.normaDone;
        finalNormaCompleted = completed;
        const message = runStopped
          ? `Норма остановлена пользователем: ${actualText} (комментарии ${lt.commentsDone}, главы за день ${finalToday}).`
          : completed
          ? `Дневная норма подтверждена сервером: ${actualText} (комментарии ${lt.commentsDone}, главы за день ${finalToday}).`
          : finalFlags.readingSafetyReached
            ? `Дневная норма не подтверждена: достигнут предел ${finalFlags.chaptersTarget} глав, начисления за чтение не доказали плато (комментарии ${lt.commentsDone}).`
            : `Запуск нормы завершён без подтверждения выполнения: ${actualText} (комментарии ${lt.commentsDone}, главы за день ${finalToday}).`;
        pushLog(next, runStopped || !completed ? 'warn' : 'success', message);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
      if (finalNormaCompleted) await markNormaBackgroundDone();
      else if (!finalRunStopped) {
        // Комментарии опубликованы локально, но сервер подтвердил меньше —
        // не оставляем день «недобитым»: фоновая сверка догонит billing.
        const afterState = await getState();
        const fTarget = Number(normalizeSettings(afterState.settings).commentsCount || 0);
        const fLocal = Number(ensureLightningDay(afterState).commentsDone || 0);
        const fServer = finalLedger?.ok ? Number(finalLedger.commentEvents || 0) : 0;
        if (!afterState.stopRequested && fTarget > 0 && fLocal >= fTarget && fServer < fTarget) {
          await scheduleCommentSettleFollowup(fLocal, fServer);
        }
      }
    } catch (error) {
      await updateState(next => {
        pushLog(next, 'warn', `Молнии остановлены: ${error?.message || error}`);
        next.running = null;
        next.stopRequested = false;
        return next;
      });
    } finally {
      if (activeLightningRunId === runId) activeLightningRunId = '';
    }
    return getState();
  }

  function hasRecentReaderDrop(state, chapter) {
    const drop = state.stats?.lastCardDrop;
    if (drop?.source !== 'dom-toast') return false;
    if (Date.now() - Number(drop.time || 0) > 120000) return false;
    const dropTitle = String(drop.chapter?.title || '').trim();
    const chapterTitle = String(chapter?.title || '').trim();
    const dropUrl = String(drop.chapter?.url || '');
    return !dropTitle || !chapterTitle || dropTitle === chapterTitle || dropUrl.includes(String(chapter?.dir || ''));
  }

  function pushBackgroundWarning(message) {
    updateState(state => {
      pushLog(state, 'warn', message);
      return state;
    }).catch(() => {});
  }

  async function openChapterInActiveTab(url, waitMs) {
    const tab = await getReaderTab(url);
    if (!tab?.id) return;
    await chrome.tabs.update(tab.id, { url });
    await waitForTabComplete(tab.id, Math.max(6000, Number(waitMs || 0) + 3000)).catch(() => {});
    await sleep(waitMs);
  }

  async function openChapterAndFinishInActiveTab(url, settings) {
    const waitMs = Number(settings?.readerWaitMs || settings || 0) || 0;
    const mode = ['turbo', 'fast', 'balanced', 'natural'].includes(settings?.readerSimulationMode)
      ? settings.readerSimulationMode
      : 'turbo';
    const tab = await getReaderTab(url, settings?.backgroundReader !== false);
    if (!tab?.id) return null;
    await chrome.tabs.update(tab.id, { url });
    const loadTimeout = mode === 'turbo'
      ? 2500
      : mode === 'fast'
        ? 4000
        : Math.max(6000, Number(waitMs || 0) + 3000);
    await waitForTabComplete(tab.id, loadTimeout).catch(() => {});
    await sleep(waitMs);
    const response = await sendReaderFinishMessage(tab.id, mode);
    if (response && !response.ok && !response.transient) {
      pushBackgroundWarning(`Reader simulation failed: ${response.error || 'unknown error'}`);
    }
    return response;
  }

  async function sendReaderFinishMessage(tabId, mode) {
    const message = {
      action: 'rh_finish_reader_chapter',
      options: { mode }
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        return await chrome.tabs.sendMessage(tabId, message);
      } catch (error) {
        if (isTransientReaderMessageError(error)) {
          if (attempt === 0) {
            await sleep(450);
            continue;
          }
          return {
            ok: false,
            transient: true,
            error: error?.message || String(error)
          };
        }
        pushBackgroundWarning(`Не удалось довести страницу главы до конца: ${error?.message || error}`);
        return null;
      }
    }
    return null;
  }

  function isTransientReaderMessageError(error) {
    const message = String(error?.message || error || '').toLowerCase();
    return message.includes('message channel closed')
      || message.includes('asynchronous response')
      || message.includes('receiving end does not exist')
      || message.includes('extension context invalidated')
      || message.includes('no frame with id');
  }

  async function getReaderTab(url, preferBackground = false) {
    const state = await getState();
    const storedTabId = Number(state.readerTabId || 0);
    if (storedTabId) {
      const stored = await chrome.tabs.get(storedTabId).catch(() => null);
      if (stored?.id && isRemangaPageUrl(stored.url)) return stored;
    }
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const remangaTabs = tabs.filter(tab => isRemangaPageUrl(tab.url));
    const activeRemanga = remangaTabs.find(tab => tab.active);
    const reusable = activeRemanga || remangaTabs[0] || null;
    if (reusable?.id) {
      await updateState(next => {
        next.readerTabId = reusable.id;
        return next;
      });
      return reusable;
    }
    pushBackgroundWarning('Нет открытой вкладки ReManga для чтения. Новая вкладка не создается.');
    return null;
  }

  function isRemangaPageUrl(url) {
    try {
      const parsed = new URL(url || '');
      return parsed.protocol === 'https:' && (
        parsed.hostname === 'remanga.org' ||
        parsed.hostname.endsWith('.remanga.org') ||
        parsed.hostname === 'xn--80aaig9ahr.xn--c1avg' ||
        parsed.hostname.endsWith('.xn--80aaig9ahr.xn--c1avg')
      );
    } catch (_) {
      return false;
    }
  }

  function waitForTabComplete(tabId, timeoutMs = 10000) {
    return new Promise(resolve => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(listener);
        resolve();
      };
      const listener = (updatedTabId, changeInfo) => {
        if (updatedTabId === tabId && changeInfo.status === 'complete') finish();
      };
      const timer = setTimeout(finish, timeoutMs);
      chrome.tabs.onUpdated.addListener(listener);
    });
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  async function collectPageTitles() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab?.id) throw new Error('Активная вкладка не найдена.');
    const response = await chrome.tabs.sendMessage(tab.id, { action: 'rh_collect_titles_from_page' });
    if (!response?.ok) throw new Error(response?.error || 'Не удалось собрать ссылки со страницы.');
    const dirs = Array.isArray(response.dirs) ? response.dirs : [];
    return updateState(state => {
      const current = parseTitleDirs(state.settings.pageTitleDirs);
      const merged = [...new Set([...current, ...dirs])];
      state.settings.pageTitleDirs = merged.join('\n');
      pushLog(state, 'success', `Собрано тайтлов со страницы: ${dirs.length}. В закладке: ${merged.length}.`);
      return state;
    });
  }

  async function getCurrentUserProfile(state) {
    return apiGet('/api/v2/users/current/', state);
  }

  // Статус подписки (премиум) — по полю is_premium профиля.
  async function getSubscriptionStatus() {
    try {
      const user = await getCurrentUserProfile(await getState());
      const u = (user && (user.content || user)) || {};
      return { isPremium: Boolean(u.is_premium), checkedAt: Date.now() };
    } catch (error) {
      return { isPremium: null, error: String(error?.message || error), checkedAt: Date.now() };
    }
  }

  async function snapshotCardInventory(state, pageLimit = 5) {
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт для проверки карт.');

    const entries = [];
    for (let page = 1; page <= pageLimit; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/items/cards/${encodeURIComponent(userId)}/?count=50&ordering=-id&page=${page}`, state);
      const results = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [];
      for (const item of results) {
        const normalized = normalizeInventoryCard(item);
        if (normalized.key) entries.push(normalized);
      }
      if (!payload?.next || !results.length) break;
    }

    const byKey = {};
    for (const entry of entries) {
      const previous = byKey[entry.key];
      byKey[entry.key] = previous
        ? { ...entry, count: Number(previous.count || 0) + Number(entry.count || 0) }
        : { ...entry };
    }

    return {
      checkedAt: Date.now(),
      userId,
      entries,
      byKey,
      totalStacks: entries.reduce((sum, entry) => sum + Math.max(1, Number(entry.count || 1)), 0)
    };
  }

  function normalizeInventoryCard(item) {
    const card = item?.card || {};
    const title = card?.title || item?.title || {};
    const character = card?.character || item?.character || {};
    const cardId = Number(card?.id || item?.card_id || 0);
    const inventoryItemId = Number(item?.id || 0);
    const count = Math.max(1, Number(item?.stack_count || item?.count || item?.amount || 1) || 1);
    const key = cardId > 0 ? `card:${cardId}` : inventoryItemId > 0 ? `item:${inventoryItemId}` : '';
    return {
      key,
      cardId,
      inventoryItemId,
      count,
      name: String(character?.name || card?.name || item?.name || `Карта #${cardId || inventoryItemId || '?'}`),
      title: String(title?.rus_name || title?.main_name || title?.name || title?.dir || ''),
      titleId: Number(title?.id || 0),
      titleDir: String(title?.dir || ''),
      rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      isUpgradable: Boolean(card?.is_upgradable),
      // Пробуждённые карты (для отряда Мурим) сервер мержить запрещает («Пробуждённые карты нельзя улучшать»).
      isAwakened: Boolean(item?.is_awakened ?? card?.is_awakened),
      image: absolutizeMedia(card?.cover?.high || card?.cover?.mid || card?.image || item?.image || '')
    };
  }

  const UPGRADE_RANK_ORDER = { S: 0, A: 1, B: 2, C: 3, D: 4, E: 5, F: 6 };
  // Качаются только обычные ранги B–F. Исключаем S и A (по требованию) и
  // спец-ранги вроде EV (событийные карты), которые мержатся иначе/не мержатся.
  const UPGRADE_RANKS = new Set(['B', 'C', 'D', 'E', 'F']);
  // Три способа прокачки (подтверждено живьём: валидны только type 1/2/3, кол-во карт строгое):
  //   type 1 «Обычный»     — 2 карты одного тайтла+ранга → карта ТОГО ЖЕ тайтла на ранг выше.
  //   type 2 «Эксклюзивный» — 3 карты одного ранга → карта на ранг выше ОДНОГО ИЗ апгрейдимых тайтлов.
  //   type 3 «Рандомный»    — 3 карты одного ранга → карта на ранг выше ЛЮБОГО тайтла.
  const MERGE_GROUP_SIZE = 2;              // legacy (Обычный) — для совместимости старого кода
  const MERGE_TYPE_REGULAR = 1;
  const MERGE_CARD_COUNT = { 1: 2, 2: 3, 3: 3 };

  function rankWeight(rank) {
    const r = String(rank || '').toUpperCase();
    return r in UPGRADE_RANK_ORDER ? UPGRADE_RANK_ORDER[r] : 99;
  }

  // Полный скан инвентаря карт (все страницы).
  async function scanFullCardInventory(state) {
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт для проверки карт.');
    const entries = [];
    for (let page = 1; page <= 80; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/items/cards/${encodeURIComponent(userId)}/?count=50&ordering=-id&page=${page}`, state);
      const results = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload) ? payload : [];
      for (const item of results) {
        const normalized = normalizeInventoryCard(item);
        if (normalized.inventoryItemId) entries.push(normalized);
      }
      if (!payload?.next || !results.length) break;
    }
    return { userId, entries };
  }

  // Группировка по «тайтл + ранг», исключая S и A (они не качаются).
  function groupCardsForUpgrade(entries) {
    const groups = new Map();
    for (const e of entries) {
      const rank = e.rank;
      if (!UPGRADE_RANKS.has(rank)) continue;
      if (e.isAwakened) continue;   // пробуждённые карты сервер не даёт мержить — исключаем из групп
      if (!e.titleId) continue;
      const key = `${e.titleId}|${rank}`;
      if (!groups.has(key)) {
        groups.set(key, { titleId: e.titleId, title: e.title || e.titleDir || `#${e.titleId}`, titleDir: e.titleDir, rank, image: e.image, itemIds: [], names: [] });
      }
      const g = groups.get(key);
      g.itemIds.push(e.inventoryItemId);
      if (g.names.length < 6) g.names.push(e.name);
      if (!g.image && e.image) g.image = e.image;
    }
    const arr = [...groups.values()].map(g => ({ ...g, count: g.itemIds.length }));
    arr.sort((a, b) => b.count - a.count || rankWeight(a.rank) - rankWeight(b.rank) || String(a.title).localeCompare(String(b.title)));
    return arr;
  }

  async function scanFullInventoryNow() {
    const state = await getState();
    const { userId, entries } = await scanFullCardInventory(state);
    const currentUser = await getCurrentUserProfile(await getState());
    if (Number(currentUser?.id || 0) !== Number(userId)) throw new Error('Аккаунт сменился во время сканирования; результат не сохранён. Запусти сканирование ещё раз.');
    const groups = groupCardsForUpgrade(entries);
    return updateState(next => {
      next.cardInventory = {
        checkedAt: Date.now(),
        userId,
        totalCards: entries.length,
        groups
      };
      next.stats.inventoryCards = entries.length;
      next.stats.lastInventoryCheckAt = Date.now();
      const mergeable = groups.filter(g => g.count >= MERGE_GROUP_SIZE).length;
      pushLog(next, 'success', `Инвентарь: карт ${entries.length}, групп (тайтл+ранг, без S/A) ${groups.length}, готовых к прокачке ${mergeable}.`);
      return next;
    });
  }

  // Прокачка одним из 3 способов. type 1 → 2 карты, type 2/3 → 3 карты (строго — сервер иначе 400).
  // Explicit UI selections use a fresh filtered v3 read. Legacy bulk callers
  // retain their bounded inventory cache; consumed instances are removed from it.
  async function verifyMergeCards(ids, type, userId, state, selection = {}) {
    const found = new Map();
    let groups = null;
    const titleIds = [...new Set((Array.isArray(selection.titleIds) ? selection.titleIds : []).map(Number))];
    const rank = String(selection.rank || '').toUpperCase();
    const targeted = titleIds.length > 0 && titleIds.length <= ids.length
      && titleIds.every(id => Number.isSafeInteger(id) && id > 0) && UPGRADE_RANKS.has(rank);
    if (targeted) {
      // The current native inventory uses __in filters, not card_id/title_id.
      // Hints narrow the read only: the server's instances/protection flags
      // below remain authoritative, including when a filter is ignored.
      const filter = titleIds.map(id => `card__title_id__in=${id}`).join('&')
        + `&card__rank__in=rank_${rank.toLowerCase()}`;
      groups = [];
      const seenIds = new Set();
      for (let page = 1; page <= 120; page += 1) {
        const payload = await apiGet(`/api/v3/inventory/items/cards/${userId}/?count=50&ordering=rank&group_by=card_id&page=${page}&${filter}`, state);
        const rows = ReMangaFeatures.rows(payload);
        groups.push(...rows);
        for (const group of rows) for (const item of group.cards || []) if (ids.includes(Number(item.id))) seenIds.add(Number(item.id));
        if (seenIds.size === ids.length || !payload?.next || !rows.length) break;
      }
    } else try {
      const cache = globalThis.__mergeVerifyCache;
      if (cache?.userId === userId && Date.now() - cache.at < 45000) groups = cache.groups;
    } catch (_e) {}
    if (!groups) {
      groups = [];
      for (let page = 1; page <= 120; page += 1) {
        const payload = await apiGet(`/api/v3/inventory/items/cards/${userId}/?count=50&ordering=rank&group_by=card_id&page=${page}`, state);
        const rows = ReMangaFeatures.rows(payload);
        if (rows.length) groups.push(...rows);
        if (!payload?.next || !rows.length) break;
      }
      try { globalThis.__mergeVerifyCache = { userId, at: Date.now(), groups }; } catch (_e) {}
    }
    for (const group of groups) {
      if (!Array.isArray(group?.cards)) throw new Error('Формат инвентаря изменился; прокачка отменена.');
      for (const item of group.cards) {
        if (!ids.includes(Number(item?.id))) continue;
        const rank = String(group.card?.rank || '').replace(/^rank_/i, '').toUpperCase();
        if (group.is_favorite !== false || item.is_favorite || item.is_awakened || item.is_locked ||
          Number(item.enhancement || 0) > 0 || !UPGRADE_RANKS.has(rank)) {
          throw new Error('Выбранная карта защищена, улучшена или недоступна. Обнови инвентарь.');
        }
        if (type === 1 && group.card?.is_upgradable !== true) throw new Error('Карта не поддерживает обычную прокачку.');
        found.set(Number(item.id), { rank, titleId: Number(group.card?.title?.id || 0) });
      }
    }
    if (found.size !== ids.length) throw new Error('Не все выбранные экземпляры найдены в свежем инвентаре. Прокачка отменена.');
    if (targeted && [...found.values()].some(card => card.rank !== rank || !titleIds.includes(card.titleId))) {
      throw new Error('Состав выбранных карт изменился. Обнови инвентарь.');
    }
    if (new Set([...found.values()].map(card => card.rank)).size !== 1) throw new Error('Для прокачки нужны карты одного ранга.');
    if (type === 1 && (new Set([...found.values()].map(card => card.titleId)).size !== 1 || ![...found.values()][0].titleId)) {
      throw new Error('Для обычной прокачки нужны карты одного тайтла.');
    }
  }

  async function mergeCardsNow(itemIds, type, selection = {}) {
    const ids = (Array.isArray(itemIds) ? itemIds : []).map(Number).filter(Boolean);
    const mergeType = Number(type) || MERGE_TYPE_REGULAR;
    const need = MERGE_CARD_COUNT[mergeType];
    if (!need) throw new Error(`Неизвестный способ прокачки (type ${mergeType}).`);
    if (ids.length !== need) throw new Error(`Для этого способа нужно ровно ${need} ${need === 2 ? 'карты' : 'карты'}.`);
    if (new Set(ids).size !== ids.length || ids.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('Нужны разные действительные экземпляры карт.');
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');
    if (selection.accountId && Number(selection.accountId) !== userId) throw new Error('Аккаунт изменился. Обнови инвентарь.');
    await verifyMergeCards(ids, mergeType, userId, state, selection);
    const verifiedUser = await getCurrentUserProfile(state);
    if (Number(verifiedUser?.id) !== userId) throw new Error('Аккаунт изменился во время проверки карт.');
    // На основном домене мерж живёт на api.remanga.org; на зеркале (реманга.орг) куки api.remanga.org
    // не валидны (401), но сам origin зеркала отдаёт этот эндпоинт — поэтому выбираем базу по сайту.
    const mergeOrigin = normalizeOrigin(state.siteOrigin);
    let mergeHost = 'remanga.org';
    try { mergeHost = new URL(mergeOrigin).hostname.toLowerCase(); } catch (_e) {}
    const isMainSite = mergeHost === 'remanga.org' || mergeHost.endsWith('.remanga.org');
    const mergeBase = isMainSite ? 'https://api.remanga.org' : mergeOrigin;
    const url = `${mergeBase}/api/inventory/${encodeURIComponent(userId)}/cards/merge/`;
    const result = await apiPost(url, { cards: ids, type: mergeType }, state);
    const rawCover = result?.cover?.high || result?.cover?.mid || '';
    const newCard = {
      cardId: Number(result?.id || 0),
      name: String(result?.character?.name || result?.name || 'Карта'),
      title: String(result?.title?.main_name || result?.title?.rus_name || result?.title?.dir || ''),
      titleDir: String(result?.title?.dir || ''),
      titleId: Number(result?.title?.id || 0),
      rank: String(result?.rank || '').replace(/^rank_/i, '').toUpperCase(),
      image: absolutizeMedia(rawCover),
      animated: /\.webm(\?|$)/i.test(String(rawCover)),
      score: Number(result?.score || 0),
      description: String(result?.description || ''),
      author: String(result?.author?.username || ''),
      authorId: Number(result?.author?.id || 0),
      owners: Number(result?.count_owners || 0),
      wishes: Number(result?.count_wishes || 0),
      exchange: Number(result?.count_ready_to_exchange || 0),
      issued: Number(result?.count_issued || 0)
    };
    const receipt = { ...newCard, accountId: userId, consumedItemIds: ids, mergeType, time: Date.now() };
    // Never reuse consumed instances from the legacy bulk-verification cache.
    if (globalThis.__mergeVerifyCache?.userId === userId) {
      const used = new Set(ids);
      if (globalThis.__mergeVerifyCache.groups?.every(group => Array.isArray(group.cards))) {
        for (const group of globalThis.__mergeVerifyCache.groups) group.cards = group.cards.filter(item => !used.has(Number(item.id)));
      } else globalThis.__mergeVerifyCache = null;
    }
    return updateState(next => {
      const used = new Set(ids);
      if (Number(next.cardInventory?.userId) === userId && Array.isArray(next.cardInventory.groups)) {
        for (const g of next.cardInventory.groups) {
          g.itemIds = (g.itemIds || []).filter(id => !used.has(Number(id)));
          g.count = g.itemIds.length;
        }
        next.cardInventory.groups = next.cardInventory.groups.filter(g => g.count > 0);
      }
      next.stats.lastMergeCard = receipt;
      pushLog(next, 'success', `Прокачка: получена карта ${newCard.name}${newCard.rank ? ` (ранг ${newCard.rank})` : ''}.`);
      return next;
    });
  }

  function diffCardInventory(before, after) {
    if (!before?.byKey || !after?.byKey) return [];
    const changes = [];
    for (const entry of Object.values(after.byKey)) {
      const oldCount = Number(before.byKey[entry.key]?.count || 0);
      const newCount = Number(entry.count || 0);
      if (newCount > oldCount) {
        changes.push({
          ...entry,
          delta: newCount - oldCount
        });
      }
    }
    return changes;
  }

  async function enrichInventoryCardChanges(changes, state) {
    return Promise.all((changes || []).map(async entry => {
      if (!entry?.cardId) return entry;
      const detail = await apiGet(`/api/inventory/cards/${encodeURIComponent(entry.cardId)}/`, state).catch(() => null);
      if (!detail) return entry;
      const normalized = normalizeRewardCard(detail);
      return {
        ...entry,
        ...normalized,
        cardId: Number(entry.cardId),
        id: Number(entry.cardId),
        inventoryItemId: Number(entry.inventoryItemId || 0),
        delta: Number(entry.delta || 1),
        score: Number(detail.score || 0),
        owners: Number(detail.count_owners || 0),
        issued: Number(detail.count_issued || 0),
        wishes: Number(detail.count_wishes || 0),
        exchange: Number(detail.count_ready_to_exchange || 0),
        author: String(detail.author?.username || ''),
        authorId: Number(detail.author?.id || 0),
        description: String(detail.description || '')
      };
    }));
  }

  function applyInventorySnapshot(state, snapshot) {
    state.stats.inventoryCards = Number(snapshot?.totalStacks || 0);
    state.stats.inventoryUniqueCards = Number(Object.keys(snapshot?.byKey || {}).length);
    state.stats.lastInventoryCheckAt = Number(snapshot?.checkedAt || Date.now());
  }

  // Accumulate dropped cards into a session log so the panel can show every card
  // from a continuous farm. Server UUIDs distinguish identical physical drops.
  function appendCardDrops(state, cards, source) {
    if (!Array.isArray(state.stats.cardDropLog)) state.stats.cardDropLog = [];
    const now = Date.now();
    for (const raw of cards || []) {
      const card = {
        time: Number(raw?.time || now),
        id: Number(raw?.id || raw?.cardId || 0),
        cardId: Number(raw?.cardId || raw?.id || 0),
        name: String(raw?.name || raw?.label || 'Карта'),
        title: String(raw?.title || raw?.subtitle || ''),
        rank: String(raw?.rank || raw?.rankLabel || '').replace(/^rank_/i, '').toUpperCase(),
        image: String(raw?.image || ''),
        source: source || 'farm',
        score: Number(raw?.score || 0),
        owners: Number(raw?.owners ?? raw?.count_owners ?? 0),
        issued: Number(raw?.issued ?? raw?.count_issued ?? 0),
        wishes: Number(raw?.wishes ?? raw?.count_wishes ?? 0),
        exchange: Number(raw?.exchange ?? raw?.count_ready_to_exchange ?? 0),
        author: String(raw?.author || raw?.authorName || ''),
        authorId: Number(raw?.authorId || 0),
        description: String(raw?.description || ''),
        notificationUuid: String(raw?.notificationUuid || ''),
        accountId: String(raw?.accountId || state.notificationAccountId || ''),
        receivedAt: Number(raw?.receivedAt || now)
      };
      const key = `${card.name}|${card.title}|${card.rank}`;
      const dup = state.stats.cardDropLog.some(item => card.notificationUuid
        ? item.accountId === card.accountId && item.notificationUuid === card.notificationUuid
        : `${item.name}|${item.title}|${item.rank}` === key && Math.abs(card.time - Number(item.time || 0)) < 60000);
      if (dup) continue;
      state.stats.cardDropLog.push(card);
    }
    state.stats.cardDropLog = state.stats.cardDropLog.slice(-60);
  }

  function recordCardInventoryChanges(state, changes, chapter) {
    if (!changes?.length) return;
    const duplicateDrop = isRecentInventoryConfirmation(state, changes, chapter);
    if (!duplicateDrop) {
      state.stats.newCardsFound += changes.reduce((sum, item) => sum + Number(item.delta || 1), 0);
    }
    state.stats.lastCardDrop = {
      source: 'inventory',
      time: Date.now(),
      chapter: chapter ? {
        id: chapter.id,
        title: chapter.title,
        index: chapter.index,
        url: chapter.url
      } : null,
      cards: changes.slice(0, 6)
    };
    appendCardDrops(state, changes.slice(0, 6), 'inventory');
    for (const card of changes.slice(0, 8)) {
      state.signals.unshift({
        time: Date.now(),
        kind: 'inventory',
        title: `Новая карта: ${card.name}`,
        url: chapter?.url || '',
        status: null,
        text: `${card.title || 'без тайтла'}${card.rank ? ` · ранг ${card.rank}` : ''} · +${card.delta}`,
        important: true,
        meta: {
          cardId: card.cardId,
          inventoryItemId: card.inventoryItemId,
          chapterId: chapter?.id || null
        }
      });
      state.stats.cardSignals += 1;
    }
    state.signals = state.signals.slice(0, SIGNAL_LIMIT);
    pushLog(state, 'success', duplicateDrop
      ? `Инвентарь подтвердил карту: ${changes[0]?.name || changes.length}.`
      : `Инвентарь: найдено новых карт: ${changes.length}.`);
  }

  function isRecentInventoryConfirmation(state, changes, chapter) {
    const drop = state.stats?.lastCardDrop;
    if (!drop?.time || drop.source === 'inventory') return false;
    if (Date.now() - Number(drop.time || 0) > 10 * 60 * 1000) return false;
    const dropChapterId = Number(drop.chapter?.id || 0);
    const currentChapterId = Number(chapter?.id || 0);
    if (drop.source === 'reward-payload' && dropChapterId && currentChapterId && dropChapterId === currentChapterId) {
      return true;
    }
    const dropCards = Array.isArray(drop.cards) ? drop.cards : [];
    return changes.some(change => dropCards.some(card => {
      const sameName = card?.name && change?.name && String(card.name).trim() === String(change.name).trim();
      const sameRank = !card?.rank || !change?.rank || String(card.rank).trim() === String(change.rank).trim();
      return sameName && sameRank;
    }));
  }

  async function waitForInventoryChanges(before, state, chapter, attempts = 5) {
    let latest = null;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      const currentState = await getState();
      if (currentState.stopRequested) return { latest, changes: [], stopped: true };
      await sleep(attempt === 1 ? 600 : 900);
      const afterSleepState = await getState();
      if (afterSleepState.stopRequested) return { latest, changes: [], stopped: true };
      latest = await snapshotCardInventory(state).catch(error => {
        pushBackgroundWarning(`Проверка инвентаря не прошла: ${error?.message || error}`);
        return null;
      });
      if (!latest) continue;
      const changes = diffCardInventory(before, latest);
      if (changes.length) return { latest, changes };
    }
    return { latest, changes: [] };
  }

  // ---- Deck card-pool viewer (что может выпасть из колоды) ----
  const RANK_ORDER = ['rank_s', 'rank_a', 'rank_b', 'rank_c', 'rank_d', 'rank_e', 'rank_f'];
  function deckMediaCandidates(...sources) {
    const raw = [];
    const add = value => {
      if (!value) return;
      if (Array.isArray(value)) {
        value.forEach(add);
        return;
      }
      if (typeof value === 'string') {
        raw.push(value);
        return;
      }
      if (typeof value === 'object') {
        ['high', 'mid', 'low', 'original', 'url'].forEach(key => add(value[key]));
      }
    };
    sources.forEach(add);
    return [...new Set(raw.map(value => {
      const path = String(value || '').trim();
      if (!path) return '';
      if (/^https?:\/\//i.test(path)) return path;
      return path.startsWith('/') ? path : `/media/${path}`;
    }).filter(Boolean))];
  }

  function deckMediaUrl(cover) {
    return deckMediaCandidates(cover)[0] || '';
  }

  function deckInstanceDate(item) {
    const raw = item?.purchased_at || item?.purchase_date || item?.received_at || item?.obtained_at || item?.created_at || '';
    const time = Date.parse(raw);
    return Number.isFinite(time) ? new Date(time).toISOString() : '';
  }

  function normalizeShopDeckItem(item) {
    const deck = item?.deck;
    const deckId = Number(deck?.id || 0);
    if (!deckId || !Number(item?.id || 0)) return null;
    return {
      id: deckId,
      shopItemId: Number(item.id),
      name: String(deck?.name || `Колода #${deckId}`).trim(),
      cover: deckMediaUrl(deck?.cover || item?.cover),
      club: deck?.author_club?.name || '',
      canBeSold: item?.can_be_sold === true,
      cancelled: Boolean(item?.is_cancelled || item?.is_canceled),
      soldOut: Boolean(item?.is_sold_out),
      notStarted: Boolean(item?.is_not_started),
      expired: Boolean(item?.is_expired),
      cost: item?.cost == null ? NaN : Number(item.cost),
      eventPoints: Number(item?.cost_event_points || 0),
      rub: parseFloat(item?.cost_rub || '0') || 0,
      tickets: Number(item?.cost_tickets || 0),
      paidLightnings: Number(item?.paid_lightnings || 0),
      membersOnly: Boolean(item?.is_only_members_allowed),
      eventReq: item?.event_requirements || null,
      amount: item?.amount === null || item?.amount === undefined ? null : Number(item.amount),
      amountPerUser: item?.amount_per_user == null ? null : Number(item.amount_per_user),
      purchaseLimit: item?.purchase_limit == null ? null : Number(item.purchase_limit),
      availStart: item?.availability_start_date || null,
      availEnd: item?.availability_end_date || null,
      startAt: ReMangaDeckSniperPolicy.serverTime(item?.availability_start_date),
      endAt: ReMangaDeckSniperPolicy.serverTime(item?.availability_end_date),
      level: deck?.level?.name || ''
    };
  }

  async function listShopDecks(state, category = 'active', page = 1) {
    const filters = {
      active: 'is_event=0&can_be_sold=true&club__isnull=true',
      guild: 'is_event=0&club__isnull=false',
      inactive: 'is_event=0&can_be_sold=false'
    };
    if (!Object.hasOwn(filters, category)) throw new Error('Неизвестная категория колод.');
    page = Number(page);
    if (!Number.isSafeInteger(page) || page < 1) throw new Error('Некорректная страница колод.');
    const out = new Map();
      const payload = await apiGet(`/api/v2/shop/decks/?${filters[category]}&page=${page}`, state);
      const items = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.content) ? payload.content : null;
      if (!items) throw new Error('Сервер вернул некорректный список колод. Повторите загрузку.');
      for (const item of items) {
        const normalized = normalizeShopDeckItem(item);
        if (!normalized || out.has(normalized.id)) continue;
        out.set(normalized.id, normalized);
      }
    return { decks: [...out.values()], category, page, hasNext: Boolean(payload.next) };
  }

  async function loadSniperDecks(state) {
    const all = new Map();
    for (let page = 1; page <= 20; page += 1) {
      const result = await listShopDecks(state, 'active', page);
      for (const deck of result.decks) {
        if (ReMangaDeckSniperPolicy.catalogItem(deck)) all.set(deck.shopItemId, deck);
      }
      if (!result.hasNext) break;
      if (page === 20) throw new Error('Каталог лимитных и будущих колод не загрузился целиком.');
    }
    return [...all.values()].sort((a, b) => a.startAt - b.startAt || a.id - b.id);
  }

  async function refreshDeckSniperCatalog(options = {}) {
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const accountId = String(user?.id || user?.content?.id || '');
    if (!accountId) throw new Error('Не удалось определить аккаунт.');
    const before = ReMangaDeckSniperPolicy.normalizeProfile(state.deckSniperProfiles?.[accountId]);
    if (options.background === true && !before.enabled && !before.lastCatalogAt) {
      const result = await updateState(next => { next.deckSniperAccountId = accountId; return next; });
      await scheduleDeckSniper();
      await scheduleDeckSniperCatalog();
      return result;
    }
    const catalog = await loadSniperDecks(state);
    const checked=new Map(catalog.map(item=>[Number(item.shopItemId),item]));
    for(const target of Object.values(before.targets)){
      if(!['armed','waiting'].includes(target.status)||checked.has(target.shopItemId))continue;
      try{checked.set(target.shopItemId,await freshShopDeck(state,target));}catch(_){/* Keep an unverified queue entry; a network failure does not cancel it. */}
    }
    const now = Date.now();
    const result = await updateState(next => {
      const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
      const previous = new Map((profile.catalog || []).map(row => [Number(row.shopItemId), row]));
      const known = new Set((profile.knownShopItemIds || []).length
        ? profile.knownShopItemIds : [...previous.keys()].filter(id => Number.isSafeInteger(id) && id > 0));
      const initialized = profile.lastCatalogAt > 0 || known.size > 0;
      const discovered = [];
      profile.catalog = catalog.map(row => {
        const old = previous.get(Number(row.shopItemId));
        const isNew = initialized && !known.has(Number(row.shopItemId));
        const decorated = { ...row,
          detectedAt: Number(old?.detectedAt || now),
          newUntil: Number(old?.newUntil || (isNew ? now + 48 * 60 * 60 * 1000 : 0)) };
        if (isNew) discovered.push(decorated);
        return decorated;
      });
      for (const target of Object.values(profile.targets || {})) {
        if (!['armed', 'waiting'].includes(target.status)) continue;
        if(!checked.has(target.shopItemId))continue;
        const currentItem=checked.get(target.shopItemId),decision=ReMangaDeckSniperPolicy.check(currentItem,target,now,Boolean(user?.is_premium??user?.content?.is_premium));
        if(decision.final){target.status='failed';target.lastError=decision.reason;target.retryAt=0;profile.logs=[{time:now,message:`${target.name}: ${decision.reason}`},...profile.logs].slice(0,40);continue;}
        if(currentItem){target.cover=currentItem.cover||target.cover;if(currentItem.startAt>now)target.startAt=currentItem.startAt;if(!profile.catalog.some(item=>item.shopItemId===currentItem.shopItemId))profile.catalog.push(currentItem);}
      }
      profile.knownShopItemIds = [...new Set([...known, ...catalog.map(row => Number(row.shopItemId))])].slice(-500);
      profile.lastCatalogAt = now;
      profile.catalogStatus = catalog.length ? `Найдено лимитных и будущих колод: ${catalog.length}` : 'Лимитных и будущих колод пока нет';
      if (discovered.length) {
        profile.status = `Обнаружено новых колод: ${discovered.length}`;
        const notices = discovered.map(row => {
          const start = new Date(row.startAt).toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' });
          const stock = row.amount == null ? 'тираж не указан' : `тираж ${Number(row.amount).toLocaleString('ru-RU')}`;
          return { time: now, message: `Новая колода «${row.name}»: ${start} МСК, ${stock}, ${Number(row.cost).toLocaleString('ru-RU')} ⚡.` };
        });
        profile.logs = [...notices, ...(profile.logs || [])].slice(0, 40);
      } else if (!profile.status) profile.status = profile.catalogStatus;
      next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: profile };
      next.deckSniperAccountId = accountId;
      return next;
    });
    await scheduleDeckSniper();
    await scheduleDeckSniperCatalog();
    return result;
  }

  async function setDeckSniperEnabled(enabled) {
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const accountId = String(user?.id || user?.content?.id || '');
    if (!accountId) throw new Error('Не удалось определить аккаунт.');
    const result = await updateState(next => {
      const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
      profile.enabled = enabled === true;
      profile.status = profile.enabled ? 'Автопокупка включена' : 'Автопокупка выключена';
      next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: profile };
      next.deckSniperAccountId = accountId;
      return next;
    });
    await scheduleDeckSniper();
    await scheduleDeckSniperCatalog();
    if (enabled) deckSniperActions.run(() => runDeckSniper('enabled')).catch(() => {});
    return result;
  }

  async function configureDeckSniperTarget(message) {
    let state = await getState();
    const user = await getCurrentUserProfile(state);
    const accountId = String(user?.id || user?.content?.id || '');
    if (!accountId) throw new Error('Не удалось определить аккаунт.');
    if(message.accountId!=null&&String(message.accountId)!==accountId)throw new Error('Аккаунт изменился. Обновите каталог перед выбором колоды.');
    const shopItemId = Number(message.shopItemId);
    if (!Number.isSafeInteger(shopItemId) || shopItemId <= 0) throw new Error('Некорректная колода.');
    let catalog = ReMangaDeckSniperPolicy.normalizeProfile(state.deckSniperProfiles?.[accountId]).catalog;
    let item = catalog.find(row => Number(row.shopItemId) === shopItemId);
    if (message.armed === false) {
      const result = await updateState(next => {
        const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
        if (profile.targets[String(shopItemId)]) profile.targets[String(shopItemId)].status = 'disabled';
        next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: profile };
        next.deckSniperAccountId = accountId;
        return next;
      });
      await scheduleDeckSniper();
      return result;
    }
    const quantity = Number(message.quantity);
    if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 50) throw new Error('Количество: от 1 до 50.');
    if (!item) {
      await refreshDeckSniperCatalog();
      state = await getState();
      catalog = ReMangaDeckSniperPolicy.normalizeProfile(state.deckSniperProfiles?.[accountId]).catalog;
      item = catalog.find(row => Number(row.shopItemId) === shopItemId);
    }
    if(item)item=await freshShopDeck(state,{deckId:item.id,shopItemId});
    if (!item || !ReMangaDeckSniperPolicy.catalogItem(item)) throw new Error('Колода отменена или недоступна. Обновите каталог.');
    if(message.maxUnitCost!=null&&Number(item.cost)>Number(message.maxUnitCost))throw new Error('Цена изменилась. Обновите каталог перед добавлением в очередь.');
    if (item.eventPoints || item.tickets || item.rub || item.paidLightnings) throw new Error('Снайпер поддерживает только покупку за обычные молнии.');
    const maxUnitCost = Number(item.cost);
    if (!Number.isSafeInteger(maxUnitCost) || maxUnitCost < 0 || maxUnitCost > 1000000000) throw new Error('Сервер вернул некорректную цену колоды.');
    if (item.amount != null && quantity > Number(item.amount)) throw new Error(`В продаже запланировано только ${item.amount} паков.`);
    const target = ReMangaDeckSniperPolicy.normalizeTarget({ ...item, deckId: item.id, quantity, maxUnitCost,
      status: 'armed', retryAt: 0, armedAt: Date.now(), lastError: '', purchased: 0 });
    const result = await updateState(next => {
      const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
      profile.targets[String(shopItemId)] = target;
      profile.status = `В очередь добавлена «${target.name}» ×${quantity}`;
      next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: profile };
      next.deckSniperAccountId = accountId;
      return next;
    });
    await scheduleDeckSniper();
    return result;
  }

  async function freshShopDeck(state, target) {
    const payload = await apiGet(`/api/v2/shop/decks/?deck_id=${target.deckId}&page=1`, state);
    const items = Array.isArray(payload?.results) ? payload.results : Array.isArray(payload?.content) ? payload.content : null;
    if (!items) throw new Error('Сервер вернул неизвестный формат товара.');
    return items.map(normalizeShopDeckItem).filter(Boolean)
      .find(item => item.shopItemId === target.shopItemId && item.id === target.deckId) || null;
  }

  async function pendingDeckCount(state, accountId, deckId) {
    const packs = await apiFeatures.packs(accountId, state);
    if (!packs) return null;
    return Number(packs.find(pack => Number(pack.id) === Number(deckId))?.count || 0);
  }

  async function writeSniperTarget(accountId, shopItemId, mutate, log = '') {
    return updateState(next => {
      const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
      const target = profile.targets[String(shopItemId)];
      if (target) mutate(target, profile);
      profile.lastCheckAt = Date.now();
      if (log) {
        profile.status = log;
        profile.logs = [{ time: Date.now(), message: log }, ...(profile.logs || [])].slice(0, 40);
        pushLog(next, /успешно|куплено/i.test(log) ? 'success' : 'info', `Снайп колод: ${log}`);
      }
      next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: profile };
      next.deckSniperAccountId = accountId;
      return next;
    });
  }

  async function runDeckSniper(reason = 'alarm') {
    let state = await getState();
    let user;
    try { user = await getCurrentUserProfile(state); }
    catch (error) {
      const fallbackAccountId = String(state.deckSniperAccountId || '');
      if (fallbackAccountId) {
        const retryAt = Date.now() + 60000;
        await updateState(next => {
          const profile = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[fallbackAccountId]);
          for (const target of Object.values(profile.targets)) {
            if (['armed', 'waiting'].includes(target.status)
              && ReMangaDeckSniperPolicy.dueAt(target) <= Date.now()) {
              target.status = 'waiting';
              target.retryAt = retryAt;
              target.lastError = String(error?.message || error).slice(0, 500);
            }
          }
          profile.status = 'Нет связи с ReManga; следующая проверка через минуту.';
          profile.logs = [{ time: Date.now(), message: profile.status }, ...(profile.logs || [])].slice(0, 40);
          next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [fallbackAccountId]: profile };
          return next;
        });
      }
      await scheduleDeckSniper();
      throw error;
    }
    const accountId = String(user?.id || user?.content?.id || '');
    if (!accountId) throw new Error('Не удалось определить аккаунт снайпера.');
    await updateState(next => { next.deckSniperAccountId = accountId; return next; });
    let profile = ReMangaDeckSniperPolicy.normalizeProfile((await getState()).deckSniperProfiles?.[accountId]);
    if (!profile.enabled) {
      await scheduleDeckSniper();
      return getState();
    }
    const due = Object.values(profile.targets)
      .filter(target => ['armed', 'waiting'].includes(target.status) && ReMangaDeckSniperPolicy.dueAt(target) <= Date.now())
      .sort((a, b) => ReMangaDeckSniperPolicy.dueAt(a) - ReMangaDeckSniperPolicy.dueAt(b));
    for (const target of due) {
      state = await getState();
      profile = ReMangaDeckSniperPolicy.normalizeProfile(state.deckSniperProfiles?.[accountId]);
      const currentTarget = profile.targets[String(target.shopItemId)];
      if (!profile.enabled || !currentTarget || !['armed', 'waiting'].includes(currentTarget.status)) continue;
      let item;
      try { item = await freshShopDeck(state, currentTarget); }
      catch (error) {
        await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
          row.status = 'waiting'; row.retryAt = Date.now() + 60000; row.lastError = String(error?.message || error);
        }, `Проверка «${currentTarget.name}» не удалась; повтор через минуту.`);
        continue;
      }
      const premium = Boolean(user?.is_premium ?? user?.content?.is_premium);
      const decision = ReMangaDeckSniperPolicy.check(item, currentTarget, Date.now(), premium);
      if (!decision.ok) {
        await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
          row.status = decision.final ? 'failed' : 'waiting';
          row.retryAt = decision.retryAt || 0; row.lastError = decision.reason;
        }, `${currentTarget.name}: ${decision.reason}`);
        continue;
      }
      const beforeCount = await pendingDeckCount(state, accountId, currentTarget.deckId).catch(() => null);
      let claimed = false;
      await updateState(next => {
        const latest = ReMangaDeckSniperPolicy.normalizeProfile(next.deckSniperProfiles?.[accountId]);
        const row = latest.targets[String(currentTarget.shopItemId)];
        if (latest.enabled && row && ['armed', 'waiting'].includes(row.status)) {
          row.status = 'buying'; row.attemptedAt = Date.now(); row.retryAt = 0; row.lastError = '';
          claimed = true;
        }
        next.deckSniperProfiles = { ...(next.deckSniperProfiles || {}), [accountId]: latest };
        return next;
      });
      if (!claimed) continue;
      try {
        const verified = await getCurrentUserProfile(await getState());
        if (String(verified?.id || verified?.content?.id || '') !== accountId) throw new Error('Аккаунт изменился перед покупкой.');
        await apiPost(`/api/v2/shop/buy/${currentTarget.shopItemId}/`,
          { currency: 'coins', count: decision.quantity }, state);
        await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
          row.status = 'completed'; row.completedAt = Date.now(); row.purchased = decision.quantity; row.lastError = '';
        }, `Успешно куплено ×${decision.quantity} «${currentTarget.name}» за ${decision.total} ⚡.`);
        // Refresh lazily after the durable success receipt. Failure here cannot repeat a purchase.
        await packActions.run(() => refreshPacks()).catch(() => {});
      } catch (error) {
        const message = String(error?.message || error);
        if (/HTTP 429|rate.?limit|1015/i.test(message)) {
          await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
            row.status = 'waiting'; row.retryAt = Date.now() + 60000; row.lastError = message;
          }, `${currentTarget.name}: лимит запросов, повтор через минуту.`);
          continue;
        }
        if (/HTTP (400|401|403|404|405|409|422)\b/i.test(message) || /Аккаунт изменился/.test(message)) {
          await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
            row.status = 'failed'; row.lastError = message;
          }, `${currentTarget.name}: покупка отклонена — ${message}`);
          continue;
        }
        // A timeout/5xx can hide a successful POST. Only a positive inventory
        // delta proves success; otherwise automatic repetition stays blocked.
        await sleep(1500);
        const afterCount = await pendingDeckCount(await getState(), accountId, currentTarget.deckId).catch(() => null);
        const reconciled = Number.isFinite(beforeCount) && Number.isFinite(afterCount) && afterCount >= beforeCount + decision.quantity;
        await writeSniperTarget(accountId, currentTarget.shopItemId, row => {
          row.status = reconciled ? 'completed' : 'uncertain';
          row.completedAt = reconciled ? Date.now() : 0;
          row.purchased = reconciled ? decision.quantity : 0;
          row.lastError = reconciled ? '' : `${message}. Автоповтор заблокирован до ручной проверки.`;
        }, reconciled
          ? `Покупка ×${decision.quantity} «${currentTarget.name}» подтверждена инвентарём.`
          : `${currentTarget.name}: результат покупки неизвестен; автоматический повтор заблокирован.`);
      }
    }
    await scheduleDeckSniper();
    if (!due.length && reason === 'manual') {
      await writeSniperTarget(accountId, 0, () => {}, 'Очередь проверена: покупок на эту минуту нет.');
    }
    return getState();
  }

  async function getDeckPool(deckId, state, expectedAccountId = 0) {
    const id = Number(deckId || 0);
    if (!id) throw new Error('Не выбрана колода.');
    if (expectedAccountId && Number((await getCurrentUserProfile(state))?.id) !== Number(expectedAccountId)) throw Error('Аккаунт изменился — открой колоду заново.');
    const payload = await apiGet(`/api/v2/shop/decks/${id}/`, state);
    const d = payload?.content || payload;
    if (expectedAccountId && d?.current_decks_opens?.user_id && Number(d.current_decks_opens.user_id) !== Number(expectedAccountId)) throw Error('Данные колоды относятся к другому аккаунту.');
    const cards = Array.isArray(d?.cards) ? d.cards : [];
    const rankCounts = {};
    const mapped = cards.map(c => {
      const rank = String(c?.rank || '?');
      rankCounts[rank] = (rankCounts[rank] || 0) + 1;
      return { id: c?.id, rank, score: Number(c?.score || 0), cover: deckMediaUrl(c?.cover),
        name: String(c?.character?.name || c?.name || ''), title: String(c?.title?.main_name || c?.title?.rus_name || '') };
    });
    mapped.sort((a, b) => RANK_ORDER.indexOf(a.rank) - RANK_ORDER.indexOf(b.rank) || b.score - a.score);
    if (expectedAccountId && Number((await getCurrentUserProfile(state))?.id) !== Number(expectedAccountId)) throw Error('Аккаунт изменился — открой колоду заново.');
    return {
      id,
      name: String(d?.name || `Колода #${id}`).trim(),
      accountId: Number(expectedAccountId) || null,
      description: String(d?.description || ''), type: String(d?.type || ''), cover: deckMediaUrl(d?.cover),
      level: d?.level?.name || '',
      guarantors: d?.guarantors || null,
      total: mapped.length,
      rankCounts,
      cards: mapped
    };
  }

  async function refreshPacks(forceInstances = false,passive=false) {
    const state = await getState();
    const user = await getCurrentUserProfile(state);
    const userId = Number(user?.id || 0);
    if (!userId) throw new Error('Не удалось определить аккаунт.');
    if(passive&&Number(state.packsAccountId)===userId&&Date.now()-Number(state.packsCheckedAt||0)<30000)return state;

    const previousInstances = new Map();
    const previousPacks = new Map();
    for (const pack of String(state.packsAccountId || '') === String(userId) && Array.isArray(state.packs) ? state.packs : []) {
      const packId = Number(pack?.id || 0);
      if (packId) previousPacks.set(packId, pack);
      for (const instance of Array.isArray(pack?.instances) ? pack.instances : []) {
        const id = Number(instance?.id || 0);
        if (id) previousInstances.set(id, instance);
      }
    }
    const observedAt = new Date().toISOString();
    const groups = new Map();
    const aggregated = forceInstances ? null : await apiFeatures.packs(userId, state);
    if (aggregated) {
      for (const pack of aggregated) {
        if (!pack.count) continue;
        const previous = previousPacks.get(pack.id) || {};
        const cached = state.packCoverCache?.[String(pack.id)] || {};
        const coverCandidates = deckMediaCandidates(pack.cover, previous.coverCandidates, previous.cover, cached.coverCandidates, cached.cover);
        groups.set(pack.id, { ...pack, cover: coverCandidates[0] || '', coverCandidates,
          // Preserve known ordering without reusing potentially spent instance IDs.
          firstInstanceId: previous.firstInstanceId || 0, lastInstanceId: previous.lastInstanceId || 0,
          oldestAt: previous.oldestAt || '', newestAt: previous.newestAt || '' });
      }
    }
    const seenInstances = new Set();
    for (let page = 1; !aggregated && page <= 80; page += 1) {
      const payload = await apiGet(`/api/v2/inventory/decks/?is_opened=false&user_id=${encodeURIComponent(userId)}&page=${page}`, state);
      const items = ReMangaFeatures.rows(payload);
      for (const item of items) {
        const deck = item?.deck || item || {};
        const deckId = Number(deck?.id || item?.deck_id || 0);
        const instanceId = Number(item?.id || 0);
        if (!deckId || !instanceId || seenInstances.has(instanceId)) throw new Error('Не удалось надёжно прочитать экземпляры паков. Обнови инвентарь.');
        seenInstances.add(instanceId);
        const cached = state?.packCoverCache?.[String(deckId)] || {};
        const previousPack = previousPacks.get(deckId) || {};
        const liveCoverCandidates = deckMediaCandidates(deck?.cover, item?.cover, deck?.image, item?.image);
        const current = groups.get(deckId) || {
          id: deckId,
          name: String(deck?.name || item?.name || previousPack?.name || cached?.name || `Пак #${deckId}`).trim() || `Пак #${deckId}`,
          description: String(deck?.description || item?.description || previousPack?.description || cached?.description || '').trim(),
          cover: '',
          coverCandidates: [],
          level: String(deck?.level?.name || item?.level?.name || previousPack?.level || cached?.level || '').trim(),
          type: String(deck?.type || item?.type || previousPack?.type || cached?.type || '').trim(),
          count: 0,
          instancesLoaded: true,
          instanceIds: [],
          instances: []
        };
        current.coverCandidates = deckMediaCandidates(
          current.coverCandidates,
          liveCoverCandidates,
          previousPack?.coverCandidates,
          previousPack?.cover,
          cached?.coverCandidates,
          cached?.cover
        );
        current.cover = current.coverCandidates[0] || '';
        const serverDate = deckInstanceDate(item);
        const previous = previousInstances.get(instanceId);
        current.count += 1;
        current.instanceIds.push(instanceId);
        current.instances.push({
          id: instanceId,
          acquiredAt: serverDate || String(previous?.acquiredAt || ''),
          seenAt: String(previous?.seenAt || observedAt),
          dateSource: serverDate ? 'server' : String(previous?.dateSource || 'observed')
        });
        groups.set(deckId, current);
      }
      if (!payload?.next) break;
      if (!items.length || page === 80) throw new Error('Получен неполный список паков; предыдущий инвентарь сохранён.');
    }

    const packs = [...groups.values()].map(pack => {
      const ids = pack.instanceIds.map(Number).filter(Number.isFinite);
      const dated = pack.instances.map(instance => Date.parse(instance.acquiredAt || '')).filter(Number.isFinite);
      return {
        ...pack,
        firstInstanceId: ids.length ? Math.min(...ids) : pack.firstInstanceId || 0,
        lastInstanceId: ids.length ? Math.max(...ids) : pack.lastInstanceId || 0,
        oldestAt: dated.length ? new Date(Math.min(...dated)).toISOString() : pack.oldestAt || '',
        newestAt: dated.length ? new Date(Math.max(...dated)).toISOString() : pack.newestAt || ''
      };
    }).sort((a, b) => a.name.localeCompare(b.name, 'ru') || a.id - b.id);
    const currentUser = await getCurrentUserProfile(await getState());
    if (Number(currentUser?.id || 0) !== userId) throw new Error('Аккаунт сменился во время загрузки паков; старый результат не сохранён. Обнови список ещё раз.');
    return updateState(next => {
      next.packs = packs;
      next.packsAccountId = userId;
      next.packsCheckedAt=Date.now();
      next.packsSource = aggregated ? 'aggregated' : 'instances';
      const coverCache = { ...(next.packCoverCache && typeof next.packCoverCache === 'object' ? next.packCoverCache : {}) };
      for (const pack of packs) {
        if (!pack.cover) continue;
        coverCache[String(pack.id)] = {
          name: pack.name,
          description: pack.description,
          cover: pack.cover,
          coverCandidates: pack.coverCandidates,
          level: pack.level,
          type: pack.type,
          updatedAt: observedAt
        };
      }
      next.packCoverCache = Object.fromEntries(Object.entries(coverCache)
        .sort((a, b) => Date.parse(b[1]?.updatedAt || 0) - Date.parse(a[1]?.updatedAt || 0))
        .slice(0, 200));
      if (!next.settings.selectedDeckId && packs[0]) next.settings.selectedDeckId = String(packs[0].id);
      pushLog(next, 'success', `Паки обновлены: ${packs.length} типов.`);
      return next;
    });
  }

  async function openSelectedPack(deckIdArg, accountIdArg) {
    return packActions.run(() => openSelectedPackInner(deckIdArg, accountIdArg));
  }

  async function openSelectedPackInner(deckIdArg, accountIdArg) {
    let state = await getState();
    const user = await apiGet('/api/v2/users/current/', state);
    if (accountIdArg && Number(accountIdArg) !== Number(user.id)) throw Error('Аккаунт изменился — открытие остановлено.');
    if (state.pendingPack && String(state.pendingPack.accountId || '') !== String(user.id)) {
      throw new Error('Открытый пак принадлежит другому аккаунту. Вернись в него для завершения выбора.');
    }
    if (state.pendingPack?.cards?.length) {
      if (Number(deckIdArg)>0 && Number(state.pendingPack.deckId)!==Number(deckIdArg)) throw Error('Сначала заверши выбор карты из уже открытой колоды.');
      return updateState(next => {
        if(next.pendingPack?.deckInstanceId===state.pendingPack.deckInstanceId)next.pendingPack.premiumAvailable=user.is_premium===true;
        return next;
      });
    }
    let packs = Array.isArray(state.packs) ? state.packs : [];
    if (!packs.length || String(state.packsAccountId || '') !== String(user.id)) {
      state = await refreshPacks();
      packs = state.packs || [];
    }
    const deckId = Number(state.pendingPack?.deckId || deckIdArg || state.settings.selectedDeckId || packs[0]?.id || 0);
    let pack = packs.find(item => Number(item.id) === deckId);
    if (pack?.instancesLoaded === false || (!pack?.instanceIds?.length && pack?.count > 0)) {
      const payload = await apiGet(`/api/v2/inventory/decks/?is_opened=false&user_id=${Number(user.id)}&deck_id=${deckId}&count=50&page=1`, state);
      const entries=ReMangaFeatures.rows(payload),ids=entries.map(row=>Number(row.id));
      if(!entries.length || entries.some(row=>Number(row.deck?.id || row.deck_id)!==deckId || !Number.isSafeInteger(Number(row.id)) || Number(row.id)<=0) || new Set(ids).size!==ids.length)throw Error('Не удалось подтвердить экземпляры выбранной колоды. Обнови список.');
      if(Number((await getCurrentUserProfile(state))?.id)!==Number(user.id))throw Error('Аккаунт изменился — открытие остановлено.');
      state=await updateState(next=>{if(Number(next.packsAccountId)!==Number(user.id))throw Error('Аккаунт инвентаря изменился.');const target=next.packs.find(p=>Number(p.id)===deckId);if(target){target.instanceIds=ids;target.instancesLoaded=true;target.instancesPartial=Boolean(payload.next);}return next;});
      pack=state.packs.find(item=>Number(item.id)===deckId);
    }
    if (!pack?.instanceIds?.length) throw new Error('Выбранный пак не найден или уже открыт.');
    const deckInstanceId = Number(state.pendingPack?.deckInstanceId || pack.instanceIds[0]);
    const counted = Boolean(state.pendingPack?.counted);
    await updateState(next => {
      next.pendingPack = { deckInstanceId, deckId: pack.id, deckName: pack.name, cards: [], counted,
        accountId: user.id, premiumAvailable: user.is_premium===true, status: 'opening', openedAt: Date.now() };
      return next;
    });
    let payload;
    try { payload = await api(`/api/v2/inventory/decks/${deckInstanceId}/open/`, { method: 'POST' }, state); }
    catch (error) {
      await updateState(next => {
        if (/HTTP (400|401|403|404|405|422|429)\b/.test(String(error?.message))) next.pendingPack = null;
        else if (next.pendingPack) next.pendingPack.status = 'uncertain';
        return next;
      });
      throw error;
    }
    // Persist the actual server choices BEFORE enrichment or notification work.
    const rawCards = normalizeOpenedPackCards(payload);
    rawCards.forEach((card, index) => { card.premium = Boolean(card.premium) || index >= 3; });
    const opened = await updateState(next => {
      next.pendingPack.cards = rawCards.map(card=>({...card,owned:null}));
      next.pendingPack.status = rawCards.length ? 'opened' : 'uncertain';
      if (!next.pendingPack.counted) next.stats.packsOpened += 1;
      next.pendingPack.counted = true;
      pushLog(next, 'success', `Пак открыт: ${pack.name}. Выбери карту.`);
      return next;
    });
    if(!rawCards.length)throw Error('Пак открыт, но сервер не вернул карты. Повтор автоматически не отправлен.');
    // The result is already usable. Optional names/ownership never delay opening.
    enrichPendingPack(rawCards,state,user.id,deckInstanceId).catch(()=>{});
    return opened;
  }

  async function enrichPendingPack(rawCards,state,userId,deckInstanceId) {
    const [hydrated,ownership]=await Promise.all([hydrateOpenedPackCards(rawCards,state),annotatePackOwnership(rawCards,state,userId)]);
    if(Number((await getCurrentUserProfile(state))?.id)!==Number(userId))return;
    return updateState(next=>{
      if(Number(next.pendingPack?.deckInstanceId)!==Number(deckInstanceId) || Number(next.pendingPack?.accountId)!==Number(userId))return next;
      next.pendingPack.cards=hydrated.map((card,index)=>({...card,owned:ownership[index]?.owned??null,premium:Boolean(card.premium)||index>=3}));
      return next;
    });
  }

  function normalizeOpenedPackCards(payload) {
    const source = Array.isArray(payload)
      ? payload
      : payload?.cards || payload?.items || payload?.result?.cards || payload?.data?.cards || payload?.deck_cards || [];
    const items = Array.isArray(source) ? source : [];
    return items.map(item => {
      const card = item?.card || item || {};
      const title = card?.title || card?.entity || item?.title || item?.entity || {};
      const character = card?.character || item?.character || {};
      const cover = card?.cover || item?.cover || {};
      const id = Number(card?.id || item?.id || item?.card_id || 0);
      return {
        id,
        name: String(character?.name || card?.name || item?.name || `Карта #${id || '?'}`),
        title: String(title?.rus_name || title?.main_name || title?.name || title?.dir || ''),
        rank: String(card?.rank || item?.rank || '').replace(/^rank_/i, '').toUpperCase(),
        premium: Boolean(item?.is_premium || item?.premium || item?.only_premium || item?.requires_subscription || card?.is_premium || card?.premium),
        image: absolutizeMedia(cover?.high || cover?.mid || card?.image || item?.image || '')
      };
    }).filter(card => card.id > 0);
  }

  async function annotatePackOwnership(cards, state, accountId) {
    // Availability of this optional GET never blocks an already opened pack.
    const owned = await apiFeatures.ownership(cards.map(card => card.id), accountId, state).catch(() => null);
    return cards.map(card => ({ ...card, owned: owned === null ? null : owned.has(Number(card.id)) }));
  }

  async function hydrateOpenedPackCards(cards, state) {
    const list = Array.isArray(cards) ? cards : [];
    if (!list.length) return [];
    // Если ответ open уже содержит имя/картинку/ранг у ВСЕХ карт — не тянем детали (N доп-запросов).
    const richEnough = list.every(c => c.image && c.rank && c.name && !/^Карта #/.test(c.name));
    if (richEnough) {
      return list.map(card => ({ ...card, label: card.name, subtitle: card.title || '', rankLabel: formatRankLabel(card.rank) }));
    }
    const details = await Promise.all(list.map(card => (
      apiGet(`/api/inventory/cards/${encodeURIComponent(card.id)}/`, state).catch(() => null)
    )));
    return list.map((card, index) => {
      const detail = details[index];
      if (!detail || typeof detail !== 'object') {
        return {
          ...card,
          label: card.name || `Карта #${card.id || '?'}`,
          subtitle: card.title || '',
          rankLabel: formatRankLabel(card.rank)
        };
      }
      const normalized = normalizeRewardCard(detail);
      const title = detail?.title || detail?.entity || {};
      const character = detail?.character || {};
      const label = pickText(character?.name || detail?.name || normalized.name || card.name || `Карта #${card.id || '?'}`);
      const subtitle = pickText(title?.main_name || title?.rus_name || title?.name || normalized.title || card.title || detail?.description || '');
      const rank = String(detail?.rank || normalized.rank || card.rank || '').replace(/^rank_/i, '').toUpperCase();
      return {
        ...card,
        name: label,
        title: subtitle,
        rank,
        rankLabel: formatRankLabel(rank),
        label,
        subtitle,
        image: absolutizeMedia(pickImage(detail?.cover || detail?.image || normalized.image || card.image || '')) || card.image,
        raw: detail
      };
    });
  }

  function formatRankLabel(rank) {
    return String(rank || '').replace(/^rank_/i, '').toUpperCase() || '?';
  }

  function absolutizeMedia(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    try {
      return new URL(url, REMANGA_PRIMARY).toString();
    } catch (_error) {
      return '';
    }
  }

  async function choosePendingPackCard(cardIdArg) {
    return packActions.run(() => choosePendingPackCardInner(cardIdArg));
  }

  async function choosePendingPackCardInner(cardIdArg) {
    const state = await getState();
    const pending = state.pendingPack;
    const cardId = Number(cardIdArg);
    if (!pending?.deckInstanceId) throw new Error('Нет открытого пака для выбора карты.');
    const user = await apiGet('/api/v2/users/current/', state);
    if (pending.accountId && String(pending.accountId) !== String(user.id)) throw new Error('Этот пак открыт в другом аккаунте.');
    if (!cardId) throw new Error('Не выбрана карта.');
    if (!pending.cards?.some(card => Number(card.id) === cardId)) throw new Error('Карта отсутствует в ответе открытого пака.');
    if(pending.cards.find(card=>Number(card.id)===cardId)?.premium && user.is_premium!==true)throw Error('Эта карта доступна только с Premium.');
    await api(`/api/v2/inventory/decks/${pending.deckInstanceId}/choose/`, {
      method: 'POST',
      body: { card_id: cardId }
    }, state);
    return updateState(next => {
      const card = pending.cards.find(item => Number(item.id) === cardId);
      pushLog(next, 'success', `Карта получена: ${card?.name || `#${cardId}`}.`);
      if (card) {
        next.stats.newCardsFound += 1;
        next.stats.lastCardDrop = {
          source: 'pack-choice',
          time: Date.now(),
          chapter: null,
          cards: [{
            id: card.id,
            cardId: card.id,
            name: card.label || card.name || `Карта #${card.id || cardId}`,
            title: card.subtitle || card.title || pending.deckName || '',
            rank: card.rankLabel || card.rank || '',
            image: card.image || '',
            delta: 1,
            source: 'pack-choice'
          }]
        };
      }
      next.pendingPack = null;
      // Раньше тут был next.packs = [] → контент делал полный refreshPacks (до 10 страниц инвентаря)
      // после КАЖДОГО открытия = главный тормоз. Теперь уменьшаем ТОЛЬКО открытый пак ЛОКАЛЬНО, по
      // COUNT (надёжно): -1 к count, убираем израсходованный instanceId; выкидываем пак ТОЛЬКО когда
      // count дошёл до 0. ВАЖНО: остальные паки и паки без instanceIds НЕ трогаем (иначе исчезают).
      if (Array.isArray(next.packs) && next.packs.length) {
        const usedId = Number(pending.deckInstanceId || 0);
        next.packs = next.packs
          .map(p => {
            if (Number(p.id) !== Number(pending.deckId)) return p;   // чужие паки — как есть
            const instanceIds = Array.isArray(p.instanceIds) ? p.instanceIds.filter(id => Number(id) !== usedId) : [];
            const instances = Array.isArray(p.instances) ? p.instances.filter(item => Number(item?.id) !== usedId) : [];
            const count = Math.max(0, (Number(p.count) || instanceIds.length + 1) - 1);
            const ids = instanceIds.map(Number).filter(Number.isFinite);
            const dated = instances.map(item => Date.parse(item?.acquiredAt || '')).filter(Number.isFinite);
            return {
              ...p,
              instanceIds,
              instancesLoaded: instanceIds.length>0,
              instances,
              count,
              firstInstanceId: ids.length ? Math.min(...ids) : 0,
              lastInstanceId: ids.length ? Math.max(...ids) : 0,
              oldestAt: dated.length ? new Date(Math.min(...dated)).toISOString() : '',
              newestAt: dated.length ? new Date(Math.max(...dated)).toISOString() : ''
            };
          })
          .filter(p => Number(p.id) !== Number(pending.deckId) || Number(p.count) > 0);  // выкидываем ТОЛЬКО опустевший открытый пак
      }
      return next;
    });
  }

  const runnerReady = recoverStaleRunner();
  runnerReady.then(syncLightningRunnerAlarm).then(ensureNormaAlarm).catch(error => logError('Планировщик нормы не восстановлен', error));
  runnerReady.catch(error => logError('Stale runner recovery failed', error));
  runnerReady.then(restoreNormaCreditAlarms).catch(error => logError('Не удалось восстановить сверку нормы', error));
})();
