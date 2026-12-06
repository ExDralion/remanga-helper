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
    importScripts(moduleName);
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
      importScripts(moduleName);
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
