/* SailorM ReManga Helper — bundled content script.
   Склейка (в порядке загрузки из manifest): content.js + shared.js + cache-manager.js + rate-limiter.js + batch-executor.js + tasks.js + ui.js.
   Каждый исходник — самостоятельный IIFE, общаются через window.SMBP. */

/* ==================== content.js ==================== */
(() => {
  const ROOT_ID = 'sailorm-remanga-helper-root';
  const CARD_DOM_RE = /(card|cards|drop|deck|inventory|карточ|карта|колода)/i;
  const CARD_DROP_TOAST_RE = /(?:вы получили карту за чтение|вам выпала карточка)/i;
  const CARD_DROP_PARSE_RE = /выпала карточка\s+(.+?)\s*\(([A-ZА-Я0-9+-]+)\)/i;

  let root;
  let shadow;
  let state = null;
  let localTab = 'chapters';
  let cardsSubTab = 'farm';
  let bpSubTab = 'tasks';
  let bpHostEl = null; // персистентный контейнер battlepass: переживает ре-рендеры/переключение вкладок, чтобы выполнение не прерывалось
  let panelPos = null; // {left, top} перетащенной панели; держим в памяти, т.к. панель пересобирается на каждом render()
  let mergingKey = '';
  let panelOpen = false;
  let renderTimer = null;
  let refreshInterval = null;
  let contextLost = false;
  let activePendingPackKey = '';
  let dismissedPackKey = '';
  let selectedPackCardId = 0;
  let dismissedDropTime = 0;
  let lightningStatus = null;
  let lastLightningFetch = 0;
  let likeStatus = null;
  let subscriptionStatus = null;
  let lastLikeFetch = 0;
  let shopItems = [];
  let premiumCategory = 'theme';
  let premiumUserAvatar = null;
  let premiumUserName = null;
  let premiumObserver = null;
  let dropModalInitialized = false;
  let shopDecks = [];
  let deckPool = null;
  let viewDeckId = '';
  let promoBusy = false;
  let promoResult = null; // { ok, msg, info, status }
  let promoHistory = [];
  let promoInput = '';
  const PROMO_STORE_KEY = 'rh-promo-history';
  const TELEGRAM_CHANNEL = 'Remanga'; // их канал: https://t.me/Remanga
  const PROMO_BLACKLIST = new Set(['REMANGA', 'TELEGRAM', 'MANGA', 'HTTPS', 'CHANNEL', 'YOUTUBE', 'DISCORD']);
  const scrollMemory = {};

  loadPromoHistory();
  async function loadPromoHistory() {
    try {
      const data = await chrome.storage.local.get(PROMO_STORE_KEY);
      promoHistory = Array.isArray(data[PROMO_STORE_KEY]) ? data[PROMO_STORE_KEY] : [];
    } catch (_error) { promoHistory = []; }
  }
  function savePromoHistory() {
    promoHistory = promoHistory.slice(0, 60);
    try { chrome.storage.local.set({ [PROMO_STORE_KEY]: promoHistory }); } catch (_error) {}
  }

  injectPageHook();
  setupSignalBridge();
  setupDomSignals();
  initPanel();

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (message?.action === 'rh_collect_titles_from_page') {
      try {
        sendResponse({ ok: true, dirs: collectTitleDirsFromPage() });
      } catch (error) {
        sendResponse({ ok: false, error: error?.message || String(error) });
      }
      return true;
    }
    if (message?.action === 'rh_finish_reader_chapter') {
      finishReaderChapter(message?.options || {})
        .then(result => sendResponse({ ok: true, result }))
        .catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
      return true;
    }
    // Фоновый прогон «Мурим» по будильнику из SW (работает, когда браузер свёрнут/в фоне).
    if (message?.action === 'rh_murim_run') {
      (async () => {
        for (let i = 0; i < 25 && !state; i += 1) await new Promise(r => setTimeout(r, 300)); // ждём загрузку state (нужен для настроек)
        if (murimAnyAuto()) await runMurim(murimAutoCycle);
      })().then(() => sendResponse({ ok: true })).catch(error => sendResponse({ ok: false, error: error?.message || String(error) }));
      return true;
    }
    return false;
  });

  function injectPageHook() {
    const script = document.createElement('script');
    script.src = chrome.runtime.getURL('page-hook.js');
    script.onload = () => script.remove();
    (document.documentElement || document.head || document.body).appendChild(script);
  }

  function setupSignalBridge() {
    window.addEventListener('message', event => {
      if (event.source !== window) return;
      if (event.data?.source !== 'sailorm-remanga-helper') return;
      send('rh_record_signal', { signal: event.data.signal }).catch(() => {});
      scheduleRefresh();
    });
  }

  function setupDomSignals() {
    const observer = new MutationObserver(records => {
      for (const record of records) {
        for (const node of record.addedNodes || []) {
          if (!(node instanceof Element)) continue;
          if (node.id === ROOT_ID || node.closest?.(`#${ROOT_ID}`) || root?.contains(node)) continue;
          const text = `${node.className || ''} ${node.id || ''} ${node.textContent || ''}`.slice(0, 1200);
          const image = node.matches?.('img') ? node.getAttribute('src') : node.querySelector?.('img')?.getAttribute('src');
          const cardDrop = parseCardDropToast(text);
          const structuralCardSignal = !/cs-comment-item/i.test(text) && /\b(card|cards|deck|drop|inventory)\b/i.test(`${text} ${image || ''}`);
          if (cardDrop || structuralCardSignal || CARD_DOM_RE.test(`${image || ''}`)) {
            send('rh_record_signal', {
              signal: {
                kind: cardDrop ? 'reader-card-drop' : 'dom',
                title: cardDrop ? 'Reader card drop' : 'DOM card/drop',
                url: location.href,
                text,
                important: Boolean(cardDrop),
                meta: {
                  image: image || '',
                  cardName: cardDrop?.name || '',
                  rank: cardDrop?.rank || '',
                  node: node.tagName || '',
                  className: String(node.className || '').slice(0, 160)
                }
              }
            }).catch(() => {});
            scheduleRefresh();
            return;
          }
        }
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  async function initPanel() {
    if (document.getElementById(ROOT_ID)) return;
    root = document.createElement('div');
    root.id = ROOT_ID;
    shadow = root.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(root);
    await send('rh_save_settings', { settings: { siteOrigin: location.origin } }).catch(() => {});
    await refreshState(false).catch(() => {});
    refreshSubscription().catch(() => {});
    refreshInterval = setInterval(() => { refreshState(true).catch(() => {}); }, 3500);
  }

  async function refreshSubscription() {
    try { subscriptionStatus = await send('rh_subscription_status'); if (panelOpen) render(true); } catch (_error) {}
  }

  function isInteracting() {
    // a native <select> dropdown stays open only while the element is focused;
    // an auto re-render recreates it and closes it (the "висит 3 секунды и закрывается").
    // Skip render while the user interacts with any panel control (also protects typing).
    const ae = shadow && shadow.activeElement;
    return !!ae && /^(SELECT|INPUT|TEXTAREA|OPTION)$/.test(ae.tagName);
  }

  async function refreshState(preserveScroll = true) {
    const response = await send('rh_get_state');
    state = response;
    localTab = state.activeTab || localTab;
    murimReconcileAuto();
    syncModalState();
    if (isInteracting()) { applyPremiumCustomization(); return; }
    // На вкладке «Батлпасс» встроенный контент рисуется императивно — не затираем его периодическим рефрешем.
    if (panelOpen && localTab === 'battlepass' && shadow.querySelector('.bp-host')?.childElementCount) { applyPremiumCustomization(); return; }
    render(preserveScroll);
    applyPremiumCustomization();
    if (localTab === 'chapters' && (state.running?.type === 'lightning' || Date.now() - lastLightningFetch > 15000)) {
      lastLightningFetch = Date.now();
      refreshLightningStatus();
    }
    if (localTab === 'likes' && (state.running?.type === 'likes' || Date.now() - lastLikeFetch > 15000)) {
      lastLikeFetch = Date.now();
      refreshLikeStatus();
    }
  }

  function syncModalState() {
    const pending = state?.pendingPack;
    const key = getPendingPackKey(pending);
    if (key && key !== activePendingPackKey) {
      activePendingPackKey = key;
      dismissedPackKey = '';
      selectedPackCardId = Number((pending.cards || []).find(card => Number(card?.id || 0) > 0)?.id || 0);
    }
    if (!key) {
      activePendingPackKey = '';
      dismissedPackKey = '';
      selectedPackCardId = 0;
    }
    if (key && !pending.cards?.some(card => Number(card?.id || 0) === selectedPackCardId)) {
      selectedPackCardId = Number((pending.cards || []).find(card => Number(card?.id || 0) > 0)?.id || 0);
    }
    if (!dropModalInitialized) {
      const log = state?.stats?.cardDropLog || [];
      dismissedDropTime = log.length ? Math.max(...log.map(card => Number(card.time || 0))) : 0;
      dropModalInitialized = true;
    }
  }

  function getPendingPackKey(pending) {
    if (!pending?.deckInstanceId) return '';
    return `${pending.deckInstanceId}:${pending.openedAt || 0}`;
  }

  function scheduleRefresh() {
    if (contextLost) return;
    clearTimeout(renderTimer);
    renderTimer = setTimeout(() => { refreshState(true).catch(() => {}); }, 350);
  }

  // True only while this content script is still attached to a live extension. After the
  // extension is reloaded/updated/disabled, the orphaned content script loses chrome.runtime
  // (chrome.runtime.id becomes undefined) — any sendMessage then throws.
  function extensionAlive() {
    try { return Boolean(chrome?.runtime?.id); } catch (_error) { return false; }
  }

  // Stop everything once the extension context is gone, so the orphaned script goes quiet
  // instead of spamming "Cannot read properties of undefined (reading 'sendMessage')".
  function handleContextLost() {
    if (contextLost) return;
    contextLost = true;
    if (refreshInterval) { clearInterval(refreshInterval); refreshInterval = null; }
    if (renderTimer) { clearTimeout(renderTimer); renderTimer = null; }
  }

  async function send(action, payload = {}) {
    if (!extensionAlive()) { handleContextLost(); throw new Error('Расширение обновилось — обнови страницу.'); }
    let response;
    try {
      response = await chrome.runtime.sendMessage({ action, ...payload });
    } catch (error) {
      if (/context invalidated|message port closed|receiving end does not exist/i.test(String(error?.message || error))) {
        handleContextLost();
        throw new Error('Расширение обновилось — обнови страницу.');
      }
      throw error;
    }
    if (!response?.ok) throw new Error(response?.error || 'Команда не выполнена.');
    return response.data;
  }

  function collectTitleDirsFromPage() {
    const dirs = new Set();
    for (const link of document.querySelectorAll('a[href*="/manga/"]')) {
      try {
        const url = new URL(link.href, location.origin);
        const match = url.pathname.match(/^\/manga\/([^/?#]+)/i);
        if (match?.[1]) dirs.add(match[1]);
      } catch (_error) {}
    }
    return [...dirs];
  }

  function parseCardDropToast(text) {
    const value = String(text || '').replace(/\s+/g, ' ').trim();
    if (!CARD_DROP_TOAST_RE.test(value)) return null;
    const match = value.match(CARD_DROP_PARSE_RE);
    return {
      name: (match?.[1] || 'Новая карта').trim(),
      rank: (match?.[2] || '').trim()
    };
  }

  async function finishReaderChapter(options = {}) {
    const startedAt = Date.now();
    const initialChapterKey = getChapterKey(location.href);
    const profile = getReaderProfile(options.mode);
    const viewport = Math.max(window.innerHeight || 0, 640);
    let maxScroll = 0;
    let steps = 0;
    let chapterChanged = false;

    await waitForReaderReady(profile);

    if ((window.scrollY || 0) > viewport * 0.55) {
      window.scrollTo({ top: 0, behavior: 'instant' });
      emitScrollEvents();
      await sleep(randomInt(350, 700));
    }

    let position = Math.max(window.scrollY || 0, 0);
    while (Date.now() - startedAt < profile.maxMs) {
      if (initialChapterKey && getChapterKey(location.href) !== initialChapterKey) {
        chapterChanged = true;
        break;
      }
      const height = getPageHeight();
      maxScroll = Math.max(maxScroll, height);
      const maxTop = Math.max(0, height - viewport);
      if (position >= maxTop - 24) break;

      const viewportStep = viewport * randomBetween(profile.minStep, profile.maxStep);
      const documentStep = profile.maxDocStep
        ? height * randomBetween(profile.minDocStep, profile.maxDocStep)
        : 0;
      const step = Math.max(viewportStep, documentStep) + randomBetween(-44, 92);
      position = Math.min(maxTop, Math.max(0, position + step));
      window.scrollTo({ top: position, behavior: profile.behavior });
      emitScrollEvents();
      steps += 1;

      await sleep(randomInt(profile.minDelay, profile.maxDelay));
      if (initialChapterKey && getChapterKey(location.href) !== initialChapterKey) {
        chapterChanged = true;
        break;
      }

      if (profile.backtrack && steps > 2 && steps % profile.backtrackEvery === 0 && Math.random() < profile.backtrackChance) {
        const back = Math.max(0, position - viewport * randomBetween(0.12, 0.26));
        window.scrollTo({ top: back, behavior: profile.behavior });
        emitScrollEvents();
        await sleep(randomInt(240, 620));
        window.scrollTo({ top: position, behavior: profile.behavior });
        emitScrollEvents();
        await sleep(randomInt(220, 580));
      }

      if (steps % profile.pauseEvery === 0) {
        await sleep(randomInt(profile.pauseMin, profile.pauseMax));
      }
    }

    let finalHeight = getPageHeight();
    let finalTop = Math.max(0, finalHeight - viewport);
    if (!chapterChanged) {
      window.scrollTo({ top: finalTop, behavior: profile.behavior });
      emitScrollEvents();
      await sleep(profile.finalWait);

      finalHeight = getPageHeight();
      finalTop = Math.max(0, finalHeight - viewport);
      if ((window.scrollY || 0) < finalTop - 80) {
        window.scrollTo({ top: finalTop, behavior: 'instant' });
        emitScrollEvents();
        await sleep(profile.mode === 'fast' ? 500 : 850);
      }
    }

    maxScroll = Math.max(maxScroll, finalHeight);
    return {
      url: location.href,
      mode: profile.mode,
      steps,
      elapsedMs: Date.now() - startedAt,
      maxScroll,
      reachedBottom: chapterChanged || (window.scrollY || 0) >= finalTop - 80,
      chapterChanged
    };
  }

  function getReaderProfile(mode) {
    const profiles = {
      turbo: {
        mode: 'turbo',
        behavior: 'instant',
        readyMaxMs: 2200,
        minDelay: 45,
        maxDelay: 110,
        minStep: 1.35,
        maxStep: 1.95,
        minDocStep: 0.12,
        maxDocStep: 0.20,
        pauseEvery: 8,
        pauseMin: 120,
        pauseMax: 260,
        finalWait: 700,
        maxMs: 6500,
        backtrack: false,
        backtrackEvery: 9,
        backtrackChance: 0
      },
      fast: {
        mode: 'fast',
        behavior: 'smooth',
        readyMaxMs: 5000,
        minDelay: 160,
        maxDelay: 360,
        minStep: 0.95,
        maxStep: 1.30,
        minDocStep: 0.035,
        maxDocStep: 0.065,
        pauseEvery: 7,
        pauseMin: 450,
        pauseMax: 850,
        finalWait: 1400,
        maxMs: 18000,
        backtrack: false,
        backtrackEvery: 8,
        backtrackChance: 0
      },
      balanced: {
        mode: 'balanced',
        behavior: 'smooth',
        readyMaxMs: 10000,
        minDelay: 480,
        maxDelay: 1080,
        minStep: 0.52,
        maxStep: 0.86,
        minDocStep: 0.018,
        maxDocStep: 0.032,
        pauseEvery: 5,
        pauseMin: 1100,
        pauseMax: 2100,
        finalWait: 2400,
        maxMs: 50000,
        backtrack: true,
        backtrackEvery: 6,
        backtrackChance: 0.22
      },
      natural: {
        mode: 'natural',
        behavior: 'smooth',
        readyMaxMs: 10000,
        minDelay: 850,
        maxDelay: 1900,
        minStep: 0.36,
        maxStep: 0.68,
        pauseEvery: 4,
        pauseMin: 1800,
        pauseMax: 3600,
        finalWait: 3600,
        maxMs: 95000,
        backtrack: true,
        backtrackEvery: 5,
        backtrackChance: 0.35
      }
    };
    return profiles[String(mode || 'turbo')] || profiles.turbo;
  }

  async function waitForReaderReady(profile) {
    let stableTicks = 0;
    let lastHeight = 0;
    const startedAt = Date.now();
    while (Date.now() - startedAt < profile.readyMaxMs && stableTicks < 4) {
      const height = getPageHeight();
      const enoughContent = height > Math.max(window.innerHeight || 0, 640) * 1.35;
      if (enoughContent && Math.abs(height - lastHeight) < 16) stableTicks += 1;
      else stableTicks = 0;
      lastHeight = height;
      await sleep(profile.mode === 'turbo' ? 120 : profile.mode === 'fast' ? 220 : 320);
    }
  }

  function getPageHeight() {
    return Math.max(
      document.documentElement?.scrollHeight || 0,
      document.body?.scrollHeight || 0,
      document.documentElement?.offsetHeight || 0,
      document.body?.offsetHeight || 0
    );
  }

  function getChapterKey(url) {
    try {
      const parsed = new URL(String(url || ''), location.origin);
      const match = parsed.pathname.match(/^\/manga\/([^/]+)\/(\d+)/i);
      return match ? `${decodeURIComponent(match[1])}/${match[2]}` : '';
    } catch (_error) {
      return '';
    }
  }

  function emitScrollEvents() {
    window.dispatchEvent(new Event('scroll'));
    document.dispatchEvent(new Event('scroll', { bubbles: true }));
  }

  function randomBetween(min, max) {
    return min + Math.random() * (max - min);
  }

  function randomInt(min, max) {
    return Math.round(randomBetween(min, max));
  }

  function render(preserveScroll = true) {
    if (!shadow || !state) return;
    const previousScroll = preserveScroll
      ? shadow.querySelector('.main-scroll')?.scrollTop ?? scrollMemory[localTab] ?? 0
      : 0;
    // Сохраняем позиции вложенных скролл-контейнеров (любой элемент с data-scroll-key:
    // история лайков и любые будущие списки со своим скроллом).
    const nestedScroll = {};
    if (preserveScroll) {
      for (const el of shadow.querySelectorAll('[data-scroll-key]')) {
        nestedScroll[el.getAttribute('data-scroll-key')] = el.scrollTop;
      }
    }

    shadow.innerHTML = `
      <style>${styles()}</style>
      ${panelOpen ? `${appShell()}${cardResultModal()}` : launcher()}
    `;
    bindEvents();

    const scroll = shadow.querySelector('.main-scroll');
    if (scroll) {
      scroll.scrollTop = previousScroll;
      requestAnimationFrame(() => {
        scroll.scrollTop = previousScroll;
      });
    }
    const restoreNestedScroll = () => {
      for (const key in nestedScroll) {
        const el = shadow.querySelector(`[data-scroll-key="${key}"]`);
        if (el) el.scrollTop = nestedScroll[key];
      }
    };
    restoreNestedScroll();
    requestAnimationFrame(restoreNestedScroll);

    // Battlepass: персистентный хост. Создаём и монтируем ОДИН раз; при переключении вкладок
    // просто переносим сохранённый элемент обратно в слот — DOM и замыкание (а значит и идущее
    // выполнение задач) не пересоздаются и не прерываются.
    if (panelOpen && localTab === 'battlepass') {
      // render() затирает shadow.innerHTML вместе с инъектированным #smbp-style (базовый CSS
      // battlepass), поэтому переинъектируем его СИНХРОННО на каждом рендере вкладки — иначе
      // при переносе сохранённого хоста контент остаётся без базовых стилей (плоский/сломанный).
      try { window.SMBP && window.SMBP.injectStyles(shadow); } catch (_e) {}
      const slot = shadow.querySelector('.bp-host-slot');
      if (slot) {
        if (!bpHostEl) {
          bpHostEl = document.createElement('div');
          bpHostEl.className = 'bp-host smbp-body';
          slot.appendChild(bpHostEl);
          mountBattlepass().catch(() => {});
        } else {
          slot.appendChild(bpHostEl);
        }
      }
    }

    // Восстанавливаем позицию перетащенной панели (render пересобрал DOM и сбросил инлайн-стили).
    if (panelOpen && panelPos) applyPanelPos(panelPos.left, panelPos.top);
  }

  function helperLogoSvg(size, sfx) {
    const s = sfx || 'a';
    return `<svg class="sm-logo" width="${size}" height="${size}" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <defs>
        <linearGradient id="bg${s}" x1="6" y1="3" x2="42" y2="45" gradientUnits="userSpaceOnUse">
          <stop stop-color="#5b9dff"/>
          <stop offset="1" stop-color="#2563eb"/>
        </linearGradient>
        <mask id="moon${s}">
          <rect width="48" height="48" fill="#000"/>
          <circle cx="21.5" cy="25" r="12.5" fill="#fff"/>
          <circle cx="28.5" cy="20.5" r="10.5" fill="#000"/>
        </mask>
      </defs>
      <rect width="48" height="48" rx="13" fill="url(#bg${s})"/>
      <rect width="48" height="48" rx="13" fill="#fff" mask="url(#moon${s})"/>
      <path d="M33 12.5l1.05 2.45L36.5 16l-2.45 1.05L33 19.5l-1.05-2.45L29.5 16l2.45-1.05z" fill="#fff"/>
      <circle cx="37.6" cy="22.6" r="1.5" fill="#fff" opacity=".85"/>
    </svg>`;
  }

  function launcher() {
    return `
      <button class="launcher" data-action="toggle" aria-label="SailorM Helper">
        ${helperLogoSvg(30, 'fab')}
        <span>Helper</span>
      </button>
    `;
  }

  function appShell() {
    return `
      <section class="shell">
        <aside class="sidebar" data-scroll-key="sidebar">
          <div class="brand">
            <div class="brand-mark">${helperLogoSvg(42, 'brand')}</div>
            <div>
              <b>SailorM Helper</b>
              <span>${escapeHtml(getHostLabel())}</span>
            </div>
            <button class="close" data-action="toggle">×</button>
          </div>
          <div class="side-group">
            <span class="side-label">ReManga</span>
            ${subscriptionBadge()}
            ${sideTab('chapters', 'DL', 'Норма', 'Дневные молнии')}
            ${sideTab('likes', 'LK', 'Лайки', 'Фарм лайков')}
            ${sideTab('cards', 'CD', 'Карты', 'Фоновый фарм')}
            ${sideTab('battlepass', 'BP', 'Батлпасс', 'Задачи и мини-игры')}
            ${sideTab('packs', 'PK', 'Паки', 'Открытие колод')}
            ${sideTab('premium', 'P+', 'Premium+', 'Темы и фоны')}
            ${sideTab('murim', 'MU', 'Мурим', 'Карточные бои')}
            ${sideTab('code', 'PR', 'Код', 'Промокоды из ТГ')}
            ${sideTab('settings', 'ST', 'Settings', 'Фильтры и источники')}
          </div>
        </aside>
        <section class="workspace">
          <header class="workspace-head">
            <div>
              <h2>${escapeHtml(tabTitle())}</h2>
              <p>${escapeHtml(tabSubtitle())}</p>
            </div>
          </header>
          <main class="main-scroll" data-scroll-lock>
            ${localTab === 'chapters' ? statusOverview() : ''}
            ${runningPanel()}
            ${localTab === 'chapters' ? chaptersTab() : ''}
            ${localTab === 'likes' ? likesTab() : ''}
            ${localTab === 'cards' ? cardsTab() : ''}
            ${localTab === 'battlepass' ? battlepassTab() : ''}
            ${localTab === 'packs' ? packsTab() : ''}
            ${localTab === 'premium' ? premiumTab() : ''}
            ${localTab === 'murim' ? murimTab() : ''}
            ${localTab === 'code' ? codeTab() : ''}
            ${localTab === 'settings' ? settingsTab() : ''}
          </main>
        </section>
      </section>
    `;
  }

  function subscriptionBadge() {
    const s = subscriptionStatus;
    const unknown = !s || s.isPremium == null;
    const active = s && s.isPremium === true;
    const cls = unknown ? 'unknown' : (active ? 'on' : 'off');
    const text = unknown ? 'Подписка: проверка…' : (active ? 'Подписка: активна' : 'Подписка: неактивна');
    return `<div class="sub-status ${cls}"><span class="dot"></span>${escapeHtml(text)}</div>`;
  }

  function sideTab(id, icon, title, subtitle) {
    return `
      <button class="side-tab ${localTab === id ? 'active' : ''}" data-tab="${id}">
        <span>${icon}</span>
        <div><b>${escapeHtml(title)}</b><small>${escapeHtml(subtitle)}</small></div>
      </button>
    `;
  }

  function tabTitle() {
    return {
      chapters: 'Ежедневная норма',
      likes: 'Фарм лайков',
      cards: 'Фарм карточек',
      battlepass: 'Battlepass',
      packs: 'Паки',
      premium: 'Premium+',
      murim: 'Карточные бои (Мурим)',
      code: 'Промокоды',
      settings: 'Settings'
    }[localTab] || 'Helper';
  }

  function tabSubtitle() {
    return {
      chapters: 'Дневная норма молний: чтение глав и комментарии за день.',
      likes: 'Ставит лайки открытым главам (закрытые/платные пропускаются).',
      cards: 'Чтение глав с проверкой инвентаря на появление новых карт.',
      battlepass: 'Автоматизация задач и мини-игр battlepass.',
      packs: 'Открытие доступных паков и выбор получаемой карты.',
      premium: 'Надевай любую тему/фон из магазина — визуально, только для себя.',
      murim: 'Авто-рейды локаций, задания дня, PvP-лига и сборка отряда эвента «Карточные бои».',
      code: 'Активация промокодов ReManga и проверка кодов из их Telegram.',
      settings: 'Настройки сохраняются сразу после изменения.'
    }[localTab] || '';
  }

  function runLabel() {
    const running = state.running;
    if (!running) return 'Готово';
    const name = running.type === 'cards' ? 'Фарм' : running.type === 'lightning' ? 'Норма' : running.type === 'likes' ? 'Лайки' : 'Чтение';
    if (running.untilCard) return `${name} ${running.done || 0}/${running.total || '?'} до карты`;
    return `${name} ${running.done || 0}/${running.total || 0}`;
  }

  function statusOverview() {
    const stats = state.stats || {};
    return `
      <section class="overview">
        ${statBox('Глав прочитано', stats.chaptersRead || 0, 'за сессию helper')}
        ${statBox('Карт в инвентаре', stats.inventoryCards || 0, `${stats.inventoryUniqueCards || 0} уникальных`)}
        ${statBox('Новых карт', stats.newCardsFound || 0, 'по мониторингу')}
      </section>
    `;
  }

  function runningPanel() {
    if (!state.running) return '';
    return `
      <section class="now">
        <b>${escapeHtml(runLabel())}</b>
        <span>${escapeHtml(state.running.current || 'Выполняется фоновая операция')}</span>
      </section>
    `;
  }

  function statBox(title, value, subtitle) {
    return `
      <div class="stat-box">
        <span>${escapeHtml(title)}</span>
        <b>${escapeHtml(value)}</b>
        <small>${escapeHtml(subtitle || '')}</small>
      </div>
    `;
  }

  function chaptersTab() {
    const settings = state.settings;
    const ls = lightningStatus || {};
    const commentsDone = Number(ls.commentsDone ?? state.lightning?.commentsDone ?? 0);
    const commentsTarget = Number(settings.commentsCount ?? 0);
    const chaptersToday = Number(ls.chaptersToday ?? 0);
    const chaptersTarget = Number(settings.dailyChaptersTarget ?? 200);
    const estimate = Number(ls.estimate ?? (Math.min(60, commentsDone * 6) + Math.min(60, Math.floor(chaptersToday / 10) * 3)));
    // real lightning earned today (from balance gains — учитывает баффы гильдии/подписки)
    const earned = ls.earnedToday;
    const sub = earned != null
      ? `сегодня +${earned} ⚡ заработано (реально)`
      : `сегодня ~${estimate} ⚡ по формуле`;
    const chaptersOk = chaptersTarget > 0 ? chaptersToday >= chaptersTarget : true;
    const commentsOk = commentsTarget > 0 ? commentsDone >= commentsTarget : true;
    const lockedManual = Boolean(state.lightning?.lockedManual);
    const normaLocked = lockedManual || (chaptersOk && commentsOk);
    return `
      <section class="overview">
        ${statBox('Баланс молний', ls.balance != null ? `${ls.balance} ⚡` : `~${estimate} ⚡`, sub)}
        ${statBox('Главы сегодня', `${chaptersToday} / ${chaptersTarget}`, 'дневная норма')}
        ${statBox('Комментарии', `${commentsDone} / ${commentsTarget}`, 'за день')}
      </section>
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Запуск дневной нормы</h3><p>${normaLocked ? 'Норма на сегодня выполнена — запуск заблокирован.' : 'Постит комментарии и читает главы до дневной цели.'}</p></div>
        </div>
        ${normaLocked ? `<div class="norma-lock">🔒 Дневная норма выполнена${lockedManual ? ' (отмечено вручную)' : ''} — запуск заблокирован до завтра.${lockedManual ? ' <button class="link" data-action="norma-unlock">Разблокировать</button>' : ''}</div>` : ''}
        <div class="action-row">
          <button class="primary" data-action="run-lightning" ${normaLocked ? 'disabled' : ''}>Запустить норму</button>
          <button data-action="run-comments" ${commentsOk || lockedManual ? 'disabled' : ''}>Только комментарии</button>
          <button data-action="run-chapters" ${chaptersOk || lockedManual ? 'disabled' : ''}>Только чтение</button>
          <button class="danger" data-action="stop">Стоп</button>
        </div>
        ${normaLocked ? '' : '<button class="ghost" data-action="norma-lock-set">Отметить норму выполненной</button>'}
      </section>
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Настройки нормы</h3><p>Сохраняются сразу. Комментарии идут с паузой, чтение использует ускоренный подбор.</p></div>
        </div>
        <label class="field">
          <span>Текст комментария (один на строку — выбирается случайно; мин. 4 символа без пробелов)</span>
          <textarea data-setting="commentText" rows="3" placeholder="норм&#10;неплохо&#10;топчик">${escapeHtml(settings.commentText || '')}</textarea>
        </label>
        ${numberInput('commentCooldownMin', 'Пауза между комм. (мин)', settings.commentCooldownMin ?? 3, 1)}
        <label class="check"><input type="checkbox" data-setting="deleteComments" ${settings.deleteComments !== false ? 'checked' : ''}> Удалять комментарии после отправки</label>
      </section>
    `;
  }

  function likesTab() {
    const settings = state.settings;
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Фарм лайков</h3><p>Ставит лайки <b>открытым</b> главам, закрытые/платные пропускает. Уже лайкнутые не трогает.</p></div>
        </div>
        ${numberInput('dailyLikesTarget', 'Сколько лайков нафармить', settings.dailyLikesTarget ?? 120, 0)}
        <div class="action-row">
          <button class="primary" data-action="run-likes">Поставить лайки</button>
          <button class="danger" data-action="stop">Стоп</button>
        </div>
      </section>
      ${likesHistoryCard()}
    `;
  }

  function likesHistoryCard() {
    const history = (likeStatus && Array.isArray(likeStatus.history)) ? likeStatus.history : [];
    if (!history.length) {
      return `
        <section class="panel-card">
          <div class="section-head"><div><h3>История лайков</h3><p>Здесь появятся тайтлы и главы, которым поставили лайк.</p></div></div>
        </section>`;
    }
    const rows = history.map(h => {
      const ch = Number(h.index) > 0 ? `Глава ${escapeHtml(String(h.index))}` : `Глава #${escapeHtml(String(h.chapterId))}`;
      const url = `/manga/${encodeURIComponent(String(h.dir || ''))}/${encodeURIComponent(String(h.chapterId || ''))}`;
      return `
        <a class="like-hist-row" href="${escapeHtml(url)}" target="_blank" rel="noopener" title="${escapeHtml(h.title || h.dir || '')}">
          <span class="like-hist-main">
            <span class="like-hist-title">${escapeHtml(h.title || h.dir || '')}</span>
            <span class="like-hist-ch">${ch}</span>
          </span>
          <span class="like-hist-time">${escapeHtml(formatLikeTime(h.at))}</span>
        </a>`;
    }).join('');
    return `
      <section class="panel-card">
        <div class="section-head">
          <div><h3>История лайков</h3><p>Последние ${history.length} — новые сверху.</p></div>
          <button class="ghost" data-action="clear-like-history" style="margin:0">Очистить</button>
        </div>
        <div class="like-hist-list" data-scroll-key="like-hist">${rows}</div>
      </section>`;
  }

  function formatLikeTime(at) {
    const ts = Number(at || 0);
    if (!ts) return '';
    const d = new Date(ts);
    const now = new Date();
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const sameDay = d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
    if (sameDay) return `сегодня ${hhmm}`;
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${hhmm}`;
  }

  // ===== Промокоды (вкладка «Код») =====
  function codeTab() {
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Активация промокода</h3><p>Промокоды ReManga постят в их Telegram. Введи код вручную или проверь канал автоматически.</p></div>
        </div>
        <div class="promo-input-row">
          <input type="text" class="promo-input" data-promo-input placeholder="Введите промокод" value="${escapeHtml(promoInput)}" ${promoBusy ? 'disabled' : ''} autocomplete="off" spellcheck="false">
          <button class="primary" data-action="apply-promo" ${promoBusy ? 'disabled' : ''}>Применить</button>
        </div>
        <div class="action-row">
          <button class="ghost" data-action="check-tg-codes" ${promoBusy ? 'disabled' : ''}>📡 Проверить коды из Telegram</button>
        </div>
        ${promoResultCard()}
      </section>
      ${promoHistoryCard()}
    `;
  }

  function promoResultCard() {
    if (!promoResult) return '';
    const r = promoResult;
    const cls = r.ok ? 'ok' : (r.info ? 'info' : 'err');
    return `<div class="promo-result ${cls}" data-scroll-key="promo-result">${escapeHtml(r.msg || '')}</div>`;
  }

  function promoHistoryCard() {
    if (!promoHistory.length) {
      return `
        <section class="panel-card">
          <div class="section-head"><div><h3>История кодов</h3><p>Здесь появятся активированные и проверенные коды.</p></div></div>
        </section>`;
    }
    const rows = promoHistory.map(h => {
      const cls = h.ok ? 'ok' : (h.info ? 'info' : 'err');
      return `
        <div class="promo-hist-row ${cls}">
          <span class="promo-hist-code">${escapeHtml(h.code)}</span>
          <span class="promo-hist-msg">${escapeHtml(h.msg || '')}</span>
          <span class="promo-hist-time">${escapeHtml(formatLikeTime(h.at))}</span>
        </div>`;
    }).join('');
    return `
      <section class="panel-card">
        <div class="section-head">
          <div><h3>История кодов</h3><p>Последние ${promoHistory.length} — новые сверху.</p></div>
          <button class="ghost" data-action="clear-promo-history" style="margin:0">Очистить</button>
        </div>
        <div class="promo-hist-list" data-scroll-key="promo-hist">${rows}</div>
      </section>`;
  }

  // POST промокода. Эндпоинт origin-aware (как users/current): на основном и зеркале
  // location.origin/api/billing/promo-codes/ проксируется к бэку, куки-авторизация.
  async function applyPromoCode(code) {
    const clean = String(code || '').trim();
    if (!clean) return { ok: false, info: true, msg: 'Введите промокод' };
    try {
      const res = await fetch(location.origin + '/api/billing/promo-codes/', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ promo_code: clean })
      });
      let payload = null;
      try { payload = await res.json(); } catch (_e) {}
      const msg = (payload && (payload.msg || payload.message || payload.detail)) || '';
      if (res.ok) return { ok: true, msg: msg || 'Промокод активирован!', status: res.status };
      // «Промокод не найден» / уже использован / истёк — мягкий статус (info), не красная ошибка.
      const soft = /не найден|использ|истёк|истек|актив|закончил|недейств/i.test(msg);
      return { ok: false, info: soft, msg: msg || `Ошибка ${res.status}`, status: res.status };
    } catch (error) {
      return { ok: false, info: true, msg: 'Сеть недоступна: ' + (error?.message || error) };
    }
  }

  function pushPromoHistory(code, result) {
    promoHistory.unshift({ code: String(code).toUpperCase(), ok: !!result.ok, info: !!result.info, msg: result.msg || '', at: Date.now() });
    savePromoHistory();
  }

  async function handleApplyPromo() {
    if (promoBusy) return;
    const input = shadow.querySelector('[data-promo-input]');
    const code = (input?.value ?? promoInput ?? '').trim();
    if (!code) { promoResult = { ok: false, info: true, msg: 'Введите промокод' }; render(true); return; }
    promoInput = code;
    promoBusy = true;
    promoResult = { ok: false, info: true, msg: `Активирую «${code}»…` };
    render(true);
    const result = await applyPromoCode(code);
    promoBusy = false;
    promoResult = result;
    pushPromoHistory(code, result);
    promoInput = result.ok ? '' : code;
    render(true);
    if (result.ok) refreshState(true).catch(() => {});
  }

  // Тянет тексты постов канала через фон (rh_fetch_tg) — у фона есть host_permissions на t.me.
  async function fetchTelegramTextsRM() {
    const url = `https://t.me/s/${TELEGRAM_CHANNEL}`;
    const resp = await send('rh_fetch_tg', { url });
    if (!resp?.ok) throw new Error(`HTTP ${resp?.status || '?'}`);
    return Array.isArray(resp.texts) ? resp.texts : [];
  }

  function extractTelegramCodes(texts) {
    const strong = [];
    const weak = [];
    const triggerRe = /(промокод|вот вам|вот код|кодом?[:\s]|активир|забирай|дарим|лови|введите|вводите|подарок)/i;
    const tokenRe = /\b([A-Z][A-Z0-9]{3,19})\b/g;
    const seen = new Set();
    for (const text of texts) {
      const hasTrigger = triggerRe.test(text);
      let m;
      tokenRe.lastIndex = 0;
      while ((m = tokenRe.exec(text)) !== null) {
        const token = m[1];
        if (PROMO_BLACKLIST.has(token) || seen.has(token)) continue;
        seen.add(token);
        if (hasTrigger) strong.push(token);
        else if (/\d/.test(token)) weak.push(token); // токены с цифрами вне триггеров — слабые кандидаты
      }
    }
    return [...strong, ...weak].slice(0, 20);
  }

  async function checkTelegramCodesRM() {
    if (promoBusy) return;
    promoBusy = true;
    promoResult = { ok: false, info: true, msg: 'Загружаю Telegram-канал…' };
    render(true);
    let texts;
    try {
      texts = await fetchTelegramTextsRM();
    } catch (error) {
      promoBusy = false;
      promoResult = { ok: false, info: true, msg: 'Не удалось загрузить канал: ' + (error?.message || error) };
      render(true);
      return;
    }
    const tried = new Set(promoHistory.map(h => h.code));
    const candidates = extractTelegramCodes(texts).filter(c => !tried.has(c));
    if (!candidates.length) {
      promoBusy = false;
      promoResult = { ok: false, info: true, msg: `Новых кодов в Telegram не нашёл (постов: ${texts.length}).` };
      render(true);
      return;
    }
    let activated = 0;
    for (let i = 0; i < candidates.length; i += 1) {
      const code = candidates[i];
      promoResult = { ok: false, info: true, msg: `Проверяю ${i + 1}/${candidates.length}: ${code}…` };
      render(true);
      const result = await applyPromoCode(code);
      pushPromoHistory(code, result);
      if (result.ok) activated += 1;
      await new Promise(r => setTimeout(r, 1500));
    }
    promoBusy = false;
    promoResult = activated
      ? { ok: true, msg: `Готово! Активировано кодов: ${activated} из ${candidates.length}.` }
      : { ok: false, info: true, msg: `Живых кодов не нашлось (проверено ${candidates.length}).` };
    render(true);
    if (activated) refreshState(true).catch(() => {});
  }

  // ===== Мурим — эвент «Карточные бои» (API slug card-battle, /murim-cards) =====
  let murim = null;              // {profile, squad, locations, daily, rewards, points}
  let murimSubTab = 'overview';
  let murimBusy = false;
  let murimStop = false;
  let murimLog = [];
  let murimAutoOn = false;
  let murimAutoTimer = null;
  const MURIM_STORE_KEY = 'rh-murim-auto';
  const MURIM_LEAGUES = ['Бронза', 'Серебро', 'Золото', 'Платина', 'Алмаз', 'Мастер', 'Легенда'];
  const MURIM_FORECAST = { no_chance: 'нет шанса', weak: 'слабый', need_more: 'нужен сильнее отряд', low: 'низкий', medium: 'средний', has_chance: 'есть шанс', high: 'высокий', very_high: 'очень высокий', almost_guaranteed: 'почти 100%', guaranteed: '100%' };
  // «Зелёные» уровни (как в игре — зелёная полоса): от «есть шанс» (ратио ~100%+) и выше.
  const MURIM_SAFE_FORECASTS = ['guaranteed', 'almost_guaranteed', 'very_high', 'high', 'has_chance'];
  const MURIM_MAX_LOSS_STREAK = 4;   // столько поражений подряд в PvP → авто-PvP выключается
  let murimPvpLossStreak = 0;
  const murimSleep = ms => new Promise(r => setTimeout(r, ms));
  function murimRaidMode() { return state.settings && state.settings.murimRaidMode === 'max' ? 'max' : 'safe'; }
  function murimRaidOk(forecast) { return murimRaidMode() === 'max' ? forecast !== 'no_chance' : MURIM_SAFE_FORECASTS.includes(forecast); }

  // Флаг авто-режима грузим для отображения галочки. Сам прогон драйвит фоновый SW по chrome.alarms
  // (работает, когда браузер свёрнут/в фоне), поэтому setInterval в контент-скрипте не нужен.
  // Если авто было включено (флаг синхронизируется со свитчами) — заводим таймер. Сам прогон
  // фильтруется по murimAnyAuto()/настройкам в момент срабатывания (когда state уже загружен).
  (async () => { try { const d = await chrome.storage.local.get(MURIM_STORE_KEY); if (d[MURIM_STORE_KEY]) startMurimAuto(); } catch (_e) {} })();

  function murimCsrf() { return document.cookie.match(/(?:^|; )csrftoken=([^;]+)/)?.[1] || ''; }
  // Эндпоинты эвента — origin-aware, куки + X-CSRFToken (как в игре). Подтверждено живьём.
  async function murimApi(path, { method = 'GET', body, base = '/api/v2/events/card-battle/' } = {}) {
    const res = await fetch(location.origin + base + path, {
      method,
      credentials: 'include',
      headers: { Accept: 'application/json', ...(body != null ? { 'Content-Type': 'application/json' } : {}), ...(method !== 'GET' ? { 'X-CSRFToken': murimCsrf() } : {}) },
      body: body != null ? JSON.stringify(body) : undefined
    });
    let data = null; try { data = await res.json(); } catch (_e) {}
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      const d = data && data.detail;
      if (Array.isArray(d)) msg = d.map(x => (x && x.message) || x).join('; ');
      else if (typeof d === 'string') msg = d;
      else if (d && typeof d === 'object') msg = Object.values(d).flat().map(x => (x && x.message) || x).join('; ') || msg;
      throw new Error(msg);
    }
    return data;
  }

  function murimLogMsg(msg) { murimLog.unshift({ t: Date.now(), msg: String(msg) }); murimLog = murimLog.slice(0, 60); if (localTab === 'murim') render(true); }

  async function loadMurim() {
    const [profile, squad, locations, daily, rewards, points, cardsResp] = await Promise.all([
      murimApi('profile/').catch(() => null),
      murimApi('squad/').catch(() => null),
      murimApi('locations/').catch(() => []),
      murimApi('daily/').catch(() => []),
      murimApi('rewards/').catch(() => null),
      murimApi('eventpoint-balance/', { base: '/api/v2/events/' }).catch(() => ({ balance: 0 })),
      murimApi('cards/').catch(() => ({ results: [] }))
    ]);
    murim = { profile, squad, locations, daily, rewards, points, cards: (cardsResp && cardsResp.results) || [] };
  }

  // Авто-сборка отряда: ставит 5 СИЛЬНЕЙШИХ валидных карт из всех имеющихся, заменяя слабых.
  // Поле карты — inventory_card_id (=cards[].id). Пишем только в слоты без «нужной» карты, чтобы
  // не двигать уже стоящие лучшие (иначе образуются дыры).
  async function murimAutoSquad() {
    const [squad, cardsResp] = await Promise.all([murimApi('squad/'), murimApi('cards/')]);
    const cards = (cardsResp.results || []).filter(c => c.is_awakened && !c.is_broken && c.skill);
    cards.sort((a, b) => (b.power || 0) - (a.power || 0));
    const best = cards.slice(0, 5);                          // 5 сильнейших
    const bestIds = new Set(best.map(c => c.id));
    const slotIds = squad.slot_ids || [null, null, null, null, null];
    const keep = new Set(slotIds.filter(id => id && bestIds.has(id))); // лучшие, уже стоящие — не трогаем
    const need = best.filter(c => !keep.has(c.id));          // лучшие, которых в отряде ещё нет
    let ni = 0, changed = 0;
    for (let pos = 1; pos <= 5 && ni < need.length; pos += 1) {
      const cur = slotIds[pos - 1];
      if (cur && bestIds.has(cur)) continue;                 // в слоте уже один из лучших — оставляем
      try { await murimApi('squad/slot/', { method: 'POST', body: { position: pos, inventory_card_id: need[ni].id } }); changed += 1; }
      catch (e) { murimLogMsg('Отряд: ' + e.message); }
      ni += 1; await murimSleep(350);
    }
    return changed;
  }

  // Авто-рейд: каждый заход перечитывает локации и бьёт САМУЮ ВЫСОКУЮ доступную с зелёной отметкой
  // (safe: green-forecast; max: любая ≠ no_chance), пока хватает энергии. silent — не спамить «нет целей»
  // (для минутного авто-мониторинга). Возвращает {won, pts, dropped}.
  async function murimAutoRaid(silent = false, maxRaids = 60) {
    let won = 0, pts = 0, dropped = 0;
    for (let i = 0; i < maxRaids && !murimStop; i += 1) {
      const [profile, locations] = await Promise.all([murimApi('profile/'), murimApi('locations/')]);
      const energy = Number(profile.energy_current || 0);
      const cand = locations.filter(l => l.unlocked && murimRaidOk(l.forecast) && Number(l.energy_cost) <= energy);
      if (!cand.length) {
        if (!silent && i === 0) murimLogMsg(murimRaidMode() === 'safe' ? 'Рейд: нет локаций с зелёным (гарантированным) уровнем — мало энергии или усиль отряд. Можно включить режим «максимально доступный».' : 'Рейд: нет доступных локаций (мало энергии или везде шанс 0 — усиль отряд).');
        break;
      }
      // Самая высокая доступная локация (выше — больше очков; сама поднимается по мере прокачки отряда).
      const target = cand.slice().sort((a, b) => b.order - a.order)[0];
      try {
        const res = await murimApi(`locations/${target.id}/raid/`, { method: 'POST', body: {} });
        if (res.status === 'won') { won += 1; pts += Number(res.event_points_earned || 0); if (res.drop_inventory_card_id) dropped += 1; murimLogMsg(`⚔ «${target.name}»: победа +${res.event_points_earned || 0} оч${res.drop_inventory_card_id ? ' · 🎴карта!' : ''}`); }
        else { murimLogMsg(`⚔ «${target.name}»: ${res.status || 'проигрыш'} — стоп`); break; }
      } catch (e) { murimLogMsg(`⚔ «${target.name}»: ${e.message}`); break; }
      await murimSleep(600);
    }
    if (won) murimLogMsg(`Рейды: побед ${won}, +${pts} очков.`);
    return { won, pts, dropped };
  }

  async function murimClaimDaily() {
    const daily = await murimApi('daily/').catch(() => []);
    let claimed = 0;
    for (const t of daily) {
      if (!t.is_claimed && Number(t.progress) >= Number(t.target_value)) {
        try { await murimApi(`daily/${t.id}/claim/`, { method: 'POST', body: {} }); claimed += 1; murimLogMsg(`✔ Задание: +${t.event_points_reward} оч${t.lightning_reward ? ` +${t.lightning_reward}⚡` : ''}${t.ticket_reward ? ` +${t.ticket_reward}🎫` : ''}`); }
        catch (e) { murimLogMsg('Задание: ' + e.message); }
        await murimSleep(350);
      }
    }
    return claimed;
  }

  // PvP на этом эвенте — очередь-матчмейкинг: POST pvp/match/ ставит в очередь (соперник и
  // слава приходят позже по результату), а не даёт мгновенный бой как рейд. Поэтому «авто» тут =
  // встать в очередь, если нет кулдауна. Результаты смотри в игре (pvp/history/).
  // Один заход PvP. Возвращает { cooldown } для планирования следующего. Ведёт счётчик поражений
  // подряд: при MURIM_MAX_LOSS_STREAK лузах подряд выключает авто-PvP и подсказывает усилить отряд.
  async function murimAutoPvp() {
    const profile = await murimApi('profile/');
    const curCd = Number(profile.pvp_cooldown_seconds || 0);
    if (curCd > 0) return { cooldown: curCd };
    try {
      const res = await murimApi('pvp/match/', { method: 'POST', body: {} });
      const r = res.result || {};
      const cd = Number(r.cooldown_seconds || 0);
      const opp = (res.opponent && res.opponent.username) || '?';
      if (r.won === true) {
        murimPvpLossStreak = 0;
        murimLogMsg(`🏅 PvP: победа${r.glory_delta != null ? ` +${r.glory_delta} славы` : ''} (vs ${opp})`);
      } else if (r.won === false) {
        murimPvpLossStreak += 1;
        murimLogMsg(`🏅 PvP: поражение${r.glory_delta != null ? ` ${r.glory_delta} славы` : ''} (${murimPvpLossStreak}/${MURIM_MAX_LOSS_STREAK}, vs ${opp})`);
        if (murimPvpLossStreak >= MURIM_MAX_LOSS_STREAK) {
          murimPvpLossStreak = 0;
          state.settings.murimPvp = false;
          send('rh_save_settings', { settings: { murimPvp: false, siteOrigin: location.origin } }).catch(() => {});
          stopMurimPvpLoop();
          try { chrome.storage.local.set({ [MURIM_STORE_KEY]: murimAnyAuto() }); } catch (_e) {}
          murimLogMsg(`⛔ ${MURIM_MAX_LOSS_STREAK} поражения подряд — соперники сильнее. Авто-PvP выключен. Усиль отряд: «Отряд» → «Собрать отряд» (сильнейшие карты), пробуди/прокачай карты в игре — и включи «Авто-PvP» снова.`);
          if (localTab === 'murim') render(true);
        }
      } else {
        murimLogMsg('🏅 PvP: поставлен в очередь на дуэль (соперник и слава — позже).');
      }
      return { cooldown: cd };
    } catch (e) {
      const msg = String(e.message || e);
      if (/очеред|queue|не найден|not found/i.test(msg)) { murimLogMsg('🏅 PvP: поставлен в очередь на дуэль (соперник и слава — позже).'); return { cooldown: 30 }; }
      if (/перезарядк|кулдаун|cooldown|подожд/i.test(msg)) { const m = msg.match(/(\d+)/); return { cooldown: m ? Number(m[1]) : 30 }; } // тихо ждём кулдаун, не спамим
      murimLogMsg('PvP: ' + msg); return { cooldown: 45 };
    }
  }

  // Чтение глав для дейликов эвента. Проверено живьём: read-daily считает чтение через
  // /api/activity/views/ + /api/v2/activity/view-page/ (те же эндпоинты, что и «Норма»).
  function murimReadPost(path, body) {
    return fetch(location.origin + path, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-CSRFToken': murimCsrf() }, body: JSON.stringify(body) });
  }
  async function murimReadOneChapter(chapterId) {
    await murimReadPost('/api/activity/views/', { chapter: chapterId });
    await Promise.all([
      murimReadPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: 1 }).catch(() => {}),
      murimReadPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: -1 }).catch(() => {})
    ]);
  }
  // Собирает id глав из разных тайтлов каталога (разные главы → не режется дедупом «уже прочитано»).
  async function murimCollectChapters(n) {
    const ids = [];
    try {
      const cat = await (await fetch(location.origin + '/api/v2/search/catalog/?count=15&page=1&ordering=-rating', { credentials: 'include' })).json();
      const titles = cat.content || cat.results || [];
      for (const t of titles) {
        if (ids.length >= n) break;
        if (!t.dir) continue;
        try {
          const td = await (await fetch(location.origin + '/api/v2/titles/' + t.dir + '/', { credentials: 'include' })).json();
          const branchId = ((td.content && td.content.branches) || td.branches || [])[0] && ((td.content && td.content.branches) || td.branches || [])[0].id;
          if (!branchId) continue;
          const ch = await (await fetch(location.origin + '/api/v2/titles/chapters/?branch_id=' + branchId + '&count=6&ordering=index&user_data=1', { credentials: 'include' })).json();
          for (const c of (ch.content || ch.results || [])) { if (ids.length >= n) break; if (c && c.id && !c.is_paid) ids.push(c.id); }
        } catch (_e) {}
      }
    } catch (_e) {}
    return ids.slice(0, n);
  }
  async function murimReadChapters() {
    let daily = await murimApi('daily/').catch(() => []);
    const readTask = daily.filter(t => t.category === 'read_chapters' && !t.is_claimed && t.progress < t.target_value).sort((a, b) => b.target_value - a.target_value)[0];
    if (!readTask) return 0;
    const chapters = await murimCollectChapters(readTask.target_value + 8);
    if (!chapters.length) { murimLogMsg('Чтение: не нашёл глав.'); return 0; }
    let read = 0;
    for (const id of chapters) {
      if (murimStop) break;
      const t = (await murimApi('daily/').catch(() => [])).find(x => x.id === readTask.id);
      if (!t || t.progress >= t.target_value) break;                 // цель достигнута — стоп
      try { await murimReadOneChapter(id); read += 1; murimLogMsg(`📖 Чтение для заданий: ${Math.min(t.progress + 1, t.target_value)}/${t.target_value}`); }
      catch (e) { murimLogMsg('Чтение: ' + e.message); }
      await murimSleep(550);
    }
    return read;
  }

  // Фарм-цикл: чтение read-дейликов → рейды (высшая зелёная локация, пока есть энергия) → при дропе
  // карты пересобрать отряд → забрать выполненные задания. silent — тихо (для минутного авто-мониторинга).
  async function murimFarmCycle(silent = false) {
    const read = await murimReadChapters().catch(e => { murimLogMsg('Чтение: ' + e.message); return 0; });
    const res = await murimAutoRaid(silent);
    if (res.dropped > 0) { const ch = await murimAutoSquad().catch(() => 0); if (ch) murimLogMsg(`Отряд обновлён: +${ch} карт.`); }
    if (read > 0 || res.won > 0) await murimClaimDaily().catch(() => {});
  }
  // Ручная кнопка «Сделать всё» — делает всё сразу (с логами), независимо от тумблеров.
  async function murimRunAll() {
    murimStop = false;
    const ch = await murimAutoSquad().catch(() => 0);
    if (ch) murimLogMsg(`Отряд: добавлено карт ${ch}.`);
    await murimFarmCycle(false);
    await murimAutoPvp();
  }
  // Периодический авто-мониторинг рейдов — КАЖДУЮ МИНУТУ, тихо. Перечитывает локации, бьёт высшую
  // доступную зелёную, гриндит пока есть энергия. PvP — отдельный быстрый цикл (кулдаун ~30с).
  async function murimAutoCycle() {
    murimStop = false;
    if (state.settings.murimRaidAuto === true) await murimFarmCycle(true);
  }
  // Авто активно, если включён хотя бы один свитч (рейд или PvP).
  function murimAnyAuto() { return state.settings.murimRaidAuto === true || state.settings.murimPvp === true; }

  async function runMurim(fn) {
    if (murimBusy) return;
    murimBusy = true; murimStop = false; render(true);
    try { await fn(); } catch (e) { murimLogMsg('Ошибка: ' + (e.message || e)); }
    murimBusy = false;
    await loadMurim().catch(() => {});
    render(true);
  }

  // Авто-режим: основной драйвер — таймер в контент-скрипте (мгновенный запуск + каждые 5 мин,
  // работает в фоне при открытой вкладке ReManga). Фоновый SW (background.js, chrome.alarms) —
  // дополнительно: старт вместе с браузером и прогон, если вкладок нет. Двойной запуск не страшен:
  // runMurim защищён флагом murimBusy.
  // Таймер авто-рейда — КАЖДУЮ МИНУТУ мониторит доступные локации и гриндит высшую зелёную (тихо,
  // если целей нет). Раз в минуту достаточно: энергия капает медленно, а новые зелёные ловятся быстро.
  function startMurimAuto() { if (murimAutoTimer) clearInterval(murimAutoTimer); murimAutoTimer = setInterval(() => { if (!murimBusy && !contextLost && state.settings.murimRaidAuto === true) runMurim(murimAutoCycle); }, 60 * 1000); }
  function stopMurimAuto() { if (murimAutoTimer) { clearInterval(murimAutoTimer); murimAutoTimer = null; } }

  // Быстрый АДАПТИВНЫЙ PvP-цикл: кулдаун PvP всего ~30с, поэтому гоняем матчи по кулдауну, а не раз в 5 мин.
  // После матча читаем pvp_cooldown_seconds и планируем следующий заход на (кулдаун + 3с).
  let murimPvpTimer = null;
  function stopMurimPvpLoop() { if (murimPvpTimer) { clearTimeout(murimPvpTimer); murimPvpTimer = null; } }
  function startMurimPvpLoop() {
    stopMurimPvpLoop();
    const schedule = ms => { murimPvpTimer = setTimeout(tick, Math.max(4000, ms)); };
    const tick = async () => {
      murimPvpTimer = null;
      if (contextLost || !state || state.settings.murimPvp !== true) return;
      if (murimBusy) { schedule(20000); return; }                 // ферма занята — подождём
      let nextMs = 35000;
      try {
        const { cooldown } = await murimAutoPvp();                // матч (если нет кулдауна) + счётчик лузов
        nextMs = (Number(cooldown || 30) + 3) * 1000;             // следующий заход по кулдауну
        if (localTab === 'murim') { await loadMurim().catch(() => {}); render(true); }
      } catch (_e) { nextMs = 45000; }
      if (state.settings.murimPvp === true) schedule(nextMs);     // если 4 луза не выключили авто-PvP — продолжаем
    };
    schedule(1500);                                               // стартуем почти сразу
  }

  // Приводит таймеры и флаг SW в соответствие настройкам. justEnabledKey — что только что включили (мгновенный запуск).
  function murimSyncAuto(justEnabledKey) {
    try { chrome.storage.local.set({ [MURIM_STORE_KEY]: murimAnyAuto() }); } catch (_e) {}
    if (state.settings.murimRaidAuto === true) startMurimAuto(); else stopMurimAuto();
    if (state.settings.murimPvp === true) startMurimPvpLoop(); else stopMurimPvpLoop();
    // Включили Авто-рейд → сразу соберём лучший отряд и прогоним рейды (с логами); дальше таймер раз в минуту.
    if (justEnabledKey === 'murimRaidAuto' && !murimBusy) runMurim(async () => {
      const ch = await murimAutoSquad().catch(() => 0); if (ch) murimLogMsg(`Отряд: добавлено карт ${ch}.`);
      await murimFarmCycle(false);
    });
  }
  // Сверка после загрузки state (init читает только флаг rh-murim-auto). Без немедленного прогона.
  function murimReconcileAuto() {
    if (!state || !state.settings) return;
    const any = murimAnyAuto();
    try { chrome.storage.local.get(MURIM_STORE_KEY, d => { if (!!(d && d[MURIM_STORE_KEY]) !== any) chrome.storage.local.set({ [MURIM_STORE_KEY]: any }); }); } catch (_e) {}
    if (state.settings.murimRaidAuto === true && !murimAutoTimer) startMurimAuto();
    else if (state.settings.murimRaidAuto !== true && murimAutoTimer) stopMurimAuto();
    if (state.settings.murimPvp === true && !murimPvpTimer) startMurimPvpLoop();
    else if (state.settings.murimPvp !== true && murimPvpTimer) stopMurimPvpLoop();
  }

  function murimTab() {
    const subs = [['overview', 'Обзор'], ['raids', 'Рейды'], ['daily', 'Задания'], ['pvp', 'Лига/PvP'], ['squad', 'Отряд']];
    return `
      <div class="sub-tabs">
        ${subs.map(([k, l]) => `<button class="sub-tab ${murimSubTab === k ? 'active' : ''}" data-murim-sub="${k}">${escapeHtml(l)}</button>`).join('')}
      </div>
      <section class="panel-card accent">
        <div class="action-row">
          <button class="primary" data-action="murim-all" ${murimBusy ? 'disabled' : ''}>🚀 Сделать всё</button>
          <button data-action="murim-refresh" ${murimBusy ? 'disabled' : ''}>Обновить</button>
          ${murimBusy ? '<button class="danger" data-action="murim-stop">Стоп</button>' : ''}
        </div>
        <div class="mflags">
          ${murimFlag('Авто-рейд', state.settings.murimRaidAuto === true)}
          ${murimFlag('Авто-PvP', state.settings.murimPvp === true)}
        </div>
        ${murimAnyAuto() ? '<p class="muted small" style="margin:6px 0 0">Авто работает, пока открыта вкладка ReManga: рейды — раз в минуту, PvP — по кулдауну (~30с). Тумблеры — в «Рейды» и «Лига/PvP».</p>' : '<p class="muted small" style="margin:6px 0 0">Авто выключено. Включи «Авто-рейд» (вкладка Рейды) или «Авто-PvP» (Лига/PvP) — заработает само, без отдельного тумблера.</p>'}
        ${murimBusy ? '<div class="promo-result info" data-scroll-key="murim-busy">Выполняю…</div>' : ''}
      </section>
      ${murimSubView()}
      ${murimLogCard()}
    `;
  }

  function murimSubView() {
    if (!murim || !murim.profile) return `<section class="panel-card"><div class="empty">Загрузка данных эвента…</div></section>`;
    if (murimSubTab === 'raids') return murimRaidsView();
    if (murimSubTab === 'daily') return murimDailyView();
    if (murimSubTab === 'pvp') return murimPvpView();
    if (murimSubTab === 'squad') return murimSquadView();
    return murimOverview();
  }

  function murimStatBox(label, value, sub) { return `<div class="mstat"><span>${escapeHtml(label)}</span><b>${escapeHtml(String(value))}</b>${sub ? `<small>${escapeHtml(sub)}</small>` : ''}</div>`; }
  function murimFlag(label, on) { return `<span class="mflag ${on ? 'on' : 'off'}">${escapeHtml(label)}: ${on ? 'ВКЛ' : 'ВЫКЛ'}</span>`; }

  function murimOverview() {
    const pr = murim.profile;
    const pts = murim.points ? murim.points.balance : 0;
    const cleared = (murim.locations || []).filter(l => l.cleared).length;
    const dailyDone = (murim.daily || []).filter(t => t.is_claimed).length;
    const dailyReady = (murim.daily || []).filter(t => !t.is_claimed && t.progress >= t.target_value).length;
    const sqFilled = murim.squad ? murim.squad.slot_ids.filter(Boolean).length : 0;
    return `
      <section class="panel-card">
        <div class="mstats">
          ${murimStatBox('Энергия', `${pr.energy_current}/${pr.energy_max}`)}
          ${murimStatBox('Очки события', pts)}
          ${murimStatBox('Сила отряда', murim.squad ? murim.squad.squad_power : 0, `${sqFilled}/5 карт`)}
          ${murimStatBox('Локации', `${cleared}/10`)}
          ${murimStatBox('Лига', MURIM_LEAGUES[pr.league] || pr.league, `★${pr.league_star} · слава ${pr.glory_points}`)}
          ${murimStatBox('Эн. пробужд.', pr.awakening_energy)}
          ${murimStatBox('PvP', `${pr.pvp_wins}/${pr.pvp_losses}`, pr.pvp_cooldown_seconds ? `кд ${pr.pvp_cooldown_seconds}с` : 'готов')}
          ${murimStatBox('Задания', `${dailyDone}/${(murim.daily || []).length}`, dailyReady ? `${dailyReady} к сбору` : 'ок')}
        </div>
      </section>`;
  }

  function murimRaidsView() {
    const rows = (murim.locations || []).map(l => {
      const fc = MURIM_FORECAST[l.forecast] || l.forecast;
      const cls = l.forecast === 'no_chance' ? 'err' : (MURIM_SAFE_FORECASTS.includes(l.forecast) ? 'ok' : 'info');
      const mark = !l.unlocked ? '🔒' : (l.cleared ? '✓' : '');
      return `<div class="mrow ${cls}">
        <span class="mrow-name">${mark} ${escapeHtml(l.name)}</span>
        <span class="mrow-meta">босс ${l.boss_power} · ⚡${l.energy_cost} · ${escapeHtml(fc)} · +${l.cleared ? l.event_points_reward_repeat : l.event_points_reward_first}оч</span>
        <button class="ghost" data-murim-raid="${l.id}" ${(!l.unlocked || l.forecast === 'no_chance' || murimBusy) ? 'disabled' : ''} style="margin:0">Бой</button>
      </div>`;
    }).join('');
    const raidAutoOn = state.settings.murimRaidAuto === true;
    return `
      <section class="panel-card">
        <div class="section-head"><div><h3>Локации (PvE)</h3><p>Рейд бьёт по выбранному режиму, пока хватает энергии. Бой резолвит сервер по силе отряда.</p></div>
          <button class="primary" data-action="murim-raid-all" ${murimBusy ? 'disabled' : ''} style="margin:0">Рейд сейчас</button></div>
        <label class="mswitch ${raidAutoOn ? 'on' : ''}">
          <input type="checkbox" data-murim-toggle="murimRaidAuto" ${raidAutoOn ? 'checked' : ''} style="display:none">
          <span class="mswitch-track"></span>
          <span>Авто-рейд <b>${raidAutoOn ? 'ВКЛ' : 'ВЫКЛ'}</b> — каждую минуту мониторит высшие зелёные локации и гриндит их</span>
        </label>
        <div class="mmode">
          <span>Режим:</span>
          <select data-setting="murimRaidMode">
            <option value="safe" ${murimRaidMode() === 'safe' ? 'selected' : ''}>Зелёные локации (есть шанс и выше)</option>
            <option value="max" ${murimRaidMode() === 'max' ? 'selected' : ''}>Максимально доступный (жёлтые тоже, риск слить энергию)</option>
          </select>
        </div>
        <div class="mlist" data-scroll-key="murim-raids">${rows}</div>
      </section>`;
  }

  function murimDailyView() {
    const rows = (murim.daily || []).map(t => {
      const ready = !t.is_claimed && t.progress >= t.target_value;
      const cls = t.is_claimed ? 'ok' : (ready ? 'info' : '');
      return `<div class="mrow ${cls}">
        <span class="mrow-name">${t.is_claimed ? '✓ ' : ''}${escapeHtml(t.description)}</span>
        <span class="mrow-meta">${t.progress}/${t.target_value} · +${t.event_points_reward}оч${t.lightning_reward ? ` +${t.lightning_reward}⚡` : ''}</span>
        <span class="mrow-tag">${t.is_claimed ? 'забрано' : (ready ? 'готово' : '')}</span>
      </div>`;
    }).join('');
    return `
      <section class="panel-card">
        <div class="section-head"><div><h3>Задания дня</h3><p>Сброс в 21:00. «Сделать всё» само читает главы и бьёт битвы под задания, затем забирает награды.</p></div></div>
        <div class="action-row" style="margin-top:0">
          <button data-action="murim-read" ${murimBusy ? 'disabled' : ''}>📖 Читать главы</button>
          <button class="primary" data-action="murim-daily" ${murimBusy ? 'disabled' : ''}>Забрать награды</button>
        </div>
        <div class="mlist" data-scroll-key="murim-daily">${rows}</div>
      </section>`;
  }

  function murimPvpView() {
    const pr = murim.profile;
    const rr = (murim.rewards && murim.rewards.league_rewards) || [];
    const rewRows = rr.slice(0, 14).map(r => `<div class="mrow ${r.received ? 'ok' : ''}"><span class="mrow-name">${escapeHtml(r.league_label)} · ${r.tier_ordinal}</span><span class="mrow-meta">${r.rewards.map(x => x.event_points ? `+${x.event_points}оч` : (x.shop_item ? 'предмет' : (x.card ? 'карта' : ''))).filter(Boolean).join(', ')}</span><span class="mrow-tag">${r.received ? 'получено' : ''}</span></div>`).join('');
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>PvP-лига</h3><p>Слава ${pr.glory_points} · ${MURIM_LEAGUES[pr.league] || pr.league} ★${pr.league_star} · до след. ${pr.glory_to_next}</p></div>
          <button class="primary" data-action="murim-pvp" ${(murimBusy || pr.pvp_cooldown_seconds > 0) ? 'disabled' : ''} style="margin:0">${pr.pvp_cooldown_seconds > 0 ? `кд ${pr.pvp_cooldown_seconds}с` : 'В очередь'}</button></div>
        <p class="muted small" style="margin:2px 0 8px">Авто-PvP гоняет матчи по кулдауну (~30 сек), не тратит энергию. Победа даёт славу, поражение отнимает. Если <b>${MURIM_MAX_LOSS_STREAK} поражения подряд</b> — авто-PvP сам выключится (значит соперники сильнее — усиль отряд).</p>
        <label class="mswitch ${state.settings.murimPvp === true ? 'on' : ''}">
          <input type="checkbox" data-murim-toggle="murimPvp" ${state.settings.murimPvp === true ? 'checked' : ''} style="display:none">
          <span class="mswitch-track"></span>
          <span>Авто-PvP <b>${state.settings.murimPvp === true ? 'ВКЛ' : 'ВЫКЛ'}</b> — сам играет дуэли ~каждые 30 сек</span>
        </label>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Награды лиг</h3><p>Открываются по мере роста славы.</p></div></div>
        <div class="mlist" data-scroll-key="murim-rew">${rewRows}</div>
      </section>`;
  }

  function murimRank(c) { return (c.rank || '').replace(/^rank_/, '').toUpperCase(); }
  function murimSquadView() {
    const sq = murim.squad || { slot_ids: [], cards: [], squad_power: 0 };
    const all = (murim.cards || []).slice().sort((a, b) => (b.power || 0) - (a.power || 0));
    const byId = {};
    for (const c of all) byId[c.id] = c;
    const slotIds = (sq.slot_ids && sq.slot_ids.length ? sq.slot_ids : [null, null, null, null, null]);
    const inSquad = new Set(slotIds.filter(Boolean));
    const slots = slotIds.map((id, i) => {
      const c = id ? byId[id] : null;
      if (!c) return `<div class="mslot"><span class="mslot-pos">${i + 1}</span><span class="mslot-empty">пусто</span></div>`;
      return `<div class="mslot filled"><span class="mslot-pos">${i + 1}</span><span class="mslot-pw">🔥${c.power || 0}</span><span class="mslot-sub">${escapeHtml(murimRank(c))}${c.skill_star ? ' ★' + c.skill_star : ''}</span></div>`;
    }).join('');
    const bestPower = all.slice(0, 5).reduce((s, c) => s + (c.power || 0), 0);
    const optimal = bestPower <= (sq.squad_power || 0);
    const cardRows = all.slice(0, 40).map(c => {
      const on = inSquad.has(c.id);
      return `<div class="mrow ${on ? 'ok' : ''}"><span class="mrow-name">${on ? '✓ ' : ''}Ранг ${escapeHtml(murimRank(c))}${c.skill_star ? ' · ★' + c.skill_star : ''}${c.is_awakened ? '' : ' · не пробужд.'}</span><span class="mrow-meta">🔥${c.power || 0}</span><span class="mrow-tag">${on ? 'в отряде' : ''}</span></div>`;
    }).join('');
    return `
      <section class="panel-card accent">
        <div class="section-head"><div><h3>Отряд · сила ${sq.squad_power || 0}${optimal ? ' · оптимально ✓' : ` · можно ${bestPower}`}</h3><p>Авто-сборка ставит 5 сильнейших карт. Появилась карта лучше — жми «Собрать отряд».</p></div>
          <button class="primary" data-action="murim-squad" ${murimBusy ? 'disabled' : ''} style="margin:0">Собрать отряд</button></div>
        <div class="mslots">${slots}</div>
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Мои карты (${all.length})</h3><p>Сильнейшие сверху; «✓ в отряде» — что сейчас надето.</p></div></div>
        <div class="mlist" data-scroll-key="murim-cards-list">${cardRows}</div>
      </section>`;
  }

  function murimLogCard() {
    if (!murimLog.length) return '';
    const rows = murimLog.map(e => `<div class="mlog-row"><span>${escapeHtml(e.msg)}</span><small>${escapeHtml(formatLikeTime(e.t))}</small></div>`).join('');
    return `<section class="panel-card"><div class="section-head"><div><h3>Журнал</h3><p>Последние действия эвента.</p></div><button class="ghost" data-action="murim-clear-log" style="margin:0">Очистить</button></div><div class="mlist" data-scroll-key="murim-log">${rows}</div></section>`;
  }

  function battlepassTab() {
    const subs = [['overview', 'Обзор'], ['tasks', 'Задачи'], ['rewards', 'Награды'], ['settings', 'Настройки']];
    return `
      <div class="sub-tabs">
        ${subs.map(([k, l]) => `<button class="sub-tab ${bpSubTab === k ? 'active' : ''}" data-bp-sub="${k}">${escapeHtml(l)}</button>`).join('')}
      </div>
      <div class="bp-host-slot"></div>
    `;
  }

  // Монтирует встроенный battlepass-контент (из ui.js) в контейнер внутри shadow-панели.
  async function mountBattlepass() {
    if (!bpHostEl) return;
    const SMBP = window.SMBP;
    if (!SMBP || typeof SMBP.renderTasksPage !== 'function') {
      bpHostEl.innerHTML = '<div class="empty">Battlepass-модуль ещё загружается. Обнови страницу.</div>';
      return;
    }
    // Стили battlepass: в shadow (для встроенного контента) и в head (для модалок battlepass в light-DOM).
    try { SMBP.injectStyles(shadow); SMBP.injectStyles(); } catch (_e) {}
    const fn = {
      overview: SMBP.renderOverviewPage,
      tasks: SMBP.renderTasksPage,
      rewards: SMBP.renderRewardsPage,
      settings: SMBP.renderShellSettingsPage
    }[bpSubTab] || SMBP.renderTasksPage;
    bpHostEl.innerHTML = '<div class="empty">Загрузка battlepass…</div>';
    try {
      bpHostEl.innerHTML = '';
      await fn(bpHostEl);
    } catch (error) {
      bpHostEl.innerHTML = `<div class="empty">Не удалось загрузить battlepass: ${escapeHtml(String(error?.message || error))}</div>`;
    }
  }

  function modeButton(id, label) {
    const active = state.settings.sourceMode === id;
    return `<button class="mode ${active ? 'active' : ''}" data-setting="sourceMode" data-value="${id}">${label}</button>`;
  }

  function sourceDescription() {
    if (state.settings.sourceMode === 'page') return 'Используется закладка, собранная кнопкой со страницы каталога или профиля.';
    if (state.settings.sourceMode === 'direct') return 'Используется ручной список dir или ссылок на тайтлы.';
    return 'Используется каталог ReManga с фильтрами по жанрам, тегам и количеству глав.';
  }

  function sourcePreview() {
    if (state.settings.sourceMode === 'page') return state.settings.pageTitleDirs || 'Закладка пока пустая.';
    if (state.settings.sourceMode === 'direct') return state.settings.titleDirs || 'Ручной список пока пустой.';
    const parts = [];
    if (state.settings.genres) parts.push(`Жанры: ${state.settings.genres}`);
    if (state.settings.categories) parts.push(`Теги: ${state.settings.categories}`);
    parts.push(`Глав от: ${state.settings.minChapters || 0}`);
    return parts.join('\n');
  }

  function cardsTab() {
    const sub = cardsSubTab === 'inventory' ? 'inventory' : 'farm';
    const nav = `
      <div class="sub-tabs">
        <button class="sub-tab ${sub === 'farm' ? 'active' : ''}" data-cards-sub="farm">Фарм</button>
        <button class="sub-tab ${sub === 'inventory' ? 'active' : ''}" data-cards-sub="inventory">Инвентарь</button>
      </div>`;
    return nav + (sub === 'inventory' ? cardsInventoryTab() : cardsFarmTab());
  }

  function cardsFarmTab() {
    const last = state.stats?.lastCardDrop;
    const settings = state.settings;
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Фарм карточек</h3><p>Быстрое API-чтение (как в норме). Читает до лимита глав, не останавливаясь на картах — все выпавшие карты копятся в одно окно.</p></div>
        </div>
        ${numberInput('farmMaxChapters', 'Лимит глав за фарм', settings.farmMaxChapters, 1)}
        <div class="action-row">
          <button class="primary" data-action="farm">Запустить фарм</button>
          <button data-action="farm-until-card">Фарм до карты</button>
          <button data-action="scan-inventory">Проверить инвентарь</button>
          <button class="danger" data-action="stop">Стоп</button>
        </div>
      </section>
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Последняя найденная карта</h3><p>${escapeHtml(formatTime(last?.time) || 'Пока не фиксировалось')}</p></div>
        </div>
        ${last?.cards?.length ? `
          <div class="card-drop-grid">
            ${last.cards.map(card => cardPreview(card)).join('')}
          </div>
        ` : '<div class="empty">Новых карт по инвентарю пока не найдено.</div>'}
      </section>
    `;
  }

  function cardsInventoryTab() {
    const inv = state.cardInventory;
    const groups = Array.isArray(inv?.groups) ? inv.groups : [];
    // Показываем дубли: 2+ карты одного тайтла и ранга. Их можно качать «Обычным» методом (2 шт).
    const dup = groups.filter(g => Number(g.count) >= 2);
    const last = state.stats?.lastMergeCard;
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Инвентарь карт</h3><p>Скан всех карт и группировка по «произведение + ранг» (без S и A — они не качаются). 2 карты одного произведения и ранга прокачиваются в 1 карту на ранг выше («Обычный» метод).</p></div>
        </div>
        <div class="action-row">
          <button class="primary" data-action="scan-full-inventory">Сканировать инвентарь</button>
        </div>
        ${inv ? `
          <div class="inv-stats">
            ${statBox('Всего карт', inv.totalCards || 0, '')}
            ${statBox('Групп (тайтл+ранг)', dup.length, 'дублей ≥2')}
            ${statBox('Можно прокачать', dup.length, 'групп по ≥2')}
          </div>
          <p class="muted small">Проверено: ${escapeHtml(formatTime(inv.checkedAt) || '—')}</p>
        ` : '<div class="empty">Нажми «Сканировать инвентарь», чтобы собрать карты.</div>'}
      </section>
      ${last ? `
        <section class="panel-card">
          <div class="section-head"><div><h3>Последняя прокачка</h3><p>${escapeHtml(formatTime(last.time) || '')}</p></div></div>
          <div class="card-drop-grid">${cardPreview(last)}</div>
        </section>` : ''}
      ${inv ? `
        <section class="panel-card">
          <div class="section-head">
            <div><h3>Одинаковые карты (тайтл + ранг)</h3><p>${dup.length ? `Найдено групп с дублями: ${dup.length}.` : 'Дублей одного произведения и ранга не найдено.'}</p></div>
          </div>
          <div class="inv-groups">
            ${dup.slice(0, 200).map(invGroupRow).join('')}
          </div>
        </section>` : ''}
    `;
  }

  function invGroupRow(g) {
    const count = Number(g.count) || 0;
    const key = `${g.titleId}|${g.rank}`;
    const busy = mergingKey === key;
    const ids = (Array.isArray(g.itemIds) ? g.itemIds : []).slice(0, 2).join(',');
    return `
      <div class="inv-group ready">
        ${g.image ? `<img src="${escapeAttr(g.image)}" alt="" loading="lazy">` : '<div class="inv-noimg">?</div>'}
        <div class="inv-group-main">
          <b>${escapeHtml(g.title || ('#' + g.titleId))}</b>
          <span>Ранг ${escapeHtml(g.rank)} · ${count} шт.</span>
        </div>
        <button class="primary inv-merge" data-merge-key="${escapeAttr(key)}" data-merge-items="${escapeAttr(ids)}" ${busy ? 'disabled' : ''}>${busy ? 'Прокачка…' : 'Прокачать 2'}</button>
      </div>
    `;
  }

  function cardPreview(card) {
    return `
      <div class="drop-card">
        ${card.image ? `<img src="${escapeAttr(card.image)}" alt="">` : '<div class="drop-empty">?</div>'}
        <b>${escapeHtml(card.name)}</b>
        <span>${escapeHtml([card.title, card.rank ? `ранг ${card.rank}` : '', card.delta ? `+${card.delta}` : ''].filter(Boolean).join(' · '))}</span>
      </div>
    `;
  }

  function packsTab() {
    const packs = Array.isArray(state.packs) ? state.packs : [];
    const selected = String(state.settings.selectedDeckId || packs[0]?.id || '');
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Открытие паков</h3><p>Список подтягивается из инвентаря текущего аккаунта. После открытия появится выбор карты.</p></div>
        </div>
        <label class="field">
          <span>Пак</span>
          <select data-setting="selectedDeckId">
            <option value="">Не выбран</option>
            ${packs.map(pack => `<option value="${pack.id}" ${String(pack.id) === selected ? 'selected' : ''}>${escapeHtml(pack.name)} · ${pack.count}</option>`).join('')}
          </select>
        </label>
        <div class="action-row">
          <button data-action="packs-refresh">Обновить паки</button>
          <button class="primary" data-action="pack-open">Открыть выбранный</button>
        </div>
      </section>
      ${pendingPackSummary()}
      ${deckPoolTab()}
    `;
  }

  const RANK_LABEL = { rank_s: 'S', rank_a: 'A', rank_b: 'B', rank_c: 'C', rank_d: 'D', rank_e: 'E', rank_f: 'F' };
  function deckPoolTab() {
    const sel = String(viewDeckId || shopDecks[0]?.id || '');
    return `
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Содержимое колоды</h3><p>Какие карты могут выпасть из пака: ранги, кол-во и гаранты. Данные из магазина — открывать не нужно.</p></div>
        </div>
        <label class="field">
          <span>Колода</span>
          <select data-deck-view>
            ${shopDecks.length ? '' : '<option value="">Сначала загрузи список</option>'}
            ${shopDecks.map(d => `<option value="${d.id}" ${String(d.id) === sel ? 'selected' : ''}>${escapeHtml(d.name)}${d.cost ? ' · ' + d.cost + '⚡' : ''}</option>`).join('')}
          </select>
        </label>
        <div class="action-row">
          <button data-action="decks-load">${shopDecks.length ? 'Обновить список' : 'Загрузить список'}</button>
          <button class="primary" data-action="deck-pool" ${shopDecks.length ? '' : 'disabled'}>Показать содержимое</button>
        </div>
        ${renderDeckPool()}
      </section>
    `;
  }

  function renderDeckPool() {
    if (!deckPool) return '';
    const order = ['rank_s', 'rank_a', 'rank_b', 'rank_c', 'rank_d', 'rank_e', 'rank_f'];
    const counts = deckPool.rankCounts || {};
    const g = deckPool.guarantors?.guarantors || {};
    const gParts = [];
    if (g.rank_s) gParts.push(`S — через ${g.rank_s}`);
    if (g.rank_a) gParts.push(`A — через ${g.rank_a}`);
    const summary = order.filter(r => counts[r]).map(r => `<span class="rk rk-${RANK_LABEL[r]}">${RANK_LABEL[r]}×${counts[r]}</span>`).join('');
    const grid = deckPool.cards.map(c => `
      <div class="dcard rk-b-${RANK_LABEL[c.rank] || '?'}" title="${RANK_LABEL[c.rank] || c.rank} · ${c.score} score">
        ${deckThumb(c.cover)}
        <span class="dcard-rank">${RANK_LABEL[c.rank] || '?'}</span>
      </div>`).join('');
    return `
      <div class="deck-pool">
        <div class="deck-pool-head">
          <b>${escapeHtml(deckPool.name)}</b>
          <span>${deckPool.total} карт${deckPool.level ? ' · ' + escapeHtml(deckPool.level) : ''}</span>
        </div>
        ${gParts.length ? `<div class="deck-guarant">🎯 Гарант: ${gParts.join(', ')} открытий</div>` : ''}
        ${renderDeckBuy()}
        <div class="deck-ranks">${summary}</div>
        <div class="dpool-grid" data-scroll-key="dpool">${grid}</div>
      </div>`;
  }

  function deckBuyInfo(d) {
    if (!d) return { kind: 'unknown', text: 'Нет данных о покупке', buyable: false };
    const now = Date.now();
    if (d.availStart && new Date(d.availStart).getTime() > now) return { kind: 'soon', text: 'Ещё не вышла', buyable: false };
    if (d.availEnd && new Date(d.availEnd).getTime() < now) return { kind: 'expired', text: 'Недоступна — срок истёк', buyable: false };
    if (d.amount === 0) return { kind: 'out', text: 'Нет в наличии', buyable: false };
    if (d.eventReq && d.eventReq.min_rank) return { kind: 'rank', text: `Нужен ранг ${d.eventReq.min_rank}${d.eventPoints ? ` · ${d.eventPoints} очков` : ''}`, buyable: false };
    if (d.eventPoints > 0) return { kind: 'event', text: `За ивент-очки: ${d.eventPoints}`, buyable: false };
    if (d.tickets > 0) return { kind: 'tickets', text: `За билеты: ${d.tickets}`, buyable: false };
    if (d.rub > 0) return { kind: 'rub', text: `За рубли: ${d.rub}₽`, buyable: false };
    if (d.membersOnly) return { kind: 'members', text: `Только для подписчиков${d.cost ? ` · ${d.cost}⚡` : ''}`, buyable: true, members: true };
    if (d.cost > 0) return { kind: 'buy', text: `Покупается за ${d.cost}⚡ молний`, buyable: true };
    if (d.cost === 0) return { kind: 'free', text: 'Бесплатная колода', buyable: true };
    return { kind: 'unknown', text: 'Условие покупки неизвестно', buyable: false };
  }

  function renderDeckBuy() {
    const d = shopDecks.find(x => Number(x.id) === Number(deckPool.id));
    const info = deckBuyInfo(d);
    const badge = `<span class="buy-badge buy-${info.kind}">${escapeHtml(info.text)}</span>`;
    const stockTxt = d && d.amount != null ? ` · осталось ${d.amount}` : '';
    return `
      <div class="deck-buy">
        ${badge}${stockTxt ? `<span class="buy-stock">${stockTxt}</span>` : ''}
        <button class="primary buy-btn" data-action="deck-buy" data-deck-id="${deckPool.id}" ${info.buyable ? '' : 'disabled'}>
          ${info.members ? 'Купить (нужна подписка)' : 'Купить пак'}
        </button>
      </div>`;
  }

  function deckThumb(url) {
    if (!url) return '<span class="dcard-none">?</span>';
    if (/\.(webm|mp4)(\?|$)/i.test(url)) return `<video src="${escapeAttr(url)}" autoplay loop muted playsinline></video>`;
    return `<img src="${escapeAttr(url)}" alt="" loading="lazy">`;
  }

  function pendingPackSummary() {
    const pending = state.pendingPack;
    if (!pending?.cards?.length) return '';
    const selected = pending.cards.find(card => Number(card.id) === selectedPackCardId) || pending.cards[0];
    return `
      <section class="panel-card">
        <div class="section-head">
          <div><h3>${escapeHtml(pending.deckName || 'Открытый пак')}</h3><p>Пак открыт, выбор карты ожидает подтверждения.</p></div>
          <button data-action="pack-show">Показать выбор</button>
        </div>
        <div class="pending-summary">
          ${selected?.image ? `<img src="${escapeAttr(selected.image)}" alt="">` : '<span class="no-image">?</span>'}
          <div>
            <b>${escapeHtml(selected?.label || selected?.name || 'Карта')}</b>
            <span>${escapeHtml([selected?.subtitle || selected?.title, selected?.rankLabel || selected?.rank].filter(Boolean).join(' · '))}</span>
          </div>
          <strong>${pending.cards.length}</strong>
        </div>
      </section>
    `;
  }

  // Открытие пака с визуалом из battlepass (smbp-deck-modal). Промис возвращает выбранную карту.
  async function openSmbpPackModal() {
    const pending = state?.pendingPack;
    if (!pending?.cards?.length) return;
    const SMBP = window.SMBP;
    if (!SMBP || typeof SMBP.showDeckChoiceModal !== 'function') {
      // fallback на старую модалку helper
      dismissedPackKey = '';
      render(true);
      const fb = shadow.querySelector('[data-pack-overlay]');
      if (fb) return;
      return;
    }
    const cards = pending.cards.map(c => ({
      id: Number(c.id),
      canChoose: true,
      imageUrl: c.image || '',
      label: c.label || c.name || 'Карта',
      rankLabel: c.rankLabel || c.rank || '?',
      premiumSlot: Boolean(c.premium),
      subtitle: c.subtitle || c.title || '',
      titleName: c.title || ''
    }));
    try {
      const promise = SMBP.showDeckChoiceModal({
        cards,
        deckName: pending.deckName || 'Открытый пак',
        premiumAvailable: true
      });
      // Модалка добавляется в body; панель helper (в documentElement) с тем же z-index перекрыла бы её.
      // Переносим оверлей в documentElement последним — чтобы отрисовался поверх панели.
      const overlay = document.querySelector('.smbp-deck-overlay');
      if (overlay) document.documentElement.appendChild(overlay);
      const chosen = await promise;
      const cardId = Number(chosen?.id || 0);
      if (cardId) {
        selectedPackCardId = cardId;
        await sendAndRefresh('rh_choose_pack_card', { cardId });
      }
    } catch (_error) {
      // отменено — пак остаётся в ожидании, можно открыть выбор снова
    }
  }

  function packChoiceModal() {
    const pending = state?.pendingPack;
    const key = getPendingPackKey(pending);
    if (!pending?.cards?.length || !key || dismissedPackKey === key) return '';
    const selected = pending.cards.find(card => Number(card.id) === selectedPackCardId) || pending.cards[0];
    selectedPackCardId = Number(selected?.id || 0);
    return `
      <div class="deck-overlay" data-pack-overlay>
        <div class="deck-modal" role="dialog" aria-modal="true" aria-label="Выбор карты">
          <div class="deck-modal-head">
            <div>
              <strong>${escapeHtml(pending.deckName || 'Открытый пак')}</strong>
              <span>Выбери карту и подтверди получение. Карты с меткой Premium требуют подписку.</span>
            </div>
            <button class="modal-close" type="button" data-action="pack-close" aria-label="Закрыть">&times;</button>
          </div>
          <div class="deck-modal-body">
            <div class="deck-status">Доступно карт: ${pending.cards.length}</div>
            <div class="deck-grid">
              ${pending.cards.map(card => {
                const isSelected = Number(card.id) === selectedPackCardId;
                return `
                  <button class="deck-card ${isSelected ? 'is-selected' : ''} ${card.premium ? 'is-premium' : ''}" type="button" data-pack-card-id="${card.id}">
                    ${card.image ? `<img src="${escapeAttr(card.image)}" alt="${escapeAttr(card.label || card.name || 'Card')}">` : '<span class="deck-no-image">?</span>'}
                    <span class="deck-rank">${escapeHtml(card.rankLabel || card.rank || '?')}</span>
                    ${card.premium ? '<span class="deck-premium">Premium</span>' : ''}
                    <div class="deck-copy">
                      <strong>${escapeHtml(card.label || card.name || 'Карта')}</strong>
                      <span>${escapeHtml(card.subtitle || card.title || '')}</span>
                      <small>${escapeHtml(card.rankLabel || card.rank ? `Ранг ${card.rankLabel || card.rank}` : '')}</small>
                    </div>
                  </button>
                `;
              }).join('')}
            </div>
            <div class="deck-actions">
              <button type="button" data-action="pack-close">Позже</button>
              <button class="primary" type="button" data-action="pack-confirm" ${selectedPackCardId ? '' : 'disabled'}>Получить</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function cardResultModal() {
    const log = Array.isArray(state?.stats?.cardDropLog) ? state.stats.cardDropLog : [];
    const fresh = log.filter(card => Number(card?.time || 0) > dismissedDropTime);
    if (!fresh.length) return '';
    const farming = state?.running?.type === 'cards';
    const title = fresh.length === 1 ? 'Выпала карта' : `Выпало карт: ${fresh.length}`;
    const subtitle = farming
      ? 'Фарм продолжается — новые карты добавляются сюда'
      : 'Сигнал фарма зафиксирован';
    return `
      <div class="deck-overlay" data-drop-overlay>
        <div class="deck-modal result-modal" role="dialog" aria-modal="true" aria-label="Карты получены">
          <div class="deck-modal-head">
            <div>
              <strong>${escapeHtml(title)}</strong>
              <span>${escapeHtml(subtitle)}</span>
            </div>
            <button class="modal-close" type="button" data-action="drop-close" aria-label="Закрыть">&times;</button>
          </div>
          <div class="deck-modal-body">
            <div class="drop-grid" data-scroll-key="drop">
              ${fresh.slice().reverse().map(card => `
                <div class="drop-item">
                  <div class="drop-thumb">
                    ${card.image ? `<img src="${escapeAttr(card.image)}" alt="${escapeAttr(card.name || 'Card')}">` : '<span>?</span>'}
                    ${card.rank ? `<span class="drop-rank">${escapeHtml(card.rank)}</span>` : ''}
                  </div>
                  <div class="drop-meta">
                    <strong>${escapeHtml(card.name || 'Карта')}</strong>
                    <span>${escapeHtml(card.title || '')}</span>
                  </div>
                </div>
              `).join('')}
            </div>
            <div class="deck-actions">
              <button class="primary" type="button" data-action="drop-close">Готово</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function latestDropTime() {
    const log = state?.stats?.cardDropLog || [];
    return log.length ? Math.max(dismissedDropTime, ...log.map(card => Number(card.time || 0))) : Date.now();
  }

  function isVideoUrl(url) {
    return /\.(webm|mp4)(\?|$)/i.test(String(url || ''));
  }

  function premiumThumb(t) {
    const media = t.preview || t.image || '';
    if (media && isVideoUrl(media)) {
      return `<video class="thumb-media" src="${escapeAttr(media)}" autoplay muted loop playsinline></video>`;
    }
    if (media) return `<img class="thumb-media" src="${escapeAttr(media)}" alt="" loading="lazy">`;
    if (t.color) return `<span class="thumb-color" style="background:${escapeAttr(t.color)}"></span>`;
    return '<span>?</span>';
  }

  function premiumWornId(type) {
    const s = state.settings || {};
    return Number({
      theme: s.premiumPlusThemeId, wallpaper: s.premiumPlusBgId,
      avatar: s.premiumPlusAvatarId, frame: s.premiumPlusFrameId, emoji: 0
    }[type] || 0);
  }

  function premiumTab() {
    const s = state.settings || {};
    const enabled = s.premiumPlusEnabled === true;
    const cats = [['theme', 'Темы'], ['wallpaper', 'Обои'], ['avatar', 'Аватары'], ['frame', 'Рамки'], ['emoji', 'Эмодзи']];
    const worn = [
      s.premiumPlusThemeId ? `Тема: ${escapeHtml(s.premiumPlusThemeName)}` : '',
      s.premiumPlusBgId ? `Обои: ${escapeHtml(s.premiumPlusBgName)}` : '',
      s.premiumPlusAvatarId ? `Аватар: ${escapeHtml(s.premiumPlusAvatarName)}` : '',
      s.premiumPlusFrameId ? `Рамка: ${escapeHtml(s.premiumPlusFrameName)}` : ''
    ].filter(Boolean);
    const wornId = premiumWornId(premiumCategory);
    return `
      <section class="panel-card accent">
        <div class="section-head">
          <div><h3>Premium+</h3><p>Надевай темы, обои, аватары и рамки из магазина — визуально, только для тебя. Сервер и аккаунт не меняются.</p></div>
        </div>
        <label class="check"><input type="checkbox" data-setting="premiumPlusEnabled" ${enabled ? 'checked' : ''}> Включить Premium+</label>
        ${worn.length
          ? `<div class="worn-row"><span>${worn.join(' · ')}</span><button class="danger" data-action="remove-all-premium">Снять всё</button></div>`
          : '<div class="empty">Ничего не надето.</div>'}
      </section>
      <section class="panel-card">
        <div class="section-head"><div><h3>Скрытие и кастомизация</h3><p>Убирает баннеры и плашки визуально, только у тебя.</p></div></div>
        <label class="check"><input type="checkbox" data-setting="ppHidePromo" ${s.ppHidePromo ? 'checked' : ''}> Скрыть промо-баннер «чит-код» (главная)</label>
        <label class="check"><input type="checkbox" data-setting="ppHideRecommend" ${s.ppHideRecommend ? 'checked' : ''}> Скрыть «Рекомендации для вас» (главная)</label>
        <label class="check"><input type="checkbox" data-setting="ppHideAvatarPremium" ${s.ppHideAvatarPremium ? 'checked' : ''}> Скрыть «Активировать Premium» в меню аватарки</label>
        <label class="check"><input type="checkbox" data-setting="ppHideProfilePremium" ${s.ppHideProfilePremium ? 'checked' : ''}> Скрыть «Активировать Premium» на профиле</label>
        <label class="check"><input type="checkbox" data-setting="ppPseudoPremium" ${s.ppPseudoPremium ? 'checked' : ''}> Псевдо-премиум значок у своего ника</label>
      </section>
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Магазин</h3><p>${shopItems.length ? `Найдено: ${shopItems.length}. Нажми, чтобы надеть/снять.` : 'Выбери категорию и загрузи.'}</p></div>
          <button data-action="load-items">${shopItems.length ? 'Обновить' : 'Загрузить'}</button>
        </div>
        <div class="cat-row">
          ${cats.map(([id, label]) => `<button class="cat ${premiumCategory === id ? 'active' : ''}" type="button" data-premium-cat="${id}">${label}</button>`).join('')}
        </div>
        ${premiumCategory === 'emoji' ? '<div class="empty">Эмодзи-паки нельзя надеть визуально — только просмотр.</div>' : ''}
        ${shopItems.length ? `
          <div class="theme-grid">
            ${shopItems.map(t => `
              <button class="theme-card ${Number(t.id) === wornId ? 'is-worn' : ''}" type="button" data-item-id="${t.id}" data-item-type="${escapeAttr(t.type)}">
                <div class="theme-thumb">${premiumThumb(t)}</div>
                <span class="theme-name">${escapeHtml(t.name)}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}
      </section>
    `;
  }

  function applyPremiumCustomization() {
    const s = state?.settings || {};
    const on = s.premiumPlusEnabled === true;
    applyPremiumBg(on, s);
    applyPremiumAvatar(on, s);
    applyPremiumHides(s);
    applyPseudoPremium(s);
    ensurePremiumObserver();
  }

  function rhDeepestContaining(texts) {
    let best = null;
    for (const el of document.querySelectorAll('div,section,a,aside,button,li')) {
      const t = el.textContent || '';
      if (t.length > 600) continue;
      if (texts.every(x => t.includes(x))) {
        if (!best || best.contains(el)) best = el;
      }
    }
    return best;
  }

  function applyPremiumHides(s) {
    const rules = [
      ['ppHidePromo', () => rhDeepestContaining(['Твой чит-код', 'Подписаться']) || rhDeepestContaining(['Промокоды', 'Подписаться'])],
      ['ppHideRecommend', () => {
        const h = [...document.querySelectorAll('div,h1,h2,h3,span,p')].find(e => /^РЕКОМЕНДАЦИИ ДЛЯ ВАС/i.test((e.textContent || '').trim()) && (e.textContent || '').trim().length < 40);
        return h ? (h.closest('section') || h.parentElement?.parentElement?.parentElement) : null;
      }],
      ['ppHideAvatarPremium', () => rhDeepestContaining(['Активировать Premium', 'Больше возможностей'])],
      ['ppHideProfilePremium', () => rhDeepestContaining(['Активировать Premium', 'витрине']) || rhDeepestContaining(['размещать до'])]
    ];
    for (const [key, finder] of rules) {
      if (!s[key]) {
        document.querySelectorAll(`[data-rh-hide="${key}"]`).forEach(e => { e.style.display = ''; e.removeAttribute('data-rh-hide'); });
        continue;
      }
      const el = finder();
      if (el && el.getAttribute('data-rh-hide') !== key) {
        el.style.display = 'none';
        el.dataset.rhHide = key;
      }
    }
  }

  async function applyPseudoPremium(s) {
    if (!s.ppPseudoPremium) {
      document.querySelectorAll('.rh-pp-premium-badge').forEach(node => node.remove());
      document.querySelectorAll('[data-rh-pp-named]').forEach(e => e.removeAttribute('data-rh-pp-named'));
      return;
    }
    if (premiumUserName === null) {
      premiumUserName = '';
      try {
        const res = await fetch(location.origin + '/api/v2/users/current/', { credentials: 'include' });
        const json = await res.json();
        premiumUserName = String((json.content || json)?.username || '');
      } catch {}
    }
    if (!premiumUserName) return;
    for (const el of document.querySelectorAll('a,span,b,strong,h1,h2,h3')) {
      if (el.dataset.rhPpNamed || el.children.length) continue;
      if ((el.textContent || '').trim() === premiumUserName) {
        el.dataset.rhPpNamed = '1';
        const badge = document.createElement('span');
        badge.className = 'rh-pp-premium-badge';
        badge.style.cssText = 'display:inline-flex;vertical-align:middle;margin:0 0 2px 4px;width:16px;height:16px;border-radius:5px;background:linear-gradient(135deg,#4aa6ff,#2563eb);align-items:center;justify-content:center;box-shadow:0 1px 3px rgba(0,0,0,.3);flex:0 0 auto;';
        badge.title = 'Premium';
        badge.innerHTML = '<svg width="11" height="11" viewBox="0 0 24 24" fill="#fff"><path d="M12 2l2.9 6.3 6.9.7-5.2 4.6 1.5 6.8L12 17.7 5.9 20.4l1.5-6.8L2.2 9l6.9-.7z"/></svg>';
        el.insertAdjacentElement('afterend', badge);
      }
    }
  }

  function ensurePremiumObserver() {
    const s = state?.settings || {};
    const active = s.premiumPlusEnabled || s.ppHidePromo || s.ppHideRecommend || s.ppHideAvatarPremium || s.ppHideProfilePremium || s.ppPseudoPremium;
    if (!active) {
      if (premiumObserver) { premiumObserver.disconnect(); premiumObserver = null; }
      return;
    }
    if (premiumObserver) return;
    let timer = null;
    premiumObserver = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const cur = state?.settings || {};
        applyPremiumHides(cur);
        applyPseudoPremium(cur);
        applyPremiumAvatar(cur.premiumPlusEnabled === true, cur);
      }, 350);
    });
    premiumObserver.observe(document.body, { childList: true, subtree: true });
  }

  function applyPremiumBg(on, s) {
    const styleId = 'rh-premium-plus-theme';
    let el = document.getElementById(styleId);
    let vid = document.getElementById('rh-pp-bg-video');
    const themeCss = on ? (s.premiumPlusThemeCss || '') : '';
    const wallpaper = on ? (s.premiumPlusBgImage || '') : '';
    if (!on || (!themeCss && !wallpaper)) {
      if (el) el.remove();
      if (vid) vid.remove();
      document.querySelectorAll('.rh-pp-bg').forEach(node => node.classList.remove('rh-pp-bg'));
      return;
    }
    const videoWallpaper = wallpaper && isVideoUrl(wallpaper);
    // ReManga only paints the background on `.cs-layout-root::before` (added for theme
    // owners). Recreate it: mark the layout root, paint a fixed background behind the
    // (theme-made semi-transparent) UI, and clear the opaque root background. Video
    // wallpapers can't be a CSS background-image, so they use a <video> element.
    const bgValue = (wallpaper && !videoWallpaper) ? `url("${wallpaper.replace(/"/g, '\\"')}")` : 'var(--background-no-blur)';
    const supplement = `
html, body { background-color: transparent !important; }
.rh-pp-bg { background-color: transparent !important; position: relative; }
.rh-pp-bg::before {
  content: ""; position: fixed; inset: 0; width: 100%; height: 100vh;
  background-image: ${bgValue};
  background-size: cover; background-position: center; background-attachment: fixed;
  z-index: -1; pointer-events: none;
}`;
    const css = themeCss + supplement;
    if (!el) {
      el = document.createElement('style');
      el.id = styleId;
      (document.head || document.documentElement).appendChild(el);
    }
    if (el.textContent !== css) el.textContent = css;
    const root = document.querySelector('div.bg-background') || document.body;
    if (root && !root.classList.contains('rh-pp-bg')) root.classList.add('rh-pp-bg');
    if (videoWallpaper) {
      if (!vid) {
        vid = document.createElement('video');
        vid.id = 'rh-pp-bg-video';
        vid.autoplay = true; vid.loop = true; vid.muted = true; vid.defaultMuted = true;
        vid.setAttribute('muted', ''); vid.setAttribute('playsinline', '');
        vid.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover;z-index:-1;pointer-events:none;';
        document.body.appendChild(vid);
      }
      if (vid.src !== wallpaper) { vid.src = wallpaper; if (vid.play) vid.play().catch(() => {}); }
    } else if (vid) {
      vid.remove();
    }
  }

  async function applyPremiumAvatar(on, s) {
    const wantAvatar = on ? (s.premiumPlusAvatarImage || '') : '';
    const wantFrame = on ? (s.premiumPlusFrameImage || '') : '';
    if (!wantAvatar && !wantFrame) {
      document.querySelectorAll('img[data-rh-pp-avatar]').forEach(img => {
        if (img.dataset.rhPpOrig) img.src = img.dataset.rhPpOrig;
        img.removeAttribute('data-rh-pp-avatar');
        img.removeAttribute('data-rh-pp-orig');
      });
      document.querySelectorAll('.rh-pp-frame').forEach(node => node.remove());
      return;
    }
    if (premiumUserAvatar === null) {
      premiumUserAvatar = '';
      try {
        const res = await fetch(location.origin + '/api/v2/users/current/', { credentials: 'include' });
        const json = await res.json();
        const c = json.content || json;
        const av = c.avatar?.high || c.avatar?.mid || '';
        premiumUserAvatar = av ? (/^https?:/.test(av) ? av : location.origin + (av.startsWith('/') ? av : '/media/' + av)) : '';
      } catch {}
    }
    if (!premiumUserAvatar) return;
    const mineFile = premiumUserAvatar.split('/').pop();
    // detect & mark the user's own avatar images
    for (const img of document.querySelectorAll('img:not([data-rh-pp-avatar])')) {
      const src = img.currentSrc || img.src || '';
      if (src && (src === premiumUserAvatar || (mineFile && src.includes(mineFile)))) {
        img.dataset.rhPpOrig = img.src;
        img.dataset.rhPpAvatar = '1';
      }
    }
    // apply chosen avatar src (or restore) + frame overlay to all marked images
    for (const img of document.querySelectorAll('img[data-rh-pp-avatar]')) {
      const target = wantAvatar || img.dataset.rhPpOrig || img.src;
      if (img.src !== target) img.src = target;
      attachPremiumFrame(img, wantFrame);
    }
  }

  function attachPremiumFrame(img, frameUrl) {
    const parent = img.parentElement;
    if (!parent) return;
    let frame = parent.querySelector(':scope > .rh-pp-frame');
    if (!frameUrl) {
      if (frame) frame.remove();
      return;
    }
    if (getComputedStyle(parent).position === 'static') parent.style.position = 'relative';
    if (!frame) {
      frame = document.createElement('img');
      frame.className = 'rh-pp-frame';
      frame.style.cssText = 'position:absolute;inset:-16%;width:132%;height:132%;pointer-events:none;z-index:5;object-fit:contain;';
      parent.appendChild(frame);
    }
    if (frame.src !== frameUrl) frame.src = frameUrl;
  }

  function settingsTab() {
    const settings = state.settings;
    return `
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Источник глав</h3><p>Жанры и теги можно писать названиями или ID через запятую либо с новой строки.</p></div>
        </div>
        <label class="field">
          <span>Жанры</span>
          <textarea data-setting="genres" rows="3" placeholder="фэнтези, боевик">${escapeHtml(settings.genres || '')}</textarea>
        </label>
        <label class="field">
          <span>Категории / теги</span>
          <textarea data-setting="categories" rows="3" placeholder="самураи, ниндзя">${escapeHtml(settings.categories || '')}</textarea>
        </label>
        <label class="field">
          <span>Ручной список тайтлов или ссылок</span>
          <textarea data-setting="titleDirs" rows="4" placeholder="solo-leveling_">${escapeHtml(settings.titleDirs || '')}</textarea>
        </label>
        <label class="field">
          <span>Закладка со страницы</span>
          <textarea data-setting="pageTitleDirs" rows="4">${escapeHtml(settings.pageTitleDirs || '')}</textarea>
        </label>
      </section>
      <section class="panel-card">
        <div class="section-head">
          <div><h3>Фильтры и скорость</h3><p>Для фарма лучше брать длинные тайтлы с большим запасом непрочитанных глав.</p></div>
        </div>
        <div class="grid two">
          ${numberInput('catalogPages', 'Страниц каталога', settings.catalogPages, 1)}
          ${numberInput('minChapters', 'Глав от', settings.minChapters, 0)}
          ${numberInput('maxChapters', 'Глав до', settings.maxChapters, 0)}
          ${selectInput('ordering', 'Сортировка', settings.ordering, [
            ['-chapter_date', 'Новые главы'],
            ['-count_chapters', 'Больше глав'],
            ['-score', 'Рейтинг'],
            ['-views', 'Просмотры']
          ])}
          ${numberInput('chapterDelayMs', 'Пауза между главами, мс', settings.chapterDelayMs, 100)}
          ${numberInput('readerWaitMs', 'Ожидание страницы, мс', settings.readerWaitMs, 400)}
          ${selectInput('readerSimulationMode', 'Имитация чтения', settings.readerSimulationMode, [
            ['turbo', 'Турбо'],
            ['fast', 'Быстрая'],
            ['balanced', 'Сбалансированная'],
            ['natural', 'Плавная']
          ])}
        </div>
        <label class="check"><input type="checkbox" data-setting="skipLocked" ${settings.skipLocked ? 'checked' : ''}> Пропускать платные главы</label>
        <label class="check"><input type="checkbox" data-setting="backgroundReader" ${settings.backgroundReader !== false ? 'checked' : ''}> Использовать отдельную фоновую вкладку для фарма</label>
        <label class="check"><input type="checkbox" data-setting="openChapterPages" ${settings.openChapterPages ? 'checked' : ''}> Открывать страницу главы перед API-чтением</label>
      </section>
    `;
  }

  function numberInput(name, label, value, min) {
    return `
      <label class="field">
        <span>${escapeHtml(label)}</span>
        <input type="number" min="${min}" data-setting="${name}" value="${escapeAttr(value ?? '')}">
      </label>
    `;
  }

  function selectInput(name, label, value, options) {
    return `
      <label class="field">
        <span>${escapeHtml(label)}</span>
        <select data-setting="${name}">
          ${options.map(([id, text]) => `<option value="${id}" ${String(value) === String(id) ? 'selected' : ''}>${escapeHtml(text)}</option>`).join('')}
        </select>
      </label>
    `;
  }

  function applyPanelPos(left, top) {
    const shell = shadow && shadow.querySelector('.shell');
    if (!shell) return;
    const w = shell.offsetWidth || 600;
    const clampedLeft = Math.min(Math.max(left, 120 - w), window.innerWidth - 120);
    const clampedTop = Math.min(Math.max(top, 0), window.innerHeight - 44);
    panelPos = { left: clampedLeft, top: clampedTop };
    shell.style.transform = 'none';
    shell.style.left = clampedLeft + 'px';
    shell.style.top = clampedTop + 'px';
  }

  function startPanelDrag(event) {
    if (event.button !== 0) return;
    if (event.target.closest('button, input, textarea, select, a, [data-action], [data-tab], [data-bp-sub], [data-setting], [data-murim-toggle], [data-murim-sub], label')) return;
    const shell = shadow && shadow.querySelector('.shell');
    if (!shell) return;
    event.preventDefault();
    const rect = shell.getBoundingClientRect();
    const baseLeft = rect.left, baseTop = rect.top;
    const startX = event.clientX, startY = event.clientY;
    applyPanelPos(baseLeft, baseTop);
    const onMove = (ev) => applyPanelPos(baseLeft + (ev.clientX - startX), baseTop + (ev.clientY - startY));
    const onUp = () => {
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('mouseup', onUp, true);
    };
    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('mouseup', onUp, true);
  }

  function bindEvents() {
    shadow.querySelector('[data-action="toggle"]')?.addEventListener('click', () => {
      panelOpen = !panelOpen;
      render(true);
    });

    for (const handle of [shadow.querySelector('.workspace-head'), shadow.querySelector('.brand')]) {
      if (handle) handle.addEventListener('mousedown', startPanelDrag);
    }

    for (const button of shadow.querySelectorAll('[data-tab]')) {
      button.addEventListener('click', async () => {
        captureScroll();
        localTab = button.dataset.tab;
        await send('rh_set_active_tab', { tab: localTab }).catch(showError);
        render(false);
        if (localTab === 'chapters') refreshLightningStatus();
        if (localTab === 'likes') refreshLikeStatus();
        if (localTab === 'murim') loadMurim().then(() => render(true)).catch(showError);
      });
    }

    for (const button of shadow.querySelectorAll('[data-cards-sub]')) {
      button.addEventListener('click', () => {
        captureScroll();
        cardsSubTab = button.dataset.cardsSub;
        render(false);
      });
    }

    for (const button of shadow.querySelectorAll('[data-merge-items]')) {
      button.addEventListener('click', () => mergeGroupAction(button).catch(showError));
    }

    for (const control of shadow.querySelectorAll('[data-setting]')) {
      const handler = debounce(async () => {
        const name = control.dataset.setting;
        const value = control.type === 'checkbox' ? control.checked : control.value;
        await send('rh_save_settings', { settings: { [name]: value, siteOrigin: location.origin } }).catch(showError);
        scheduleRefresh();
      }, control.tagName === 'TEXTAREA' ? 450 : 80);
      control.addEventListener('input', handler);
      control.addEventListener('change', handler);
      if (control.tagName === 'BUTTON') {
        control.addEventListener('click', async () => {
          await send('rh_save_settings', {
            settings: { [control.dataset.setting]: control.dataset.value, siteOrigin: location.origin }
          }).catch(showError);
          scheduleRefresh();
        });
      }
    }

    bindAction('collect', () => sendAndRefresh('rh_collect_page_titles'));
    bindAction('read', () => sendAndRefresh('rh_start_reading'));
    bindAction('run-lightning', () => runLightningAction('all'));
    bindAction('run-comments', () => runLightningAction('comments'));
    bindAction('run-chapters', () => runLightningAction('chapters'));
    bindAction('norma-lock-set', () => sendAndRefresh('rh_set_norma_lock', { locked: true }));
    bindAction('norma-unlock', () => sendAndRefresh('rh_set_norma_lock', { locked: false }));

    for (const button of shadow.querySelectorAll('[data-bp-sub]')) {
      button.addEventListener('click', () => {
        if (bpSubTab === button.dataset.bpSub) return;
        bpSubTab = button.dataset.bpSub;
        for (const b of shadow.querySelectorAll('[data-bp-sub]')) b.classList.toggle('active', b.dataset.bpSub === bpSubTab);
        mountBattlepass().catch(showError);
      });
    }
    bindAction('run-likes', () => runLikesAction());
    bindAction('clear-like-history', async () => { await send('rh_clear_like_history').catch(() => {}); await refreshLikeStatus(); });
    bindAction('apply-promo', () => handleApplyPromo());
    bindAction('check-tg-codes', () => checkTelegramCodesRM());
    bindAction('clear-promo-history', async () => { promoHistory = []; savePromoHistory(); promoResult = null; render(true); });
    // Мурим (эвент карточных боёв)
    bindAction('murim-all', () => runMurim(murimRunAll));
    bindAction('murim-refresh', async () => { await loadMurim(); render(true); });
    bindAction('murim-stop', async () => { murimStop = true; murimLogMsg('Остановка…'); });
    bindAction('murim-raid-all', () => runMurim(murimAutoRaid));
    bindAction('murim-read', () => runMurim(async () => { await murimReadChapters(); await murimClaimDaily(); }));
    bindAction('murim-daily', () => runMurim(murimClaimDaily));
    bindAction('murim-pvp', () => runMurim(murimAutoPvp));
    bindAction('murim-squad', () => runMurim(async () => { const c = await murimAutoSquad(); murimLogMsg(`Отряд: добавлено карт ${c}.`); }));
    bindAction('murim-clear-log', async () => { murimLog = []; render(true); });
    for (const button of shadow.querySelectorAll('[data-murim-sub]')) {
      button.addEventListener('click', () => { captureScroll(); murimSubTab = button.dataset.murimSub; render(false); });
    }
    for (const button of shadow.querySelectorAll('[data-murim-raid]')) {
      button.addEventListener('click', () => runMurim(async () => {
        const id = button.dataset.murimRaid;
        const res = await murimApi(`locations/${id}/raid/`, { method: 'POST', body: {} });
        murimLogMsg(res.status === 'won' ? `⚔ Локация ${id}: победа +${res.event_points_earned || 0} оч` : `⚔ Локация ${id}: ${res.status || 'проигрыш'}`);
      }).catch(showError));
    }
    // Свитчи авто (Авто-рейд / Авто-PvP) — сами включают/выключают периодический прогон.
    // Нажал свитч → сохраняем настройку, синхронизируем флаг для SW, заводим таймер и сразу гоняем.
    for (const el of shadow.querySelectorAll('[data-murim-toggle]')) {
      el.addEventListener('change', () => {
        const key = el.dataset.murimToggle;                       // 'murimRaidAuto' | 'murimPvp'
        const on = el.checked;
        state.settings[key] = on;                                 // оптимистично, чтобы murimAnyAuto/циклы видели сразу
        send('rh_save_settings', { settings: { [key]: on, siteOrigin: location.origin } }).catch(showError);
        murimSyncAuto(on ? key : null);                           // включили → сразу запуск нужного; иначе завод/стоп таймеров
        render(true);
      });
    }
    const promoInputEl = shadow.querySelector('[data-promo-input]');
    if (promoInputEl) {
      promoInputEl.addEventListener('input', () => { promoInput = promoInputEl.value; });
      promoInputEl.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); handleApplyPromo().catch(showError); } });
    }
    bindAction('load-items', () => loadShopItems(premiumCategory));
    bindAction('remove-all-premium', () => removeAllPremium());
    bindAction('farm', () => sendAndRefresh('rh_start_card_farm'));
    bindAction('farm-until-card', () => sendAndRefresh('rh_start_card_farm_until_card'));
    bindAction('scan-inventory', () => sendAndRefresh('rh_scan_card_inventory'));
    bindAction('scan-full-inventory', () => sendAndRefresh('rh_scan_full_inventory'));
    bindAction('stop', () => sendAndRefresh('rh_stop'));
    bindAction('packs-refresh', () => sendAndRefresh('rh_list_packs'));
    bindAction('pack-open', async () => {
      await sendAndRefresh('rh_open_pack', { deckId: state.settings.selectedDeckId });
      await openSmbpPackModal();
    });
    bindAction('pack-show', () => openSmbpPackModal());
    bindAction('pack-close', async () => {
      dismissedPackKey = getPendingPackKey(state?.pendingPack);
      render(true);
    });
    bindAction('pack-confirm', () => sendAndRefresh('rh_choose_pack_card', { cardId: selectedPackCardId }));
    bindAction('decks-load', async () => {
      const res = await send('rh_list_shop_decks').catch(() => null);
      shopDecks = res?.decks || [];
      if (!viewDeckId && shopDecks[0]) viewDeckId = String(shopDecks[0].id);
      render(true);
    });
    bindAction('deck-pool', async () => {
      const id = viewDeckId || shopDecks[0]?.id;
      if (!id) return;
      deckPool = null; render(true);
      deckPool = await send('rh_deck_pool', { deckId: id }).catch(() => null);
      render(true);
    });
    for (const sel of shadow.querySelectorAll('[data-deck-view]')) {
      sel.addEventListener('change', () => { viewDeckId = sel.value; });
    }
    bindAction('deck-buy', () => {
      const id = deckPool?.id || viewDeckId;
      if (id) window.open(`${location.origin}/deck/${id}/open`, '_blank', 'noopener');
    });
    bindAction('drop-close', async () => {
      dismissedDropTime = latestDropTime();
      render(true);
    });

    for (const button of shadow.querySelectorAll('[data-pack-card-id]')) {
      button.addEventListener('click', () => {
        selectedPackCardId = Number(button.dataset.packCardId || 0);
        render(true);
      });
    }

    for (const button of shadow.querySelectorAll('[data-premium-cat]')) {
      button.addEventListener('click', () => {
        premiumCategory = button.dataset.premiumCat;
        shopItems = [];
        render(true);
        if (premiumCategory !== 'emoji') loadShopItems(premiumCategory);
      });
    }

    for (const button of shadow.querySelectorAll('[data-item-id]')) {
      button.addEventListener('click', () => {
        const type = button.dataset.itemType;
        const id = Number(button.dataset.itemId);
        wearItem(type, premiumWornId(type) === id ? 0 : id);
      });
    }

    const packOverlay = shadow.querySelector('[data-pack-overlay]');
    packOverlay?.addEventListener('click', event => {
      if (event.target === packOverlay) {
        dismissedPackKey = getPendingPackKey(state?.pendingPack);
        render(true);
      }
    });

    const dropOverlay = shadow.querySelector('[data-drop-overlay]');
    dropOverlay?.addEventListener('click', event => {
      if (event.target === dropOverlay) {
        dismissedDropTime = latestDropTime();
        render(true);
      }
    });

    const scrollArea = shadow.querySelector('[data-scroll-lock]');
    scrollArea?.addEventListener('scroll', () => {
      scrollMemory[localTab] = scrollArea.scrollTop;
    }, { passive: true });
    scrollArea?.addEventListener('wheel', event => {
      event.stopPropagation();
    }, { passive: true });
  }

  function bindAction(action, handler) {
    for (const element of shadow.querySelectorAll(`[data-action="${action}"]`)) {
      element.addEventListener('click', () => handler().catch(showError));
    }
  }

  async function sendAndRefresh(action, payload = {}) {
    captureScroll();
    state = await send(action, payload);
    render(true);
  }

  async function mergeGroupAction(button) {
    const ids = String(button.dataset.mergeItems || '').split(',').map(s => Number(s.trim())).filter(Boolean);
    if (ids.length !== 2) { showError('Для прокачки нужно ровно 2 карты.'); return; }
    if (!confirm('Прокачать 2 карты этого произведения и ранга?\nНеобратимо: 2 карты превратятся в 1 на ранг выше.')) return;
    captureScroll();
    mergingKey = String(button.dataset.mergeKey || '');
    render(true);
    try {
      state = await send('rh_merge_cards', { itemIds: ids, type: 1 });
    } finally {
      mergingKey = '';
    }
    render(true);
  }

  async function runLightningAction(mode) {
    captureScroll();
    state = await send('rh_run_lightning', { mode });
    render(true);
    refreshLightningStatus();
  }

  async function refreshLightningStatus() {
    try {
      lightningStatus = await send('rh_lightning_status');
      // Периодический фон: сохраняем скролл и не дёргаем рендер во время ввода.
      if (localTab === 'chapters' && !isInteracting()) render(true);
    } catch (error) {
      showError(error);
    }
  }

  async function runLikesAction() {
    captureScroll();
    state = await send('rh_run_likes');
    render(true);
    refreshLikeStatus();
  }

  async function refreshLikeStatus() {
    try {
      likeStatus = await send('rh_like_status');
      // Периодический фон: сохраняем скролл и не дёргаем рендер во время ввода.
      if (localTab === 'likes' && !isInteracting()) render(true);
    } catch (error) {
      showError(error);
    }
  }

  async function loadShopItems(type) {
    try {
      const data = await send('rh_list_shop_items', { type, pages: 4 });
      shopItems = Array.isArray(data?.items) ? data.items : [];
      render(true);
    } catch (error) {
      showError(error);
    }
  }

  async function wearItem(type, id) {
    try {
      state = await send('rh_set_premium_item', { type, id });
      applyPremiumCustomization();
      render(true);
    } catch (error) {
      showError(error);
    }
  }

  async function removeAllPremium() {
    try {
      for (const type of ['theme', 'wallpaper', 'avatar', 'frame']) {
        state = await send('rh_set_premium_item', { type, id: 0 });
      }
      applyPremiumCustomization();
      render(true);
    } catch (error) {
      showError(error);
    }
  }

  function captureScroll() {
    const scroll = shadow?.querySelector('.main-scroll');
    if (scroll) scrollMemory[localTab] = scroll.scrollTop;
  }

  function showError(error) {
    console.warn('[SailorM Helper]', error);
  }

  function debounce(fn, delay) {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  }

  function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, Math.max(0, Number(ms) || 0)));
  }

  function formatTime(time) {
    if (!time) return '';
    return new Date(time).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  }

  function getHostLabel() {
    const h = (location.hostname || '').toLowerCase();
    if (h.includes('xn--')) return 'реманга.орг';
    return h.replace(/^www\./, '') || 'remanga.org';
  }

  function escapeHtml(value) {
    return String(value ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function escapeAttr(value) {
    return escapeHtml(value);
  }

  function styles() {
    return `
      :host { all: initial; color-scheme: dark; font-family: "Exo 2", "Segoe UI", system-ui, Arial, sans-serif; }
      * { box-sizing: border-box; }
      .launcher {
        position: fixed;
        right: 22px;
        bottom: 22px;
        z-index: 2147483647;
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 12px 14px;
        border: 1px solid rgba(59, 130, 246, .45);
        border-radius: 14px;
        color: #fafafa;
        background: #18191e;
        box-shadow: 0 18px 60px rgba(0,0,0,.45);
        cursor: pointer;
      }
      .shell {
        position: fixed;
        z-index: 2147483647;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        width: min(1080px, calc(100vw - 40px));
        height: min(800px, calc(100vh - 40px));
        display: grid;
        grid-template-columns: 246px minmax(0, 1fr);
        overflow: hidden;
        border: 1px solid rgba(59, 130, 246, .5);
        border-radius: 18px;
        background: #16171c;
        box-shadow: 0 30px 100px rgba(0,0,0,.58), 0 0 26px rgba(59, 130, 246, .13);
        font-size: 13px;
        line-height: 1.45;
      }
      .sidebar {
        min-height: 0;
        overflow: auto;
        border-right: 1px solid #27272a;
        background: #131416;
        padding: 14px;
      }
      .brand {
        display: grid;
        grid-template-columns: 42px 1fr 32px;
        gap: 10px;
        align-items: center;
        padding-bottom: 18px;
        border-bottom: 1px solid #27272a;
      }
      .brand-mark {
        width: 42px;
        height: 42px;
        display: grid;
        place-items: center;
        border-radius: 12px;
        overflow: hidden;
      }
      .sm-logo { display: block; }
      .launcher .sm-logo { filter: drop-shadow(0 2px 6px rgba(37,99,235,.45)); }
      .brand b, h2, h3 { color: #fafafa; margin: 0; font-weight: 800; }
      .brand span, p, small, .field span, .stat-box span, .stat-box small, .signal span, .source-preview {
        color: rgba(255,255,255,.6);
      }
      .close {
        width: 32px;
        height: 32px;
        padding: 0;
        border-radius: 10px;
      }
      .side-group { margin-top: 18px; }
      .side-label {
        display: block;
        margin: 0 0 8px 4px;
        color: #7f8ca2;
        font-size: 11px;
        font-weight: 900;
        text-transform: uppercase;
      }
      .sub-status {
        display: flex; align-items: center; gap: 7px;
        margin: 0 0 12px; padding: 7px 10px; border-radius: 10px;
        font-size: 12px; font-weight: 700;
        background: rgba(255,255,255,.04); border: 1px solid #27272a; color: #cdd6e6;
      }
      .sub-status .dot { width: 8px; height: 8px; border-radius: 50%; background: #6b7280; flex: 0 0 auto; }
      .sub-status.on { background: rgba(35,197,82,.12); border-color: rgba(35,197,82,.35); color: #bbf7d0; }
      .sub-status.on .dot { background: #23c552; }
      .sub-status.off { background: rgba(239,68,68,.1); border-color: rgba(239,68,68,.32); color: #fca5a5; }
      .sub-status.off .dot { background: #ef4444; }
      .side-tab {
        width: 100%;
        display: grid;
        grid-template-columns: 34px 1fr;
        gap: 10px;
        align-items: center;
        margin-bottom: 8px;
        padding: 10px;
        text-align: left;
        border-radius: 12px;
        border: 1px solid transparent;
        background: transparent;
      }
      .side-tab span {
        width: 34px;
        height: 34px;
        display: grid;
        place-items: center;
        border-radius: 10px;
        color: #c7ccd6;
        background: rgba(255, 255, 255, .06);
        font-weight: 900;
      }
      .side-tab b { display: block; color: #fafafa; }
      .side-tab small { display: block; }
      .side-tab:hover { background: rgba(255,255,255,.04); }
      .side-tab.active {
        border-color: rgba(59, 130, 246, .45);
        background: rgba(59, 130, 246, .14);
      }
      .side-tab.active span { color: #fafafa; background: #3b82f6; }
      .workspace {
        min-width: 0;
        min-height: 0;
        overflow: hidden;
        display: grid;
        grid-template-rows: auto 1fr;
      }
      .workspace-head {
        min-height: 72px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 16px;
        padding: 16px 24px;
        border-bottom: 1px solid #27272a;
        cursor: move;
        user-select: none;
      }
      .brand { cursor: move; user-select: none; }
      .brand .close { cursor: pointer; }
      .workspace-head h2, .workspace-head p { cursor: move; }
      .workspace-head p { margin: 3px 0 0; }
      .run-pill {
        padding: 8px 12px;
        border-radius: 999px;
        border: 1px solid rgba(59, 130, 246, .35);
        color: #e8f0ff;
        background: rgba(56, 88, 116, .25);
        font-weight: 900;
        white-space: nowrap;
      }
      .main-scroll {
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        padding: 20px 24px 26px;
      }
      button, input, textarea, select {
        font: inherit;
        color: #fafafa;
        border: 1px solid #2f2f33;
        background: rgba(255,255,255,.05);
        border-radius: 12px;
        outline: none;
      }
      button { padding: 9px 12px; cursor: pointer; font-weight: 700; }
      button:hover { border-color: rgba(59, 130, 246, .5); background: rgba(59, 130, 246, .1); }
      .primary {
        background: #3b82f6;
        border-color: #3b82f6;
        color: #fff;
      }
      .primary:hover { background: #2f6fe0; border-color: #2f6fe0; }
      .danger { color: #fca5a5; border-color: rgba(239, 68, 68, .4); background: rgba(239, 68, 68, .08); }
      .danger:hover { border-color: rgba(239, 68, 68, .65); background: rgba(239, 68, 68, .14); }
      .overview {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 12px;
        margin-bottom: 14px;
      }
      .stat-box, .panel-card, .now {
        border: 1px solid #27272a;
        border-radius: 16px;
        background: #1a1b20;
      }
      .stat-box { padding: 13px; min-height: 94px; }
      .stat-box b { display: block; margin: 6px 0 3px; color: #fafafa; font-size: 24px; font-weight: 800; }
      .now {
        display: flex;
        justify-content: space-between;
        gap: 14px;
        padding: 12px 14px;
        margin-bottom: 14px;
      }
      .now b { color: #f7f9ff; }
      .now span { color: #aab5c7; }
      .panel-card {
        padding: 16px;
        margin-bottom: 14px;
      }
      .panel-card.accent {
        background: #1e1f26;
        border-color: rgba(59, 130, 246, .28);
      }
      .section-head {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 14px;
        margin-bottom: 14px;
      }
      .section-head p { margin: 4px 0 0; }
      .like-hist-list { display: flex; flex-direction: column; gap: 3px; max-height: 360px; overflow-y: auto; }
      .like-hist-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 8px 11px; border-radius: 9px; text-decoration: none; color: inherit; background: #1a1b20; border: 1px solid #27272a; }
      .like-hist-row:hover { border-color: rgba(59,130,246,.45); background: #1e1f26; }
      .like-hist-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
      .like-hist-title { font-weight: 600; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 360px; }
      .like-hist-ch { font-size: 11px; color: rgba(255,255,255,.55); }
      .like-hist-time { font-size: 11px; color: rgba(255,255,255,.4); flex: 0 0 auto; white-space: nowrap; }
      .promo-input-row { display: flex; gap: 8px; margin-top: 12px; }
      .promo-input { flex: 1 1 auto; min-width: 0; padding: 9px 12px; border-radius: 9px; background: #16171c; border: 1px solid #27272a; color: #fff; font: inherit; text-transform: uppercase; letter-spacing: .04em; }
      .promo-input:focus { outline: none; border-color: rgba(59,130,246,.6); }
      .promo-input:disabled { opacity: .6; }
      .promo-result { margin-top: 12px; padding: 11px 13px; border-radius: 10px; font-size: 13px; line-height: 1.4; border: 1px solid #27272a; background: #1a1b20; }
      .promo-result.ok { border-color: rgba(34,197,94,.5); background: rgba(34,197,94,.12); color: #86efac; }
      .promo-result.info { border-color: rgba(59,130,246,.45); background: rgba(59,130,246,.12); color: #93c5fd; }
      .promo-result.err { border-color: rgba(239,68,68,.5); background: rgba(239,68,68,.12); color: #fca5a5; }
      .promo-hist-list { display: flex; flex-direction: column; gap: 3px; max-height: 360px; overflow-y: auto; }
      .promo-hist-row { display: flex; align-items: center; gap: 10px; padding: 8px 11px; border-radius: 9px; background: #1a1b20; border: 1px solid #27272a; }
      .promo-hist-row.ok { border-color: rgba(34,197,94,.35); }
      .promo-hist-row.err { border-color: rgba(239,68,68,.3); }
      .promo-hist-code { font-weight: 700; font-size: 13px; letter-spacing: .03em; flex: 0 0 auto; }
      .promo-hist-msg { font-size: 12px; color: rgba(255,255,255,.6); flex: 1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .promo-hist-time { font-size: 11px; color: rgba(255,255,255,.4); flex: 0 0 auto; white-space: nowrap; }
      .mstats { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
      .mstat { display: flex; flex-direction: column; gap: 2px; padding: 9px 11px; border-radius: 9px; background: #16171c; border: 1px solid #27272a; }
      .mstat span { font-size: 11px; color: rgba(255,255,255,.5); }
      .mstat b { font-size: 16px; font-weight: 700; }
      .mstat small { font-size: 10px; color: rgba(255,255,255,.4); }
      .mlist { display: flex; flex-direction: column; gap: 3px; max-height: 340px; overflow-y: auto; margin-top: 4px; }
      .mrow { display: flex; align-items: center; gap: 8px; padding: 7px 10px; border-radius: 8px; background: #1a1b20; border: 1px solid #27272a; font-size: 12px; }
      .mrow.ok { border-color: rgba(34,197,94,.35); }
      .mrow.info { border-color: rgba(59,130,246,.35); }
      .mrow.err { opacity: .55; }
      .mrow-name { font-weight: 600; flex: 1 1 auto; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .mrow-meta { font-size: 11px; color: rgba(255,255,255,.55); flex: 0 0 auto; white-space: nowrap; }
      .mrow-tag { font-size: 10px; color: rgba(255,255,255,.4); flex: 0 0 auto; min-width: 46px; text-align: right; }
      .mslots { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 10px; }
      .mslot { aspect-ratio: 3/4; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 3px; border-radius: 8px; background: #16171c; border: 1px dashed #34343a; color: rgba(255,255,255,.4); font-size: 12px; padding: 4px; }
      .mslot.filled { border-style: solid; border-color: rgba(59,130,246,.55); background: rgba(59,130,246,.1); }
      .mslot-pos { font-size: 10px; color: rgba(255,255,255,.4); }
      .mslot-pw { font-size: 14px; font-weight: 700; color: #fcd34d; }
      .mslot-sub { font-size: 10px; color: rgba(255,255,255,.6); }
      .mslot-empty { font-size: 11px; color: rgba(255,255,255,.3); }
      .mlog-row { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 6px 10px; border-radius: 7px; background: #1a1b20; border: 1px solid #27272a; font-size: 12px; }
      .mlog-row small { font-size: 10px; color: rgba(255,255,255,.4); flex: 0 0 auto; }
      .mmode { display: flex; align-items: center; gap: 8px; margin: 8px 0 2px; font-size: 12px; }
      .mmode span { color: rgba(255,255,255,.6); flex: 0 0 auto; }
      .mmode select { flex: 1 1 auto; min-width: 0; padding: 6px 9px; border-radius: 8px; background: #16171c; border: 1px solid #27272a; color: #fff; font: inherit; font-size: 12px; }
      .mmode select:focus { outline: none; border-color: rgba(59,130,246,.6); }
      .mswitch { display: inline-flex; align-items: center; gap: 9px; cursor: pointer; user-select: none; font-size: 12px; margin: 10px 0 2px; padding: 7px 11px; border-radius: 9px; background: #16171c; border: 1px solid #27272a; }
      .mswitch .mswitch-track { width: 36px; height: 20px; border-radius: 999px; background: #3a3a42; position: relative; transition: background .15s; flex: 0 0 auto; }
      .mswitch .mswitch-track::after { content: ''; position: absolute; top: 2px; left: 2px; width: 16px; height: 16px; border-radius: 50%; background: #fff; transition: transform .15s; }
      .mswitch.on { border-color: rgba(59,130,246,.5); }
      .mswitch.on .mswitch-track { background: #3b82f6; }
      .mswitch.on .mswitch-track::after { transform: translateX(16px); }
      .mswitch b { color: rgba(255,255,255,.55); }
      .mswitch.on b { color: #93c5fd; }
      .mflags { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
      .mflag { font-size: 11px; padding: 3px 9px; border-radius: 999px; border: 1px solid #34343a; color: rgba(255,255,255,.5); background: #16171c; }
      .mflag.on { border-color: rgba(34,197,94,.45); color: #86efac; background: rgba(34,197,94,.1); }
      .mflag.off { border-color: rgba(255,255,255,.12); }
      .mode-row, .action-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 12px;
      }
      .mode.active {
        border-color: rgba(59, 130, 246, .55);
        background: rgba(59, 130, 246, .16);
      }
      .grid.two {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 12px;
      }
      .field {
        display: flex;
        flex-direction: column;
        gap: 6px;
        margin-bottom: 12px;
      }
      input, textarea, select {
        width: 100%;
        padding: 10px 11px;
        resize: vertical;
      }
      select option { background: #16171c; color: #fafafa; }
      .check {
        display: flex;
        align-items: center;
        gap: 8px;
        color: #dbe4f1;
        margin-top: 9px;
      }
      .check input { width: auto; }
      .source-preview {
        min-height: 72px;
        padding: 12px;
        border-radius: 12px;
        background: rgba(255,255,255,.045);
        white-space: pre-wrap;
      }
      .signal-list {
        display: grid;
        gap: 9px;
      }
      .signal {
        padding: 11px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.045);
      }
      .signal.inventory {
        border-color: rgba(59, 130, 246, .32);
        background: rgba(59, 130, 246, .1);
      }
      .signal b, .drop-card b, .pick-card b { display: block; color: #fafafa; }
      .signal small { display: block; margin-top: 5px; word-break: break-word; }
      .card-drop-grid, .pick-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 10px;
      }
      .drop-card, .pick-card {
        min-height: 170px;
        padding: 10px;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 14px;
        background: rgba(255,255,255,.045);
        text-align: center;
      }
      .pick-card { cursor: pointer; }
      .drop-card img, .pick-card img, .drop-empty, .no-image {
        width: 76px;
        height: 106px;
        margin: 0 auto 8px;
        border-radius: 9px;
        object-fit: cover;
        background: rgba(255,255,255,.08);
        display: grid;
        place-items: center;
      }
      .drop-card span, .pick-card span {
        display: block;
        margin-top: 4px;
        color: #aab5c7;
        font-size: 11px;
      }
      .pending-summary {
        display: grid;
        grid-template-columns: 54px minmax(0, 1fr) auto;
        gap: 12px;
        align-items: center;
        padding: 12px;
        border: 1px solid rgba(59, 130, 246, .22);
        border-radius: 14px;
        background: rgba(255,255,255,.045);
      }
      .pending-summary img,
      .pending-summary .no-image {
        width: 54px;
        height: 72px;
        border-radius: 9px;
        object-fit: cover;
        background: rgba(255,255,255,.08);
        display: grid;
        place-items: center;
      }
      .pending-summary b,
      .pending-summary strong {
        color: #f7f9ff;
        font-weight: 900;
      }
      .pending-summary span {
        display: block;
        margin-top: 3px;
        color: #aab5c7;
      }
      .deck-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: grid;
        place-items: center;
        padding: 22px;
        background: radial-gradient(circle at 50% 18%, rgba(70, 127, 165, .18), transparent 34%), rgba(4, 7, 12, .74);
        backdrop-filter: blur(8px);
      }
      .deck-modal {
        width: min(960px, calc(100vw - 44px));
        max-height: min(760px, calc(100vh - 44px));
        display: grid;
        grid-template-rows: auto minmax(0, 1fr);
        overflow: hidden;
        border: 1px solid rgba(133, 203, 176, .28);
        border-radius: 20px;
        background: linear-gradient(145deg, rgba(18, 22, 32, .98), rgba(14, 35, 31, .96));
        box-shadow: 0 34px 110px rgba(0,0,0,.68);
      }
      .deck-modal-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 16px;
        padding: 20px 22px;
        border-bottom: 1px solid rgba(255,255,255,.08);
      }
      .deck-modal-head strong {
        display: block;
        color: #f7f9ff;
        font-size: 20px;
        font-weight: 950;
      }
      .deck-modal-head span {
        display: block;
        margin-top: 4px;
        color: #aab5c7;
      }
      .modal-close {
        width: 34px;
        height: 34px;
        padding: 0;
        border-radius: 12px;
        color: #dce6f4;
        background: rgba(255,255,255,.045);
      }
      .deck-modal-body {
        min-height: 0;
        overflow: auto;
        padding: 20px;
      }
      .deck-status {
        display: inline-flex;
        align-items: center;
        min-height: 30px;
        margin-bottom: 14px;
        padding: 6px 11px;
        border: 1px solid rgba(255,255,255,.10);
        border-radius: 999px;
        color: #dce6f4;
        background: rgba(255,255,255,.055);
        font-weight: 850;
      }
      .deck-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 12px;
      }
      .deck-pool { margin-top: 12px; }
      .deck-pool-head { display: flex; align-items: baseline; gap: 8px; }
      .deck-pool-head b { font-size: 14px; }
      .deck-pool-head span { color: #9fb0cc; font-size: 12px; }
      .deck-guarant { margin: 6px 0; font-size: 12px; color: #ffd479; }
      .deck-buy { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; margin: 8px 0 4px; }
      .buy-badge { font-size: 11px; font-weight: 700; padding: 4px 10px; border-radius: 999px; }
      .buy-buy, .buy-free { color: #86efac; background: rgba(70,200,130,.16); }
      .buy-members { color: #d9a8ff; background: rgba(180,110,255,.16); }
      .buy-event, .buy-tickets, .buy-rank { color: #8fc2ff; background: rgba(80,150,255,.16); }
      .buy-rub { color: #ffb4c1; background: rgba(255,90,120,.16); }
      .buy-out, .buy-expired, .buy-soon, .buy-unknown { color: #9aa3b3; background: rgba(255,255,255,.07); }
      .buy-stock { font-size: 11px; color: #9fb0cc; }
      .buy-btn { margin-left: auto; }
      .buy-btn:disabled { opacity: .45; cursor: not-allowed; }
      .deck-ranks { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0 10px; }
      .deck-ranks .rk { font-size: 11px; font-weight: 700; padding: 3px 8px; border-radius: 999px; background: rgba(255,255,255,.08); }
      .rk-S { color: #ffdf6b; background: rgba(255,200,60,.16); }
      .rk-A { color: #d9a8ff; background: rgba(180,110,255,.16); }
      .rk-B { color: #8fc2ff; background: rgba(80,150,255,.16); }
      .rk-C { color: #86efac; background: rgba(70,200,130,.14); }
      .rk-D { color: #cdd9ef; }
      .rk-E { color: #b8a48a; }
      .rk-F { color: #9aa3b3; }
      .dpool-grid {
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 7px;
        max-height: 360px;
        overflow-y: auto;
        padding-right: 4px;
      }
      .dcard {
        position: relative;
        aspect-ratio: 3 / 4;
        border-radius: 9px;
        overflow: hidden;
        border: 2px solid rgba(255,255,255,.1);
        background: #11151f;
      }
      .dcard video, .dcard img { width: 100%; height: 100%; object-fit: cover; display: block; }
      .dcard-none { display: flex; align-items: center; justify-content: center; height: 100%; color: #5b6b88; }
      .dcard-rank { position: absolute; top: 3px; left: 3px; font-size: 9px; font-weight: 800; padding: 1px 5px; border-radius: 6px; background: rgba(0,0,0,.6); color: #fff; }
      .dcard.rk-b-S { border-color: #ffce4a; }
      .dcard.rk-b-A { border-color: #b46eff; }
      .dcard.rk-b-B { border-color: #4f97ff; }
      .dcard.rk-b-C { border-color: #46c882; }
      .dcard.rk-b-D, .dcard.rk-b-E, .dcard.rk-b-F { border-color: rgba(255,255,255,.12); }
      .deck-card {
        position: relative;
        min-height: 252px;
        display: grid;
        grid-template-rows: 176px auto;
        gap: 8px;
        padding: 10px;
        border: 1px solid rgba(255,255,255,.11);
        border-radius: 16px;
        text-align: center;
        background: linear-gradient(145deg, rgba(31, 38, 53, .88), rgba(18, 32, 35, .78));
      }
      .deck-card.is-selected {
        border-color: rgba(108, 222, 172, .72);
        box-shadow: 0 0 0 2px rgba(108, 222, 172, .13), 0 18px 60px rgba(0,0,0,.28);
      }
      .deck-card.is-premium {
        border-color: rgba(59, 130, 246, .42);
      }
      .deck-card img,
      .deck-no-image {
        width: 122px;
        height: 170px;
        align-self: center;
        justify-self: center;
        border-radius: 12px;
        object-fit: cover;
        background: rgba(255,255,255,.075);
        box-shadow: 0 12px 30px rgba(0,0,0,.34);
        display: grid;
        place-items: center;
        color: #dce6f4;
        font-weight: 950;
      }
      .deck-no-image.large {
        width: 132px;
        height: 184px;
      }
      .deck-rank {
        position: absolute;
        top: 8px;
        right: 8px;
        min-width: 20px;
        padding: 2px 6px;
        border-radius: 999px;
        border: 1px solid rgba(117, 198, 255, .28);
        color: #f7f9ff;
        background: rgba(20, 31, 46, .88);
        font-size: 10px;
        font-weight: 900;
        line-height: 1.4;
      }
      .deck-premium {
        position: absolute;
        top: 8px;
        left: 8px;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(59, 130, 246, .16);
        border: 1px solid rgba(59, 130, 246, .45);
        color: #ffd479;
        font-size: 9px;
        font-weight: 900;
        text-transform: uppercase;
        letter-spacing: .04em;
      }
      .deck-copy strong {
        display: block;
        color: #f7f9ff;
        font-size: 12px;
        font-weight: 850;
        line-height: 1.2;
      }
      .deck-copy span,
      .deck-copy small {
        display: block;
        margin-top: 2px;
        font-size: 10px;
        color: #aab5c7;
      }
      .deck-actions {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        margin-top: 18px;
      }
      .result-modal {
        width: min(760px, calc(100vw - 44px));
      }
      .card-result {
        min-height: 260px;
        display: grid;
        justify-items: center;
        gap: 14px;
        padding: 22px;
        border: 1px solid rgba(103, 215, 163, .30);
        border-radius: 18px;
        background: radial-gradient(circle at 50% 15%, rgba(103, 215, 163, .16), transparent 34%), rgba(255,255,255,.045);
        text-align: center;
      }
      .card-result img {
        width: 132px;
        height: 184px;
        border-radius: 13px;
        object-fit: cover;
        box-shadow: 0 18px 52px rgba(0,0,0,.42);
      }
      .card-result-info strong {
        display: block;
        color: #f7f9ff;
        font-size: 18px;
        font-weight: 950;
      }
      .card-result-info span,
      .card-result-info small {
        display: block;
        margin-top: 5px;
        color: #aab5c7;
      }
      .drop-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(128px, 1fr));
        gap: 12px;
        max-height: 58vh;
        overflow: auto;
        padding: 2px;
      }
      .drop-item {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        border: 1px solid rgba(103, 215, 163, .22);
        border-radius: 14px;
        background: rgba(255,255,255,.04);
      }
      .drop-thumb {
        position: relative;
        aspect-ratio: 3 / 4;
        border-radius: 11px;
        overflow: hidden;
        background: rgba(255,255,255,.05);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .drop-thumb img { width: 100%; height: 100%; object-fit: cover; }
      .drop-thumb > span { color: #6c7691; font-size: 26px; font-weight: 900; }
      .drop-rank {
        position: absolute;
        top: 6px;
        left: 6px;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(8,12,20,.78);
        color: #ffd479;
        font-size: 11px;
        font-weight: 900;
      }
      .drop-meta strong { display: block; color: #f3f6ff; font-size: 13px; font-weight: 850; line-height: 1.2; }
      .drop-meta span { display: block; margin-top: 2px; color: #9aa6ba; font-size: 11px; }
      .empty {
        padding: 14px;
        border-radius: 12px;
        color: #9da8ba;
        background: rgba(255,255,255,.04);
      }
      .sub-tabs { display: flex; gap: 8px; margin-bottom: 12px; }
      .sub-tab {
        width: auto; margin: 0; padding: 8px 16px; border-radius: 999px; cursor: pointer;
        font-weight: 700; color: #cdd6e6;
        background: rgba(255,255,255,.05); border: 1px solid rgba(255,255,255,.08);
      }
      .sub-tab.active { background: rgba(59,130,246,.16); color: #f7f9ff; border-color: rgba(59,130,246,.4); }
      .inv-stats { display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 10px; margin-top: 12px; }
      p.muted.small { color: #9da8ba; font-size: 12px; margin-top: 8px; }
      .inv-groups { display: flex; flex-direction: column; gap: 8px; }
      .inv-group {
        display: flex; align-items: center; gap: 10px; padding: 8px 10px;
        border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.06);
      }
      .inv-group.ready { background: rgba(59,130,246,.1); border-color: rgba(59,130,246,.3); }
      .inv-group img, .inv-noimg {
        width: 40px; height: 54px; object-fit: cover; border-radius: 8px; flex: 0 0 auto;
        background: rgba(255,255,255,.06);
      }
      .inv-noimg { display: flex; align-items: center; justify-content: center; color: #9da8ba; font-size: 20px; }
      .inv-group-main { flex: 1 1 auto; min-width: 0; }
      .inv-group-main b { display: block; color: #f7f9ff; font-size: 14px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .inv-group-main span { color: #9da8ba; font-size: 12px; }
      .inv-group .inv-merge { width: auto; margin: 0; padding: 7px 12px; flex: 0 0 auto; }
      .inv-need { color: #9da8ba; font-size: 12px; flex: 0 0 auto; white-space: nowrap; }
      .norma-lock {
        margin: 0 0 12px; padding: 10px 12px; border-radius: 12px; font-size: 13px; color: #f3f6ff;
        background: rgba(59,130,246,.12); border: 1px solid rgba(59,130,246,.35);
      }
      .norma-lock .link { width: auto; margin: 0; padding: 0; background: none; border: none; color: #3b82f6; text-decoration: underline; cursor: pointer; font-size: 13px; }
      button.ghost { width: auto; margin: 10px 0 0; padding: 7px 12px; border-radius: 10px; cursor: pointer; color: #cdd6e6; background: rgba(255,255,255,.06); border: 1px solid rgba(255,255,255,.12); }
      button:disabled { opacity: .45; cursor: not-allowed; }
      /* Встроенный battlepass: его панель рассчитана на фикс-высоту с внутренним скроллом
         (.smbp-body[data-page] { overflow:hidden; display:flex }), из-за чего внутри helper низ
         обрезался и не скроллился. Заставляем контент флоутиться — скроллит общий .main-scroll. */
      .bp-host.smbp-body { display: block !important; overflow: visible !important; height: auto !important; min-height: 0 !important; padding: 4px 0 0 !important; }
      .bp-host .smbp-list { flex: 0 0 auto !important; max-height: none !important; overflow: visible !important; min-height: 0 !important; }
      .bp-host .smbp-overview-dashboard { grid-template-rows: auto auto !important; }
      /* Battlepass-контент под палитру ReManga (его #smbp-style инъектится позже → !important). */
      .bp-host, .bp-host * { font-family: "Exo 2", "Segoe UI", system-ui, sans-serif !important; }
      .bp-host .smbp-btn-primary { background: #3b82f6 !important; color: #fff !important; }
      .bp-host .smbp-btn-primary:hover { background: #2f6fe0 !important; }
      .bp-host .smbp-overview-panel,
      .bp-host .smbp-item,
      .bp-host .smbp-section,
      .bp-host .smbp-daily-exp,
      .bp-host .smbp-history,
      .bp-host .smbp-queue,
      .bp-host .smbp-overview-card,
      .bp-host .smbp-overview-tile { background: #1a1b20 !important; border-color: #27272a !important; }
      .bp-host .smbp-item:hover { border-color: rgba(59,130,246,.4) !important; }
      .bp-host .smbp-reward-line { display: flex; align-items: center; gap: 10px; margin-top: 4px; }
      .bp-host .smbp-reward-img { width: 42px; height: 42px; border-radius: 8px; object-fit: contain; background: rgba(255,255,255,.05); flex: 0 0 auto; padding: 3px; }
      .worn-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        margin-top: 10px;
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(59, 130, 246, .1);
        border: 1px solid rgba(59, 130, 246, .3);
        color: #f3f6ff;
      }
      .worn-row button { width: auto; margin: 0; padding: 7px 12px; }
      .cat-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-top: 10px;
      }
      .cat {
        width: auto;
        margin: 0;
        padding: 6px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.12);
        background: rgba(255,255,255,.05);
        color: #c8d0df;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
      }
      .cat.active {
        background: linear-gradient(135deg, rgba(170, 110, 255, .30), rgba(117, 198, 255, .24));
        border-color: rgba(170, 130, 255, .5);
        color: #fff;
      }
      .theme-grid {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        margin-top: 12px;
        padding: 2px;
      }
      .theme-card {
        width: auto;
        margin: 0;
        padding: 0;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 12px;
        overflow: hidden;
        background: rgba(255,255,255,.04);
        cursor: pointer;
        text-align: left;
      }
      .theme-card.is-worn {
        border-color: rgba(108, 222, 172, .72);
        box-shadow: 0 0 0 2px rgba(108, 222, 172, .14);
      }
      .theme-thumb {
        aspect-ratio: 16 / 10;
        background: rgba(255,255,255,.05);
        display: flex;
        align-items: center;
        justify-content: center;
        color: #6c7691;
        font-weight: 900;
      }
      .theme-thumb img, .theme-thumb video, .theme-thumb .thumb-color { width: 100%; height: 100%; object-fit: cover; display: block; }
      .theme-name {
        display: block;
        padding: 7px 9px;
        color: #eef3ff;
        font-size: 11px;
        font-weight: 800;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      @media (max-width: 900px) {
        .shell { grid-template-columns: 1fr; }
        .sidebar { border-right: 0; border-bottom: 1px solid rgba(255,255,255,.08); }
        .side-group { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
        .side-label { grid-column: 1 / -1; }
        .overview, .grid.two, .card-drop-grid, .pick-grid, .deck-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      }
      @media (max-width: 560px) {
        .overview, .grid.two, .card-drop-grid, .pick-grid, .deck-grid, .deck-actions { grid-template-columns: 1fr; }
        .workspace-head, .now { flex-direction: column; align-items: stretch; }
      }
    `;
  }
})();


/* ==================== shared.js ==================== */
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

    const runRequest = async () => {
      const maxAttempts = normalizedMethod === 'GET' || retryUnsafe ? 3 : 1;
      let lastError = null;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        let response = null;
        try {
          response = await fetch(path, {
            method,
            headers,
            credentials: 'include',
            body: body !== undefined ? JSON.stringify(body) : undefined
          });
        } catch (error) {
          lastError = error;
          await recordApiDiagnostic({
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
          let message = text || `HTTP ${response.status}`;
          try {
            const payload = JSON.parse(text);
            message = extractApiErrorMessage(payload, message) || payload?.msg || message;
          } catch (_error) {
            message = text || message;
          }
          lastError = new Error(`${message}${message.includes('HTTP ') ? '' : ` (HTTP ${response.status})`}`);
          await recordApiDiagnostic({
            level: retryStatuses.has(Number(response.status)) && attempt < maxAttempts ? 'warn' : 'error',
            type: 'http_failed',
            message: lastError.message,
            method: normalizedMethod,
            path,
            status: Number(response.status),
            attempt,
            requestBody: body,
            response: text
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
        resolve({ ...DEFAULT_SETTINGS, ...raw, ...accountSettings, accountProfiles });
      });
    });
  }

  async function saveSettings(patch) {
    if (!chrome?.storage?.local) return { ...(await loadSettings()), ...patch };
    return new Promise(resolve => {
      chrome.storage.local.get([STORE_KEY], data => {
        const raw = data?.[STORE_KEY] || {};
        const accountId = String(window.SMBP?.activeAccountId || '');
        const accountProfiles = raw?.accountProfiles && typeof raw.accountProfiles === 'object'
          ? { ...raw.accountProfiles }
          : {};
        const globalPatch = {};
        const scopedPatch = {};

        for (const [key, value] of Object.entries(patch || {})) {
          if (accountId && ACCOUNT_SCOPED_SETTING_KEYS.has(key)) scopedPatch[key] = value;
          else globalPatch[key] = value;
        }

        if (accountId && Object.keys(scopedPatch).length) {
          accountProfiles[accountId] = {
            ...(accountProfiles[accountId] || {}),
            ...scopedPatch
          };
        }

        const nextRaw = {
          ...raw,
          ...globalPatch,
          accountProfiles
        };

        chrome.storage.local.set({ [STORE_KEY]: nextRaw }, () => {
          resolve({ ...DEFAULT_SETTINGS, ...nextRaw, ...(accountId ? accountProfiles[accountId] : {}) });
        });
      });
    });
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



/* ==================== cache-manager.js ==================== */
(() => {
  const smb = window.SMBP;
  if (!smb || smb.LRUCache) return;

  class LRUCache {
    constructor(maxSize = 100) {
      this.maxSize = Math.max(1, Number(maxSize) || 100);
      this.cache = new Map();
      this.expirations = new Map();
    }

    get(key) {
      if (!this.cache.has(key)) return undefined;
      if (this.#isExpired(key)) {
        this.delete(key);
        return undefined;
      }

      const value = this.cache.get(key);
      this.cache.delete(key);
      this.cache.set(key, value);
      return value;
    }

    has(key) {
      if (!this.cache.has(key)) return false;
      if (this.#isExpired(key)) {
        this.delete(key);
        return false;
      }
      return true;
    }

    set(key, value, ttlMs = null) {
      if (this.cache.has(key)) {
        this.cache.delete(key);
      } else if (this.cache.size >= this.maxSize) {
        const oldestKey = this.cache.keys().next().value;
        if (oldestKey !== undefined) this.delete(oldestKey);
      }

      this.cache.set(key, value);

      if (Number.isFinite(ttlMs) && ttlMs > 0) {
        this.expirations.set(key, Date.now() + ttlMs);
      } else {
        this.expirations.delete(key);
      }

      return value;
    }

    delete(key) {
      this.expirations.delete(key);
      return this.cache.delete(key);
    }

    clear() {
      this.cache.clear();
      this.expirations.clear();
    }

    pruneExpired() {
      let removed = 0;
      for (const key of [...this.cache.keys()]) {
        if (this.#isExpired(key)) {
          this.delete(key);
          removed += 1;
        }
      }
      return removed;
    }

    get size() {
      this.pruneExpired();
      return this.cache.size;
    }

    getStats() {
      return {
        size: this.size,
        maxSize: this.maxSize,
        utilization: this.maxSize ? Number(((this.size / this.maxSize) * 100).toFixed(1)) : 0
      };
    }

    #isExpired(key) {
      const expiresAt = this.expirations.get(key);
      return Number.isFinite(expiresAt) && Date.now() >= expiresAt;
    }
  }

  smb.LRUCache = LRUCache;
})();


/* ==================== rate-limiter.js ==================== */
(() => {
  const smb = window.SMBP;
  if (!smb || smb.rateLimiter) return;

  function parseWaitMsFromMessage(message) {
    const source = String(message || '');
    const match = source.match(/wait\s+(\d+)\s*s/i);
    if (!match) return 0;
    return Math.max(1000, Number(match[1] || 0) * 1000);
  }

  class RateLimiter {
    constructor() {
      this.requests = new Map();
      this.blocks = new Map();
    }

    async checkLimit(endpoint, maxRequestsPerMinute = 180) {
      const now = Date.now();
      const since = now - 60_000;
      const history = (this.requests.get(endpoint) || []).filter(ts => ts > since);
      this.requests.set(endpoint, history);

      const block = this.blocks.get(endpoint);
      if (block && now < block) {
        return {
          allowed: false,
          reason: 'blocked',
          waitMs: block - now,
          currentRate: history.length
        };
      }

      if (block && now >= block) {
        this.blocks.delete(endpoint);
      }

      if (history.length >= maxRequestsPerMinute) {
        const waitMs = Math.max(500, (history[0] + 60_000) - now);
        this.blocks.set(endpoint, now + waitMs);
        return {
          allowed: false,
          reason: 'rate_limit_exceeded',
          waitMs,
          currentRate: history.length
        };
      }

      history.push(now);
      this.requests.set(endpoint, history);
      return {
        allowed: true,
        currentRate: history.length,
        remainingRequests: Math.max(0, maxRequestsPerMinute - history.length)
      };
    }

    async sendWithRateLimit(endpoint, requestFn, maxRequestsPerMinute = 180) {
      for (;;) {
        const check = await this.checkLimit(endpoint, maxRequestsPerMinute);
        if (!check.allowed) {
          const waitMs = Math.max(500, Number(check.waitMs || 0));
          if (typeof smb?.sleep === 'function') {
            await smb.sleep(waitMs);
            continue;
          }
          await new Promise(resolve => setTimeout(resolve, waitMs));
          continue;
        }

        try {
          return await requestFn();
        } catch (error) {
          const message = String(error?.message || '');
          const parsedWaitMs = parseWaitMsFromMessage(message);
          if (
            message.includes('429') ||
            message.includes('Too Many Requests') ||
            /rate limited/i.test(message)
          ) {
            const waitMs = parsedWaitMs || 60_000;
            this.blocks.set(endpoint, Date.now() + waitMs);
            if (typeof smb?.sleep === 'function') {
              await smb.sleep(waitMs);
              continue;
            }
            await new Promise(resolve => setTimeout(resolve, waitMs));
            continue;
          }
          throw error;
        }
      }
    }

    getStatus() {
      const now = Date.now();
      const status = {};
      for (const [endpoint, requests] of this.requests.entries()) {
        status[endpoint] = {
          requestsPerMinute: requests.filter(ts => ts > now - 60_000).length,
          blockedUntil: this.blocks.get(endpoint) || null
        };
      }
      return status;
    }

    clear() {
      this.requests.clear();
      this.blocks.clear();
    }
  }

  smb.RateLimiter = RateLimiter;
  smb.rateLimiter = new RateLimiter();
})();


/* ==================== batch-executor.js ==================== */
(() => {
  const smb = window.SMBP;
  if (!smb || smb.BatchExecutor) return;

  class BatchExecutor {
    constructor(batchSize = 5, delayBetweenBatches = 1500) {
      this.batchSize = Math.max(1, Number(batchSize) || 5);
      this.delayBetweenBatches = Math.max(0, Number(delayBetweenBatches) || 0);
      this.isRunning = false;
      this.paused = false;
      this.stopRequested = false;
      this.currentBatch = 0;
      this.totalBatches = 0;
      this.results = [];
    }

    async executeBatch(items, taskRunner, hooks = null) {
      const options = typeof hooks === 'function' ? { onProgress: hooks } : (hooks || {});
      this.isRunning = true;
      this.paused = false;
      this.stopRequested = false;
      this.currentBatch = 0;
      this.results = [];
      this.totalBatches = Math.ceil(items.length / this.batchSize);

      for (let index = 0; index < items.length; index += this.batchSize) {
        if (this.stopRequested) break;

        while (this.paused && !this.stopRequested) {
          await smb.sleep(100);
        }

        if (this.stopRequested) break;

        this.currentBatch = Math.floor(index / this.batchSize) + 1;
        const batchItems = items.slice(index, index + this.batchSize);

        options.onProgress?.({
          currentBatch: this.currentBatch,
          totalBatches: this.totalBatches,
          processedItems: index,
          totalItems: items.length
        });

        const settled = await Promise.allSettled(batchItems.map(item => taskRunner(item)));
        this.results.push(...settled);
        const hookResult = await options.onBatchComplete?.({
          currentBatch: this.currentBatch,
          totalBatches: this.totalBatches,
          batchItems,
          results: settled,
          processedItems: Math.min(index + batchItems.length, items.length),
          totalItems: items.length
        });

        if (hookResult?.stop) {
          this.stopRequested = true;
        }

        if (!this.stopRequested && index + this.batchSize < items.length && this.delayBetweenBatches > 0) {
          await smb.sleep(this.delayBetweenBatches);
        }
      }

      this.isRunning = false;
      return this.getResults();
    }

    pause() {
      this.paused = true;
    }

    resume() {
      this.paused = false;
    }

    stop() {
      this.stopRequested = true;
      this.isRunning = false;
    }

    getResults() {
      const successful = this.results.filter(entry => entry.status === 'fulfilled').length;
      const failed = this.results.filter(entry => entry.status === 'rejected').length;
      return {
        successful,
        failed,
        total: this.results.length,
        details: this.results
      };
    }
  }

  smb.BatchExecutor = BatchExecutor;
  smb.batchExecutor = new BatchExecutor();
})();


/* ==================== tasks.js ==================== */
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
  const TICKET_TITLE_POOL_LIMIT = 30;
  const TICKET_CANDIDATE_LIMIT = 12;
  const TICKET_CHAPTER_PAGE_LIMIT = 3;
  const TICKET_CHAPTERS_PER_TITLE_LIMIT = 4;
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
    'Больше золота',
    'Коллекционер историй'
  ]);
  const TEMPORARY_BROKEN_EVENT_REASONS = new Map([]);
  const FILTER_QUERY_PAGES = 12;
  const FILTER_PER_TAG_QUERY_PAGES = 2;
  const FILTER_TAG_GROUP_SIZE = 4;
  const FILTER_TAG_GROUP_QUERY_PAGES = 2;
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
  const LIKE_PLAN_PROBE_BATCH_SIZE = 4;
  const SEARCH_HISTORY_LIMIT = 40;
  const REMANGA_API_ORIGIN = 'https://api.remanga.org';
  const READING_FAST_CHUNK_SIZE = 3;
  const READING_FAST_ITEM_DELAY_MS = 350;
  const READING_FAST_SETTLE_ATTEMPTS = 8;
  const READING_FAST_SETTLE_DELAY_MS = 450;
  const LIKE_MAX_CHAPTERS_PER_TITLE_FLOOR = 6;
  const LIKE_MAX_TITLE_SHARE = 4;
  const LIKE_FAST_CHUNK_SIZE = 3;
  const LIKE_FAST_ITEM_DELAY_MS = 350;
  const LIKE_FAST_SETTLE_ATTEMPTS = 8;
  const LIKE_FAST_SETTLE_DELAY_MS = 450;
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
  const titleDetailsCache = createCache(120);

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
    if (currentUserId) smb.activeAccountId = currentUserId;

    return {
      tasksPayload,
      currentPayload,
      tasks,
      readyTasks,
      automatableTasks,
      exp: Number(battlepassState?.exp || 0),
      expPerLevel: Number(battlepass?.exp_per_level || 0),
      battlepassName: battlepass?.name || 'Battlepass',
      currentUserId
    };
  }

  async function loadState() {
    const [tasksPayload, currentPayload] = await Promise.all([
      smb.apiGet('/api/battlepass/tasks/'),
      smb.apiGet('/api/battlepass/current/')
    ]);

    return buildStateFromPayloads(tasksPayload, currentPayload);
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
    const currentPayload = await smb.apiGet('/api/battlepass/current/');
    return buildRewardsStateFromPayload(currentPayload);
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

  async function claimReadyTasks(progressCb) {
    const state = await loadState();
    let claimed = 0;

    for (const task of state.readyTasks) {
      progressCb?.(`Забираю: ${task.name}`);
      await smb.claimTask(task.id);
      claimed += 1;
      await smb.sleep(150);
    }

    return {
      claimed,
      ready: state.readyTasks
    };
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

  async function waitForTaskUpdate(taskId, predicate, options = {}) {
    const attempts = Math.max(Number(options.attempts || 0), 1);
    const delayMs = Math.max(Number(options.delayMs || 0), 0);
    let lastTask = options.initialTask || null;

    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (attempt > 0 && delayMs > 0) {
        await smb.sleep(delayMs);
      }

      const state = await loadState();
      const nextTask = state.tasks.find(item => item.id === taskId) || lastTask;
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

  function isTicketSpendTask(task) {
    if (AUTO_TICKET_SPEND_EVENTS.has(Number(task?.event))) return true;
    const text = smb.normalizeText(`${task?.name || ''} ${task?.description || ''}`);
    return (
      text.includes('потрать тикеты') ||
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
    const match = description.match(/(?:жанр|жанра|жанры|категория|категории)\s*:\s*(.+?)(?:[.!]|$)/i);
    if (!match?.[1]) return [];
    return match[1]
      .split(',')
      .map(item => item.trim())
      .filter(Boolean);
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
    const current = map.get(title.dir) || {
      dir: title.dir,
      rus_name: title.rus_name || title.en_name || title.dir,
      avg_rating: Number(title.avg_rating || 0),
      seedScore: 0,
      reasons: new Set()
    };

    current.rus_name = title.rus_name || current.rus_name;
    current.avg_rating = Math.max(current.avg_rating, Number(title.avg_rating || 0));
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
    if (titleDetailsCache.has(dir)) return titleDetailsCache.get(dir);
    const details = await smb.apiGet(`/api/v2/titles/${dir}/`);
    titleDetailsCache.set(dir, details);
    return details;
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

  async function collectFilterCandidates(field, tagNames, map) {
    const resolvedTags = [];

    for (const tagName of tagNames) {
      const id = await resolveTagId(field, tagName);
      if (id) resolvedTags.push({ id, name: tagName });
    }

    if (!resolvedTags.length) return resolvedTags;

    async function collectCatalogPages(tags, maxPages, reason, scoreMultiplier) {
      for (let page = 1; page <= maxPages; page += 1) {
        const data = await fetchCatalog({
          count: 30,
          ordering: '-score',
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

    const groupedTags = [];
    if (resolvedTags.length > FILTER_TAG_GROUP_SIZE) {
      for (let index = 0; index < resolvedTags.length; index += FILTER_TAG_GROUP_SIZE) {
        groupedTags.push(resolvedTags.slice(index, index + FILTER_TAG_GROUP_SIZE));
      }
    }

    for (let index = 0; index < groupedTags.length; index += FILTER_PARALLEL_QUERY_BATCH_SIZE) {
      const batch = groupedTags.slice(index, index + FILTER_PARALLEL_QUERY_BATCH_SIZE);
      await Promise.allSettled(batch.map(tags => collectCatalogPages(
        tags,
        FILTER_TAG_GROUP_QUERY_PAGES,
        `filter:group:${tags.map(tag => tag.name).join(', ')}`,
        6
      )));
    }

    const tagJobs = resolvedTags.map(tag => async () => {
      await collectCatalogPages([tag], FILTER_PER_TAG_QUERY_PAGES, `filter:${tag.name}`, 10);
    });

    for (let index = 0; index < tagJobs.length; index += FILTER_PARALLEL_QUERY_BATCH_SIZE) {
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
      const details = await getTitleDetails(candidate.dir);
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

  async function getFreeChapters(dir, limit = 1, options = {}) {
    await refreshHelperReadingFilters();
    const title = await getTitleDetails(dir);
    if (getTitleLicenseBlockReason(title)) return [];

    const branch = Array.isArray(title?.branches) ? title.branches[0] : null;
    if (!branch?.id) return [];
    const unreadStartIndex = getUnreadChapterStartIndex(title);
    if (options.skipStartedTitles && unreadStartIndex > 1) return [];
    const ascendingPageLimit = Math.max(1, Number(options.maxAscendingPages || 4));
    const descendingPageLimit = Math.max(0, Number(options.maxDescendingPages ?? 2));

    const chaptersOut = [];
    const seenChapterIds = new Set();
    const appendReadableChapters = chapters => {
      for (const chapter of chapters?.results || []) {
        const chapterIndex = Number(chapter?.index || 0);
        const isLocked = isLockedChapter(chapter);
        const isRead = isViewedChapter(chapter) || (unreadStartIndex > 0 && chapterIndex > 0 && chapterIndex < unreadStartIndex);
        if (seenChapterIds.has(Number(chapter?.id || 0))) continue;
        if (!chapter?.is_published || !chapter?.id || (helperSkipLockedCache && isLocked) || isRead) continue;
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

    for (let page = 1; page <= ascendingPageLimit && chaptersOut.length < limit; page += 1) {
      const chapters = await smb.apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=index&count=30&page=${page}&user_data=1`);
      appendReadableChapters(chapters);
      if (!chapters?.next) break;
    }

    for (let page = 1; page <= descendingPageLimit && chaptersOut.length < limit; page += 1) {
      const chapters = await smb.apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=-index&count=30&page=${page}&user_data=1`);
      appendReadableChapters(chapters);
      if (!chapters?.next) break;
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
    for (let page = 1; page <= 6 && chaptersOut.length < limit; page += 1) {
      const chapters = await smb.apiGet(`/api/v2/titles/chapters/?branch_id=${branch.id}&chapter=&ordering=-index&count=30&page=${page}&user_data=1`);
      for (const chapter of chapters?.results || []) {
        if (!chapter?.is_published || !chapter?.id || (helperSkipLockedCache && isLockedChapter(chapter)) || isRatedChapter(chapter)) continue;
        chaptersOut.push({
          id: chapter.id,
          index: Number(chapter?.index || 0),
          rated: isRatedChapter(chapter),
          url: siteUrl(`/manga/${dir}/${chapter.id}?page=1`)
        });
        if (chaptersOut.length >= limit) break;
      }
      if (!chapters?.next) break;
    }

    return chaptersOut;
  }

  async function buildWorldTravelPlan(task) {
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
    const cachedTitles = await takeCachedTitleCandidates(cacheBucket, Math.min(remaining + 3, WORLD_TRAVEL_PLAN_LIMIT), {
      viewedChapters,
      blacklistedDirs: new Set([...visitedDirs, ...failedDirs, ...blacklistedDirs]),
      usedDirs: selectedDirs
    });
    selectedTitles.push(...cachedTitles);
    if (selectedTitles.length >= Math.min(remaining + 1, WORLD_TRAVEL_PLAN_LIMIT)) {
      return {
        remaining,
        selectedTitles
      };
    }
    const probedDirs = new Set();
    const relaxedProbedDirs = new Set();
    const limit = Math.min(
      Math.max(remaining + 3, Math.ceil(remaining * 1.5), 6),
      WORLD_TRAVEL_PLAN_LIMIT
    );
    const preferredMinimum = Math.min(limit, Math.max(remaining + 2, 4));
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

    for (let page = 1; page <= WORLD_TRAVEL_QUERY_PAGES && selectedTitles.length < limit; page += 1) {
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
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

      await probeCandidates(pageCandidates, false);
      if (!data?.next) break;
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
    const viewedChapters = await getViewedChapterIds('reading');
    const blacklistedDirs = await getBlacklistedTitleDirs('reading');
    const cacheBucket = getCandidateCacheBucket('reading', task);

    if (!remaining) {
      return {
        remaining,
        selectedChapters: []
      };
    }

    const selectedChapters = [];
    const selectedChapterIds = new Set();
    const cachedChapters = await takeCachedTitleCandidates(cacheBucket, Math.max(remaining * 2, 20), {
      viewedChapters,
      blacklistedDirs
    });
    for (const chapter of cachedChapters) {
      if (!chapter?.chapterId || selectedChapterIds.has(chapter.chapterId)) continue;
      selectedChapterIds.add(chapter.chapterId);
      selectedChapters.push(chapter);
    }
    if (selectedChapters.length >= Math.max(remaining * 2, 20)) {
      return {
        remaining,
        selectedChapters
      };
    }

    const candidateMap = createCandidateMap();
    const targetCandidateSize = Math.max(TITLE_POOL_LIMIT, remaining * 8);
    await collectReadingChapterCountCandidates(candidateMap, targetCandidateSize);

    for (let page = 1; page <= 6 && candidateMap.size < targetCandidateSize; page += 1) {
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

    const ordered = [...candidateMap.values()].sort((left, right) => {
      if (right.seedScore !== left.seedScore) return right.seedScore - left.seedScore;
      return right.avg_rating - left.avg_rating;
    });
    // Резолвим главы по нескольким тайтлам параллельно (раньше — строго по одному
    // в цикле, это был главный тормоз подбора). Порядок приоритета сохраняем,
    // обрабатывая `ordered` батчами сверху вниз.
    const planTarget = Math.max(remaining * 2, 20);
    const perTitle = Math.max(remaining, 12);
    const PLAN_CONCURRENCY = 6;
    for (let i = 0; i < ordered.length && selectedChapters.length < planTarget; i += PLAN_CONCURRENCY) {
      const batch = ordered.slice(i, i + PLAN_CONCURRENCY).filter(candidate => !blacklistedDirs.has(candidate.dir));
      const settled = await Promise.all(batch.map(candidate =>
        getFreeChapters(candidate.dir, perTitle)
          .then(chapters => ({ candidate, chapters }))
          .catch(() => ({ candidate, chapters: [] }))
      ));
      for (const { candidate, chapters } of settled) {
        if (selectedChapters.length >= planTarget) break;
        for (const chapter of chapters) {
          if (!chapter?.id || selectedChapterIds.has(chapter.id)) continue;
          if (viewedChapters.has(chapter.id)) continue;
          selectedChapterIds.add(chapter.id);
          selectedChapters.push({
            dir: candidate.dir,
            rus_name: candidate.rus_name,
            avg_rating: candidate.avg_rating,
            chapterId: chapter.id,
            chapterUrl: chapter.url
          });
          if (selectedChapters.length >= planTarget) break;
        }
      }
    }

    await rememberTitleCandidateCache(cacheBucket, selectedChapters);

    return {
      remaining,
      selectedChapters
    };
  }

  async function buildLikePlan(task) {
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
    const limit = Math.max(remaining * 2, 20);
    const maxChaptersPerTitle = Math.max(LIKE_MAX_CHAPTERS_PER_TITLE_FLOOR, Math.ceil(remaining / LIKE_MAX_TITLE_SHARE));
    const candidateMap = createCandidateMap();

    const probeCandidate = async candidate => {
      probedDirs.add(candidate.dir);
      const likableChapters = await getLikableChapters(candidate.dir, Math.max(remaining, 12));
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
      const data = await fetchCatalog({
        count: 30,
        ordering: '-score',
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
    return new Set([...globalItems, ...scopedItems].map(item => String(item?.dir || item || '').trim()).filter(Boolean));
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
        chapterUrl: String(item.chapterUrl || item.url || '')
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
    await smb.apiPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: 1 }).catch(error => {
      window.SMBP?.recordDiagnostic?.({
        level: 'warn',
        scope: 'tasks',
        type: 'chapter_view_page_failed',
        message: error?.message || String(error),
        details: { chapterId: Number(chapterId || 0) || null }
      }).catch(() => {});
    });
    await smb.apiPost('/api/v2/activity/view-page/', { chapter_id: chapterId, page: -1 }).catch(error => {
      window.SMBP?.recordDiagnostic?.({
        level: 'warn',
        scope: 'tasks',
        type: 'chapter_view_finish_failed',
        message: error?.message || String(error),
        details: { chapterId: Number(chapterId || 0) || null }
      }).catch(() => {});
    });
    return result;
  }

  async function submitChapterLike(chapterId) {
    return smb.apiPost('/api/v2/activity/vote/', {
      type: 'chapters',
      data: {
        vote_type: 0,
        chapter: chapterId
      }
    });
  }

  async function submitChapterLikes(chapterIds) {
    const ids = (Array.isArray(chapterIds) ? chapterIds : [chapterIds])
      .map(Number)
      .filter(id => id > 0);
    if (!ids.length) throw new Error('Не переданы главы для лайка.');
    return smb.apiPost('/api/v2/activity/vote/', {
      type: 'chapters',
      data: {
        vote_type: 0,
        chapters: ids
      }
    });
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
        const detail = extractApiErrorMessage(response?.data) || response?.text || `HTTP ${response?.status || 0}`;
        throw new Error(detail);
      }
      return response;
    }

    if (!response?.ok) {
      const detail = extractApiErrorMessage(response?.data) || response?.text || 'API-запрос завершился ошибкой.';
      throw new Error(detail);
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
      const endpoint = `/api/v2/inventory/${Number(plan.userId)}/?filter_by=${encodeURIComponent(categoryMeta.filterBy || categoryMeta.shopType || categoryKey)}&page=${page}&type=customizations`;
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

    return runRemangaApiRequest('/api/v2/inventory/items/take-off/', {
      method: 'POST',
      body: {
        item_id: Number(itemId)
      },
      acceptStatuses: [200, 201, 204]
    });
  }

  async function restoreCustomizationViaApi(plan, restorePlan) {
    if (!restorePlan) return { restored: true, skipped: true };

    if (Number(restorePlan.itemId || 0) > 0) {
      await equipCustomizationItem(plan, restorePlan.categoryKey, Number(restorePlan.itemId || 0));
      return {
        restored: true,
        categoryKey: restorePlan.categoryKey,
        itemId: Number(restorePlan.itemId || 0)
      };
    }

    if (restorePlan.unequip) {
      await unequipCustomizationItem(plan, Number(restorePlan.removeItemId || 0));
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
    const equippedCandidate = candidates.find(item => item.isUsing && item.normalizedAsset);
    const effectiveCurrentAsset = equippedCandidate?.normalizedAsset || currentAsset;
    const alternative = candidates.find(item => item.normalizedAsset && item.normalizedAsset !== effectiveCurrentAsset);
    if (!alternative) return null;

    await equipCustomizationItem(plan, categoryKey, alternative.id);
    await smb.sleep(900);
    const currentUserAfter = await fetchCurrentUser();
    const changedAsset = normalizeInventoryAssetUrl(readInventoryAssetFromUser(currentUserAfter, categoryKey));
    if (changedAsset !== alternative.normalizedAsset) {
      throw new Error(`Сайт не применил другой предмет через API (${categoryMeta.label}).`);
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

    const candidateMap = createCandidateMap();
    const previewMode = Boolean(options.preview);
    const selectionLimit = previewMode ? Math.max(remaining, 3) : Math.max(remaining * 4, 6);
    const minimumStrongCandidates = Math.max(remaining, 1);
    let resolvedTags = [];

    resolvedTags = await collectFilterCandidates(field, tagNames, candidateMap);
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
        ignoreHistory ? new Set() : new Set([...failedDirs, ...blacklistedDirs]),
        previewMode ? Math.max(selectionLimit * 3, 12) : Math.max(TITLE_POOL_LIMIT, remaining * 8)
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

    const selectedTitles = [];
    const seenDirs = new Set();
    const cacheBucket = getCandidateCacheBucket(`search:${field}`, task);
    const cachedTitles = await takeCachedTitleCandidates(cacheBucket, selectionLimit, {
      blacklistedDirs: new Set([...visitedDirs, ...failedDirs, ...blacklistedDirs]),
      usedDirs: seenDirs
    });
    selectedTitles.push(...cachedTitles);

    const coveredTagKeys = new Set();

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
        if (!title?.dir || seenDirs.has(title.dir)) return false;
        const uncoveredMatches = (title._matchedTags || []).filter(tag => !coveredTagKeys.has(getTagCoverageKey(tag)));
        if (preferUncoveredTags && !uncoveredMatches.length) return false;
        return true;
      });

      for (let index = 0; index < eligibleSource.length && selectedTitles.length < selectionLimit; index += FILTER_CHAPTER_PROBE_BATCH_SIZE) {
        if (selectedTitles.length >= selectionLimit) break;
        const batch = eligibleSource.slice(index, index + FILTER_CHAPTER_PROBE_BATCH_SIZE);
        const settled = await Promise.allSettled(batch.map(async title => ({
          title,
          freeChapter: (await getFreeChapters(title.dir, 3))[0]
        })));

        for (const result of settled) {
          if (selectedTitles.length >= selectionLimit) break;
          if (result.status !== 'fulfilled') continue;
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

    await rememberTitleCandidateCache(cacheBucket, selectedTitles);

    return {
      field,
      tagNames,
      remaining,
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

  async function getAutomationCopySettings() {
    const settings = await smb.loadSettings();
    return {
      commentText: normalizeAutomationText(settings?.commentTaskText, 'Спасибо за главу!'),
      replyText: normalizeAutomationText(settings?.commentReplyTaskText, 'Спасибо за ответ!')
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
    const availableCoins = balance.free + balance.paid;
    const candidates = (await fetchShopCustomizationCandidates(progressCb))
      .filter(candidate => candidate.cost <= availableCoins);

    if (!candidates.length) {
      throw new Error(`Не найден доступный предмет кастомизации за монеты. Баланс молний: ${availableCoins}, минимум для покупки: ${SHOP_MIN_CUSTOMIZATION_COST}.`);
    }

    const minCost = Math.min(...candidates.map(candidate => candidate.cost));
    const cheapest = candidates.filter(candidate => candidate.cost === minCost);
    const selected = cheapest[Math.floor(Math.random() * cheapest.length)];

    return {
      selected,
      minCost,
      candidates: cheapest.length,
      balance: availableCoins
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
      url: siteUrl(`/manga/${encodeURIComponent(dir)}/${chapterId}`)
    };
  }

  function isTicketChapterCandidate(chapter) {
    if (!chapter || chapter.is_bought || chapter.is_free_today) return false;
    if (!isLockedChapter(chapter)) return false;
    return Number.parseFloat(String(chapter?.price ?? '').replace(',', '.')) > 0;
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
      message.includes('http 404') ||
      message.includes('не существует') ||
      message.includes('уже бесплатно') ||
      message.includes('already free') ||
      message.includes('not found') ||
      message.includes('выбранная глава уже открыта') ||
      message.includes('стала бесплатной')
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

  async function runTicketSpendViaApi(chapter, progressCb) {
    const chapterId = Number(chapter?.chapterId || 0);
    if (!chapterId) throw new Error('Не найден id платной главы для открытия за тикет.');

    const initialChapter = await fetchTicketChapterState(chapter);
    if (isTicketChapterOpened(initialChapter)) {
      throw new Error('Выбранная глава уже открыта или стала бесплатной.');
    }

    const beforeBalances = await getTicketSpendBalances();
    if (beforeBalances.tickets <= 0) {
      throw new Error('На аккаунте нет тикетов для открытия платной главы.');
    }

    progressCb?.('Открываю главу через /api/billing/buy-chapter/ за тикет...');
    const response = await smb.apiPost('/api/billing/buy-chapter/', {
      chapter: chapterId,
      chapter_id: chapterId,
      ticket: true,
      tickets: true,
      use_ticket: true,
      use_tickets: true,
      currency: 'tickets'
    });

    const freshChapter = await fetchTicketChapterState(chapter);
    const afterBalances = await getTicketSpendBalances();
    const spentTicket = beforeBalances.tickets > afterBalances.tickets;
    const spentLightning = beforeBalances.lightning > afterBalances.lightning;

    if (!isTicketChapterOpened(freshChapter) && !spentTicket) {
      throw new Error(smb.extractApiErrorMessage(response) || 'API не подтвердил открытие главы за тикет.');
    }

    if (!spentTicket && spentLightning) {
      throw new Error('Глава открылась, но баланс молний уменьшился вместо тикетов.');
    }

    return {
      purchased: true,
      method: 'buy-chapter',
      chapterId,
      beforeTickets: beforeBalances.tickets,
      afterTickets: afterBalances.tickets,
      chapter: freshChapter || null
    };
  }

  async function buildTicketSpendPlan(progressCb) {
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
      const pageLimit = onlyLicensed ? 6 : 4;
      for (let page = 1; page <= pageLimit && dirs.length < TICKET_TITLE_POOL_LIMIT; page += 1) {
        const payload = await fetchCatalog({
          count: 30,
          ordering: '-score',
          page
        }).catch(() => null);
        for (const title of payload?.results || []) {
          const dir = String(title?.dir || '').trim();
          if (!dir || seen.has(dir) || bundleBlacklist.has(dir)) continue;
          if (onlyLicensed && !title?.is_licensed) continue;
          seen.add(dir);
          dirs.push(dir);
          if (dirs.length >= TICKET_TITLE_POOL_LIMIT) break;
        }
        if (!payload?.next) break;
      }
    }

    if (!dirs.length) {
      throw new Error(onlyLicensed
        ? 'Не нашлось лицензированных тайтлов для покупки главы. Укажи тайтлы вручную в настройках или выключи «только лицензия».'
        : 'Не нашлось тайтлов для покупки главы.');
    }

    const candidates = [];
    const shuffledDirs = shuffleArray(dirs);
    for (const dir of shuffledDirs) {
      const titleCandidates = await fetchPaidTicketChaptersFromTitle(dir, progressCb);
      candidates.push(...titleCandidates);
      if (titleCandidates.length) {
        progressCb?.(`Найдено вариантов за тикет: ${candidates.length}. Последний тайтл: ${titleCandidates[0].titleName}.`);
      }
      if (candidates.length >= TICKET_CANDIDATE_LIMIT) break;
    }

    const shuffledCandidates = shuffleArray(candidates);
    if (shuffledCandidates.length) {
      return {
        ticketBalance,
        chapter: shuffledCandidates[0],
        candidates: shuffledCandidates
      };
    }

    throw new Error('Не удалось найти платную некупленную главу, которую можно открыть за тикет.');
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

  async function runTicketSpendTask(task, progressCb) {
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

    progressCb?.('Подбираю платную главу для открытия за тикет...');
    const plan = await buildTicketSpendPlan(progressCb);
    const candidates = Array.isArray(plan.candidates) && plan.candidates.length
      ? plan.candidates
      : [plan.chapter].filter(Boolean);
    let response = null;
    let purchasedChapter = null;
    const errors = [];

    for (let index = 0; index < candidates.length && !response?.purchased; index += 1) {
      const chapter = candidates[index];
      progressCb?.(`Открываю за тикет: ${chapter.titleName}, глава ${chapter.chapterIndex || chapter.chapterId} (${index + 1}/${candidates.length}).`);

      let apiError = null;
      let iframeError = null;
      try {
        response = await runTicketSpendViaApi(chapter, progressCb);
      } catch (error) {
        apiError = error;
        if (isSkippableTicketChapterError(error)) {
          errors.push(`${chapter.titleName} #${chapter.chapterIndex || chapter.chapterId}: ${error?.message || error}`);
          progressCb?.(`Глава не подходит для тикета, беру следующую: ${chapter.titleName}.`);
          response = null;
          continue;
        }
        progressCb?.(`API-открытие не сработало, пробую iframe: ${error?.message || error}`);
      }

      try {
        if (!response?.purchased) {
          response = await runTicketSpendInIframe(chapter.url, progressCb);
        }
      } catch (error) {
        iframeError = error;
        progressCb?.(`Iframe-открытие не сработало, пробую background: ${error?.message || error}`);
      }

      if (!response?.purchased) {
        try {
          response = await sendRuntimeMessage({
            type: 'smbp_run_ticket_spend_task',
            url: chapter.url
          });
        } catch (error) {
          const parts = [];
          if (apiError) parts.push(`API: ${apiError.message || apiError}`);
          if (iframeError) parts.push(`Iframe: ${iframeError.message || iframeError}`);
          parts.push(`background: ${error?.message || error}`);
          errors.push(`${chapter.titleName} #${chapter.chapterIndex || chapter.chapterId}: ${parts.join('; ')}`);
          progressCb?.(`Пропускаю главу, пробую следующую: ${chapter.titleName}.`);
          response = null;
          continue;
        }
      }

      if (response?.purchased) {
        purchasedChapter = chapter;
        break;
      }

      errors.push(`${chapter.titleName} #${chapter.chapterIndex || chapter.chapterId}: ${response?.error || 'сайт не подтвердил покупку'}`);
      progressCb?.(`Пропускаю главу, пробую следующую: ${chapter.titleName}.`);
      response = null;
    }

    if (!response?.purchased || !purchasedChapter) {
      throw new Error(errors.slice(-3).join(' | ') || 'Сайт не подтвердил покупку главы за тикет.');
    }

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

  async function openConfiguredDeck(deckIdSource, progressCb) {
    const user = await getCurrentUserProfile();
    const currentUserId = Number(user?.id || 0);
    if (!currentUserId) {
      throw new Error('Не удалось определить текущий аккаунт для открытия пака.');
    }
    const deckCandidates = await getDeckIdCandidatesFromValue(deckIdSource);
    let deckId = null;
    let deckMeta = null;
    let deckInstanceId = null;

    progressCb?.(`Рщу неоткрытую колоду среди паков: ${deckCandidates.join(', ')}...`);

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
        canChoose: index < 3 || Boolean(user?.is_premium)
      };
    });

    if (typeof smb.showDeckChoiceModal !== 'function') {
      throw new Error('Модалка выбора карт не инициализирована.');
    }

    progressCb?.('Колода открыта. Выбери карту в окне SailorM...');
    const chosenCard = await smb.showDeckChoiceModal({
      deckName: deckMeta?.name || 'Колода',
      premiumAvailable: Boolean(user?.is_premium),
      cards
    });

    progressCb?.(`Забираю карту: ${chosenCard.label}`);
    await chooseInventoryDeckCard(deckInstanceId, chosenCard.id);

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
    const payload = await smb.apiGet(`/api/v2/inventory/cards/has_cards/?${query}`).catch(() => []);
    const rawItems = Array.isArray(payload)
      ? payload
      : Array.isArray(payload?.results)
        ? payload.results
        : [];
    const ownedIds = rawItems.map(item => Number(item?.card_id || item?.id || item)).filter(id => id > 0);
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
    const deckResult = await openConfiguredDeck(deckCandidates, progressCb);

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

  async function runCardUpgradeTask(task, progressCb) {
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

    const selected = pickAutoUpgradeCandidate(plan);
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
    const plan = await buildSearchTaskPlan(beforeTask);

    if (!plan.selectedTitles.length) {
      throw new Error('Не удалось найти подходящие главы для этой задачи.');
    }

    const remaining = Math.max(0, goal - currentProgress);
    const candidateCount = Math.min(
      plan.selectedTitles.length,
      Math.max(remaining + 2, remaining * 2, 4)
    );
    const selectedTitles = plan.selectedTitles.slice(0, candidateCount || plan.selectedTitles.length);
    const batchResult = await executeTaskBatches(selectedTitles, {
      taskId: beforeTask.id,
      initialTask: beforeTask,
      initialProgress: currentProgress,
      goal,
      batchSize: 1,
      delayBetweenBatches: 650,
      attempts: 10,
      delayMs: 450,
      progressCb,
      batchStartMessage: (currentBatch, totalBatches) => `Открываю главы пакетами: ${currentBatch}/${totalBatches}`,
      maxNoProgressItems: 3,
      runItem: async title => {
        progressCb?.(`Отмечаю главу: ${getReadableTitleName(title)}`);
        await submitChapterView(title.chapterId);
        await rememberViewedChapter(title.chapterId, 'reading');
        await rememberVisitedTitle(beforeTask.id, title.dir);
        return title;
      },
      onNoProgress: title => `Без прироста: ${getReadableTitleName(title)}`
    });

    const openedTitles = batchResult.processedItems;
    let finalTask = batchResult.finalTask || beforeTask;
    currentProgress = batchResult.currentProgress;

    for (const failure of batchResult.failures || []) {
      if (!failure?.item?.dir) continue;
      await rememberFailedSearchTitle(beforeTask.id, failure.item.dir);
      await rememberBlacklistedTitle(failure.item.dir, 'search_failure', `search:${getSearchField(beforeTask)}`);
    }

    for (const title of batchResult.noProgressItems || []) {
      if (!title?.dir) continue;
      await rememberFailedSearchTitle(beforeTask.id, title.dir);
      await rememberBlacklistedTitle(title.dir, 'no_progress', `search:${getSearchField(beforeTask)}`);
    }

    if (Number(finalTask?.progress || 0) <= Number(beforeTask.progress || 0)) {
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

    for (let round = 1; round <= 3 && currentProgress < goal; round += 1) {
      const progressBeforeRound = currentProgress;
      progressCb?.(round === 1
        ? 'Подбираю новые тайтлы через каталог /manga...'
        : `Добираю оставшиеся новые тайтлы: раунд ${round}/3...`);

      const plan = await buildWorldTravelPlan(finalTask);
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
      const batchResult = await executeTaskBatches(selectedTitles, {
        taskId: beforeTask.id,
        initialTask: finalTask,
        initialProgress: currentProgress,
        goal,
        batchSize: 1,
        delayBetweenBatches: 950,
        attempts: 12,
        delayMs: 550,
        progressCb,
        batchStartMessage: (currentBatch, totalBatches) => `Открываю новые тайтлы по одному: ${currentBatch}/${totalBatches}`,
        maxNoProgressItems: 3,
        runItem: async title => {
          progressCb?.(`Отмечаю новый тайтл: ${getReadableTitleName(title)}`);
          await submitChapterView(title.chapterId);
          await rememberVisitedTitle(beforeTask.id, title.dir);
          await rememberViewedChapter(title.chapterId, 'reading');
          return title;
        },
        onNoProgress: title => `Без прироста: ${getReadableTitleName(title)}`
      });

      openedTitles.push(...batchResult.processedItems);
      finalTask = batchResult.finalTask || finalTask;
      currentProgress = batchResult.currentProgress;

      for (const failure of batchResult.failures || []) {
        if (!failure?.item?.dir) continue;
        await rememberFailedSearchTitle(beforeTask.id, failure.item.dir);
        await rememberBlacklistedTitle(failure.item.dir, 'world_failure', 'reading');
      }

      for (const title of batchResult.noProgressItems || []) {
        if (!title?.dir) continue;
        await rememberFailedSearchTitle(beforeTask.id, title.dir);
        await rememberBlacklistedTitle(title.dir, 'no_progress', 'reading');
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
      claimed
    };
  }

  async function runFastChapterReadChunks(chapters, options) {
    const {
      taskId,
      initialTask,
      initialProgress,
      goal,
      progressCb
    } = options;

    let currentProgress = Number(initialProgress || 0);
    let finalTask = initialTask || null;
    const processedItems = [];
    const failures = [];
    const noProgressItems = [];
    const chunks = [];
    let noProgressStreak = 0;

    for (let index = 0; index < chapters.length; index += READING_FAST_CHUNK_SIZE) {
      chunks.push(chapters.slice(index, index + READING_FAST_CHUNK_SIZE));
    }

    for (let chunkIndex = 0; chunkIndex < chunks.length && currentProgress < goal; chunkIndex += 1) {
      const chunk = chunks[chunkIndex];
      const progressBeforeChunk = currentProgress;
      progressCb?.(`Читаю главы быстрыми сериями: ${chunkIndex + 1}/${chunks.length}`);

      for (const chapter of chunk) {
        try {
          progressCb?.(`Отмечаю главу: ${getReadableChapterLabel(chapter)}`);
          await submitChapterView(chapter.chapterId);
          await rememberViewedChapter(chapter.chapterId, 'reading');
          processedItems.push(chapter);
        } catch (error) {
          failures.push({ item: chapter, error });
        }

        if (chapter !== chunk[chunk.length - 1]) {
          await smb.sleep(READING_FAST_ITEM_DELAY_MS);
        }
      }

      const expectedProgress = Math.min(goal, progressBeforeChunk + chunk.length);
      finalTask = await waitForTaskUpdate(
        taskId,
        nextTask => Number(nextTask.progress || 0) >= expectedProgress || smb.isTaskReady(nextTask),
        {
          attempts: READING_FAST_SETTLE_ATTEMPTS,
          delayMs: READING_FAST_SETTLE_DELAY_MS,
          initialTask: finalTask
        }
      );

      if (Number(finalTask?.progress || 0) > currentProgress) {
        currentProgress = Number(finalTask.progress || 0);
        noProgressStreak = 0;
        progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
      } else {
        noProgressItems.push(...chunk);
        noProgressStreak += 1;
        progressCb?.('Быстрая серия выполнена без прироста прогресса.');
      }

      if (Number(finalTask?.progress || 0) >= goal || smb.isTaskReady(finalTask)) {
        break;
      }

      if (noProgressStreak >= 2) {
        progressCb?.('Останавливаю чтение: сайт принял действия, но battlepass не увеличил прогресс.');
        break;
      }
    }

    return { processedItems, failures, noProgressItems, finalTask, currentProgress };
  }

  async function runFastChapterLikeChunks(chapters, options) {
    const {
      taskId,
      initialTask,
      initialProgress,
      goal,
      progressCb
    } = options;

    let currentProgress = Number(initialProgress || 0);
    let finalTask = initialTask || null;
    const processedItems = [];
    const failures = [];
    const noProgressItems = [];
    const chunks = [];
    let noProgressStreak = 0;

    for (let index = 0; index < chapters.length; index += LIKE_FAST_CHUNK_SIZE) {
      chunks.push(chapters.slice(index, index + LIKE_FAST_CHUNK_SIZE));
    }

    for (let chunkIndex = 0; chunkIndex < chunks.length && currentProgress < goal; chunkIndex += 1) {
      const chunk = chunks[chunkIndex];
      const progressBeforeChunk = currentProgress;
      progressCb?.(`Ставлю лайки быстрыми сериями: ${chunkIndex + 1}/${chunks.length}`);

      for (const chapter of chunk) {
        try {
          progressCb?.(`Ставлю лайк: ${getReadableChapterLabel(chapter)}`);
          await submitChapterLike(chapter.chapterId);
          processedItems.push(chapter);
        } catch (error) {
          failures.push({ item: chapter, error });
        }

        if (chapter !== chunk[chunk.length - 1]) {
          await smb.sleep(LIKE_FAST_ITEM_DELAY_MS);
        }
      }

      const expectedProgress = Math.min(goal, progressBeforeChunk + chunk.length);
      finalTask = await waitForTaskUpdate(
        taskId,
        nextTask => Number(nextTask.progress || 0) >= expectedProgress || smb.isTaskReady(nextTask),
        {
          attempts: LIKE_FAST_SETTLE_ATTEMPTS,
          delayMs: LIKE_FAST_SETTLE_DELAY_MS,
          initialTask: finalTask
        }
      );

      if (Number(finalTask?.progress || 0) > currentProgress) {
        currentProgress = Number(finalTask.progress || 0);
        noProgressStreak = 0;
        progressCb?.(`Прогресс вырос: ${currentProgress} / ${goal}`);
      } else {
        noProgressItems.push(...chunk);
        noProgressStreak += 1;
        progressCb?.('Быстрая серия лайков выполнена без прироста прогресса.');
      }

      if (Number(finalTask?.progress || 0) >= goal || smb.isTaskReady(finalTask)) {
        break;
      }

      if (noProgressStreak >= 2) {
        progressCb?.('Останавливаю лайки: сайт принял действия, но battlepass не увеличил прогресс.');
        break;
      }
    }

    return { processedItems, failures, noProgressItems, finalTask, currentProgress };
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

      if (Number(finalTask?.progress || 0) < goal && Number(finalTask?.progress || 0) > progressBeforeWait) {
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

      for (const failure of batchResult.failures || []) {
        if (failure?.item?.dir) await rememberBlacklistedTitle(failure.item.dir, 'reading_failure', 'reading');
      }
      for (const chapter of batchResult.noProgressItems || []) {
        if (chapter?.dir) await rememberBlacklistedTitle(chapter.dir, 'no_progress', 'reading');
      }

      if (currentProgress <= progressBeforeRound) {
        throw new Error('Сайт принял чтение глав, но battlepass не увеличил прогресс задачи.');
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
    const plan = await buildLikePlan(beforeTask);

    if (!plan.selectedChapters.length) {
      throw new Error('Не удалось найти доступные нелайкнутые главы.');
    }

    const batchResult = await runFastChapterLikeChunks(plan.selectedChapters, {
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

    if (Number(finalTask?.progress || 0) < goal && Number(finalTask?.progress || 0) > Number(beforeTask.progress || 0)) {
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

    if (Number(finalTask?.progress || 0) <= Number(beforeTask.progress || 0)) {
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

    for (const entry of plan.selectedUserIds) {
      if (currentProgress >= goal) break;

      progressCb?.(`\u041e\u0442\u043f\u0440\u0430\u0432\u043b\u044f\u044e \u0437\u0430\u044f\u0432\u043a\u0443 \u0432 \u0434\u0440\u0443\u0437\u044c\u044f: ${entry.username}`);
      await submitFriendRequest(plan.currentUserId, entry.userId);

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
    buildStateFromPayloads,
    loadRewardsState,
    buildRewardsStateFromPayload,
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






/* ==================== ui.js ==================== */
(() => {
  const smb = window.SMBP;
  if (!smb?.tasks) return;
  let currentRouteKey = '';
  let activeShellView = '';
  let initScheduled = false;
  let activeTasksPageCleanup = null;
  const activeRunnerLocks = new Set();
  const TASKS_BACKGROUND_REFRESH_MS = 12000;
  const TASK_RUN_TIMEOUT_MS = 180000;
  const DAILY_TASK_EXP_STORE_KEY = 'smbp-daily-task-exp';

  const t = {
    close: '\u00d7',
    ready: '\u0413\u043e\u0442\u043e\u0432\u043e',
    doneChip: '\u0412\u044b\u043f\u043e\u043b\u043d\u0435\u043d\u043e',
    readyChip: '\u041c\u043e\u0436\u043d\u043e \u0437\u0430\u0431\u0440\u0430\u0442\u044c',
    dailyExpTitle: 'EXP за день',
    dailyExpReset: 'Сброс в 00:00 МСК',
    taskExp: exp => `+${exp} EXP`,
    tasks: '\u0417\u0430\u0434\u0430\u0447\u0438',
    progress: '\u041f\u0440\u043e\u0433\u0440\u0435\u0441\u0441',
    loadingBattlepass: '\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u044e battlepass...',
    loadingOverview: '\u0421\u043e\u0431\u0438\u0440\u0430\u044e \u0441\u0432\u043e\u0434\u043a\u0443 battlepass...',
    loadingRewards: '\u0417\u0430\u0433\u0440\u0443\u0436\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u044b battlepass...',
    refresh: '\u041e\u0431\u043d\u043e\u0432\u0438\u0442\u044c',
    runAvailable: '\u0412\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u043e\u0435',
    claimReady: '\u0417\u0430\u0431\u0440\u0430\u0442\u044c \u0433\u043e\u0442\u043e\u0432\u044b\u0435',
    claimRewards: '\u0417\u0430\u0431\u0440\u0430\u0442\u044c \u043d\u0430\u0433\u0440\u0430\u0434\u044b',
    hidePaidRewards: '\u0421\u043a\u0440\u044b\u0442\u044c Paid',
    showPaidRewards: '\u041f\u043e\u043a\u0430\u0437\u0430\u0442\u044c Paid',
    loadingTasks: '\u0427\u0438\u0442\u0430\u044e \u0437\u0430\u0434\u0430\u0447\u0438 battlepass \u0447\u0435\u0440\u0435\u0437 API...',
    loadingRewardsState: '\u0427\u0438\u0442\u0430\u044e \u043d\u0430\u0433\u0440\u0430\u0434\u044b battlepass \u0447\u0435\u0440\u0435\u0437 API...',
    noTasks: '\u0417\u0430\u0434\u0430\u0447\u0438 \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d\u044b.',
    noAutoTasks: '\u041d\u0435\u0442 \u0430\u0432\u0442\u043e-\u0437\u0430\u0434\u0430\u0447 \u0434\u043b\u044f \u0437\u0430\u043f\u0443\u0441\u043a\u0430.',
    noRewards: '\u041d\u0430\u0433\u0440\u0430\u0434\u044b \u043d\u0435 \u043d\u0430\u0439\u0434\u0435\u043d\u044b.',
    done: '\u0412\u044b\u043f\u043e\u043b\u043d\u0435\u043d\u043e',
    gameTasks: '\u0410\u0432\u0442\u043e-\u0437\u0430\u0434\u0430\u0447\u0438',
    gameTasksDesc: '\u041f\u043e\u0434\u0434\u0435\u0440\u0436\u0438\u0432\u0430\u044e\u0442\u0441\u044f \u043c\u0438\u043d\u0438-\u0438\u0433\u0440\u044b, \u0436\u0430\u043d\u0440\u044b \u0438 \u043a\u0430\u0442\u0435\u0433\u043e\u0440\u0438\u0438.',
    openGame: '\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u0438\u0433\u0440\u0443',
    runNewTitles: '\u0412\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u043d\u043e\u0432\u044b\u043c\u0438 \u0442\u0430\u0439\u0442\u043b\u0430\u043c\u0438',
    readViaApi: '\u0427\u0438\u0442\u0430\u0442\u044c \u0447\u0435\u0440\u0435\u0437 API',
    likeViaApi: '\u041b\u0430\u0439\u043a\u0430\u0442\u044c \u0447\u0435\u0440\u0435\u0437 API',
    rateViaApi: '\u041e\u0446\u0435\u043d\u0438\u0442\u044c \u0447\u0435\u0440\u0435\u0437 API',
    replyAndDelete: '\u041e\u0442\u0432\u0435\u0442\u0438\u0442\u044c \u0438 \u0443\u0434\u0430\u043b\u0438\u0442\u044c',
    rateOpinion: '\u041e\u0446\u0435\u043d\u0438\u0442\u044c \u043c\u043d\u0435\u043d\u0438\u0435',
    runHidden: '\u0412\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u0441\u043a\u0440\u044b\u0442\u043e',
    runViaApi: '\u0412\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u0447\u0435\u0440\u0435\u0437 API',
    writeAndDelete: '\u041d\u0430\u043f\u0438\u0441\u0430\u0442\u044c \u0438 \u0443\u0434\u0430\u043b\u0438\u0442\u044c',
    voteSimilar: '\u041e\u0446\u0435\u043d\u0438\u0442\u044c \u043f\u043e\u0445\u043e\u0436\u0435\u0435',
    visitProfile: '\u041f\u043e\u0441\u0435\u0442\u0438\u0442\u044c \u043f\u0440\u043e\u0444\u0438\u043b\u044c',
    sendFriendRequest: '\u041e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0443',
    sendGuildRequests: '\u041f\u043e\u0434\u0430\u0442\u044c \u0437\u0430\u044f\u0432\u043a\u0438',
    sendExchange: '\u041e\u0442\u043f\u0440\u0430\u0432\u0438\u0442\u044c \u043e\u0431\u043c\u0435\u043d',
    useInventory: '\u0427\u0435\u0440\u0435\u0437 \u0438\u043d\u0432\u0435\u043d\u0442\u0430\u0440\u044c',
    spendTicket: 'Открыть за тикет',
    openDeck: '\u041e\u0442\u043a\u0440\u044b\u0442\u044c \u043a\u043e\u043b\u043e\u0434\u0443',
    runViaCatalog: '\u0412\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u0447\u0435\u0440\u0435\u0437 \u043a\u0430\u0442\u0430\u043b\u043e\u0433',
    previewPlan: 'План',
    dryRunTitle: name => `DRY-RUN: ${name}`,
    dryRunExpected: progress => `Ожидаемый прогресс: ${progress}`,
    dryRunSelected: count => `Выбрано: ${count}`,
    dryRunRequests: count => `Запросов в плане: ${count}`,
    duplicateRun: 'Эта задача уже выполняется.',
    alreadyRunning: label => `\u0423\u0436\u0435 \u0432\u044b\u043f\u043e\u043b\u043d\u044f\u0435\u0442\u0441\u044f \u0437\u0430\u0434\u0430\u0447\u0430: ${label}`,
    claimedTasks: count => `\u0417\u0430\u0431\u0440\u0430\u043d\u043e \u0437\u0430\u0434\u0430\u0447: ${count}`,
    claimedRewards: count => `\u0417\u0430\u0431\u0440\u0430\u043d\u043e \u043d\u0430\u0433\u0440\u0430\u0434: ${count}`,
    progressToast: (name, progress, goal) => `\u041f\u0440\u043e\u0433\u0440\u0435\u0441\u0441 ${name}: ${progress}/${goal}`,
    runningTask: name => `\u0417\u0430\u043f\u0443\u0441\u043a\u0430\u044e: ${name}`,
    taskFailed: error => `\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0432\u044b\u043f\u043e\u043b\u043d\u0438\u0442\u044c \u0437\u0430\u0434\u0430\u0447\u0443: ${error}`,
    loaded: (name, progress, goal) => `${name}: ${progress} / ${goal}`,
    failedLoad: error => `\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0433\u0440\u0443\u0437\u0438\u0442\u044c battlepass: ${error}`,
    waitCurrent: '\u0421\u043d\u0430\u0447\u0430\u043b\u0430 \u0434\u043e\u0436\u0434\u0438\u0441\u044c \u0437\u0430\u0432\u0435\u0440\u0448\u0435\u043d\u0438\u044f \u0442\u0435\u043a\u0443\u0449\u0435\u0439 \u0437\u0430\u0434\u0430\u0447\u0438.',
    checkingReady: '\u041f\u0440\u043e\u0432\u0435\u0440\u044f\u044e \u0433\u043e\u0442\u043e\u0432\u044b\u0435 \u0437\u0430\u0434\u0430\u043d\u0438\u044f...',
    runAvailableStart: '\u0421\u043e\u0431\u0438\u0440\u0430\u044e \u043e\u0447\u0435\u0440\u0435\u0434\u044c \u0430\u0432\u0442\u043e-\u0437\u0430\u0434\u0430\u0447...',
    noReady: '\u0413\u043e\u0442\u043e\u0432\u044b\u0445 \u0437\u0430\u0434\u0430\u0447 \u0441\u0435\u0439\u0447\u0430\u0441 \u043d\u0435\u0442.',
    noReadyRewards: '\u0414\u043e\u0441\u0442\u0443\u043f\u043d\u044b\u0445 \u043d\u0430\u0433\u0440\u0430\u0434 \u0441\u0435\u0439\u0447\u0430\u0441 \u043d\u0435\u0442.',
    checkingRewards: '\u041f\u0440\u043e\u0432\u0435\u0440\u044f\u044e \u0434\u043e\u0441\u0442\u0443\u043f\u043d\u044b\u0435 \u043d\u0430\u0433\u0440\u0430\u0434\u044b...',
    failedClaim: error => `\u041d\u0435 \u0443\u0434\u0430\u043b\u043e\u0441\u044c \u0437\u0430\u0431\u0440\u0430\u0442\u044c \u043d\u0430\u0433\u0440\u0430\u0434\u044b: ${error}`,
    deckModalTitle: '\u0412\u044b\u0431\u043e\u0440 \u043a\u0430\u0440\u0442\u044b',
    deckModalDesc: '\u041a\u043e\u043b\u043e\u0434\u0430 \u0443\u0436\u0435 \u043e\u0442\u043a\u0440\u044b\u0442\u0430. \u0412\u044b\u0431\u0435\u0440\u0438 \u043a\u0430\u0440\u0442\u0443, \u043a\u043e\u0442\u043e\u0440\u0443\u044e \u0445\u043e\u0447\u0435\u0448\u044c \u0437\u0430\u0431\u0440\u0430\u0442\u044c \u0432 \u0438\u043d\u0432\u0435\u043d\u0442\u0430\u0440\u044c.',
    deckPremiumAvailable: '\u041f\u0440\u0435\u043c\u0438\u0443\u043c \u0441\u043b\u043e\u0442 \u0434\u043e\u0441\u0442\u0443\u043f\u0435\u043d',
    deckPremiumLocked: '\u041f\u0440\u0435\u043c\u0438\u0443\u043c \u0441\u043b\u043e\u0442 \u043d\u0435\u0434\u043e\u0441\u0442\u0443\u043f\u0435\u043d',
    deckPremiumOnly: '\u0422\u043e\u043b\u044c\u043a\u043e \u0434\u043b\u044f \u043f\u0440\u0435\u043c\u0438\u0443\u043c\u0430',
    deckPickCard: '\u0417\u0430\u0431\u0440\u0430\u0442\u044c \u0432\u044b\u0431\u0440\u0430\u043d\u043d\u0443\u044e',
    deckCancel: '\u041e\u0442\u043c\u0435\u043d\u0430',
    deckChoiceCancelled: '\u0412\u044b\u0431\u043e\u0440 \u043a\u0430\u0440\u0442\u044b \u043e\u0442\u043c\u0435\u043d\u0451\u043d.',
    cards: '\u041a\u0430\u0440\u0442\u044b',
    solved: '\u0420\u0435\u0448\u0435\u043d\u043e',
    solve: '\u0420\u0435\u0448\u0438\u0442\u044c',
    stop: '\u0421\u0442\u043e\u043f',
    mode: '\u0420\u0435\u0436\u0438\u043c',
    answers: '\u041e\u0442\u0432\u0435\u0442\u043e\u0432',
    autoPlay: '\u0410\u0432\u0442\u043e-\u0438\u0433\u0440\u0430',
    start: '\u0421\u0442\u0430\u0440\u0442',
    autoPlayOn: '\u0410\u0432\u0442\u043e-\u0438\u0433\u0440\u0430 \u0432\u043a\u043b\u044e\u0447\u0435\u043d\u0430.',
    autoPlayOff: '\u0410\u0432\u0442\u043e-\u0438\u0433\u0440\u0430 \u0432\u044b\u043a\u043b\u044e\u0447\u0435\u043d\u0430.',
    points: '\u0422\u043e\u0447\u0435\u043a',
    found: '\u041d\u0430\u0439\u0434\u0435\u043d\u043e',
    scan: '\u0421\u043a\u0430\u043d',
    autoClick: '\u0410\u0432\u0442\u043e-\u043a\u043b\u0438\u043a',
    openSettings: 'Настройки',
    openSettingsHint: 'SailorM Battlepass',
    settingsCardTitle: 'SailorM Battlepass',
    settingsCardDesc: 'Настройки автоматизации',
    settingsDialogTitle: 'Настройки SailorM',
    relatedLikeTasks: 'Связанные лайк-задачи',
    overviewDone: 'Закрыто',
    overviewAuto: 'Авто',
    overviewReadyRewards: 'Награды',
    overviewAccount: 'Аккаунт',
    overviewNickname: 'Ник',
    overviewUserId: 'ID',
    overviewBlacklist: 'Blacklist',
    queueTitle: 'Очередь выполнения',
    queueEmpty: 'Очередь пока пустая.',
    queuePending: 'Ожидает',
    queueRunning: 'Выполняется',
    queueDone: 'Готово',
    queueError: 'Ошибка',
    queueSkipped: 'Пропущено',
    autoRunDone: (done, failed) => `Автозапуск завершён: ${done} готово, ${failed} ошибок.`,
    taskStateIdle: 'Ожидает',
    taskStateReady: 'К сбору',
    taskStateRunning: 'В работе',
    taskStateError: 'Ошибка',
    taskStateManual: 'Ручное',
    executionHistoryTitle: 'История выполнений',
    executionHistoryEmpty: 'История пока пустая.',
    settingsDialogDesc: 'Настройки автоматизации задач SailorM.',
    settingsDeckIds: 'Паки для карточек',
    settingsDeckIdsDesc: 'Выбери неоткрытый пак из инвентаря. В списке видно название и количество.',
    settingsDeckLoading: 'Загружаю доступные паки...',
    settingsDeckLoaded: count => `Доступно паков: ${count}. Выбор сохраняется сразу.`,
    settingsDeckEmpty: 'Неоткрытые паки не найдены. Оставлен текущий ID.',
    settingsDeckLoadFailed: error => `Не удалось загрузить список паков: ${error}`,
    settingsDeckTest: 'Открыть указанный пак',
    settingsDeckTestRunning: 'Проверяю открытие пака...',
    settingsDeckTestDone: result => `Пак #${result.deckId} открыт, выбрана карта: ${result.chosenCard?.label || 'карта'}.`,
    settingsCommentText: 'Текст комментария',
    settingsCommentTextDesc: 'Сообщение для задач, где расширение пишет новый комментарий.',
    settingsReplyText: 'Текст ответа',
    settingsReplyTextDesc: 'Сообщение для задач, где расширение отвечает на чужой комментарий.',
    settingsBlacklist: 'Черный список тайтлов',
    settingsBlacklistDesc: 'Один тайтл на строку. Формат: scope:dir:reason. Можно оставить только dir.',
    settingsBlacklistAdd: 'Добавить тайтл',
    settingsBlacklistPlaceholder: 'solo-leveling_ или reading:solo-leveling_:licensed',
    settingsReset: 'Сбросить',
    settingsClose: 'Закрыть',
    settingsSaved: 'Настройки сохранены автоматически.',
    settingsResetDone: 'Настройки сброшены к значениям по умолчанию.',
    statusIdle: 'Ожидание',
    statusRunning: 'Выполняется',
    statusDone: 'Готово',
    statusError: 'Ошибка',
    currentTask: 'Текущая задача',
    noCurrentTask: 'Сейчас ничего не выполняется.',
    lastActions: 'Последние действия',
    noActions: 'Журнал пока пуст.',
    autoSection: 'API-задачи',
    autoSectionDesc: 'Все безопасные автоматические действия собраны здесь.',
    readyTasksSection: 'Задания в ожидании сбора',
    readyTasksSectionDesc: 'Эти задания уже выполнены и ждут получения награды.',
    manualSection: 'Ручные ограничения',
    manualSectionDesc: 'Эти задания пока оставлены без автозапуска, чтобы не задеть чувствительные действия.',
    manualOnly: 'Только вручную',
    rewardsAvailable: 'Доступно',
    rewardsClaimed: 'Забрано',
    rewardsLevel: level => `Уровень ${level}`,
    rewardsVersion: version => version === 'paid' ? 'Paid' : 'Free',
    rewardsLocked: 'Недоступно',
    rewardsNeedExp: 'Не хватает опыта',
    rewardsReady: 'Можно забрать',
    rewardsAlreadyClaimed: 'Уже забрано',
    rewardsPendingSection: 'Не собраны',
    rewardsPendingSectionDesc: 'Доступные и будущие награды.',
    rewardsClaimedSection: 'Уже собраны',
    rewardsClaimedSectionDesc: 'Награды, которые уже отмечены сайтом как полученные.',
    claimReward: 'Забрать',
    taskType: {
      world: 'Новые тайтлы',
      reading: 'Чтение',
      like: 'Лайки',
      expert: 'Оценка',
      reply: 'Ответ',
      opinion: 'Мнение',
      memory: 'Memory',
      game: 'Мини-игра',
      comment: 'Комментарий',
      similar: 'Похожее',
      profile: 'Профиль',
      friend: 'Друзья',
      guild: 'Гильдия',
      exchange: 'Обмен',
      inventory: 'Инвентарь',
      shop: 'Магазин',
      ticket: 'Тикеты',
      cards: 'Карты',
      catalog: 'Каталог',
      minigame: 'Игра',
      task: 'Задача'
    }
  };

  const TASKS_ROUTE = '/user/battlepass/tasks';
  const REWARDS_ROUTE = '/user/battlepass/rewards';
  const OVERVIEW_HASH = '#smbp-overview';
  const SHELL_SETTINGS_HASH = '#smbp-settings';
  const SETTINGS_ROUTE = '/user/settings/main';
  const SETTINGS_HASH = '#smbp';
  const isTasksPage = () => location.pathname === TASKS_ROUTE || /\/user\/battlepass\/tasks\/?$/.test(location.pathname);
  const isRewardsPage = () => location.pathname === REWARDS_ROUTE || /\/user\/battlepass\/rewards\/?$/.test(location.pathname);
  const isOverviewPage = () => isTasksPage() && location.hash === OVERVIEW_HASH;
  const isUserSettingsPage = () => location.pathname === SETTINGS_ROUTE;
  const isSmbpSettingsView = () => isUserSettingsPage() && location.hash === SETTINGS_HASH;
  const isShellSettingsView = () => location.hash === SHELL_SETTINGS_HASH && (isTasksPage() || isRewardsPage() || isUserSettingsPage());

  function injectStyles(targetRoot) {
    const root = targetRoot || document.documentElement;
    if (root.querySelector && root.querySelector('#smbp-style')) return;
    const style = document.createElement('style');
    style.id = 'smbp-style';
    style.textContent = `
      #smbp-fab {
        position: fixed;
        right: max(14px, env(safe-area-inset-right));
        bottom: max(14px, env(safe-area-inset-bottom));
        z-index: 2147483646;
        width: 46px;
        height: 46px;
        border: 1px solid rgba(255,255,255,.1);
        border-radius: 999px;
        background: linear-gradient(180deg, rgba(22,22,26,.96), rgba(10,10,12,.96));
        color: #fff;
        display: flex;
        align-items: center;
        justify-content: center;
        font: 800 17px/1 "Segoe UI", system-ui, sans-serif;
        letter-spacing: .02em;
        box-shadow: 0 12px 30px rgba(0,0,0,.28);
        cursor: pointer;
        user-select: none;
        backdrop-filter: blur(18px);
      }

      #smbp-panel {
        position: fixed;
        left: 50%;
        top: 50%;
        transform: translate(-50%, -50%);
        z-index: 2147483646;
        width: min(1040px, calc(100vw - 24px));
        height: min(820px, calc(100vh - 24px));
        border-radius: 12px;
        overflow: hidden;
        background: #13141a;
        border: 1px solid #22253a;
        box-shadow: 0 16px 40px rgba(0,0,0,.6);
        color: #d8dae8;
        font: 13px/1.4 "Inter", "Segoe UI", system-ui, sans-serif;
        overscroll-behavior: contain;
      }

      #smbp-panel.smbp-hidden { display: none; }
      @media (max-width: 860px) {
        #smbp-panel {
          width: calc(100vw - 20px);
          height: calc(100vh - 20px);
        }
      }
      @media (max-width: 560px) {
        #smbp-fab {
          right: max(10px, env(safe-area-inset-right));
          bottom: max(10px, env(safe-area-inset-bottom));
        }
        #smbp-panel {
          width: calc(100vw - 12px);
          height: calc(100vh - 12px);
          border-radius: 10px;
        }
      }
      .smbp-shell {
        display: grid;
        grid-template-columns: 250px minmax(0, 1fr);
        width: 100%;
        height: 100%;
      }
      .smbp-sidebar {
        display: flex;
        flex-direction: column;
        min-width: 0;
        background: #101116;
        border-right: 1px solid #22253a;
      }
      .smbp-head {
        display: flex;
        align-items: center;
        gap: 10px;
        min-height: 64px;
        padding: 16px 18px;
        border-bottom: 1px solid #22253a;
        background: #0e0f16;
      }
      .smbp-head[data-drag-handle],
      .smbp-main-head[data-drag-handle] {
        cursor: move;
        touch-action: none;
      }
      #smbp-panel.smbp-dragging,
      #smbp-panel.smbp-dragging * {
        user-select: none;
      }
      .smbp-logo {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #191b25;
        color: #f5f7fb;
        font: 800 17px/1 "Inter", "Segoe UI", system-ui, sans-serif;
        letter-spacing: .02em;
        flex: 0 0 auto;
      }
      .smbp-title {
        min-width: 0;
        flex: 1;
      }
      .smbp-title strong {
        display: block;
        color: #f7f8fc;
        font-size: 14px;
        line-height: 1.15;
      }
      .smbp-title span {
        display: block;
        margin-top: 3px;
        color: #8f97a8;
        font-size: 11px;
        line-height: 1.2;
      }
      .smbp-close {
        width: 28px;
        height: 28px;
        border-radius: 8px;
        border: 0;
        background: transparent;
        color: #9aa2b3;
        cursor: pointer;
        font-size: 16px;
        line-height: 1;
        transition: background .16s ease, color .16s ease;
      }
      .smbp-close:hover {
        background: rgba(255,255,255,.06);
        color: #f5f7fb;
      }
      .smbp-nav {
        flex: 1;
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        padding: 14px 10px 12px;
      }
      .smbp-nav-group {
        margin-bottom: 14px;
      }
      .smbp-nav-group:last-child {
        margin-bottom: 0;
      }
      .smbp-nav-label {
        display: block;
        padding: 0 10px 7px;
        color: #778095;
        font-size: 11px;
        font-weight: 700;
        line-height: 1.2;
        text-transform: uppercase;
        letter-spacing: .05em;
      }
      .smbp-nav-link {
        display: flex;
        align-items: center;
        gap: 10px;
        width: 100%;
        min-width: 0;
        margin-bottom: 2px;
        padding: 10px 12px;
        border: 0;
        border-radius: 10px;
        background: transparent;
        color: #cfd5e4;
        text-align: left;
        cursor: pointer;
        transition: background .16s ease, color .16s ease;
      }
      .smbp-nav-link:hover {
        background: rgba(255,255,255,.05);
        color: #fff;
      }
      .smbp-nav-link.is-active {
        background: #1b1e2d;
        color: #fff;
      }
      .smbp-nav-icon {
        width: 24px;
        height: 24px;
        border-radius: 7px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: #191b28;
        color: #9ddab4;
        font: 800 10px/1 "Inter", "Segoe UI", system-ui, sans-serif;
        letter-spacing: .03em;
        flex: 0 0 auto;
      }
      .smbp-nav-copy {
        min-width: 0;
        flex: 1;
      }
      .smbp-nav-copy strong {
        display: block;
        color: inherit;
        font-size: 13px;
        line-height: 1.2;
      }
      .smbp-nav-copy span {
        display: block;
        margin-top: 2px;
        color: #8690a4;
        font-size: 11px;
        line-height: 1.2;
      }
      .smbp-main {
        display: flex;
        flex-direction: column;
        min-width: 0;
        min-height: 0;
      }
      .smbp-main-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        min-height: 64px;
        padding: 16px 20px;
        border-bottom: 1px solid #22253a;
        background: #0e0f16;
      }
      .smbp-main-head strong {
        display: block;
        color: #f7f8fc;
        font-size: 18px;
        line-height: 1.1;
      }
      .smbp-main-head span {
        display: block;
        margin-top: 4px;
        color: #8f97a8;
        font-size: 13px;
        line-height: 1.2;
      }
      .smbp-badge-head {
        padding: 6px 10px;
        border-radius: 999px;
        background: #171925;
        border: 1px solid #26293d;
        color: #c5ccda;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
      }
      .smbp-body {
        min-width: 0;
        min-height: 0;
        overflow: auto;
        overscroll-behavior: contain;
        scrollbar-gutter: stable;
        padding: 22px 24px 24px;
      }
      .smbp-body[data-page="tasks"],
      .smbp-body[data-page="rewards"],
      .smbp-body[data-page="overview"] {
        display: flex;
        flex-direction: column;
        gap: 10px;
        overflow: hidden;
      }
      .smbp-body[data-page="rewards"] {
        gap: 4px;
      }
      .smbp-body[data-page="tasks"] .smbp-overview,
      .smbp-body[data-page="tasks"] .smbp-buttons,
      .smbp-body[data-page="overview"] .smbp-overview,
      .smbp-body[data-page="overview"] .smbp-buttons,
      .smbp-body[data-page="rewards"] .smbp-overview,
      .smbp-body[data-page="rewards"] .smbp-buttons {
        margin-bottom: 0;
        flex: 0 0 auto;
      }
      .smbp-body[data-page="tasks"] .smbp-list,
      .smbp-body[data-page="overview"] .smbp-list,
      .smbp-body[data-page="rewards"] .smbp-list {
        flex: 1 1 auto;
        min-height: 0;
        max-height: none;
        padding-right: 6px;
      }
      @media (max-width: 700px) {
        .smbp-shell {
          grid-template-columns: 1fr;
        }
        .smbp-sidebar {
          border-right: none;
          border-bottom: 1px solid #22253a;
        }
        .smbp-nav {
          padding-top: 10px;
          max-height: 220px;
        }
        .smbp-main-head {
          min-height: 56px;
          padding: 14px 16px;
        }
        .smbp-body {
          padding: 14px 16px 16px;
        }
        .smbp-body[data-page="tasks"],
        .smbp-body[data-page="rewards"] {
          gap: 8px;
        }
      }
      .smbp-overview-dashboard {
        display: grid;
        grid-template-columns: minmax(280px, .9fr) minmax(360px, 1.4fr);
        grid-template-rows: minmax(360px, 1fr) minmax(170px, .45fr);
        gap: 14px;
        width: 100%;
        min-height: 100%;
        flex: 1 1 auto;
      }
      .smbp-body[data-page="overview"] {
        overflow: auto;
      }
      .smbp-overview-panel {
        position: relative;
        overflow: hidden;
        border-radius: 18px;
        border: 1px solid rgba(130,151,185,.26);
        background:
          radial-gradient(circle at 90% 10%, rgba(99,214,151,.13), transparent 30%),
          linear-gradient(180deg, rgba(25,29,40,.96), rgba(13,16,24,.96));
        box-shadow: 0 18px 46px rgba(0,0,0,.24), inset 0 0 0 1px rgba(255,255,255,.025);
      }
      .smbp-overview-panel::before {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(135deg, rgba(121,190,255,.08), transparent 42%);
      }
      .smbp-overview-account {
        min-height: 0;
        padding: 18px;
        display: flex;
        flex-direction: column;
        gap: 16px;
      }
      .smbp-overview-account-main {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: center;
        gap: 14px;
      }
      .smbp-overview-avatar {
        width: 72px;
        height: 72px;
        border-radius: 20px;
        overflow: hidden;
        display: flex;
        align-items: center;
        justify-content: center;
        background: linear-gradient(145deg, rgba(121,190,255,.2), rgba(99,214,151,.14));
        border: 1px solid rgba(255,255,255,.12);
        color: #f7f9ff;
        font-weight: 900;
        font-size: 24px;
        flex: 0 0 auto;
      }
      .smbp-overview-avatar img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .smbp-overview-name {
        min-width: 0;
      }
      .smbp-overview-name span,
      .smbp-overview-panel-title,
      .smbp-overview-metric span,
      .smbp-bp-line span,
      .smbp-overview-badge-state span {
        display: block;
        color: #9aa3b4;
        font-size: 10px;
        font-weight: 800;
        letter-spacing: .02em;
        text-transform: uppercase;
        line-height: 1.15;
        overflow-wrap: anywhere;
      }
      .smbp-overview-name strong {
        display: block;
        margin-top: 5px;
        color: #f6f8ff;
        font-size: 24px;
        line-height: 1.08;
        word-break: break-word;
      }
      .smbp-overview-name small {
        display: block;
        margin-top: 6px;
        color: #b7becd;
        font-size: 13px;
      }
      .smbp-overview-account-grid {
        position: relative;
        z-index: 1;
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        grid-auto-rows: minmax(92px, 1fr);
        gap: 10px;
        margin-top: auto;
      }
      .smbp-overview-metric {
        min-width: 0;
        min-height: 92px;
        padding: 13px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
      }
      .smbp-overview-metric--wide {
        grid-column: span 2;
      }
      .smbp-overview-metric strong {
        display: block;
        margin-top: 9px;
        color: #f7f9ff;
        font-size: 22px;
        line-height: 1;
      }
      .smbp-overview-metric small {
        display: block;
        margin-top: 8px;
        color: #aab2c1;
        font-size: 12px;
        line-height: 1.3;
      }
      .smbp-overview-battlepass {
        min-height: 0;
        padding: 18px;
      }
      .smbp-overview-panel-title {
        position: relative;
        z-index: 1;
        margin-bottom: 10px;
      }
      .smbp-bp-head {
        position: relative;
        z-index: 1;
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 14px;
      }
      .smbp-bp-head strong {
        color: #f7f9ff;
        font-size: 25px;
        line-height: 1.1;
      }
      .smbp-bp-head small {
        display: block;
        margin-top: 7px;
        color: #aab2c1;
        font-size: 13px;
      }
      .smbp-bp-level {
        flex: 0 0 auto;
        padding: 9px 12px;
        border-radius: 999px;
        border: 1px solid rgba(99,214,151,.28);
        background: rgba(99,214,151,.12);
        color: #c9ffd8;
        font-weight: 900;
        font-size: 13px;
      }
      .smbp-bp-progress-wrap {
        position: relative;
        z-index: 1;
        margin-top: 20px;
      }
      .smbp-bp-progress-meta {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        color: #c6cedc;
        font-size: 13px;
        font-weight: 800;
      }
      .smbp-bp-track {
        height: 13px;
        margin-top: 10px;
        overflow: hidden;
        border-radius: 999px;
        background: rgba(255,255,255,.075);
        border: 1px solid rgba(255,255,255,.08);
      }
      .smbp-bp-fill {
        width: 0%;
        height: 100%;
        border-radius: inherit;
        background: linear-gradient(90deg, #79beff, #63d697, #ffd66e);
        box-shadow: 0 0 22px rgba(99,214,151,.22);
      }
      .smbp-bp-grid {
        position: relative;
        z-index: 1;
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 10px;
        margin-top: 16px;
      }
      .smbp-bp-line {
        min-width: 0;
        padding: 13px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
      }
      .smbp-bp-line strong {
        display: block;
        margin-top: 8px;
        color: #f7f9ff;
        font-size: 18px;
        line-height: 1.05;
      }
      .smbp-overview-badge {
        grid-column: 1 / -1;
        min-height: 0;
        padding: 18px;
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .smbp-badge-icon {
        position: relative;
        z-index: 1;
        width: 78px;
        height: 78px;
        border-radius: 20px;
        display: flex;
        align-items: center;
        justify-content: center;
        border: 1px solid rgba(255,255,255,.12);
        background: rgba(255,255,255,.05);
        color: #f7f9ff;
        font-weight: 900;
        flex: 0 0 auto;
        overflow: hidden;
      }
      .smbp-badge-icon img {
        width: 100%;
        height: 100%;
        object-fit: cover;
      }
      .smbp-overview-badge-state {
        position: relative;
        z-index: 1;
        min-width: 0;
        flex: 1 1 auto;
      }
      .smbp-overview-badge-state strong {
        display: block;
        margin-top: 6px;
        color: #f7f9ff;
        font-size: 22px;
        line-height: 1.12;
      }
      .smbp-overview-badge-state small {
        display: block;
        margin-top: 8px;
        color: #aab2c1;
        font-size: 13px;
        line-height: 1.35;
      }
      .smbp-badge-mark {
        position: relative;
        z-index: 1;
        flex: 0 0 auto;
        padding: 9px 12px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 900;
        border: 1px solid rgba(255,255,255,.1);
        background: rgba(255,255,255,.06);
        color: #c9cedb;
      }
      .smbp-overview-badge.is-collected .smbp-badge-mark {
        border-color: rgba(99,214,151,.36);
        background: rgba(99,214,151,.14);
        color: #c9ffd8;
      }
      .smbp-overview-badge.is-missing .smbp-badge-mark {
        border-color: rgba(255,214,110,.32);
        background: rgba(255,214,110,.12);
        color: #ffe7a0;
      }
      .smbp-overview-loading,
      .smbp-overview-error {
        padding: 18px;
        border-radius: 16px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #cdd4e2;
      }
      .smbp-overview-error {
        border-color: rgba(255,115,115,.35);
        background: rgba(255,80,80,.08);
        color: #ffd6d6;
      }
      @media (max-width: 900px) {
        .smbp-overview-dashboard {
          grid-template-columns: 1fr;
        }
      }
      @media (max-width: 620px) {
        .smbp-overview-account-grid,
        .smbp-bp-grid {
          grid-template-columns: 1fr;
        }
        .smbp-overview-metric--wide {
          grid-column: span 1;
        }
        .smbp-overview-badge {
          align-items: flex-start;
          flex-direction: column;
        }
      }
      .smbp-settings-entry {
        position: relative;
        display: flex;
        align-items: center;
        gap: 14px;
        width: 100%;
        margin-top: 12px;
        padding: 14px 16px;
        border-radius: 24px;
        border: 1px solid rgba(152,159,189,.34);
        background: linear-gradient(180deg, rgba(28,29,36,.96), rgba(22,23,29,.96));
        color: #f5f7fb;
        text-align: left;
        cursor: pointer;
        box-shadow: inset 0 0 0 1px rgba(255,255,255,.03);
      }
      .smbp-settings-entry:hover {
        border-color: rgba(99,214,151,.34);
      }
      .smbp-settings-entry-icon {
        width: 48px;
        height: 48px;
        border-radius: 14px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(12,12,16,.82);
        color: #f3f7ff;
        font: 800 18px/1 "Segoe UI", system-ui, sans-serif;
        flex: 0 0 auto;
      }
      .smbp-settings-entry-copy strong {
        display: block;
        font-size: 14px;
        line-height: 1.15;
      }
      .smbp-settings-entry-copy span {
        display: block;
        margin-top: 4px;
        color: #d7deea;
        font-size: 12px;
        line-height: 1.25;
      }
      .smbp-settings-entry [data-state="active"] {
        background: rgba(255,255,255,.08) !important;
        outline: 1px solid rgba(99,214,151,.32) !important;
      }
      .smbp-settings-page {
        display: flex;
        flex-direction: column;
        gap: 14px;
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-page,
      .smbp-settings-page * {
        box-sizing: border-box;
      }
      .smbp-settings-page-head {
        padding: 18px 18px 16px;
        border-radius: 18px;
        border: 1px solid rgba(255,255,255,.08);
        background:
          radial-gradient(circle at top right, rgba(99,214,151,.12), transparent 34%),
          linear-gradient(180deg, rgba(255,255,255,.035), rgba(255,255,255,.018));
      }
      .smbp-settings-page-head strong {
        display: block;
        font-size: 18px;
      }
      .smbp-settings-page-head span {
        display: block;
        margin-top: 6px;
        color: #99a1af;
        font-size: 13px;
        line-height: 1.4;
      }
      .smbp-settings-grid {
        display: grid;
        gap: 12px;
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-card {
        padding: 14px;
        border-radius: 16px;
        border: 1px solid rgba(255,255,255,.07);
        background: rgba(255,255,255,.03);
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-card label,
      .smbp-settings-card strong {
        display: block;
        margin-bottom: 8px;
        font-size: 13px;
        font-weight: 700;
      }
      .smbp-settings-card small {
        display: block;
        margin-top: 4px;
        color: #99a1af;
        font-size: 12px;
        line-height: 1.35;
      }
      .smbp-settings-page input[type="text"],
      .smbp-settings-page select {
        width: 100%;
        min-width: 0;
        max-width: 100%;
        padding: 11px 12px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #f5f7fb;
        font: 13px/1.2 "Segoe UI", system-ui, sans-serif;
      }
      .smbp-settings-page select {
        cursor: pointer;
        appearance: none;
        background:
          linear-gradient(45deg, transparent 50%, #aab3c2 50%) calc(100% - 17px) 50% / 7px 7px no-repeat,
          linear-gradient(135deg, #aab3c2 50%, transparent 50%) calc(100% - 12px) 50% / 7px 7px no-repeat,
          rgba(255,255,255,.035);
        padding-right: 34px;
      }
      .smbp-settings-page select option {
        color: #111827;
        background: #f5f7fb;
      }
      .smbp-settings-page textarea {
        width: 100%;
        min-width: 0;
        max-width: 100%;
        min-height: 82px;
        padding: 11px 12px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #f5f7fb;
        font: 13px/1.4 "Segoe UI", system-ui, sans-serif;
        resize: vertical;
      }
      .smbp-settings-switch {
        align-items: flex-start;
      }
      .smbp-settings-switch-actions {
        display: inline-flex;
        gap: 8px;
        flex: 0 0 auto;
      }
      .smbp-settings-choice {
        min-width: 104px;
        padding: 9px 12px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.12);
        background: rgba(255,255,255,.05);
        color: #f5f7fb;
        font: 700 12px/1 "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
        transition: background .16s ease, border-color .16s ease, color .16s ease, transform .16s ease;
      }
      .smbp-settings-choice:hover {
        transform: translateY(-1px);
      }
      .smbp-settings-choice.is-selected {
        background: rgba(89,196,140,.26);
        border-color: rgba(89,196,140,.42);
        color: #effff4;
      }
      .smbp-settings-state {
        margin-top: 8px;
        color: #99a1af;
        font-size: 12px;
      }
      .smbp-settings-page input[type="color"] {
        width: 48px;
        height: 44px;
        padding: 4px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.08);
        background: transparent;
        flex: 0 0 auto;
      }
      .smbp-settings-page .smbp-settings-switch {
        padding: 14px;
      }
      .smbp-settings-page .smbp-settings-preview {
        padding: 14px;
      }
      .smbp-settings-page .smbp-settings-status {
        margin-top: 2px;
      }
      .smbp-settings-color-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) 48px;
        gap: 8px;
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-actions {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(140px, 1fr));
        gap: 8px;
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-actions .smbp-btn {
        width: 100%;
        min-width: 0;
      }
      .smbp-settings-switch,
      .smbp-settings-field,
      .smbp-settings-preview {
        padding: 12px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.06);
        background: rgba(255,255,255,.028);
      }
      .smbp-settings-switch {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
      }
      .smbp-settings-switch-copy strong {
        display: block;
        font-size: 12px;
      }
      .smbp-settings-switch-copy span {
        display: block;
        margin-top: 4px;
        color: #99a1af;
        font-size: 11px;
        line-height: 1.35;
      }
      .smbp-settings-field label,
      .smbp-settings-preview strong {
        display: block;
        margin-bottom: 7px;
        font-size: 12px;
        font-weight: 700;
      }
      .smbp-settings-field input[type="text"] {
        width: 100%;
        padding: 10px 11px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #f5f7fb;
        font: 12px/1.2 "Segoe UI", system-ui, sans-serif;
      }
      .smbp-settings-field textarea {
        width: 100%;
        min-height: 78px;
        padding: 10px 11px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #f5f7fb;
        font: 12px/1.4 "Segoe UI", system-ui, sans-serif;
        resize: vertical;
      }
      .smbp-settings-field input[type="color"] {
        width: 46px;
        height: 40px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.08);
        background: transparent;
        padding: 3px;
      }
      .smbp-settings-preview-button {
        min-width: 102px;
        height: 40px;
        padding: 0 14px;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #ecfff2;
        font: 700 14px/1 "Segoe UI", system-ui, sans-serif;
        border: 1px solid rgba(99,214,151,.28);
        background: linear-gradient(180deg, rgba(25,96,60,.95), rgba(18,76,48,.95));
      }
      .smbp-settings-status {
        min-height: 16px;
        color: #99a1af;
        font-size: 12px;
      }
      .smbp-overview {
        margin-bottom: 8px;
        padding: 9px 10px 10px;
        border-radius: 12px;
        background:
          radial-gradient(circle at top right, rgba(99,214,151,.09), transparent 42%),
          linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.02));
        border: 1px solid rgba(255,255,255,.06);
      }
      .smbp-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 7px;
        flex-wrap: wrap;
      }
      .smbp-chip {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 8px;
        border-radius: 999px;
        background: rgba(255,255,255,.045);
        border: 1px solid rgba(255,255,255,.06);
        color: #d9dfeb;
        font-size: 10px;
        line-height: 1;
      }
      .smbp-chip strong {
        font-size: 11px;
        font-weight: 800;
        color: #ffffff;
      }
      .smbp-status {
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .smbp-statusbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.06);
        background: rgba(255,255,255,.03);
      }
      .smbp-statusbar strong {
        font-size: 11px;
        line-height: 1;
      }
      .smbp-statusbar span {
        color: #eef2fa;
        font-size: 12px;
        line-height: 1.35;
      }
      .smbp-statusbar--idle { border-color: rgba(255,255,255,.06); background: rgba(255,255,255,.03); }
      .smbp-statusbar--running { border-color: rgba(99,214,151,.24); background: rgba(99,214,151,.09); }
      .smbp-statusbar--done { border-color: rgba(121,190,255,.24); background: rgba(121,190,255,.09); }
      .smbp-statusbar--error { border-color: rgba(255,120,140,.24); background: rgba(255,120,140,.09); }
      .smbp-current {
        padding: 7px 9px;
        border-radius: 9px;
        background: rgba(255,255,255,.02);
        border: 1px solid rgba(255,255,255,.04);
      }
      .smbp-current strong,
      .smbp-log strong {
        display: block;
        margin-bottom: 4px;
        color: #f4f7fc;
        font-size: 10px;
        letter-spacing: .03em;
        text-transform: uppercase;
      }
      .smbp-current span {
        display: block;
        color: #dfe6f2;
        font-size: 11px;
        line-height: 1.35;
      }
      .smbp-current span.smbp-muted,
      .smbp-log-empty {
        color: #969daa;
      }
      .smbp-log {
        padding: 7px 9px 8px;
        border-radius: 9px;
        background: rgba(255,255,255,.02);
        border: 1px solid rgba(255,255,255,.04);
      }
      .smbp-log-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .smbp-log-group {
        display: grid;
        gap: 3px;
        padding: 5px 6px;
        border-radius: 8px;
        background: rgba(255,255,255,.025);
      }
      .smbp-log-group-title {
        color: #eef3fb;
        font-size: 10px;
        line-height: 1.2;
        font-weight: 800;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .smbp-log-entry {
        display: flex;
        align-items: flex-start;
        gap: 6px;
        color: #dce3ef;
        font-size: 11px;
        line-height: 1.3;
      }
      .smbp-log-entry::before {
        content: '';
        width: 6px;
        height: 6px;
        margin-top: 4px;
        border-radius: 999px;
        background: rgba(255,255,255,.24);
        flex: 0 0 auto;
      }
      .smbp-log-entry--running::before { background: #63d697; }
      .smbp-log-entry--done::before { background: #79beff; }
      .smbp-log-entry--error::before { background: #ff7c8c; }
      .smbp-log-entry--plan::before { background: #ffd66e; }
      .smbp-log-entry--plan {
        color: #f2dfaa;
      }
      .smbp-body[data-page="overview"] .smbp-overview,
      .smbp-body[data-page="rewards"] .smbp-overview {
        padding: 10px;
        border-radius: 11px;
        border-color: rgba(121,190,255,.12);
        background:
          linear-gradient(90deg, rgba(121,190,255,.055), rgba(99,214,151,.04)),
          rgba(255,255,255,.018);
      }
      .smbp-body[data-page="overview"] .smbp-overview {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        align-items: center;
        gap: 10px;
      }
      .smbp-body[data-page="overview"] .smbp-meta {
        margin-bottom: 0;
      }
      .smbp-body[data-page="overview"] .smbp-status {
        min-width: 0;
      }
      .smbp-body[data-page="overview"] .smbp-current,
      .smbp-body[data-page="overview"] .smbp-log {
        display: none;
      }
      .smbp-body[data-page="overview"] .smbp-statusbar {
        min-height: 34px;
        padding: 8px 10px;
        border-color: rgba(121,190,255,.18);
        background: rgba(121,190,255,.055);
      }
      .smbp-body[data-page="rewards"] .smbp-overview {
        display: grid;
        grid-template-columns: auto minmax(0, 1fr);
        gap: 10px;
        align-items: start;
      }
      .smbp-body[data-page="rewards"] .smbp-meta {
        margin-bottom: 0;
        align-self: center;
      }
      .smbp-body[data-page="rewards"] .smbp-current {
        display: none;
      }
      .smbp-body[data-page="rewards"] .smbp-status {
        gap: 6px;
        min-width: 0;
      }
      .smbp-body[data-page="rewards"] .smbp-statusbar {
        padding: 7px 9px;
      }
      .smbp-body[data-page="rewards"] .smbp-log {
        padding: 6px 9px;
      }
      .smbp-body[data-page="rewards"] .smbp-log strong {
        margin-bottom: 3px;
      }
      .smbp-body[data-page="rewards"] .smbp-log-list {
        max-height: 44px;
        overflow: auto;
      }
      .smbp-body[data-page="rewards"] .smbp-item:hover {
        transform: none;
      }
      @media (max-width: 760px) {
        .smbp-body[data-page="overview"] .smbp-overview,
        .smbp-body[data-page="rewards"] .smbp-overview {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      .smbp-action-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 7px;
      }
      .smbp-action-row .smbp-link {
        margin-top: 0;
      }
      .smbp-queue {
        padding: 10px;
        border-radius: 11px;
        background: rgba(255,255,255,.02);
        border: 1px solid rgba(255,255,255,.05);
        display: flex;
        flex-direction: column;
        gap: 7px;
      }
      .smbp-queue-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: #f4f7fc;
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        cursor: pointer;
        user-select: none;
      }
      .smbp-queue-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: 170px;
        overflow: auto;
        padding-right: 2px;
      }
      .smbp-queue-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 8px;
        border-radius: 9px;
        background: rgba(255,255,255,.025);
        border: 1px solid rgba(255,255,255,.045);
        color: #dce3ef;
        font-size: 11px;
      }
      .smbp-queue-item strong {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .smbp-queue-state {
        flex: 0 0 auto;
        padding: 3px 7px;
        border-radius: 999px;
        background: rgba(255,255,255,.05);
        color: #cfd6e5;
        font-weight: 800;
        font-size: 10px;
      }
      .smbp-queue-item--running .smbp-queue-state { background: rgba(99,214,151,.15); color: #9ce9bb; }
      .smbp-queue-item--done .smbp-queue-state { background: rgba(121,190,255,.15); color: #b8dfff; }
      .smbp-queue-item--error .smbp-queue-state { background: rgba(255,120,140,.15); color: #ffc1ca; }
      .smbp-buttons { display: flex; gap: 6px; margin-bottom: 8px; }
      .smbp-btn {
        flex: 1;
        border: 0;
        border-radius: 10px;
        padding: 8px 10px;
        cursor: pointer;
        font: 700 11px/1.15 "Segoe UI", system-ui, sans-serif;
        transition: opacity .14s ease, background .14s ease, border-color .14s ease;
      }
      .smbp-btn:hover { transform: none; }
      .smbp-btn-primary { background: linear-gradient(180deg, #ffffff, #e9edf5); color: #0b0b0d; }
      .smbp-btn-secondary { background: rgba(255,255,255,.04); color: #f5f7fb; border: 1px solid rgba(255,255,255,.07); }
      .smbp-btn-danger { background: rgba(99,24,33,.26); color: #ffd0d6; border: 1px solid rgba(255,120,140,.15); }
      .smbp-toggle {
        display: flex;
        align-items: center;
        justify-content: space-between;
        margin-bottom: 8px;
        padding: 8px 10px;
        border-radius: 11px;
        background: rgba(255,255,255,.025);
        border: 1px solid rgba(255,255,255,.05);
      }
      .smbp-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        max-height: 280px;
        overflow: auto;
        scrollbar-gutter: stable;
        padding-right: 2px;
      }
      .smbp-list::-webkit-scrollbar { width: 6px; }
      .smbp-list::-webkit-scrollbar-thumb { background: rgba(255,255,255,.09); border-radius: 999px; }
      .smbp-item {
        padding: 14px 15px;
        border-radius: 11px;
        background: linear-gradient(180deg, rgba(255,255,255,.028), rgba(255,255,255,.015));
        border: 1px solid rgba(255,255,255,.05);
        transition: border-color .16s ease, background .16s ease, transform .16s ease;
      }
      .smbp-item:hover {
        border-color: rgba(99,214,151,.22);
        background: linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.02));
        transform: translateY(-1px);
      }
      .smbp-item-head {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 8px;
        margin-bottom: 4px;
      }
      .smbp-item-head strong {
        flex: 1;
        min-width: 0;
        display: block;
        color: #f6f8fc;
        font-size: 15px;
        line-height: 1.32;
      }
      .smbp-item-head span {
        color: #d7deea;
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        opacity: .88;
      }
      .smbp-item-head span.smbp-progress {
        padding: 4px 8px;
        border-radius: 999px;
        background: rgba(255,255,255,.045);
        border: 1px solid rgba(255,255,255,.06);
      }
      .smbp-item-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 5px;
      }
      .smbp-badge {
        display: inline-flex;
        align-items: center;
        padding: 4px 8px;
        border-radius: 999px;
        background: rgba(255,255,255,.05);
        border: 1px solid rgba(255,255,255,.06);
        color: #eef3fb;
        font-size: 11px;
        line-height: 1;
        font-weight: 700;
      }
      .smbp-badge-exp {
        border-color: rgba(255,214,110,.22);
        background: rgba(255,214,110,.09);
        color: #ffe39c;
      }
      .smbp-badge-state {
        border-color: rgba(121,190,255,.18);
        background: rgba(121,190,255,.08);
        color: #cfe6ff;
      }
      .smbp-badge-state--ready {
        border-color: rgba(121,190,255,.28);
        background: rgba(121,190,255,.13);
        color: #cfe6ff;
      }
      .smbp-badge-state--running {
        border-color: rgba(99,214,151,.3);
        background: rgba(99,214,151,.14);
        color: #aef0c6;
      }
      .smbp-badge-state--error {
        border-color: rgba(255,120,140,.3);
        background: rgba(255,120,140,.13);
        color: #ffc4cc;
      }
      .smbp-badge-state--manual {
        border-color: rgba(255,214,110,.3);
        background: rgba(255,214,110,.13);
        color: #ffe39c;
      }
      .smbp-daily-exp {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding: 12px 14px;
        border-radius: 16px;
        border: 1px solid rgba(255,214,110,.18);
        background:
          radial-gradient(circle at 96% 0%, rgba(255,214,110,.13), transparent 32%),
          linear-gradient(180deg, rgba(28,31,41,.92), rgba(17,20,29,.94));
        box-shadow: inset 0 0 0 1px rgba(255,255,255,.02);
      }
      .smbp-daily-exp strong {
        display: block;
        color: #f6f8fc;
        font-size: 13px;
        line-height: 1.2;
      }
      .smbp-daily-exp span {
        display: block;
        margin-top: 3px;
        color: #9fa8b8;
        font-size: 11px;
        line-height: 1.25;
      }
      .smbp-daily-exp-value {
        flex: 0 0 auto;
        padding: 7px 10px;
        border-radius: 999px;
        border: 1px solid rgba(255,214,110,.25);
        background: rgba(255,214,110,.1);
        color: #ffe39c;
        font-size: 13px;
        line-height: 1;
        font-weight: 900;
      }
      .smbp-history {
        display: grid;
        gap: 7px;
        padding: 11px 12px;
        border-radius: 15px;
        border: 1px solid rgba(255,255,255,.07);
        background: rgba(255,255,255,.026);
      }
      .smbp-history-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        color: #f4f7fc;
        font-size: 11px;
        font-weight: 900;
        text-transform: uppercase;
        cursor: pointer;
        user-select: none;
      }
      .smbp-history-list {
        display: grid;
        gap: 5px;
        max-height: 118px;
        overflow: auto;
      }
      .smbp-history-entry {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 5px 8px;
        padding: 7px 8px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.055);
        background: rgba(255,255,255,.028);
      }
      .smbp-history-entry strong {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        color: #eef3fb;
        font-size: 12px;
      }
      .smbp-history-entry span {
        color: #99a6ba;
        font-size: 11px;
      }
      .smbp-history-entry small {
        grid-column: 1 / -1;
        color: #aab4c6;
        font-size: 11px;
      }
      .smbp-utility-count {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        min-width: 28px;
        color: #f4f7fc;
      }
      .smbp-utility-accordion:not(.smbp-utility-accordion--open) [data-utility-content] {
        display: none;
      }
      .smbp-utility-accordion .smbp-section-chevron {
        transform: rotate(0deg);
      }
      .smbp-utility-accordion--open .smbp-section-chevron {
        transform: rotate(90deg);
      }
      .smbp-item small {
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        color: #9599a4;
        font-size: 13px;
        line-height: 1.45;
      }
      .smbp-item-note {
        margin-top: 8px;
        color: #b8bfcc;
        font-size: 13px;
        line-height: 1.45;
      }
      .smbp-body[data-page="tasks"] {
        gap: 12px;
      }
      .smbp-body[data-page="tasks"] .smbp-overview {
        position: relative;
        overflow: hidden;
        margin-bottom: 0;
        padding: 14px;
        border-radius: 18px;
        border: 1px solid rgba(130,151,185,.22);
        background:
          radial-gradient(circle at 92% 8%, rgba(99,214,151,.13), transparent 32%),
          linear-gradient(180deg, rgba(25,29,40,.96), rgba(13,16,24,.96));
        box-shadow: 0 14px 34px rgba(0,0,0,.2), inset 0 0 0 1px rgba(255,255,255,.025);
      }
      .smbp-body[data-page="tasks"] .smbp-overview::before {
        content: "";
        position: absolute;
        inset: 0;
        pointer-events: none;
        background: linear-gradient(135deg, rgba(121,190,255,.07), transparent 46%);
      }
      .smbp-body[data-page="tasks"] .smbp-meta,
      .smbp-body[data-page="tasks"] .smbp-status {
        position: relative;
        z-index: 1;
      }
      .smbp-body[data-page="tasks"] .smbp-meta {
        margin-bottom: 10px;
        gap: 8px;
      }
      .smbp-body[data-page="tasks"] .smbp-chip {
        padding: 6px 10px;
        border-color: rgba(255,255,255,.08);
        background: rgba(255,255,255,.055);
        color: #cfd7e6;
        font-size: 11px;
      }
      .smbp-body[data-page="tasks"] .smbp-chip strong {
        font-size: 12px;
      }
      .smbp-body[data-page="tasks"] .smbp-status {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 9px;
      }
      .smbp-body[data-page="tasks"] .smbp-statusbar {
        grid-column: 1 / -1;
        min-height: 38px;
        padding: 9px 11px;
        border-radius: 12px;
        border-color: rgba(121,190,255,.18);
        background: rgba(121,190,255,.055);
      }
      .smbp-body[data-page="tasks"] .smbp-statusbar strong,
      .smbp-body[data-page="tasks"] .smbp-current strong,
      .smbp-body[data-page="tasks"] .smbp-log strong {
        color: #aab3c5;
        font-size: 10px;
        letter-spacing: .03em;
      }
      .smbp-body[data-page="tasks"] .smbp-statusbar span {
        color: #f5f8ff;
        font-size: 12px;
        font-weight: 700;
      }
      .smbp-body[data-page="tasks"] .smbp-current,
      .smbp-body[data-page="tasks"] .smbp-log {
        min-height: 64px;
        padding: 10px 11px;
        border-radius: 13px;
        border-color: rgba(255,255,255,.07);
        background: rgba(255,255,255,.035);
      }
      .smbp-body[data-page="tasks"] .smbp-current span {
        color: #cdd5e3;
        font-size: 12px;
      }
      .smbp-body[data-page="tasks"] .smbp-log-list {
        max-height: 64px;
        overflow: auto;
      }
      .smbp-body[data-page="tasks"] .smbp-buttons {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 0;
      }
      .smbp-body[data-page="tasks"] .smbp-btn {
        min-height: 38px;
        border-radius: 13px;
        font-size: 12px;
        box-shadow: inset 0 0 0 1px rgba(255,255,255,.025);
      }
      .smbp-body[data-page="tasks"] .smbp-btn-primary {
        background: linear-gradient(180deg, #ffffff, #e9edf5);
      }
      .smbp-body[data-page="tasks"] .smbp-btn-secondary {
        background: rgba(255,255,255,.035);
        border-color: rgba(255,255,255,.09);
      }
      .smbp-body[data-page="tasks"] .smbp-list {
        gap: 10px;
        padding-right: 6px;
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
      }
      .smbp-body[data-page="tasks"] .smbp-item,
      .smbp-body[data-page="tasks"] .smbp-section {
        flex: 0 0 auto;
      }
      .smbp-body[data-page="tasks"] .smbp-item {
        position: relative;
        overflow: visible;
        padding: 11px 13px;
        min-height: 92px;
        border-radius: 16px;
        border: 1px solid rgba(130,151,185,.18);
        background:
          radial-gradient(circle at 96% 0%, rgba(99,214,151,.08), transparent 28%),
          linear-gradient(180deg, rgba(25,29,40,.9), rgba(16,19,29,.92));
        box-shadow: inset 0 0 0 1px rgba(255,255,255,.018);
      }
      .smbp-body[data-page="tasks"] .smbp-item:hover {
        transform: none;
        border-color: rgba(121,190,255,.22);
        background:
          radial-gradient(circle at 96% 0%, rgba(99,214,151,.12), transparent 28%),
          linear-gradient(180deg, rgba(28,33,46,.94), rgba(17,21,31,.94));
      }
      .smbp-body[data-page="tasks"] .smbp-item::before {
        content: "";
        position: absolute;
        left: 0;
        top: 14px;
        bottom: 14px;
        width: 3px;
        border-radius: 0 999px 999px 0;
        background: rgba(121,190,255,.45);
      }
      .smbp-body[data-page="tasks"] .smbp-item-summary {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        align-items: center;
        gap: 8px;
        min-height: 74px;
        cursor: pointer;
        background:
          radial-gradient(circle at 96% 0%, rgba(255,214,110,.1), transparent 30%),
          linear-gradient(180deg, rgba(255,255,255,.055), rgba(255,255,255,.025));
      }
      .smbp-body[data-page="tasks"] .smbp-item-summary::before {
        display: none;
      }
      .smbp-body[data-page="tasks"] .smbp-item-summary .smbp-item-head {
        display: contents;
      }
      .smbp-body[data-page="tasks"] .smbp-item-summary .smbp-summary-meta {
        grid-column: 1 / -1;
      }
      .smbp-body[data-page="tasks"] .smbp-section-accordion {
        flex: 0 0 auto;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .smbp-body[data-page="tasks"] .smbp-section-accordion .smbp-item-summary {
        margin: 0;
      }
      .smbp-body[data-page="tasks"] .smbp-section-accordion:not(.smbp-section-accordion--open) .smbp-section-content {
        display: none;
      }
      .smbp-body[data-page="tasks"] .smbp-section-content {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding-left: 14px;
        border-left: 1px solid rgba(121,190,255,.16);
      }
      .smbp-body[data-page="tasks"] .smbp-section-chevron {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 18px;
        margin-left: 8px;
        color: #aab4c6;
        font-size: 13px;
        transform: rotate(0deg);
        transition: transform .16s ease;
      }
      .smbp-body[data-page="tasks"] .smbp-section-accordion--open .smbp-section-chevron {
        transform: rotate(90deg);
      }
      .smbp-body[data-page="tasks"] .smbp-utility-accordion--open .smbp-section-chevron {
        transform: rotate(90deg);
      }
      .smbp-body[data-page="tasks"] .smbp-item-head {
        margin-bottom: 5px;
        align-items: center;
      }
      .smbp-body[data-page="tasks"] .smbp-item-head strong {
        font-size: 15px;
        line-height: 1.25;
      }
      .smbp-body[data-page="tasks"] .smbp-item-head span.smbp-progress {
        padding: 5px 9px;
        border-color: rgba(255,255,255,.09);
        background: rgba(255,255,255,.065);
        color: #f2f6ff;
      }
      .smbp-body[data-page="tasks"] .smbp-item-meta {
        gap: 7px;
        margin-bottom: 5px;
      }
      .smbp-body[data-page="tasks"] .smbp-badge {
        padding: 4px 8px;
        border-color: rgba(255,255,255,.08);
        background: rgba(255,255,255,.055);
        color: #e9effa;
        font-size: 11px;
      }
      .smbp-body[data-page="tasks"] .smbp-item small {
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
        color: #aeb6c5;
        font-size: 12px;
      }
      .smbp-body[data-page="tasks"] .smbp-action-row {
        margin-top: 8px;
      }
      .smbp-body[data-page="tasks"] .smbp-link {
        padding: 6px 10px;
        border: 1px solid rgba(99,214,151,.18);
      }
      .smbp-body[data-page="tasks"] .smbp-section {
        margin: 3px 0 0;
        padding: 11px 13px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.07);
        background:
          linear-gradient(90deg, rgba(121,190,255,.07), rgba(99,214,151,.035)),
          rgba(255,255,255,.02);
      }
      .smbp-body[data-page="tasks"] .smbp-section strong {
        font-size: 12px;
        text-transform: uppercase;
        letter-spacing: .03em;
      }
      .smbp-body[data-page="tasks"] .smbp-section span {
        margin-top: 4px;
        color: #aab2c1;
      }
      .smbp-body[data-page="tasks"] .smbp-item--ready {
        border-color: rgba(121,190,255,.3);
        background:
          radial-gradient(circle at 96% 0%, rgba(121,190,255,.14), transparent 30%),
          linear-gradient(180deg, rgba(24,35,51,.94), rgba(17,22,34,.94));
      }
      .smbp-body[data-page="tasks"] .smbp-item--ready::before {
        background: #79beff;
      }
      .smbp-body[data-page="tasks"] .smbp-item--running {
        border-color: rgba(99,214,151,.34);
        background:
          radial-gradient(circle at 96% 0%, rgba(99,214,151,.16), transparent 30%),
          linear-gradient(180deg, rgba(22,39,34,.94), rgba(15,25,24,.94));
      }
      .smbp-body[data-page="tasks"] .smbp-item--running::before {
        background: #63d697;
      }
      .smbp-body[data-page="tasks"] .smbp-item--error::before {
        background: #ff7c8c;
      }
      .smbp-body[data-page="tasks"] .smbp-item--error {
        border-color: rgba(255,120,140,.34);
        background:
          radial-gradient(circle at 96% 0%, rgba(255,120,140,.16), transparent 30%),
          linear-gradient(180deg, rgba(43,25,31,.94), rgba(24,17,22,.94));
      }
      .smbp-body[data-page="tasks"] .smbp-item--manual::before {
        background: #ffd66e;
      }
      .smbp-body[data-page="tasks"] .smbp-item--manual {
        border-color: rgba(255,214,110,.28);
        background:
          radial-gradient(circle at 96% 0%, rgba(255,214,110,.13), transparent 30%),
          linear-gradient(180deg, rgba(42,37,25,.94), rgba(24,22,17,.94));
      }
      @media (max-width: 760px) {
        .smbp-body[data-page="tasks"] .smbp-status,
        .smbp-body[data-page="tasks"] .smbp-buttons {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      .smbp-deck-overlay {
        position: fixed;
        inset: 0;
        z-index: 2147483647;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 20px;
        background: rgba(6,8,12,.62);
        backdrop-filter: blur(12px);
      }
      .smbp-deck-modal {
        width: min(980px, calc(100vw - 24px));
        max-height: calc(100vh - 24px);
        overflow: auto;
        border-radius: 24px;
        border: 1px solid rgba(255,255,255,.08);
        background:
          radial-gradient(circle at top right, rgba(99,214,151,.12), transparent 30%),
          radial-gradient(circle at top left, rgba(121,190,255,.12), transparent 32%),
          linear-gradient(180deg, rgba(16,17,22,.98), rgba(9,10,14,.98));
        box-shadow: 0 28px 90px rgba(0,0,0,.48);
        color: #f5f7fb;
      }
      .smbp-deck-modal-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        padding: 18px 20px 14px;
        border-bottom: 1px solid rgba(255,255,255,.06);
      }
      .smbp-deck-modal-head strong {
        display: block;
        font-size: 20px;
        line-height: 1.15;
      }
      .smbp-deck-modal-head span {
        display: block;
        margin-top: 6px;
        color: #9ca5b3;
        font-size: 13px;
        line-height: 1.4;
      }
      .smbp-deck-modal-body {
        padding: 18px 20px 20px;
      }
      .smbp-deck-status {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        margin-bottom: 16px;
        padding: 7px 11px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.04);
        color: #e4ebf7;
        font-size: 12px;
        font-weight: 700;
      }
      .smbp-deck-grid {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 14px;
      }
      .smbp-deck-card {
        position: relative;
        border-radius: 20px;
        overflow: hidden;
        border: 1px solid rgba(255,255,255,.08);
        background: linear-gradient(180deg, rgba(255,255,255,.03), rgba(255,255,255,.01));
        cursor: pointer;
        transition: transform .16s ease, border-color .16s ease, box-shadow .16s ease, opacity .16s ease;
      }
      .smbp-deck-card:hover {
        transform: translateY(-2px);
        border-color: rgba(99,214,151,.24);
      }
      .smbp-deck-card.is-selected {
        border-color: rgba(99,214,151,.52);
        box-shadow: 0 0 0 2px rgba(99,214,151,.18);
      }
      .smbp-deck-card.is-disabled {
        cursor: not-allowed;
        opacity: .56;
      }
      .smbp-deck-card img {
        display: block;
        width: 100%;
        aspect-ratio: 2 / 3;
        object-fit: cover;
        background: rgba(255,255,255,.02);
      }
      .smbp-deck-rank,
      .smbp-deck-premium {
        position: absolute;
        top: 10px;
        min-width: 36px;
        height: 28px;
        padding: 0 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 800;
        letter-spacing: .04em;
      }
      .smbp-deck-rank {
        left: 10px;
        background: rgba(7,10,15,.72);
        border: 1px solid rgba(255,255,255,.08);
        color: #fff1be;
      }
      .smbp-deck-premium {
        right: 10px;
        background: rgba(121,190,255,.92);
        color: #0b1730;
      }
      .smbp-deck-copy {
        padding: 11px 12px 13px;
      }
      .smbp-deck-copy strong {
        display: block;
        font-size: 13px;
        line-height: 1.2;
      }
      .smbp-deck-copy span {
        display: block;
        margin-top: 5px;
        color: #9ca5b3;
        font-size: 12px;
        line-height: 1.35;
        min-height: 32px;
      }
      .smbp-deck-copy small {
        display: block;
        margin-top: 8px;
        color: #d8dfeb;
        font-size: 11px;
        line-height: 1.3;
      }
      .smbp-deck-actions {
        display: flex;
        gap: 10px;
        margin-top: 18px;
      }
      .smbp-deck-actions .smbp-btn {
        min-height: 42px;
      }
      .smbp-upgrade-tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 14px;
      }
      .smbp-upgrade-tab {
        min-height: 42px;
        border-radius: 12px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #dfe6f2;
        font: 800 12px/1 "Segoe UI", system-ui, sans-serif;
        cursor: pointer;
      }
      .smbp-upgrade-tab.is-active {
        border-color: rgba(99,214,151,.42);
        background: rgba(99,214,151,.12);
        color: #ecfff2;
      }
      .smbp-upgrade-ranks {
        display: flex;
        flex-wrap: wrap;
        gap: 7px;
        margin-bottom: 14px;
      }
      .smbp-upgrade-rank-pill {
        padding: 6px 9px;
        border-radius: 999px;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.035);
        color: #dce4f2;
        font-size: 12px;
        font-weight: 800;
      }
      .smbp-upgrade-helper {
        margin: 0 0 12px;
        color: #aeb7c5;
        font-size: 12px;
        line-height: 1.4;
      }
      .smbp-upgrade-list {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
      }
      .smbp-upgrade-option {
        min-width: 0;
        min-height: 96px;
        padding: 12px;
        border-radius: 14px;
        border: 1px solid rgba(255,255,255,.08);
        background: linear-gradient(180deg, rgba(255,255,255,.04), rgba(255,255,255,.018));
        color: #f4f7fc;
        text-align: left;
        cursor: pointer;
      }
      .smbp-upgrade-option:hover {
        border-color: rgba(99,214,151,.25);
      }
      .smbp-upgrade-option.is-selected {
        border-color: rgba(99,214,151,.52);
        box-shadow: 0 0 0 2px rgba(99,214,151,.16);
      }
      .smbp-upgrade-option.is-disabled {
        opacity: .55;
        cursor: not-allowed;
      }
      .smbp-upgrade-option strong,
      .smbp-upgrade-result strong {
        display: block;
        font-size: 13px;
        line-height: 1.25;
      }
      .smbp-upgrade-option span,
      .smbp-upgrade-result span {
        display: block;
        margin-top: 6px;
        color: #aab3c1;
        font-size: 12px;
        line-height: 1.35;
      }
      .smbp-upgrade-cards {
        display: flex;
        gap: 6px;
        margin-top: 10px;
      }
      .smbp-upgrade-cards img,
      .smbp-upgrade-result img {
        width: 42px;
        aspect-ratio: 2 / 3;
        border-radius: 6px;
        object-fit: cover;
        border: 1px solid rgba(255,255,255,.08);
        background: rgba(255,255,255,.03);
      }
      .smbp-upgrade-result {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 12px;
        padding: 18px 14px;
        border-radius: 16px;
        border: 1px solid rgba(99,214,151,.18);
        background: rgba(99,214,151,.06);
        text-align: center;
      }
      .smbp-upgrade-result img {
        width: 150px;
        max-width: min(48vw, 170px);
        border-radius: 10px;
      }
      .smbp-upgrade-result-info {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 2px;
        max-width: 360px;
      }
      @media (max-width: 860px) {
        .smbp-deck-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .smbp-upgrade-list {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      @media (max-width: 560px) {
        .smbp-deck-overlay {
          padding: 10px;
        }
        .smbp-deck-modal {
          width: calc(100vw - 20px);
          max-height: calc(100vh - 20px);
        }
        .smbp-deck-grid {
          grid-template-columns: minmax(0, 1fr);
        }
        .smbp-upgrade-tabs {
          grid-template-columns: minmax(0, 1fr);
        }
      }
      .smbp-item-summary {
        background: linear-gradient(180deg, rgba(255,255,255,.022), rgba(255,255,255,.012));
      }
      .smbp-snapshot {
        position: relative;
        display: block;
        width: 100%;
        padding: 38px 12px 12px;
        border-radius: 14px;
        border-color: rgba(121,190,255,.34);
        background:
          radial-gradient(circle at 10% 0%, rgba(121,190,255,.18), transparent 30%),
          radial-gradient(circle at 58% -10%, rgba(255,214,110,.12), transparent 26%),
          radial-gradient(circle at 96% 0%, rgba(99,214,151,.14), transparent 30%),
          linear-gradient(180deg, rgba(20,27,40,.94), rgba(17,21,31,.92));
        box-shadow:
          inset 0 1px 0 rgba(255,255,255,.045),
          0 12px 34px rgba(0,0,0,.18);
      }
      .smbp-snapshot::before {
        content: 'Аккаунт и прогресс';
        position: absolute;
        left: 13px;
        top: 11px;
        color: #f5f8ff;
        font-size: 13px;
        font-weight: 900;
        line-height: 1;
      }
      .smbp-snapshot::after {
        content: 'Live';
        position: absolute;
        right: 12px;
        top: 8px;
        padding: 5px 8px;
        border-radius: 999px;
        border: 1px solid rgba(99,214,151,.24);
        background: rgba(99,214,151,.1);
        color: #aaf0c3;
        font-size: 10px;
        font-weight: 900;
        line-height: 1;
        text-transform: uppercase;
      }
      .smbp-item-summary,
      .smbp-snapshot {
        transition: none;
      }
      .smbp-item-summary:hover {
        border-color: rgba(255,255,255,.05);
        background: linear-gradient(180deg, rgba(255,255,255,.022), rgba(255,255,255,.012));
        transform: none;
      }
      .smbp-snapshot:hover {
        border-color: rgba(121,190,255,.34);
        background:
          radial-gradient(circle at 10% 0%, rgba(121,190,255,.18), transparent 30%),
          radial-gradient(circle at 58% -10%, rgba(255,214,110,.12), transparent 26%),
          radial-gradient(circle at 96% 0%, rgba(99,214,151,.14), transparent 30%),
          linear-gradient(180deg, rgba(20,27,40,.94), rgba(17,21,31,.92));
        transform: none;
      }
      .smbp-snapshot-grid {
        display: grid;
        grid-template-columns: repeat(6, minmax(0, 1fr));
        gap: 9px;
      }
      .smbp-snapshot-cell {
        position: relative;
        grid-column: span 1;
        min-width: 0;
        min-height: 86px;
        padding: 11px 12px 10px;
        border-radius: 10px;
        border: 1px solid rgba(255,255,255,.065);
        background: rgba(255,255,255,.035);
        overflow: hidden;
      }
      .smbp-snapshot-cell--primary,
      .smbp-snapshot-cell--pass {
        grid-column: span 2;
        min-height: 92px;
        background:
          linear-gradient(180deg, rgba(255,255,255,.06), rgba(255,255,255,.032));
        border-color: rgba(255,255,255,.09);
      }
      .smbp-snapshot-cell--pass {
        border-color: rgba(255,214,110,.18);
      }
      .smbp-snapshot-cell::before {
        content: '';
        position: absolute;
        inset: 0 auto 0 0;
        width: 3px;
        background: var(--smbp-accent, #79beff);
        opacity: .95;
      }
      .smbp-snapshot-cell:nth-child(1) { --smbp-accent: #79beff; }
      .smbp-snapshot-cell:nth-child(2) { --smbp-accent: #a6d67b; }
      .smbp-snapshot-cell:nth-child(3) { --smbp-accent: #ffd66e; }
      .smbp-snapshot-cell:nth-child(4) { --smbp-accent: #63d697; }
      .smbp-snapshot-cell:nth-child(5) { --smbp-accent: #c9a7ff; }
      .smbp-snapshot-cell::after {
        content: '';
        position: absolute;
        right: -22px;
        top: -26px;
        width: 66px;
        height: 66px;
        border-radius: 999px;
        background: color-mix(in srgb, var(--smbp-accent, #79beff) 18%, transparent);
        opacity: .55;
        pointer-events: none;
      }
      .smbp-snapshot-cell--primary::after,
      .smbp-snapshot-cell--pass::after {
        width: 92px;
        height: 92px;
        right: -34px;
        top: -42px;
        opacity: .7;
      }
      .smbp-snapshot-cell span {
        position: relative;
        z-index: 1;
        display: block;
        color: #aab2c2;
        font-size: 10px;
        line-height: 1.2;
        text-transform: uppercase;
        font-weight: 800;
      }
      .smbp-snapshot-cell strong {
        position: relative;
        z-index: 1;
        display: block;
        margin-top: 4px;
        color: #f6f8fc;
        font-size: 13px;
        line-height: 1.25;
        overflow-wrap: anywhere;
      }
      .smbp-snapshot-cell--primary strong,
      .smbp-snapshot-cell--pass strong {
        margin-top: 5px;
        font-size: 17px;
        letter-spacing: .01em;
      }
      .smbp-snapshot-cell small {
        position: relative;
        z-index: 1;
        display: block;
        margin-top: 4px;
        color: #a5adbb;
        font-size: 11px;
        line-height: 1.25;
        overflow-wrap: anywhere;
      }
      @media (max-width: 760px) {
        .smbp-snapshot-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .smbp-snapshot {
          width: 100%;
          padding-top: 42px;
        }
        .smbp-snapshot-cell--primary,
        .smbp-snapshot-cell--pass {
          grid-column: span 2;
        }
      }
      .smbp-item--ready {
        border-color: rgba(121,190,255,.2);
        background: linear-gradient(180deg, rgba(121,190,255,.08), rgba(255,255,255,.02));
      }
      .smbp-item--running {
        border-color: rgba(99,214,151,.26);
        background: linear-gradient(180deg, rgba(99,214,151,.1), rgba(255,255,255,.025));
      }
      .smbp-item--error {
        border-color: rgba(255,120,140,.26);
        background: linear-gradient(180deg, rgba(255,120,140,.08), rgba(255,255,255,.02));
      }
      .smbp-item--manual {
        border-color: rgba(255,210,113,.18);
        background: linear-gradient(180deg, rgba(255,210,113,.07), rgba(255,255,255,.018));
      }
      .smbp-section {
        margin: 10px 0 6px;
        padding: 0 2px;
      }
      .smbp-section strong {
        display: block;
        color: #f6f8fc;
        font-size: 12px;
      }
      .smbp-section span {
        display: block;
        margin-top: 2px;
        color: #99a1af;
        font-size: 11px;
        line-height: 1.3;
      }
      .smbp-summary-meta {
        color: #a8aebb;
        font-size: 11px;
        line-height: 1.3;
      }
      .smbp-link {
        display: inline-flex;
        align-items: center;
        margin-top: 7px;
        padding: 4px 9px;
        border-radius: 999px;
        background: rgba(99,214,151,.1);
        border: 1px solid rgba(99,214,151,.16);
        color: #72df9f;
        text-decoration: none;
        cursor: pointer;
        font-size: 11px;
        font-weight: 700;
        transition: background .16s ease, border-color .16s ease, color .16s ease;
      }
      .smbp-link:hover {
        background: rgba(99,214,151,.16);
        border-color: rgba(99,214,151,.26);
        color: #94ebba;
      }
    `;
    root.appendChild(style);
  }

  function getShellNavigationItems() {
    return [
      {
        section: 'Battlepass',
        items: [
          { key: 'overview', label: 'Overview', description: 'Аккаунт и прогресс', icon: 'OV' },
          { key: 'tasks', label: 'Tasks', description: 'Задачи и прогресс', icon: 'BP' },
          { key: 'rewards', label: 'Rewards', description: 'Награды и уровни', icon: 'RW' }
        ]
      },
      {
        section: 'Service',
        items: [
          { key: 'settings', label: 'Settings', description: 'Настройки SailorM', icon: 'ST' }
        ]
      }
    ];
  }

  function getDefaultShellView() {
    if (isUserSettingsPage() || isShellSettingsView()) return 'settings';
    if (isOverviewPage()) return 'overview';
    if (isTasksPage()) return 'tasks';
    if (isRewardsPage()) return 'rewards';
    return '';
  }

  function getActiveShellView() {
    return activeShellView || getDefaultShellView();
  }

  function getShellViewLabel(view) {
    if (view === 'overview') return 'Overview';
    if (view === 'tasks') return 'Tasks';
    if (view === 'rewards') return 'Rewards';
    if (view === 'settings') return 'Settings';
    if (view) return view[0].toUpperCase() + view.slice(1);
    return 'SailorM';
  }

  function getShellViewSubtitle(view) {
    if (view === 'overview') return 'Аккаунт, опыт и награды';
    if (view === 'tasks') return 'Автоматизация задач Battlepass';
    if (view === 'rewards') return 'Награды и уровни Battlepass';
    if (view === 'settings') return 'Настройки SailorM';
    return 'Автоматизация задач и мини-игр ReManga';
  }

  function syncShellNavigation(panel) {
    const nav = panel?.querySelector('[data-role="shell-nav"]');
    if (!nav) return;
    const activeKey = getActiveShellView();
    const groups = getShellNavigationItems();
    nav.innerHTML = groups.map(group => `
      <div class="smbp-nav-group">
        <span class="smbp-nav-label">${group.section}</span>
        ${group.items.map(item => `
          <button
            class="smbp-nav-link${item.key === activeKey ? ' is-active' : ''}"
            type="button"
            data-shell-view="${item.key}"
          >
            <span class="smbp-nav-icon">${item.icon}</span>
            <span class="smbp-nav-copy">
              <strong>${item.label}</strong>
              <span>${item.description}</span>
            </span>
          </button>
        `).join('')}
      </div>
    `).join('');
  }

  function navigateShellView(view) {
    if (!view || getActiveShellView() === view) return;
    activeShellView = view;
    currentRouteKey = '';
    scheduleInit();
  }

  function createShell(pageLabel) {
    injectStyles();

    const clampPanelPosition = (nextLeft, nextTop, targetPanel) => {
      const panelNode = targetPanel || document.getElementById('smbp-panel');
      if (!panelNode) return { left: nextLeft, top: nextTop };
      const margin = 8;
      const rect = panelNode.getBoundingClientRect();
      const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin);
      const maxTop = Math.max(margin, window.innerHeight - rect.height - margin);
      return {
        left: Math.min(Math.max(margin, nextLeft), maxLeft),
        top: Math.min(Math.max(margin, nextTop), maxTop)
      };
    };

    const installShellDragging = targetPanel => {
      if (!targetPanel || targetPanel.dataset.dragInstalled === '1') return;
      targetPanel.dataset.dragInstalled = '1';

      let dragState = null;

      const stopDragging = () => {
        if (!dragState) return;
        targetPanel.classList.remove('smbp-dragging');
        dragState = null;
      };

      const onPointerMove = event => {
        if (!dragState) return;
        const nextLeft = dragState.startLeft + (event.clientX - dragState.startX);
        const nextTop = dragState.startTop + (event.clientY - dragState.startY);
        const position = clampPanelPosition(nextLeft, nextTop, targetPanel);
        targetPanel.style.left = `${position.left}px`;
        targetPanel.style.top = `${position.top}px`;
        targetPanel.style.transform = 'none';
      };

      const onPointerUp = () => stopDragging();

      const onPointerDown = event => {
        const handle = event.target.closest('[data-drag-handle]');
        if (!handle || !targetPanel.contains(handle)) return;
        if (event.button !== 0) return;
        if (event.target.closest('button, a, input, textarea, select, label')) return;

        const rect = targetPanel.getBoundingClientRect();
        const position = clampPanelPosition(rect.left, rect.top, targetPanel);
        targetPanel.style.left = `${position.left}px`;
        targetPanel.style.top = `${position.top}px`;
        targetPanel.style.transform = 'none';
        targetPanel.classList.add('smbp-dragging');
        dragState = {
          startX: event.clientX,
          startY: event.clientY,
          startLeft: position.left,
          startTop: position.top
        };
        event.preventDefault();
      };

      targetPanel.addEventListener('pointerdown', onPointerDown);
      window.addEventListener('pointermove', onPointerMove, true);
      window.addEventListener('pointerup', onPointerUp, true);
      window.addEventListener('pointercancel', onPointerUp, true);
      window.addEventListener('blur', onPointerUp, true);
      window.addEventListener('resize', () => {
        if (targetPanel.classList.contains('smbp-hidden')) return;
        if (targetPanel.style.transform === 'none' && targetPanel.style.left && targetPanel.style.top) {
          const currentLeft = Number.parseFloat(targetPanel.style.left) || 0;
          const currentTop = Number.parseFloat(targetPanel.style.top) || 0;
          const position = clampPanelPosition(currentLeft, currentTop, targetPanel);
          targetPanel.style.left = `${position.left}px`;
          targetPanel.style.top = `${position.top}px`;
        }
      });
    };

    const installShellScrollIsolation = targetPanel => {
      if (!targetPanel || targetPanel.dataset.scrollIsolationInstalled === '1') return;
      targetPanel.dataset.scrollIsolationInstalled = '1';

      const findScrollableAncestor = startNode => {
        let node = startNode?.nodeType === Node.ELEMENT_NODE ? startNode : startNode?.parentElement;
        while (node && node !== targetPanel) {
          const style = window.getComputedStyle(node);
          const canScrollY = /(auto|scroll|overlay)/.test(style.overflowY)
            && node.scrollHeight > node.clientHeight + 1;
          if (canScrollY) return node;
          node = node.parentElement;
        }

        const panelStyle = window.getComputedStyle(targetPanel);
        return /(auto|scroll|overlay)/.test(panelStyle.overflowY)
          && targetPanel.scrollHeight > targetPanel.clientHeight + 1
          ? targetPanel
          : null;
      };

      const onWheel = event => {
        if (targetPanel.classList.contains('smbp-hidden')) return;
        if (!targetPanel.contains(event.target)) return;

        const scroller = findScrollableAncestor(event.target);
        event.stopPropagation();

        if (!scroller) {
          event.preventDefault();
          return;
        }

        const deltaY = event.deltaY || 0;
        const atTop = scroller.scrollTop <= 0;
        const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 1;
        if ((deltaY < 0 && atTop) || (deltaY > 0 && atBottom)) {
          event.preventDefault();
        }
      };

      targetPanel.addEventListener('wheel', onWheel, { passive: false, capture: true });
    };

    let fab = document.getElementById('smbp-fab');
    let panel = document.getElementById('smbp-panel');
    if (fab && panel) {
      panel.querySelector('.smbp-title span').textContent = pageLabel;
      panel.querySelector('[data-role="page-title"]').textContent = pageLabel;
      panel.querySelector('[data-role="page-subtitle"]').textContent = getShellViewSubtitle(getActiveShellView());
      syncShellNavigation(panel);
      installShellDragging(panel);
      installShellScrollIsolation(panel);
      return { fab, panel };
    }

    fab = document.createElement('button');
    fab.id = 'smbp-fab';
    fab.type = 'button';
    fab.textContent = 'SM';

    panel = document.createElement('section');
    panel.id = 'smbp-panel';
    panel.className = 'smbp-hidden';
    panel.innerHTML = `
      <div class="smbp-shell">
        <aside class="smbp-sidebar">
          <div class="smbp-head" data-drag-handle="1">
            <div class="smbp-logo">SM</div>
            <div class="smbp-title">
              <strong>SailorM Battlepass</strong>
              <span>${pageLabel}</span>
            </div>
            <button class="smbp-close" type="button">${t.close}</button>
          </div>
          <nav class="smbp-nav" data-role="shell-nav"></nav>
        </aside>
        <main class="smbp-main">
          <div class="smbp-main-head" data-drag-handle="1">
            <div>
              <strong data-role="page-title">${pageLabel}</strong>
              <span data-role="page-subtitle">${getShellViewSubtitle(getActiveShellView())}</span>
            </div>
            <div class="smbp-badge-head">SMBP</div>
          </div>
          <div class="smbp-body"></div>
        </main>
      </div>
    `;

    fab.addEventListener('click', () => panel.classList.toggle('smbp-hidden'));
    panel.querySelector('.smbp-close').addEventListener('click', () => panel.classList.add('smbp-hidden'));
    panel.addEventListener('click', event => {
      const trigger = event.target.closest('[data-shell-view]');
      if (!trigger) return;
      event.preventDefault();
      const view = String(trigger.dataset.shellView || '');
      if (!view) return;
      navigateShellView(view);
    });
    syncShellNavigation(panel);
    installShellDragging(panel);
    installShellScrollIsolation(panel);
    document.documentElement.appendChild(fab);
    document.documentElement.appendChild(panel);
    return { fab, panel };
  }

  function removeShell() {
    activeTasksPageCleanup?.();
    activeTasksPageCleanup = null;
    document.getElementById('smbp-fab')?.remove();
    document.getElementById('smbp-panel')?.remove();
  }

  function removeLegacyInlineButtons() {
    document.querySelectorAll('.smbp-inline-run-btn, [data-smbp-inline-run]').forEach(node => {
      const host = node.closest('[data-smbp-inline-run-host]');
      if (host) {
        host.remove();
        return;
      }
      node.remove();
    });
  }

  function getInlineButtonDefaults() {
    return {
      inlineTaskButtonsEnabled: true,
      inlineTaskButtonText: 'Выполнить',
      inlineTaskButtonRunningText: 'Выполняется...',
      inlineTaskButtonDoneText: 'Готово',
      inlineTaskButtonErrorText: 'Ошибка',
      inlineTaskButtonColor: '#166c46'
    };
  }

  const CUSTOMIZATION_CATEGORY_LABELS = { avatars: 'Аватары', frames: 'Рамки', wallpapers: 'Обои', theme: 'Темы' };
  const CUSTOMIZATION_PRIORITY_DEFAULT = ['frames', 'wallpapers', 'theme', 'avatars'];

  function normalizeCustomizationPriority(value) {
    const source = Array.isArray(value) ? value : String(value || '').split(/[,\s]+/);
    const order = [];
    for (const raw of source) {
      const key = String(raw || '').trim();
      if (CUSTOMIZATION_PRIORITY_DEFAULT.includes(key) && !order.includes(key)) order.push(key);
    }
    for (const key of CUSTOMIZATION_PRIORITY_DEFAULT) {
      if (!order.includes(key)) order.push(key);
    }
    return order;
  }

  function getAutomationDefaults() {
    return {
      deckTaskPreferredDeckIds: '10',
      commentTaskText: 'Спасибо за главу!',
      commentReplyTaskText: 'Спасибо за ответ!',
      chapterBuyOnlyLicensed: true,
      chapterBuyTitles: '',
      chapterBuyBundleBlacklist: '',
      customizationPriority: [...CUSTOMIZATION_PRIORITY_DEFAULT]
    };
  }

  function normalizeInlineSettings(settings = {}) {
    const defaults = getInlineButtonDefaults();
    const normalizeHex = value => /^#[0-9a-fA-F]{6}$/.test(String(value || '').trim()) ? String(value).trim() : defaults.inlineTaskButtonColor;
    return {
      inlineTaskButtonsEnabled: settings.inlineTaskButtonsEnabled !== false,
      inlineTaskButtonText: String(settings.inlineTaskButtonText || defaults.inlineTaskButtonText).trim() || defaults.inlineTaskButtonText,
      inlineTaskButtonRunningText: String(settings.inlineTaskButtonRunningText || defaults.inlineTaskButtonRunningText).trim() || defaults.inlineTaskButtonRunningText,
      inlineTaskButtonDoneText: String(settings.inlineTaskButtonDoneText || defaults.inlineTaskButtonDoneText).trim() || defaults.inlineTaskButtonDoneText,
      inlineTaskButtonErrorText: String(settings.inlineTaskButtonErrorText || defaults.inlineTaskButtonErrorText).trim() || defaults.inlineTaskButtonErrorText,
      inlineTaskButtonColor: normalizeHex(settings.inlineTaskButtonColor)
    };
  }

  function normalizeAutomationSettings(settings = {}) {
    const defaults = getAutomationDefaults();
    const normalizeDeckIds = value => {
      const source = String(value || defaults.deckTaskPreferredDeckIds);
      const deckUrlIds = [...source.matchAll(/(?:^|\/)deck\/(\d+)(?:\/open)?(?:[/?#]|$)/gi)]
        .map(match => match[1])
        .filter(Boolean);
      const rawIds = [
        ...deckUrlIds,
        ...source.split(/[,\s;]+/)
      ];
      return rawIds
        .map(value => value.trim())
        .filter(Boolean)
        .filter(value => Number.isInteger(Number(value)) && Number(value) > 0)
        .filter((value, index, list) => list.indexOf(value) === index)
        .join(', ') || defaults.deckTaskPreferredDeckIds;
    };
    return {
      deckTaskPreferredDeckIds: normalizeDeckIds(settings.deckTaskPreferredDeckIds),
      commentTaskText: String(settings.commentTaskText || defaults.commentTaskText).trim() || defaults.commentTaskText,
      commentReplyTaskText: String(settings.commentReplyTaskText || defaults.commentReplyTaskText).trim() || defaults.commentReplyTaskText,
      chapterBuyOnlyLicensed: settings.chapterBuyOnlyLicensed !== false,
      chapterBuyTitles: String(settings.chapterBuyTitles || '').replace(/\r/g, '').trim(),
      chapterBuyBundleBlacklist: String(settings.chapterBuyBundleBlacklist || '').replace(/\r/g, '').trim(),
      customizationPriority: normalizeCustomizationPriority(settings.customizationPriority)
    };
  }

  function normalizeTitleBlacklist(rawBlacklist = {}) {
    const source = rawBlacklist && typeof rawBlacklist === 'object' ? rawBlacklist : {};
    const next = {};
    for (const [scope, list] of Object.entries(source)) {
      if (!Array.isArray(list)) continue;
      const normalizedScope = String(scope || 'global').trim() || 'global';
      const entries = [];
      for (const item of list) {
        const dir = String(item?.dir || item || '').trim();
        if (!dir) continue;
        entries.push({
          dir,
          reason: String(item?.reason || 'manual').trim() || 'manual',
          at: item?.at || new Date().toISOString()
        });
      }
      if (entries.length) next[normalizedScope] = entries;
    }
    return next;
  }

  function formatTitleBlacklist(rawBlacklist = {}) {
    const blacklist = normalizeTitleBlacklist(rawBlacklist);
    const lines = [];
    for (const [scope, list] of Object.entries(blacklist)) {
      for (const item of list) {
        lines.push(`${scope}:${item.dir}:${item.reason || 'manual'}`);
      }
    }
    return lines.join('\n');
  }

  function parseTitleBlacklist(value) {
    const blacklist = {};
    const seen = new Set();
    for (const line of String(value || '').split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const parts = trimmed.split(':').map(part => part.trim()).filter(Boolean);
      const hasScope = parts.length >= 2;
      const scope = hasScope ? parts[0] : 'global';
      const dir = hasScope ? parts[1] : parts[0];
      const reason = parts.slice(hasScope ? 2 : 1).join(':') || 'manual';
      if (!dir) continue;
      const key = `${scope}:${dir}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (!blacklist[scope]) blacklist[scope] = [];
      blacklist[scope].push({ dir, reason, at: new Date().toISOString() });
    }
    return blacklist;
  }

  function normalizeSmbpSettings(settings = {}) {
    return {
      ...normalizeInlineSettings(settings),
      ...normalizeAutomationSettings(settings),
      titleBlacklist: normalizeTitleBlacklist(settings.titleBlacklist)
    };
  }

  function removeSettingsEntry() {
    document.getElementById('smbp-settings-entry')?.remove();
    document.getElementById('smbp-settings-page')?.remove();
  }

  function textOf(node) {
    return String(node?.textContent || node?.innerText || '').replace(/\s+/g, ' ').trim();
  }

  function findSettingsAnchorCard() {
    const links = [...document.querySelectorAll('a')];
    const blockLink = links.find(node => textOf(node).includes('Блокировки'));
    if (!blockLink) return null;
    const parent = blockLink.parentElement;
    if (!parent) return null;

    return {
      anchor: blockLink,
      parent,
      before: blockLink.nextElementSibling
    };
  }

  function findSettingsLayout() {
    const profileLink = [...document.querySelectorAll('a')]
      .find(node => textOf(node).includes('Профиль'));
    if (!profileLink) return null;
    const leftList = profileLink.parentElement;
    const leftColumn = leftList?.parentElement?.parentElement || null;
    const grid = leftColumn?.parentElement || null;
    if (!leftList || !leftColumn || !grid) return null;
    const rightPane = [...grid.children].find(node => node !== leftColumn) || null;
    if (!rightPane) return null;
    return { leftList, leftColumn, grid, rightPane };
  }

  function restoreSettingsContent(rightPane) {
    [...rightPane.children].forEach(child => {
      if (child.id === 'smbp-settings-page') return;
      child.style.display = '';
    });
    rightPane.querySelector('#smbp-settings-page')?.remove();
  }

  function buildSettingsPage(settings) {
    const page = document.createElement('section');
    page.id = 'smbp-settings-page';
    page.className = 'smbp-settings-page';
    page.innerHTML = `
      <div class="smbp-settings-page-head">
        <strong>${t.settingsDialogTitle}</strong>
        <span>${t.settingsDialogDesc}</span>
      </div>
      <div class="smbp-settings-grid">
        <div class="smbp-settings-card">
          <label>${t.settingsDeckIds}</label>
          <select data-role="deckIds">
            <option value="${escapeHtml(settings.deckTaskPreferredDeckIds)}">Пак #${escapeHtml(settings.deckTaskPreferredDeckIds)}</option>
          </select>
          <small>${t.settingsDeckIdsDesc}</small>
          <small data-role="deckCatalogStatus">${t.settingsDeckLoading}</small>
          <button class="smbp-btn smbp-btn-secondary" data-action="testDeck" type="button">${t.settingsDeckTest}</button>
        </div>
        <div class="smbp-settings-card">
          <label>${t.settingsCommentText}</label>
          <textarea data-role="commentText" maxlength="240">${escapeHtml(settings.commentTaskText)}</textarea>
          <small>${t.settingsCommentTextDesc}</small>
        </div>
        <div class="smbp-settings-card">
          <label>${t.settingsReplyText}</label>
          <textarea data-role="replyText" maxlength="240">${escapeHtml(settings.commentReplyTaskText)}</textarea>
          <small>${t.settingsReplyTextDesc}</small>
        </div>
        <div class="smbp-settings-card">
          <label>${t.settingsBlacklist}</label>
          <textarea data-role="titleBlacklist" spellcheck="false">${escapeHtml(formatTitleBlacklist(settings.titleBlacklist))}</textarea>
          <small>${t.settingsBlacklistDesc}</small>
          <input data-role="blacklistAdd" type="text" maxlength="120" placeholder="${escapeHtml(t.settingsBlacklistPlaceholder)}">
          <button class="smbp-btn smbp-btn-secondary" data-action="addBlacklist" type="button">${t.settingsBlacklistAdd}</button>
        </div>
        <div class="smbp-settings-card">
          <label>Покупка глав (задача за тикет)</label>
          <label style="display:flex;align-items:center;gap:8px;margin:8px 0 2px;font-weight:600;cursor:pointer">
            <input type="checkbox" data-role="chapterBuyOnlyLicensed" ${settings.chapterBuyOnlyLicensed ? 'checked' : ''} style="width:auto;margin:0">
            Покупать только в лицензированных тайтлах
          </label>
          <small>С активной подпиской главы обычных тайтлов бесплатны — покупка для задачи идёт только в лицензированных.</small>
          <label style="margin-top:12px">Тайтлы для покупки (dir, по одному в строке)</label>
          <textarea data-role="chapterBuyTitles" spellcheck="false" placeholder="solo-leveling_">${escapeHtml(settings.chapterBuyTitles)}</textarea>
          <small>Если пусто — авто-подбор подходящих тайтлов.</small>
          <label style="margin-top:12px">Чёрный список (бандл-онли)</label>
          <textarea data-role="chapterBuyBundleBlacklist" spellcheck="false" placeholder="bundle-only-title_">${escapeHtml(settings.chapterBuyBundleBlacklist)}</textarea>
          <small>Тайтлы, где главы продаются только пачкой (бандлом) — исключаются из авто-подбора.</small>
        </div>
        <div class="smbp-settings-card">
          <label>Приоритет кастомизации (задача «Новый образ»)</label>
          <div class="smbp-prio-list" data-role="customizationPriority">
            ${settings.customizationPriority.map((key, i) => `
              <div class="smbp-prio-row" data-key="${escapeHtml(key)}" style="display:flex;align-items:center;gap:10px;padding:7px 10px;margin-top:6px;background:#1e1f26;border:1px solid #27272a;border-radius:10px">
                <span class="smbp-prio-idx" style="min-width:18px;font-weight:700;color:#3b82f6">${i + 1}</span>
                <span class="smbp-prio-label" style="flex:1">${escapeHtml(CUSTOMIZATION_CATEGORY_LABELS[key] || key)}</span>
                <span style="display:flex;gap:4px">
                  <button class="smbp-btn smbp-btn-secondary" data-action="prioUp" type="button" title="Выше" style="padding:2px 10px">↑</button>
                  <button class="smbp-btn smbp-btn-secondary" data-action="prioDown" type="button" title="Ниже" style="padding:2px 10px">↓</button>
                </span>
              </div>
            `).join('')}
          </div>
          <small>helper наденет первый доступный предмет сверху вниз. Меняй порядок стрелками.</small>
        </div>
        <div class="smbp-settings-actions">
          <button class="smbp-btn smbp-btn-secondary" data-action="reset" type="button">${t.settingsReset}</button>
        </div>
        <div class="smbp-settings-status" data-role="status"></div>
      </div>
    `;
    return page;
  }

  function attachSettingsPageBehavior(page, initialSettings, rerender) {
    const getValue = role => page.querySelector(`[data-role="${role}"]`);
    const status = getValue('status');
    const deckCatalogStatus = getValue('deckCatalogStatus');
    const readSettings = () => normalizeSmbpSettings({
      deckTaskPreferredDeckIds: getValue('deckIds').value,
      commentTaskText: getValue('commentText').value,
      commentReplyTaskText: getValue('replyText').value,
      titleBlacklist: parseTitleBlacklist(getValue('titleBlacklist')?.value || ''),
      chapterBuyOnlyLicensed: getValue('chapterBuyOnlyLicensed') ? getValue('chapterBuyOnlyLicensed').checked : true,
      chapterBuyTitles: getValue('chapterBuyTitles')?.value || '',
      chapterBuyBundleBlacklist: getValue('chapterBuyBundleBlacklist')?.value || '',
      customizationPriority: [...(getValue('customizationPriority')?.querySelectorAll('.smbp-prio-row') || [])].map(row => row.dataset.key)
    });
    let saveTimer = null;

    const setStatus = message => {
      if (status) status.textContent = message || '';
    };

    const formatDeckOption = pack => {
      const count = Number(pack?.count || 0);
      const suffix = `${count} шт.`;
      return `${pack?.name || `Пак #${pack?.id || '?'}`} · ${suffix} · #${pack?.id || '?'}`;
    };

    const setDeckOptions = (packs = [], selectedValue = initialSettings.deckTaskPreferredDeckIds) => {
      const select = getValue('deckIds');
      if (!select) return false;
      const selectedId = Number(normalizeAutomationSettings({ deckTaskPreferredDeckIds: selectedValue }).deckTaskPreferredDeckIds.split(',')[0] || 0);
      let nextSelected = packs.some(pack => Number(pack.id) === selectedId)
        ? selectedId
        : Number(packs[0]?.id || selectedId || 10);
      if (!Number.isInteger(nextSelected) || nextSelected <= 0) nextSelected = 10;

      const optionItems = packs.length
        ? packs
        : [{ id: nextSelected, name: `Пак #${nextSelected}`, count: 0 }];

      select.innerHTML = optionItems
        .map(pack => `<option value="${escapeHtml(pack.id)}">${escapeHtml(formatDeckOption(pack))}</option>`)
        .join('');
      select.value = String(nextSelected);
      return String(nextSelected) !== String(selectedId);
    };

    const saveNow = async (message = t.settingsSaved) => {
      const nextSettings = readSettings();
      await smb.saveSettings(nextSettings);
      setStatus(message);
      return nextSettings;
    };

    const scheduleSave = () => {
      window.clearTimeout(saveTimer);
      saveTimer = window.setTimeout(() => {
        saveNow().catch(error => {
          setStatus(t.taskFailed(error?.message || error));
        });
      }, 450);
    };

    const loadDeckOptions = async () => {
      const select = getValue('deckIds');
      if (!select || typeof smb.tasks?.listAvailableDeckPacks !== 'function') return;
      select.disabled = true;
      if (deckCatalogStatus) deckCatalogStatus.textContent = t.settingsDeckLoading;
      try {
        const packs = await smb.tasks.listAvailableDeckPacks();
        const changed = setDeckOptions(packs, initialSettings.deckTaskPreferredDeckIds);
        if (deckCatalogStatus) {
          deckCatalogStatus.textContent = packs.length ? t.settingsDeckLoaded(packs.length) : t.settingsDeckEmpty;
        }
        if (changed && packs.length) await saveNow(t.settingsSaved);
      } catch (error) {
        if (deckCatalogStatus) deckCatalogStatus.textContent = t.settingsDeckLoadFailed(error?.message || error);
      } finally {
        select.disabled = false;
      }
    };

    page.addEventListener('click', async event => {
      const action = event.target.closest('[data-action]')?.getAttribute('data-action');
      if (!action) return;

      event.preventDefault();
      event.stopPropagation();

      if (action === 'prioUp' || action === 'prioDown') {
        const row = event.target.closest('.smbp-prio-row');
        const list = getValue('customizationPriority');
        if (!row || !list) return;
        if (action === 'prioUp' && row.previousElementSibling) {
          list.insertBefore(row, row.previousElementSibling);
        } else if (action === 'prioDown' && row.nextElementSibling) {
          list.insertBefore(row.nextElementSibling, row);
        }
        [...list.querySelectorAll('.smbp-prio-idx')].forEach((el, i) => { el.textContent = String(i + 1); });
        await saveNow(t.settingsSaved);
        return;
      }
      if (action === 'addBlacklist') {
        const input = getValue('blacklistAdd');
        const list = getValue('titleBlacklist');
        const value = String(input?.value || '').trim();
        if (!value || !list) return;
        list.value = [list.value.trim(), value].filter(Boolean).join('\n');
        input.value = '';
        await saveNow(t.settingsSaved);
        return;
      }
      if (action === 'testDeck') {
        const button = event.target.closest('button');
        button.disabled = true;
        button.style.opacity = '0.65';
        setStatus(t.settingsDeckTestRunning);
        try {
          const result = await smb.tasks.openConfiguredDeck(getValue('deckIds').value, message => {
            setStatus(message);
          });
          setStatus(t.settingsDeckTestDone(result));
        } catch (error) {
          setStatus(t.taskFailed(error.message || error));
        } finally {
          button.disabled = false;
          button.style.opacity = '';
        }
        return;
      }
      if (action === 'reset') {
        await smb.saveSettings({
          ...getAutomationDefaults(),
          titleBlacklist: {}
        });
        if (typeof rerender === 'function') await rerender();
      }
    }, true);

    const deckSelect = getValue('deckIds');
    deckSelect?.addEventListener('change', () => {
      saveNow().catch(error => {
        setStatus(t.taskFailed(error?.message || error));
      });
    });

    for (const role of ['commentText', 'replyText', 'titleBlacklist', 'chapterBuyTitles', 'chapterBuyBundleBlacklist']) {
      const field = getValue(role);
      if (!field) continue;
      field.addEventListener('input', () => {
        setStatus('');
        scheduleSave();
      });
      field.addEventListener('change', () => {
        scheduleSave();
      });
    }

    const onlyLicensedToggle = getValue('chapterBuyOnlyLicensed');
    onlyLicensedToggle?.addEventListener('change', () => {
      setStatus('');
      scheduleSave();
    });

    loadDeckOptions();
  }

  async function renderSettingsPage() {
    const layout = findSettingsLayout();
    if (!layout?.rightPane) return;
    const initialSettings = normalizeSmbpSettings(await smb.loadSettings());
    restoreSettingsContent(layout.rightPane);
    [...layout.rightPane.children].forEach(child => {
      if (child.id !== 'smbp-settings-page') child.style.display = 'none';
    });

    const page = buildSettingsPage(initialSettings);
    layout.rightPane.appendChild(page);
    attachSettingsPageBehavior(page, initialSettings, () => renderSettingsPage());
  }

  async function renderShellSettingsPage(container) {
    if (!container) return;
    const initialSettings = normalizeSmbpSettings(await smb.loadSettings());
    container.innerHTML = '';
    const page = buildSettingsPage(initialSettings);
    container.appendChild(page);
    attachSettingsPageBehavior(page, initialSettings, () => renderShellSettingsPage(container));
  }

  function injectSettingsEntry() {
    injectStyles();
    const placement = findSettingsAnchorCard();
    const layout = findSettingsLayout();
    if (!placement?.parent || !placement.anchor || !layout?.leftList) return;

    const settingButtons = [...layout.leftList.querySelectorAll('a button, button')];
    for (const button of settingButtons) {
      if (button.closest('#smbp-settings-entry')) continue;
      button.dataset.state = isSmbpSettingsView() ? 'inactive' : (button.dataset.state || 'inactive');
    }

    let entry = document.getElementById('smbp-settings-entry');
    if (!entry) {
      entry = placement.anchor.cloneNode(true);
      entry.id = 'smbp-settings-entry';
    }
    entry.setAttribute('href', `${SETTINGS_ROUTE}${SETTINGS_HASH}`);

    const innerButton = entry.querySelector('button') || entry;
    innerButton.setAttribute('type', 'button');
    innerButton.dataset.state = isSmbpSettingsView() ? 'active' : 'inactive';

    const textNodes = [...innerButton.querySelectorAll('p, span, div')]
      .filter(node => textOf(node) && !node.querySelector('p, span, div'));
    if (textNodes[0]) textNodes[0].textContent = t.settingsCardTitle;
    if (textNodes[1]) textNodes[1].textContent = t.settingsCardDesc;

    const firstBox = innerButton.querySelector('div');
    if (firstBox) {
      firstBox.innerHTML = '<div style="width:48px;height:48px;border-radius:14px;background:#121318;display:flex;align-items:center;justify-content:center;color:#f5f7fb;font:800 18px/1 Segoe UI,system-ui,sans-serif">SM</div>';
    }

    entry.onclick = event => {
      event.preventDefault();
      event.stopPropagation();
      history.pushState({}, '', `${SETTINGS_ROUTE}${SETTINGS_HASH}`);
      injectSettingsEntry();
      renderSettingsPage().catch(error => console.error('[SMBP] settings page failed', error));
    };

    if (!layout.leftList.contains(entry)) {
      if (placement.before && placement.before.parentElement === layout.leftList) {
        layout.leftList.insertBefore(entry, placement.before);
        return;
      }
      layout.leftList.appendChild(entry);
      return;
    }
  }

  function getTaskTypeLabel(task) {
    const kind = smb.tasks.getTaskVisualKind?.(task) || 'task';
    return t.taskType[kind] || t.taskType.task;
  }

  function getTaskRewardExp(task) {
    return Math.max(0, Number(task?.reward || task?.reward_exp || task?.exp || 0) || 0);
  }

  function getMoscowDayKey(timestamp = Date.now()) {
    return new Date(Number(timestamp || Date.now()) + 3 * 60 * 60 * 1000).toISOString().slice(0, 10);
  }

  function normalizeDailyExpState(value) {
    const currentKey = getMoscowDayKey();
    if (!value || value.dateKey !== currentKey) {
      return {
        dateKey: currentKey,
        exp: 0,
        claimedTaskIds: []
      };
    }
    return {
      dateKey: currentKey,
      exp: Math.max(0, Number(value.exp || 0) || 0),
      claimedTaskIds: Array.isArray(value.claimedTaskIds) ? value.claimedTaskIds.map(String) : []
    };
  }

  async function loadDailyTaskExpState() {
    const storage = globalThis.chrome?.storage?.local;
    if (!storage) return normalizeDailyExpState(null);
    return new Promise(resolve => {
      storage.get([DAILY_TASK_EXP_STORE_KEY], data => {
        resolve(normalizeDailyExpState(data?.[DAILY_TASK_EXP_STORE_KEY]));
      });
    });
  }

  async function saveDailyTaskExpState(state) {
    const normalized = normalizeDailyExpState(state);
    const storage = globalThis.chrome?.storage?.local;
    if (!storage) return normalized;
    return new Promise(resolve => {
      storage.set({ [DAILY_TASK_EXP_STORE_KEY]: normalized }, () => resolve(normalized));
    });
  }

  async function recordDailyTaskExp(tasks = []) {
    const entries = (Array.isArray(tasks) ? tasks : [tasks]).filter(Boolean);
    if (!entries.length) return loadDailyTaskExpState();
    const state = await loadDailyTaskExpState();
    const seen = new Set(state.claimedTaskIds.map(String));
    let exp = Number(state.exp || 0) || 0;

    for (const task of entries) {
      const id = String(task?.id || '');
      const reward = getTaskRewardExp(task);
      if (!id || seen.has(id) || reward <= 0) continue;
      seen.add(id);
      exp += reward;
    }

    return saveDailyTaskExpState({
      dateKey: state.dateKey,
      exp,
      claimedTaskIds: Array.from(seen)
    });
  }

  function getTaskActionLabel(task) {
    return smb.tasks.isWorldTravelTask(task)
      ? t.runNewTitles
      : smb.tasks.isChapterReadTask(task)
        ? t.readViaApi
        : smb.tasks.isLikeTask(task)
          ? t.likeViaApi
          : smb.tasks.isExpertRatingTask(task)
            ? t.rateViaApi
            : smb.tasks.isCommentReplyTask(task)
              ? t.replyAndDelete
              : smb.tasks.isOpinionRatingTask(task)
                ? t.rateOpinion
                : smb.tasks.isAutonomousMemoryTask(task)
                  ? t.runHidden
                  : smb.tasks.isDirectGameTask(task)
                    ? t.runViaApi
                    : smb.tasks.isCommentTask(task)
                      ? t.writeAndDelete
                      : smb.tasks.isSimilarTask(task)
                        ? t.voteSimilar
                        : smb.tasks.isPersonalProfileTask(task) || smb.tasks.isProfileTask(task)
                          ? t.visitProfile
                          : smb.tasks.isFriendRequestTask(task)
                            ? t.sendFriendRequest
                            : smb.tasks.isGuildJoinTask(task)
                              ? t.sendGuildRequests
                              : smb.tasks.isExchangeTask(task)
                                ? t.sendExchange
                                : smb.tasks.isCardUpgradeTask(task)
                                  ? 'Апгрейд карт'
                                  : smb.tasks.isDeckCardTask(task)
                                    ? t.openDeck
                                    : smb.tasks.isInventoryTask(task)
                                      ? t.useInventory
                                      : smb.tasks.isShopPurchaseTask(task)
                                        ? 'Купить предмет'
                                        : smb.tasks.isTicketSpendTask(task)
                                          ? t.spendTicket
                                          : t.runViaCatalog;
  }

  function setTaskState(node, state) {
    node.classList.remove('smbp-item--ready', 'smbp-item--running', 'smbp-item--error', 'smbp-item--manual');
    if (state === 'ready') node.classList.add('smbp-item--ready');
    if (state === 'running') node.classList.add('smbp-item--running');
    if (state === 'error') node.classList.add('smbp-item--error');
    if (state === 'manual') node.classList.add('smbp-item--manual');
    const badge = node.querySelector?.('[data-role="task-state"]');
    if (badge) {
      badge.className = `smbp-badge smbp-badge-state smbp-badge-state--${state || 'idle'}`;
      badge.textContent = getTaskStateLabel(state);
    }
  }

  function getTaskStateLabel(state) {
    return state === 'ready'
      ? t.taskStateReady
      : state === 'running'
        ? t.taskStateRunning
        : state === 'error'
          ? t.taskStateError
          : state === 'manual'
            ? t.taskStateManual
            : t.taskStateIdle;
  }

  function createSectionHeader(title, description) {
    const header = document.createElement('div');
    header.className = 'smbp-section';
    header.innerHTML = `<strong>${title}</strong><span>${description}</span>`;
    return header;
  }

  function formatRelatedTaskSummary(tasks = []) {
    const changedTasks = tasks.filter(task => task && task.changed);
    const source = changedTasks.length ? changedTasks : tasks;
    return source
      .map(task => `${task.current ? '[выбрана] ' : ''}${task.name}: ${task.progress}/${task.goal}`)
      .join(' | ');
  }

  function isInlineRunnableTask(task) {
    return (
      smb.tasks.isAutoSearchTask(task) ||
      smb.tasks.isWorldTravelTask(task) ||
      smb.tasks.isChapterReadTask(task) ||
      smb.tasks.isLikeTask(task) ||
      smb.tasks.isExpertRatingTask(task) ||
      smb.tasks.isCommentReplyTask(task) ||
      smb.tasks.isOpinionRatingTask(task) ||
      smb.tasks.isAutonomousMemoryTask(task) ||
      smb.tasks.isDirectGameTask(task) ||
      smb.tasks.isCommentTask(task) ||
      smb.tasks.isSimilarTask(task) ||
      smb.tasks.isPersonalProfileTask(task) ||
      smb.tasks.isProfileTask(task) ||
      smb.tasks.isFriendRequestTask(task) ||
      smb.tasks.isExchangeTask(task) ||
      smb.tasks.isCardUpgradeTask(task) ||
      smb.tasks.isDeckCardTask(task) ||
      smb.tasks.isInventoryTask(task) ||
      smb.tasks.isShopPurchaseTask(task) ||
      smb.tasks.isTicketSpendTask(task)
    );
  }

  function getAutomationTaskPriority(task) {
    if (smb.tasks.isWorldTravelTask(task)) return 10;
    if (smb.tasks.isAutoSearchTask(task)) return 20;
    if (smb.tasks.isChapterReadTask(task)) return 30;
    if (smb.tasks.isExpertRatingTask(task)) return 40;
    if (smb.tasks.isLikeTask(task)) return 50;
    if (smb.tasks.isCardUpgradeTask(task)) return 80;
    if (smb.tasks.isShopPurchaseTask(task)) return 90;
    if (smb.tasks.isTicketSpendTask(task)) return 95;
    return 100;
  }

  function isRunnableAutomationTask(task) {
    return Boolean(task) &&
      !task.claimed &&
      !smb.isTaskDone(task) &&
      (!smb.tasks.getTaskRoute(task) || smb.tasks.isDirectGameTask(task) || smb.tasks.isAutonomousMemoryTask(task)) &&
      !smb.tasks.isGuildJoinTask(task) &&
      isInlineRunnableTask(task);
  }

  function renderSummaryNodeContent(node, item) {
    const total = Math.max(0, Number(item?.total || 0));
    const done = Math.max(0, Number(item?.done || 0));
    const sectionLabels = {
      'Daily refresh': 'Ежедневные задания',
      Daily: 'Ежедневные задания',
      'Weekly refresh': 'Еженедельные задания',
      Weekly: 'Еженедельные задания',
      Permanent: 'Постоянные задания'
    };
    const label = sectionLabels[item?.label] || item?.label || 'Задания';
    node.innerHTML = `
      <div class="smbp-item-head">
        <strong>${escapeHtml(label)}</strong>
        <span class="smbp-progress">${done}/${total}<span class="smbp-section-chevron">›</span></span>
      </div>
    `;
  }

  function createSectionAccordion(key, item, openSectionKeys) {
    const root = document.createElement('div');
    root.className = 'smbp-section-accordion';
    root.dataset.sectionRoot = key;
    if (openSectionKeys.has(key)) root.classList.add('smbp-section-accordion--open');

    const header = document.createElement('div');
    header.className = 'smbp-item smbp-item-summary';
    header.dataset.section = key;
    header.setAttribute('role', 'button');
    header.tabIndex = 0;
    renderSummaryNodeContent(header, item);

    const content = document.createElement('div');
    content.className = 'smbp-section-content';
    content.dataset.sectionContent = key;

    const toggle = () => {
      const open = !root.classList.contains('smbp-section-accordion--open');
      root.classList.toggle('smbp-section-accordion--open', open);
      if (open) openSectionKeys.add(key);
      else openSectionKeys.delete(key);
    };

    header.addEventListener('click', toggle);
    header.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggle();
    });

    root.appendChild(header);
    root.appendChild(content);
    return { root, content };
  }

  function attachUtilityAccordion(root, key, openKeys) {
    if (!root || !key || !openKeys) return;
    root.classList.add('smbp-utility-accordion');
    root.classList.toggle('smbp-utility-accordion--open', openKeys.has(key));

    const header = root.querySelector('[data-role="utility-head"]');
    if (!header) return;

    const toggle = () => {
      const open = !root.classList.contains('smbp-utility-accordion--open');
      root.classList.toggle('smbp-utility-accordion--open', open);
      if (open) openKeys.add(key);
      else openKeys.delete(key);
    };

    header.addEventListener('click', toggle);
    header.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      toggle();
    });
  }

  function getRunnableAutomationTasks(state) {
    return (state?.automatableTasks || [])
      .filter(isRunnableAutomationTask)
      .map((task, index) => ({ task, index }))
      .sort((left, right) => {
        const priorityDelta = getAutomationTaskPriority(left.task) - getAutomationTaskPriority(right.task);
        return priorityDelta || left.index - right.index;
      })
      .map(item => item.task);
  }

  function findFreshRunnableTask(state, queuedTask) {
    const freshTask = (state?.automatableTasks || []).find(task => Number(task?.id || 0) === Number(queuedTask?.id || 0)) || queuedTask;
    return isRunnableAutomationTask(freshTask) ? freshTask : null;
  }

  function withTaskTimeout(taskName, promise) {
    let timer = null;
    const timeout = new Promise((_, reject) => {
      timer = window.setTimeout(() => {
        reject(new Error(`Таймаут выполнения задачи: ${taskName}`));
      }, TASK_RUN_TIMEOUT_MS);
    });
    return Promise.race([promise, timeout]).finally(() => {
      if (timer) window.clearTimeout(timer);
    });
  }

  async function runTaskAutomation(task, progressCb) {
    const lockKey = String(task?.id || task?.event || task?.name || 'task');
    if (activeRunnerLocks.has(lockKey)) {
      throw new Error(t.duplicateRun);
    }
    activeRunnerLocks.add(lockKey);
    try {
      if (smb.isTaskReady(task)) {
        return {
          before: task,
          after: task,
          claimed: false,
          skippedReady: true
        };
      }

      const runner = smb.tasks.isWorldTravelTask(task)
        ? smb.tasks.runWorldTravelTask(task, progressCb)
        : smb.tasks.isChapterReadTask(task)
          ? smb.tasks.runChapterReadTask(task, progressCb)
          : smb.tasks.isLikeTask(task)
            ? smb.tasks.runLikeTask(task, progressCb)
            : smb.tasks.isExpertRatingTask(task)
              ? smb.tasks.runExpertRatingTask(task, progressCb)
              : smb.tasks.isCommentReplyTask(task)
                ? smb.tasks.runCommentReplyTask(task, progressCb)
                : smb.tasks.isOpinionRatingTask(task)
                  ? smb.tasks.runOpinionRatingTask(task, progressCb)
                  : smb.tasks.isAutonomousMemoryTask(task)
                    ? smb.tasks.runAutonomousMemoryTask(task, progressCb)
                    : smb.tasks.isDirectGameTask(task)
                      ? smb.tasks.runDirectGameTask(task, progressCb)
                      : smb.tasks.isCommentTask(task)
                        ? smb.tasks.runCommentTask(task, progressCb)
                        : smb.tasks.isSimilarTask(task)
                          ? smb.tasks.runSimilarTask(task, progressCb)
                          : smb.tasks.isPersonalProfileTask(task)
                            ? smb.tasks.runPersonalProfileTask(task, progressCb)
                            : smb.tasks.isProfileTask(task)
                              ? smb.tasks.runProfileTask(task, progressCb)
                              : smb.tasks.isFriendRequestTask(task)
                                ? smb.tasks.runFriendRequestTask(task, progressCb)
                                : smb.tasks.isExchangeTask(task)
                                  ? smb.tasks.runExchangeTask(task, progressCb)
                                  : smb.tasks.isCardUpgradeTask(task)
                                    ? smb.tasks.runCardUpgradeTask(task, progressCb)
                                    : smb.tasks.isDeckCardTask(task)
                                      ? smb.tasks.runNewCardsTask(task, progressCb)
                                      : smb.tasks.isInventoryTask(task)
                                        ? smb.tasks.runInventoryTask(task, progressCb)
                                        : smb.tasks.isShopPurchaseTask(task)
                                          ? smb.tasks.runShopPurchaseTask(task, progressCb)
                                          : smb.tasks.isTicketSpendTask(task)
                                            ? smb.tasks.runTicketSpendTask(task, progressCb)
                                            : smb.tasks.runSearchTask(task, progressCb);
      return await withTaskTimeout(task?.name || 'Задача', runner);
    } finally {
      activeRunnerLocks.delete(lockKey);
    }
  }

  async function finalizeTaskResult(task, result, progressCb) {
    if (result?.after && smb.isTaskReady(result.after) && !result.claimed) {
      progressCb?.(`Забираю награду: ${task.name}`);
      await smb.claimTask(result.after.id);
      result.claimed = true;
      const claimedState = await smb.tasks.loadState();
      result.after = claimedState.tasks.find(item => item.id === result.after.id) || result.after;
    }
    return result;
  }

  function pushDryRunPlan(ui, plan) {
    if (!plan) return;
    ui.pushLog(t.dryRunTitle(plan.taskName), 'plan');
    if (plan.expectedProgress) ui.pushLog(t.dryRunExpected(plan.expectedProgress), 'plan');
    ui.pushLog(t.dryRunSelected((plan.selected || []).length), 'plan');
    if (Array.isArray(plan.filters) && plan.filters.length) {
      for (const filter of plan.filters) {
        const tags = (filter.tags || []).map(tag => `${tag.name} #${tag.id}`).join(', ');
        ui.pushLog(`${filter.type}: ${tags}`, 'plan');
      }
    }
    for (const item of (plan.selected || []).slice(0, 4)) {
      ui.pushLog(`${item.title}${item.chapterId ? ` #${item.chapterId}` : ''}`, 'plan');
    }
    if (Array.isArray(plan.warnings)) {
      for (const warning of plan.warnings.slice(0, 2)) ui.pushLog(warning, 'plan');
    }
    if (Array.isArray(plan.requests)) ui.pushLog(t.dryRunRequests(plan.requests.length), 'plan');
  }

  function createQueueHelpers() {
    const queue = document.createElement('div');
    queue.className = 'smbp-queue';
    queue.innerHTML = `
      <div class="smbp-queue-head" data-role="utility-head" role="button" tabindex="0">
        <span>${t.queueTitle}</span>
        <span class="smbp-utility-count"><span data-role="queue-count">0</span><span class="smbp-section-chevron">›</span></span>
      </div>
      <div class="smbp-queue-list" data-role="queue-list" data-utility-content>
        <div class="smbp-log-empty">${t.queueEmpty}</div>
      </div>
    `;

    const countNode = queue.querySelector('[data-role="queue-count"]');
    const listNode = queue.querySelector('[data-role="queue-list"]');
    const items = new Map();
    const labels = {
      pending: t.queuePending,
      running: t.queueRunning,
      done: t.queueDone,
      error: t.queueError,
      skipped: t.queueSkipped
    };

    function render() {
      const rows = [...items.values()];
      countNode.textContent = String(rows.length);
      listNode.innerHTML = '';
      if (!rows.length) {
        listNode.innerHTML = `<div class="smbp-log-empty">${t.queueEmpty}</div>`;
        return;
      }
      for (const item of rows) {
        const node = document.createElement('div');
        node.className = `smbp-queue-item smbp-queue-item--${item.state}`;
        node.innerHTML = `
          <strong>${escapeHtml(item.name)}</strong>
          <span class="smbp-queue-state">${escapeHtml(labels[item.state] || item.state)}</span>
        `;
        listNode.appendChild(node);
      }
    }

    return {
      set(tasks = []) {
        items.clear();
        for (const task of tasks) {
          items.set(Number(task?.id || 0), {
            name: String(task?.name || 'Task'),
            state: 'pending'
          });
        }
        render();
      },
      root: queue,
      update(taskId, state, name) {
        const key = Number(taskId || 0);
        const current = items.get(key) || { name: String(name || 'Task'), state: 'pending' };
        current.state = state;
        if (name) current.name = name;
        items.set(key, current);
        render();
      }
    };
  }

  function createTaskNode(task, options = {}) {
    const {
      actionLabel = '',
      previewLabel = '',
      note = '',
      onAction = null,
      onPreview = null,
      state = smb.isTaskReady(task) ? 'ready' : 'idle',
      actionClass = 'smbp-link'
    } = options;

    const node = document.createElement('div');
    node.className = 'smbp-item';
    node.dataset.taskId = String(task?.id || '');
    const title = escapeHtml(normalizePlainText(task?.name || 'Задача'));
    const description = escapeHtml(normalizePlainText(task?.description || ''));
    const noteText = escapeHtml(normalizePlainText(note || ''));
    const actionText = escapeHtml(normalizePlainText(actionLabel || ''));
    const rewardExp = getTaskRewardExp(task);
    node.innerHTML = `
      <div class="smbp-item-head">
        <strong>${title}</strong>
        <span class="smbp-progress">${smb.formatTaskProgress(task)}</span>
      </div>
      <div class="smbp-item-meta">
        <span class="smbp-badge">${getTaskTypeLabel(task)}</span>
        <span class="smbp-badge smbp-badge-state smbp-badge-state--${escapeHtml(state || 'idle')}" data-role="task-state">${escapeHtml(getTaskStateLabel(state))}</span>
        ${rewardExp ? `<span class="smbp-badge smbp-badge-exp">${escapeHtml(t.taskExp(rewardExp))}</span>` : ''}
      </div>
      ${description ? `<small>${description}</small>` : ''}
      ${noteText ? `<div class="smbp-item-note">${noteText}</div>` : ''}
      ${(actionText || previewLabel) ? `
        <div class="smbp-action-row">
          ${actionText ? `<a class="${actionClass}" data-role="task-action">${actionText}</a>` : ''}
          ${previewLabel ? `<a class="smbp-link" data-role="task-preview">${escapeHtml(normalizePlainText(previewLabel))}</a>` : ''}
        </div>
      ` : ''}
    `;
    setTaskState(node, state);
    if (actionLabel && onAction) {
      node.querySelector('[data-role="task-action"]')?.addEventListener('click', onAction);
    }
    if (previewLabel && onPreview) {
      node.querySelector('[data-role="task-preview"]')?.addEventListener('click', onPreview);
    }
    return node;
  }

  function createUiHelpers(root, initialStatus = t.ready) {
    const overview = document.createElement('div');
    overview.className = 'smbp-overview';
    overview.innerHTML = `
      <div class="smbp-meta">
        <div class="smbp-chip"><strong data-role="primary">0</strong><span>${t.doneChip}</span></div>
        <div class="smbp-chip"><strong data-role="secondary">0</strong><span>${t.readyChip}</span></div>
      </div>
      <div class="smbp-status">
        <div class="smbp-statusbar smbp-statusbar--idle">
          <strong data-role="status-label">${t.statusIdle}</strong>
          <span data-role="status-message">${initialStatus}</span>
        </div>
        <div class="smbp-current">
          <strong>${t.currentTask}</strong>
          <span class="smbp-muted" data-role="current-task">${t.noCurrentTask}</span>
        </div>
        <div class="smbp-log">
          <strong>${t.lastActions}</strong>
          <div class="smbp-log-list" data-role="log-list">
            <div class="smbp-log-empty">${t.noActions}</div>
          </div>
        </div>
      </div>
    `;
    root.appendChild(overview);

    const primaryValue = overview.querySelector('[data-role="primary"]');
    const secondaryValue = overview.querySelector('[data-role="secondary"]');
    const chips = overview.querySelectorAll('.smbp-chip');
    const primaryLabel = chips[0].querySelector('span');
    const secondaryLabel = chips[1].querySelector('span');
    const statusBar = overview.querySelector('.smbp-statusbar');
    const statusLabel = overview.querySelector('[data-role="status-label"]');
    const statusMessage = overview.querySelector('[data-role="status-message"]');
    const currentTask = overview.querySelector('[data-role="current-task"]');
    const logList = overview.querySelector('[data-role="log-list"]');
    const logEntries = [];
    const renderLogs = () => {
      logList.innerHTML = '';
      if (!logEntries.length) {
        logList.innerHTML = `<div class="smbp-log-empty">${escapeHtml(t.noActions)}</div>`;
        return;
      }
      const groups = [];
      for (const entry of logEntries) {
        let group = groups.find(item => item.name === entry.group);
        if (!group) {
          group = { name: entry.group, entries: [] };
          groups.push(group);
        }
        group.entries.push(entry);
      }
      for (const group of groups.slice(0, 4)) {
        const groupNode = document.createElement('div');
        groupNode.className = 'smbp-log-group';
        groupNode.innerHTML = `<div class="smbp-log-group-title">${escapeHtml(group.name || t.lastActions)}</div>`;
        for (const entry of group.entries.slice(0, 3)) {
          const item = document.createElement('div');
          item.className = `smbp-log-entry smbp-log-entry--${entry.tone}`;
          item.textContent = entry.message;
          groupNode.appendChild(item);
        }
        logList.appendChild(groupNode);
      }
    };

    return {
      status(message, tone = 'idle') {
        statusBar.className = `smbp-statusbar smbp-statusbar--${tone}`;
        statusLabel.textContent = tone === 'running'
          ? t.statusRunning
          : tone === 'done'
            ? t.statusDone
            : tone === 'error'
              ? t.statusError
              : t.statusIdle;
        statusMessage.textContent = message;
      },
      setCurrentTask(name = '') {
        currentTask.textContent = name || t.noCurrentTask;
        currentTask.classList.toggle('smbp-muted', !name);
      },
      pushLog(message, tone = 'idle', group = '') {
        if (!message) return;
        const activeGroup = group || currentTask.textContent || t.lastActions;
        logEntries.unshift({ message, tone, group: activeGroup });
        if (logEntries.length > 16) logEntries.length = 16;
        renderLogs();
      },
      setPrimary(value, label) {
        primaryValue.textContent = value;
        if (label) primaryLabel.textContent = label;
      },
      setSecondary(value, label) {
        secondaryValue.textContent = value;
        if (label) secondaryLabel.textContent = label;
      }
    };
  }

  function escapeHtml(value) {
    return String(value || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function normalizePlainText(value) {
    return String(value || '')
      .replace(/<[^>]*>/g, ' ')
      .replace(/&nbsp;/gi, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractProgressNumbers(message) {
    const text = String(message || '').trim();
    const match = text.match(/^(?:Прогресс вырос:\s*|.+?:\s*)(\d+)\s*\/\s*(\d+)$/);
    if (!match) return null;
    return {
      progress: Number(match[1] || 0),
      goal: Number(match[2] || 0)
    };
  }

  let activeDeckChoiceCleanup = null;
  let activeCardUpgradeCleanup = null;

  function showDeckChoiceModal(options = {}) {
    injectStyles();
    activeDeckChoiceCleanup?.();

    const cards = Array.isArray(options.cards) ? options.cards : [];
    const overlay = document.createElement('div');
    overlay.className = 'smbp-deck-overlay';

    let selectedCardId = Number(cards.find(card => card?.canChoose)?.id || 0) || null;
    let settled = false;

    overlay.innerHTML = `
      <div class="smbp-deck-modal" role="dialog" aria-modal="true" aria-label="${escapeHtml(t.deckModalTitle)}">
        <div class="smbp-deck-modal-head">
          <div>
            <strong>${escapeHtml(options.deckName || t.deckModalTitle)}</strong>
            <span>${escapeHtml(t.deckModalDesc)}</span>
          </div>
          <button class="smbp-close" type="button" aria-label="${escapeHtml(t.close)}">${t.close}</button>
        </div>
        <div class="smbp-deck-modal-body">
          <div class="smbp-deck-status">
            ${escapeHtml(options.premiumAvailable ? t.deckPremiumAvailable : t.deckPremiumLocked)}
          </div>
          <div class="smbp-deck-grid">
            ${cards.map(card => `
              <button
                class="smbp-deck-card${card?.canChoose ? '' : ' is-disabled'}${Number(card?.id || 0) === selectedCardId ? ' is-selected' : ''}"
                type="button"
                data-card-id="${Number(card?.id || 0)}"
                ${card?.canChoose ? '' : 'disabled'}
              >
                <img src="${escapeHtml(card?.imageUrl || '')}" alt="${escapeHtml(card?.label || 'Card')}">
                <span class="smbp-deck-rank">${escapeHtml(card?.rankLabel || '?')}</span>
                ${card?.premiumSlot ? `<span class="smbp-deck-premium">VIP</span>` : ''}
                <div class="smbp-deck-copy">
                  <strong>${escapeHtml(card?.label || 'Карта')}</strong>
                  <span>${escapeHtml(card?.subtitle || card?.titleName || '')}</span>
                  <small>${escapeHtml(card?.canChoose ? `Ранг ${card?.rankLabel || '?'}` : t.deckPremiumOnly)}</small>
                </div>
              </button>
            `).join('')}
          </div>
          <div class="smbp-deck-actions">
            <button class="smbp-btn smbp-btn-secondary" type="button" data-role="cancel">${t.deckCancel}</button>
            <button class="smbp-btn smbp-btn-primary" type="button" data-role="submit" ${selectedCardId ? '' : 'disabled'}>${t.deckPickCard}</button>
          </div>
        </div>
      </div>
    `;

    const closeButton = overlay.querySelector('.smbp-close');
    const cancelButton = overlay.querySelector('[data-role="cancel"]');
    const submitButton = overlay.querySelector('[data-role="submit"]');
    const cardButtons = Array.from(overlay.querySelectorAll('.smbp-deck-card'));

    const cleanup = () => {
      if (overlay.isConnected) overlay.remove();
      document.removeEventListener('keydown', onKeyDown, true);
      if (activeDeckChoiceCleanup === cleanup) activeDeckChoiceCleanup = null;
    };

    const rejectChoice = reject => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(t.deckChoiceCancelled));
    };

    const updateSelection = nextId => {
      selectedCardId = Number(nextId || 0) || null;
      for (const button of cardButtons) {
        button.classList.toggle('is-selected', Number(button.dataset.cardId || 0) === selectedCardId);
      }
      submitButton.disabled = !selectedCardId;
    };

    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        rejectChoice(rejectRef);
      }
    };

    let rejectRef = null;

    const promise = new Promise((resolve, reject) => {
      rejectRef = reject;

      closeButton.addEventListener('click', () => rejectChoice(reject));
      cancelButton.addEventListener('click', () => rejectChoice(reject));
      overlay.addEventListener('click', event => {
        if (event.target === overlay) rejectChoice(reject);
      });

      for (const button of cardButtons) {
        if (button.disabled) continue;
        button.addEventListener('click', () => updateSelection(button.dataset.cardId));
      }

      submitButton.addEventListener('click', () => {
        const chosenCard = cards.find(card => Number(card?.id || 0) === selectedCardId);
        if (!chosenCard || !chosenCard.canChoose || settled) return;
        settled = true;
        cleanup();
        resolve(chosenCard);
      });
    });

    activeDeckChoiceCleanup = cleanup;
    document.addEventListener('keydown', onKeyDown, true);
    document.documentElement.appendChild(overlay);
    return promise;
  }

  function showCardUpgradeModal(plan = {}) {
    injectStyles();
    activeCardUpgradeCleanup?.();

    const overlay = document.createElement('div');
    overlay.className = 'smbp-deck-overlay';
    const tabs = [
      { key: 'common', label: 'Обычный', helper: '2 карты одного произведения и одного ранга.' },
      { key: 'exclusive', label: 'Эксклюзивный', helper: 'Нужно минимум 3 карты одного ранга. Расширение выберет 3 карты разных произведений.' },
      { key: 'random', label: 'Рандомный', helper: 'Нужно минимум 3 карты одного ранга. Система выбора такая же, как для эксклюзивного.' }
    ];
    let selectedType = plan.commonCandidates?.length ? 'common' : (plan.exclusiveCandidates?.some(item => !item.disabled) ? 'exclusive' : 'random');
    let selectedKey = null;
    let settled = false;

    const getCandidates = type => {
      if (type === 'exclusive') return plan.exclusiveCandidates || [];
      if (type === 'random') return plan.randomCandidates || [];
      return plan.commonCandidates || [];
    };
    const getSelected = () => getCandidates(selectedType).find(item => item.key === selectedKey && !item.disabled) || null;
    const pickDefault = () => {
      const first = getCandidates(selectedType).find(item => !item.disabled);
      selectedKey = first?.key || null;
    };
    const rankSummary = () => {
      const rankOrder = ['F', 'E', 'D', 'C', 'B', 'A', 'S', 'RE', 'EV'];
      const totals = plan.rankTotals || {};
      return rankOrder
        .map(rank => [rank, Number(totals[rank] || 0)])
        .map(([rank, count]) => `<span class="smbp-upgrade-rank-pill">${escapeHtml(rank)}-${count}</span>`)
        .join('');
    };
    const renderCards = cards => (cards || []).slice(0, 3).map(card => (
      card?.imageUrl ? `<img src="${escapeHtml(card.imageUrl)}" alt="${escapeHtml(card.label || 'Card')}">` : ''
    )).join('');
    const typeLabel = type => tabs.find(tab => tab.key === type)?.label || type;
    const render = () => {
      const candidates = getCandidates(selectedType);
      if (!selectedKey || !candidates.some(item => item.key === selectedKey && !item.disabled)) pickDefault();
      const helper = tabs.find(tab => tab.key === selectedType)?.helper || '';
      overlay.innerHTML = `
        <div class="smbp-deck-modal" role="dialog" aria-modal="true" aria-label="Апгрейд карточек">
          <div class="smbp-deck-modal-head">
            <div>
              <strong>Апгрейд карточек</strong>
              <span>Выбери тип апгрейда и подходящий набор карт. Карты будут потрачены после подтверждения.</span>
            </div>
            <button class="smbp-close" type="button" aria-label="${escapeHtml(t.close)}">${t.close}</button>
          </div>
          <div class="smbp-deck-modal-body">
            <div class="smbp-upgrade-tabs">
              ${tabs.map(tab => `
                <button class="smbp-upgrade-tab${tab.key === selectedType ? ' is-active' : ''}" type="button" data-type="${escapeHtml(tab.key)}">${escapeHtml(tab.label)}</button>
              `).join('')}
            </div>
            <div class="smbp-upgrade-ranks">${rankSummary()}</div>
            <p class="smbp-upgrade-helper">${escapeHtml(helper)}</p>
            <div class="smbp-upgrade-list">
              ${candidates.length ? candidates.map(candidate => `
                <button
                  class="smbp-upgrade-option${candidate.key === selectedKey ? ' is-selected' : ''}${candidate.disabled ? ' is-disabled' : ''}"
                  type="button"
                  data-key="${escapeHtml(candidate.key)}"
                  ${candidate.disabled ? 'disabled' : ''}
                >
                  <strong>${escapeHtml(candidate.label || 'Вариант')}</strong>
                  <span>${escapeHtml(candidate.meta || '')}</span>
                  <div class="smbp-upgrade-cards">${renderCards(candidate.cards)}</div>
                </button>
              `).join('') : '<div class="smbp-upgrade-option is-disabled"><strong>Нет вариантов</strong><span>Для этого типа нет подходящих карт.</span></div>'}
            </div>
            <div class="smbp-deck-actions">
              <button class="smbp-btn smbp-btn-secondary" type="button" data-role="cancel">Отмена</button>
              <button class="smbp-btn smbp-btn-primary" type="button" data-role="submit" ${getSelected() ? '' : 'disabled'}>Выполнить апгрейд</button>
            </div>
          </div>
        </div>
      `;
      bind();
    };

    const cleanup = () => {
      if (overlay.isConnected) overlay.remove();
      document.removeEventListener('keydown', onKeyDown, true);
      if (activeCardUpgradeCleanup === cleanup) activeCardUpgradeCleanup = null;
    };
    const rejectChoice = reject => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Апгрейд карточек отменён.'));
    };
    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault();
        if (settled) return;
        settled = true;
        rejectRef?.(new Error('Апгрейд карточек отменён.'));
        cleanup();
      }
    };
    let rejectRef = null;
    let resolveRef = null;

    function bind() {
      overlay.querySelector('.smbp-close')?.addEventListener('click', () => rejectChoice(rejectRef));
      overlay.querySelector('[data-role="cancel"]')?.addEventListener('click', () => rejectChoice(rejectRef));
      overlay.querySelector('[data-role="submit"]')?.addEventListener('click', () => {
        const selected = getSelected();
        if (!selected || settled) return;
        settled = true;
        cleanup();
        resolveRef({
          ...selected,
          typeLabel: typeLabel(selectedType)
        });
      });
      for (const tab of overlay.querySelectorAll('.smbp-upgrade-tab')) {
        tab.addEventListener('click', () => {
          selectedType = tab.dataset.type || 'common';
          selectedKey = null;
          render();
        });
      }
      for (const option of overlay.querySelectorAll('.smbp-upgrade-option')) {
        if (option.disabled) continue;
        option.addEventListener('click', () => {
          selectedKey = option.dataset.key || null;
          render();
        });
      }
    }

    const promise = new Promise((resolve, reject) => {
      resolveRef = resolve;
      rejectRef = reject;
      overlay.addEventListener('click', event => {
        if (event.target === overlay) rejectChoice(reject);
      });
      render();
    });

    activeCardUpgradeCleanup = cleanup;
    document.addEventListener('keydown', onKeyDown, true);
    document.documentElement.appendChild(overlay);
    return promise;
  }

  function showCardUpgradeResultModal(options = {}) {
    injectStyles();
    const overlay = document.createElement('div');
    overlay.className = 'smbp-deck-overlay';
    const card = options.resultCard || {};
    overlay.innerHTML = `
      <div class="smbp-deck-modal" role="dialog" aria-modal="true" aria-label="Результат апгрейда">
        <div class="smbp-deck-modal-head">
          <div>
            <strong>Апгрейд завершён</strong>
            <span>${escapeHtml(options.selected?.label || 'Карты объединены')}</span>
          </div>
          <button class="smbp-close" type="button" aria-label="${escapeHtml(t.close)}">${t.close}</button>
        </div>
        <div class="smbp-deck-modal-body">
          <div class="smbp-upgrade-result">
            ${card.imageUrl ? `<img src="${escapeHtml(card.imageUrl)}" alt="${escapeHtml(card.label || 'Card')}">` : '<div></div>'}
            <div class="smbp-upgrade-result-info">
              <strong>${escapeHtml(card.label || 'Получена карта')}</strong>
              <span>${escapeHtml(card.subtitle || '')}</span>
              <span>${escapeHtml(card.rankLabel ? `Ранг ${card.rankLabel}` : '')}</span>
            </div>
          </div>
          <div class="smbp-deck-actions">
            <button class="smbp-btn smbp-btn-primary" type="button" data-role="submit">Готово</button>
          </div>
        </div>
      </div>
    `;
    return new Promise(resolve => {
      const cleanup = () => {
        if (overlay.isConnected) overlay.remove();
        document.removeEventListener('keydown', onKeyDown, true);
        resolve();
      };
      const onKeyDown = event => {
        if (event.key === 'Escape') cleanup();
      };
      overlay.querySelector('.smbp-close')?.addEventListener('click', cleanup);
      overlay.querySelector('[data-role="submit"]')?.addEventListener('click', cleanup);
      overlay.addEventListener('click', event => {
        if (event.target === overlay) cleanup();
      });
      document.addEventListener('keydown', onKeyDown, true);
      document.documentElement.appendChild(overlay);
    });
  }

  function formatCompactNumber(value) {
    const number = Number(value || 0);
    if (!Number.isFinite(number)) return '0';
    return number.toLocaleString('ru-RU');
  }

  function resolveMediaUrl(value) {
    const text = String(value || '').trim();
    if (!text) return '';
    if (/^https?:\/\//i.test(text)) return text;
    try {
      return new URL(text, location.origin).href;
    } catch (_) {
      return text;
    }
  }

  function getUserAvatarUrl(user) {
    const candidates = [
      user?.avatar?.url,
      user?.avatar?.image,
      user?.avatar?.path,
      user?.avatar,
      user?.profile?.avatar
    ];
    return resolveMediaUrl(candidates.find(value => typeof value === 'string' && value.trim()));
  }

  function getBattlepassMaxLevel(payload) {
    const levels = Array.isArray(payload?.content?.levels) ? payload.content.levels : [];
    return Math.max(0, ...levels.map(level => Number(level?.level || 0)).filter(Boolean));
  }

  function findBattlepassBadge(payload, rewardsState) {
    const levels = Array.isArray(payload?.content?.levels) ? payload.content.levels : [];
    let found = null;
    for (const levelEntry of levels) {
      const level = Number(levelEntry?.level || 0);
      const rewardsByVersion = levelEntry?.rewards || {};
      for (const version of ['free', 'paid']) {
        const rewards = Array.isArray(rewardsByVersion?.[version]) ? rewardsByVersion[version] : [];
        const badgeReward = rewards.find(reward => {
          const text = `${reward?.reward_name || ''} ${reward?.name || ''}`.toLowerCase();
          return Number(reward?.reward_type || 0) === 2 || text.includes('бейдж') || text.includes('badge');
        });
        if (!badgeReward) continue;
        const settings = badgeReward.reward_settings || {};
        const stateReward = rewardsState?.rewards?.find(item => item.level === level && item.version === version);
        found = {
          id: Number(settings.badgeId || settings.badge_id || badgeReward.badge_id || badgeReward.id || 0),
          name: settings.name || badgeReward.reward_name || badgeReward.name || 'Бейдж батлпасса',
          icon: resolveMediaUrl(settings.icon || badgeReward.icon || badgeReward.image),
          level,
          version,
          claimed: Boolean(stateReward?.claimed)
        };
        if (version === 'free') return found;
      }
    }
    return found;
  }

  function getClaimedBattlepassRewards(rewardsState, rewardType) {
    const result = [];
    for (const item of rewardsState?.rewards || []) {
      if (!item?.claimed || item?.locked) continue;
      for (const reward of item.rewards || []) {
        if (Number(reward?.reward_type || 0) === Number(rewardType)) result.push(reward);
      }
    }
    return result;
  }

  function countClaimedRewardItems(rewardsState, rewardType) {
    const ids = new Set();
    let fallbackCount = 0;
    for (const reward of getClaimedBattlepassRewards(rewardsState, rewardType)) {
      const settings = reward.reward_settings || {};
      const stableId = settings.item_id || settings.card_id || reward.id || `${rewardType}:${fallbackCount}`;
      ids.add(String(stableId));
      fallbackCount += 1;
    }
    return ids.size || fallbackCount;
  }

  function sumClaimedRewardCount(rewardsState, rewardType) {
    return getClaimedBattlepassRewards(rewardsState, rewardType).reduce((sum, reward) => {
      const settings = reward.reward_settings || {};
      const count = Number(settings.count || settings.amount || 1);
      return sum + (Number.isFinite(count) && count > 0 ? count : 1);
    }, 0);
  }

  async function loadOverviewBadges(userId) {
    if (!userId) return [];
    const badges = [];
    for (let page = 1; page <= 5; page += 1) {
      const payload = await smb.apiGet(`/api/v2/users/${Number(userId)}/badges/?count=120&page=${page}`);
      const results = Array.isArray(payload?.results) ? payload.results : [];
      badges.push(...results);
      if (!payload?.next || !results.length) break;
    }
    return badges;
  }

  async function loadOverviewStats() {
    const [currentPayload, user] = await Promise.all([
      smb.apiGet('/api/battlepass/current/'),
      smb.apiGet('/api/v2/users/current/').catch(() => null)
    ]);
    const rewardsState = smb.tasks.buildRewardsStateFromPayload(currentPayload);
    const userId = Number(user?.id || 0);
    const [badges] = await Promise.all([
      loadOverviewBadges(userId).catch(() => [])
    ]);
    const claimedLightningCount = sumClaimedRewardCount(rewardsState, 7);
    const claimedTicketCount = sumClaimedRewardCount(rewardsState, 1);
    const claimedCustomizationCount = countClaimedRewardItems(rewardsState, 5);
    const claimedDeckCount = sumClaimedRewardCount(rewardsState, 8);
    const badge = findBattlepassBadge(currentPayload, rewardsState);
    const ownedBadge = Boolean(badge?.id && badges.some(item => Number(item?.id || item?.badge?.id || 0) === badge.id));
    const exp = Number(rewardsState.exp || 0);
    const expPerLevel = Number(rewardsState.expPerLevel || 0) || 400;
    const maxLevel = getBattlepassMaxLevel(currentPayload) || Math.max(1, Number(rewardsState.currentLevel || 0));
    const totalExp = Math.max(expPerLevel, maxLevel * expPerLevel);
    const currentLevel = Math.min(maxLevel, Math.floor(exp / expPerLevel));
    const remainingExp = Math.max(0, totalExp - exp);
    const levelProgressExp = exp % expPerLevel;
    const expToNext = currentLevel >= maxLevel ? 0 : Math.max(0, expPerLevel - levelProgressExp);
    return {
      user,
      userId,
      rewardsState,
      battlepassName: rewardsState.battlepassName || 'Battlepass',
      exp,
      expPerLevel,
      totalExp,
      currentLevel,
      maxLevel,
      remainingExp,
      expToNext,
      progressPercent: Math.max(0, Math.min(100, totalExp ? (exp / totalExp) * 100 : 0)),
      lightningTotal: claimedLightningCount,
      tickets: claimedTicketCount,
      customizationCount: claimedCustomizationCount,
      deckCount: claimedDeckCount,
      badge,
      badgeCollected: Boolean(badge?.claimed || ownedBadge)
    };
  }

  function renderOverviewDashboard(body, stats) {
    const username = stats.user?.username || 'не определен';
    const avatarUrl = getUserAvatarUrl(stats.user);
    const initials = username.trim().slice(0, 2).toUpperCase() || 'SM';
    const badge = stats.badge;
    const badgeStatusClass = stats.badgeCollected ? 'is-collected' : 'is-missing';
    const badgeStatus = stats.badgeCollected ? 'Бейдж собран' : 'Бейдж не собран';
    const badgeMeta = badge
      ? `${badge.name}. Уровень ${badge.level}, ${badge.version === 'paid' ? 'платная' : 'бесплатная'} ветка.`
      : 'В текущем батлпассе бейдж не найден.';

    body.innerHTML = `
      <div class="smbp-overview-dashboard">
        <section class="smbp-overview-panel smbp-overview-account">
          <div class="smbp-overview-account-main">
            <div class="smbp-overview-avatar">
              ${avatarUrl ? `<img src="${escapeHtml(avatarUrl)}" alt="${escapeHtml(username)}">` : escapeHtml(initials)}
            </div>
            <div class="smbp-overview-name">
              <span>Аккаунт</span>
              <strong>${escapeHtml(username)}</strong>
              <small>ID ${escapeHtml(stats.userId || '-')}</small>
            </div>
          </div>
          <div class="smbp-overview-account-grid">
            <div class="smbp-overview-metric">
              <span>Молнии</span>
              <strong>${escapeHtml(formatCompactNumber(stats.lightningTotal))}</strong>
              <small>получено из BP</small>
            </div>
            <div class="smbp-overview-metric">
              <span>Тикеты</span>
              <strong>${escapeHtml(formatCompactNumber(stats.tickets))}</strong>
              <small>получено из BP</small>
            </div>
            <div class="smbp-overview-metric smbp-overview-metric--wide">
              <span>Кастомизация</span>
              <strong>${escapeHtml(formatCompactNumber(stats.customizationCount))}</strong>
              <small>получено из BP</small>
            </div>
            <div class="smbp-overview-metric">
              <span>Колоды</span>
              <strong>${escapeHtml(formatCompactNumber(stats.deckCount))}</strong>
              <small>получено из BP</small>
            </div>
            <div class="smbp-overview-metric">
              <span>Уровни</span>
              <strong>${escapeHtml(`${stats.currentLevel}/${stats.maxLevel}`)}</strong>
              <small>уже пройдено</small>
            </div>
          </div>
        </section>

        <section class="smbp-overview-panel smbp-overview-battlepass">
          <span class="smbp-overview-panel-title">Battlepass</span>
          <div class="smbp-bp-head">
            <div>
              <strong>${escapeHtml(stats.battlepassName)}</strong>
              <small>${escapeHtml(formatCompactNumber(stats.exp))} / ${escapeHtml(formatCompactNumber(stats.totalExp))} EXP</small>
            </div>
            <div class="smbp-bp-level">LVL ${escapeHtml(stats.currentLevel)}</div>
          </div>
          <div class="smbp-bp-progress-wrap">
            <div class="smbp-bp-progress-meta">
              <span>Прогресс сезона</span>
              <strong>${escapeHtml(Math.round(stats.progressPercent))}%</strong>
            </div>
            <div class="smbp-bp-track"><div class="smbp-bp-fill" style="width:${stats.progressPercent}%"></div></div>
          </div>
          <div class="smbp-bp-grid">
            <div class="smbp-bp-line">
              <span>До конца</span>
              <strong>${escapeHtml(formatCompactNumber(stats.remainingExp))} EXP</strong>
            </div>
            <div class="smbp-bp-line">
              <span>До уровня</span>
              <strong>${escapeHtml(formatCompactNumber(stats.expToNext))} EXP</strong>
            </div>
            <div class="smbp-bp-line">
              <span>EXP / уровень</span>
              <strong>${escapeHtml(formatCompactNumber(stats.expPerLevel))}</strong>
            </div>
          </div>
        </section>

        <section class="smbp-overview-panel smbp-overview-badge ${badgeStatusClass}">
          <div class="smbp-badge-icon">
            ${badge?.icon ? `<img src="${escapeHtml(badge.icon)}" alt="${escapeHtml(badge.name)}">` : 'BP'}
          </div>
          <div class="smbp-overview-badge-state">
            <span>Бейдж батлпасса</span>
            <strong>${escapeHtml(badgeStatus)}</strong>
            <small>${escapeHtml(badgeMeta)}</small>
          </div>
          <div class="smbp-badge-mark">${escapeHtml(stats.badgeCollected ? 'Собран' : 'Не собран')}</div>
        </section>
      </div>
    `;
  }

  async function renderOverviewPage(body) {
    body.dataset.page = 'overview';
    activeTasksPageCleanup?.();
    activeTasksPageCleanup = null;
    body.innerHTML = `<div class="smbp-overview-loading">${escapeHtml(t.loadingOverview)}</div>`;
    try {
      renderOverviewDashboard(body, await loadOverviewStats());
    } catch (error) {
      body.innerHTML = `<div class="smbp-overview-error">${escapeHtml(t.failedLoad(error.message || error))}</div>`;
    }
  }

  async function renderTasksPage(body) {
    body.dataset.page = 'tasks';
    activeTasksPageCleanup?.();
    activeTasksPageCleanup = null;

    const ui = createUiHelpers(body, t.loadingBattlepass);
    ui.setPrimary('0', t.doneChip);
    ui.setSecondary('0', t.readyChip);
    let busy = false;
    let runningTaskId = null;
    let errorTaskId = null;
    let canClaimReady = false;
    let disposed = false;
    let backgroundRefreshInFlight = false;

    const buttons = document.createElement('div');
    buttons.className = 'smbp-buttons';
    buttons.innerHTML = `
      <button class="smbp-btn smbp-btn-primary" type="button">${t.refresh}</button>
      <button class="smbp-btn smbp-btn-secondary" type="button">${t.claimReady}</button>
      <button class="smbp-btn smbp-btn-secondary" type="button">${t.runAvailable}</button>
    `;
    const refreshButton = buttons.children[0];
    const claimReadyButton = buttons.children[1];
    const runAvailableButton = buttons.children[2];

    const dailyExpNode = document.createElement('div');
    dailyExpNode.className = 'smbp-daily-exp';
    dailyExpNode.innerHTML = `
      <div>
        <strong>${escapeHtml(t.dailyExpTitle)}</strong>
        <span>${escapeHtml(t.dailyExpReset)}</span>
      </div>
      <div class="smbp-daily-exp-value" data-role="daily-exp">0 EXP</div>
    `;
    const dailyExpValue = dailyExpNode.querySelector('[data-role="daily-exp"]');

    const historyNode = document.createElement('div');
    historyNode.className = 'smbp-history';
    historyNode.innerHTML = `
      <div class="smbp-history-head" data-role="utility-head" role="button" tabindex="0">
        <span>${escapeHtml(t.executionHistoryTitle)}</span>
        <span class="smbp-utility-count"><span data-role="history-count">0</span><span class="smbp-section-chevron">›</span></span>
      </div>
      <div class="smbp-history-list" data-role="history-list" data-utility-content>
        <div class="smbp-log-empty">${escapeHtml(t.executionHistoryEmpty)}</div>
      </div>
    `;
    const historyCount = historyNode.querySelector('[data-role="history-count"]');
    const historyList = historyNode.querySelector('[data-role="history-list"]');

    const list = document.createElement('div');
    list.className = 'smbp-list';
    const openSectionKeys = new Set();
    const openUtilityKeys = new Set(['history', 'queue']);
    body.appendChild(buttons);
    body.appendChild(dailyExpNode);
    attachUtilityAccordion(historyNode, 'history', openUtilityKeys);
    const queueUi = createQueueHelpers();
    attachUtilityAccordion(queueUi.root, 'queue', openUtilityKeys);
    body.appendChild(list);
    list.appendChild(historyNode);
    list.appendChild(queueUi.root);

    function applyButtonState(button, enabled) {
      button.disabled = !enabled;
      button.style.opacity = enabled ? '1' : '0.65';
      button.style.cursor = enabled ? 'pointer' : 'not-allowed';
    }

    function syncActionButtons() {
      applyButtonState(refreshButton, !busy);
      applyButtonState(claimReadyButton, !busy && canClaimReady);
      applyButtonState(runAvailableButton, !busy);
    }

    async function updateDailyExpNode() {
      const state = await loadDailyTaskExpState();
      dailyExpValue.textContent = `${Number(state.exp || 0)} EXP`;
    }

    function formatHistoryTime(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return date.toLocaleString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
      });
    }

    async function updateExecutionHistoryNode() {
      const allEntries = typeof smb.loadExecutionHistory === 'function'
        ? await smb.loadExecutionHistory().catch(() => [])
        : [];
      const accountId = Number(smb.activeAccountId || 0) || null;
      const entries = allEntries
        .filter(entry => !accountId || !entry.accountId || Number(entry.accountId) === accountId)
        .slice(0, 5);
      historyCount.textContent = String(entries.length);
      historyList.innerHTML = '';
      if (!entries.length) {
        historyList.innerHTML = `<div class="smbp-log-empty">${escapeHtml(t.executionHistoryEmpty)}</div>`;
        return;
      }
      for (const entry of entries) {
        const node = document.createElement('div');
        node.className = 'smbp-history-entry';
        const meta = [
          entry.exp ? `+${entry.exp} EXP` : '',
          entry.progress || '',
          entry.status === 'error' ? t.taskStateError : t.statusDone
        ].filter(Boolean).join(' · ');
        node.innerHTML = `
          <strong>${escapeHtml(entry.taskName || 'Задача')}</strong>
          <span>${escapeHtml(formatHistoryTime(entry.at))}</span>
          <small>${escapeHtml(meta || entry.message || '')}</small>
        `;
        historyList.appendChild(node);
      }
    }

    async function recordExecution(task, status, patch = {}) {
      if (typeof smb.recordTaskExecution !== 'function') return;
      await smb.recordTaskExecution({
        taskId: task?.id,
        taskName: task?.name,
        status,
        exp: patch.exp ?? getTaskRewardExp(task),
        progress: patch.progress || smb.formatTaskProgress(patch.after || task),
        message: patch.message || '',
        accountId: Number(smb.activeAccountId || 0) || null
      }).catch(() => null);
      await updateExecutionHistoryNode();
    }

    function updateOverview(state, options = {}) {
      const doneCount = state.tasks.filter(task => smb.isTaskDone(task)).length;
      ui.setPrimary(String(doneCount), t.doneChip);
      ui.setSecondary(String(state.readyTasks.length), t.readyChip);

      if (!options.keepStatus) {
        const expText = state.expPerLevel ? `${state.exp} / ${state.expPerLevel} EXP` : `${state.exp} EXP`;
        ui.status(`${state.battlepassName}. ${expText}`, 'done');
      }
    }

    function updateTaskNodeProgress(node, nextTask) {
      const progressNode = node.querySelector('.smbp-progress');
      if (progressNode) progressNode.textContent = smb.formatTaskProgress(nextTask);
      setTaskState(node, smb.isTaskReady(nextTask) ? 'ready' : 'idle');
    }

    function updateSummaryNodes(state) {
      const summary = smb.tasks.summarizeBySection(state.tasks);
      for (const node of list.querySelectorAll('.smbp-item-summary')) {
        const key = String(node.dataset.section || '');
        const item = summary[key];
        if (!item) continue;
        renderSummaryNodeContent(node, item);
      }
    }

    function syncTaskNodes(state) {
      const taskMap = new Map(state.tasks.map(task => [Number(task?.id || 0), task]));
      for (const node of list.querySelectorAll('.smbp-item[data-task-id]')) {
        const taskId = Number(node.dataset.taskId || 0);
        const nextTask = taskMap.get(taskId);
        if (!nextTask || nextTask.claimed) {
          node.remove();
          continue;
        }

        const progressNode = node.querySelector('.smbp-progress');
        if (progressNode) progressNode.textContent = smb.formatTaskProgress(nextTask);

        const nextState = node.classList.contains('smbp-item--manual')
          ? 'manual'
          : taskId === errorTaskId
            ? 'error'
            : taskId === runningTaskId
              ? 'running'
              : smb.isTaskReady(nextTask)
                ? 'ready'
                : 'idle';
        setTaskState(node, nextState);
      }
    }

    async function settleTaskNode(node, nextTask) {
      if (!node?.isConnected) return;
      if (nextTask?.claimed) {
        node.remove();
        return;
      }
      updateTaskNodeProgress(node, nextTask);
    }

    function setBusyState(nextBusy) {
      busy = nextBusy;
      syncActionButtons();
      if (nextBusy) {
        refreshButton.style.cursor = 'wait';
        claimReadyButton.style.cursor = 'wait';
        runAvailableButton.style.cursor = 'wait';
      }
      for (const link of body.querySelectorAll('.smbp-link')) {
        link.style.pointerEvents = nextBusy ? 'none' : 'auto';
        link.style.opacity = nextBusy ? '0.65' : '1';
      }
    }

    async function loadBattlepassState(options = {}) {
      try {
        const response = await chrome.runtime.sendMessage({
          type: 'smbp_get_battlepass_state',
          force: Boolean(options.force)
        });
        if (response?.ok && response?.tasksPayload && response?.currentPayload) {
          return smb.tasks.buildStateFromPayloads(response.tasksPayload, response.currentPayload);
        }
      } catch (_error) {
      }
      return smb.tasks.loadState();
    }

    async function runExclusive(label, runner) {
      if (busy) {
        ui.status(t.alreadyRunning(label), 'idle');
        return null;
      }
      setBusyState(true);
      ui.setCurrentTask(label);
      ui.status(t.runningTask(label), 'running');
      ui.pushLog(t.runningTask(label), 'running');
      try {
        return await runner();
      } catch (error) {
        ui.status(t.taskFailed(error.message || error), 'error');
        ui.pushLog(t.taskFailed(error.message || error), 'error');
        throw error;
      } finally {
        ui.setCurrentTask('');
        setBusyState(false);
      }
    }

    function createTaskCard(task) {
      const isReadyTask = smb.isTaskReady(task) && !task.claimed;
      const isManualTask = smb.tasks.isIgnoredManualTask(task);
      const route = smb.tasks.getTaskRoute(task);
      const isRouteGameTask = route &&
        !smb.tasks.isDirectGameTask(task) &&
        !smb.tasks.isAutonomousMemoryTask(task) &&
        !task.claimed;
      const isRunnableTask = (isInlineRunnableTask(task) || smb.tasks.isGuildJoinTask(task)) &&
        !task.claimed &&
        !isReadyTask &&
        !isManualTask;

      if (isManualTask) {
        const reason = smb.tasks.getManualTaskReason?.(task) || t.manualOnly;
        return createTaskNode(task, {
          note: reason,
          state: 'manual'
        });
      }

      if (isReadyTask) {
        const node = createTaskNode(task, {
          actionLabel: t.claimReward,
          state: task.id === runningTaskId ? 'running' : 'ready'
        });

        node.querySelector('[data-role="task-action"]')?.addEventListener('click', async () => {
          try {
            runningTaskId = task.id;
            errorTaskId = null;
            setTaskState(node, 'running');
            await runExclusive(task.name, async () => {
              ui.status(`Забираю награду: ${task.name}`, 'running');
              ui.pushLog(`Забираю награду: ${task.name}`, 'running');
              await smb.claimTask(task.id);
            });
            await recordDailyTaskExp(task);
            await updateDailyExpNode();
            runningTaskId = null;
            node.remove();
            const freshState = await smb.tasks.loadState();
            updateOverview(freshState, { keepStatus: true });
            updateSummaryNodes(freshState);
            syncTaskNodes(freshState);
            ui.status(`Награда забрана: ${task.name}`, 'done');
            ui.pushLog(`Награда забрана: ${task.name}`, 'done');
            await recordExecution(task, 'claimed', { message: 'Награда забрана' });
          } catch (error) {
            runningTaskId = null;
            errorTaskId = task.id;
            setTaskState(node, 'error');
            ui.status(t.taskFailed(error.message || error), 'error');
            ui.pushLog(`${task.name}: ${error.message || error}`, 'error');
            await recordExecution(task, 'error', { exp: 0, message: error.message || String(error) });
          }
        });

        return node;
      }

      if (isRouteGameTask) {
        return createTaskNode(task, {
          actionLabel: t.openGame,
          state: task.id === runningTaskId ? 'running' : 'idle',
          onAction: () => {
            location.href = route;
          }
        });
      }

      if (isRunnableTask) {
        const node = createTaskNode(task, {
          actionLabel: getTaskActionLabel(task),
          previewLabel: t.previewPlan,
          onPreview: async () => {
            if (busy) return;
            try {
              ui.status(`Собираю dry-run: ${task.name}`, 'running');
              const plan = await smb.tasks.buildTaskDryRunPlan(task);
              pushDryRunPlan(ui, plan);
              ui.status(t.dryRunExpected(plan.expectedProgress || smb.formatTaskProgress(task)), 'done');
            } catch (error) {
              ui.status(t.taskFailed(error.message || error), 'error');
              ui.pushLog(`${task.name}: ${error.message || error}`, 'error');
            }
          },
          state: task.id === errorTaskId
            ? 'error'
            : task.id === runningTaskId
              ? 'running'
              : 'idle'
        });

        node.querySelector('[data-role="task-action"]')?.addEventListener('click', async () => {
          try {
            runningTaskId = task.id;
            errorTaskId = null;
            setTaskState(node, 'running');
            const result = await runExclusive(task.name, async () => {
              const report = message => {
                ui.status(message, 'running');
                ui.pushLog(message, 'running');
                const progress = extractProgressNumbers(message);
                if (progress) {
                  const progressNode = node.querySelector('.smbp-progress');
                  if (progressNode) {
                    progressNode.textContent = `${progress.progress} / ${progress.goal}`;
                  }
                  refreshTaskProgressInBackground();
                }
              };
              return smb.tasks.isGuildJoinTask(task)
                ? await smb.tasks.runGuildJoinTask(task, report)
                : await runTaskAutomation(task, report);
            });

            if (!result) return;

            await finalizeTaskResult(task, result, message => {
              ui.status(message, 'running');
              ui.pushLog(message, 'running');
            });
            if (result?.claimed) {
              await recordDailyTaskExp(result.before || task);
              await updateDailyExpNode();
            }

            const resultTone = smb.isTaskDone(result.after) || result.claimed ? 'done' : 'idle';
            const loadedMessage = t.loaded(task.name, result.after.progress, result.after.goal);
            ui.status(loadedMessage, resultTone);
            ui.pushLog(loadedMessage, resultTone);
            await recordExecution(task, resultTone === 'done' ? 'done' : 'partial', {
              after: result.after,
              exp: result?.claimed ? getTaskRewardExp(result.before || task) : 0,
              message: loadedMessage
            });
            if (smb.tasks.isLikeTask(task) && Array.isArray(result.relatedTasks) && result.relatedTasks.length) {
              const relatedSummary = formatRelatedTaskSummary(result.relatedTasks);
              if (relatedSummary) {
                ui.pushLog(`${t.relatedLikeTasks}: ${relatedSummary}`, 'idle');
              }
            }
            smb.toast(t.progressToast(task.name, result.after.progress, result.after.goal));
            runningTaskId = null;
            await settleTaskNode(node, result.after || task);
            const freshState = await smb.tasks.loadState();
            updateOverview(freshState, { keepStatus: true });
            updateSummaryNodes(freshState);
            syncTaskNodes(freshState);
          } catch (error) {
            runningTaskId = null;
            errorTaskId = task.id;
            setTaskState(node, 'error');
            ui.status(t.taskFailed(error.message || error), 'error');
            ui.pushLog(`${task.name}: ${error.message || error}`, 'error');
            await recordExecution(task, 'error', { exp: 0, message: error.message || String(error) });
          }
        });

        return node;
      }

      return createTaskNode(task, {
        state: task.id === runningTaskId
          ? 'running'
          : task.id === errorTaskId
            ? 'error'
            : isReadyTask
              ? 'ready'
              : 'idle'
      });
    }

    async function refresh() {
      ui.status(t.loadingTasks, 'idle');
      list.innerHTML = '';
      list.appendChild(historyNode);
      list.appendChild(queueUi.root);

      try {
        const state = await loadBattlepassState({ force: true });
        canClaimReady = state.readyTasks.length > 0;
        syncActionButtons();
        updateOverview(state);
        await updateDailyExpNode();
        await updateExecutionHistoryNode();

        if (!state.tasks.length) {
          list.innerHTML = `<div class="smbp-item">${t.noTasks}</div>`;
          return;
        }

        const summary = smb.tasks.summarizeBySection(state.tasks);
        for (const key of Object.keys(summary)) {
          const item = summary[key];
          const accordion = createSectionAccordion(key, item, openSectionKeys);
          const sectionTasks = state.tasks
            .filter(task => String(task?.section || 'other') === key && !task.claimed)
            .sort((left, right) => {
              const readyDelta = Number(smb.isTaskReady(right)) - Number(smb.isTaskReady(left));
              if (readyDelta) return readyDelta;
              const manualDelta = Number(smb.tasks.isIgnoredManualTask(left)) - Number(smb.tasks.isIgnoredManualTask(right));
              if (manualDelta) return manualDelta;
              return getAutomationTaskPriority(left) - getAutomationTaskPriority(right);
            });

          if (!sectionTasks.length) {
            accordion.content.innerHTML = `<div class="smbp-item">${t.noTasks}</div>`;
          } else {
            for (const task of sectionTasks) {
              accordion.content.appendChild(createTaskCard(task));
            }
          }

          list.appendChild(accordion.root);
        }
      } catch (error) {
        canClaimReady = false;
        syncActionButtons();
        ui.status(t.failedLoad(error.message || error), 'error');
        ui.pushLog(t.failedLoad(error.message || error), 'error');
      }
    }

    async function refreshTaskProgressInBackground() {
      if (disposed || backgroundRefreshInFlight || getActiveShellView() !== 'tasks') return;
      backgroundRefreshInFlight = true;
      try {
        const state = await loadBattlepassState();
        if (disposed) return;
        canClaimReady = state.readyTasks.length > 0;
        syncActionButtons();
        updateOverview(state, { keepStatus: true });
        updateSummaryNodes(state);
        syncTaskNodes(state);
        await updateDailyExpNode();
        await updateExecutionHistoryNode();
      } catch (_error) {
      } finally {
        backgroundRefreshInFlight = false;
      }
    }

    const intervalId = window.setInterval(() => {
      if (document.hidden || busy) {
        if (!document.hidden) refreshTaskProgressInBackground();
        return;
      }
      refreshTaskProgressInBackground();
    }, TASKS_BACKGROUND_REFRESH_MS);

    const handleVisibilityChange = () => {
      if (!document.hidden) refreshTaskProgressInBackground();
    };
    document.addEventListener('visibilitychange', handleVisibilityChange, true);

    activeTasksPageCleanup = () => {
      disposed = true;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange, true);
    };

    refreshButton.addEventListener('click', refresh);
    claimReadyButton.addEventListener('click', async () => {
      if (busy) {
        ui.status(t.waitCurrent, 'idle');
        return;
      }
      if (!canClaimReady) {
        ui.status(t.noReady, 'idle');
        return;
      }
      ui.status(t.checkingReady, 'running');
      ui.pushLog(t.checkingReady, 'running');
      try {
        setBusyState(true);
        const result = await smb.tasks.claimReadyTasks(message => {
          ui.status(message, 'running');
          ui.pushLog(message, 'running');
        });
        if (!result.ready.length) {
          ui.status(t.noReady, 'idle');
        } else {
          await recordDailyTaskExp(result.ready);
          await updateDailyExpNode();
          for (const task of result.ready) {
            await recordExecution(task, 'claimed', { message: 'Готовая награда забрана' });
          }
          ui.status(t.claimedTasks(result.claimed), 'done');
          ui.pushLog(t.claimedTasks(result.claimed), 'done');
          smb.toast(t.claimedTasks(result.claimed));
        }
        await refresh();
      } catch (error) {
        ui.status(t.failedClaim(error.message || error), 'error');
        ui.pushLog(t.failedClaim(error.message || error), 'error');
      } finally {
        setBusyState(false);
      }
    });
    runAvailableButton.addEventListener('click', async () => {
      if (busy) {
        ui.status(t.waitCurrent, 'idle');
        return;
      }
      setBusyState(true);
      ui.status(t.runAvailableStart, 'running');
      ui.pushLog(t.runAvailableStart, 'running');
      let done = 0;
      let failed = 0;
      try {
        let state = await loadBattlepassState({ force: true });
        const queue = getRunnableAutomationTasks(state);
        if (!queue.length) {
          ui.status(t.noAutoTasks, 'idle');
          return;
        }
        queueUi.set(queue);
        for (const queuedTask of queue) {
          state = await loadBattlepassState({ force: true }).catch(() => state);
          const task = findFreshRunnableTask(state, queuedTask);
          if (!task) {
            ui.pushLog(`${queuedTask.name}: уже выполнено или больше не требует запуска.`, 'idle');
            queueUi.update(queuedTask.id, 'skipped', queuedTask.name);
            continue;
          }
          runningTaskId = task.id;
          errorTaskId = null;
          queueUi.update(task.id, 'running', task.name);
          ui.setCurrentTask(task.name);
          ui.status(t.runningTask(task.name), 'running');
          ui.pushLog(t.runningTask(task.name), 'running');
          try {
            const result = await runTaskAutomation(task, message => {
              ui.status(message, 'running');
              ui.pushLog(message, 'running');
            });
            await finalizeTaskResult(task, result, message => {
              ui.status(message, 'running');
              ui.pushLog(message, 'running');
            });
            if (result?.claimed) {
              await recordDailyTaskExp(result.before || task);
              await updateDailyExpNode();
            }
            done += 1;
            queueUi.update(task.id, 'done', task.name);
            const after = result?.after || task;
            ui.pushLog(t.loaded(task.name, Number(after.progress || 0), Number(after.goal || 0)), 'done');
            await recordExecution(task, smb.isTaskDone(after) || result?.claimed ? 'done' : 'partial', {
              after,
              exp: result?.claimed ? getTaskRewardExp(result.before || task) : 0,
              message: t.loaded(task.name, Number(after.progress || 0), Number(after.goal || 0))
            });
          } catch (error) {
            failed += 1;
            errorTaskId = task.id;
            queueUi.update(task.id, 'error', task.name);
            ui.pushLog(`${task.name}: ${error.message || error}`, 'error');
            await recordExecution(task, 'error', { exp: 0, message: error.message || String(error) });
          } finally {
            runningTaskId = null;
            state = await loadBattlepassState({ force: true }).catch(() => state);
            updateOverview(state, { keepStatus: true });
          }
        }
        ui.status(t.autoRunDone(done, failed), failed ? 'error' : 'done');
        ui.pushLog(t.autoRunDone(done, failed), failed ? 'error' : 'done');
        await refresh();
      } finally {
        ui.setCurrentTask('');
        setBusyState(false);
      }
    });

    syncActionButtons();
    refresh();
  }

  function createRewardNode(reward, options = {}) {
    const node = document.createElement('div');
    node.className = 'smbp-item';
    node.dataset.rewardId = String(reward?.id || '');
    const state = reward?.claimable
      ? 'ready'
      : reward?.locked || !reward?.enoughExp
        ? 'manual'
        : 'idle';
    const status = reward?.claimed
      ? t.rewardsAlreadyClaimed
      : reward?.claimable
        ? t.rewardsReady
        : reward?.locked
          ? t.rewardsLocked
          : t.rewardsNeedExp;
    const rewardImg = reward?.image
      ? (/^https?:/i.test(reward.image) ? reward.image : location.origin + reward.image)
      : '';
    node.innerHTML = `
      <div class="smbp-item-head">
        <strong>${escapeHtml(t.rewardsLevel(reward?.level || 0))}</strong>
        <span class="smbp-progress">${escapeHtml(t.rewardsVersion(reward?.version || 'free'))}</span>
      </div>
      <div class="smbp-item-meta">
        <span class="smbp-badge">${escapeHtml(status)}</span>
      </div>
      <div class="smbp-reward-line">
        ${rewardImg ? `<img class="smbp-reward-img" src="${escapeHtml(rewardImg)}" alt="" loading="lazy">` : ''}
        <small>${escapeHtml(normalizePlainText(reward?.name || 'Награда'))}</small>
      </div>
      ${reward?.claimable && options.onAction ? `<a class="smbp-link">${escapeHtml(t.claimReward)}</a>` : ''}
    `;
    setTaskState(node, state);
    if (reward?.claimable && options.onAction) {
      node.querySelector('.smbp-link')?.addEventListener('click', options.onAction);
    }
    return node;
  }

  async function renderRewardsPage(body) {
    body.dataset.page = 'rewards';
    activeTasksPageCleanup?.();
    activeTasksPageCleanup = null;

    const ui = createUiHelpers(body, t.loadingRewards);
    ui.setPrimary('0', t.rewardsAvailable);
    ui.setSecondary('0', t.rewardsClaimed);
    let busy = false;
    let canClaimReady = false;
    const initialSettings = await smb.loadSettings().catch(() => ({}));
    let hidePaid = Boolean(initialSettings.rewardsHidePaid);

    const buttons = document.createElement('div');
    buttons.className = 'smbp-buttons';
    buttons.innerHTML = `
      <button class="smbp-btn smbp-btn-primary" type="button">${t.refresh}</button>
      <button class="smbp-btn smbp-btn-secondary" type="button">${t.claimRewards}</button>
      <button class="smbp-btn smbp-btn-secondary" type="button">${t.hidePaidRewards}</button>
    `;
    const refreshButton = buttons.children[0];
    const claimRewardsButton = buttons.children[1];
    const paidToggleButton = buttons.children[2];

    const list = document.createElement('div');
    list.className = 'smbp-list';
    body.appendChild(buttons);
    body.appendChild(list);

    function applyButtonState(button, enabled) {
      button.disabled = !enabled;
      button.style.opacity = enabled ? '1' : '0.65';
      button.style.cursor = enabled ? 'pointer' : 'not-allowed';
    }

    function syncActionButtons() {
      applyButtonState(refreshButton, !busy);
      applyButtonState(claimRewardsButton, !busy && canClaimReady);
      applyButtonState(paidToggleButton, !busy);
      paidToggleButton.textContent = hidePaid ? t.showPaidRewards : t.hidePaidRewards;
      for (const link of body.querySelectorAll('.smbp-link')) {
        link.style.pointerEvents = busy ? 'none' : 'auto';
        link.style.opacity = busy ? '0.65' : '1';
      }
    }

    function setBusyState(nextBusy) {
      busy = nextBusy;
      syncActionButtons();
      if (nextBusy) {
        refreshButton.style.cursor = 'wait';
        claimRewardsButton.style.cursor = 'wait';
        paidToggleButton.style.cursor = 'wait';
      }
    }

    function updateOverview(state, options = {}) {
      const claimedCount = state.rewards.filter(reward => reward.claimed).length;
      ui.setPrimary(String(state.claimableRewards.length), t.rewardsAvailable);
      ui.setSecondary(String(claimedCount), t.rewardsClaimed);
      if (!options.keepStatus) {
        ui.status(`${state.battlepassName}. ${state.exp} / ${state.expPerLevel} EXP, ${t.rewardsLevel(state.currentLevel)}`, 'done');
      }
    }

    async function refresh(options = {}) {
      if (!options.keepStatus) ui.status(t.loadingRewardsState, 'idle');
      const keepLayout = Boolean(options.keepStatus);
      const previousHeight = list.getBoundingClientRect().height;
      if (keepLayout && previousHeight > 0) {
        list.style.minHeight = `${Math.ceil(previousHeight)}px`;
      }

      try {
        const state = await smb.tasks.loadRewardsState();
        canClaimReady = state.claimableRewards.length > 0;
        updateOverview(state, options);
        syncActionButtons();

        const fragment = document.createDocumentFragment();
        if (!state.rewards.length) {
          const emptyNode = document.createElement('div');
          emptyNode.className = 'smbp-item';
          emptyNode.textContent = t.noRewards;
          fragment.appendChild(emptyNode);
          list.replaceChildren(fragment);
          return;
        }

        const filteredRewards = hidePaid
          ? state.rewards.filter(reward => reward.version !== 'paid')
          : state.rewards;
        const pendingRewards = [
          ...filteredRewards.filter(reward => reward.claimable),
          ...filteredRewards.filter(reward => !reward.claimable && !reward.claimed)
        ];
        const claimedRewards = filteredRewards.filter(reward => reward.claimed);
        const seen = new Set();

        function appendRewards(rewards) {
          for (const reward of rewards) {
            if (seen.has(reward.id)) continue;
            seen.add(reward.id);
            fragment.appendChild(createRewardNode(reward, {
              onAction: async () => {
                if (busy) return;
                try {
                  setBusyState(true);
                  ui.status(`Забираю награду: ${t.rewardsVersion(reward.version)} ${reward.level}`, 'running');
                  ui.pushLog(`Забираю награду: ${t.rewardsVersion(reward.version)} ${reward.level}`, 'running');
                  await smb.tasks.claimReward(reward.level, reward.version);
                  ui.status(t.claimedRewards(1), 'done');
                  ui.pushLog(`${t.rewardsLevel(reward.level)}: ${t.claimedRewards(1)}`, 'done');
                  smb.toast(t.claimedRewards(1));
                  await refresh({ keepStatus: true });
                } catch (error) {
                  ui.status(t.failedClaim(error.message || error), 'error');
                  ui.pushLog(t.failedClaim(error.message || error), 'error');
                } finally {
                  setBusyState(false);
                }
              }
            }));
          }
        }

        if (pendingRewards.length) {
          fragment.appendChild(createSectionHeader(t.rewardsPendingSection, t.rewardsPendingSectionDesc));
          appendRewards(pendingRewards);
        }
        if (claimedRewards.length) {
          fragment.appendChild(createSectionHeader(t.rewardsClaimedSection, t.rewardsClaimedSectionDesc));
          appendRewards(claimedRewards);
        }
        if (!pendingRewards.length && !claimedRewards.length) {
          const emptyNode = document.createElement('div');
          emptyNode.className = 'smbp-item';
          emptyNode.textContent = t.noRewards;
          fragment.appendChild(emptyNode);
        }
        list.replaceChildren(fragment);
      } catch (error) {
        canClaimReady = false;
        syncActionButtons();
        ui.status(t.failedLoad(error.message || error), 'error');
        ui.pushLog(t.failedLoad(error.message || error), 'error');
      } finally {
        if (keepLayout) {
          requestAnimationFrame(() => {
            list.style.minHeight = '';
          });
        }
      }
    }

    refreshButton.addEventListener('click', () => refresh());
    paidToggleButton.addEventListener('click', async () => {
      hidePaid = !hidePaid;
      syncActionButtons();
      await smb.saveSettings({ rewardsHidePaid: hidePaid }).catch(() => null);
      refresh({ keepStatus: true });
    });
    claimRewardsButton.addEventListener('click', async () => {
      if (busy) {
        ui.status(t.waitCurrent, 'idle');
        return;
      }
      if (!canClaimReady) {
        ui.status(t.noReadyRewards, 'idle');
        return;
      }
      try {
        setBusyState(true);
        ui.status(t.checkingRewards, 'running');
        ui.pushLog(t.checkingRewards, 'running');
        const result = await smb.tasks.claimReadyRewards(message => {
          ui.status(message, 'running');
          ui.pushLog(message, 'running');
        });
        if (!result.ready.length) {
          ui.status(t.noReadyRewards, 'idle');
        } else {
          ui.status(t.claimedRewards(result.claimed), 'done');
          ui.pushLog(t.claimedRewards(result.claimed), 'done');
          smb.toast(t.claimedRewards(result.claimed));
        }
        await refresh({ keepStatus: true });
      } catch (error) {
        ui.status(t.failedClaim(error.message || error), 'error');
        ui.pushLog(t.failedClaim(error.message || error), 'error');
      } finally {
        setBusyState(false);
      }
    });

    syncActionButtons();
    refresh();
  }

  async function init() {
    removeSettingsEntry();
    removeLegacyInlineButtons();

    if (isUserSettingsPage()) {
      injectSettingsEntry();
      if (isSmbpSettingsView()) {
        await renderSettingsPage();
      }
    }

    if (!isTasksPage() && !isRewardsPage() && !isUserSettingsPage()) {
      currentRouteKey = '';
      activeShellView = '';
      removeShell();
      return;
    }

    const shellView = getActiveShellView();
    const label = getShellViewLabel(shellView);
    const routeKey = `${location.pathname}::${location.hash || ''}::${shellView}`;
    if (routeKey === currentRouteKey && document.getElementById('smbp-panel')) return;
    currentRouteKey = routeKey;

    const shell = createShell(label);
    const body = shell.panel.querySelector('.smbp-body');
    delete body.dataset.page;
    body.innerHTML = '';

    if (shellView === 'settings') {
      await renderShellSettingsPage(body);
      return;
    }
    if (shellView === 'overview') {
      await renderOverviewPage(body);
      return;
    }
    if (shellView === 'tasks') {
      await renderTasksPage(body);
      return;
    }
    if (shellView === 'rewards') {
      await renderRewardsPage(body);
      return;
    }
  }

  function scheduleInit() {
    if (initScheduled) return;
    initScheduled = true;
    setTimeout(() => {
      initScheduled = false;
      init().catch(error => console.error('[SMBP] init failed', error));
    }, 60);
  }

  function installRouteTriggers() {
    if (window.__SMBP_ROUTE_TRIGGERS__) return;
    window.__SMBP_ROUTE_TRIGGERS__ = true;

    const wrapHistory = key => {
      const original = history[key];
      if (typeof original !== 'function') return;
      history[key] = function wrappedHistoryState(...args) {
        const result = original.apply(this, args);
        scheduleInit();
        return result;
      };
    };

    wrapHistory('pushState');
    wrapHistory('replaceState');
    window.addEventListener('popstate', scheduleInit, true);
    window.addEventListener('hashchange', scheduleInit, true);

    const observer = new MutationObserver(() => {
      if (location.pathname !== currentRouteKey.split('::')[0]) scheduleInit();
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  smb.showDeckChoiceModal = showDeckChoiceModal;
  smb.showCardUpgradeModal = showCardUpgradeModal;
  smb.showCardUpgradeResultModal = showCardUpgradeResultModal;
  // Встроено в SailorM Helper: helper сам вызывает рендер-функции в свой контейнер.
  // Свою плавающую панель/FAB battlepass больше НЕ создаёт (нет installRouteTriggers/scheduleInit).
  smb.renderOverviewPage = renderOverviewPage;
  smb.renderTasksPage = renderTasksPage;
  smb.renderRewardsPage = renderRewardsPage;
  smb.renderShellSettingsPage = renderShellSettingsPage;
  smb.injectStyles = injectStyles;
  smb.embedded = true;
})();

