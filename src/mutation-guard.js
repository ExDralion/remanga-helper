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
