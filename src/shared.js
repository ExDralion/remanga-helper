(() => {
  if (window.SMBP) return;

  const STORE_KEY = 'smbp-settings';
  const DIAGNOSTICS_KEY = 'smbp-diagnostics';
  const EXECUTION_HISTORY_KEY = 'smbp-execution-history';
  const VERSION = '1.0.2';
  const MAX_DIAGNOSTIC_ENTRIES = 120;
  const MAX_EXECUTION_HISTORY_ENTRIES = 80;
  const REMANGA_PRIMARY_HOST = 'remanga.org';
  const REMANGA_MIRROR_HOST = 'xn--80aaig9ahr.xn--c1avg';
  const REMANGA_PRIMARY_ORIGIN = `https://${REMANGA_PRIMARY_HOST}`;
  const REMANGA_TAB_URL_PATTERNS = [
    `*://${REMANGA_PRIMARY_HOST}/*`,
    `*://*.${REMANGA_PRIMARY_HOST}/*`,
    `*://${REMANGA_MIRROR_HOST}/*`,
    `*://*.${REMANGA_MIRROR_HOST}/*`
  ];
  const ACCOUNT_SCOPED_SETTING_KEYS = new Set([
    'deckTaskPreferredDeckIds',
    'battlepassAutoBuyChapters',
    'battlepassAutoPickCard',
    'battlepassAutoStoryCollector',
    'searchHistory',
    'failedSearchHistory',
    'titleBlacklist',
    'chapterHistory',
    'similarHistory',
    'commentHistory',
    'commentVoteHistory',
    'commentReplyHistory',
    'profileHistory',
    'friendRequestHistory',
    'guildRequestHistory',
    'exchangeTargetHistory',
    'exchangeTargetHistoryOwnerUserId',
    'titleCandidateCache'
  ]);
  const DEFAULT_SETTINGS = {
    rewardsHidePaid: false,
    inlineTaskButtonsEnabled: true,
    inlineTaskButtonText: 'Выполнить',
    inlineTaskButtonRunningText: 'Выполняется...',
    inlineTaskButtonDoneText: 'Готово',
    inlineTaskButtonErrorText: 'Ошибка',
    inlineTaskButtonColor: '#166c46',
    deckTaskPreferredDeckIds: '10',
    battlepassAutoBuyChapters: false,
    battlepassAutoPickCard: false,
    battlepassAutoStoryCollector: false,
    commentTaskText: 'Спасибо за главу!',
    commentReplyTaskText: 'Спасибо за ответ!',
    searchHistory: {},
    failedSearchHistory: {},
    titleBlacklist: {},
    chapterHistory: {},
    similarHistory: {},
    commentHistory: [],
    commentVoteHistory: [],
    commentReplyHistory: [],
    profileHistory: [],
    friendRequestHistory: [],
    guildRequestHistory: [],
    exchangeTargetHistory: [],
    titleCandidateCache: {}
  };

  const GAME_IDS = {
    memory: 48,
    puzzle: 46,
    quiz: 49,
    difference: 63
  };

  const EVENT_TO_GAME = {
    46: 'puzzle',
    48: 'memory',
    49: 'quiz',
    63: 'difference'
  };

  const TASK_SECTIONS = [
    'daily',
    'dailyRefresh',
    'weekly',
    'weeklyRefresh',
    'monthly',
    'monthlyRefresh',
    'permanent',
    'special'
  ];

  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

  function normalizeText(value) {
    return String(value || '')
      .toLowerCase()
      .replace(/\u0451/g, '\u0435')
      .replace(/[«»"'`]/g, '')
      .replace(/[.,!?():;]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function getRemangaSiteContext(value = '') {
    const fallbackUrl = (() => {
      try {
        return location?.href || REMANGA_PRIMARY_ORIGIN;
      } catch (_error) {
        return REMANGA_PRIMARY_ORIGIN;
      }
    })();

    try {
      const url = new URL(String(value || fallbackUrl), REMANGA_PRIMARY_ORIGIN);
      const host = String(url.hostname || '').toLowerCase();
      const isPrimary = host === REMANGA_PRIMARY_HOST || host.endsWith(`.${REMANGA_PRIMARY_HOST}`);
      const isMirror = host === REMANGA_MIRROR_HOST || host.endsWith(`.${REMANGA_MIRROR_HOST}`);
      const isRemanga = isPrimary || isMirror;
      return {
        isRemanga,
        isPrimary,
        isMirror,
        mode: isMirror ? 'mirror' : 'primary',
        host,
        origin: isRemanga ? url.origin : REMANGA_PRIMARY_ORIGIN
      };
    } catch (_error) {
      return {
        isRemanga: false,
        isPrimary: true,
        isMirror: false,
        mode: 'primary',
        host: REMANGA_PRIMARY_HOST,
        origin: REMANGA_PRIMARY_ORIGIN
      };
    }
  }

  function isRemangaUrl(url) {
    return getRemangaSiteContext(url).isRemanga;
  }

  function getCurrentSiteContext() {
    return getRemangaSiteContext();
  }

  function getCurrentSiteOrigin() {
    return getCurrentSiteContext().origin;
  }

  function siteUrl(path = '/') {
    return new URL(String(path || '/'), getCurrentSiteOrigin()).toString();
  }

  function getRateLimitKey(path, method = 'GET') {
    try {
      const url = new URL(path, location.origin);
      return `${String(method || 'GET').toUpperCase()} ${url.pathname}`;
    } catch (_error) {
      return `${String(method || 'GET').toUpperCase()} ${String(path || '')}`;
    }
  }

  function extractApiErrorMessage(payload, fallback = '') {
    if (!payload) return String(fallback || '').trim();
    if (typeof payload === 'string') return payload.trim() || String(fallback || '').trim();
    if (typeof payload?.detail === 'string') return payload.detail.trim();
    if (Array.isArray(payload?.detail) && payload.detail.length) {
      const nested = extractApiErrorMessage(payload.detail[0], fallback);
      if (nested) return nested;
    }
    if (typeof payload?.message === 'string') return payload.message.trim();
    if (Array.isArray(payload?.message) && payload.message.length) {
      const nested = extractApiErrorMessage(payload.message[0], fallback);
      if (nested) return nested;
    }
    if (Array.isArray(payload?.non_field_errors) && payload.non_field_errors.length) {
      const nested = extractApiErrorMessage(payload.non_field_errors[0], fallback);
      if (nested) return nested;
    }
    if (Array.isArray(payload)) {
      for (const item of payload) {
        const nested = extractApiErrorMessage(item, fallback);
        if (nested) return nested;
      }
    }
    if (typeof payload === 'object') {
      for (const value of Object.values(payload)) {
        const nested = extractApiErrorMessage(value, fallback);
        if (nested) return nested;
      }
    }
    return String(fallback || '').trim();
  }

  function compactDetails(value, limit = 700) {
    if (value === undefined || value === null) return value;
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    return text.length > limit ? `${text.slice(0, limit)}...` : text;
  }

  async function recordApiDiagnostic(entry) {
    try {
      await recordDiagnostic({
        level: entry.level || 'error',
        scope: 'api',
        type: entry.type || 'request_failed',
        message: entry.message || 'API request failed',
        details: {
          method: entry.method,
          path: entry.path,
          status: entry.status || null,
          attempt: entry.attempt || null,
          requestBody: compactDetails(entry.requestBody),
          response: compactDetails(entry.response)
        }
      });
    } catch (_error) {
    }
  }

  async function api(path, { method = 'GET', body, maxRequestsPerMinute, retryUnsafe = false } = {}) {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    const normalizedMethod = String(method || 'GET').toUpperCase();
    const retryStatuses = new Set([429, 502, 503, 504]);
    // A challenge may be retried only for reads; mutations require an explicit
    // later action and must never be replayed on an assumed transport outcome.
    const isDdosGuard = (status, text) => Number(status) === 403 && /ddos-guard|js-challenge|Checking your browser/i.test(String(text || ''));

    const runRequest = async () => {
      const maxAttempts = normalizedMethod === 'GET' ? 2 : 1;
      const maxDdgAttempts = 3;
      let lastError = null;
      let attempt = 0, ddgAttempts = 0;

      while (attempt < maxAttempts) {
        attempt += 1;
        let response = null;
        try {
          response = await ReMangaApi.fetch(path, {
            method,
            headers,
            credentials: 'include',
            body: body !== undefined ? JSON.stringify(body) : undefined
          }, { siteOrigin: location.origin });
        } catch (error) {
          lastError = error;
          recordApiDiagnostic({
            level: attempt < maxAttempts ? 'warn' : 'error',
            type: 'network_failed',
            message: error?.message || String(error),
            method: normalizedMethod,
            path,
            attempt,
            requestBody: body
          });
          if (attempt < maxAttempts) {
            await sleep(450 * attempt);
            continue;
          }
          throw error;
        }

        if (!response.ok) {
          const text = await response.text().catch(() => '');
          // DDoS-Guard челлендж — пауза и повтор, не тратя обычную попытку (маловероятно, но бывает).
          if (normalizedMethod === 'GET' && isDdosGuard(response.status, text) && ddgAttempts < maxDdgAttempts) {
            ddgAttempts += 1; attempt -= 1;
            recordApiDiagnostic({ level: 'warn', type: 'ddos_guard', message: 'DDoS-Guard challenge, retry', method: normalizedMethod, path, status: 403, attempt: ddgAttempts });
            await sleep(1000 * ddgAttempts);
            continue;
          }
          let message = text || `HTTP ${response.status}`;
          if (isDdosGuard(response.status, text)) {
            message = 'DDoS-Guard: сайт просит пройти проверку. Обнови страницу remanga.org в этой вкладке и повтори.';
          } else {
            try {
              const payload = JSON.parse(text);
              message = extractApiErrorMessage(payload, message) || payload?.msg || message;
            } catch (_error) {
              message = /<!doctype|<html|<head|<body/i.test(text)
                ? `${response.status === 404 ? 'Адрес API недоступен' : 'Сайт вернул HTML вместо ответа API'}: ${String(path).split('?')[0]}`
                : text || message;
            }
          }
          lastError = new Error(`${message}${message.includes('HTTP ') ? '' : ` (HTTP ${response.status})`}`);
          recordApiDiagnostic({
            level: retryStatuses.has(Number(response.status)) && attempt < maxAttempts ? 'warn' : 'error',
            type: 'http_failed',
            message: lastError.message,
            method: normalizedMethod,
            path,
            status: Number(response.status),
            attempt,
            requestBody: body,
            response: String(text || '').slice(0, 500)
          });
          if (retryStatuses.has(Number(response.status)) && attempt < maxAttempts) {
            await sleep(450 * attempt);
            continue;
          }
          throw lastError;
        }

        const contentType = response.headers.get('content-type') || '';
        if (contentType.includes('application/json')) return response.json();
        return response.text();
      }

      throw lastError || new Error('API request failed');
    };

    if (!window.SMBP?.rateLimiter) return runRequest();

    return window.SMBP.rateLimiter.sendWithRateLimit(
      getRateLimitKey(path, method),
      runRequest,
      Number(maxRequestsPerMinute) || 180
    );
  }

  const apiGet = path => api(path);
  const apiPost = (path, body) => api(path, { method: 'POST', body });
  const apiPut = (path, body) => api(path, { method: 'PUT', body });
  const apiDelete = path => api(path, { method: 'DELETE' });

  function flattenTasks(content) {
    const items = [];
    for (const section of TASK_SECTIONS) {
      const list = Array.isArray(content?.[section]) ? content[section] : [];
      for (const task of list) items.push({ ...task, section });
    }
    return items;
  }

  function isTaskReady(task) {
    return Number(task?.progress || 0) >= Number(task?.goal || 0) && !task?.claimed;
  }

  function isTaskDone(task) {
    return Number(task?.progress || 0) >= Number(task?.goal || 0);
  }

  function gameFromTask(task) {
    return EVENT_TO_GAME[Number(task?.event)] || null;
  }

  function formatTaskProgress(task) {
    return `${Number(task?.progress || 0)} / ${Number(task?.goal || 0)}`;
  }

  async function claimTask(taskId) {
    return apiPost('/api/battlepass/tasks/', { task: taskId });
  }

  async function manageMinigame(gameId) {
    return apiPost('/api/battlepass/manage-minigames/', { game_id: gameId });
  }

  async function loadSettings() {
    if (!chrome?.storage?.local) return { ...DEFAULT_SETTINGS };
    return new Promise(resolve => {
      chrome.storage.local.get([STORE_KEY], data => {
        const raw = data?.[STORE_KEY] || {};
        const accountId = String(window.SMBP?.activeAccountId || '');
        const accountProfiles = raw?.accountProfiles && typeof raw.accountProfiles === 'object' ? raw.accountProfiles : {};
        const accountSettings = accountId && accountProfiles[accountId] && typeof accountProfiles[accountId] === 'object'
          ? accountProfiles[accountId]
          : {};
        resolve({ ...DEFAULT_SETTINGS, ...raw, ...accountSettings, accountProfiles,
          battlepassAutoBuyChapters:accountSettings.battlepassAutoBuyChapters === true,
          battlepassAutoPickCard:accountSettings.battlepassAutoPickCard === true,
          battlepassAutoStoryCollector:accountSettings.battlepassAutoStoryCollector === true });
      });
    });
  }

  async function saveSettings(patch) {
    if (!chrome?.storage?.local) return { ...(await loadSettings()), ...patch };
    const accountId = String(window.SMBP?.activeAccountId || '');
    if (!accountId && ['battlepassAutoBuyChapters','battlepassAutoPickCard','battlepassAutoStoryCollector'].some(key => key in (patch || {}))) {
      throw new Error('Аккаунт не подтверждён — настройки автоматизации не сохранены.');
    }
    const globalPatch = {};
    const scopedPatch = {};
    for (const [key, value] of Object.entries(patch || {})) {
      if (accountId && ACCOUNT_SCOPED_SETTING_KEYS.has(key)) scopedPatch[key] = value;
      else globalPatch[key] = value;
    }
    const response = await ReMangaRuntime.withDeadline(chrome.runtime.sendMessage({
      action: 'rh_bp_settings', accountId, globalPatch, scopedPatch
    }), 15000, 'Не удалось сохранить настройки: фон расширения не ответил');
    if (!response?.ok) throw new Error(response?.error || 'Настройки не сохранены');
    const raw = response.data;
    return { ...DEFAULT_SETTINGS, ...raw, ...(accountId ? raw.accountProfiles?.[accountId] : {}) };
  }

  async function loadDiagnostics() {
    if (!chrome?.storage?.local) return [];
    return new Promise(resolve => {
      chrome.storage.local.get([DIAGNOSTICS_KEY], data => {
        const entries = Array.isArray(data?.[DIAGNOSTICS_KEY]) ? data[DIAGNOSTICS_KEY] : [];
        resolve(entries);
      });
    });
  }

  async function saveDiagnostics(entries) {
    const normalizedEntries = Array.isArray(entries)
      ? entries.slice(0, MAX_DIAGNOSTIC_ENTRIES)
      : [];
    if (!chrome?.storage?.local) return normalizedEntries;
    return new Promise(resolve => {
      chrome.storage.local.set({ [DIAGNOSTICS_KEY]: normalizedEntries }, () => resolve(normalizedEntries));
    });
  }

  function normalizeDiagnosticEntry(entry = {}) {
    return {
      id: String(entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      at: entry.at || new Date().toISOString(),
      level: String(entry.level || 'info'),
      scope: String(entry.scope || 'general'),
      type: String(entry.type || 'event'),
      message: String(entry.message || '').trim(),
      details: entry?.details && typeof entry.details === 'object' ? entry.details : null
    };
  }

  async function recordDiagnostic(entry = {}) {
    const nextEntry = normalizeDiagnosticEntry(entry);
    const current = await loadDiagnostics();
    current.unshift(nextEntry);
    await saveDiagnostics(current);
    return nextEntry;
  }

  async function clearDiagnostics() {
    return saveDiagnostics([]);
  }

  async function loadExecutionHistory() {
    if (!chrome?.storage?.local) return [];
    return new Promise(resolve => {
      chrome.storage.local.get([EXECUTION_HISTORY_KEY], data => {
        const entries = Array.isArray(data?.[EXECUTION_HISTORY_KEY]) ? data[EXECUTION_HISTORY_KEY] : [];
        resolve(entries);
      });
    });
  }

  async function saveExecutionHistory(entries) {
    const normalizedEntries = Array.isArray(entries)
      ? entries.slice(0, MAX_EXECUTION_HISTORY_ENTRIES)
      : [];
    if (!chrome?.storage?.local) return normalizedEntries;
    return new Promise(resolve => {
      chrome.storage.local.set({ [EXECUTION_HISTORY_KEY]: normalizedEntries }, () => resolve(normalizedEntries));
    });
  }

  async function recordTaskExecution(entry = {}) {
    const nextEntry = {
      id: String(entry.id || `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`),
      at: entry.at || new Date().toISOString(),
      accountId: Number(entry.accountId || window.SMBP?.activeAccountId || 0) || null,
      taskId: Number(entry.taskId || 0) || null,
      taskName: String(entry.taskName || 'Задача'),
      status: String(entry.status || 'done'),
      exp: Number(entry.exp || 0) || 0,
      progress: String(entry.progress || ''),
      message: String(entry.message || '').trim()
    };
    const current = await loadExecutionHistory();
    current.unshift(nextEntry);
    await saveExecutionHistory(current);
    return nextEntry;
  }

  function createToastRoot() {
    let root = document.getElementById('smbp-toast-root');
    if (root) return root;
    root = document.createElement('div');
    root.id = 'smbp-toast-root';
    root.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483647;display:flex;pointer-events:none';
    document.documentElement.appendChild(root);
    return root;
  }

  let activeToast = null;
  let activeToastTimer = null;

  function toast(message) {
    const root = createToastRoot();
    let item = activeToast;

    if (!item || !item.isConnected) {
      item = document.createElement('div');
      item.style.cssText = [
        'max-width:220px',
        'padding:8px 10px',
        'border-radius:10px',
        'border:1px solid rgba(255,255,255,.07)',
        'background:rgba(12,12,14,.9)',
        'backdrop-filter:blur(12px)',
        'box-shadow:0 10px 26px rgba(0,0,0,.28)',
        'color:#f5f7fb',
        'font:11px/1.3 "Segoe UI",system-ui,sans-serif',
        'opacity:0',
        'transform:translateY(6px)',
        'transition:opacity .16s ease, transform .16s ease'
      ].join(';');
      root.appendChild(item);
      activeToast = item;
    }

    item.textContent = message;
    requestAnimationFrame(() => {
      if (!item.isConnected) return;
      item.style.opacity = '1';
      item.style.transform = 'translateY(0)';
    });

    if (activeToastTimer) clearTimeout(activeToastTimer);
    activeToastTimer = setTimeout(() => {
      if (!item.isConnected) return;
      item.style.opacity = '0';
      item.style.transform = 'translateY(6px)';
      setTimeout(() => {
        if (item.isConnected) item.remove();
        if (activeToast === item) activeToast = null;
      }, 180);
      activeToastTimer = null;
    }, 1800);
  }

  window.SMBP = {
    STORE_KEY,
    DIAGNOSTICS_KEY,
    EXECUTION_HISTORY_KEY,
    VERSION,
    REMANGA_PRIMARY_HOST,
    REMANGA_MIRROR_HOST,
    REMANGA_PRIMARY_ORIGIN,
    REMANGA_TAB_URL_PATTERNS,
    DEFAULT_SETTINGS,
    GAME_IDS,
    EVENT_TO_GAME,
    TASK_SECTIONS,
    sleep,
    normalizeText,
    getRemangaSiteContext,
    isRemangaUrl,
    getCurrentSiteContext,
    getCurrentSiteOrigin,
    siteUrl,
    extractApiErrorMessage,
    api,
    apiGet,
    apiPost,
    apiPut,
    apiDelete,
    flattenTasks,
    isTaskReady,
    isTaskDone,
    gameFromTask,
    formatTaskProgress,
    claimTask,
    manageMinigame,
    loadSettings,
    saveSettings,
    loadDiagnostics,
    saveDiagnostics,
    recordDiagnostic,
    clearDiagnostics,
    loadExecutionHistory,
    saveExecutionHistory,
    recordTaskExecution,
    toast
  };
})();
