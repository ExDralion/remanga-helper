(() => {
  const smb = window.SMBP;
  if (!smb) return;

  const SECTION_LABELS = {
    daily: 'Daily',
    dailyRefresh: 'Daily refresh',
    weekly: 'Weekly',
    weeklyRefresh: 'Weekly refresh',
    monthly: 'Monthly',
    monthlyRefresh: 'Monthly refresh',
    permanent: 'Permanent',
    special: 'Special'
  };

  const AUTO_SEARCH_EVENTS = new Set([8, 9]);
  const AUTO_WORLD_EVENTS = new Set([7]);
  const AUTO_READING_EVENTS = new Set([4]);
  const AUTO_LIKE_EVENTS = new Set([5]);
  const AUTO_MEMORY_EVENTS = new Set([48]);
  const AUTO_DIRECT_GAME_EVENTS = new Set([46, 49, 63]);
  const AUTO_EXPERT_RATING_EVENTS = new Set([30]);
  const AUTO_COMMENT_EVENTS = new Set([20]);
  const AUTO_COMMENT_REPLY_EVENTS = new Set([21]);
  const AUTO_OPINION_RATING_EVENTS = new Set([22]);
  const AUTO_SIMILAR_EVENTS = new Set([59]);
  const AUTO_PERSONAL_PROFILE_EVENTS = new Set([34]);
  const AUTO_PROFILE_EVENTS = new Set([35]);
  const AUTO_FRIEND_REQUEST_EVENTS = new Set([41]);
  const AUTO_GUILD_REQUEST_EVENTS = new Set([61]);
  const AUTO_EXCHANGE_EVENTS = new Set([56]);
  const AUTO_INVENTORY_EVENTS = new Set([57]);
  const AUTO_DECK_CARD_EVENTS = new Set([54]);
  const AUTO_CARD_UPGRADE_EVENTS = new Set([58]);
  const AUTO_SHOP_PURCHASE_EVENTS = new Set([52]);
  const AUTO_TICKET_SPEND_EVENTS = new Set([14]);
  const SHOP_CUSTOMIZATION_TYPES = ['avatar', 'wallpaper', 'frame', 'theme'];
  const SHOP_MIN_CUSTOMIZATION_COST = 1500;
  const TICKET_CHAPTER_SOURCE_DIRS = [
    'martial_peak',
    'omniscient-reader_',
    'sss-level-hunter_',
    'return-volcano',
    'the-strongest-mercenary_',
    'machines_'
  ];
  // ★ Сид тайтлов, где тикет РЕАЛЬНО списывается на ПРЕМИУМ-аккаунте. Ключ (доказано живьём 2026-08-13):
  // премиум-подписка открывает бесплатно ВСЕ обычные платные главы (buy-chapter → 404 «уже бесплатно»,
  // тикет не тратится), НО НЕ покрывает ЛИЦЕНЗИРОВАННЫЕ тайтлы. Почти все лицензированные продаются
  // ТОМАМИ (bundle → отдельную главу не купить), но РЕДКИЕ продают ОТДЕЛЬНЫЕ главы — вот на них тикет и
  // тратится (live: master-this-rebellious… гл.192 за 15 → 200 «Ok», баланс 30→29, задача 0/1→1/1).
  // Такие тайтлы НЕ находятся авто-скубором (их нет в свежем каталоге -chapter_date, а фильтр лицензий
  // отдаёт почти только бандлы), поэтому держим их хардкодом и пробуем ПЕРВЫМИ. Новые найденные —
  // кэшируются в chapterBuyKnownTicketDirs.
  const TICKET_LICENSED_SEED_DIRS = [
    'master-this-rebellious-disciple-is-not-the-holy-son'
  ];
  // Пул широкий: на ПРЕМИУМ-аккаунте почти все главы уже бесплатны (подписка), тикетом покупаются
  // лишь редкие тайтлы (~1 из 20-50 отдельных платных глав). Пробы бесплатных глав ничего не стоят
  // (buy-chapter → 404 «уже бесплатно», тикет не тратится), поэтому перебираем МНОГО кандидатов из
  // РАЗНЫХ тайтлов (по 1 главе на тайтл = макс. разнообразие) до первой покупаемой. Найденные тикет-
  // тайтлы кэшируются (chapterBuyKnownTicketDirs) и пробуются первыми → повторные прогоны мгновенны.
  const TICKET_TITLE_POOL_LIMIT = 70;
  const TICKET_CANDIDATE_LIMIT = 60;
  const TICKET_CHAPTER_PAGE_LIMIT = 3;
  const TICKET_CHAPTERS_PER_TITLE_LIMIT = 2;
  const CARD_UPGRADE_TYPES = {
    common: { id: 1, label: 'Обычный', required: 2 },
    exclusive: { id: 2, label: 'Эксклюзивный', required: 3 },
    random: { id: 3, label: 'Рандомный', required: 3 }
  };
  const CARD_UPGRADE_BLOCKED_RANKS = new Set(['rank_re', 'rank_s']);
  const EXCHANGE_SEED_USER_IDS = [80189, 24, 627468, 78208, 47343, 474677];
  const COMMENT_SOURCE_DIRS = [
    'bad-born-blood',
    'omniscient-reader_',
    'the-beginning-after-the-end_',
    'solo-leveling-ragnarok',
    'she-and-her-cat'
  ];
  const TAG_ID_OVERRIDES = {
    categories: {
      'животные компаньоны': 70
    },
    genres: {}
  };
  const MANUAL_ONLY_TASK_NAMES = new Set([
    'Давний знакомый',
    'Больше золота'
  ]);
  const TEMPORARY_BROKEN_EVENT_REASONS = new Map([]);
  const FILTER_QUERY_PAGES = 3;
  const FILTER_PER_TAG_QUERY_PAGES = 1;
  const FILTER_TAG_GROUP_SIZE = 4;
  const FILTER_TAG_GROUP_QUERY_PAGES = 1;
  const FILTER_PARALLEL_QUERY_BATCH_SIZE = 3;
  const FILTER_DETAIL_PROBE_BATCH_SIZE = 4;
  const FILTER_CHAPTER_PROBE_BATCH_SIZE = 4;
  const TITLE_POOL_LIMIT = 30;
  const WORLD_TRAVEL_QUERY_PAGES = 6;
  const WORLD_TRAVEL_PROBE_BATCH_SIZE = 4;
  const WORLD_TRAVEL_PLAN_LIMIT = 18;
  const READING_CHAPTER_COUNT_FILTERS = [
    { min: 100, ordering: '-chapter_date', pages: 3, reason: 'chapters:100+:fresh', score: 10 },
    { min: 50, ordering: '-chapter_date', pages: 3, reason: 'chapters:50+:fresh', score: 8 },
    { min: 100, ordering: '-count_chapters', pages: 2, reason: 'chapters:100+:long', score: 7 },
    { min: 50, max: 200, ordering: '-score', pages: 2, reason: 'chapters:50-200:score', score: 6 }
  ];
  const LIKE_PLAN_QUERY_PAGES = 6;
  const LIKE_PLAN_PROBE_BATCH_SIZE = 3;
  const SEARCH_HISTORY_LIMIT = 40;
  const REMANGA_API_ORIGIN = 'https://api.remanga.org';
  const READING_FAST_CHUNK_SIZE = 3;
  const READING_FAST_ITEM_DELAY_MS = 150;
  const LIKE_MAX_CHAPTERS_PER_TITLE_FLOOR = 6;
  const LIKE_MAX_TITLE_SHARE = 4;
  const LIKE_FAST_CHUNK_SIZE = 3;
  const LIKE_FAST_ITEM_DELAY_MS = 350;
  const TITLE_CANDIDATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const TITLE_CANDIDATE_CACHE_LIMIT = 80;
  const EXPERT_RATING_REQUIRED_CHAPTERS = 5;
  const EXPERT_RATING_QUERY_PAGES = 8;
  const EXPERT_RATING_PROBE_BATCH_SIZE = 4;
  const EXPERT_RATING_CANDIDATE_LIMIT = 80;
  const EXPERT_RATING_CHAPTER_FILTERS = [
    { min: 50, ordering: '-chapter_date', pages: 2, reason: 'expert:50+:fresh', score: 8 },
    { min: 20, ordering: '-chapter_date', pages: 2, reason: 'expert:20+:fresh', score: 7 },
    { min: 50, ordering: '-score', pages: 2, reason: 'expert:50+:score', score: 6 }
  ];

  function createCache(maxSize) {
    return smb.LRUCache ? new smb.LRUCache(maxSize) : new Map();
  }

  const tagCache = {
    genres: createCache(80),
    categories: createCache(80)
  };
  const tagDirectoryCache = {
    genres: null,
    categories: null
  };
  const titleDetailsCache = new ReMangaRuntime.RequestCache(120);
  const chapterPageCache = createCache(360);
  const CHAPTER_PAGE_CACHE_TTL_MS = 60 * 1000;

  function siteUrl(path) {
    return typeof smb.siteUrl === 'function'
      ? smb.siteUrl(path)
      : new URL(String(path || '/'), location.origin).toString();
  }

  function buildStateFromPayloads(tasksPayload, currentPayload) {
    const content = tasksPayload?.content || {};
    const tasks = smb.flattenTasks(content);
    const readyTasks = tasks.filter(smb.isTaskReady);
    const automatableTasks = tasks.filter(task => {
      if (isIgnoredManualTask(task)) return false;
      return !!smb.gameFromTask(task) || isAutoSearchTask(task) || isWorldTravelTask(task) || isChapterReadTask(task) || isLikeTask(task) || isAutonomousMemoryTask(task) || isDirectGameTask(task) || isExpertRatingTask(task) || isCommentTask(task) || isCommentReplyTask(task) || isOpinionRatingTask(task) || isSimilarTask(task) || isPersonalProfileTask(task) || isProfileTask(task) || isFriendRequestTask(task) || isGuildJoinTask(task) || isExchangeTask(task) || isInventoryTask(task) || isDeckCardTask(task) || isCardUpgradeTask(task) || isShopPurchaseTask(task) || isTicketSpendTask(task);
    });

    const battlepassState = currentPayload?.content?.battlepass || {};
    const battlepass = battlepassState?.battlepass || {};
    const currentUserId = Number(
      currentPayload?.content?.user?.id ||
      currentPayload?.content?.profile?.id ||
      currentPayload?.content?.account?.id ||
      currentPayload?.content?.user_id ||
      0
    ) || 0;
    const registrationPreview = currentPayload?.registrationPreview || currentPayload?.content?.registrationPreview || null;
    const battlepassUnavailable = currentPayload?.battlepassAvailability === 'unavailable';
    const registrationRequired = Boolean(registrationPreview?.content?.is_active && registrationPreview?.content?.user_has_bp === false)
      || currentPayload?.content?.user_has_bp === false;
    if (currentUserId) smb.activeAccountId = currentUserId;

    return {
      tasksPayload,
      currentPayload,
      tasks,
      readyTasks,
      automatableTasks,
      exp: Number(battlepassState?.exp || 0),
      expPerLevel: Number(battlepass?.exp_per_level || 0),
      battlepassName: battlepass?.name || currentPayload?.battlepassName || 'Battlepass',
      currentUserId,
      registrationRequired: !battlepassUnavailable && registrationRequired,
      registrationPreview,
      battlepassUnavailable,
      unavailableMessage: currentPayload?.battlepassMessage || ''
    };
  }

  function errorText(error) {
    return String(error?.message || error || '').toLowerCase();
  }

  function isNoActiveBattlepassError(error) {
    const text = errorText(error);
    return text.includes('сейчас нет батлпассов')
      || text.includes('нет такого батлпасса')
      || text.includes('нет доступных батлпассов')
      || text.includes('не найден ваш батлпасс')
      || text.includes('батлпасс не найден')
      || text.includes('батлпассов нет');
  }

  function unavailableBattlepassState(message = '') {
    return buildStateFromPayloads({ content: {} }, {
      battlepassAvailability: 'unavailable',
      battlepassMessage: message || 'Сейчас нет доступных батлпассов.',
      content: { battlepass: { battlepass: { name: '' }, exp: 0 } }
    });
  }

  async function loadState() {
    const preview = await smb.apiGet('/api/battlepass/current/preview/').catch(() => null);
    if (preview?.content?.is_active === false) {
      return unavailableBattlepassState('Сейчас нет доступных батлпассов.');
    }

    try {
      const [tasksPayload, currentPayload] = await Promise.all([
        smb.apiGet('/api/battlepass/tasks/'),
        smb.apiGet('/api/battlepass/current/')
      ]);
      return buildStateFromPayloads(tasksPayload, currentPayload);
    } catch (error) {
      let previewError = null;
      if (!preview) {
        previewError = error;
      }
      const season = preview?.content;
      if (season?.is_active && season?.user_has_bp === false) {
        const currentPayload = {
          content: {
            user_has_bp: false,
            battlepass: { battlepass: { name: season.name || 'Battlepass' }, exp: 0 }
          },
          registrationPreview: preview
        };
        return buildStateFromPayloads({ content: {} }, currentPayload);
      }
      if (isNoActiveBattlepassError(previewError) || isNoActiveBattlepassError(error) || preview?.content?.is_active === false) {
        return unavailableBattlepassState(
          String(previewError?.message || error?.message || 'Сейчас нет доступных батлпассов.').replace(/\s*\(HTTP \d+\)\s*$/i, '')
        );
      }
      throw error;
    }
  }

  async function joinBattlepass() {
    // The endpoint is bodyless in ReManga's current API contract.
    await smb.api('/api/battlepass/join/', { method: 'POST' });
    const state = await loadState();
    if (state.registrationRequired) {
      throw new Error('Сервер принял запрос, но участие в сезоне пока не подтвердилось. Обнови страницу и проверь статус.');
    }
    return state;
  }

  function getRewardVersionMap(battlepassState) {
    const versions = Array.isArray(battlepassState?.versions) ? battlepassState.versions : [];
    return new Map(versions.map(item => [
      String(item?.version || ''),
      Boolean(item?.isOwned)
    ]));
  }

  function getClaimedRewardLevels(battlepassState) {
    const levels = Array.isArray(battlepassState?.levels) ? battlepassState.levels : [];
    return new Map(levels.map(item => [
      String(item?.version || ''),
      Number(item?.level || 0)
    ]));
  }

  function normalizeRewardName(rewards) {
    const names = (Array.isArray(rewards) ? rewards : [])
      .map(reward => String(reward?.reward_name || '').trim())
      .filter(Boolean);
    if (!names.length) return 'Награда';
    return names.join(', ');
  }

  function buildRewardsStateFromPayload(currentPayload) {
    const content = currentPayload?.content || {};
    const battlepassState = content?.battlepass || {};
    const battlepass = battlepassState?.battlepass || {};
    const exp = Number(battlepassState?.exp || 0);
    const expPerLevel = Number(battlepass?.exp_per_level || 0) || 1000;
    const currentLevel = Math.floor(exp / expPerLevel);
    const versionAccess = getRewardVersionMap(battlepassState);
    const claimedLevels = getClaimedRewardLevels(battlepassState);
    const levels = Array.isArray(content?.levels) ? content.levels : [];
    const rewards = [];

    for (const levelEntry of levels) {
      const level = Number(levelEntry?.level || 0);
      if (!level) continue;
      const versions = levelEntry?.rewards || {};
      for (const version of ['free', 'paid']) {
        const versionRewards = Array.isArray(versions?.[version]) ? versions[version] : [];
        if (!versionRewards.length) continue;
        const claimedLevel = Number(claimedLevels.get(version) || 0);
        const isOwned = versionAccess.has(version) ? Boolean(versionAccess.get(version)) : version === 'free';
        const enoughExp = exp / expPerLevel >= level;
        const claimed = claimedLevel >= level;
        rewards.push({
          id: `${version}:${level}`,
          level,
          version,
          name: normalizeRewardName(versionRewards),
          rewards: versionRewards,
          image: String(versionRewards[0]?.reward_image || '').trim(),
          claimed,
          claimable: isOwned && enoughExp && !claimed,
          locked: !isOwned,
          enoughExp,
          claimedLevel
        });
      }
    }

    const claimableRewards = rewards.filter(item => item.claimable);
    return {
      currentPayload,
      battlepassName: battlepass?.name || 'Battlepass',
      battlepassUnavailable: currentPayload?.battlepassAvailability === 'unavailable',
      unavailableMessage: currentPayload?.battlepassMessage || '',
      registrationRequired: Boolean(currentPayload?.registrationPreview?.content?.is_active && currentPayload?.registrationPreview?.content?.user_has_bp === false)
        || currentPayload?.content?.user_has_bp === false,
      registrationPreview: currentPayload?.registrationPreview || null,
      exp,
      expPerLevel,
      currentLevel,
      claimedLevels: Object.fromEntries(claimedLevels),
      ownedVersions: Object.fromEntries(versionAccess),
      rewards,
      claimableRewards
    };
  }

  async function loadRewardsState() {
    const state = await loadState();
    if (state.battlepassUnavailable) {
      return {
        currentPayload: state.currentPayload,
        battlepassName: state.battlepassName,
        exp: 0,
        expPerLevel: 0,
        currentLevel: 0,
        rewards: [],
        claimableRewards: [],
        battlepassUnavailable: true,
        unavailableMessage: state.unavailableMessage
      };
    }
    if (state.registrationRequired) {
      return {
        currentPayload: state.currentPayload,
        battlepassName: state.battlepassName,
        exp: 0,
        expPerLevel: 0,
        currentLevel: 0,
        rewards: [],
        claimableRewards: [],
        registrationRequired: true,
        registrationPreview: state.registrationPreview
      };
    }
    return buildRewardsStateFromPayload(state.currentPayload);
  }

  async function claimReward(level, version = 'free') {
    return smb.apiPost('/api/battlepass/current/', {
      level: Number(level || 0),
      level_version: String(version || 'free')
    });
  }

  function getLatestClaimableRewards(claimableRewards) {
    const latestByVersion = new Map();
    for (const reward of Array.isArray(claimableRewards) ? claimableRewards : []) {
      const version = String(reward?.version || 'free');
      const current = latestByVersion.get(version);
      if (!current || Number(reward?.level || 0) > Number(current?.level || 0)) {
        latestByVersion.set(version, reward);
      }
    }
    return Array.from(latestByVersion.values())
      .sort((left, right) => String(left.version || '').localeCompare(String(right.version || '')));
  }

  async function claimReadyRewards(progressCb) {
    const state = await loadRewardsState();
    const claimTargets = getLatestClaimableRewards(state.claimableRewards);

    for (const reward of claimTargets) {
      const coveredCount = state.claimableRewards
        .filter(item => item.version === reward.version && Number(item.level || 0) <= Number(reward.level || 0))
        .length;
      progressCb?.(`Забираю награды: ${reward.version} до ${reward.level} уровня (${coveredCount})`);
      try {
        await claimReward(reward.level, reward.version);
      } catch (error) {
        progressCb?.(`Пакетный сбор не сработал, забираю ${reward.version} по одному: ${error?.message || error}`);
        const fallbackRewards = state.claimableRewards
          .filter(item => item.version === reward.version)
          .sort((left, right) => Number(left.level || 0) - Number(right.level || 0));
        for (const fallbackReward of fallbackRewards) {
          progressCb?.(`Забираю награду: ${fallbackReward.version} ${fallbackReward.level} уровень`);
          await claimReward(fallbackReward.level, fallbackReward.version);
          await smb.sleep(150);
        }
      }
      await smb.sleep(150);
    }

    return {
      claimed: state.claimableRewards.length,
      ready: state.claimableRewards,
      claimedRewards: state.claimableRewards,
      claimTargets
    };
  }

  let readyTaskClaimPromise = null;
  function claimReadyTasks(progressCb) {
    if (readyTaskClaimPromise) return readyTaskClaimPromise;
    readyTaskClaimPromise = (async () => {
      const token = ReMangaApi.documentToken(), accountId = smb.activeAccountId;
      const checkAccount = () => {
        if (token !== ReMangaApi.documentToken() || accountId !== smb.activeAccountId) {
          throw new Error('Аккаунт сменился во время сбора наград. Сбор остановлен.');
        }
      };
      // Collection needs current task flags, not the season preview/overview.
      const state = await loadTaskProgress();
      checkAccount();
      const targets = [...new Map(state.readyTasks.map(task => [Number(task.id), task])).values()];
      const confirmed = new Set(), failures = new Map();
      for (const task of targets) {
        checkAccount();
        progressCb?.(`Забираю: ${task.name}`);
        try {
          const reply = await smb.claimTask(task.id);
          checkAccount();
          if (smb.flattenTasks(reply?.content).some(item => Number(item.id) === Number(task.id) && item.claimed === true)) {
            confirmed.add(Number(task.id));
          }
        } catch (error) {
          checkAccount();
          const message = error?.message || String(error);
          failures.set(Number(task.id), message);
          progressCb?.(`${task.name}: ${message}. Продолжаю сбор остальных наград.`);
        }
        await smb.sleep(150);
      }
      if (targets.length) {
        try {
          // A lost POST response is not permission to send it again. Reconcile
          // against task flags once, including claims accepted before a timeout.
          const fresh = await loadTaskProgress();
          checkAccount();
          for (const task of fresh.tasks) if (task.claimed === true) confirmed.add(Number(task.id));
        } catch (error) {
          checkAccount();
          progressCb?.(`Сверка наград: ${error?.message || error}`);
        }
      }
      const ready = targets.filter(task => confirmed.has(Number(task.id)));
      const failed = targets.filter(task => !confirmed.has(Number(task.id))).map(task => ({
        task, error: failures.get(Number(task.id)) || 'Сервер пока не подтвердил получение награды.'
      }));
      return { claimed: ready.length, ready, failed };
    })().finally(() => { readyTaskClaimPromise = null; });
    return readyTaskClaimPromise;
  }

  function collectTaskFamily(tasks, predicate) {
    return (Array.isArray(tasks) ? tasks : [])
      .filter(task => predicate(task))
      .map(task => ({
        id: Number(task?.id || 0),
        name: String(task?.name || ''),
        progress: Number(task?.progress || 0),
        goal: Number(task?.goal || 0),
        claimed: Boolean(task?.claimed)
      }));
  }

  function describeFamilyProgress(beforeFamily, afterFamily, currentTaskId) {
    const beforeMap = new Map((beforeFamily || []).map(task => [Number(task.id || 0), task]));
    return (afterFamily || []).map(task => {
      const beforeTask = beforeMap.get(Number(task.id || 0));
      return {
        ...task,
        beforeProgress: Number(beforeTask?.progress || 0),
        changed: Number(task?.progress || 0) !== Number(beforeTask?.progress || 0),
        current: Number(task?.id || 0) === Number(currentTaskId || 0)
      };
    });
  }

  function getTaskRoute(task) {
    return null;
  }

  function summarizeBySection(tasks) {
    const summary = {};
    for (const task of tasks) {
      const key = task.section || 'other';
      if (!summary[key]) {
        summary[key] = {
          label: SECTION_LABELS[key] || key,
          total: 0,
          ready: 0,
          done: 0
        };
      }
      summary[key].total += 1;
      if (smb.isTaskReady(task)) summary[key].ready += 1;
      if (smb.isTaskDone(task)) summary[key].done += 1;
    }
    return summary;
  }

  async function loadTaskProgress() {
    // Progress is authoritative in /tasks/. Season metadata and the registration
    // preview do not change on every chapter and need no sub-second polling.
    const token = ReMangaApi.documentToken();
    const accountId = smb.activeAccountId;
    const payload = await smb.apiGet('/api/battlepass/tasks/');
    if (token !== ReMangaApi.documentToken() || accountId !== smb.activeAccountId) {
      throw new Error('Аккаунт сменился во время проверки задания. Запуск остановлен.');
    }
    if (!payload?.content || typeof payload.content !== 'object') {
      throw new Error('Сервер не вернул задания Battlepass; зачёт не подтверждён.');
    }
    return buildStateFromPayloads(payload, {});
  }

  async function waitForTaskUpdate(taskId, predicate, options = {}) {
    const attempts = Math.max(Number(options.attempts || 0), 1);
    const delayMs = Math.max(Number(options.delayMs || 0), 0);
    let lastTask = options.initialTask || null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0 && delayMs > 0) {
        await smb.sleep(delayMs);
      }

      const state = await loadTaskProgress();
      const nextTask = state.tasks.find(item => item.id === taskId);
      if (!nextTask) throw new Error('Задание больше не доступно на сервере; зачёт не подтверждён.');
      if (nextTask) lastTask = nextTask;
      if (nextTask && predicate(nextTask, state)) {
        return nextTask;
      }
    }

    return lastTask;
  }

  async function executeTaskBatches(items, options) {
    const {
      taskId,
      initialTask,
      initialProgress = 0,
      goal = 0,
      batchSize = 2,
      delayBetweenBatches = 250,
      attempts = 4,
      delayMs = 150,
      progressCb,
      batchStartMessage,
      runItem,
      onNoProgress,
      maxNoProgressItems = 0
    } = options;

    let currentProgress = Number(initialProgress || 0);
    let finalTask = initialTask || null;
    let consecutiveNoProgress = 0;
    const processedItems = [];
    const failures = [];
    const noProgressItems = [];

    if (!items.length) {
      return { processedItems, failures, noProgressItems, finalTask, currentProgress };
    }

    if (!smb.BatchExecutor) {
      for (const item of items) {
        await runItem(item);
        processedItems.push(item);
        finalTask = await waitForTaskUpdate(
          taskId,
          nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
          {
            attempts,
            delayMs,
            initialTask: finalTask
          }
        );
        if (Number(finalTask?.progress || 0) > currentProgress) {
          currentProgress = Number(finalTask.progress || 0);
          consecutiveNoProgress = 0;
          progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
        } else if (onNoProgress) {
          consecutiveNoProgress += 1;
          progressCb?.(onNoProgress(item));
        }

        if (
          Number(finalTask?.progress || 0) >= goal ||
          smb.isTaskReady(finalTask) ||
          (maxNoProgressItems > 0 && consecutiveNoProgress >= maxNoProgressItems)
        ) {
          break;
        }
      }

      return { processedItems, failures, noProgressItems, finalTask, currentProgress };
    }

    const executor = new smb.BatchExecutor(batchSize, delayBetweenBatches);
    await executor.executeBatch(items, runItem, {
      onProgress: ({ currentBatch, totalBatches }) => {
        if (totalBatches > 1 && batchStartMessage) {
          progressCb?.(batchStartMessage(currentBatch, totalBatches));
        }
      },
      onBatchComplete: async ({ batchItems, results }) => {
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            processedItems.push(result.value);
          } else {
            failures.push({
              item: batchItems[index],
              error: result.reason
            });
          }
        });

        finalTask = await waitForTaskUpdate(
          taskId,
          nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
          {
            attempts,
            delayMs,
            initialTask: finalTask
          }
        );

        if (Number(finalTask?.progress || 0) > currentProgress) {
          currentProgress = Number(finalTask.progress || 0);
          consecutiveNoProgress = 0;
          progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
        } else if (onNoProgress) {
          noProgressItems.push(...batchItems);
          consecutiveNoProgress += batchItems.length;
          const labels = batchItems.map(item => onNoProgress(item)).filter(Boolean);
          if (labels.length === 1) {
            progressCb?.(labels[0]);
          } else if (labels.length > 1) {
            progressCb?.('Пакет выполнен без прироста прогресса.');
          }
        }

        return {
          stop: Number(finalTask?.progress || 0) >= goal ||
            smb.isTaskReady(finalTask) ||
            (maxNoProgressItems > 0 && consecutiveNoProgress >= maxNoProgressItems)
        };
      }
    });

    return { processedItems, failures, noProgressItems, finalTask, currentProgress };
  }

  function isAutoSearchTask(task) {
    return AUTO_SEARCH_EVENTS.has(Number(task?.event));
  }

  function isIgnoredManualTask(task) {
    return MANUAL_ONLY_TASK_NAMES.has(String(task?.name || '').trim()) || TEMPORARY_BROKEN_EVENT_REASONS.has(Number(task?.event));
  }

  function getAutomationBlockReason(task) {
    return isIgnoredManualTask(task)
      ? getManualTaskReason(task)
      : '';
  }

  function assertTaskAutomatable(task) {
    const reason = getAutomationBlockReason(task);
    if (reason) {
      window.SMBP?.recordDiagnostic?.({
        level: 'warn',
        scope: 'tasks',
        type: 'task_blocked',
        message: reason,
        details: {
          taskId: Number(task?.id || 0) || null,
          event: Number(task?.event || 0) || null,
          name: String(task?.name || '').trim()
        }
      }).catch(() => {});
      throw new Error(reason);
    }
  }

  function isWorldTravelTask(task) {
    return AUTO_WORLD_EVENTS.has(Number(task?.event));
  }

  function isChapterReadTask(task) {
    return AUTO_READING_EVENTS.has(Number(task?.event));
  }

  function isLikeTask(task) {
    return AUTO_LIKE_EVENTS.has(Number(task?.event));
  }

  function isAutonomousMemoryTask(task) {
    if (AUTO_MEMORY_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return text.includes('найди пару') || text.includes('потренируйте память') || text.includes('найди его');
  }

  function isDirectGameTask(task) {
    return AUTO_DIRECT_GAME_EVENTS.has(Number(task?.event));
  }

  function isExpertRatingTask(task) {
    if (AUTO_EXPERT_RATING_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return text.includes('оцените тайтл') || text.includes('оцените произведение') || text.includes('поставь оценку') || text.includes('оценка эксперта');
  }

  function isCommentTask(task) {
    return AUTO_COMMENT_EVENTS.has(Number(task?.event));
  }

  function isCommentReplyTask(task) {
    return AUTO_COMMENT_REPLY_EVENTS.has(Number(task?.event));
  }

  function isOpinionRatingTask(task) {
    return AUTO_OPINION_RATING_EVENTS.has(Number(task?.event));
  }

  function isSimilarTask(task) {
    return AUTO_SIMILAR_EVENTS.has(Number(task?.event));
  }

  function isPersonalProfileTask(task) {
    return AUTO_PERSONAL_PROFILE_EVENTS.has(Number(task?.event));
  }

  function isProfileTask(task) {
    return AUTO_PROFILE_EVENTS.has(Number(task?.event));
  }

  function isFriendRequestTask(task) {
    return AUTO_FRIEND_REQUEST_EVENTS.has(Number(task?.event));
  }

  function isGuildJoinTask(task) {
    if (AUTO_GUILD_REQUEST_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return text.includes('я мы одно целое') || (text.includes('гильд') && text.includes('заяв'));
  }

  function isExchangeTask(task) {
    return AUTO_EXCHANGE_EVENTS.has(Number(task?.event));
  }

  function isInventoryTask(task) {
    return AUTO_INVENTORY_EVENTS.has(Number(task?.event));
  }

  function isShopPurchaseTask(task) {
    if (AUTO_SHOP_PURCHASE_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return text.includes('вперёд за покупками') || (text.includes('предмет кастомизации') && text.includes('купи'));
  }

  function isStoryCollectorTask(task) {
    return smb.normalizeText(task?.name || '').includes('коллекционер историй');
  }

  function isTicketSpendTask(task) {
    if (AUTO_TICKET_SPEND_EVENTS.has(Number(task?.event)) || Number(task?.event) === 12) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return (
      text.includes('потрать тикеты') ||
      text.includes('коллекционер историй') ||
      text.includes('купи ее') ||
      (text.includes('тикет') && text.includes('глав'))
    );
  }

  function isDeckCardTask(task) {
    return AUTO_DECK_CARD_EVENTS.has(Number(task?.event));
  }

  function isCardUpgradeTask(task) {
    if (AUTO_CARD_UPGRADE_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return (
      text.includes('похоже на триплет') ||
      (text.includes('карточ') && text.includes('апгрейд')) ||
      (text.includes('карточ') && text.includes('улучш')) ||
      (text.includes('карт') && text.includes('апгрейд'))
    );
  }

  function getTaskVisualKind(task) {
    if (isWorldTravelTask(task)) return 'world';
    if (isChapterReadTask(task)) return 'reading';
    if (isLikeTask(task)) return 'like';
    if (isExpertRatingTask(task)) return 'expert';
    if (isCommentReplyTask(task)) return 'reply';
    if (isOpinionRatingTask(task)) return 'opinion';
    if (isAutonomousMemoryTask(task)) return 'memory';
    if (isDirectGameTask(task)) return 'game';
    if (isCommentTask(task)) return 'comment';
    if (isSimilarTask(task)) return 'similar';
    if (isPersonalProfileTask(task)) return 'profile';
    if (isProfileTask(task)) return 'profile';
    if (isFriendRequestTask(task)) return 'friend';
    if (isGuildJoinTask(task)) return 'guild';
    if (isExchangeTask(task)) return 'exchange';
    if (isCardUpgradeTask(task)) return 'cards';
    if (isDeckCardTask(task)) return 'cards';
    if (isInventoryTask(task)) return 'inventory';
    if (isShopPurchaseTask(task)) return 'shop';
    if (isTicketSpendTask(task)) return 'ticket';
    if (isAutoSearchTask(task)) return 'catalog';
    if (smb.gameFromTask(task)) return 'minigame';
    return 'task';
  }

  function getManualTaskReason(task) {
    const eventId = Number(task?.event || 0);
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);

    if (TEMPORARY_BROKEN_EVENT_REASONS.has(eventId)) {
      return TEMPORARY_BROKEN_EVENT_REASONS.get(eventId);
    }

    if (text.includes('покуп')) {
      return 'Требует покупки или другого платного действия на сайте.';
    }
    if (text.includes('улучш') || text.includes('инвентар')) {
      return 'Требует ручного выбора предмета или улучшения в интерфейсе.';
    }
    if (text.includes('знаком') || text.includes('друз')) {
      return 'Связана с социальным действием, которое пока безопаснее оставить ручным.';
    }
    if (text.includes('золот') || text.includes('донат') || text.includes('пополн')) {
      return 'Зависит от золота или пополнения баланса, поэтому не автоматизируется.';
    }

    return 'Оставлена в ручном режиме, чтобы не ломать сценарий и не трогать чувствительные действия.';
  }

  function getSearchField(task) {
    return Number(task?.event) === 8 ? 'genres' : 'categories';
  }

  function extractTagNames(task) {
    const description = String(task?.description || '');
    const match = description.match(/(?:жанр|жанра|жанры|категория|категории)\s*(?::|—|–|-)\s*(.+?)(?:[.!]|$)/i);
    if (!match?.[1]) return [];
    const seen = new Set();
    return match[1]
      .split(/[,;]+/)
      .map(item => item.trim().replace(/^[«"']+|[»"']+$/g, ''))
      .filter(item => {
        const key = smb.normalizeText(item);
        if (!key || seen.has(key)) return false;
        seen.add(key);
        return true;
      });
  }

  async function fetchCatalog(params) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) {
        for (const entry of value) query.append(key, String(entry));
      } else if (value !== undefined && value !== null && value !== '') {
        query.append(key, String(value));
      }
    }
    return smb.apiGet(`/api/v2/search/catalog/?${query.toString()}`);
  }

  async function fetchTagDirectory(field) {
    const key = field === 'genres' ? 'genres' : 'categories';
    if (tagDirectoryCache[key]) return tagDirectoryCache[key];
    const payload = await smb.apiGet(`/api/v2/titles/${key}/`);
    const items = Array.isArray(payload) ? payload : [];
    tagDirectoryCache[key] = items;
    for (const item of items) {
      const normalizedName = smb.normalizeText(item?.name);
      if (normalizedName && Number(item?.id || 0) > 0) {
        tagCache[key].set(normalizedName, Number(item.id));
      }
    }
    return items;
  }

  async function getCommentSourceDirs(limit = 20) {
    const orderedDirs = [];
    const seen = new Set();

    for (const dir of COMMENT_SOURCE_DIRS) {
      if (!dir || seen.has(dir)) continue;
      seen.add(dir);
      orderedDirs.push(dir);
    }

    for (let page = 1; page <= 10 && orderedDirs.length < limit; page += 1) {
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
        page
      }).catch(() => null);
      if (!data?.results?.length) break;

      for (const title of data.results) {
        const dir = String(title?.dir || '').trim();
        if (!dir || seen.has(dir)) continue;
        const details = await getTitleDetails(dir).catch(() => null);
        const commentsCount = Number(details?.count_comments || 0);
        if (commentsCount <= 0) continue;
        seen.add(dir);
        orderedDirs.push(dir);
        if (orderedDirs.length >= limit) break;
      }

      if (!data?.next) break;
    }

    return orderedDirs;
  }

  async function resolveTagId(field, tagName) {
    const normalized = smb.normalizeText(tagName);
    const overrideId = Number(TAG_ID_OVERRIDES[field]?.[normalized] || 0);
    if (overrideId > 0) {
      tagCache[field].set(normalized, overrideId);
      return overrideId;
    }
    if (tagCache[field].has(normalized)) return tagCache[field].get(normalized);

    const directory = await fetchTagDirectory(field);
    const match = directory.find(tag => {
      return smb.normalizeText(tag?.name) === normalized || smb.normalizeText(tag?.dir) === normalized;
    });

    if (Number(match?.id || 0) > 0) {
      tagCache[field].set(normalized, Number(match.id));
      return Number(match.id);
    }

    return null;
  }

  function createCandidateMap() {
    return new Map();
  }

  function addCandidate(map, title, reason, score = 0) {
    if (!title?.dir) return;
    // The catalog occasionally returns retired/licensed slugs prefixed with a
    // date such as "<29.04.2026>...". They cannot be opened by the title API
    // and only create avoidable 404 probes.
    if (/^<\d{2}\.\d{2}\.\d{4}>/.test(String(title.dir))) return;
    const current = map.get(title.dir) || {
      dir: title.dir,
      rus_name: title.rus_name || title.main_name || title.secondary_name || title.en_name || title.dir,
      avg_rating: Number(title.avg_rating || 0),
      genres: [],
      categories: [],
      status: title.status || null,
      translate_status: title.translate_status || null,
      is_licensed: Boolean(title.is_licensed),
      seedScore: 0,
      reasons: new Set()
    };

    current.rus_name = title.rus_name || title.main_name || title.secondary_name || current.rus_name;
    current.avg_rating = Math.max(current.avg_rating, Number(title.avg_rating || 0));
    if (Array.isArray(title.genres) && title.genres.length) current.genres = title.genres;
    if (Array.isArray(title.categories) && title.categories.length) current.categories = title.categories;
    if (title.status) current.status = title.status;
    if (title.translate_status) current.translate_status = title.translate_status;
    if (title.is_licensed !== undefined) current.is_licensed = Boolean(title.is_licensed);
    current.seedScore += score;
    if (reason) current.reasons.add(reason);
    map.set(title.dir, current);
  }

  function normalizeResolvedTag(tag) {
    if (tag && typeof tag === 'object') {
      return {
        id: Number(tag.id || 0) || null,
        name: String(tag.name || tag.title || tag.dir || '').trim(),
        key: smb.normalizeText(tag.name || tag.title || tag.dir || '')
      };
    }
    return {
      id: null,
      name: String(tag || '').trim(),
      key: smb.normalizeText(tag)
    };
  }

  function getTitleTagIndexes(title, field) {
    const byId = new Set();
    const byName = new Set();
    for (const tag of title?.[field] || []) {
      const id = Number(tag?.id || 0);
      if (id > 0) byId.add(id);
      const name = smb.normalizeText(tag?.name || tag?.dir || tag?.title || '');
      if (name) byName.add(name);
    }
    return { byId, byName };
  }

  function countMatchingTags(title, field, tagNames) {
    const current = getTitleTagIndexes(title, field);
    return (Array.isArray(tagNames) ? tagNames : [])
      .map(normalizeResolvedTag)
      .reduce((count, tag) => {
        const matchedById = tag.id && current.byId.has(tag.id);
        const matchedByName = tag.key && current.byName.has(tag.key);
        return count + (matchedById || matchedByName ? 1 : 0);
      }, 0);
  }

  function getMatchedTagNames(title, field, tagNames) {
    const current = getTitleTagIndexes(title, field);
    return (Array.isArray(tagNames) ? tagNames : [])
      .map(normalizeResolvedTag)
      .filter(tag => (tag.id && current.byId.has(tag.id)) || (tag.key && current.byName.has(tag.key)))
      .map(tag => tag.name)
      .filter(Boolean);
  }

  function getTagCoverageKey(tagName) {
    return smb.normalizeText(tagName);
  }

  async function getTitleDetails(dir) {
    return titleDetailsCache.get(`${ReMangaApi.documentToken()}:${dir}`,
      () => smb.apiGet(`/api/v2/titles/${encodeURIComponent(dir)}/`), 15000);
  }

  function getUnreadChapterStartIndex(title) {
    const continueIndex = Number(title?.continue_reading?.index || 0);
    const currentIndex = Number(title?.current_reading?.index || 0);
    const nextAfterCurrent = Number.isFinite(currentIndex) && currentIndex > 0
      ? currentIndex + 1
      : 0;
    const boundary = Math.max(
      Number.isFinite(continueIndex) && continueIndex > 0 ? continueIndex : 0,
      nextAfterCurrent
    );
    return boundary > 0 ? boundary : 0;
  }

  function getReadableTitleName(entity, fallback = 'тайтл') {
    return entity?.rus_name
      || entity?.main_name
      || entity?.secondary_name
      || entity?.en_name
      || entity?.dir
      || fallback;
  }

  function getReadableChapterLabel(entity, fallback = 'глава') {
    const titleName = getReadableTitleName(entity, fallback);
    const chapterId = entity?.chapterId || entity?.id || null;
    return chapterId ? `${titleName} #${chapterId}` : titleName;
  }

  function getTitleLicenseBlockReason(title) {
    const statusText = smb.normalizeText(`${title?.status?.name || ''} ${title?.translate_status?.name || ''}`);
    if (title?.is_licensed || statusText.includes('лиценз')) return 'Лицензированный тайтл';
    return '';
  }

  function hasUserTitleRating(title) {
    const values = [
      title?.rated,
      title?.is_rated,
      title?.user_rating,
      title?.my_rating,
      title?.user?.rating,
      title?.user?.rated,
      title?.user_data?.rating,
      title?.user_data?.rated,
      title?.rating?.user_score,
      title?.rating?.my_score
    ];

    return values.some(value => {
      if (value === null || value === undefined || value === false) return false;
      if (typeof value === 'number') return Number.isFinite(value) && value > 0;
      if (typeof value === 'string') {
        const normalized = value.trim().toLowerCase();
        return normalized !== '' && normalized !== '0' && normalized !== 'null' && normalized !== 'false';
      }
      return Boolean(value);
    });
  }

  function isLockedChapter(chapter) {
    if (!chapter) return true;
    if (chapter?.is_bought || chapter?.is_free_today) return false;
    const priceValue = chapter?.price;
    const numericPrice = Number.parseFloat(String(priceValue ?? '').replace(',', '.'));
    const hasPrice = priceValue !== null && priceValue !== undefined && String(priceValue).trim() !== '' && (!Number.isFinite(numericPrice) || numericPrice > 0);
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

  function isRatedChapter(chapter) {
    return Boolean(
      chapter?.rated ||
      chapter?.is_rated ||
      chapter?.liked ||
      chapter?.is_liked ||
      chapter?.user_data?.rated ||
      chapter?.user_data?.liked ||
      chapter?.user?.rated ||
      chapter?.user?.liked
    );
  }

  async function collectFilterCandidates(field, tagNames, map, targetSize = TITLE_POOL_LIMIT, options = {}) {
    const resolvedTags = [];
    const target = Math.max(12, Number(targetSize || TITLE_POOL_LIMIT));

    for (const tagName of tagNames) {
      const id = await resolveTagId(field, tagName);
      if (id) resolvedTags.push({ id, name: tagName });
    }

    if (!resolvedTags.length) return resolvedTags;

    async function collectCatalogPages(tags, maxPages, reason, scoreMultiplier) {
      const startPage = Math.max(1, Number(options.startPage || 1));
      for (let page = startPage; page < startPage + maxPages && map.size < target; page += 1) {
        const data = await fetchCatalog({
          count: 30,
          ordering: options.ordering || '-chapter_date',
          page,
          unstrict_search_fields: ['genres', 'categories'],
          [field]: tags.map(tag => tag.id)
        });

        for (const title of data?.results || []) {
          const score = countMatchingTags(title, field, tags);
          if (!score) continue;
          addCandidate(map, title, reason, score * scoreMultiplier);
        }

        if (!data?.next) break;
      }
    }

    await collectCatalogPages(resolvedTags, FILTER_QUERY_PAGES, 'filter:all', 5);

    // The unstrict multi-tag catalog query normally returns a full union page.
    // Stop there once it already contains enough titles for this small task;
    // grouped and per-tag queries are only a rare fallback for sparse filters.
    if (map.size >= target) return resolvedTags;

    const groupedTags = [];
    if (resolvedTags.length > FILTER_TAG_GROUP_SIZE) {
      for (let index = 0; index < resolvedTags.length; index += FILTER_TAG_GROUP_SIZE) {
        groupedTags.push(resolvedTags.slice(index, index + FILTER_TAG_GROUP_SIZE));
      }
    }

    for (let index = 0; index < groupedTags.length && map.size < target; index += FILTER_PARALLEL_QUERY_BATCH_SIZE) {
      const batch = groupedTags.slice(index, index + FILTER_PARALLEL_QUERY_BATCH_SIZE);
      await Promise.allSettled(batch.map(tags => collectCatalogPages(
        tags,
        FILTER_TAG_GROUP_QUERY_PAGES,
        `filter:group:${tags.map(tag => tag.name).join(', ')}`,
        6
      )));
    }

    const tagJobs = resolvedTags.map(tag => async () => {
      if (map.size >= target) return;
      await collectCatalogPages([tag], FILTER_PER_TAG_QUERY_PAGES, `filter:${tag.name}`, 10);
    });

    for (let index = 0; index < tagJobs.length && map.size < target; index += FILTER_PARALLEL_QUERY_BATCH_SIZE) {
      const batch = tagJobs.slice(index, index + FILTER_PARALLEL_QUERY_BATCH_SIZE);
      await Promise.allSettled(batch.map(job => job()));
    }

    return resolvedTags;
  }

  async function collectFilterCandidatesLegacy(field, tagNames, map) {
    const resolvedTags = [];

    for (const tagName of tagNames) {
      const id = await resolveTagId(field, tagName);
      if (id) resolvedTags.push({ id, name: tagName });
    }

    if (!resolvedTags.length) return resolvedTags;

    for (let page = 1; page <= FILTER_QUERY_PAGES; page += 1) {
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
        page,
        unstrict_search_fields: ['genres', 'categories'],
        [field]: resolvedTags.map(tag => tag.id)
      });

      for (const title of data?.results || []) {
        const score = countMatchingTags(title, field, resolvedTags);
        if (!score) continue;
        addCandidate(map, title, 'filter', score * 4);
      }

      if (!data?.next) break;
    }

    for (const tag of resolvedTags) {
      for (let page = 1; page <= FILTER_PER_TAG_QUERY_PAGES; page += 1) {
        const data = await fetchCatalog({
          count: 30,
          ordering: '-score',
          page,
          unstrict_search_fields: ['genres', 'categories'],
          [field]: [tag.id]
        });

        for (const title of data?.results || []) {
          const score = countMatchingTags(title, field, [tag]);
          if (!score) continue;
          addCandidate(map, title, `filter:${tag.name}`, 10);
        }

        if (!data?.next) break;
      }
    }

    return resolvedTags;
  }

  async function enrichCandidates(field, tagNames, map, visitedDirs, failedDirs, limit) {
    const enriched = [];
    const ordered = [...map.values()].sort((left, right) => {
      if (right.seedScore !== left.seedScore) return right.seedScore - left.seedScore;
      return right.avg_rating - left.avg_rating;
    }).filter(candidate => {
      if (!candidate?.dir) return false;
      if (visitedDirs.has(candidate.dir)) return false;
      if (failedDirs.has(candidate.dir)) return false;
      return true;
    });

    async function enrichOne(candidate) {
      // Catalog search already includes genres and categories. Only legacy or
      // manually seeded candidates without that field need a detail request.
      const hasCatalogTags = Array.isArray(candidate?.[field]) && candidate[field].length > 0;
      const details = hasCatalogTags ? candidate : await getTitleDetails(candidate.dir);
      const score = countMatchingTags(details, field, tagNames);
      if (!score) return null;
      const matchedTags = getMatchedTagNames(details, field, tagNames);
      return {
        ...details,
        _matchScore: score,
        _seedScore: candidate.seedScore,
        _reasons: [...candidate.reasons],
        _matchedTags: matchedTags
      };
    }

    for (let index = 0; index < ordered.length && enriched.length < limit; index += FILTER_DETAIL_PROBE_BATCH_SIZE) {
      if (enriched.length >= limit) break;
      const batch = ordered.slice(index, index + FILTER_DETAIL_PROBE_BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(enrichOne));
      for (const result of settled) {
        if (enriched.length >= limit) break;
        if (result.status === 'fulfilled' && result.value) enriched.push(result.value);
      }
    }

    const tagCounts = {};
    for (const title of enriched) {
      for (const tagName of title._matchedTags || []) {
        const key = smb.normalizeText(tagName);
        tagCounts[key] = (tagCounts[key] || 0) + 1;
      }
    }

    for (const title of enriched) {
      title._rarityScore = (title._matchedTags || []).reduce((sum, tagName) => {
        const key = smb.normalizeText(tagName);
        return sum + 1 / Math.max(1, tagCounts[key] || 1);
      }, 0);
    }

    enriched.sort((left, right) => {
      if (right._matchScore !== left._matchScore) return right._matchScore - left._matchScore;
      if (right._rarityScore !== left._rarityScore) return right._rarityScore - left._rarityScore;
      if (right._seedScore !== left._seedScore) return right._seedScore - left._seedScore;
      return Number(right.avg_rating || 0) - Number(left.avg_rating || 0);
    });

    return enriched;
  }

  function filterStrongTagCandidates(candidates, tagNames) {
    const safeCandidates = Array.isArray(candidates) ? candidates : [];
    if (!safeCandidates.length) {
      return {
        candidates: [],
        minMatchScore: 0,
        maxMatchScore: 0
      };
    }

    const maxMatchScore = safeCandidates.reduce((best, item) => Math.max(best, Number(item?._matchScore || 0)), 0);
    const minMatchScore = tagNames.length <= 1
      ? 1
      : maxMatchScore >= 2
        ? 2
        : 1;

    const strongCandidates = safeCandidates.filter(item => Number(item?._matchScore || 0) >= minMatchScore);
    return {
      candidates: strongCandidates.length ? strongCandidates : safeCandidates,
      minMatchScore,
      maxMatchScore
    };
  }

  // «Пропускать платные главы» хранится в настройках helper (remanga-helper-state),
  // не в smbp-settings. Кэшируем флаг с TTL, чтобы батлпасс уважал ту же галочку,
  // что и Фарм/Норма (skipRead в батлпассе всегда true — перечитка не засчитывается).
  let helperSkipLockedCache = true;
  let helperFiltersLoadedAt = 0;
  async function refreshHelperReadingFilters() {
    if (Date.now() - helperFiltersLoadedAt < 2000) return;
    try {
      const store = await new Promise(resolve => {
        chrome.storage.local.get(['remanga-helper-state'], data => resolve(data || {}));
      });
      const s = store['remanga-helper-state'] && store['remanga-helper-state'].settings;
      if (s && typeof s.skipLocked === 'boolean') helperSkipLockedCache = s.skipLocked;
      helperFiltersLoadedAt = Date.now();
    } catch (_e) { /* оставляем прежнее значение */ }
  }

  function fetchCachedChapterPage(branchId, ordering, page) {
    const key = `${ReMangaApi.documentToken()}:${Number(branchId)}:${ordering}:${Number(page)}`;
    const cached = chapterPageCache.get(key);
    if (cached && Date.now() - Number(cached.at || 0) < CHAPTER_PAGE_CACHE_TTL_MS) return cached.promise;
    const promise = smb.apiGet(`/api/v2/titles/chapters/?branch_id=${Number(branchId)}&chapter=&ordering=${encodeURIComponent(ordering)}&count=30&page=${Number(page)}&user_data=1`);
    chapterPageCache.set(key, { at: Date.now(), promise });
    promise.catch(() => chapterPageCache.delete(key));
    return promise;
  }

  async function getFreeChapters(dir, limit = 1, options = {}) {
    await refreshHelperReadingFilters();
    const title = await getTitleDetails(dir);
    if (getTitleLicenseBlockReason(title)) return [];

    const branch = Array.isArray(title?.branches) ? title.branches[0] : null;
    if (!branch?.id) return [];
    const unreadStartIndex = getUnreadChapterStartIndex(title);
    if (options.skipStartedTitles && unreadStartIndex > 1) return [];
    const directPageLimit = Math.max(1, Math.min(2, Number(options.maxAscendingPages || 2)));
    const fallbackPageLimit = Math.max(0, Math.min(2, Number(options.maxDescendingPages ?? 1)));

    const chaptersOut = [];
    const seenChapterIds = new Set();
    const appendReadableChapters = chapters => {
      for (const chapter of chapters?.results || []) {
        const chapterIndex = Number(chapter?.index || 0);
        const isLocked = isLockedChapter(chapter);
        const isRead = isViewedChapter(chapter) || (unreadStartIndex > 0 && chapterIndex > 0 && chapterIndex < unreadStartIndex);
        if (seenChapterIds.has(Number(chapter?.id || 0))) continue;
        if (!chapter?.is_published || !chapter?.id || ((helperSkipLockedCache || options.requireFree) && isLocked) || isRead) continue;
        seenChapterIds.add(Number(chapter.id));
        chaptersOut.push({
          id: chapter.id,
          index: chapterIndex,
          isLocked,
          isRead,
          url: siteUrl(`/manga/${dir}/${chapter.id}?page=1`)
        });
        if (chaptersOut.length >= limit) break;
      }
    };

    const pageSize = 30;
    const firstPage = Math.max(1, Math.ceil(Math.max(1, unreadStartIndex || 1) / pageSize));
    const pageOffset = unreadStartIndex > 0 ? (unreadStartIndex - 1) % pageSize : 0;
    const pagesNeeded = Math.max(1, Math.min(directPageLimit, Math.ceil((Math.max(1, limit) + pageOffset) / pageSize)));
    const directPages = Array.from({ length: pagesNeeded }, (_unused, index) => firstPage + index);
    const directPayloads = await Promise.all(directPages.map(page =>
      fetchCachedChapterPage(branch.id, 'index', page).catch(error => { if (options.strictErrors) throw error; return null; })
    ));
    for (const chapters of directPayloads) appendReadableChapters(chapters);

    // Stale continue_reading exists on some accounts. Only then use a bounded
    // newest-first fallback instead of the former unconditional 4+2 page walk.
    if (!chaptersOut.length && firstPage > 1 && fallbackPageLimit > 0) {
      const fallbackPayloads = await Promise.all(Array.from(
        { length: fallbackPageLimit },
        (_unused, index) => fetchCachedChapterPage(branch.id, '-index', index + 1).catch(error => { if (options.strictErrors) throw error; return null; })
      ));
      for (const chapters of fallbackPayloads) appendReadableChapters(chapters);
    }

    return chaptersOut;
  }

  async function getLikableChapters(dir, limit = 10) {
    await refreshHelperReadingFilters();
    const title = await getTitleDetails(dir);
    if (getTitleLicenseBlockReason(title)) return [];

    const branch = Array.isArray(title?.branches) ? title.branches[0] : null;
    if (!branch?.id) return [];

    const chaptersOut = [];
    const seenChapterIds = new Set();
    const appendLikableChapters = chapters => {
      for (const chapter of chapters?.results || []) {
        const id = Number(chapter?.id || 0);
        if (!id || seenChapterIds.has(id)) continue;
        if (!chapter?.is_published || (helperSkipLockedCache && isLockedChapter(chapter)) || isRatedChapter(chapter)) continue;
        seenChapterIds.add(id);
        chaptersOut.push({
          id,
          index: Number(chapter?.index || 0),
          rated: false,
          url: siteUrl(`/manga/${dir}/${id}?page=1`)
        });
        if (chaptersOut.length >= limit) break;
      }
    };

    // Newest chapters are normally enough. Expand by two cached pages only if
    // this account has already rated that whole window.
    for (const pages of [[1], [2, 3], [4, 5], [6]]) {
      if (chaptersOut.length >= limit) break;
      const payloads = await Promise.all(pages.map(value =>
        fetchCachedChapterPage(branch.id, '-index', value).catch(() => null)
      ));
      for (const chapters of payloads) appendLikableChapters(chapters);
      if (payloads.some(chapters => chapters && !chapters.next)) break;
    }

    return chaptersOut;
  }

  async function buildWorldTravelPlan(task, progressCb) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const visitedDirs = await getVisitedDirs(task.id);
    const failedDirs = await getFailedSearchDirs(task.id);
    const blacklistedDirs = await getBlacklistedTitleDirs('reading');
    const viewedChapters = await getViewedChapterIds('reading');
    const cacheBucket = getCandidateCacheBucket('world', task);

    if (!remaining) {
      return {
        remaining,
        selectedTitles: []
      };
    }

    const selectedTitles = [];
    const selectedDirs = new Set();
    // Start reading after a small useful batch instead of probing 15–18
    // reserve titles before the first action. Later rounds refill as needed.
    const limit = Math.min(remaining + 1, WORLD_TRAVEL_PROBE_BATCH_SIZE, WORLD_TRAVEL_PLAN_LIMIT);
    const cachedTitles = await takeCachedTitleCandidates(cacheBucket, limit, {
      viewedChapters,
      blacklistedDirs: new Set([...visitedDirs, ...failedDirs, ...blacklistedDirs]),
      usedDirs: selectedDirs
    });
    selectedTitles.push(...cachedTitles);
    if (selectedTitles.length >= limit) {
      return {
        remaining,
        selectedTitles
      };
    }
    const probedDirs = new Set();
    const relaxedProbedDirs = new Set();
    const preferredMinimum = limit;
    const candidateMap = createCandidateMap();

    const shouldSkipCandidate = (candidate, ignoreHistory = false, relaxed = false) => {
      const probeSet = relaxed ? relaxedProbedDirs : probedDirs;
      if (!candidate?.dir || selectedDirs.has(candidate.dir) || probeSet.has(candidate.dir)) return true;
      if (!ignoreHistory && visitedDirs.has(candidate.dir)) return true;
      if (!ignoreHistory && failedDirs.has(candidate.dir)) return true;
      if (!ignoreHistory && blacklistedDirs.has(candidate.dir)) return true;
      return false;
    };

    const probeCandidate = async (candidate, options = {}) => {
      const relaxed = Boolean(options.relaxed);
      (relaxed ? relaxedProbedDirs : probedDirs).add(candidate.dir);
      const freeChapter = (await getFreeChapters(candidate.dir, 1, {
        skipStartedTitles: !relaxed,
        maxAscendingPages: relaxed ? 2 : 1,
        maxDescendingPages: relaxed ? 2 : 1
      })).find(chapter => !viewedChapters.has(chapter.id));
      if (!freeChapter?.id) return null;
      return {
        dir: candidate.dir,
        rus_name: candidate.rus_name,
        avg_rating: candidate.avg_rating,
        chapterId: freeChapter.id,
        chapterUrl: freeChapter.url
      };
    };

    const probeCandidates = async (candidates, ignoreHistory = false, options = {}) => {
      const ordered = candidates
        .filter(candidate => !shouldSkipCandidate(candidate, ignoreHistory, Boolean(options.relaxed)))
        .sort((left, right) => right.avg_rating - left.avg_rating);

      for (let index = 0; index < ordered.length && selectedTitles.length < limit; index += WORLD_TRAVEL_PROBE_BATCH_SIZE) {
        progressCb?.(`Подбираю новые тайтлы: найдено ${selectedTitles.length}/${limit}, проверено ${probedDirs.size + relaxedProbedDirs.size}`);
        const batch = ordered.slice(index, index + WORLD_TRAVEL_PROBE_BATCH_SIZE);
        const settled = await Promise.allSettled(batch.map(candidate => probeCandidate(candidate, options)));
        for (const result of settled) {
          if (selectedTitles.length >= limit) break;
          if (result.status !== 'fulfilled' || !result.value?.dir || selectedDirs.has(result.value.dir)) continue;
          selectedDirs.add(result.value.dir);
          selectedTitles.push(result.value);
        }
      }
    };

    // Recent updates usually contain more unstarted titles than the popular
    // catalogue. Keep popular pages as a bounded fallback, without re-probing.
    const queries = [{ ordering: '-chapter_date', page: 1 },
      ...Array.from({ length: Math.max(0, WORLD_TRAVEL_QUERY_PAGES - 1) }, (_, index) => ({ ordering: '-score', page: index + 1 }))];
    for (const query of queries) {
      if (selectedTitles.length >= limit) break;
      const data = await fetchCatalog({
        count: 30,
        ...query
      });

      const pageCandidates = [];
      for (const title of data?.results || []) {
        addCandidate(candidateMap, title, 'catalog', 1);
        if (title?.dir) {
          pageCandidates.push({
            dir: title.dir,
            rus_name: title.rus_name || title.en_name || title.dir,
            avg_rating: Number(title.avg_rating || 0)
          });
        }
      }

      await probeCandidates(pageCandidates, false);
      if (!data?.next && query.ordering === '-score') break;
    }

    if (selectedTitles.length < preferredMinimum) {
      await probeCandidates([...candidateMap.values()], false, { relaxed: true });
    }

    if (!selectedTitles.length) {
      probedDirs.clear();
      relaxedProbedDirs.clear();
      await probeCandidates([...candidateMap.values()], true, { relaxed: true });
    }

    await rememberTitleCandidateCache(cacheBucket, selectedTitles);

    return {
      remaining,
      selectedTitles
    };
  }

  async function collectReadingChapterCountCandidates(map, targetSize) {
    const target = Math.max(Number(targetSize || 0), TITLE_POOL_LIMIT);

    for (const filter of READING_CHAPTER_COUNT_FILTERS) {
      if (map.size >= target) break;

      for (let page = 1; page <= Number(filter.pages || 1) && map.size < target; page += 1) {
        const params = {
          count: 30,
          ordering: filter.ordering,
          page
        };

        if (Number(filter.min || 0) > 0) {
          params.count_chapters_gte = Number(filter.min);
        }
        if (Number(filter.max || 0) > 0) {
          params.count_chapters_lte = Number(filter.max);
        }

        const data = await fetchCatalog(params);
        for (const title of data?.results || []) {
          addCandidate(map, title, filter.reason, filter.score);
          if (map.size >= target) break;
        }

        if (!data?.next) break;
      }
    }
  }

  async function buildReadingPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    if (!remaining) return { remaining, selectedChapters: [] };
    const excluded = await getViewedChapterIds('reading');
    const blocked = await getBlacklistedTitleDirs('reading');
    const response = await ReMangaRuntime.withDeadline(chrome.runtime.sendMessage({ action: 'rh_reading_plan', limit: Math.min(400, remaining),
      excludeChapterIds: [...excluded], excludeDirs: [...blocked], quickStart: true }), 60000, 'Подбор глав занял слишком долго. Чтение не запускалось.');
    if (!response?.ok) throw new Error(response?.error || 'Не удалось получить очередь чтения');
    return { remaining, selectedChapters: response.data.plan.map(ch => ({ ...ch, chapterId: ch.id, chapterUrl: ch.url, rus_name: ch.title })) };
  }


  async function buildLikePlan(task, progressCb) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const blacklistedDirs = await getBlacklistedTitleDirs('like');
    if (!remaining) {
      return {
        remaining,
        selectedChapters: []
      };
    }

    const selectedChapters = [];
    const selectedChapterIds = new Set();
    const selectedByTitle = new Map();
    const probedDirs = new Set();
    const limit = remaining + Math.max(3, Math.min(8, Math.ceil(remaining * 0.2)));
    const maxChaptersPerTitle = Math.max(LIKE_MAX_CHAPTERS_PER_TITLE_FLOOR, Math.ceil(remaining / LIKE_MAX_TITLE_SHARE));
    const candidateMap = createCandidateMap();

    const probeCandidate = async candidate => {
      probedDirs.add(candidate.dir);
      const likableChapters = await getLikableChapters(candidate.dir, Math.min(remaining, maxChaptersPerTitle));
      return likableChapters.map(chapter => ({
        dir: candidate.dir,
        rus_name: candidate.rus_name,
        avg_rating: candidate.avg_rating,
        chapterId: chapter.id,
        chapterUrl: chapter.url
      }));
    };

    const probeCandidates = async candidates => {
      const ordered = candidates
        .filter(candidate => candidate?.dir && !blacklistedDirs.has(candidate.dir) && !probedDirs.has(candidate.dir))
        .sort((left, right) => right.avg_rating - left.avg_rating);

      for (let index = 0; index < ordered.length && selectedChapters.length < limit; index += LIKE_PLAN_PROBE_BATCH_SIZE) {
        const batch = ordered.slice(index, index + LIKE_PLAN_PROBE_BATCH_SIZE);
        const settled = await Promise.allSettled(batch.map(probeCandidate));
        for (const result of settled) {
          if (selectedChapters.length >= limit) break;
          if (result.status !== 'fulfilled') continue;
          for (const chapter of result.value || []) {
            if (selectedChapters.length >= limit) break;
            if (!chapter?.chapterId || selectedChapterIds.has(chapter.chapterId)) continue;
            const perTitleCount = Number(selectedByTitle.get(chapter.dir) || 0);
            if (perTitleCount >= maxChaptersPerTitle) continue;
            selectedChapterIds.add(chapter.chapterId);
            selectedByTitle.set(chapter.dir, perTitleCount + 1);
            selectedChapters.push(chapter);
          }
        }
      }
    };

    for (let page = 1; page <= LIKE_PLAN_QUERY_PAGES && selectedChapters.length < limit; page += 1) {
      progressCb?.(`Подбираю нелайкнутые главы: страница ${page}, найдено ${selectedChapters.length}/${limit}`);
      const data = await fetchCatalog({
        count: 30,
        ordering: '-chapter_date',
        page
      });

      const pageCandidates = [];
      for (const title of data?.results || []) {
        addCandidate(candidateMap, title, 'catalog', 1);
        if (title?.dir) {
          pageCandidates.push({
            dir: title.dir,
            rus_name: title.rus_name || title.en_name || title.dir,
            avg_rating: Number(title.avg_rating || 0)
          });
        }
      }

      await probeCandidates(pageCandidates);
      if (!data?.next) break;
    }

    if (!selectedChapters.length) {
      probedDirs.clear();
      await probeCandidates([...candidateMap.values()]);
    }

    return {
      remaining,
      selectedChapters
    };
  }

  async function buildExpertRatingPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const viewedChapters = await getViewedChapterIds('reading');
    const blacklistedDirs = await getBlacklistedTitleDirs('expert');

    if (!remaining) {
      return {
        remaining,
        selectedTitle: null,
        selectedChapters: []
      };
    }

    const candidateMap = createCandidateMap();
    for (const filter of EXPERT_RATING_CHAPTER_FILTERS) {
      if (candidateMap.size >= EXPERT_RATING_CANDIDATE_LIMIT) break;
      for (let page = 1; page <= Number(filter.pages || 1) && candidateMap.size < EXPERT_RATING_CANDIDATE_LIMIT; page += 1) {
        const params = {
          count: 30,
          ordering: filter.ordering,
          page
        };
        if (Number(filter.min || 0) > 0) params.count_chapters_gte = Number(filter.min);
        if (Number(filter.max || 0) > 0) params.count_chapters_lte = Number(filter.max);

        const data = await fetchCatalog(params);
        for (const title of data?.results || []) {
          addCandidate(candidateMap, title, filter.reason, filter.score);
          if (candidateMap.size >= EXPERT_RATING_CANDIDATE_LIMIT) break;
        }
        if (!data?.next) break;
      }
    }

    for (let page = 1; page <= EXPERT_RATING_QUERY_PAGES && candidateMap.size < EXPERT_RATING_CANDIDATE_LIMIT; page += 1) {
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
        page
      });

      for (const title of data?.results || []) {
        addCandidate(candidateMap, title, 'catalog', 1);
      }

      if (!data?.next) break;
    }

    const probeCandidate = async candidate => {
      if (!candidate?.dir || blacklistedDirs.has(candidate.dir)) return null;
      const details = await getTitleDetails(candidate.dir);
      if (!details?.id || getTitleLicenseBlockReason(details) || hasUserTitleRating(details)) return null;
      if (Number(details?.count_chapters || 0) < EXPERT_RATING_REQUIRED_CHAPTERS) return null;

      const freeChapters = await getFreeChapters(candidate.dir, EXPERT_RATING_REQUIRED_CHAPTERS, {
        maxAscendingPages: 3,
        maxDescendingPages: 2
      });
      const unreadChapters = freeChapters
        .filter(chapter => chapter?.id && !viewedChapters.has(chapter.id))
        .slice(0, EXPERT_RATING_REQUIRED_CHAPTERS);
      if (unreadChapters.length < EXPERT_RATING_REQUIRED_CHAPTERS) return null;

      return {
        remaining,
        selectedTitle: {
          id: details.id,
          dir: details.dir,
          rus_name: details.main_name || details.rus_name || details.en_name || details.dir,
          avg_rating: Number(details.avg_rating || candidate.avg_rating || 0),
          count_chapters: Number(details.count_chapters || 0)
        },
        selectedChapters: unreadChapters
      };
    };

    const ordered = [...candidateMap.values()]
      .filter(candidate => candidate?.dir && !blacklistedDirs.has(candidate.dir))
      .sort((left, right) => {
        if (right.seedScore !== left.seedScore) return right.seedScore - left.seedScore;
        return right.avg_rating - left.avg_rating;
      });

    for (let index = 0; index < ordered.length; index += EXPERT_RATING_PROBE_BATCH_SIZE) {
      const batch = ordered.slice(index, index + EXPERT_RATING_PROBE_BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(probeCandidate));
      const found = settled.find(result => result.status === 'fulfilled' && result.value?.selectedTitle);
      if (found) return found.value;
    }

    return {
      remaining,
      selectedTitle: null,
      selectedChapters: []
    };
  }

  async function buildSimilarPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const votedPairs = await getVotedSimilarPairs(task.id);

    if (!remaining) {
      return {
        remaining,
        selectedVotes: []
      };
    }

    const candidateMap = createCandidateMap();
    for (let page = 1; page <= 10; page += 1) {
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
        page
      });

      for (const title of data?.results || []) {
        addCandidate(candidateMap, title, 'catalog', 1);
      }

      if (!data?.next) break;
    }

    const selectedVotes = [];
    const ordered = [...candidateMap.values()].sort((left, right) => right.avg_rating - left.avg_rating);
    for (const candidate of ordered) {
      if (selectedVotes.length >= Math.max(remaining * 3, 6)) break;
      const similarTitles = await fetchSimilarTitles(candidate.dir, 8);
      for (const item of similarTitles) {
        const otherDir = item?.title?.dir;
        if (!otherDir) continue;
        const pairKey = `${candidate.dir}|${otherDir}`;
        if (votedPairs.has(pairKey)) continue;
        selectedVotes.push({
          title1Dir: candidate.dir,
          title2Dir: otherDir,
          pairKey,
          baseTitle: candidate.rus_name,
          similarTitle: item?.title?.main_name || item?.title?.secondary_name || otherDir,
          voteType: 0
        });
        if (selectedVotes.length >= Math.max(remaining * 3, 6)) break;
      }
    }

    return {
      remaining,
      selectedVotes
    };
  }

  async function loadSearchHistory() {
    const settings = await smb.loadSettings();
    return settings?.searchHistory || {};
  }

  async function loadFailedSearchHistory() {
    const settings = await smb.loadSettings();
    return settings?.failedSearchHistory || {};
  }

  async function rememberVisitedTitle(taskId, dir) {
    const settings = await smb.loadSettings();
    const history = { ...(settings?.searchHistory || {}) };
    const current = Array.isArray(history[taskId]) ? history[taskId] : [];
    if (current.includes(dir)) return;

    history[taskId] = [dir, ...current].slice(0, SEARCH_HISTORY_LIMIT);
    await smb.saveSettings({ searchHistory: history });
  }

  async function getVisitedDirs(taskId) {
    const history = await loadSearchHistory();
    return new Set(Array.isArray(history?.[taskId]) ? history[taskId] : []);
  }

  async function rememberFailedSearchTitle(taskId, dir) {
    const settings = await smb.loadSettings();
    const history = { ...(settings?.failedSearchHistory || {}) };
    const current = Array.isArray(history[taskId]) ? history[taskId] : [];
    if (current.includes(dir)) return;

    history[taskId] = [dir, ...current].slice(0, SEARCH_HISTORY_LIMIT);
    await smb.saveSettings({ failedSearchHistory: history });
  }

  async function getFailedSearchDirs(taskId) {
    const history = await loadFailedSearchHistory();
    return new Set(Array.isArray(history?.[taskId]) ? history[taskId] : []);
  }

  async function loadTitleBlacklist() {
    const settings = await smb.loadSettings();
    return settings?.titleBlacklist && typeof settings.titleBlacklist === 'object'
      ? settings.titleBlacklist
      : {};
  }

  async function getBlacklistedTitleDirs(scope = 'global') {
    const blacklist = await loadTitleBlacklist();
    const globalItems = Array.isArray(blacklist.global) ? blacklist.global : [];
    const scopedItems = Array.isArray(blacklist[scope]) ? blacklist[scope] : [];
    return new Set([...globalItems, ...scopedItems]
      .filter(item => item?.reason !== 'no_progress' && !(scope === 'reading' && item?.reason === 'reading_failure'))
      .map(item => String(item?.dir || item || '').trim()).filter(Boolean));
  }

  async function rememberBlacklistedTitle(dir, reason = 'no_progress', scope = 'global') {
    const titleDir = String(dir || '').trim();
    if (!titleDir) return;
    const settings = await smb.loadSettings();
    const blacklist = {
      ...(settings?.titleBlacklist && typeof settings.titleBlacklist === 'object' ? settings.titleBlacklist : {})
    };
    const current = Array.isArray(blacklist[scope]) ? blacklist[scope] : [];
    const nextEntry = {
      dir: titleDir,
      reason: String(reason || 'no_progress'),
      at: new Date().toISOString()
    };
    const next = [nextEntry, ...current.filter(item => String(item?.dir || item || '') !== titleDir)]
      .slice(0, SEARCH_HISTORY_LIMIT * 4);
    blacklist[scope] = next;
    await smb.saveSettings({ titleBlacklist: blacklist });
  }

  async function loadChapterHistory() {
    const settings = await smb.loadSettings();
    return settings?.chapterHistory || {};
  }

  async function getViewedChapterIds(bucket = 'reading') {
    const history = await loadChapterHistory();
    return new Set(Array.isArray(history?.[bucket]) ? history[bucket] : []);
  }

  async function rememberViewedChapter(chapterId, bucket = 'reading') {
    const settings = await smb.loadSettings();
    const history = { ...(settings?.chapterHistory || {}) };
    const current = Array.isArray(history[bucket]) ? history[bucket] : [];
    if (current.includes(chapterId)) return;

    history[bucket] = [chapterId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4);
    await smb.saveSettings({ chapterHistory: history });
  }

  function getCandidateCacheBucket(prefix, task) {
    const eventId = Number(task?.event || 0) || 'task';
    const descriptor = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`).slice(0, 96);
    return `${prefix}:${eventId}:${descriptor}`;
  }

  function getSearchCandidateCacheBucket(field, task, tagNames) {
    const eventId = Number(task?.event || 0) || 'task';
    const signature = (Array.isArray(tagNames) ? tagNames : [])
      .map(tag => smb.normalizeText(tag))
      .filter(Boolean)
      .sort()
      .join('|');
    return `search:v2:${field}:${eventId}:${signature}`;
  }

  async function loadTitleCandidateCache(bucket) {
    const settings = await smb.loadSettings();
    const cache = settings?.titleCandidateCache && typeof settings.titleCandidateCache === 'object'
      ? settings.titleCandidateCache
      : {};
    const entry = cache[bucket];
    const ageMs = Date.now() - Number(entry?.savedAt || 0);
    if (!entry || ageMs > TITLE_CANDIDATE_CACHE_TTL_MS) return [];
    return Array.isArray(entry.items) ? entry.items : [];
  }

  async function rememberTitleCandidateCache(bucket, items = []) {
    const normalized = (Array.isArray(items) ? items : [])
      .filter(item => item?.dir)
      .map(item => ({
        dir: String(item.dir),
        rus_name: String(item.rus_name || item.title || item.dir),
        avg_rating: Number(item.avg_rating || 0),
        chapterId: Number(item.chapterId || item.id || 0) || null,
        chapterUrl: String(item.chapterUrl || item.url || ''),
        _matchedTags: Array.isArray(item._matchedTags) ? item._matchedTags.map(String).filter(Boolean) : [],
        _matchScore: Number(item._matchScore || 0),
        _rarityScore: Number(item._rarityScore || 0)
      }))
      .slice(0, TITLE_CANDIDATE_CACHE_LIMIT);
    if (!normalized.length) return;
    const settings = await smb.loadSettings();
    const cache = {
      ...(settings?.titleCandidateCache && typeof settings.titleCandidateCache === 'object' ? settings.titleCandidateCache : {})
    };
    cache[bucket] = {
      savedAt: Date.now(),
      items: normalized
    };
    await smb.saveSettings({ titleCandidateCache: cache });
  }

  async function takeCachedTitleCandidates(bucket, limit, options = {}) {
    const items = await loadTitleCandidateCache(bucket);
    if (!items.length) return [];
    const viewedChapters = options.viewedChapters || new Set();
    const blacklistedDirs = options.blacklistedDirs || new Set();
    const usedDirs = options.usedDirs || new Set();
    const selected = [];
    for (const item of items) {
      if (!item?.dir || blacklistedDirs.has(item.dir) || usedDirs.has(item.dir)) continue;
      if (item.chapterId && viewedChapters.has(item.chapterId)) continue;
      selected.push(item);
      usedDirs.add(item.dir);
      if (selected.length >= limit) break;
    }
    return selected;
  }

  async function loadSimilarHistory() {
    const settings = await smb.loadSettings();
    return settings?.similarHistory || {};
  }

  async function getVotedSimilarPairs(taskId) {
    const history = await loadSimilarHistory();
    return new Set(Array.isArray(history?.[taskId]) ? history[taskId] : []);
  }

  async function rememberSimilarVote(taskId, pairKey) {
    const settings = await smb.loadSettings();
    const history = { ...(settings?.similarHistory || {}) };
    const current = Array.isArray(history[taskId]) ? history[taskId] : [];
    if (current.includes(pairKey)) return;
    history[taskId] = [pairKey, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4);
    await smb.saveSettings({ similarHistory: history });
  }

  async function loadCommentHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.commentHistory) ? settings.commentHistory : [];
  }

  async function rememberCommentId(commentId) {
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.commentHistory) ? settings.commentHistory : [];
    if (current.includes(commentId)) return;
    await smb.saveSettings({ commentHistory: [commentId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadCommentVoteHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.commentVoteHistory) ? settings.commentVoteHistory : [];
  }

  async function rememberCommentVote(commentId) {
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.commentVoteHistory) ? settings.commentVoteHistory : [];
    if (current.includes(commentId)) return;
    await smb.saveSettings({ commentVoteHistory: [commentId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadCommentReplyHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.commentReplyHistory) ? settings.commentReplyHistory : [];
  }

  async function rememberCommentReply(commentId) {
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.commentReplyHistory) ? settings.commentReplyHistory : [];
    if (current.includes(commentId)) return;
    await smb.saveSettings({ commentReplyHistory: [commentId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadProfileHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.profileHistory) ? settings.profileHistory : [];
  }

  async function rememberProfileVisit(userId) {
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.profileHistory) ? settings.profileHistory : [];
    if (current.includes(userId)) return;
    await smb.saveSettings({ profileHistory: [userId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadFriendRequestHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.friendRequestHistory) ? settings.friendRequestHistory : [];
  }

  async function rememberFriendRequest(userId) {
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.friendRequestHistory) ? settings.friendRequestHistory : [];
    if (current.includes(userId)) return;
    await smb.saveSettings({ friendRequestHistory: [userId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadGuildRequestHistory() {
    const settings = await smb.loadSettings();
    return Array.isArray(settings?.guildRequestHistory) ? settings.guildRequestHistory : [];
  }

  async function rememberGuildRequest(rawDir) {
    const dir = String(rawDir || '').trim();
    if (!dir) return;
    const settings = await smb.loadSettings();
    const current = Array.isArray(settings?.guildRequestHistory) ? settings.guildRequestHistory : [];
    if (current.includes(dir)) return;
    await smb.saveSettings({ guildRequestHistory: [dir, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4) });
  }

  async function loadExchangeTargetHistory(currentUserId) {
    const ownerUserId = Number(currentUserId || 0);
    const settings = await smb.loadSettings();
    const historyOwnerUserId = Number(settings?.exchangeTargetHistoryOwnerUserId || 0);
    if (!ownerUserId) return [];
    if (historyOwnerUserId !== ownerUserId) {
      await smb.saveSettings({
        exchangeTargetHistoryOwnerUserId: ownerUserId,
        exchangeTargetHistory: []
      });
      return [];
    }
    return Array.isArray(settings?.exchangeTargetHistory)
      ? settings.exchangeTargetHistory.map(Number).filter(id => id > 0)
      : [];
  }

  async function rememberExchangeTarget(currentUserId, userId) {
    const ownerUserId = Number(currentUserId || 0);
    const targetUserId = Number(userId || 0);
    if (!ownerUserId || !targetUserId) return;
    const settings = await smb.loadSettings();
    const historyOwnerUserId = Number(settings?.exchangeTargetHistoryOwnerUserId || 0);
    const current = Array.isArray(settings?.exchangeTargetHistory)
      ? (historyOwnerUserId === ownerUserId ? settings.exchangeTargetHistory : [])
        .map(Number)
        .filter(id => id > 0 && id !== targetUserId)
      : [];
    await smb.saveSettings({
      exchangeTargetHistoryOwnerUserId: ownerUserId,
      exchangeTargetHistory: [targetUserId, ...current].slice(0, SEARCH_HISTORY_LIMIT * 4)
    });
  }

  async function submitChapterView(chapterId) {
    const result = await smb.apiPost('/api/activity/views/', { chapter: chapterId });
    chapterPageCache.clear();
    titleDetailsCache.clear();
    const recorded = await ReMangaRuntime.withDeadline(chrome.runtime.sendMessage({ action: 'rh_reading_accepted', chapterId }),
      30000, 'Чтение принято, но сохранение позиции не подтверждено');
    if (!recorded?.ok) throw new Error(recorded?.error || 'Не удалось сохранить позицию чтения');
    await Promise.all([
      smb.apiPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: 1 }).catch(error => {
        window.SMBP?.recordDiagnostic?.({
          level: 'warn',
          scope: 'tasks',
          type: 'chapter_view_page_failed',
          message: error?.message || String(error),
          details: { chapterId: Number(chapterId || 0) || null }
        }).catch(() => {});
      }),
      smb.apiPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: -1 }).catch(error => {
        window.SMBP?.recordDiagnostic?.({
          level: 'warn',
          scope: 'tasks',
          type: 'chapter_view_finish_failed',
          message: error?.message || String(error),
          details: { chapterId: Number(chapterId || 0) || null }
        }).catch(() => {});
      })
    ]);
    return result;
  }

  async function submitChapterLike(chapterId) {
    try {
      return await smb.apiPost('/api/v2/activity/vote/', {
        type: 'chapters', data: { vote_type: 0, chapter: chapterId }
      });
    } finally {
      // A vote toggles state. Never select the same chapter from a stale
      // unrated page after an accepted or uncertain response.
      chapterPageCache.clear();
    }
  }

  async function submitTitleRating(titleId, rating = 10) {
    const attempts = [
      { path: '/api/activity/ratings/', body: { title: titleId, rating } },
      { path: '/api/activity/ratings/', body: { title: titleId, score: rating } },
      { path: '/api/activity/rating/', body: { title: titleId, rating } },
      { path: '/api/activity/rating/', body: { title: titleId, score: rating } }
    ];
    let lastError = null;

    for (const attempt of attempts) {
      try {
        return await smb.apiPost(attempt.path, attempt.body);
      } catch (error) {
        lastError = error;
      }
    }

    throw lastError || new Error('Не удалось отправить оценку тайтла.');
  }

  async function submitComment(text) {
    return smb.apiPost('/api/activity/comments/', { text });
  }

  async function submitCommentReply(commentId, text) {
    return smb.apiPost('/api/activity/comments/', { text, reply_to: commentId });
  }

  async function submitCommentVote(commentId, type = 0) {
    return smb.apiPost('/api/activity/votes/', { comment: commentId, type });
  }

  async function deleteComment(commentId) {
    return smb.api(`/api/activity/comments/${commentId}/`, { method: 'DELETE' });
  }

  function isCommentingUnavailableError(error) {
    const message = String(error?.message || error || '').toLowerCase();
    return message.includes('вы не можете оставлять комментарии');
  }

  async function fetchTitleComments(titleId, page = 1) {
    const payload = await smb.apiGet(`/api/v2/activity/comments/?page=${page}&title_id=${titleId}`);
    return Array.isArray(payload) ? payload : [];
  }

  async function fetchSimilarTitles(dir, limit = 5) {
    const payload = await smb.apiGet(`/api/v2/titles/${dir}/similar/?count=${limit}`);
    return Array.isArray(payload?.results) ? payload.results : [];
  }

  async function submitSimilarVote(title1Dir, title2Dir, voteType = 0) {
    return smb.apiPost('/api/activity/vote-similar/', {
      vote_type: voteType,
      title1_dir: title1Dir,
      title2_dir: title2Dir
    });
  }

  async function fetchCurrentUser() {
    return smb.apiGet('/api/v2/users/current/');
  }

  async function fetchUserProfile(userId) {
    return smb.apiGet(`/api/v2/users/${userId}/`);
  }

  async function submitProfileVisitDirect(userId) {
    const profileId = Number(userId || 0);
    if (!profileId) throw new Error('Не передан пользователь для посещения профиля.');

    const profileUrl = `/user/${profileId}/about`;
    const [profile] = await Promise.all([
      fetchUserProfile(profileId),
      smb.api(profileUrl, {
        maxRequestsPerMinute: 90
      }).catch(() => null)
    ]);

    return {
      userId: profileId,
      username: profile?.username || `user-${profileId}`,
      profileUrl
    };
  }

  async function submitOwnProfileVisitDirect() {
    const currentUser = await fetchCurrentUser();
    const userId = Number(currentUser?.content?.id || currentUser?.id || 0);
    if (!userId) throw new Error('Не удалось определить текущего пользователя.');
    return submitProfileVisitDirect(userId);
  }

  async function submitFriendRequest(currentUserId, toUserId) {
    return smb.apiPost(`/api/v2/users/${currentUserId}/friends-requests/`, {
      user_id: currentUserId,
      to_user: toUserId
    });
  }

  // No-trace: после зачёта задачи «Дружеский жест» отменяем ТОЛЬКО заявки, отправленные в ЭТОМ прогоне
  // (по to_user.id из sentUserIds). Старые/ручные заявки не трогаем. Награда уже забрана — прогресс не
  // откатывается (отмена pending-заявки её не аннулирует). DELETE подтверждён живьём (Allow: …DELETE…).
  async function cancelFriendTaskRequests(currentUserId, sentUserIds, progressCb) {
    const owner = Number(currentUserId || 0);
    const targets = new Set((sentUserIds || []).map(Number).filter(Boolean));
    if (!owner || !targets.size) return 0;
    let removed = 0;
    try {
      const data = await smb.apiGet(`/api/v2/users/${owner}/friends-requests/?count=50&page=1`);
      const list = data?.content?.results || data?.results || [];
      for (const req of list) {
        const toId = Number(req?.to_user?.id || 0);
        const fromId = Number(req?.from_user?.id || 0);
        if (fromId !== owner || !targets.has(toId) || Number(req?.status) !== 1 || !req?.id) continue;
        try {
          await smb.apiDelete(`/api/v2/users/${owner}/friends-requests/${req.id}/`);
          removed += 1;
          progressCb?.(`Отменяю заявку (без следа): ${req?.to_user?.username || toId}`);
        } catch (_error) { /* тихо — не критично для задачи */ }
        await smb.sleep(300);
      }
    } catch (_error) { /* список не получили — оставляем как есть */ }
    return removed;
  }

  async function listExchangeableCards(userId, page = 1, count = 20) {
    return smb.apiGet(`/api/v2/inventory/items/cards/${userId}/?count=${count}&ordering=-id&is_favorite=false&is_exchangeable=true&card__is_exchangeable=true&page=${page}`);
  }

  async function listUserExchanges(userId, page = 1) {
    return smb.apiGet(`/api/v2/inventory/${userId}/exchanges/?ordering=-id&page=${page}`);
  }

  async function getExchangeDetail(userId, exchangeId) {
    return smb.apiGet(`/api/v2/inventory/${userId}/exchanges/${exchangeId}/`);
  }

  async function createExchangeOffer(currentUserId, payload) {
    return smb.api(`/api/v2/inventory/${currentUserId}/exchanges/`, {
      method: 'POST',
      body: payload
    });
  }

  async function patchExchangeOffer(userId, exchangeId, payload) {
    return smb.api(`/api/v2/inventory/${userId}/exchanges/${exchangeId}/`, {
      method: 'PATCH',
      body: payload
    });
  }

  async function fetchGuildTopDirs(limit = 40) {
    const publicOpen = [];
    const fallback = [];
    const seen = new Set();

    const addGuild = (guild, bucket) => {
      const dir = String(guild?.dir || '').trim();
      if (!dir || seen.has(dir)) return;
      seen.add(dir);
      bucket.push(dir);
    };

    for (let page = 1; page <= 8 && (publicOpen.length + fallback.length) < limit * 2; page += 1) {
      const payload = await smb.apiGet(`/api/v2/clubs/?page=${page}&count=20`).catch(() => null);
      const results = Array.isArray(payload?.results) ? payload.results : [];
      if (!results.length) break;

      for (const guild of results) {
        const capacity = Number(guild?.max_members_count || 0) + Number(guild?.regression?.bonuses?.additional_members_count || 0);
        const hasOpenSlot = capacity <= 0 || Number(guild?.members_count || 0) < capacity;
        if (guild?.is_public && hasOpenSlot) {
          addGuild(guild, publicOpen);
        } else {
          addGuild(guild, fallback);
        }
      }

      if (!payload?.next) break;
    }

    const ordered = [...publicOpen, ...fallback].slice(0, limit);
    if (ordered.length) return ordered;

    const html = await smb.api('/guild/top');
    const matches = String(html || '').matchAll(/\/guild\/([^/"?#]+)\/about/g);
    for (const match of matches) {
      const dir = String(match?.[1] || '').trim();
      if (!dir || seen.has(dir)) continue;
      seen.add(dir);
      ordered.push(dir);
      if (ordered.length >= limit) break;
    }

    return ordered;
  }

  function sendRuntimeMessage(message) {
    return new Promise((resolve, reject) => {
      chrome.runtime.sendMessage(message, response => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
          return;
        }
        if (
          (message?.type === 'smbp_run_remanga_api' || message?.type === 'smbp_run_profile_context_api') &&
          response &&
          Number.isFinite(Number(response.status || 0))
        ) {
          resolve(response);
          return;
        }
        if (!response?.ok) {
          reject(new Error(response?.error || 'Фоновый сценарий не выполнился.'));
          return;
        }
        resolve(response);
      });
    });
  }

  function remangaApiResponseError(response, endpoint) {
    const status = Number(response?.status || 0);
    const raw = extractApiErrorMessage(response?.data) || response?.text || '';
    const message = /<!doctype|<html|<head|<body/i.test(raw)
      ? (status === 404 ? 'Адрес API больше недоступен' : 'Сайт вернул HTML вместо ответа API')
      : String(raw || 'API-запрос завершился ошибкой.').slice(0, 300);
    const error = new Error(`${message} (HTTP ${status}, ${String(endpoint).split('?')[0]})`);
    error.status = status;
    return error;
  }

  async function runRemangaApiRequest(endpoint, options = {}) {
    const response = await sendRuntimeMessage({
      type: 'smbp_run_remanga_api',
      endpoint,
      method: options.method || 'GET',
      body: options.body,
      headers: options.headers
    });

    if (Array.isArray(options.acceptStatuses) && options.acceptStatuses.length) {
      if (!options.acceptStatuses.includes(Number(response?.status || 0))) {
        throw remangaApiResponseError(response, endpoint);
      }
      return response;
    }

    if (!response?.ok) {
      throw remangaApiResponseError(response, endpoint);
    }

    return response;
  }

  async function runProfileContextApiRequest(profileUrl, endpoint, options = {}) {
    const response = await sendRuntimeMessage({
      type: 'smbp_run_profile_context_api',
      url: profileUrl,
      endpoint,
      method: options.method || 'GET',
      body: options.body,
      headers: options.headers
    });

    if (Array.isArray(options.acceptStatuses) && options.acceptStatuses.length) {
      if (!options.acceptStatuses.includes(Number(response?.status || 0))) {
        const detail = extractApiErrorMessage(response?.data) || response?.text || `HTTP ${response?.status || 0}`;
        throw new Error(detail);
      }
      return response;
    }

    if (!response?.ok) {
      const detail = extractApiErrorMessage(response?.data) || response?.text || 'Profile-context API завершился ошибкой.';
      throw new Error(detail);
    }

    return response;
  }

  function extractApiErrorMessage(payload) {
    if (!payload) return '';
    if (typeof payload === 'string') return payload.trim();
    if (typeof payload?.detail === 'string') return payload.detail.trim();
    if (Array.isArray(payload?.detail) && payload.detail.length) {
      const firstDetail = payload.detail[0];
      if (typeof firstDetail === 'string') return firstDetail.trim();
      if (typeof firstDetail?.message === 'string') return firstDetail.message.trim();
    }
    if (typeof payload?.message === 'string') return payload.message.trim();
    if (Array.isArray(payload?.non_field_errors) && payload.non_field_errors.length) {
      return String(payload.non_field_errors[0] || '').trim();
    }
    return '';
  }

  const INVENTORY_CATEGORY_META = {
    avatars: {
      shopType: 'avatars',
      filterBy: 'avatar',
      currentUserKey: 'avatar',
      imageItemType: 'avatar',
      label: 'аватары'
    },
    wallpapers: {
      shopType: 'wallpapers',
      filterBy: 'wallpaper',
      currentUserKey: 'wallpaper',
      imageItemType: 'wallpaper',
      label: 'обои'
    },
    frames: {
      shopType: 'frames',
      filterBy: 'frame',
      currentUserKey: 'frame',
      imageItemType: 'frame',
      label: 'рамки'
    },
    theme: {
      shopType: 'theme',
      filterBy: 'theme',
      currentUserKey: 'theme',
      imageItemType: 'theme',
      label: 'темы'
    }
  };

  function normalizeInventoryAssetUrl(value) {
    if (!value) return '';
    try {
      const url = new URL(String(value), REMANGA_API_ORIGIN);
      return decodeURIComponent(url.pathname)
        .replace(/^\/media(?=\/)/i, '')
        .toLowerCase();
    } catch (_error) {
      return decodeURIComponent(String(value || ''))
        .replace(/^\/?media(?=\/)/i, '')
        .replace(/^(?!\/)/, '/')
        .toLowerCase();
    }
  }

  function readInventoryAssetFromUser(user, categoryKey) {
    const userKey = INVENTORY_CATEGORY_META[categoryKey]?.currentUserKey || categoryKey;
    const asset = user?.[userKey];
    if (!asset) return '';
    if (categoryKey === 'theme') {
      return asset?.cover?.high || asset?.cover?.mid || asset?.cover?.low || asset?.cover?.original || '';
    }
    if (categoryKey === 'avatars') {
      return asset?.high || asset?.mid || asset?.low || asset?.original || asset?.image?.high || asset?.image?.mid || '';
    }
    return asset?.high || asset?.mid || asset?.low || asset?.original || '';
  }

  function parseEmbeddedInventoryState(html) {
    const source = String(html || '');
    const marker = 'window["__RQ_R_5b_"]';
    if (!source.includes(marker)) return [];

    const entries = [];
    let searchIndex = 0;

    while (searchIndex < source.length) {
      const pushIndex = source.indexOf(`${marker}.push(`, searchIndex);
      if (pushIndex < 0) break;

      const objectStart = source.indexOf('{', pushIndex);
      if (objectStart < 0) break;

      let depth = 0;
      let inString = false;
      let escaped = false;
      let objectEnd = -1;

      for (let index = objectStart; index < source.length; index += 1) {
        const char = source[index];

        if (inString) {
          if (escaped) {
            escaped = false;
            continue;
          }
          if (char === '\\') {
            escaped = true;
            continue;
          }
          if (char === '"') {
            inString = false;
          }
          continue;
        }

        if (char === '"') {
          inString = true;
          continue;
        }

        if (char === '{') {
          depth += 1;
          continue;
        }

        if (char === '}') {
          depth -= 1;
          if (depth === 0) {
            objectEnd = index;
            break;
          }
        }
      }

      if (objectEnd < 0) break;

      const raw = source.slice(objectStart, objectEnd + 1);
      try {
        entries.push(JSON.parse(raw));
      } catch (_error) {
        // Ignore malformed dehydrated chunks and keep scanning.
      }

      searchIndex = objectEnd + 1;
    }

    return entries;
  }

  function extractCustomizationItemsByRegex(html, shopType) {
    const source = String(html || '');
    const variants = new Set([String(shopType || '').toLowerCase()]);
    if (shopType === 'wallpapers') variants.add('wallpaper');
    if (shopType === 'frames') variants.add('frame');
    if (shopType === 'theme') variants.add('themes');

    if (![...variants].some(value => source.toLowerCase().includes(value))) return [];

    const results = [];
    const seen = new Set();
    const pattern = /"id":(\d+)[^{}]{0,600}?"(?:image|cover|asset)":\{"(?:high|mid)":"([^"]+)"/g;
    for (const match of source.matchAll(pattern)) {
      const id = Number(match?.[1] || 0);
      const imageUrl = String(match?.[2] || '');
      if (!id || !imageUrl) continue;
      const normalizedAsset = normalizeInventoryAssetUrl(imageUrl);
      if (!normalizedAsset || seen.has(id)) continue;
      seen.add(id);
      results.push({
        id,
        title: '',
        imageUrl,
        normalizedAsset,
        raw: null
      });
    }

    return results;
  }

  function extractCustomizationItemsFromHtml(html, shopType) {
    const entries = parseEmbeddedInventoryState(html);
    const variants = new Set([String(shopType || '').toLowerCase()]);
    if (shopType === 'wallpapers') variants.add('wallpaper');
    if (shopType === 'frames') variants.add('frame');
    if (shopType === 'theme') variants.add('themes');
    const items = [];

    for (const entry of entries) {
      const queries = Array.isArray(entry?.queries) ? entry.queries : [];
      for (const query of queries) {
        const serializedKey = JSON.stringify(query?.queryKey || '');
        if (!variants.size || ![...variants].some(value => serializedKey.toLowerCase().includes(value))) continue;
        const pages = query?.state?.data?.json?.pages;
        if (!Array.isArray(pages)) continue;
        for (const page of pages) {
          const results = Array.isArray(page?.results) ? page.results : [];
          for (const result of results) items.push(result);
        }
      }
    }

    return items;
  }

  function coerceCustomizationCandidate(item) {
    const candidateId = Number(
      item?.id ||
      item?.item_id ||
      item?.inventory_id ||
      item?.user_item_id ||
      item?.customization_id ||
      item?.pk ||
      0
    );
    const imageUrl = item?.image?.high ||
      item?.image?.mid ||
      item?.image_item?.image?.high ||
      item?.image_item?.image?.mid ||
      item?.theme?.cover?.high ||
      item?.theme?.cover?.mid ||
      item?.cover?.high ||
      item?.cover?.mid ||
      item?.icon ||
      item?.asset?.high ||
      item?.asset?.mid ||
      '';
    const title = String(
      item?.name ||
      item?.title ||
      item?.label ||
      item?.theme?.name ||
      item?.image_item?.name ||
      item?.item?.name ||
      ''
    ).trim();

    return {
      id: candidateId,
      title,
      imageUrl,
      normalizedAsset: normalizeInventoryAssetUrl(imageUrl),
      imageItemType: String(item?.image_item?.type || item?.item?.type || item?.type || '').trim().toLowerCase(),
      isUsing: Boolean(item?.is_using || item?.is_equipped || item?.active),
      raw: item
    };
  }

  async function listCustomizationInventoryCandidates(plan, categoryKey) {
    const categoryMeta = INVENTORY_CATEGORY_META[categoryKey];
    if (!categoryMeta || !Number(plan?.userId || 0)) return [];

    const results = [];
    const seen = new Set();

    for (let page = 1; page <= 10; page += 1) {
      const endpoint = `/api/v2/inventory/items/customizations/${Number(plan.userId)}/?item_type=${encodeURIComponent(categoryMeta.imageItemType || categoryKey)}&page=${page}`;
      const response = await runRemangaApiRequest(endpoint);
      const items = Array.isArray(response?.data?.results) ? response.data.results : [];
      const normalized = items
        .map(coerceCustomizationCandidate)
        .filter(item => {
          if (item.id <= 0 || !item.normalizedAsset || seen.has(item.id)) return false;
          const expectedType = String(categoryMeta.imageItemType || '').toLowerCase();
          return !expectedType || !item.imageItemType || item.imageItemType === expectedType;
        });

      for (const item of normalized) {
        seen.add(item.id);
        results.push(item);
      }

      if (!items.length || !response?.data?.next) {
        break;
      }
    }

    return results;
  }

  async function equipCustomizationItem(plan, categoryKey, itemId) {
    if (!Number(itemId || 0)) {
      throw new Error('Не удалось определить предмет кастомизации для API.');
    }
    await assertCustomizationOwner(plan);

    // Сайт перевёл эквип на /api/v2/inventory/items/put-on/ (тело { item_id }).
    // Старый /api/inventory/{uid}/ ({ item }) теперь отдаёт 404.
    return runRemangaApiRequest('/api/v2/inventory/items/put-on/', {
      method: 'POST',
      body: {
        item_id: Number(itemId)
      }
    });
  }

  async function unequipCustomizationItem(plan, itemId) {
    if (!Number(itemId || 0)) {
      throw new Error('Не удалось определить предмет кастомизации для снятия.');
    }
    await assertCustomizationOwner(plan);

    return runRemangaApiRequest('/api/v2/inventory/items/take-off/', {
      method: 'POST',
      body: {
        item_id: Number(itemId)
      },
      acceptStatuses: [200, 201, 204]
    });
  }

  async function assertCustomizationOwner(plan) {
    const user = await fetchCurrentUser();
    if (!Number(plan?.userId) || Number(user?.id) !== Number(plan.userId)) {
      throw new Error('Аккаунт изменился — смена оформления остановлена.');
    }
    return user;
  }

  async function restoreCustomizationViaApi(plan, restorePlan) {
    if (!restorePlan) return { restored: true, skipped: true };

    if (Number(restorePlan.itemId || 0) > 0) {
      await equipCustomizationItem(plan, restorePlan.categoryKey, Number(restorePlan.itemId || 0));
      const user = await assertCustomizationOwner(plan);
      if (restorePlan.imageUrl && normalizeInventoryAssetUrl(readInventoryAssetFromUser(user, restorePlan.categoryKey)) !== normalizeInventoryAssetUrl(restorePlan.imageUrl)) {
        throw new Error('Сервер не подтвердил возврат исходного оформления.');
      }
      return {
        restored: true,
        categoryKey: restorePlan.categoryKey,
        itemId: Number(restorePlan.itemId || 0)
      };
    }

    if (restorePlan.unequip) {
      await unequipCustomizationItem(plan, Number(restorePlan.removeItemId || 0));
      const user = await assertCustomizationOwner(plan);
      if (restorePlan.imageUrl && normalizeInventoryAssetUrl(readInventoryAssetFromUser(user, restorePlan.categoryKey)) === normalizeInventoryAssetUrl(restorePlan.imageUrl)) {
        throw new Error('Сервер не подтвердил снятие временного предмета.');
      }
      return {
        restored: true,
        categoryKey: restorePlan.categoryKey,
        unequipped: true
      };
    }

    return { restored: true, skipped: true };
  }

  async function swapCustomizationViaApi(plan, categoryKey) {
    const categoryMeta = INVENTORY_CATEGORY_META[categoryKey];
    if (!categoryMeta) return null;

    const currentAsset = normalizeInventoryAssetUrl(plan?.equippedImages?.[categoryKey] || '');
    const candidates = await listCustomizationInventoryCandidates(plan, categoryKey);
    const equippedCandidate = candidates.find(item => currentAsset && item.normalizedAsset === currentAsset)
      || candidates.find(item => item.isUsing && item.normalizedAsset);
    // Uploaded avatars and unavailable old items cannot be restored by item id.
    // Try another category instead of replacing one and then clearing it.
    if (currentAsset && !equippedCandidate) return null;
    const effectiveCurrentAsset = equippedCandidate?.normalizedAsset || currentAsset;
    const alternative = candidates.find(item => item.normalizedAsset && item.normalizedAsset !== effectiveCurrentAsset);
    if (!alternative) return null;

    try {
      await equipCustomizationItem(plan, categoryKey, alternative.id);
      await smb.sleep(900);
      const currentUserAfter = await assertCustomizationOwner(plan);
      const changedAsset = normalizeInventoryAssetUrl(readInventoryAssetFromUser(currentUserAfter, categoryKey));
      if (changedAsset !== alternative.normalizedAsset) {
        throw new Error(`Сайт не применил другой предмет через API (${categoryMeta.label}).`);
      }
    } catch (error) {
      const original = equippedCandidate
        ? { categoryKey, itemId: equippedCandidate.id, imageUrl: equippedCandidate.imageUrl }
        : { categoryKey, unequip: true, removeItemId: alternative.id, imageUrl: alternative.imageUrl };
      try { await restoreCustomizationViaApi(plan, original); }
      catch (restoreError) { throw new Error(`${error.message} Возврат исходного предмета: ${restoreError.message}`); }
      throw error;
    }

    return {
      categoryKey,
      categoryLabel: categoryMeta.label,
      itemId: alternative.id,
      imageUrl: alternative.imageUrl,
      title: alternative.title || `${categoryMeta.label} #${alternative.id}`,
      equippedItemId: Number(equippedCandidate?.id || 0) || null,
      equippedImage: equippedCandidate?.imageUrl || '',
      equippedTitle: equippedCandidate?.title || ''
    };
  }

  async function buildInventoryPlan() {
    const currentUser = await fetchCurrentUser();
    const userId = Number(currentUser?.id || 0);
    if (!userId) throw new Error('Не удалось определить текущего пользователя.');

    return {
      userId,
      inventoryUrl: siteUrl(`/user/${userId}/inventory?type=customization&shopType=wallpapers`),
      categoryUrls: {
        avatars: siteUrl(`/user/${userId}/inventory?type=customization&shopType=avatars`),
        wallpapers: siteUrl(`/user/${userId}/inventory?type=customization&shopType=wallpapers`),
        frames: siteUrl(`/user/${userId}/inventory?type=customization&shopType=frames`),
        theme: siteUrl(`/user/${userId}/inventory?type=customization&shopType=theme`)
      },
      equippedImages: {
        avatars: currentUser?.avatar?.high || currentUser?.avatar?.mid || currentUser?.avatar?.image?.high || currentUser?.avatar?.image?.mid || '',
        wallpapers: currentUser?.wallpaper?.high || currentUser?.wallpaper?.mid || '',
        frames: currentUser?.frame?.high || currentUser?.frame?.mid || '',
        theme: currentUser?.theme?.cover?.high || currentUser?.theme?.cover?.mid || ''
      },
      profileUrl: siteUrl(`/user/${userId}/about`)
    };
  }

  async function collectProfileCandidateIds(currentId, visitedProfiles, limit) {
    const fallbackIds = [24, 627468, 474677, 80189, 78208, 47343, 1, 2, 3];
    const candidates = [];
    const seen = new Set();

    const addCandidate = userId => {
      const normalizedId = Number(userId || 0);
      if (!normalizedId || normalizedId === currentId || visitedProfiles.has(normalizedId) || seen.has(normalizedId)) {
        return;
      }
      seen.add(normalizedId);
      candidates.push(normalizedId);
    };

    fallbackIds.forEach(addCandidate);

    if (candidates.length >= limit) {
      return candidates.slice(0, limit);
    }

    const dirs = await getCommentSourceDirs(Math.max(limit * 2, 12)).catch(() => []);
    for (const dir of dirs) {
      if (candidates.length >= limit) break;
      const details = await getTitleDetails(dir).catch(() => null);
      const titleId = Number(details?.id || 0);
      const countComments = Number(details?.count_comments || 0);
      if (!titleId || !countComments) continue;

      const maxPages = Math.min(3, Math.max(1, Math.ceil(countComments / 10)));
      for (let page = 1; page <= maxPages; page += 1) {
        if (candidates.length >= limit) break;
        const comments = await fetchTitleComments(titleId, page).catch(() => []);
        if (!comments.length) break;

        for (const comment of comments) {
          addCandidate(comment?.user?.id);
          if (candidates.length >= limit) break;
        }
      }
    }

    return candidates.slice(0, limit);
  }

  async function buildProfilePlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const currentUser = await fetchCurrentUser();
    const currentId = Number(currentUser?.id || 0);
    const visitedProfiles = new Set(await loadProfileHistory());
    const limit = Math.max(remaining * 5, 8);
    const candidates = await collectProfileCandidateIds(currentId, visitedProfiles, limit);

    return {
      remaining,
      selectedUserIds: candidates.slice(0, Math.max(remaining * 3, 3))
    };
  }

  async function buildFriendRequestPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const currentUser = await fetchCurrentUser();
    const currentId = Number(currentUser?.id || 0);
    const requestedUsers = new Set(await loadFriendRequestHistory());
    const limit = Math.max(remaining * 8, 12);
    const candidates = shuffleArray(await collectProfileCandidateIds(currentId, requestedUsers, limit));
    const selectedUserIds = [];

    for (const userId of candidates) {
      if (selectedUserIds.length >= Math.max(remaining * 3, 3)) break;
      const profile = await fetchUserProfile(userId).catch(() => null);
      const status = String(profile?.friend_status || '');
      if (!profile?.id || status !== 'no_friends') continue;
      selectedUserIds.push({
        userId,
        username: profile?.username || `user-${userId}`,
        friendStatus: status
      });
    }

    return {
      remaining,
      currentUserId: currentId,
      selectedUserIds
    };
  }

  async function buildGuildJoinPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const requestedGuilds = new Set(await loadGuildRequestHistory());
    const dirs = await fetchGuildTopDirs(Math.max(remaining * 8, 24));
    const selectedGuilds = dirs
      .filter(dir => !requestedGuilds.has(dir))
      .slice(0, Math.max(remaining * 4, 8))
      .map(dir => ({
        dir,
        url: siteUrl(`/guild/${dir}/about`)
      }));

    return {
      remaining,
      selectedGuilds
    };
  }

  async function buildOpinionRatingPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const selectedVotes = [];
    const selectedUrls = [];
    const seenUrls = new Set();
    const votedCommentIds = new Set(await loadCommentVoteHistory());
    const currentUser = await fetchCurrentUser().catch(() => null);
    const currentUserId = Number(currentUser?.id || 0);
    const limit = Math.max(remaining * 4, 10);

    const commentSourceDirs = await getCommentSourceDirs(Math.max(limit * 2, 16));

    for (const dir of commentSourceDirs) {
      if (selectedVotes.length >= limit) break;

      const details = await getTitleDetails(dir).catch(() => null);
      const titleId = Number(details?.id || 0);
      const countComments = Number(details?.count_comments || 0);
      if (!titleId || !countComments) continue;
      const titleUrl = siteUrl(`/manga/${dir}/main`);
      if (!seenUrls.has(titleUrl)) {
        seenUrls.add(titleUrl);
        selectedUrls.push(titleUrl);
      }

      const maxPages = Math.min(4, Math.max(1, Math.ceil(countComments / 10)));
      for (let page = 1; page <= maxPages; page += 1) {
        const comments = await fetchTitleComments(titleId, page).catch(() => []);
        if (!comments.length) break;

        for (const comment of comments) {
          const commentId = Number(comment?.id || 0);
          const authorId = Number(comment?.user?.id || 0);
          if (!commentId || votedCommentIds.has(commentId) || (currentUserId && authorId === currentUserId)) continue;

          selectedVotes.push({
            commentId,
            titleId,
            titleDir: dir,
            titleName: details?.main_name || details?.secondary_name || dir,
            author: comment?.user?.username || 'unknown',
            score: Number(comment?.score || 0)
          });
          votedCommentIds.add(commentId);

          if (selectedVotes.length >= limit) break;
        }

        if (selectedVotes.length >= limit) break;
      }
    }

    return {
      remaining,
      selectedVotes,
      selectedUrls
    };
  }

  async function buildCommentReplyPlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const selectedReplies = [];
    const repliedCommentIds = new Set(await loadCommentReplyHistory());
    const currentUser = await fetchCurrentUser().catch(() => null);
    const currentUserId = Number(currentUser?.id || 0);
    const limit = Math.max(remaining * 3, 6);

    const commentSourceDirs = await getCommentSourceDirs(Math.max(limit * 2, 16));

    for (const dir of commentSourceDirs) {
      if (selectedReplies.length >= limit) break;

      const details = await getTitleDetails(dir).catch(() => null);
      const titleId = Number(details?.id || 0);
      const countComments = Number(details?.count_comments || 0);
      if (!titleId || !countComments) continue;

      const maxPages = Math.min(4, Math.max(1, Math.ceil(countComments / 10)));
      for (let page = 1; page <= maxPages; page += 1) {
        const comments = await fetchTitleComments(titleId, page).catch(() => []);
        if (!comments.length) break;

        for (const comment of comments) {
          const commentId = Number(comment?.id || 0);
          const authorId = Number(comment?.user?.id || 0);
          const repliesCount = Number(comment?.count_replies || 0);
          if (!commentId || repliedCommentIds.has(commentId) || (currentUserId && authorId === currentUserId)) continue;
          if (repliesCount > 12) continue;

          selectedReplies.push({
            commentId,
            titleId,
            titleDir: dir,
            titleName: details?.main_name || details?.secondary_name || dir,
            author: comment?.user?.username || 'unknown',
            repliesCount
          });
          repliedCommentIds.add(commentId);

          if (selectedReplies.length >= limit) break;
        }

        if (selectedReplies.length >= limit) break;
      }
    }

    return {
      remaining,
      selectedReplies
    };
  }

  async function buildSearchTaskPlan(task, options = {}) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const field = getSearchField(task);
    const tagNames = extractTagNames(task);
    const visitedDirs = await getVisitedDirs(task.id);
    const failedDirs = await getFailedSearchDirs(task.id);
    const blacklistedDirs = await getBlacklistedTitleDirs(`search:${field}`);

    if (!remaining) {
      return {
        field,
        tagNames,
        remaining,
        candidates: []
      };
    }

    if (!tagNames.length) {
      throw new Error('Не удалось разобрать теги из описания задачи.');
    }

    const previewMode = Boolean(options.preview);
    const selectionLimit = previewMode ? Math.max(remaining, 3) : Math.max(remaining + 1, 3);
    const minimumStrongCandidates = Math.max(remaining, 1);
    const cacheBucket = getSearchCandidateCacheBucket(field, task, tagNames);
    const selectedTitles = [];
    const seenDirs = new Set();
    const probedDirs = new Set();
    const diagnostics = { checkedTitles: 0, noUnreadFreeChapters: 0, blockedTitles: 0, errors: [] };
    const cachedTitles = await takeCachedTitleCandidates(cacheBucket, selectionLimit, {
      blacklistedDirs: new Set([...visitedDirs, ...failedDirs, ...blacklistedDirs]),
      usedDirs: new Set()
    });

    // Revalidate the small persistent shortlist before touching the catalog.
    // This both refreshes a chapter that may have been read since caching and
    // guarantees that a cache entry still carries one of this exact task's tags.
    for (let index = 0; index < cachedTitles.length; index += FILTER_CHAPTER_PROBE_BATCH_SIZE) {
      const batch = cachedTitles.slice(index, index + FILTER_CHAPTER_PROBE_BATCH_SIZE);
      const settled = await Promise.allSettled(batch.map(async item => {
        probedDirs.add(item.dir); diagnostics.checkedTitles++;
        const details = await getTitleDetails(item.dir);
        const matchedTags = getMatchedTagNames(details, field, tagNames);
        if (!matchedTags.length || getTitleLicenseBlockReason(details)) { diagnostics.blockedTitles++; return null; }
        const freeChapter = (await getFreeChapters(item.dir, 1, { strictErrors: true, requireFree: true }))[0];
        if (!freeChapter?.id) { diagnostics.noUnreadFreeChapters++; return null; }
        return {
          ...item,
          rus_name: item.rus_name || getReadableTitleName(details),
          _matchedTags: matchedTags,
          _matchScore: matchedTags.length,
          chapterId: freeChapter.id,
          chapterUrl: freeChapter.url
        };
      }));
      for (const result of settled) {
        if (result.status === 'fulfilled' && result.value) { selectedTitles.push(result.value); seenDirs.add(result.value.dir); }
        else if (result.status === 'rejected') diagnostics.errors.push(String(result.reason?.message || result.reason).slice(0, 180));
      }
    }

    if (selectedTitles.length >= minimumStrongCandidates) {
      return {
        field,
        tagNames,
        remaining,
        resolvedTags: tagNames.map(name => ({ id: null, name })),
        candidates: selectedTitles,
        allCandidates: selectedTitles,
        minMatchScore: 1,
        maxMatchScore: Math.max(...selectedTitles.map(item => Number(item._matchScore || 1))),
        selectedTitles: selectedTitles.slice(0, selectionLimit),
        diagnostics,
        fromCache: true
      };
    }

    const candidateMap = createCandidateMap();
    let resolvedTags = [];

    const candidateTarget = previewMode
      ? Math.max(selectionLimit * 4, 18)
      : Math.max(selectionLimit * 4, 24);
    resolvedTags = await collectFilterCandidates(field, tagNames, candidateMap, candidateTarget);
    if (!resolvedTags.length) {
      throw new Error('Не удалось найти ID нужных жанров или категорий для фильтра каталога.');
    }

    const matchTags = resolvedTags.length ? resolvedTags : tagNames;

    async function buildCandidates(ignoreHistory = false) {
      const candidates = await enrichCandidates(
        field,
        matchTags,
        candidateMap,
        ignoreHistory ? new Set() : visitedDirs,
        ignoreHistory ? blacklistedDirs : new Set([...failedDirs, ...blacklistedDirs]),
        Math.max(selectionLimit * 2, remaining * 4, 12)
      );
      const {
        candidates: strongCandidates,
        minMatchScore,
        maxMatchScore
      } = filterStrongTagCandidates(candidates, matchTags);
      return {
        candidates,
        strongCandidates,
        minMatchScore,
        maxMatchScore
      };
    }

    let {
      candidates,
      strongCandidates,
      minMatchScore,
      maxMatchScore
    } = await buildCandidates(false);

    if (strongCandidates.length < minimumStrongCandidates) {
      ({
        candidates,
        strongCandidates,
        minMatchScore,
        maxMatchScore
      } = await buildCandidates(true));
    }

    const coveredTagKeys = new Set();
    for (const title of selectedTitles) {
      for (const tagName of title._matchedTags || []) coveredTagKeys.add(getTagCoverageKey(tagName));
    }

    async function collectSelectableTitles(source, options = {}) {
      const preferUncoveredTags = Boolean(options.preferUncoveredTags);
      const orderedSource = preferUncoveredTags
        ? [...source].sort((left, right) => {
          const leftUncovered = (left?._matchedTags || []).filter(tag => !coveredTagKeys.has(getTagCoverageKey(tag))).length;
          const rightUncovered = (right?._matchedTags || []).filter(tag => !coveredTagKeys.has(getTagCoverageKey(tag))).length;
          if (rightUncovered !== leftUncovered) return rightUncovered - leftUncovered;
          if (right._matchScore !== left._matchScore) return Number(right._matchScore || 0) - Number(left._matchScore || 0);
          if (right._rarityScore !== left._rarityScore) return Number(right._rarityScore || 0) - Number(left._rarityScore || 0);
          return Number(right.avg_rating || 0) - Number(left.avg_rating || 0);
        })
        : source;

      const eligibleSource = orderedSource.filter(title => {
        if (!title?.dir || seenDirs.has(title.dir) || probedDirs.has(title.dir) || blacklistedDirs.has(title.dir)) return false;
        if (getTitleLicenseBlockReason(title)) { diagnostics.blockedTitles++; probedDirs.add(title.dir); return false; }
        const uncoveredMatches = (title._matchedTags || []).filter(tag => !coveredTagKeys.has(getTagCoverageKey(tag)));
        if (preferUncoveredTags && !uncoveredMatches.length) return false;
        return true;
      });

      for (let index = 0; index < eligibleSource.length && selectedTitles.length < selectionLimit; index += FILTER_CHAPTER_PROBE_BATCH_SIZE) {
        if (selectedTitles.length >= selectionLimit) break;
        const batch = eligibleSource.slice(index, index + FILTER_CHAPTER_PROBE_BATCH_SIZE);
        const settled = await Promise.allSettled(batch.map(async title => {
          probedDirs.add(title.dir); diagnostics.checkedTitles++;
          const freeChapter = (await getFreeChapters(title.dir, 1, { strictErrors: true, requireFree: true }))[0];
          if (!freeChapter?.id) diagnostics.noUnreadFreeChapters++;
          return { title, freeChapter };
        }));

        for (const result of settled) {
          if (selectedTitles.length >= selectionLimit) break;
          if (result.status !== 'fulfilled') { diagnostics.errors.push(String(result.reason?.message || result.reason).slice(0, 180)); continue; }
          const { title, freeChapter } = result.value || {};
          if (!title?.dir || seenDirs.has(title.dir) || !freeChapter?.id) continue;
          const uncoveredMatches = (title._matchedTags || []).filter(tag => !coveredTagKeys.has(getTagCoverageKey(tag)));
          if (preferUncoveredTags && !uncoveredMatches.length) continue;

          seenDirs.add(title.dir);
          for (const tagName of title._matchedTags || []) {
            coveredTagKeys.add(getTagCoverageKey(tagName));
          }
          selectedTitles.push({
            ...title,
            chapterId: freeChapter.id,
            chapterUrl: freeChapter.url
          });
        }
      }
    }

    await collectSelectableTitles(strongCandidates, { preferUncoveredTags: true });
    if (selectedTitles.length < Math.max(remaining, 1)) {
      await collectSelectableTitles(candidates, { preferUncoveredTags: true });
    }
    await collectSelectableTitles(strongCandidates);
    if (selectedTitles.length < Math.max(remaining, 1)) {
      await collectSelectableTitles(candidates);
    }

    // Sparse/fully-read first page: expand only after the cheap pass failed.
    // This preserves the old reliability without paying for dozens of catalog
    // requests on every normal task.
    if (selectedTitles.length < Math.max(remaining, 1)) {
      const alreadyProbed = new Set(candidates.map(item => item?.dir).filter(Boolean));
      await collectFilterCandidates(field, tagNames, candidateMap, Math.max(candidateTarget * 2, 60), { startPage: 2 });
      const expandedCandidates = await enrichCandidates(
        field,
        matchTags,
        candidateMap,
        new Set([...visitedDirs, ...alreadyProbed]),
        new Set([...failedDirs, ...blacklistedDirs]),
        Math.max(selectionLimit * 3, 18)
      );
      const expanded = filterStrongTagCandidates(expandedCandidates, matchTags);
      candidates = [...candidates, ...expandedCandidates];
      strongCandidates = [...strongCandidates, ...expanded.candidates];
      minMatchScore = Math.min(minMatchScore || expanded.minMatchScore, expanded.minMatchScore);
      maxMatchScore = Math.max(maxMatchScore, expanded.maxMatchScore);
      await collectSelectableTitles(expanded.candidates, { preferUncoveredTags: true });
      if (selectedTitles.length < Math.max(remaining, 1)) await collectSelectableTitles(expandedCandidates);
    }

    // Recently updated titles are tried first. A different catalog order is
    // the bounded fallback when their unread chapters are still paid/locked.
    if (selectedTitles.length < minimumStrongCandidates) {
      options.progressCb?.(`Свежие тайтлы прочитаны или недоступны. Расширяю поиск по рейтингу (${diagnostics.checkedTitles} проверено)…`);
      await collectFilterCandidates(field, tagNames, candidateMap, candidateMap.size + 60, { ordering: '-score' });
      const freshCandidates = await enrichCandidates(field, matchTags, candidateMap,
        new Set([...probedDirs, ...seenDirs]), blacklistedDirs, 60);
      candidates = [...candidates, ...freshCandidates];
      strongCandidates = [...strongCandidates, ...freshCandidates];
      await collectSelectableTitles(freshCandidates, { preferUncoveredTags: true });
      if (selectedTitles.length < minimumStrongCandidates) await collectSelectableTitles(freshCandidates);
    }

    await rememberTitleCandidateCache(cacheBucket, selectedTitles);

    return {
      field,
      tagNames,
      remaining,
      diagnostics,
      resolvedTags,
      candidates: strongCandidates,
      allCandidates: candidates,
      minMatchScore,
      maxMatchScore,
      selectedTitles
    };
  }

  function mapPlanChapters(chapters, limit = 8) {
    return (Array.isArray(chapters) ? chapters : []).slice(0, limit).map(chapter => ({
      title: getReadableTitleName(chapter),
      dir: chapter?.dir || '',
      chapterId: Number(chapter?.chapterId || chapter?.id || 0) || null,
      url: chapter?.chapterUrl || chapter?.url || '',
      reason: chapter?.reason || ''
    }));
  }

  function makeDryRunResult(task, patch = {}) {
    const progress = Number(task?.progress || 0);
    const goal = Number(task?.goal || 0);
    return {
      dryRun: true,
      taskId: Number(task?.id || 0) || null,
      taskName: String(task?.name || 'Задача'),
      progress,
      goal,
      remaining: Math.max(0, goal - progress),
      route: 'current-page-api',
      opensTabs: false,
      changesUrl: false,
      expectedProgress: goal > 0 ? `${progress}/${goal} -> ${goal}/${goal}` : '',
      filters: [],
      selected: [],
      skipped: [],
      requests: [],
      warnings: [],
      ...patch
    };
  }

  async function buildTaskDryRunPlan(task) {
    assertTaskAutomatable(task);

    if (isAutoSearchTask(task)) {
      const plan = await buildSearchTaskPlan(task, { preview: true });
      return makeDryRunResult(task, {
        kind: getTaskVisualKind(task),
        filters: [{
          type: plan.field,
          tags: plan.resolvedTags.map(tag => ({
            name: tag.name,
            id: tag.id
          }))
        }],
        selected: mapPlanChapters(plan.selectedTitles),
        skipped: [
          ...(plan.allCandidates || [])
            .filter(title => !(plan.selectedTitles || []).some(item => item.dir === title.dir))
            .slice(0, 8)
            .map(title => ({
              title: getReadableTitleName(title),
              dir: title.dir,
              reason: 'нет подходящей бесплатной непрочитанной главы или ниже приоритет'
            }))
        ],
        requests: [
          `GET /api/v2/titles/${plan.field}/`,
          `GET /api/v2/search/catalog/?${plan.field}=...&ordering=-score`,
          `POST /api/activity/views/ x${plan.selectedTitles.length}`,
          `POST /api/v2/activity/view-page/ page=1,-1 x${plan.selectedTitles.length}`
        ],
        expectedProgress: `${Number(task?.progress || 0)}/${Number(task?.goal || 0)} -> ${Math.min(Number(task?.goal || 0), Number(task?.progress || 0) + plan.selectedTitles.length)}/${Number(task?.goal || 0)}`
      });
    }

    if (isChapterReadTask(task)) {
      const plan = await buildReadingPlan(task);
      return makeDryRunResult(task, {
        kind: 'reading',
        selected: mapPlanChapters(plan.selectedChapters),
        requests: [
          'GET /api/v2/search/catalog/',
          'GET /api/v2/titles/{dir}/',
          'GET /api/v2/titles/chapters/?user_data=1',
          `POST /api/activity/views/ x${plan.selectedChapters.length}`,
          `POST /api/v2/activity/view-page/ page=1,-1 x${plan.selectedChapters.length}`
        ],
        warnings: ['Отправка будет идти быстрыми последовательными сериями, не одним параллельным пакетом.'],
        expectedProgress: `${Number(task?.progress || 0)}/${Number(task?.goal || 0)} -> ${Math.min(Number(task?.goal || 0), Number(task?.progress || 0) + plan.selectedChapters.length)}/${Number(task?.goal || 0)}`
      });
    }

    if (isLikeTask(task)) {
      const plan = await buildLikePlan(task);
      return makeDryRunResult(task, {
        kind: 'like',
        selected: mapPlanChapters(plan.selectedChapters),
        requests: [
          'GET /api/v2/search/catalog/',
          'GET /api/v2/titles/{dir}/',
          'GET /api/v2/titles/chapters/?user_data=1',
          `POST /api/v2/activity/vote/ x${plan.selectedChapters.length}`
        ],
        warnings: ['Каждый лайк будет отдельным POST через новый endpoint ReManga; если battlepass не растёт две серии подряд, runner остановится.'],
        expectedProgress: `${Number(task?.progress || 0)}/${Number(task?.goal || 0)} -> ${Math.min(Number(task?.goal || 0), Number(task?.progress || 0) + plan.selectedChapters.length)}/${Number(task?.goal || 0)}`
      });
    }

    return makeDryRunResult(task, {
      kind: getTaskVisualKind(task),
      warnings: ['Для этой задачи пока доступен только общий предпросмотр.'],
      requests: ['Задача будет выполнена через текущий API-раннер без открытия новых вкладок.']
    });
  }

  async function runAutonomousMemoryTask(task, progressCb) {
    if (!isAutonomousMemoryTask(task)) {
      throw new Error('Эта задача не относится к автономной memory-игре.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    progressCb?.('Отправляю завершение memory через API...');
    await smb.manageMinigame(smb.GAME_IDS.memory);

    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress,
      {
        attempts: 10,
        delayMs: 180,
        initialTask: beforeTask
      }
    );
    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('Сайт не засчитал memory после прямого API-вызова.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed
    };
  }

  async function runInventoryTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isInventoryTask(task)) {
      throw new Error('Эта задача не относится к инвентарю или кастомизации.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    const plan = await buildInventoryPlan();
    progressCb?.('Проверяю доступные предметы и временно меняю оформление через API...');
    let changedCategory = null;
    let restorePlan = null;

    // Порядок перебора категорий = приоритет «что надеть первым» из настроек.
    const CUSTOMIZATION_ORDER_DEFAULT = ['frames', 'wallpapers', 'theme', 'avatars'];
    let categoryOrder = [];
    try {
      const settings = await smb.loadSettings();
      const raw = Array.isArray(settings?.customizationPriority) ? settings.customizationPriority : [];
      for (const item of raw) {
        const key = String(item || '').trim();
        if (CUSTOMIZATION_ORDER_DEFAULT.includes(key) && !categoryOrder.includes(key)) categoryOrder.push(key);
      }
    } catch (_error) {
      categoryOrder = [];
    }
    for (const key of CUSTOMIZATION_ORDER_DEFAULT) {
      if (!categoryOrder.includes(key)) categoryOrder.push(key);
    }

    for (const categoryKey of categoryOrder) {
      changedCategory = await swapCustomizationViaApi(plan, categoryKey);
      if (changedCategory) {
        if (Number(changedCategory.equippedItemId || 0) > 0) {
          restorePlan = {
            categoryKey: changedCategory.categoryKey,
            itemId: Number(changedCategory.equippedItemId || 0),
            imageUrl: changedCategory.equippedImage || ''
          };
        } else {
          restorePlan = {
            categoryKey: changedCategory.categoryKey,
            itemId: null,
            imageUrl: changedCategory.imageUrl || '',
            unequip: true,
            removeItemId: Number(changedCategory.itemId || 0)
          };
        }
        break;
      }
    }

    if (!changedCategory) {
      throw new Error('Не удалось найти доступный предмет кастомизации для смены через API.');
    }
    let finalTask = beforeTask;
    let claimed = false;

    try {
      finalTask = await waitForTaskUpdate(
        beforeTask.id,
        nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
        {
          attempts: 12,
          delayMs: 450,
          initialTask: beforeTask
        }
      );

      if (Number(finalTask.progress || 0) <= currentProgress) {
        throw new Error('Сайт не засчитал смену оформления.');
      }

      let claimed = false;
      if (smb.isTaskReady(finalTask)) {
        progressCb?.(`Забираю награду: ${finalTask.name}`);
        await smb.claimTask(finalTask.id);
        claimed = true;
        const claimedState = await loadState();
        finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
      }

      return {
        before: beforeTask,
        after: finalTask,
        claimed,
        changedCategory,
        inventoryUrl: plan.inventoryUrl,
        profileUrl: plan.profileUrl
      };
    } finally {
      if (restorePlan?.itemId || restorePlan?.unequip) {
        progressCb?.(`Возвращаю исходный предмет через API: ${restorePlan.categoryKey}...`);
        try {
          const restoreResult = await restoreCustomizationViaApi(plan, restorePlan);
          if (!restoreResult?.restored) {
            progressCb?.('Не удалось подтвердить возврат исходного предмета, но задача уже обработана.');
          }
        } catch (error) {
          progressCb?.(`Не удалось вернуть исходный предмет через API: ${error?.message || error}`);
        }
      }
    }
  }

  async function runPersonalProfileTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isPersonalProfileTask(task)) {
      throw new Error('Эта задача не относится к посещению своего профиля.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        profile: null,
        claimed: false
      };
    }

    progressCb?.('Открываю свой профиль фоновым запросом...');
    const profile = await submitOwnProfileVisitDirect();

    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
      {
        attempts: 12,
        delayMs: 450,
        initialTask: beforeTask
      }
    );

    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('Сайт не засчитал посещение своего профиля.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      profile,
      claimed
    };
  }

  function deckApi(path, options = {}) {
    return smb.api(path, options);
  }

  function toAbsoluteMediaUrl(url) {
    if (!url) return '';
    if (/^https?:\/\//i.test(url)) return url;
    return new URL(url, location.origin).href;
  }

  function formatDeckRank(rank) {
    return String(rank || '')
      .replace(/^rank_/i, '')
      .toUpperCase() || '?';
  }

  function parseDeckIdList(value) {
    const source = Array.isArray(value)
      ? value.join(',')
      : String(value || '');
    const unique = new Set();
    const ids = [];
    const deckUrlMatches = [...source.matchAll(/(?:^|\/)deck\/(\d+)(?:\/open)?(?:[/?#]|$)/gi)]
      .map(match => Number(match[1]))
      .filter(id => Number.isInteger(id) && id > 0);
    const rawIds = [
      ...deckUrlMatches,
      ...source.split(/[,\s;]+/).map(part => Number(part))
    ];

    for (const next of rawIds) {
      if (!Number.isInteger(next) || next <= 0 || unique.has(next)) continue;
      unique.add(next);
      ids.push(next);
    }

    return ids;
  }

  async function getDeckIdCandidatesForTask(_task) {
    const settings = await smb.loadSettings();
    const ids = parseDeckIdList(settings?.deckTaskPreferredDeckIds);
    return ids.length ? ids : [10];
  }

  async function getDeckIdCandidatesFromValue(value) {
    const ids = parseDeckIdList(value);
    if (ids.length) return ids;
    const settings = await smb.loadSettings();
    const settingsIds = parseDeckIdList(settings?.deckTaskPreferredDeckIds);
    return settingsIds.length ? settingsIds : [10];
  }

  function normalizeAutomationText(value, fallback) {
    const text = String(value || '').trim();
    return text || fallback;
  }

  // Тексты комментариев — единые для всех задач (норма, батлпасс, ответы):
  // берутся из общих настроек helper (remanga-helper-state), поле commentText.
  // Любая задача (новый комментарий или ответ) публикует случайную строку из этого пула.
  // smbp-настройки больше не задают эти тексты (поля убраны из UI батлпасса).
  let helperCopyCache = null;
  async function getAutomationCopySettings() {
    if (!helperCopyCache || Date.now() - helperCopyCache.at > 2000) {
      const store = await new Promise(resolve => {
        chrome.storage.local.get(['remanga-helper-state'], data => resolve(data || {}));
      });
      helperCopyCache = { at: Date.now(), settings: store['remanga-helper-state']?.settings || {} };
    }
    const common = helperCopyCache.settings || {};
    const pool = String(common?.commentText || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
    const hasPool = Boolean(pool.length);
    const pickRandom = () => hasPool ? pool[Math.floor(Math.random() * pool.length)] : '';
    const fallback = hasPool ? '' : normalizeAutomationText((await smb.loadSettings())?.commentTaskText, 'Спасибо за главу!');
    return {
      commentText: pickRandom() || fallback,
      replyText: pickRandom() || fallback
    };
  }

  async function getCurrentUserProfile() {
    const payload = await smb.apiGet('/api/v2/users/current/');
    const user = normalizeCurrentUserPayload(payload);
    const userId = Number(user?.id || 0) || 0;
    if (userId) smb.activeAccountId = userId;
    return user;
  }

  function normalizeCurrentUserPayload(payload) {
    return payload?.content && typeof payload.content === 'object' ? payload.content : payload;
  }

  function getShopItemType(item) {
    return item?.image_item?.type || (item?.theme ? 'theme' : '');
  }

  function getShopItemName(item) {
    return item?.image_item?.name || item?.theme?.name || item?.dir || `Shop item #${item?.id || '?'}`;
  }

  function getShopItemCost(item) {
    return Number(item?.cost || 0);
  }

  function isShopItemDateAvailable(item) {
    const now = Date.now();
    const start = item?.availability_start_date ? new Date(item.availability_start_date).getTime() : 0;
    const end = item?.availability_end_date ? new Date(item.availability_end_date).getTime() : Infinity;
    return (!Number.isFinite(start) || start <= now) && (!Number.isFinite(end) || now <= end);
  }

  function isSafeCustomizationShopCandidate(item) {
    const type = getShopItemType(item);
    if (!SHOP_CUSTOMIZATION_TYPES.includes(type)) return false;
    if (!Number(item?.id || 0)) return false;
    if (item?.is_bought || item?.is_using) return false;
    if (item?.deck || item?.emoji_pack || item?.dungeon_potion || item?.badge) return false;
    if (!isShopItemDateAvailable(item)) return false;
    if (item?.amount !== null && item?.amount !== undefined && Number(item.amount) <= 0) return false;
    if (Number(item?.cost_rub || 0) > 0) return false;
    if (Number(item?.paid_lightnings || 0) > 0) return false;
    if (Number(item?.cost_tickets || 0) > 0) return false;
    if (Number(item?.cost_event_points || 0) > 0) return false;
    return getShopItemCost(item) >= SHOP_MIN_CUSTOMIZATION_COST;
  }

  async function getLightningBalance() {
    const payload = await smb.apiGet('/api/v2/billing/lightning-balance/').catch(() => null);
    return {
      free: Number(payload?.balance_free || 0),
      paid: Number(payload?.balance_paid || 0)
    };
  }

  async function fetchShopCustomizationCandidates(progressCb) {
    const candidates = [];
    for (const type of SHOP_CUSTOMIZATION_TYPES) {
      for (let page = 1; page <= 3; page += 1) {
        // NB: the shop endpoint caps count at 50 (>50 → 400 "значение меньше либо равно 50").
        const payload = await smb.apiGet(`/api/v2/shop/?type=${encodeURIComponent(type)}&ordering=cost&count=50&page=${page}`);
        const results = Array.isArray(payload?.results) ? payload.results : [];
        const safeItems = results.filter(isSafeCustomizationShopCandidate);
        for (const item of safeItems) {
          candidates.push({
            item,
            id: Number(item.id),
            type: getShopItemType(item),
            name: getShopItemName(item),
            cost: getShopItemCost(item)
          });
        }
        progressCb?.(`Магазин ${type}: найдено подходящих ${candidates.length}`);
        if (safeItems.length || !payload?.next || !results.length) break;
      }
    }
    return candidates;
  }

  async function buildShopPurchasePlan(progressCb) {
    const balance = await getLightningBalance();
    const availableLightning = balance.free + balance.paid;
    const candidates = (await fetchShopCustomizationCandidates(progressCb))
      .filter(candidate => candidate.cost <= availableLightning);

    if (!candidates.length) {
      throw new Error(`Не найден доступный предмет кастомизации за молнии. Баланс молний: ${availableLightning}, минимум для покупки: ${SHOP_MIN_CUSTOMIZATION_COST}.`);
    }

    const minCost = Math.min(...candidates.map(candidate => candidate.cost));
    const cheapest = candidates.filter(candidate => candidate.cost === minCost);
    const selected = cheapest[Math.floor(Math.random() * cheapest.length)];

    return {
      selected,
      minCost,
      candidates: cheapest.length,
      balance: availableLightning
    };
  }

  async function buyShopCustomizationItem(candidate) {
    return smb.apiPost(`/api/v2/shop/buy/${encodeURIComponent(candidate.id)}/`, {
      currency: 'coins'
    });
  }

  async function runShopPurchaseTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isShopPurchaseTask(task)) {
      throw new Error('Эта задача не относится к покупке кастомизации в магазине.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    progressCb?.('Подбираю самый дешевый предмет кастомизации в магазине...');
    const plan = await buildShopPurchasePlan(progressCb);
    progressCb?.(`Покупаю: ${plan.selected.name} (${plan.selected.type}) за ${plan.selected.cost} молний.`);
    await buyShopCustomizationItem(plan.selected);

    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
      {
        attempts: 12,
        delayMs: 550,
        initialTask: beforeTask
      }
    );

    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('Покупка прошла, но сайт не засчитал задачу.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed,
      purchased: plan.selected
    };
  }

  function getTicketBalanceFromUser(payload) {
    const user = normalizeCurrentUserPayload(payload) || {};
    return Number(user?.ticket_balance || user?.tickets || 0);
  }

  function normalizeTicketChapterCandidate(dir, titleName, branchId, chapter) {
    const chapterId = Number(chapter?.id || 0);
    if (!chapterId) return null;
    return {
      dir,
      titleName,
      branchId,
      chapterId,
      chapterIndex: Number(chapter.index || chapter.chapter || 0),
      price: Number.parseFloat(String(chapter.price ?? '').replace(',', '.')) || 0,
      purchaseType: Number(chapter?.purchase_type || 0),
      url: siteUrl(`/manga/${encodeURIComponent(dir)}/${chapterId}`)
    };
  }

  function isTicketChapterCandidate(chapter) {
    if (!chapter || chapter.is_bought || chapter.is_free_today) return false;
    // Тикетом открывается ОТДЕЛЬНАЯ платная глава. НЕ подходят «тома»/бандлы: у них задан
    // volume_id и/или purchase_type === 3 — сайт продаёт их только целиком, отдельная глава даёт
    // 400 «Главу нельзя купить отдельно» (проверено live: Solo Leveling / «Начало после конца»).
    if (chapter.volume_id || Number(chapter?.purchase_type) === 3) return false;
    // Индивидуально платная глава = есть реальная цена (обычно purchase_type:1, price>0).
    // price:null у таких глав означает, что глава уже бесплатна/доступна (напр. премиум-подписка).
    const price = Number.parseFloat(String(chapter?.price ?? '').replace(',', '.'));
    return price > 0;
  }

  async function fetchPaidTicketChaptersFromTitle(dir, progressCb) {
    const details = await getTitleDetails(dir).catch(() => null);
    const branchId = Number(details?.active_branch?.id || details?.branches?.[0]?.id || 0);
    if (!branchId) return [];
    const titleName = getReadableTitleName(details, dir);
    const candidates = [];

    for (let page = 1; page <= TICKET_CHAPTER_PAGE_LIMIT; page += 1) {
      const payload = await smb.apiGet(`/api/v2/titles/chapters/?branch_id=${branchId}&chapter=&ordering=-index&count=30&page=${page}&user_data=1`).catch(() => null);
      const chapters = Array.isArray(payload?.results) ? payload.results : [];
      const paidChapters = chapters
        .filter(isTicketChapterCandidate)
        .map(chapter => normalizeTicketChapterCandidate(dir, titleName, branchId, chapter))
        .filter(Boolean);

      candidates.push(...paidChapters);
      if (candidates.length >= TICKET_CHAPTERS_PER_TITLE_LIMIT) {
        return shuffleArray(candidates).slice(0, TICKET_CHAPTERS_PER_TITLE_LIMIT);
      }

      progressCb?.(`Проверяю платные главы: ${titleName}, страница ${page}`);
      if (!payload?.next || !chapters.length) break;
    }

    return shuffleArray(candidates).slice(0, TICKET_CHAPTERS_PER_TITLE_LIMIT);
  }

  async function fetchPaidTicketChapterFromTitle(dir, progressCb) {
    const candidates = await fetchPaidTicketChaptersFromTitle(dir, progressCb);
    return candidates[0] || null;
  }

  async function fetchTicketChapterState(chapter) {
    if (!chapter?.chapterId) return null;
    const details = await smb.apiGet(`/api/v2/titles/chapters/${Number(chapter.chapterId)}/?user_data=1`).catch(() => null);
    if (details?.id) return details;
    if (!chapter?.branchId) return null;
    const payload = await smb.apiGet(`/api/v2/titles/chapters/?branch_id=${Number(chapter.branchId)}&chapter=&ordering=-index&count=30&page=1&user_data=1`).catch(() => null);
    const chapters = Array.isArray(payload?.results) ? payload.results : [];
    return chapters.find(item => Number(item?.id || 0) === Number(chapter.chapterId || 0)) || null;
  }

  function isTicketChapterOpened(chapterState) {
    if (!chapterState) return false;
    return Boolean(
      chapterState?.is_bought ||
      chapterState?.is_free_today ||
      chapterState?.is_opened ||
      chapterState?.user_data?.is_bought ||
      chapterState?.user?.is_bought ||
      (!isLockedChapter(chapterState) && isViewedChapter(chapterState))
    );
  }

  function isSkippableTicketChapterError(error) {
    const message = smb.normalizeText(error?.message || error || '');
    return Boolean(
      message.includes('уже бесплатно') ||
      message.includes('already free') ||
      message.includes('выбранная глава уже открыта') ||
      message.includes('стала бесплатной') ||
      message.includes('нельзя купить отдельно')
    );
  }

  async function getTicketSpendBalances() {
    const [user, lightning] = await Promise.all([
      getCurrentUserProfile().catch(() => null),
      getLightningBalance().catch(() => ({ free: 0, paid: 0 }))
    ]);
    return {
      tickets: getTicketBalanceFromUser(user),
      lightning: Number(lightning?.free || 0) + Number(lightning?.paid || 0)
    };
  }

  async function ticketPurchaseRequest(task, chapter = null) {
    const user = await getCurrentUserProfile();
    const clientId = String(document.cookie.match(/(?:^|;\s*)_ym_uid=([^;]+)/)?.[1] || '');
    const reply = await chrome.runtime.sendMessage({ action: 'rh_ticket_purchase',
      accountId: Number(user?.id || 0), taskId: Number(task.id), progress: Number(task.progress || 0),
      chapterId: Number(chapter?.chapterId || 0), checkOnly: !chapter, clientId });
    if (!reply?.ok) throw Error(reply?.error || 'Не удалось проверить покупку за тикет.');
    return reply.data;
  }

  async function runTicketSpendViaApi(chapter, progressCb, task) {
    const chapterId = Number(chapter?.chapterId || 0);
    if (!chapterId) throw new Error('Не найден id платной главы для открытия за тикет.');
    progressCb?.(`Пробую открыть за тикет: ${chapter.titleName} (гл. ${chapter.chapterIndex || chapterId})...`);
    // The worker serializes all tabs, saves the charge before sending it and
    // reconciles server task progress before allowing another ticket purchase.
    return ticketPurchaseRequest(task, chapter);
  }

  // Кэш тайтлов, где покупка главы за тикет реально проходит (не покрыта премиум-подпиской).
  // На премиум-аккаунте таких мало (~1 из 20-50), поэтому найденный тайтл сохраняем и пробуем первым.
  const TICKET_KNOWN_DIRS_CAP = 12;
  async function getKnownTicketDirs() {
    const settings = await smb.loadSettings().catch(() => ({})) || {};
    const raw = settings.chapterBuyKnownTicketDirs;
    return Array.isArray(raw) ? raw.map(String).map(s => s.trim()).filter(Boolean) : [];
  }
  async function rememberTicketTitleDir(dir) {
    const clean = String(dir || '').trim();
    if (!clean) return;
    const list = await getKnownTicketDirs();
    if (list[0] === clean) return; // уже в начале — не пишем
    const next = [clean, ...list.filter(entry => entry !== clean)].slice(0, TICKET_KNOWN_DIRS_CAP);
    await smb.saveSettings({ chapterBuyKnownTicketDirs: next }).catch(() => {});
  }

  async function buildTicketSpendPlan(progressCb, options = {}) {
    const currentUser = await getCurrentUserProfile();
    const ticketBalance = getTicketBalanceFromUser(currentUser);
    if (ticketBalance <= 0) {
      throw new Error('На аккаунте нет тикетов для покупки главы.');
    }

    // Настройки покупки глав (из smbp-settings, редактируются в Батлпасс → Настройки).
    const buySettings = await smb.loadSettings().catch(() => ({})) || {};
    const parseDirs = (raw) => String(raw || '')
      .split(/[\n,;]+/)
      .map(s => s.trim())
      .filter(Boolean)
      .map(s => {
        let v = s.split(/[?#]/)[0];
        if (v.includes('/')) { const parts = v.split('/').filter(Boolean); v = parts[parts.length - 1] || ''; }
        return v.trim();
      })
      .filter(Boolean);
    const manualDirs = parseDirs(buySettings.chapterBuyTitles);
    const bundleBlacklist = new Set(parseDirs(buySettings.chapterBuyBundleBlacklist));
    const onlyLicensed = buySettings.chapterBuyOnlyLicensed !== false;

    if (options.knownOnly && !manualDirs.length) {
      const knownDirs = [...new Set([...(await getKnownTicketDirs()), ...TICKET_LICENSED_SEED_DIRS])]
        .filter(dir => dir && !bundleBlacklist.has(dir));
      const candidates = [];
      for (const dir of knownDirs) {
        const rows = await fetchPaidTicketChaptersFromTitle(dir, progressCb).catch(() => []);
        candidates.push(...rows);
        if (candidates.length) return {ticketBalance,chapter:candidates[0],candidates,knownOnly:true};
      }
    }

    const dirs = [];
    const seen = new Set();
    if (manualDirs.length) {
      // Явно заданные тайтлы — покупаем только в них.
      for (const dir of manualDirs) {
        if (!dir || seen.has(dir)) continue;
        seen.add(dir);
        dirs.push(dir);
      }
    } else {
      // Авто-подбор. Хардкод-источники берём только если НЕ ограничены лицензией.
      if (!onlyLicensed) {
        for (const dir of TICKET_CHAPTER_SOURCE_DIRS) {
          if (!dir || seen.has(dir) || bundleBlacklist.has(dir)) continue;
          seen.add(dir);
          dirs.push(dir);
        }
      }
      // ВАЖНО: отдельные платные главы (открываемые за тикет) живут на СВЕЖЕ-обновляемых тайтлах —
      // берём каталог по `-chapter_date`, а не `-score`. Лицензированные топ-тайтлы почти все продаются
      // ТОМАМИ (bundle) → отдельная глава не покупается, поэтому лиценз-гейт лишь всё ломал: если стоит
      // «только лицензия», сначала пробуем лицензированные, но при нехватке добираем и остальными.
      const preferLicensedFirst = onlyLicensed;
      const extra = [];
      for (let page = 1; page <= 6 && dirs.length + extra.length < TICKET_TITLE_POOL_LIMIT; page += 1) {
        const payload = await fetchCatalog({
          count: 30,
          ordering: '-chapter_date',
          page
        }).catch(() => null);
        for (const title of payload?.results || []) {
          const dir = String(title?.dir || '').trim();
          // Пропускаем «битые» dir с датовым префиксом вида "<29.04.2026>..." (getTitleDetails по ним 404).
          if (!dir || dir.includes('<') || seen.has(dir) || bundleBlacklist.has(dir)) continue;
          seen.add(dir);
          if (preferLicensedFirst && !title?.is_licensed) extra.push(dir);
          else dirs.push(dir);
          if (dirs.length + extra.length >= TICKET_TITLE_POOL_LIMIT) break;
        }
        if (!payload?.next) break;
      }
      // Лицензированные — первыми (если просили), нелицензированные — добор.
      for (const dir of extra) { if (dirs.length >= TICKET_TITLE_POOL_LIMIT) break; dirs.push(dir); }
    }

    if (!dirs.length) {
      throw new Error(onlyLicensed
        ? 'Не нашлось лицензированных тайтлов для покупки главы. Укажи тайтлы вручную в настройках или выключи «только лицензия».'
        : 'Не нашлось тайтлов для покупки главы.');
    }

    const candidates = [];
    // 1) Сид гарантированно рабочих ЛИЦЕНЗИРОВАННЫХ тайтлов (премиум их не покрывает, продают отдельные
    // главы) + кэш прошлых успехов — ПЕРВЫМИ, обычно моментальная покупка. Сид не подмешиваем, если
    // пользователь задал тайтлы вручную (уважаем явный выбор).
    const seedDirs = manualDirs.length ? [] : TICKET_LICENSED_SEED_DIRS.filter(dir => dir && !bundleBlacklist.has(dir));
    const cachedDirs = manualDirs.length ? [] : (await getKnownTicketDirs()).filter(dir => dir && !bundleBlacklist.has(dir));
    const knownDirs = [...new Set([...seedDirs, ...cachedDirs])];
    const knownSet = new Set(knownDirs);
    for (const dir of knownDirs) {
      if (candidates.length >= TICKET_CANDIDATE_LIMIT) break;
      const known = await fetchPaidTicketChaptersFromTitle(dir, progressCb).catch(() => []);
      candidates.push(...known);
    }
    // 2) Остальной пул тайтлов (перемешанный) — добираем до лимита разными тайтлами.
    const restDirs = shuffleArray(dirs.filter(dir => !knownSet.has(dir)));
    for (const dir of restDirs) {
      if (candidates.length >= TICKET_CANDIDATE_LIMIT) break;
      const titleCandidates = await fetchPaidTicketChaptersFromTitle(dir, progressCb);
      candidates.push(...titleCandidates);
      if (titleCandidates.length) {
        progressCb?.(`Найдено вариантов за тикет: ${candidates.length}. Последний тайтл: ${titleCandidates[0].titleName}.`);
      }
    }

    // Порядок сохраняем: известные тикет-тайтлы первыми, затем остальные (runner идёт по списку).
    if (candidates.length) {
      return {
        ticketBalance,
        chapter: candidates[0],
        candidates
      };
    }

    const premium = Boolean(currentUser?.is_premium);
    throw new Error(premium
      ? 'Нет главы для открытия за тикет: у аккаунта активна ПРЕМИУМ-подписка — она открывает платные главы для чтения (в каталоге они идут без цены), поэтому купить их за тикет нельзя. Отдельно продаются только «тома» (bundle) за монеты. Задачу «Купи её» так не закрыть автоматически.'
      : 'Не удалось найти платную некупленную главу, которую можно открыть за тикет. Укажи тайтлы вручную в настройках покупки глав или выключи «только лицензия».');
  }

  async function runTicketSpendInIframe(url, progressCb) {
    const frame = document.createElement('iframe');
    frame.style.cssText = [
      'position:fixed',
      'left:-10000px',
      'top:-10000px',
      'width:420px',
      'height:720px',
      'opacity:0',
      'pointer-events:none',
      'border:0'
    ].join(';');
    frame.src = url;
    document.documentElement.appendChild(frame);

    const normalize = value => String(value || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const getFrameDocument = () => {
      try {
        return frame.contentDocument || frame.contentWindow?.document || null;
      } catch (_error) {
        return null;
      }
    };
    const waitUntil = async (predicate, attempts = 40, delayMs = 500) => {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const value = await predicate();
        if (value) return value;
        await smb.sleep(delayMs);
      }
      return null;
    };
    const allButtons = doc => Array.from(doc.querySelectorAll('button, [role="button"]'))
      .filter(node => !node.disabled && normalize(node.innerText || node.textContent));
    const findTicketButton = doc => {
      const buttons = allButtons(doc);
      return buttons.find(button => normalize(button.innerText || button.textContent).includes('открыть за 1')) ||
        buttons.find(button => {
          const text = normalize(button.innerText || button.textContent);
          return text.includes('тикет') && (text.includes('открыть') || text.includes('купить') || text.includes('получить'));
        });
    };
    const clickNode = async node => {
      node.scrollIntoView?.({ block: 'center', inline: 'center' });
      await smb.sleep(120);
      node.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, cancelable: true, view: frame.contentWindow || window }));
      node.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, view: frame.contentWindow || window }));
      node.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true, view: frame.contentWindow || window }));
      node.click();
    };

    try {
      const ticketButton = await waitUntil(() => {
        const doc = getFrameDocument();
        if (!doc?.body?.innerText) return null;
        return findTicketButton(doc);
      }, 45, 500);

      if (!ticketButton) {
        const doc = getFrameDocument();
        throw new Error(`Не найдена кнопка открытия за тикет. Текст страницы: ${(doc?.body?.innerText || '').slice(0, 300)}`);
      }

      progressCb?.('Нажимаю открытие главы за 1 тикет...');
      await clickNode(ticketButton);
      await smb.sleep(900);

      const docAfterClick = getFrameDocument();
      const confirmButton = docAfterClick ? allButtons(docAfterClick).find(button => {
        const text = normalize(button.innerText || button.textContent);
        if (!text || text.includes('отмена') || text.includes('закрыть')) return false;
        return (
          text.includes('подтверд') ||
          text.includes('купить') ||
          text.includes('открыть за 1') ||
          (text.includes('открыть') && text.includes('тикет'))
        );
      }) : null;

      if (confirmButton && confirmButton !== ticketButton) {
        progressCb?.('Подтверждаю покупку главы за тикет...');
        await clickNode(confirmButton);
      }

      const unlocked = await waitUntil(() => {
        const doc = getFrameDocument();
        if (!doc?.body) return null;
        const text = doc.body.innerText || '';
        const stillLocked = text.includes('Открыть за 1') && text.toLowerCase().includes('тикет');
        const hasReaderContent = Boolean(
          doc.querySelector('img[src*="/media/titles/"], img[src*="/media/chapters/"], canvas') ||
          Array.from(doc.images || []).some(image => /chapters|titles/i.test(image.src || ''))
        );
        return (!stillLocked || hasReaderContent) ? {
          purchased: true,
          href: frame.contentWindow?.location?.href || url,
          text: text.slice(0, 500)
        } : null;
      }, 18, 500);

      if (!unlocked) {
        const doc = getFrameDocument();
        throw new Error(`Сайт не показал, что глава открыта за тикет. Текст страницы: ${(doc?.body?.innerText || '').slice(0, 300)}`);
      }

      return unlocked;
    } finally {
      frame.remove();
    }
  }

  async function runTicketSpendTask(task, progressCb, options = {}) {
    if (!options.automatic) return runTicketSpendSingleStep(task, progressCb);
    assertTaskAutomatable(task);
    if (!isTicketSpendTask(task)) throw new Error('Это задание не требует покупки глав.');
    const initial = await loadState();
    const before = initial.tasks.find(item => item.id === task.id) || task;
    const owner = await getCurrentUserProfile();
    const ownerId = Number(owner?.id || 0);
    const budget = Math.max(0,Math.floor(Math.min(Number(before.goal || 0) - Number(before.progress || 0),getTicketBalanceFromUser(owner))));
    let result = {before,after:before,claimed:false};
    for (let i=0;i<budget;i++) {
      const settings = await smb.loadSettings();
      if (settings.battlepassAutoBuyChapters !== true) { progressCb?.('Автопокупка глав выключена — дальнейшие покупки остановлены.'); break; }
      if (isStoryCollectorTask(task) && settings.battlepassAutoStoryCollector !== true) { progressCb?.('«Коллекционер историй» выключен в настройках — дальнейшие покупки остановлены.'); break; }
      if (!ownerId || Number((await getCurrentUserProfile())?.id || 0) !== ownerId) throw new Error('Аккаунт изменился — автопокупка глав остановлена.');
      result = await runTicketSpendSingleStep(task,progressCb);
      if (result.claimed || Number(result.after?.progress || 0) >= Number(before.goal || 0)) break;
    }
    if (!result.claimed && Number(result.after?.progress || 0) < Number(before.goal || 0)) {
      progressCb?.('Автопокупка приостановлена: проверь остаток тикетов и настройку. Зачтённый прогресс сохранён.');
    }
    return {...result,before};
  }

  async function runTicketSpendSingleStep(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isTicketSpendTask(task)) {
      throw new Error('Эта задача не относится к трате тикетов.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    const pending = await ticketPurchaseRequest(beforeTask);
    if (pending?.purchased) return { before: beforeTask, after: pending.task, claimed: false };

    progressCb?.('Подбираю платную главу для открытия за тикет...');
    const plan = await buildTicketSpendPlan(progressCb, {knownOnly:true});
    const candidates = Array.isArray(plan.candidates) && plan.candidates.length
      ? plan.candidates
      : [plan.chapter].filter(Boolean);
    let response = null;
    let purchasedChapter = null;
    const errors = [];
    let freeSkips = 0;
    let expandedPlan = !plan.knownOnly;

    for (let index = 0; index < candidates.length && !response?.purchased; index += 1) {
      const chapter = candidates[index];
      try {
        response = await runTicketSpendViaApi(chapter, progressCb, beforeTask);
      } catch (error) {
        // Бесплатная/недоступная для покупки глава (обычно premium-подписка) → «уже бесплатно» и т.п.:
        // ТИКЕТ НЕ ТРАТИТСЯ, просто берём следующую. iframe/фон-фолбэки убраны — remanga отдаёт X-Frame
        // (сайт в ифрейме не грузится), а фон-путь не работал; на переборе десятков глав они лишь жгли
        // по ~20с на таймаут. buy-chapter сам является быстрой пробой (1 запрос) на покупаемость.
        if (!isSkippableTicketChapterError(error)) {
          // A lost/failed purchase response is not proof that no ticket was
          // charged. Never buy another chapter to compensate for uncertainty.
          throw new Error(`Покупка за тикет не подтверждена; повторные покупки остановлены. ${error?.message || error}`);
        }
        freeSkips += 1;
        errors.push(`${chapter.titleName} #${chapter.chapterIndex || chapter.chapterId}: ${error?.message || error}`);
        progressCb?.(`Уже бесплатна/недоступна, беру следующую (${index + 1}/${candidates.length}): ${chapter.titleName}.`);
        response = null;
        if (index === candidates.length - 1 && !expandedPlan) {
          expandedPlan = true;
          progressCb?.('Проверенные источники недоступны, расширяю подбор глав…');
          const fallback = await buildTicketSpendPlan(progressCb);
          const seenIds = new Set(candidates.map(item => Number(item.chapterId)));
          candidates.push(...(fallback.candidates || []).filter(item => !seenIds.has(Number(item.chapterId))));
        }
        continue;
      }
      if (response?.purchased) { purchasedChapter = chapter; break; }
      errors.push(`${chapter.titleName} #${chapter.chapterIndex || chapter.chapterId}: сайт не подтвердил покупку`);
      response = null;
    }

    if (!response?.purchased || !purchasedChapter) {
      // Частый случай на ПРЕМИУМ-аккаунте: все подобранные платные главы возвращают «уже бесплатно»
      // (подписка открывает главы для чтения → купить их за тикет нельзя). Даём понятную причину.
      const allFree = errors.length > 0 && errors.every(entry =>
        /уже бесплатн|бесплатной|already free|не существует|not found|нельзя купить отдельно/i.test(entry));
      if (allFree) {
        throw new Error('Нет главы для открытия за тикет: все подходящие платные главы на этом аккаунте уже бесплатны (обычно из-за премиум-подписки — она открывает главы, поэтому покупать их за тикет не даёт). Задачу так не закрыть автоматически.');
      }
      throw new Error(errors.slice(-3).join(' | ') || 'Сайт не подтвердил покупку главы за тикет.');
    }

    // Покупка удалась → запоминаем тайтл: в след. прогонах он пробуется первым (мгновенно, без перебора).
    if (purchasedChapter?.dir) await rememberTicketTitleDir(purchasedChapter.dir).catch(() => {});
    if (freeSkips) progressCb?.(`Пропущено уже-бесплатных глав: ${freeSkips}. Куплено за тикет: ${purchasedChapter.titleName}.`);

    let finalTask = response.task || await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
      {
        attempts: 12,
        delayMs: 550,
        initialTask: beforeTask
      }
    );

    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('Глава открыта за тикет, но сайт не засчитал задачу.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed,
      chapter: purchasedChapter
    };
  }

  async function getDeckMeta(deckId) {
    const payload = await deckApi(`/api/v2/shop/decks/?deck_id=${deckId}&page=1`);
    const items = Array.isArray(payload?.results)
      ? payload.results
      : Array.isArray(payload)
        ? payload
        : [];
    const item = items.find(entry => Number(entry?.deck?.id || entry?.id || entry?.deck_id || 0) === Number(deckId)) || items[0] || null;
    return item?.deck || item;
  }

  async function listUnopenedDecks(userId, deckId) {
    return deckApi(`/api/v2/inventory/decks/?is_opened=false&user_id=${encodeURIComponent(userId)}&deck_id=${encodeURIComponent(deckId)}&page=1`);
  }

  async function listAvailableDeckPacks() {
    const user = await getCurrentUserProfile();
    const currentUserId = Number(user?.id || 0);
    if (!currentUserId) {
      throw new Error('Не удалось определить текущий аккаунт для списка паков.');
    }

    const groups = new Map();
    for (let page = 1; page <= 8; page += 1) {
      const payload = await deckApi(`/api/v2/inventory/decks/?is_opened=false&user_id=${encodeURIComponent(currentUserId)}&page=${page}`);
      const items = Array.isArray(payload?.results)
        ? payload.results
        : Array.isArray(payload)
          ? payload
          : [];

      for (const item of items) {
        const deck = item?.deck || item || {};
        const deckId = Number(deck?.id || item?.deck_id || 0);
        if (!Number.isInteger(deckId) || deckId <= 0) continue;
        const current = groups.get(deckId) || {
          id: deckId,
          name: String(deck?.name || item?.name || `Пак #${deckId}`).trim() || `Пак #${deckId}`,
          count: 0
        };
        current.count += 1;
        groups.set(deckId, current);
      }

      if (!payload?.next || !items.length) break;
    }

    return [...groups.values()]
      .sort((a, b) => String(a.name).localeCompare(String(b.name), 'ru') || Number(a.id) - Number(b.id));
  }

  async function openInventoryDeck(deckInstanceId) {
    return deckApi(`/api/v2/inventory/decks/${deckInstanceId}/open/`, {
      method: 'POST'
    });
  }

  async function chooseInventoryDeckCard(deckInstanceId, cardId) {
    return deckApi(`/api/v2/inventory/decks/${deckInstanceId}/choose/`, {
      method: 'POST',
      body: { card_id: Number(cardId) }
    });
  }

  async function getInventoryCardDetails(cardId) {
    return deckApi(`/api/inventory/cards/${cardId}/`);
  }

  async function listCardUpgradeInventory(userId, progressCb) {
    const allItems = [];
    // NB: the inventory endpoint caps count at 50 (>50 → 400 "значение меньше либо равно 50").
    for (let page = 1; page <= 16; page += 1) {
      const payload = await smb.apiGet(`/api/v2/inventory/items/cards/${encodeURIComponent(userId)}/?count=50&ordering=rank&page=${page}`).catch(error => {
        throw new Error(`Не удалось загрузить карты для апгрейда: ${error?.message || error}`);
      });
      const results = Array.isArray(payload?.results) ? payload.results : [];
      allItems.push(...results);
      progressCb?.(`Загружено карт для апгрейда: ${allItems.length}`);
      if (!payload?.next || !results.length) break;
    }
    return allItems;
  }

  function normalizeCardUpgradeItem(item) {
    const card = item?.card || {};
    const title = card?.title || null;
    const character = card?.character || null;
    const rank = String(card?.rank || '').trim();
    const stackCount = Math.max(0, Number(item?.stack_count || 0) || 0);
    const titleName = String(title?.main_name || title?.name || '').trim();
    const characterName = String(character?.name || '').trim();
    return {
      inventoryItemId: Number(item?.id || 0),
      cardId: Number(card?.id || 0),
      rank,
      rankLabel: formatDeckRank(rank),
      stackCount,
      titleId: Number(title?.id || 0),
      titleName,
      characterName,
      label: characterName || titleName || `Карта #${card?.id || item?.id || '?'}`,
      subtitle: titleName || String(card?.description || '').trim(),
      imageUrl: toAbsoluteMediaUrl(card?.cover?.high || card?.cover?.mid || ''),
      isFavorite: Boolean(item?.is_favorite),
      isUpgradable: card?.is_upgradable !== false,
      raw: item
    };
  }

  function isCardUsableForUpgrade(card) {
    return Boolean(
      card?.inventoryItemId > 0
      && card?.cardId > 0
      && card?.rank
      && card?.stackCount > 0
      && card?.titleId > 0
      && !card?.isFavorite
      && card?.isUpgradable
      && !CARD_UPGRADE_BLOCKED_RANKS.has(card.rank)
    );
  }

  function expandUpgradeCards(cards) {
    const expanded = [];
    for (const card of cards || []) {
      const count = Math.max(1, Number(card?.stackCount || 1) || 1);
      for (let index = 0; index < count; index += 1) expanded.push(card);
    }
    return expanded;
  }

  function takeCardsByDistinctTitles(cards, count) {
    const selected = [];
    const usedTitles = new Set();
    for (const card of cards || []) {
      if (usedTitles.has(card.titleId)) continue;
      usedTitles.add(card.titleId);
      selected.push(card);
      if (selected.length >= count) break;
    }
    return selected;
  }

  function buildCardUpgradePlan(rawItems) {
    const cards = rawItems.map(normalizeCardUpgradeItem);
    const usableCards = cards.filter(isCardUsableForUpgrade);
    const rankTotals = {};
    for (const card of usableCards) {
      const label = card.rankLabel || formatDeckRank(card.rank);
      rankTotals[label] = (rankTotals[label] || 0) + card.stackCount;
    }

    const commonGroups = new Map();
    const rankGroups = new Map();
    for (const card of usableCards) {
      const commonKey = `${card.rank}|${card.titleId}`;
      if (!commonGroups.has(commonKey)) commonGroups.set(commonKey, []);
      commonGroups.get(commonKey).push(card);

      if (!rankGroups.has(card.rank)) rankGroups.set(card.rank, []);
      rankGroups.get(card.rank).push(card);
    }

    const commonCandidates = [];
    for (const [key, group] of commonGroups.entries()) {
      const expanded = expandUpgradeCards(group);
      if (expanded.length < CARD_UPGRADE_TYPES.common.required) continue;
      const selectedCards = expanded.slice(0, CARD_UPGRADE_TYPES.common.required);
      const first = selectedCards[0];
      commonCandidates.push({
        key: `common:${key}`,
        type: 'common',
        mergeType: CARD_UPGRADE_TYPES.common.id,
        label: `${first.titleName || 'Тайтл'} · ${first.rankLabel}`,
        meta: `${expanded.length} карт одного произведения и ранга`,
        cards: selectedCards,
        cardIds: selectedCards.map(card => card.cardId)
      });
    }

    const rankCandidates = [];
    for (const [rank, group] of rankGroups.entries()) {
      const shuffled = shuffleArray(group);
      const distinct = takeCardsByDistinctTitles(shuffled, CARD_UPGRADE_TYPES.exclusive.required);
      const total = group.reduce((sum, card) => sum + card.stackCount, 0);
      const rankLabel = formatDeckRank(rank);
      if (distinct.length < CARD_UPGRADE_TYPES.exclusive.required) {
        rankCandidates.push({
          key: `rank:${rank}`,
          type: 'rank',
          rank,
          rankLabel,
          label: `Ранг ${rankLabel}`,
          meta: `${total} карт. Нужно минимум 3 карты одного ранга из разных произведений.`,
          cards: [],
          cardIds: [],
          disabled: true
        });
        continue;
      }
      rankCandidates.push({
        key: `rank:${rank}`,
        type: 'rank',
        rank,
        rankLabel,
        label: `Ранг ${rankLabel}`,
        meta: `${total} карт. Будут выбраны 3 случайные карты разных произведений.`,
        cards: distinct,
        cardIds: distinct.map(card => card.cardId),
        disabled: false
      });
    }

    const rankOrder = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'RE', 'EV'];
    const rankWeight = label => {
      const index = rankOrder.indexOf(String(label || '').toUpperCase());
      return index === -1 ? 999 : index;
    };
    commonCandidates.sort((a, b) => rankWeight(a.cards[0]?.rankLabel) - rankWeight(b.cards[0]?.rankLabel) || String(a.label).localeCompare(String(b.label)));
    rankCandidates.sort((a, b) => rankWeight(a.rankLabel) - rankWeight(b.rankLabel));

    return {
      rankTotals,
      commonCandidates,
      exclusiveCandidates: rankCandidates.map(candidate => ({ ...candidate, type: 'exclusive', mergeType: CARD_UPGRADE_TYPES.exclusive.id, key: `exclusive:${candidate.rank}` })),
      randomCandidates: rankCandidates.map(candidate => ({ ...candidate, type: 'random', mergeType: CARD_UPGRADE_TYPES.random.id, key: `random:${candidate.rank}` })),
      totalCards: cards.length,
      usableCards: usableCards.length
    };
  }

  async function submitCardUpgrade(userId, selected) {
    return smb.api(`/api/inventory/${encodeURIComponent(userId)}/cards/merge/`, {
      method: 'POST',
      body: {
        cards: selected.cardIds.map(id => Number(id)),
        type: Number(selected.mergeType)
      }
    });
  }

  function normalizeUpgradeResultCard(payload) {
    const source = payload?.content || payload?.card || payload?.result || payload?.dropped_card || payload;
    const card = source?.card || source || {};
    return {
      id: Number(card?.id || source?.id || 0),
      rank: String(card?.rank || ''),
      rankLabel: formatDeckRank(card?.rank),
      imageUrl: toAbsoluteMediaUrl(card?.cover?.high || card?.cover?.mid || source?.cover?.high || source?.cover?.mid || ''),
      label: buildDeckCardLabel(card),
      subtitle: buildDeckCardSubtitle(card),
      raw: payload
    };
  }

  function selectHighestRankTaskCard(cards) {
    const ranks = ['F','E','D','C','B','A','S','RE','EV'];
    const available = (Array.isArray(cards) ? cards : []).filter(card => card?.canChoose === true && Number(card.id) > 0);
    if (available.some(card => !ranks.includes(formatDeckRank(card.rank)))) return null;
    return available.sort((a,b) =>
      ranks.indexOf(formatDeckRank(b.rank)) - ranks.indexOf(formatDeckRank(a.rank))
      || (Number(b.score) || 0) - (Number(a.score) || 0))[0] || null;
  }

  async function openConfiguredDeck(deckIdSource, progressCb, options = {}) {
    const user = await getCurrentUserProfile();
    const currentUserId = Number(user?.id || 0);
    if (!currentUserId) {
      throw new Error('Не удалось определить текущий аккаунт для открытия пака.');
    }
    const deckCandidates = await getDeckIdCandidatesFromValue(deckIdSource);
    let deckId = null;
    let deckMeta = null;
    let deckInstanceId = null;

    progressCb?.(`Ищу неоткрытую колоду среди паков: ${deckCandidates.join(', ')}...`);

    for (const candidateId of deckCandidates) {
      const [candidateMeta, deckList] = await Promise.all([
        getDeckMeta(candidateId).catch(() => null),
        listUnopenedDecks(currentUserId, candidateId).catch(() => null)
      ]);
      const deckItems = Array.isArray(deckList?.results)
        ? deckList.results
        : Array.isArray(deckList)
          ? deckList
          : [];
      const candidateDeckInstanceId = deckItems[0]?.id || null;
      if (!candidateMeta || !candidateDeckInstanceId) continue;
      deckId = candidateId;
      deckMeta = candidateMeta;
      deckInstanceId = candidateDeckInstanceId;
      break;
    }

    if (!deckInstanceId) {
      throw new Error(`Не нашёл неоткрытую колоду среди настроенных паков: ${deckCandidates.join(', ')}.`);
    }

    progressCb?.(`Открываю колоду #${deckInstanceId} из пака #${deckId}...`);
    const rawCards = await openInventoryDeck(deckInstanceId);
    const detailCards = await Promise.all(rawCards.map(card => getInventoryCardDetails(card.id)));
    const cards = rawCards.map((card, index) => {
      const detail = detailCards[index] || {};
      return {
        id: Number(card.id || 0),
        rank: String(card.rank || ''),
        rankLabel: formatDeckRank(card.rank),
        score: Number(card.score || 0),
        premiumSlot: index === 3,
        imageUrl: toAbsoluteMediaUrl(card.cover?.high || card.cover?.mid),
        label: buildDeckCardLabel(detail),
        subtitle: buildDeckCardSubtitle(detail),
        titleName: String(detail?.title?.main_name || ''),
        characterName: String(detail?.character?.name || ''),
        canChoose: (index < 3 || Boolean(user?.is_premium)) && card.can_choose !== false && card.is_locked !== true
      };
    });

    const settings = options.task ? await smb.loadSettings() : {};
    let chosenCard = options.task && settings.battlepassAutoPickCard === true ? selectHighestRankTaskCard(cards) : null;
    if (chosenCard) progressCb?.(`Автовыбор: ранг ${chosenCard.rankLabel} · ${chosenCard.label}`);
    else {
      if (typeof smb.showDeckChoiceModal !== 'function') throw new Error('Модалка выбора карт не инициализирована.');
      progressCb?.('Колода открыта. Выбери карту в окне SailorM...');
      chosenCard = await smb.showDeckChoiceModal({deckName:deckMeta?.name || 'Колода',premiumAvailable:Boolean(user?.is_premium),cards});
    }
    if (Number((await getCurrentUserProfile())?.id || 0) !== currentUserId) throw new Error('Аккаунт изменился; выбор карты остановлен.');

    progressCb?.(`Забираю карту: ${chosenCard.label}`);
    await chooseInventoryDeckCard(deckInstanceId, chosenCard.id);
    if (options.task && settings.battlepassAutoPickCard === true) smb.toast?.(`Получена карта: ${chosenCard.label} · ранг ${chosenCard.rankLabel}`);

    return {
      deckId,
      deckInstanceId,
      deckName: deckMeta?.name || 'Колода',
      chosenCard,
      cards
    };
  }

  function buildDeckCardLabel(card) {
    const characterName = String(card?.character?.name || '').trim();
    const titleName = String(card?.title?.main_name || '').trim();
    return characterName || titleName || `Карта #${card?.id || '?'}`;
  }

  function buildDeckCardSubtitle(card) {
    const characterName = String(card?.character?.name || '').trim();
    const titleName = String(card?.title?.main_name || '').trim();
    if (characterName && titleName) return titleName;
    return String(card?.title?.secondary_name || '').trim();
  }

  function shuffleArray(items) {
    const next = Array.isArray(items) ? [...items] : [];
    for (let index = next.length - 1; index > 0; index -= 1) {
      const randomIndex = Math.floor(Math.random() * (index + 1));
      [next[index], next[randomIndex]] = [next[randomIndex], next[index]];
    }
    return next;
  }

  function normalizeExchangeInventoryItem(item) {
    const inventoryItemId = Number(item?.id || 0);
    const card = item?.card || {};
    return {
      inventoryItemId,
      cardId: Number(card?.id || 0),
      rank: String(card?.rank || ''),
      score: Number(card?.score || 0),
      imageUrl: toAbsoluteMediaUrl(card?.cover?.high || card?.cover?.mid || ''),
      label: buildDeckCardLabel(card),
      subtitle: buildDeckCardSubtitle(card),
      raw: item
    };
  }

  async function detectOwnedExchangeCardIds(cardIds) {
    const uniqueCardIds = [...new Set((Array.isArray(cardIds) ? cardIds : []).map(Number).filter(id => id > 0))];
    if (!uniqueCardIds.length) return new Set();

    const query = uniqueCardIds.map(cardId => `card_id=${cardId}`).join('&');
    const payload = await smb.apiGet(`/api/v2/inventory/cards/has_cards/?${query}`);
    const ownedIds = ReMangaFeatures.ownedIds(payload);
    return new Set(ownedIds);
  }

  async function getExchangeTargetCandidates(currentUserId) {
    const seeds = [...new Set(EXCHANGE_SEED_USER_IDS.map(Number).filter(id => id > 0 && id !== currentUserId))];
    const discovered = [];
    const exchangeTargetHistory = await loadExchangeTargetHistory(currentUserId);
    const recentTargets = new Set(exchangeTargetHistory.slice(0, Math.max(4, seeds.length)));

    for (const seedUserId of seeds) {
      const payload = await listUserExchanges(seedUserId, 1).catch(() => null);
      const exchanges = Array.isArray(payload?.results) ? payload.results : [];
      for (const exchange of exchanges) {
        const creatorId = Number(exchange?.creator?.id || 0);
        const partnerId = Number(exchange?.partner?.id || 0);
        if (creatorId > 0 && creatorId !== currentUserId) discovered.push(creatorId);
        if (partnerId > 0 && partnerId !== currentUserId) discovered.push(partnerId);
      }
    }

    const uniqueCandidates = [...new Set([...seeds, ...discovered].filter(id => id > 0 && id !== currentUserId))];
    const freshCandidates = [];
    const repeatedCandidates = [];

    for (const userId of shuffleArray(uniqueCandidates)) {
      if (recentTargets.has(userId)) repeatedCandidates.push(userId);
      else freshCandidates.push(userId);
    }

    return [...freshCandidates, ...repeatedCandidates];
  }

  async function buildExchangePlan(task) {
    const remaining = Math.max(0, Number(task?.goal || 0) - Number(task?.progress || 0));
    const currentUser = await fetchCurrentUser();
    const currentUserId = Number(currentUser?.id || 0);
    if (!currentUserId) throw new Error('Не удалось определить текущего пользователя для обмена.');

    const targetUserIds = await getExchangeTargetCandidates(currentUserId);
    if (!targetUserIds.length) {
      throw new Error('Не удалось собрать список пользователей для случайного обмена.');
    }

    const ownCardsPayload = await listExchangeableCards(currentUserId, 1, 20).catch(() => null);
    const ownCards = (Array.isArray(ownCardsPayload?.results) ? ownCardsPayload.results : [])
      .map(normalizeExchangeInventoryItem)
      .filter(item => item.inventoryItemId > 0 && item.cardId > 0);

    const sortedOwnCards = [...ownCards].sort((left, right) => {
      if (left.score !== right.score) return left.score - right.score;
      return left.inventoryItemId - right.inventoryItemId;
    });

    for (const targetUserId of targetUserIds) {
      const partnerCardsPayload = await listExchangeableCards(targetUserId, 1, 20).catch(() => null);
      const partnerCards = (Array.isArray(partnerCardsPayload?.results) ? partnerCardsPayload.results : [])
        .map(normalizeExchangeInventoryItem)
        .filter(item => item.inventoryItemId > 0 && item.cardId > 0);

      const ownedPartnerCardIds = await detectOwnedExchangeCardIds(partnerCards.map(item => item.cardId));
      const preferredPartnerCard = partnerCards.find(item => item.cardId && !ownedPartnerCardIds.has(item.cardId)) || partnerCards[0];
      const creatorCard = sortedOwnCards[0];
      if (!creatorCard && !preferredPartnerCard) continue;

      return {
        remaining,
        currentUserId,
        targetUserId,
        creatorCard: creatorCard || null,
        partnerCard: preferredPartnerCard || null
      };
    }

    throw new Error('Не удалось подобрать обмен, в котором есть хотя бы одна доступная карточка.');
  }

  async function cancelExchangeOffer(currentUserId, targetUserId, exchangeId) {
    const candidateUserIds = [...new Set([targetUserId, currentUserId].map(Number).filter(id => id > 0))];
    const statusCandidates = ['canceled', 'cancelled'];
    let lastError = null;

    for (const userId of candidateUserIds) {
      const currentDetail = await getExchangeDetail(userId, exchangeId).catch(() => null);
      const currentStatus = String(currentDetail?.status || '').toLowerCase();
      if (currentStatus === 'canceled') return currentDetail;
      if (!currentDetail && userId !== currentUserId) continue;

      for (const status of statusCandidates) {
        try {
          const patched = await patchExchangeOffer(userId, exchangeId, { status });
          const nextStatus = String(patched?.status || '').toLowerCase();
          if (nextStatus === 'canceled') return patched;

          const refreshed = await getExchangeDetail(userId, exchangeId).catch(() => null);
          if (String(refreshed?.status || '').toLowerCase() === 'canceled') return refreshed;
          lastError = new Error('Сайт не подтвердил отмену обмена.');
        } catch (error) {
          lastError = error;
        }
      }
    }

    throw lastError || new Error('Не удалось отменить отправленный обмен.');
  }

  async function findRecentExchangeOffer(currentUserId, targetUserId, creatorCardIds = [], partnerCardIds = []) {
    const creatorSet = new Set((Array.isArray(creatorCardIds) ? creatorCardIds : []).map(Number).filter(id => id > 0));
    const partnerSet = new Set((Array.isArray(partnerCardIds) ? partnerCardIds : []).map(Number).filter(id => id > 0));
    const payload = await listUserExchanges(currentUserId, 1).catch(() => null);
    const exchanges = Array.isArray(payload?.results) ? payload.results : [];

    const matchesCards = (items, expectedSet) => {
      if (!expectedSet.size) return !Array.isArray(items?.cards) || items.cards.length === 0;
      const actualIds = Array.isArray(items?.cards) ? items.cards.map(item => Number(item?.id || item)).filter(id => id > 0) : [];
      if (actualIds.length !== expectedSet.size) return false;
      return actualIds.every(id => expectedSet.has(id));
    };

    return exchanges.find(exchange => {
      const creatorId = Number(exchange?.creator?.id || 0);
      const partnerId = Number(exchange?.partner?.id || 0);
      if (creatorId !== currentUserId || partnerId !== targetUserId) return false;
      return matchesCards(exchange?.items_creator, creatorSet) && matchesCards(exchange?.items_partner, partnerSet);
    }) || null;
  }

  async function findLatestPendingExchangeOffer(currentUserId, targetUserId) {
    const payload = await listUserExchanges(currentUserId, 1).catch(() => null);
    const exchanges = Array.isArray(payload?.results) ? payload.results : [];
    return exchanges.find(exchange => {
      const creatorId = Number(exchange?.creator?.id || 0);
      const partnerId = Number(exchange?.partner?.id || 0);
      const status = String(exchange?.status || '').toLowerCase();
      return creatorId === currentUserId && partnerId === targetUserId && status === 'wait';
    }) || null;
  }

  async function runExchangeTask(task, progressCb) {
    if (!isExchangeTask(task)) {
      throw new Error('Эта задача не относится к обменам карточками.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    progressCb?.('Подбираю случайного пользователя для обмена...');
    const plan = await buildExchangePlan(beforeTask);
    let exchangeId = 0;
    let canceledExchange = null;
    let mainError = null;

    try {
      progressCb?.(`Отправляю обмен пользователю #${plan.targetUserId}...`);
      const creatorCards = plan.creatorCard?.inventoryItemId ? [plan.creatorCard.inventoryItemId] : [];
      const partnerCards = plan.partnerCard?.inventoryItemId ? [plan.partnerCard.inventoryItemId] : [];
      if (!creatorCards.length && !partnerCards.length) {
        throw new Error('Нельзя отправить обмен без единой карточки.');
      }

      const createdExchange = await createExchangeOffer(plan.currentUserId, {
        creator: plan.currentUserId,
        partner: plan.targetUserId,
        items_creator: { cards: creatorCards },
        items_partner: { cards: partnerCards },
        message_creator: ''
      });
      exchangeId = Number(createdExchange?.id || createdExchange?.content?.id || createdExchange?.result?.id || 0);
      if (!exchangeId) {
        const recentExchange = await findRecentExchangeOffer(
          plan.currentUserId,
          plan.targetUserId,
          plan.creatorCard?.cardId ? [plan.creatorCard.cardId] : [],
          plan.partnerCard?.cardId ? [plan.partnerCard.cardId] : []
        );
        exchangeId = Number(recentExchange?.id || 0);
      }
      if (!exchangeId) {
        progressCb?.('Сайт не вернул id обмена сразу, проверю историю после засчёта.');
      }

      progressCb?.('Обмен отправлен. Жду засчёт battlepass...');
      let finalTask = await waitForTaskUpdate(
        beforeTask.id,
        nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
        {
          attempts: 14,
          delayMs: 500,
          initialTask: beforeTask
        }
      );

      if (Number(finalTask?.progress || 0) <= currentProgress) {
        throw new Error('Сайт не засчитал отправку обмена в battlepass.');
      }

      await rememberExchangeTarget(plan.currentUserId, plan.targetUserId);

      if (!exchangeId) {
        const pendingExchange = await findLatestPendingExchangeOffer(plan.currentUserId, plan.targetUserId);
        exchangeId = Number(pendingExchange?.id || 0);
      }

      if (exchangeId > 0) {
        progressCb?.(`Засчёт подтверждён. Отменяю обмен #${exchangeId}...`);
        canceledExchange = await cancelExchangeOffer(plan.currentUserId, plan.targetUserId, exchangeId);
      } else {
        progressCb?.('Засчёт подтверждён, но id обмена сайт не вернул.');
      }

      let claimed = false;
      if (smb.isTaskReady(finalTask)) {
        progressCb?.(`Забираю награду: ${finalTask.name}`);
        await smb.claimTask(finalTask.id);
        claimed = true;
        const claimedState = await loadState();
        finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
      }

      return {
        before: beforeTask,
        after: finalTask,
        claimed,
        exchangeId,
        targetUserId: plan.targetUserId,
        creatorCard: plan.creatorCard,
        partnerCard: plan.partnerCard,
        canceledExchange
      };
    } catch (error) {
      mainError = error;
      throw error;
    } finally {
      if (exchangeId > 0 && !canceledExchange) {
        try {
          progressCb?.(`Пробую убрать незавершённый обмен #${exchangeId}...`);
          canceledExchange = await cancelExchangeOffer(plan.currentUserId, plan.targetUserId, exchangeId);
        } catch (cancelError) {
          if (!mainError) {
            throw cancelError;
          }
          progressCb?.(`Не удалось отменить обмен #${exchangeId}: ${cancelError?.message || cancelError}`);
        }
      }
    }
  }

  async function runNewCardsTask(task, progressCb) {
    if (!isDeckCardTask(task)) {
      throw new Error('Эта задача не относится к открытию новых карточек.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    progressCb?.('Подготавливаю колоду с новыми карточками...');

    const deckCandidates = await getDeckIdCandidatesForTask(beforeTask);
    const deckResult = await openConfiguredDeck(deckCandidates, progressCb, {task:true});

    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
      {
        attempts: 12,
        delayMs: 350,
        initialTask: beforeTask
      }
    );

    if (Number(finalTask?.progress || 0) <= currentProgress) {
      throw new Error('Сайт не засчитал открытие новой карточки после выбора.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed,
      deckId: deckResult.deckId,
      deckInstanceId: deckResult.deckInstanceId,
      chosenCard: deckResult.chosenCard
    };
  }

  // Auto-pick the cheapest valid upgrade so the task runs WITHOUT the manual modal:
  // prefer a "common" merge (only 2 cards, lowest rank → minimal card loss); otherwise an
  // enabled exclusive/random rank-merge (3 distinct-title cards of the same rank).
  function pickAutoUpgradeCandidate(plan) {
    const common = (plan.commonCandidates || []).find(c => (c?.cardIds?.length || 0) >= CARD_UPGRADE_TYPES.common.required);
    if (common) return { ...common, typeLabel: CARD_UPGRADE_TYPES.common.label };
    const exclusive = (plan.exclusiveCandidates || []).find(c => !c.disabled && (c?.cardIds?.length || 0) >= CARD_UPGRADE_TYPES.exclusive.required);
    if (exclusive) return { ...exclusive, typeLabel: CARD_UPGRADE_TYPES.exclusive.label };
    const random = (plan.randomCandidates || []).find(c => !c.disabled && (c?.cardIds?.length || 0) >= CARD_UPGRADE_TYPES.random.required);
    if (random) return { ...random, typeLabel: CARD_UPGRADE_TYPES.random.label };
    return null;
  }

  async function runCardUpgradeTask(task, progressCb, interactive = false) {
    if (!isCardUpgradeTask(task)) {
      throw new Error('Эта задача не относится к апгрейду карточек.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    const user = await getCurrentUserProfile();
    const currentUserId = Number(user?.id || 0);
    if (!currentUserId) {
      throw new Error('Не удалось определить текущий аккаунт для апгрейда карт.');
    }

    progressCb?.('Загружаю карты для апгрейда...');
    const rawItems = await listCardUpgradeInventory(currentUserId, progressCb);
    const plan = buildCardUpgradePlan(rawItems);

    if (!plan.commonCandidates.length && !plan.exclusiveCandidates.some(item => !item.disabled) && !plan.randomCandidates.some(item => !item.disabled)) {
      throw new Error('Не нашёл подходящие карты для апгрейда. Нужно 2 карты одного тайтла и ранга или 3 карты одного ранга из разных произведений.');
    }

    // Ручной запуск («Выполнить») → показываем ОКНО с 3 вкладками (Обычный/Эксклюзивный/Рандомный),
    // где пользователь сам выбирает способ и ранг/карты (как в инвентаре). Авто-очередь (interactive=false)
    // не может ждать ввод пользователя — там авто-подбор самого дешёвого варианта.
    let selected;
    if (interactive && typeof smb.showCardUpgradeModal === 'function') {
      progressCb?.('Выбери способ и карты в открывшемся окне…');
      selected = await smb.showCardUpgradeModal(plan).catch(() => null);
      if (!selected) {                       // окно закрыто/отменено — не ошибка, карты не трогаем
        progressCb?.('Апгрейд отменён — карты не тронуты.');
        return { before: beforeTask, after: beforeTask, claimed: false, cancelled: true };
      }
    } else {
      selected = pickAutoUpgradeCandidate(plan);
    }
    if (!selected?.cardIds?.length || !selected?.mergeType) {
      throw new Error('Не нашёл подходящий вариант апгрейда карт. Нужно 2 карты одного тайтла и ранга или 3 карты одного ранга из разных произведений.');
    }

    progressCb?.(`Запускаю ${selected.typeLabel || 'апгрейд'}: ${selected.label}`);
    const upgradePayload = await submitCardUpgrade(currentUserId, selected);
    const resultCard = normalizeUpgradeResultCard(upgradePayload);
    progressCb?.(`Получена карта: ${resultCard.label}${resultCard.rankLabel ? ` · ${resultCard.rankLabel}` : ''}`);

    if (typeof smb.showCardUpgradeResultModal === 'function') {
      await smb.showCardUpgradeResultModal({
        selected,
        resultCard
      }).catch(() => null);
    }

    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
      {
        attempts: 12,
        delayMs: 350,
        initialTask: beforeTask
      }
    );

    if (Number(finalTask?.progress || 0) <= currentProgress) {
      throw new Error('Сайт не засчитал апгрейд карточек после выполнения.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed,
      selected,
      resultCard
    };
  }

  async function runSearchTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isAutoSearchTask(task)) {
      throw new Error('Эта задача не относится к жанрам или категориям.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        visited: 0,
        before: beforeTask,
        after: beforeTask,
        titles: []
      };
    }

    progressCb?.('Подбираю тайтлы через каталог /manga...');
    const plan = await buildSearchTaskPlan(beforeTask, { progressCb });

    if (!plan.selectedTitles.length) {
      const d = plan.diagnostics || {};
      throw new Error(`Нет подходящих непрочитанных бесплатных глав: проверено ${d.checkedTitles || 0}, прочитаны или закрыты ${d.noUnreadFreeChapters || 0}.${d.errors?.length ? ` Ошибки запросов: ${d.errors.length}; ${d.errors[0]}` : ''}`);
    }

    const remaining = Math.max(0, goal - currentProgress);
    const candidateCount = Math.min(
      plan.selectedTitles.length,
      Math.max(remaining + 2, remaining * 2, 4)
    );
    const selectedTitles = plan.selectedTitles.slice(0, candidateCount || plan.selectedTitles.length);
    const batchResult = await runAcceptedChapterChunks(selectedTitles, {
      deferConfirmation: task.deferTaskCredit === true,
      taskId: beforeTask.id,
      initialTask: beforeTask,
      initialProgress: currentProgress,
      goal,
      progressCb,
      onAccepted: async title => {
        await rememberVisitedTitle(beforeTask.id, title.dir);
      }
    }, 'reading');

    const openedTitles = batchResult.processedItems;
    let finalTask = batchResult.finalTask || beforeTask;
    currentProgress = batchResult.currentProgress;

    for (const failure of batchResult.failures || []) {
      if (!failure?.item?.dir) continue;
      await rememberFailedSearchTitle(beforeTask.id, failure.item.dir);
      await rememberBlacklistedTitle(failure.item.dir, 'search_failure', `search:${getSearchField(beforeTask)}`);
    }

    // Accepted views may be credited later. They are already in visited history;
    // delayed credit is not a reason to blacklist the whole title.

    if (!batchResult.pendingConfirmation && Number(finalTask?.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('Сайт принял чтение найденных глав, но battlepass не увеличил прогресс задачи.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const refreshed = await loadState();
      finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      visited: openedTitles.length,
      before: beforeTask,
      after: finalTask,
      tagNames: plan.tagNames,
      resolvedTags: plan.resolvedTags,
      titles: openedTitles,
      pendingConfirmation: batchResult.pendingConfirmation,
      expectedProgress: Math.min(goal, Number(beforeTask.progress || 0) + openedTitles.length),
      claimed
    };
  }

  async function runWorldTravelTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isWorldTravelTask(task)) {
      throw new Error('Эта задача не относится к путешествию по мирам.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        visited: 0,
        before: beforeTask,
        after: beforeTask,
        titles: []
      };
    }

    const openedTitles = [];
    let finalTask = beforeTask;
    let hadAnyCandidates = false;

    const maxRounds = Math.min(12, Math.max(3, Math.ceil((goal - currentProgress) / 3) + 2));
    for (let round = 1; round <= maxRounds && currentProgress < goal; round += 1) {
      const progressBeforeRound = currentProgress;
      progressCb?.(round === 1
        ? 'Подбираю новые тайтлы через каталог /manga...'
        : `Добираю оставшиеся новые тайтлы: раунд ${round}/${maxRounds}...`);

      const plan = await buildWorldTravelPlan(finalTask, progressCb);
      if (!plan.selectedTitles.length) {
        if (!hadAnyCandidates) {
          throw new Error('Не удалось найти новые тайтлы с бесплатными главами.');
        }
        break;
      }

      hadAnyCandidates = true;
      const remaining = Math.max(0, goal - currentProgress);
      const candidateCount = Math.min(
        plan.selectedTitles.length,
        Math.max(remaining + 2, remaining * 2, 4)
      );
      const selectedTitles = plan.selectedTitles.slice(0, candidateCount || plan.selectedTitles.length);
      const batchResult = await runAcceptedChapterChunks(selectedTitles, {
        deferConfirmation: task.deferTaskCredit === true,
        taskId: beforeTask.id,
        initialTask: finalTask,
        initialProgress: currentProgress,
        goal,
        progressCb,
        onAccepted: async title => {
          await rememberVisitedTitle(beforeTask.id, title.dir);
        }
      }, 'reading');

      openedTitles.push(...batchResult.processedItems);
      finalTask = batchResult.finalTask || finalTask;
      currentProgress = batchResult.currentProgress;

      for (const failure of batchResult.failures || []) {
        if (!failure?.item?.dir) continue;
        await rememberFailedSearchTitle(beforeTask.id, failure.item.dir);
        await rememberBlacklistedTitle(failure.item.dir, 'world_failure', 'reading');
      }

      // Keep accepted but not-yet-credited views out of the failure blacklist.
      if (batchResult.pendingConfirmation) {
        progressCb?.('Новые тайтлы приняты. Ожидаю серверный зачёт без повторной отправки.');
        break;
      }

      if (currentProgress <= progressBeforeRound) {
        throw new Error('Сайт принял чтение новых тайтлов, но battlepass не увеличил прогресс задачи.');
      }
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const refreshed = await loadState();
      finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      visited: openedTitles.length,
      before: beforeTask,
      after: finalTask,
      titles: openedTitles,
      expectedProgress: Math.min(goal, Number(beforeTask.progress || 0) + openedTitles.length),
      pendingConfirmation: openedTitles.length > 0 && Number(finalTask?.progress || 0) <
        Math.min(goal, Number(beforeTask.progress || 0) + openedTitles.length) && !smb.isTaskReady(finalTask),
      claimed
    };
  }

  async function runAcceptedChapterChunks(chapters, options, kind) {
    const { taskId, initialTask, initialProgress, goal, progressCb, onAccepted, deferConfirmation } = options;
    const reading = kind === 'reading';
    const chunkSize = reading ? READING_FAST_CHUNK_SIZE : LIKE_FAST_CHUNK_SIZE;
    const token = ReMangaApi.documentToken(), accountId = smb.activeAccountId;
    const assertAccount = () => {
      if (token !== ReMangaApi.documentToken() || accountId !== smb.activeAccountId) {
        throw new Error('Аккаунт сменился; очередь действий остановлена.');
      }
    };
    const remaining = Math.max(0, goal - Number(initialProgress || 0));
    const seen = new Set();
    const selected = chapters.filter(ch => {
      const id = Number(ch.chapterId);
      if (!id || seen.has(id)) return false;
      seen.add(id); return true;
    }).slice(0, remaining);
    const processedItems = [];
    let finalTask = initialTask, currentProgress = Number(initialProgress || 0);
    // Submit at most the missing budget once. Credit is asynchronous even when
    // using the site's own button; a short empty poll must not replay actions.
    for (let index = 0; index < selected.length && currentProgress < goal; index += chunkSize) {
      assertAccount();
      const chunk = selected.slice(index, index + Math.min(chunkSize, goal - currentProgress));
      if (reading) {
        for (const chapter of chunk) {
          assertAccount();
          progressCb?.(`Отмечаю главу: ${getReadableChapterLabel(chapter)}`);
          await submitChapterView(chapter.chapterId);
          await rememberViewedChapter(chapter.chapterId, 'reading');
          await onAccepted?.(chapter);
          processedItems.push(chapter);
          if (chapter !== chunk[chunk.length - 1]) await smb.sleep(READING_FAST_ITEM_DELAY_MS);
        }
      } else {
        // The site accepts bulk likes but credits Battlepass once per POST,
        // rather than per chapter. Use the reader's single-chapter contract.
        for (const chapter of chunk) {
          assertAccount();
          progressCb?.(`Ставлю лайки: ${processedItems.length + 1} из ${selected.length}`);
          await submitChapterLike(chapter.chapterId);
          processedItems.push(chapter);
          if (chapter !== chunk[chunk.length - 1]) await smb.sleep(LIKE_FAST_ITEM_DELAY_MS);
        }
      }
      const state = await loadTaskProgress();
      assertAccount();
      finalTask = state.tasks.find(t => t.id === taskId);
      if (!finalTask) throw new Error('Задание больше не доступно на сервере; зачёт не подтверждён.');
      if (Number(finalTask.progress || 0) > currentProgress) {
        currentProgress = Number(finalTask.progress || 0);
        progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
      }
      if (!reading && index + chunkSize < selected.length) await smb.sleep(LIKE_FAST_ITEM_DELAY_MS);
    }
    const expected = Math.min(goal, Number(initialProgress || 0) + processedItems.length);
    if (!deferConfirmation && processedItems.length && currentProgress < expected && !smb.isTaskReady(finalTask)) {
      progressCb?.(`Ожидаю серверный зачёт: принято ${processedItems.length}, подтверждено ${currentProgress}/${goal}`);
      finalTask = await waitForTaskUpdate(taskId, t => Number(t.progress || 0) >= expected || smb.isTaskReady(t), {
        attempts: 26, delayMs: 3000, initialTask: finalTask
      });
      assertAccount();
      currentProgress = Number(finalTask.progress || 0);
      progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
    }
    return { processedItems, failures: [], noProgressItems: [], finalTask, currentProgress,
      pendingConfirmation: currentProgress < expected && !smb.isTaskReady(finalTask) };
  }

  async function runFastChapterReadChunks(chapters, options) {
    return runAcceptedChapterChunks(chapters, options, 'reading');
  }

  async function runFastChapterLikeChunks(chapters, options) {
    return runAcceptedChapterChunks(chapters, options, 'like');
  }

  async function runChapterReadTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isChapterReadTask(task)) {
      throw new Error('Эта задача не относится к чтению глав.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        visited: 0,
        before: beforeTask,
        after: beforeTask,
        chapters: []
      };
    }

    let finalTask = beforeTask;
    const visitedChapters = [];
    let hadAnyCandidates = false;

    for (let round = 1; round <= 4 && currentProgress < goal; round += 1) {
      const progressBeforeRound = currentProgress;
      progressCb?.(round === 1
        ? 'Подбираю новые главы через API...'
        : `Добираю оставшийся прогресс по главам: раунд ${round}/4...`);

      const plan = await buildReadingPlan(finalTask);
      if (!plan.selectedChapters.length) {
        if (!hadAnyCandidates) {
          throw new Error('Не удалось найти новые бесплатные главы.');
        }
        break;
      }

      hadAnyCandidates = true;
      const batchResult = await runFastChapterReadChunks(plan.selectedChapters, {
        deferConfirmation: task.deferTaskCredit === true,
        taskId: beforeTask.id,
        initialTask: finalTask,
        initialProgress: currentProgress,
        goal,
        progressCb
      });

      visitedChapters.push(...batchResult.processedItems);
      finalTask = batchResult.finalTask || finalTask;
      const progressBeforeWait = currentProgress;
      currentProgress = batchResult.currentProgress;

      if (batchResult.pendingConfirmation) {
        progressCb?.('Чтение принято. Зачёт ещё обрабатывается сервером; повторная отправка остановлена.');
        break;
      }

      if (!task.deferTaskCredit && Number(finalTask?.progress || 0) < goal && Number(finalTask?.progress || 0) > progressBeforeWait) {
        finalTask = await waitForTaskUpdate(
          beforeTask.id,
          nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
          {
            attempts: 8,
            delayMs: 700,
            initialTask: finalTask
          }
        ) || finalTask;
        currentProgress = Number(finalTask?.progress || 0);
      }

      if (currentProgress >= goal || smb.isTaskReady(finalTask)) {
        break;
      }

      if (!batchResult.processedItems.length && !batchResult.noProgressItems.length) {
        break;
      }

      if (currentProgress <= progressBeforeRound) {
        progressCb?.('Чтение принято. Ожидаю серверный зачёт, тайтл не исключается из очереди.');
        break;
      }
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const refreshed = await loadState();
      finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      visited: visitedChapters.length,
      before: beforeTask,
      after: finalTask,
      chapters: visitedChapters,
      expectedProgress: Math.min(goal, Number(beforeTask.progress || 0) + visitedChapters.length),
      pendingConfirmation: visitedChapters.length > 0 && Number(finalTask?.progress || 0) <
        Math.min(goal, Number(beforeTask.progress || 0) + visitedChapters.length) && !smb.isTaskReady(finalTask),
      claimed
    };
  }

  async function runLikeTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isLikeTask(task)) {
      throw new Error('Эта задача не относится к лайкам.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const beforeLikeFamily = collectTaskFamily(before.tasks, isLikeTask);
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        visited: 0,
        before: beforeTask,
        after: beforeTask,
        chapters: []
      };
    }

    progressCb?.('Подбираю нелайкнутые главы через API...');
    const plan = await buildLikePlan(beforeTask, progressCb);

    if (!plan.selectedChapters.length) {
      throw new Error('Не удалось найти доступные нелайкнутые главы.');
    }

    const batchResult = await runFastChapterLikeChunks(plan.selectedChapters, {
      deferConfirmation: task.deferTaskCredit === true,
      taskId: beforeTask.id,
      initialTask: beforeTask,
      initialProgress: currentProgress,
      goal,
      progressCb
    });

    const likedChapters = batchResult.processedItems;
    let finalTask = batchResult.finalTask || beforeTask;
    currentProgress = batchResult.currentProgress;

    for (const failure of batchResult.failures || []) {
      if (failure?.item?.dir) await rememberBlacklistedTitle(failure.item.dir, 'like_failure', 'like');
    }
    for (const chapter of batchResult.noProgressItems || []) {
      if (chapter?.dir) await rememberBlacklistedTitle(chapter.dir, 'no_progress', 'like');
    }

    if (!task.deferTaskCredit && Number(finalTask?.progress || 0) < goal && Number(finalTask?.progress || 0) > Number(beforeTask.progress || 0)) {
      finalTask = await waitForTaskUpdate(
        beforeTask.id,
        nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
        {
          attempts: 8,
          delayMs: 700,
          initialTask: finalTask
        }
      ) || finalTask;
      currentProgress = Number(finalTask?.progress || 0);
    }

    if (!batchResult.processedItems.length && Number(finalTask?.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('Сайт принял лайки глав, но battlepass не увеличил прогресс задачи.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const refreshed = await loadState();
      finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    const afterState = await loadState();
    const afterLikeFamily = describeFamilyProgress(
      beforeLikeFamily,
      collectTaskFamily(afterState.tasks, isLikeTask),
      beforeTask.id
    );
    finalTask = afterState.tasks.find(item => item.id === beforeTask.id) || finalTask;

    return {
      visited: likedChapters.length,
      before: beforeTask,
      after: finalTask,
      chapters: likedChapters,
      expectedProgress: Math.min(goal, Number(beforeTask.progress || 0) + likedChapters.length),
      pendingConfirmation: batchResult.pendingConfirmation && !smb.isTaskReady(finalTask),
      claimed,
      relatedTasks: afterLikeFamily
    };
  }

  async function runExpertRatingTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isExpertRatingTask(task)) {
      throw new Error('\u042d\u0442\u0430 \u0437\u0430\u0434\u0430\u0447\u0430 \u043d\u0435 \u043e\u0442\u043d\u043e\u0441\u0438\u0442\u0441\u044f \u043a \u043e\u0446\u0435\u043d\u043a\u0435 \u0442\u0430\u0439\u0442\u043b\u043e\u0432.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        title: null,
        chapters: [],
        claimed: false
      };
    }

    progressCb?.('\u041f\u043e\u0434\u0431\u0438\u0440\u0430\u044e \u0442\u0430\u0439\u0442\u043b \u0434\u043b\u044f \u043e\u0446\u0435\u043d\u043a\u0438...');
    const plan = await buildExpertRatingPlan(beforeTask);
    if (!plan.selectedTitle || plan.selectedChapters.length < EXPERT_RATING_REQUIRED_CHAPTERS) {
      throw new Error('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043d\u0430\u0439\u0442\u0438 \u0442\u0430\u0439\u0442\u043b \u0441 5 \u0431\u0435\u0441\u043f\u043b\u0430\u0442\u043d\u044b\u043c\u0438 \u0433\u043b\u0430\u0432\u0430\u043c\u0438 \u0434\u043b\u044f \u043e\u0446\u0435\u043d\u043a\u0438.');
    }

    const viewedChapters = [];
    try {
      for (const chapter of plan.selectedChapters) {
        const chapterId = chapter.chapterId || chapter.id;
        progressCb?.(`\u0427\u0438\u0442\u0430\u044e \u0433\u043b\u0430\u0432\u0443 \u043f\u0435\u0440\u0435\u0434 \u043e\u0446\u0435\u043d\u043a\u043e\u0439: ${plan.selectedTitle.rus_name} #${chapterId}`);
        await submitChapterView(chapterId);
        await rememberViewedChapter(chapterId, 'reading');
        viewedChapters.push(chapter);
        await smb.sleep(350);
      }

      progressCb?.(`\u0421\u0442\u0430\u0432\u043b\u044e \u043e\u0446\u0435\u043d\u043a\u0443 10/10: ${plan.selectedTitle.rus_name}`);
      await submitTitleRating(plan.selectedTitle.id, 10);
    } catch (error) {
      await rememberBlacklistedTitle(plan.selectedTitle.dir, 'expert_failure', 'expert');
      throw error;
    }
    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > currentProgress,
      {
        attempts: 8,
        delayMs: 180,
        initialTask: beforeTask
      }
    );
    let claimed = false;

    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`\u0417\u0430\u0431\u0438\u0440\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u0443: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    if (Number(finalTask.progress || 0) <= currentProgress) {
      await rememberBlacklistedTitle(plan.selectedTitle.dir, 'no_progress', 'expert');
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0437\u0430\u0441\u0447\u0438\u0442\u0430\u043b \u043e\u0446\u0435\u043d\u043a\u0443 \u0442\u0430\u0439\u0442\u043b\u0430.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      title: plan.selectedTitle,
      chapters: viewedChapters,
      claimed
    };
  }

  async function runDirectGameTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isDirectGameTask(task)) {
      throw new Error('Эта задача не поддерживает прямое выполнение через API.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const gameKey = smb.gameFromTask(beforeTask);

    if (!gameKey) {
      throw new Error('Не удалось определить мини-игру для этой задачи.');
    }

    if (Number(beforeTask.progress || 0) >= Number(beforeTask.goal || 0)) {
      return {
        before: beforeTask,
        after: beforeTask,
        claimed: false
      };
    }

    progressCb?.(`Отправляю прогресс ${beforeTask.name} через API...`);
    await smb.manageMinigame(smb.GAME_IDS[gameKey]);
    let finalTask = await waitForTaskUpdate(
      beforeTask.id,
      nextTask => Number(nextTask.progress || 0) > Number(beforeTask.progress || 0) || smb.isTaskReady(nextTask),
      {
        attempts: 7,
        delayMs: 160,
        initialTask: beforeTask
      }
    );
    let claimed = false;

    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      claimed
    };
  }

  async function runCommentTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isCommentTask(task)) {
      throw new Error('Эта задача не относится к комментариям.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const goal = Number(beforeTask.goal || 0);
    const currentProgress = Number(beforeTask.progress || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        commentId: null,
        deleted: false,
        claimed: false
      };
    }

    const { commentText } = await getAutomationCopySettings();
    progressCb?.('Публикую комментарий...');
    let created;
    try {
      created = await submitComment(commentText);
    } catch (error) {
      if (isCommentingUnavailableError(error)) {
        throw new Error('Для этого аккаунта комментарии сейчас недоступны.');
      }
      throw error;
    }
    const commentId = Number(created?.content?.id || 0) || null;
    if (!commentId) {
      throw new Error('Сайт не вернул id комментария.');
    }

    await rememberCommentId(commentId);

    let finalTask = beforeTask;
    let deleted = false;
    let claimed = false;

    try {
      await smb.sleep(900);
      const refreshed = await loadState();
      finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;

      if (smb.isTaskReady(finalTask)) {
        progressCb?.(`Забираю награду: ${finalTask.name}`);
        await smb.claimTask(finalTask.id);
        claimed = true;
        const claimedState = await loadState();
        finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
      }
    } finally {
      progressCb?.('Удаляю комментарий...');
      try {
        await deleteComment(commentId);
        deleted = true;
      } catch (_error) {
        deleted = false;
      }
    }

    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('Сайт не засчитал комментарий.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      commentId,
      deleted,
      claimed
    };
  }

  async function runCommentReplyTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isCommentReplyTask(task)) {
      throw new Error('\u042d\u0442\u0430 \u0437\u0430\u0434\u0430\u0447\u0430 \u043d\u0435 \u043e\u0442\u043d\u043e\u0441\u0438\u0442\u0441\u044f \u043a \u043e\u0442\u0432\u0435\u0442\u0430\u043c \u043d\u0430 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0438.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    const goal = Number(beforeTask.goal || 0);
    const currentProgress = Number(beforeTask.progress || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        replyId: null,
        targetCommentId: null,
        deleted: false,
        claimed: false
      };
    }

    progressCb?.('\u041f\u043e\u0434\u0431\u0438\u0440\u0430\u044e \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439 \u0434\u043b\u044f \u0430\u043a\u043a\u0443\u0440\u0430\u0442\u043d\u043e\u0433\u043e \u043e\u0442\u0432\u0435\u0442\u0430...');
    const plan = await buildCommentReplyPlan(beforeTask);
    const selectedReply = plan.selectedReplies[0];
    if (!selectedReply) {
      throw new Error('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043d\u0430\u0439\u0442\u0438 \u043f\u043e\u0434\u0445\u043e\u0434\u044f\u0449\u0438\u0439 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439 \u0434\u043b\u044f \u043e\u0442\u0432\u0435\u0442\u0430.');
    }

    const { replyText } = await getAutomationCopySettings();
    progressCb?.(`\u041e\u0442\u0432\u0435\u0447\u0430\u044e \u043d\u0430 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439: ${selectedReply.titleName}`);
    let created;
    try {
      created = await submitCommentReply(selectedReply.commentId, replyText);
    } catch (error) {
      if (isCommentingUnavailableError(error)) {
        throw new Error('Для этого аккаунта комментарии сейчас недоступны.');
      }
      throw error;
    }
    const replyId = Number(created?.content?.id || 0) || null;
    if (!replyId) {
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0432\u0435\u0440\u043d\u0443\u043b id \u043e\u0442\u0432\u0435\u0442\u0430.');
    }

    await rememberCommentId(replyId);
    await rememberCommentReply(selectedReply.commentId);

    let finalTask = beforeTask;
    let deleted = false;
    let claimed = false;

    try {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await smb.sleep(700);
        const refreshed = await loadState();
        finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
        if (Number(finalTask.progress || 0) > currentProgress) break;
      }

      if (smb.isTaskReady(finalTask)) {
        progressCb?.(`\u0417\u0430\u0431\u0438\u0440\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u0443: ${finalTask.name}`);
        await smb.claimTask(finalTask.id);
        claimed = true;
        const claimedState = await loadState();
        finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
      }
    } finally {
      progressCb?.('\u0423\u0434\u0430\u043b\u044f\u044e \u043e\u0442\u0432\u0435\u0442...');
      try {
        await deleteComment(replyId);
        deleted = true;
      } catch (_error) {
        deleted = false;
      }
    }

    if (Number(finalTask.progress || 0) <= currentProgress) {
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0437\u0430\u0441\u0447\u0438\u0442\u0430\u043b \u043e\u0442\u0432\u0435\u0442 \u043d\u0430 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      replyId,
      targetCommentId: selectedReply.commentId,
      deleted,
      claimed
    };
  }

  async function runOpinionRatingTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isOpinionRatingTask(task)) {
      throw new Error('\u042d\u0442\u0430 \u0437\u0430\u0434\u0430\u0447\u0430 \u043d\u0435 \u043e\u0442\u043d\u043e\u0441\u0438\u0442\u0441\u044f \u043a \u043e\u0446\u0435\u043d\u043a\u0435 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0435\u0432.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        votes: [],
        claimed: false
      };
    }

    progressCb?.('\u041f\u043e\u0434\u0431\u0438\u0440\u0430\u044e \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0438 \u0434\u043b\u044f \u043e\u0446\u0435\u043d\u043a\u0438...');
    const plan = await buildOpinionRatingPlan(beforeTask);
    if (!plan.selectedVotes.length) {
      throw new Error('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043d\u0430\u0439\u0442\u0438 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0438 \u0434\u043b\u044f \u043e\u0446\u0435\u043d\u043a\u0438.');
    }

    const votes = [];
    let finalTask = beforeTask;

    for (const entry of plan.selectedVotes) {
      if (currentProgress >= goal) break;

      progressCb?.(`\u041e\u0446\u0435\u043d\u0438\u0432\u0430\u044e \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0439: ${entry.titleName} #${entry.commentId}`);
      await submitCommentVote(entry.commentId, 0);
      await rememberCommentVote(entry.commentId);
      votes.push(entry);

      finalTask = await waitForTaskUpdate(
        beforeTask.id,
        nextTask => Number(nextTask.progress || 0) > currentProgress || smb.isTaskReady(nextTask),
        {
          attempts: 10,
          delayMs: 700,
          initialTask: finalTask
        }
      );

      if (Number(finalTask.progress || 0) > currentProgress) {
        currentProgress = Number(finalTask.progress || 0);
        progressCb?.(`\u041f\u0440\u043e\u0433\u0440\u0435\u0441\u0441 \u0432\u044b\u0440\u043e\u0441: ${currentProgress} / ${goal}`);
      }
    }

    if (Number(finalTask.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('Сайт не засчитал оценку комментариев.');
    }

    if (Number(finalTask.progress || 0) >= goal && !smb.isTaskReady(finalTask)) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await smb.sleep(700);
        const refreshed = await loadState();
        finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
        currentProgress = Number(finalTask.progress || 0);
        if (smb.isTaskReady(finalTask)) break;
      }
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`\u0417\u0430\u0431\u0438\u0440\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u0443: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    if (Number(finalTask.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0437\u0430\u0441\u0447\u0438\u0442\u0430\u043b \u043e\u0446\u0435\u043d\u043a\u0443 \u043a\u043e\u043c\u043c\u0435\u043d\u0442\u0430\u0440\u0438\u0435\u0432.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      votes,
      claimed
    };
  }

  async function runSimilarTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isSimilarTask(task)) {
      throw new Error('Эта задача не относится к похожим тайтлам.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        votes: [],
        claimed: false
      };
    }

    progressCb?.('Подбираю пары похожих тайтлов...');
    const plan = await buildSimilarPlan(beforeTask);
    if (!plan.selectedVotes.length) {
      throw new Error('Не удалось найти пары для голосования в похожем.');
    }

    const maxVotes = Math.max(0, goal - currentProgress);
    const selectedVotes = plan.selectedVotes.slice(0, maxVotes || plan.selectedVotes.length);
    const batchResult = await executeTaskBatches(selectedVotes, {
      taskId: beforeTask.id,
      initialTask: beforeTask,
      initialProgress: currentProgress,
      goal,
      batchSize: 2,
      delayBetweenBatches: 180,
      attempts: 4,
      delayMs: 140,
      progressCb,
      batchStartMessage: (currentBatch, totalBatches) => `Голосую за похожее пакетами: ${currentBatch}/${totalBatches}`,
      runItem: async entry => {
        progressCb?.(`Голосую за похожее: ${entry.baseTitle} -> ${entry.similarTitle}`);
        await submitSimilarVote(entry.title1Dir, entry.title2Dir, entry.voteType);
        await rememberSimilarVote(beforeTask.id, entry.pairKey);
        return entry;
      }
    });

    const votes = batchResult.processedItems;
    let finalTask = batchResult.finalTask || beforeTask;
    currentProgress = batchResult.currentProgress;

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      votes,
      claimed
    };
  }

  async function runProfileTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isProfileTask(task)) {
      throw new Error('Эта задача не относится к посещению профилей.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        profiles: [],
        claimed: false
      };
    }

    progressCb?.('Подбираю чужие профили...');
    const plan = await buildProfilePlan(beforeTask);
    if (!plan.selectedUserIds.length) {
      throw new Error('Не удалось найти подходящие чужие профили.');
    }

    const maxProfiles = Math.max(0, goal - currentProgress);
    const selectedUserIds = plan.selectedUserIds.slice(0, maxProfiles || plan.selectedUserIds.length);
    const batchResult = await executeTaskBatches(selectedUserIds, {
      taskId: beforeTask.id,
      initialTask: beforeTask,
      initialProgress: currentProgress,
      goal,
      batchSize: 1,
      delayBetweenBatches: 450,
      attempts: 10,
      delayMs: 700,
      progressCb,
      batchStartMessage: (currentBatch, totalBatches) => `Открываю профили: ${currentBatch}/${totalBatches}`,
      onNoProgress: userId => `Визит в профиль #${userId} не дал прогресса, пробую следующий профиль.`,
      runItem: async userId => {
        progressCb?.(`Проверяю профиль пользователя #${userId} через API...`);
        const directResult = await submitProfileVisitDirect(userId);
        await rememberProfileVisit(userId);
        return directResult;
      }
    });

    const visitedProfiles = batchResult.processedItems;
    let finalTask = batchResult.finalTask || beforeTask;
    currentProgress = batchResult.currentProgress;

    if (Number(finalTask.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('Сайт не засчитал посещение чужого профиля через запрос с текущей страницы.');
    }

    let claimed = false;
    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`Забираю награду: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    return {
      before: beforeTask,
      after: finalTask,
      profiles: visitedProfiles,
      claimed
    };
  }

  async function runFriendRequestTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isFriendRequestTask(task)) {
      throw new Error('\u042d\u0442\u0430 \u0437\u0430\u0434\u0430\u0447\u0430 \u043d\u0435 \u043e\u0442\u043d\u043e\u0441\u0438\u0442\u0441\u044f \u043a \u0437\u0430\u044f\u0432\u043a\u0430\u043c \u0432 \u0434\u0440\u0443\u0437\u044c\u044f.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        targetUser: null,
        claimed: false
      };
    }

    progressCb?.('\u041f\u043e\u0434\u0431\u0438\u0440\u0430\u044e \u043f\u043e\u0434\u0445\u043e\u0434\u044f\u0449\u0438\u0439 \u043f\u0440\u043e\u0444\u0438\u043b\u044c \u0434\u043b\u044f \u0437\u0430\u044f\u0432\u043a\u0438...');
    const plan = await buildFriendRequestPlan(beforeTask);
    if (!plan.currentUserId || !plan.selectedUserIds.length) {
      throw new Error('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043d\u0430\u0439\u0442\u0438 \u043f\u043e\u0434\u0445\u043e\u0434\u044f\u0449\u0438\u0439 \u043f\u0440\u043e\u0444\u0438\u043b\u044c \u0434\u043b\u044f \u0437\u0430\u044f\u0432\u043a\u0438 \u0432 \u0434\u0440\u0443\u0437\u044c\u044f.');
    }

    let finalTask = beforeTask;
    let claimed = false;
    let targetUser = null;
    const sentUserIds = [];   // \u043a\u043e\u043c\u0443 \u0441\u043b\u0430\u043b\u0438 \u0437\u0430\u044f\u0432\u043a\u0443 \u0412 \u042d\u0422\u041e\u041c \u043f\u0440\u043e\u0433\u043e\u043d\u0435 \u2014 \u0442\u043e\u043b\u044c\u043a\u043e \u0438\u0445 \u0438 \u043e\u0442\u043c\u0435\u043d\u0438\u043c \u043f\u043e\u0442\u043e\u043c (no-trace)

    for (const entry of plan.selectedUserIds) {
      if (currentProgress >= goal) break;

      progressCb?.(`\u041e\u0442\u043f\u0440\u0430\u0432\u043b\u044f\u044e \u0437\u0430\u044f\u0432\u043a\u0443 \u0432 \u0434\u0440\u0443\u0437\u044c\u044f: ${entry.username}`);
      await submitFriendRequest(plan.currentUserId, entry.userId);
      sentUserIds.push(entry.userId);

      targetUser = entry;

      let progressed = false;
      for (let attempt = 0; attempt < 10; attempt += 1) {
        await smb.sleep(700);
        const refreshed = await loadState();
        finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
        if (Number(finalTask.progress || 0) > currentProgress) {
          currentProgress = Number(finalTask.progress || 0);
          progressed = true;
          await rememberFriendRequest(entry.userId);
          break;
        }
      }

      await rememberFriendRequest(entry.userId);
    }

    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`\u0417\u0430\u0431\u0438\u0440\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u0443: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    // No-trace: \u043d\u0430\u0433\u0440\u0430\u0434\u0430 \u0437\u0430\u0431\u0440\u0430\u043d\u0430 \u2192 \u043e\u0442\u043c\u0435\u043d\u044f\u0435\u043c \u0437\u0430\u044f\u0432\u043a\u0438, \u043e\u0442\u043f\u0440\u0430\u0432\u043b\u0435\u043d\u043d\u044b\u0435 \u0432 \u044d\u0442\u043e\u043c \u043f\u0440\u043e\u0433\u043e\u043d\u0435 (\u0441\u0442\u0430\u0440\u044b\u0435 \u043d\u0435 \u0442\u0440\u043e\u0433\u0430\u0435\u043c).
    if (claimed && sentUserIds.length) {
      await cancelFriendTaskRequests(plan.currentUserId, sentUserIds, progressCb).catch(() => {});
    }

    if (Number(finalTask.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0437\u0430\u0441\u0447\u0438\u0442\u0430\u043b \u0437\u0430\u044f\u0432\u043a\u0443 \u0432 \u0434\u0440\u0443\u0437\u044c\u044f.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      targetUser,
      claimed
    };
  }

  async function runGuildJoinTask(task, progressCb) {
    assertTaskAutomatable(task);

    if (!isGuildJoinTask(task)) {
      throw new Error('\u042d\u0442\u0430 \u0437\u0430\u0434\u0430\u0447\u0430 \u043d\u0435 \u043e\u0442\u043d\u043e\u0441\u0438\u0442\u0441\u044f \u043a \u0437\u0430\u044f\u0432\u043a\u0430\u043c \u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u0438.');
    }

    const before = await loadState();
    const beforeTask = before.tasks.find(item => item.id === task.id) || task;
    let currentProgress = Number(beforeTask.progress || 0);
    const goal = Number(beforeTask.goal || 0);

    if (currentProgress >= goal) {
      return {
        before: beforeTask,
        after: beforeTask,
        guilds: [],
        claimed: false
      };
    }

    progressCb?.('\u041f\u043e\u0434\u0431\u0438\u0440\u0430\u044e \u0433\u0438\u043b\u044c\u0434\u0438\u0438 \u0434\u043b\u044f \u0437\u0430\u044f\u0432\u043e\u043a...');
    const plan = await buildGuildJoinPlan(beforeTask);
    if (!plan.selectedGuilds.length) {
      throw new Error('\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u043d\u0430\u0439\u0442\u0438 \u0433\u0438\u043b\u044c\u0434\u0438\u0438 \u0434\u043b\u044f \u043d\u043e\u0432\u044b\u0445 \u0437\u0430\u044f\u0432\u043e\u043a.');
    }

    let finalTask = beforeTask;
    let claimed = false;
    const guilds = [];

    for (const entry of plan.selectedGuilds) {
      if (currentProgress >= goal) break;

      progressCb?.(`\u041f\u043e\u0434\u0430\u044e \u0437\u0430\u044f\u0432\u043a\u0443 \u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u044e: ${entry.dir}`);
      let result = null;
      try {
        result = await sendRuntimeMessage({
          type: 'smbp_run_guild_join_task',
          url: entry.url
        });
      } catch (error) {
        result = {
          status: 'error',
          applied: false,
          error: error?.message || String(error)
        };
        progressCb?.(`Гильдия ${entry.dir} не открылась: ${result.error}`);
      }

      guilds.push({
        ...entry,
        status: result?.status || 'unknown',
        applied: Boolean(result?.applied),
        error: result?.error || ''
      });

      let progressed = false;
      for (let attempt = 0; attempt < 5; attempt += 1) {
        await smb.sleep(700);
        const refreshed = await loadState();
        finalTask = refreshed.tasks.find(item => item.id === beforeTask.id) || finalTask;
        if (Number(finalTask.progress || 0) > currentProgress) {
          currentProgress = Number(finalTask.progress || 0);
          progressed = true;
          await rememberGuildRequest(entry.dir);
          progressCb?.(`\u041f\u0440\u043e\u0433\u0440\u0435\u0441\u0441 \u0432\u044b\u0440\u043e\u0441: ${currentProgress} / ${goal}`);
          break;
        }
      }

      if (!progressed && result?.applied) {
        progressCb?.(`Заявка в ${entry.dir} ушла, но battlepass пока не обновил прогресс.`);
      }

      if (result?.applied || result?.status === 'already_requested' || result?.status === 'error') {
        await rememberGuildRequest(entry.dir);
      }
    }

    if (smb.isTaskReady(finalTask)) {
      progressCb?.(`\u0417\u0430\u0431\u0438\u0440\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u0443: ${finalTask.name}`);
      await smb.claimTask(finalTask.id);
      claimed = true;
      const claimedState = await loadState();
      finalTask = claimedState.tasks.find(item => item.id === beforeTask.id) || finalTask;
    }

    if (Number(finalTask.progress || 0) <= Number(beforeTask.progress || 0)) {
      throw new Error('\u0421\u0430\u0439\u0442 \u043d\u0435 \u0437\u0430\u0441\u0447\u0438\u0442\u0430\u043b \u043d\u0438 \u043e\u0434\u043d\u0443 \u0437\u0430\u044f\u0432\u043a\u0443 \u0432 \u0433\u0438\u043b\u044c\u0434\u0438\u044e.');
    }

    return {
      before: beforeTask,
      after: finalTask,
      guilds,
      claimed
    };
  }

  window.SMBP.tasks = {
    loadState,
    getCurrentUserProfile,
    buildStateFromPayloads,
    loadRewardsState,
    buildRewardsStateFromPayload,
    joinBattlepass,
    claimReward,
    claimReadyRewards,
    claimReadyTasks,
    getTaskRoute,
    summarizeBySection,
    isAutoSearchTask,
    isIgnoredManualTask,
    getAutomationBlockReason,
    isChapterReadTask,
    isLikeTask,
    isExpertRatingTask,
    isAutonomousMemoryTask,
    isDirectGameTask,
    isCommentTask,
    isCommentReplyTask,
    isOpinionRatingTask,
    isSimilarTask,
    isPersonalProfileTask,
    isProfileTask,
    isFriendRequestTask,
    isGuildJoinTask,
    isExchangeTask,
    isInventoryTask,
    isShopPurchaseTask,
    isTicketSpendTask,
    isStoryCollectorTask,
    isDeckCardTask,
    isCardUpgradeTask,
    isWorldTravelTask,
    getTaskVisualKind,
    getManualTaskReason,
    extractTagNames,
    getFreeChapters,
    getLikableChapters,
    loadTitleBlacklist,
    getBlacklistedTitleDirs,
    rememberBlacklistedTitle,
    buildSearchTaskPlan,
    buildTaskDryRunPlan,
    buildWorldTravelPlan,
    buildReadingPlan,
    buildTicketSpendPlan,
    selectHighestRankTaskCard,
    buildLikePlan,
    buildExpertRatingPlan,
    buildCommentReplyPlan,
    buildOpinionRatingPlan,
    buildSimilarPlan,
    buildProfilePlan,
    buildFriendRequestPlan,
    buildGuildJoinPlan,
    runSearchTask,
    runWorldTravelTask,
    runChapterReadTask,
    runLikeTask,
    runExpertRatingTask,
    runAutonomousMemoryTask,
    runDirectGameTask,
    runCommentTask,
    runCommentReplyTask,
    runOpinionRatingTask,
    runSimilarTask,
    runPersonalProfileTask,
    runProfileTask,
    runFriendRequestTask,
    runGuildJoinTask,
    runExchangeTask,
    runInventoryTask,
    runShopPurchaseTask,
    runTicketSpendTask,
    runCardUpgradeTask,
    listAvailableDeckPacks,
    openConfiguredDeck,
    runNewCardsTask
  };
})();
